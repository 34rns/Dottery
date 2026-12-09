import { lstat, mkdir, open, unlink } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { AuditTrail, exportAuditReplay, exportMakingOf, type Project } from "@dottery/core";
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
const MAKING_OF_HELP = "Usage: dottery export_making_of <project.dottery> <output-dir>\n";
const REPLAY_HELP =
  "Usage: dottery replay <project.dottery> --format gif|sequence --out <output-dir> [--sprite ID] [--frame N] [--speed N]\n";

export type ExportRequest = {
  input: string;
  format: "png" | "sheet" | "gif" | "apng";
  out: string;
  scale: number;
  tag?: string;
  frames?: number[];
  spriteId?: string;
};

function parseFlags(args: readonly string[], allowed: readonly string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i];
    const value = args[i + 1];
    if (!name || !allowed.includes(name)) throw new Error(`Unknown argument: ${name}`);
    if (flags.has(name)) throw new Error(`Duplicate flag: ${name}`);
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${name}`);
    flags.set(name, value);
  }
  return flags;
}

function parseFrame(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const frame = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(frame))
    throw new Error("--frame must be a zero-based integer");
  return frame;
}

export function parseExportArgs(args: readonly string[]): ExportRequest {
  const [action, input, ...rest] = args;
  if (
    !action ||
    !["export", "render", "sheet", "gif"].includes(action) ||
    !input ||
    input.startsWith("-")
  )
    throw new Error(HELP);
  const allowed = ["--out", "--scale", "--tag", "--frame", "--sprite"];
  if (action === "export") allowed.push("--format");
  const flags = parseFlags(rest, allowed);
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
  if (flags.has("--frame") && tag !== undefined) throw new Error("Use either --frame or --tag");
  const frame = parseFrame(flags.get("--frame"));
  const frames =
    frame !== undefined ? [frame] : action === "render" && tag === undefined ? [0] : undefined;
  const spriteId = flags.get("--sprite");
  return {
    input,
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

async function writeExportAssets(
  out: string,
  files: readonly { filename: string; data: Uint8Array }[],
): Promise<string> {
  const root = resolve(out);
  const outputs = files.map(({ filename, data }) => {
    // Preserve relative report links and reject unsafe leaf names on every platform.
    if (
      !filename ||
      /[^\w.-]/.test(filename) ||
      filename.startsWith(".") ||
      filename.endsWith(".") ||
      /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(filename)
    )
      throw new Error(`Unsafe export filename: ${JSON.stringify(filename)}`);
    return { path: join(root, filename), data };
  });
  await writeOutputs(outputs);
  return `Exported ${outputs.length} file${outputs.length === 1 ? "" : "s"}.\n`;
}

async function runMakingOf(args: readonly string[]): Promise<string> {
  const [, input, out] = args;
  if (args.length === 2 && input === "--help") return MAKING_OF_HELP;
  if (args.length !== 3 || !input || input.startsWith("-") || !out || out.startsWith("-"))
    throw new Error(MAKING_OF_HELP);
  return writeExportAssets(out, exportMakingOf(await readNativeProject(input)));
}

async function runReplay(args: readonly string[]): Promise<string> {
  const [, input, ...rest] = args;
  if (input === "--help" && rest.length === 0) return REPLAY_HELP;
  if (!input || input.startsWith("-")) throw new Error(REPLAY_HELP);
  const flags = parseFlags(rest, ["--format", "--out", "--sprite", "--frame", "--speed"]);
  const format = flags.get("--format");
  const out = flags.get("--out");
  if (format !== "gif" && format !== "sequence")
    throw new Error("--format must be gif or sequence");
  if (!out) throw new Error("--out is required");
  const frame = parseFrame(flags.get("--frame"));
  const speedText = flags.get("--speed");
  const speed = speedText === undefined ? undefined : Number(speedText);
  if (speed !== undefined && (!Number.isFinite(speed) || speed <= 0))
    throw new Error("--speed must be a positive number");
  const project = await readNativeProject(input);
  const trail = new AuditTrail(project);
  if (trail.entries.length === 0)
    throw new Error(
      "No saved audit entries. Make an AI edit in the shared project, save it, and try again.",
    );
  const spriteId = flags.get("--sprite") ?? project.sprites[0]?.id;
  if (!spriteId) throw new Error("Project has no sprite to replay");
  return writeExportAssets(
    out,
    exportAuditReplay(trail, {
      spriteId,
      format,
      ...(frame === undefined ? {} : { frame }),
      ...(speed === undefined ? {} : { speed }),
    }),
  );
}

export async function runCli(args: readonly string[]): Promise<string> {
  if (args[0] === "run") return (await import("./run-script.js")).runScript(args);
  if (args[0] === "refs" || args[0] === "inbox")
    return (await import("./daemon-actions.js")).runDaemonAction(args);
  if (args[0] === "import") return importAseprite(args);
  if (args[0] === "export_making_of") return runMakingOf(args);
  if (args[0] === "replay") return runReplay(args);
  if (args.length === 1 && args[0] === "--help")
    return `${HELP}\n${IMPORT_HELP}${MAKING_OF_HELP}${REPLAY_HELP}\nUsage: dottery run <script.json|script.ts> [--live PROJECT_ID [--daemon-url URL] [--config PATH]]\n       dottery refs add <file> --project ID --sprite ID [--daemon-url URL] [--config PATH]\n       dottery inbox list [--daemon-url URL] [--config PATH]\n`;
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
