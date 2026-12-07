import { lstat, mkdir, open, unlink } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import {
  decodeNative,
  exportApng,
  exportGif,
  exportImageSequence,
  exportSpriteSheet,
} from "@dottery/core/formats";

const HELP = `Usage: dottery export <file.dottery> --format png|sheet|gif|apng --out PATH [--scale N] [--tag NAME]

PNG writes one selected frame to PATH, or multiple frames to a directory.
A .png PATH with multiple frames uses PATH-frame-0000.png, etc.
Sheet writes PATH plus a neighboring .json. Existing files are never overwritten.
Scale is an integer from 1 to 2048. The first sprite is exported.
`;

export type ExportRequest = {
  input: string;
  format: "png" | "sheet" | "gif" | "apng";
  out: string;
  scale: number;
  tag?: string;
};

export function parseExportArgs(args: readonly string[]): ExportRequest {
  if (args[0] !== "export" || !args[1] || args[1].startsWith("-")) throw new Error(HELP);
  const flags = new Map<string, string>();
  for (let i = 2; i < args.length; i += 2) {
    const name = args[i];
    const value = args[i + 1];
    if (!name || !["--format", "--out", "--scale", "--tag"].includes(name))
      throw new Error(`Unknown argument: ${name}`);
    if (flags.has(name)) throw new Error(`Duplicate flag: ${name}`);
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${name}`);
    flags.set(name, value);
  }
  const format = flags.get("--format");
  const out = flags.get("--out");
  const scaleText = flags.get("--scale") ?? "1";
  if (format !== "png" && format !== "sheet" && format !== "gif" && format !== "apng")
    throw new Error("--format must be png, sheet, gif or apng");
  if (!out) throw new Error("--out is required");
  if (
    !/^[1-9]\d*$/.test(scaleText) ||
    !Number.isSafeInteger(Number(scaleText)) ||
    Number(scaleText) > 2048
  )
    throw new Error("--scale must be an integer from 1 to 2048");
  const tag = flags.get("--tag");
  return {
    input: args[1],
    format,
    out,
    scale: Number(scaleText),
    ...(tag === undefined ? {} : { tag }),
  };
}

type Output = { path: string; data: Uint8Array };

async function writeOutputs(outputs: readonly Output[]): Promise<void> {
  const paths = new Set<string>();
  for (const output of outputs) {
    // Fold case on Windows so a sheet named .JSON cannot collide with its metadata.
    const key = process.platform === "win32" ? output.path.toLowerCase() : output.path;
    if (paths.has(key)) throw new Error(`Duplicate output path: ${output.path}`);
    paths.add(key);
    try {
      await lstat(output.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    throw new Error(`Output already exists: ${output.path}`);
  }
  const written: string[] = [];
  try {
    for (const output of outputs) {
      await mkdir(dirname(output.path), { recursive: true });
      const file = await open(output.path, "wx");
      written.push(output.path);
      try {
        await file.writeFile(output.data);
      } finally {
        await file.close();
      }
    }
  } catch (error) {
    await Promise.allSettled(written.map((path) => unlink(path)));
    throw error;
  }
}

export async function runCli(args: readonly string[]): Promise<string> {
  if (
    (args.length === 1 && args[0] === "--help") ||
    (args.length === 2 && args[0] === "export" && args[1] === "--help")
  )
    return HELP;
  const request = parseExportArgs(args);
  const input = await open(resolve(request.input), "r");
  let bytes: Uint8Array;
  try {
    const stat = await input.stat();
    if (!stat.isFile() || stat.size > 128 * 1024 * 1024)
      throw new Error("Input must be a .dottery file of at most 128 MiB");
    bytes = await input.readFile();
  } finally {
    await input.close();
  }
  const project = decodeNative(bytes);
  const sprite = project.sprites[0];
  if (!sprite) throw new Error("Project has no sprite to export");
  const options = {
    scale: request.scale,
    ...(request.tag === undefined ? {} : { tag: request.tag }),
  };
  const out = resolve(request.out);
  let outputs: Output[];
  switch (request.format) {
    case "png": {
      const frames = exportImageSequence(project, sprite.id, options);
      const extension = extname(out);
      outputs = frames.map((frame) => ({
        path:
          frames.length === 1
            ? out
            : extension.toLowerCase() === ".png"
              ? `${out.slice(0, -extension.length)}-${frame.filename}`
              : join(out, frame.filename),
        data: frame.data,
      }));
      break;
    }
    case "sheet": {
      const sheet = exportSpriteSheet(project, sprite.id, options);
      const metadata = JSON.parse(sheet.json);
      metadata.meta.image = basename(out);
      const extension = extname(out);
      outputs = [
        { path: out, data: sheet.png },
        {
          path: `${extension ? out.slice(0, -extension.length) : out}.json`,
          data: new TextEncoder().encode(JSON.stringify(metadata)),
        },
      ];
      break;
    }
    case "gif":
      outputs = [{ path: out, data: exportGif(project, sprite.id, options) }];
      break;
    case "apng":
      outputs = [{ path: out, data: exportApng(project, sprite.id, options) }];
      break;
  }
  await writeOutputs(outputs);
  return `Exported ${outputs.length} file${outputs.length === 1 ? "" : "s"}.\n`;
}
