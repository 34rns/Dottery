import { deserializeProject, type Project } from "@dottery/core";
import { invertPatch } from "@dottery/core/commands";
import type {
  HistoryState,
  Origin,
  ServerMessage,
  SnapshotMessage,
} from "@dottery/daemon/protocol";

export const MAX_TRANSPORT_BYTES = 128 * 1024 * 1024;
export const MAX_COMMAND_BYTES = 1024 * 1024;
export const DEFAULT_DAEMON_URL = "http://127.0.0.1:7433";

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
  if (type !== "snapshot" && type !== "patch" && type !== "resync")
    throw new Error("Unknown server message.");
  const value = object(input, [
    "type",
    "projectId",
    "revision",
    "history",
    ...(type === "snapshot" ? ["snapshot"] : type === "patch" ? ["origin", "patch"] : ["origin"]),
  ]);
  const common = {
    projectId: boundedId(value.projectId),
    revision: count(value.revision),
    history: historyState(value.history),
  };
  if (type === "snapshot") {
    if (typeof value.snapshot !== "string" || value.snapshot.length > MAX_TRANSPORT_BYTES)
      throw new Error("Invalid snapshot transport size.");
    return { type, ...common, snapshot: value.snapshot };
  }
  if (typeof value.origin !== "string" || !/^(user|ai:[A-Za-z0-9._-]{1,96})$/.test(value.origin))
    throw new Error("Invalid command origin.");
  const origin = value.origin as Origin;
  if (type === "resync") return { type, ...common, origin };
  // Public core validation owns the complete patch format; invert twice keeps an owned copy.
  const patch = invertPatch(invertPatch(value.patch));
  if (patch.projectId !== common.projectId || !patch.changes.length)
    throw new Error("Invalid committed patch.");
  return { type, ...common, origin, patch };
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
