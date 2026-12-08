import { lstat, mkdir, open, unlink } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import type { Project } from "@dottery/core";
import {
  decodeAseprite,
  decodeNative,
  encodeNative,
  exportApng,
  exportGif,
  exportImageSequence,
  exportSpriteSheet,
  MAX_ASEPRITE_BYTES,
} from "@dottery/core/formats";

const HELP = `Usage: dottery export <file.dottery> --format png|sheet|gif|apng --out PATH [--scale N] [--frame N | --tag NAME]
       dottery render|sheet|gif <file.dottery> --out PATH [--scale N] [--frame N | --tag NAME]

PNG writes one selected frame to PATH, or multiple frames to a directory.
A .png PATH with multiple frames uses PATH-frame-0000.png, etc.
Sheet writes PATH plus a neighboring .json. Existing files are never overwritten.
Scale is an integer from 1 to 2048. --frame is zero-based; render defaults to frame 0.
Pass --sprite ID to select a sprite; otherwise exports use the first sprite.
`;
const IMPORT_HELP = "Usage: dottery import <file.ase|file.aseprite> --out <file.dottery>\n";

export type ExportRequest = {
  input: string;
  format: "png" | "sheet" | "gif" | "apng";
  out: string;
  scale: number;
  tag?: string;
  frames?: number[];
  spriteId?: string;
};

export function parseExportArgs(args: readonly string[]): ExportRequest {
  const action = args[0];
  if (
    !action ||
    !["export", "render", "sheet", "gif"].includes(action) ||
    !args[1] ||
    args[1].startsWith("-")
  )
    throw new Error(HELP);
  const flags = new Map<string, string>();
  for (let i = 2; i < args.length; i += 2) {
    const name = args[i];
    const value = args[i + 1];
    if (
      !name ||
      !["--format", "--out", "--scale", "--tag", "--frame", "--sprite"].includes(name) ||
      (name === "--format" && action !== "export")
    )
      throw new Error(`Unknown argument: ${name}`);
    if (flags.has(name)) throw new Error(`Duplicate flag: ${name}`);
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${name}`);
    flags.set(name, value);
  }
  const format = action === "render" ? "png" : action === "export" ? flags.get("--format") : action;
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
  const frame = flags.get("--frame");
  if (frame !== undefined && tag !== undefined) throw new Error("Use either --frame or --tag");
  if (frame !== undefined && (!/^\d+$/.test(frame) || !Number.isSafeInteger(Number(frame))))
    throw new Error("--frame must be a zero-based integer");
  const frames =
    frame !== undefined
      ? [Number(frame)]
      : action === "render" && tag === undefined
        ? [0]
        : undefined;
  const spriteId = flags.get("--sprite");
  return {
    input: args[1],
    format,
    out,
    scale: Number(scaleText),
    ...(tag === undefined ? {} : { tag }),
    ...(frames === undefined ? {} : { frames }),
    ...(spriteId === undefined ? {} : { spriteId }),
  };
}

export type Output = { path: string; data: Uint8Array };

export async function checkOutputPaths(outputs: readonly Output[]): Promise<void> {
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
  for (const path of paths) {
    let child = path;
    let parent = dirname(child);
    while (parent !== child) {
      if (paths.has(parent)) throw new Error(`Output file is also a parent directory: ${parent}`);
      child = parent;
      parent = dirname(child);
    }
  }
}

export async function writeOutputs(outputs: readonly Output[]): Promise<void> {
  await checkOutputPaths(outputs);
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

async function importAseprite(args: readonly string[]): Promise<string> {
  const [, source, flag, output] = args;
  if (args.length === 2 && source === "--help") return IMPORT_HELP;
  if (
    args.length !== 4 ||
    flag !== "--out" ||
    !source ||
    !output ||
    ![".ase", ".aseprite"].includes(extname(source).toLowerCase()) ||
    extname(output).toLowerCase() !== ".dottery"
  )
    throw new Error(IMPORT_HELP);
  const file = await open(resolve(source), "r");
  let bytes: Uint8Array;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 128 || stat.size > MAX_ASEPRITE_BYTES)
      throw new Error("Input must be an Aseprite file of at most 128 MiB");
    const buffer = new Uint8Array(stat.size + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size !== stat.size) throw new Error("Aseprite file changed while reading");
    bytes = buffer.subarray(0, size);
  } finally {
    await file.close();
  }
  const name = Array.from(basename(source, extname(source)))
    .slice(0, 128)
    .join("")
    .trim();
  const project = decodeAseprite(bytes, name || "Imported sprite");
  await writeOutputs([{ path: resolve(output), data: encodeNative(project) }]);
  return "Imported 1 sprite into a new native project.\n";
}

export async function readNativeProject(path: string): Promise<Project> {
  const input = await open(resolve(path), "r");
  try {
    const stat = await input.stat();
    if (!stat.isFile() || stat.size > 128 * 1024 * 1024)
      throw new Error("Input must be a .dottery file of at most 128 MiB");
    const bytes = new Uint8Array(stat.size + 1);
    let read = 0;
    while (read < bytes.length) {
      const { bytesRead } = await input.read(bytes, read, bytes.length - read, read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    if (read !== stat.size) throw new Error("Project file changed while reading");
    return decodeNative(bytes.subarray(0, read));
  } finally {
    await input.close();
  }
}

export function buildOutputs(project: Project, request: Omit<ExportRequest, "input">): Output[] {
  const sprite =
    request.spriteId === undefined
      ? project.sprites[0]
      : project.sprites.find(({ id }) => id === request.spriteId);
  if (!sprite)
    throw new Error(
      request.spriteId === undefined
        ? "Project has no sprite to export"
        : "Export sprite ID does not exist",
    );
  const options = {
    scale: request.scale,
    ...(request.tag === undefined ? {} : { tag: request.tag }),
    ...(request.frames === undefined ? {} : { frames: request.frames }),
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
  return outputs;
}

export async function runCli(args: readonly string[]): Promise<string> {
  if (args[0] === "run") return (await import("./run-script.js")).runScript(args);
  if (args[0] === "refs" || args[0] === "inbox")
    return (await import("./daemon-actions.js")).runDaemonAction(args);
  if (args[0] === "import") return importAseprite(args);
  if (args.length === 1 && args[0] === "--help")
    return `${HELP}\n${IMPORT_HELP}\nUsage: dottery run <script.json|script.ts> [--live PROJECT_ID [--daemon-url URL] [--config PATH]]\n       dottery refs add <file> --project ID --sprite ID [--daemon-url URL] [--config PATH]\n       dottery inbox list [--daemon-url URL] [--config PATH]\n`;
  if (
    args.length === 2 &&
    args[1] === "--help" &&
    ["export", "render", "sheet", "gif"].includes(args[0] ?? "")
  )
    return HELP;
  const request = parseExportArgs(args);
  const outputs = buildOutputs(await readNativeProject(request.input), request);
  await writeOutputs(outputs);
  return `Exported ${outputs.length} file${outputs.length === 1 ? "" : "s"}.\n`;
}
