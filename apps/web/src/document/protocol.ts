import {
  type AiReviewState,
  aiReviewStateSchema,
  deserializeProject,
  type EditorControlEvent,
  editorActionSchema,
  type Project,
} from "@dottery/core";
import { invertPatch } from "@dottery/core/commands";
import type {
  HistoryState,
  Origin,
  ServerMessage,
  SnapshotMessage,
  WatchHint,
} from "@dottery/daemon/protocol";

export const MAX_TRANSPORT_BYTES = 128 * 1024 * 1024;
export const MAX_COMMAND_BYTES = 1024 * 1024;
export const DEFAULT_DAEMON_URL = "http://127.0.0.1:7433";
const MAX_EDITOR_SNAPSHOT_BYTES = 2 * 1024 * 1024;
const MAX_AI_REVIEW_BYTES = 2 * 1024 * 1024;

type EditorSnapshot = { sequence: number; actions: EditorControlEvent[] };

export class SharedProjectExistsError extends Error {
  constructor() {
    super("A project with this ID is already open in the daemon.");
  }
}

export function daemonBaseUrl(input: string): string {
  const url = new URL(input);
  if (!/^(http:|ws:)$/.test(url.protocol))
    throw new Error("Use an http or ws loopback daemon URL.");
  if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(url.hostname))
    throw new Error("The daemon URL must use a loopback host.");
  if (url.username || url.password) throw new Error("Daemon URL credentials are not allowed.");
  if (url.pathname !== "/" || url.search || url.hash || /[?#\\]/.test(input))
    throw new Error("Use a daemon base URL without a path, query or fragment.");
  // Reject URL parser normalization of numeric hosts, credentials, paths and dot segments.
  if (!/^(http|ws):\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?\/?$/.test(input))
    throw new Error("Use an unambiguous loopback daemon base URL.");
  url.protocol = "http:";
  return url.origin;
}

export function boundedId(input: unknown): string {
  if (typeof input !== "string" || input.length < 1 || input.length > 128 || !input.trim())
    throw new Error("Invalid project or request ID.");
  return input;
}

function object(
  input: unknown,
  required: string[],
  optional: string[] = [],
): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Invalid message.");
  const value = input as Record<string, unknown>;
  if (
    required.some((key) => !Object.hasOwn(value, key)) ||
    Object.keys(value).some((key) => !required.includes(key) && !optional.includes(key))
  )
    throw new Error("Invalid message fields.");
  return value;
}

function count(input: unknown): number {
  if (typeof input !== "number" || !Number.isSafeInteger(input) || input < 0)
    throw new Error("Invalid revision or history count.");
  return input;
}

export function historyState(input: unknown): HistoryState {
  const value = object(input, ["undoCount", "redoCount"], ["undoLabel", "redoLabel"]);
  const result: HistoryState = {
    undoCount: count(value.undoCount),
    redoCount: count(value.redoCount),
  };
  for (const key of ["undoLabel", "redoLabel"] as const) {
    const label = value[key];
    if (label === undefined) continue;
    if (
      typeof label !== "string" ||
      !label.trim() ||
      label.length > 256 ||
      result[key === "undoLabel" ? "undoCount" : "redoCount"] === 0
    )
      throw new Error("Invalid history label.");
    result[key] = label;
  }
  return result;
}

function boolean(input: unknown): boolean {
  if (typeof input !== "boolean") throw new Error("Invalid Watch control state.");
  return input;
}

function watchHint(input: unknown): WatchHint {
  const value = object(
    input,
    ["mode", "kind", "label"],
    ["spriteId", "layerId", "frameIndex", "points"],
  );
  const { mode, kind, label, spriteId, layerId, frameIndex, points } = value;
  if (mode !== "auto" && typeof mode !== "boolean") throw new Error("Invalid Watch mode.");
  if (
    kind !== "line" &&
    kind !== "fill" &&
    kind !== "pixels" &&
    kind !== "layer" &&
    kind !== "edit"
  )
    throw new Error("Invalid Watch edit kind.");
  if (typeof label !== "string" || !label.trim() || label.length > 256)
    throw new Error("Invalid Watch edit label.");
  let positions: WatchHint["points"];
  if (points !== undefined) {
    if (!Array.isArray(points) || points.length > 1024) throw new Error("Invalid Watch points.");
    positions = points.map((point) => {
      const { x, y } = object(point, ["x", "y"]);
      if (
        typeof x !== "number" ||
        typeof y !== "number" ||
        !Number.isSafeInteger(x) ||
        !Number.isSafeInteger(y)
      )
        throw new Error("Invalid Watch coordinates.");
      return { x, y };
    });
  }
  return {
    mode,
    kind,
    label,
    ...(spriteId === undefined ? {} : { spriteId: boundedId(spriteId) }),
    ...(layerId === undefined ? {} : { layerId: boundedId(layerId) }),
    ...(frameIndex === undefined ? {} : { frameIndex: count(frameIndex) }),
    ...(positions === undefined ? {} : { points: positions }),
  };
}

function parseEditorEvent(input: unknown): EditorControlEvent {
  const {
    type,
    projectId,
    sequence: rawSequence,
    action: rawAction,
    documentRevision,
  } = object(input, ["type", "projectId", "sequence", "action"], ["documentRevision"]);
  const sequence = count(rawSequence);
  if (type !== "editor-control" || !sequence) throw new Error("Invalid editor control event.");
  const action = editorActionSchema.parse(rawAction);
  if (documentRevision !== undefined && action.type !== "selection")
    throw new Error("Only selection controls identify their artwork revision.");
  return {
    type,
    projectId: boundedId(projectId),
    sequence,
    action,
    ...(documentRevision === undefined ? {} : { documentRevision: count(documentRevision) }),
  };
}

export async function readBoundedJson(
  response: Response,
  maxBytes: number,
  description: string,
): Promise<unknown> {
  if (!response.body) throw new Error(`Missing ${description}.`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let json = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maxBytes) throw new Error(`The ${description} exceeds its size limit.`);
      json += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function readEditorSnapshot(
  response: Response,
  projectId: string,
): Promise<EditorSnapshot> {
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("The daemon editor state is unavailable.");
  }
  const { sequence: watermark, actions } = object(
    await readBoundedJson(response, MAX_EDITOR_SNAPSHOT_BYTES, "editor state"),
    ["sequence", "actions"],
  );
  if (!Array.isArray(actions) || actions.length > 128)
    throw new Error("Invalid editor state actions.");
  const sequence = count(watermark);
  let previous = 0;
  return {
    sequence,
    actions: actions.map((input) => {
      const event = parseEditorEvent(input);
      if (event.projectId !== projectId || event.sequence <= previous || event.sequence > sequence)
        throw new Error("Invalid editor state action sequence or project.");
      previous = event.sequence;
      return event;
    }),
  };
}

export async function readAiReview(response: Response): Promise<AiReviewState> {
  const input = await readBoundedJson(response, MAX_AI_REVIEW_BYTES, "AI review state");
  const result = aiReviewStateSchema.safeParse(input);
  if (!result.success) throw new Error("The daemon returned invalid AI review state.");
  return result.data;
}

export function parseServerMessage(input: unknown): ServerMessage {
  const type = (input as { type?: unknown } | null)?.type;
  if (type === "ack") {
    const value = object(input, ["type", "requestId", "revision"]);
    return { type, requestId: boundedId(value.requestId), revision: count(value.revision) };
  }
  if (type === "error") {
    const value = object(input, ["type", "error"], ["requestId"]);
    if (typeof value.error !== "string" || !value.error.trim() || value.error.length > 4096)
      throw new Error("Invalid server error.");
    return {
      type,
      error: value.error,
      ...(value.requestId === undefined ? {} : { requestId: boundedId(value.requestId) }),
    };
  }
  if (type === "watch-state") {
    const value = object(input, ["type", "projectId", "paused"]);
    return { type, projectId: boundedId(value.projectId), paused: boolean(value.paused) };
  }
  if (type === "editor-control") return parseEditorEvent(input);
  if (type === "ai-review-changed") {
    const value = object(input, ["type", "projectId"]);
    return { type, projectId: boundedId(value.projectId) };
  }
  if (type !== "snapshot" && type !== "patch" && type !== "resync")
    throw new Error("Unknown server message.");
  const value = object(
    input,
    [
      "type",
      "projectId",
      "revision",
      "history",
      ...(type === "snapshot" ? ["snapshot"] : type === "patch" ? ["origin", "patch"] : ["origin"]),
    ],
    [type === "snapshot" ? "aiPaused" : "watch"],
  );
  const common = {
    projectId: boundedId(value.projectId),
    revision: count(value.revision),
    history: historyState(value.history),
  };
  if (type === "snapshot") {
    if (typeof value.snapshot !== "string" || value.snapshot.length > MAX_TRANSPORT_BYTES)
      throw new Error("Invalid snapshot transport size.");
    return {
      type,
      ...common,
      snapshot: value.snapshot,
      ...(value.aiPaused === undefined ? {} : { aiPaused: boolean(value.aiPaused) }),
    };
  }
  if (typeof value.origin !== "string" || !/^(user|ai:[A-Za-z0-9._-]{1,96})$/.test(value.origin))
    throw new Error("Invalid command origin.");
  const origin = value.origin as Origin;
  const watch = value.watch === undefined ? undefined : watchHint(value.watch);
  if (watch && origin === "user") throw new Error("Only AI commits can carry Watch details.");
  const edit = { ...common, origin, ...(watch === undefined ? {} : { watch }) };
  if (type === "resync") return { type, ...edit };
  // Public core validation owns the complete patch format; invert twice keeps an owned copy.
  const patch = invertPatch(invertPatch(value.patch));
  if (patch.projectId !== common.projectId || !patch.changes.length)
    throw new Error("Invalid committed patch.");
  return { type, ...edit, patch };
}

export function snapshotProject(message: SnapshotMessage, expectedId: string): Project {
  if (message.projectId !== expectedId) throw new Error("Snapshot project ID does not match.");
  const project = deserializeProject(message.snapshot);
  if (project.id !== expectedId) throw new Error("Snapshot content has a different project ID.");
  return project;
}

export function parseProjectList(input: unknown): { id: string; name: string; revision: number }[] {
  const value = object(input, ["projects"]);
  if (!Array.isArray(value.projects) || value.projects.length > 10_000)
    throw new Error("Invalid project list.");
  const seen = new Set<string>();
  return value.projects.map((entry) => {
    const item = object(entry, ["id", "name", "revision"], ["path"]);
    const id = boundedId(item.id);
    if (
      seen.has(id) ||
      typeof item.name !== "string" ||
      !item.name.trim() ||
      item.name.length > 256 ||
      (item.path !== undefined && typeof item.path !== "string")
    )
      throw new Error("Invalid project list entry.");
    seen.add(id);
    return { id, name: item.name, revision: count(item.revision) };
  });
}

export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : "The operation failed.";
}
