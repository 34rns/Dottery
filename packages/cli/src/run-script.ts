import { open } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { AuditTrail, deserializeProject, type Project } from "@dottery/core";
import { createCommand, History, type JsonValue, registry } from "@dottery/core/commands";
import { encodeNative } from "@dottery/core/formats";
import { DaemonClient, MAX_COMMAND_BYTES } from "@dottery/daemon/client";
import {
  buildOutputs,
  checkOutputPaths,
  type ExportRequest,
  type Output,
  readNativeProject,
  writeOutputs,
} from "./export.js";

const HELP =
  "Usage: dottery run <script.json|script.ts> [--live [PROJECT_ID] [--daemon-url URL] [--config PATH]]\n";
const MAX_OPERATIONS = 512;
const MAX_EXPORTS = 512;
const MAX_REPEAT_DEPTH = 8;
const MAX_JSON_DEPTH = 32;
const MAX_STAGED_OUTPUT_BYTES = 128 * 1024 * 1024;
const TYPESCRIPT_TIMEOUT_MS = 5000;

type JsonObject = Record<string, JsonValue>;
type Operation =
  | { type: string; params: JsonObject }
  | { as: string; count: number | string; operations: Operation[] };
type ScriptExport = Omit<ExportRequest, "input"> | { format: "native"; out: string };

function parseArgs(args: readonly string[]) {
  const [action, script] = args;
  if (action !== "run" || !script || script.startsWith("-")) throw new Error(HELP);
  const flags = new Map<string, string | undefined>();
  for (let i = 2; i < args.length; i++) {
    const flag = args[i];
    if (flag !== "--live" && flag !== "--daemon-url" && flag !== "--config")
      throw new Error(`Unknown argument: ${flag}`);
    if (flags.has(flag)) throw new Error(`Duplicate flag: ${flag}`);
    const value = args[i + 1];
    if (value !== undefined && !value.startsWith("--")) {
      if (!value.trim()) throw new Error(`Missing value for ${flag}`);
      flags.set(flag, value);
      i++;
    } else {
      if (flag !== "--live") throw new Error(`Missing value for ${flag}`);
      flags.set(flag, undefined);
    }
  }
  const live = flags.has("--live");
  const daemonUrl = flags.get("--daemon-url");
  const configPath = flags.get("--config");
  if (!live && (daemonUrl !== undefined || configPath !== undefined))
    throw new Error("--daemon-url and --config require --live");
  return { path: resolve(script), live, projectId: flags.get("--live"), daemonUrl, configPath };
}

// Also runs in the TypeScript loader worker; keep it self-contained.
function measureJson(input: unknown, limit: number, maxDepth: number): number {
  let remaining = limit;
  const use = (bytes: number) => {
    remaining -= bytes;
    if (remaining < 0)
      throw new RangeError("Script data and command descriptors must fit in 1 MiB");
  };
  const string = (value: string) => {
    use(value.length);
    use(Buffer.byteLength(JSON.stringify(value)) - value.length);
  };
  const visit = (value: unknown, depth: number) => {
    if (depth > maxDepth) throw new RangeError("Script JSON is nested too deeply");
    if (value === null || typeof value === "boolean") return use(value === false ? 5 : 4);
    if (typeof value === "string") return string(value);
    if (typeof value === "number" && Number.isFinite(value) && !Object.is(value, -0))
      return use(String(value).length);
    if (value === null || typeof value !== "object")
      throw new TypeError("Expected lossless JSON data");
    const array = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);
    if (
      array ? prototype !== Array.prototype : prototype !== null && prototype !== Object.prototype
    )
      throw new TypeError("Expected plain JSON objects and arrays");
    if (array && value.length > remaining)
      throw new RangeError("Script data and command descriptors must fit in 1 MiB");
    const keys = Reflect.ownKeys(value);
    if (array && keys.length !== value.length + 1)
      throw new TypeError("Expected a dense JSON array without extra properties");
    const items = keys.length - (array ? 1 : 0);
    use(2 + Math.max(0, items - 1));
    for (const key of keys) {
      if (array && key === "length") continue;
      if (
        typeof key !== "string" ||
        key === "__proto__" ||
        key === "constructor" ||
        key === "prototype"
      )
        throw new TypeError("Unexpected JSON property");
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor?.enumerable || !("value" in descriptor))
        throw new TypeError("Expected enumerable JSON data properties");
      if (array) {
        const index = Number(key);
        if (
          !Number.isSafeInteger(index) ||
          index < 0 ||
          index >= value.length ||
          String(index) !== key
        )
          throw new TypeError("Unexpected JSON array property");
      } else {
        string(key);
        use(1);
      }
      visit(descriptor.value, depth + 1);
    }
  };
  visit(input, 0);
  return limit - remaining;
}

async function readTypeScript(path: string): Promise<unknown> {
  // Node 22.12 supports type stripping as an opt-in flag. Keep normal file imports in that mode.
  const code = `import { parentPort, workerData } from "node:worker_threads";
const { default: data } = await import(workerData.url);
(${measureJson.toString()})(data, workerData.limit, workerData.depth);
parentPort.postMessage(data);`;
  const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(code)}`), {
    execArgv: ["--experimental-strip-types"],
    workerData: { url: pathToFileURL(path).href, limit: MAX_COMMAND_BYTES, depth: MAX_JSON_DEPTH },
  });
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<unknown>((resolve, reject) => {
      deadline = setTimeout(
        () => reject(new Error("TypeScript script timed out while returning data (5 seconds)")),
        TYPESCRIPT_TIMEOUT_MS,
      );
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.once("exit", () => reject(new Error("TypeScript script did not return default data")));
    });
  } finally {
    clearTimeout(deadline);
    await worker.terminate();
  }
}

async function readScript(path: string): Promise<unknown> {
  const extension = extname(path);
  if (extension !== ".json" && extension !== ".ts") throw new Error(HELP);
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_COMMAND_BYTES)
      throw new Error("Input script must be a file of at most 1 MiB");
    if (extension === ".json") {
      const bytes = Buffer.alloc(stat.size + 1);
      let size = 0;
      while (size < bytes.length) {
        const { bytesRead } = await file.read(bytes, size, bytes.length - size, size);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size !== stat.size) throw new Error("Input script changed while reading");
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
    }
  } finally {
    await file.close();
  }
  return readTypeScript(path);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function object(value: unknown, field: string, allowed?: readonly string[]): JsonObject {
  if (!isRecord(value)) throw new TypeError(`${field} must be an object`);
  const extra = allowed && Object.keys(value).find((key) => !allowed.includes(key));
  if (extra !== undefined) throw new TypeError(`Unknown ${field} field: ${extra}`);
  return value as JsonObject;
}

function string(value: unknown, field: string, maxLength: number): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > maxLength ||
    value.includes("\0")
  )
    throw new TypeError(`${field} must be a nonblank string of at most ${maxLength} characters`);
  return value;
}

function integer(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max)
    throw new TypeError(`${field} must be an integer from ${min} to ${max}`);
  return value;
}

function variableName(value: JsonValue | undefined): string | undefined {
  if (isRecord(value) && Object.hasOwn(value, "$var") && Object.keys(value).length === 1)
    return string(value.$var, "Variable name", 128);
}

function parseOperations(value: JsonValue | undefined, depth = 0): Operation[] {
  if (depth > MAX_REPEAT_DEPTH) throw new RangeError(`Repeat nesting exceeds ${MAX_REPEAT_DEPTH}`);
  if (!Array.isArray(value) || value.length > MAX_OPERATIONS)
    throw new TypeError(`operations must be an array of at most ${MAX_OPERATIONS} entries`);
  return value.map((entry) => {
    const operation = object(entry, "operation", ["type", "params", "repeat"]);
    if (operation.repeat !== undefined) {
      if (Object.keys(operation).length !== 1)
        throw new TypeError("Repeat cannot include type or params");
      const repeat = object(operation.repeat, "repeat", ["as", "count", "operations"]);
      return {
        as: string(repeat.as, "Repeat variable name", 128),
        count:
          variableName(repeat.count) ?? integer(repeat.count, "Repeat count", 0, MAX_OPERATIONS),
        operations: parseOperations(repeat.operations, depth + 1),
      };
    }
    const type = string(operation.type, "Operation type", 128);
    if (type === "Batch" || !Object.hasOwn(registry, type))
      throw new Error(`Expected a public leaf command, got ${type}`);
    return { type, params: object(operation.params, "Operation params") };
  });
}

function expandOperations(operations: Operation[], vars: JsonObject) {
  const scope = new Map(Object.entries(vars));
  const resolveVar = (name: string): JsonValue => {
    const result = scope.get(name);
    if (result === undefined) throw new Error(`Unknown variable: ${name}`);
    return result;
  };
  const substitute = (value: JsonValue): JsonValue => {
    if (Array.isArray(value)) return value.map(substitute);
    if (value === null || typeof value !== "object") return value;
    const name = variableName(value);
    if (name !== undefined) return resolveVar(name);
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, substitute(child)]),
    );
  };
  const commands: { type: string; params: JsonValue }[] = [];
  const batch = { type: "Batch", params: { commands } };
  let remaining = MAX_COMMAND_BYTES - Buffer.byteLength(JSON.stringify(batch));
  let visits = 0;
  const expand = (entries: Operation[]) => {
    for (const entry of entries) {
      if (++visits > MAX_OPERATIONS * (MAX_REPEAT_DEPTH + 1))
        throw new RangeError("Repeat expansion work limit exceeded");
      if ("operations" in entry) {
        const count =
          typeof entry.count === "number"
            ? entry.count
            : integer(resolveVar(entry.count), "Repeat count", 0, MAX_OPERATIONS);
        if (entry.operations.length === 0) continue;
        const outer = scope.get(entry.as);
        for (let i = 0; i < count; i++) {
          scope.set(entry.as, i);
          expand(entry.operations);
        }
        if (outer === undefined) scope.delete(entry.as);
        else scope.set(entry.as, outer);
      } else {
        if (commands.length >= MAX_OPERATIONS)
          throw new RangeError(`Script exceeds ${MAX_OPERATIONS} expanded operations`);
        const command = { type: entry.type, params: substitute(entry.params) };
        const comma = commands.length === 0 ? 0 : 1;
        remaining -= comma + measureJson(command, remaining - comma, MAX_JSON_DEPTH);
        commands.push(command);
      }
    }
  };
  expand(operations);
  return batch;
}

function parseExports(value: JsonValue | undefined, base: string): ScriptExport[] {
  if (!Array.isArray(value) || value.length > MAX_EXPORTS)
    throw new TypeError(`exports must be an array of at most ${MAX_EXPORTS} entries`);
  return value.map((entry) => {
    const { format, out, scale, spriteId, frames, tag } = object(entry, "export", [
      "format",
      "out",
      "scale",
      "spriteId",
      "frames",
      "tag",
    ]);
    const path = resolve(base, string(out, "Export out", 4096));
    if (format === "native") {
      if (
        scale !== undefined ||
        spriteId !== undefined ||
        frames !== undefined ||
        tag !== undefined
      )
        throw new TypeError("Native export only accepts format and out");
      return { format, out: path };
    }
    if (format !== "png" && format !== "sheet" && format !== "gif" && format !== "apng")
      throw new TypeError("Export format must be png, sheet, gif, apng or native");
    if (frames !== undefined && (!Array.isArray(frames) || !frames.length || tag !== undefined))
      throw new TypeError("Export frames must be a nonempty array and cannot be used with tag");
    return {
      format,
      out: path,
      scale: scale === undefined ? 1 : integer(scale, "Export scale", 1, 2048),
      ...(spriteId === undefined ? {} : { spriteId: string(spriteId, "Export spriteId", 128) }),
      ...(tag === undefined ? {} : { tag: string(tag, "Export tag", 256) }),
      ...(frames === undefined
        ? {}
        : {
            frames: frames.map((frame) =>
              integer(frame, "Export frame", 0, Number.MAX_SAFE_INTEGER),
            ),
          }),
    };
  });
}

async function readLiveProject({
  projectId,
  daemonUrl,
  configPath,
}: Pick<ReturnType<typeof parseArgs>, "projectId" | "daemonUrl" | "configPath">) {
  const client = await DaemonClient.connect({ daemonUrl, configPath });
  let id = projectId;
  if (id === undefined) {
    const list = await client.json("/api/projects");
    if (!isRecord(list) || !Array.isArray(list.projects))
      throw new Error("Daemon returned an invalid project list");
    if (list.projects.length !== 1)
      throw new Error(
        "Bare --live requires exactly one open daemon project; specify --live PROJECT_ID",
      );
    const item: unknown = list.projects[0];
    if (!isRecord(item)) throw new Error("Daemon returned an invalid project ID");
    id = string(item.id, "Daemon project ID", 128);
  }
  const path = `/api/projects/${encodeURIComponent(string(id, "Project ID", 128))}`;
  const response = await client.json(path);
  if (!isRecord(response) || response.projectId !== id || typeof response.snapshot !== "string")
    throw new Error("Daemon returned an invalid project snapshot");
  const revision = integer(response.revision, "Daemon revision", 0, Number.MAX_SAFE_INTEGER);
  const project = deserializeProject(response.snapshot);
  if (project.id !== id) throw new Error("Daemon snapshot project ID does not match the target");
  return { client, path, project, revision };
}

function stageOutputs(project: Project, exports: ScriptExport[]): Output[] {
  const outputs: Output[] = [];
  let bytes = 0;
  for (const request of exports) {
    const staged =
      request.format === "native"
        ? [{ path: request.out, data: encodeNative(project) }]
        : buildOutputs(project, request);
    for (const output of staged) {
      bytes += output.data.byteLength;
      if (bytes > MAX_STAGED_OUTPUT_BYTES) throw new Error("Script exports exceed 128 MiB");
      outputs.push(output);
    }
  }
  return outputs;
}

export async function runScript(args: readonly string[]): Promise<string> {
  if (args.length === 2 && args[0] === "run" && args[1] === "--help") return HELP;
  const options = parseArgs(args);
  const source = await readScript(options.path);
  measureJson(source, MAX_COMMAND_BYTES, MAX_JSON_DEPTH);
  const script = object(source, "script", ["project", "label", "vars", "operations", "exports"]);
  const base = dirname(options.path);
  const input =
    script.project === undefined ? undefined : string(script.project, "Script project", 4096);
  const label =
    script.label === undefined ? "Run script" : string(script.label, "Script label", 256);
  const vars = script.vars === undefined ? {} : object(script.vars, "vars");
  const exports = parseExports(script.exports, base);
  const batch = expandOperations(parseOperations(script.operations), vars);
  const command = createCommand(batch);
  const descriptor = { type: command.type, params: command.params };
  if (Buffer.byteLength(JSON.stringify(descriptor)) > MAX_COMMAND_BYTES)
    throw new RangeError("Command descriptor exceeds 1 MiB");

  const current = options.live ? await readLiveProject(options) : undefined;
  let project: Project;
  if (current) project = current.project;
  else if (input !== undefined) project = await readNativeProject(resolve(base, input));
  else throw new Error("Script project is required in detached mode");
  const pending = current && {
    command: descriptor,
    expectedRevision: current.revision,
    origin: "user",
    label,
  };
  if (pending && Buffer.byteLength(JSON.stringify(pending)) > MAX_COMMAND_BYTES)
    throw new RangeError("Command request exceeds 1 MiB");
  const audit = !current && project.audit ? new AuditTrail(project) : undefined;
  const patch = new History(project).execute(command, { label });
  if (audit && patch.changes.length) {
    audit.append(project, patch, {
      revision: audit.lastRevision + 1,
      timestamp: new Date().toISOString(),
      origin: "user",
      label,
    });
    project.audit = audit.data;
  }
  const outputs = stageOutputs(project, exports);
  let revision: number | undefined;
  if (current && pending) {
    const expected = current.revision + (patch.changes.length === 0 ? 0 : 1);
    if (!Number.isSafeInteger(expected)) throw new Error("Daemon project revision is exhausted");
    await checkOutputPaths(outputs);
    const response = await current.client.json(`${current.path}/commands`, pending);
    if (!isRecord(response) || response.revision !== expected)
      throw new Error(
        "Daemon returned an unexpected revision; inspect current state before retrying",
      );
    revision = expected;
  }
  try {
    await writeOutputs(outputs);
  } catch (error) {
    if (revision === undefined) throw error;
    const confirmed = patch.changes.length ? "Live edit committed" : "Live project confirmed";
    throw new Error(
      `${confirmed} at revision ${revision}, but writing output failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error },
    );
  }
  const count = batch.params.commands.length;
  return `Applied ${count} operation${count === 1 ? "" : "s"}${revision === undefined ? "" : ` at revision ${revision}`}. Exported ${outputs.length} file${outputs.length === 1 ? "" : "s"}.\n`;
}
