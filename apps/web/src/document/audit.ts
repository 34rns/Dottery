import { type AuditEntry, MAX_DIMENSION } from "@dottery/core";
import { parseOrigin } from "@dottery/daemon/protocol";
import { MAX_TRANSPORT_BYTES, readBoundedJson } from "./protocol.js";

type AuditTrail = {
  baseRevision: number;
  revision: number;
  truncated: boolean;
  entries: AuditEntry[];
};

export type AuditImage = { revision: number; image: string; width: number; height: number };
export type ReplayFormat = "gif" | "sequence";
export type ReplayFile = { filename: string; mime: string; base64: string };
type ReplayExport = { revision: number; files: ReplayFile[] };
type AuditAction =
  | { type: "restore"; revision: number; expectedRevision: number }
  | { type: "export"; format: ReplayFormat; spriteId: string; frame: number; speed: number };

export interface AuditConnection {
  list(signal: AbortSignal): Promise<AuditTrail>;
  image(
    revision: number,
    spriteId: string,
    frame: number,
    signal: AbortSignal,
  ): Promise<AuditImage>;
  export(
    format: ReplayFormat,
    spriteId: string,
    frame: number,
    speed: number,
    signal: AbortSignal,
  ): Promise<ReplayExport>;
  restore(revision: number, expectedRevision: number): Promise<{ revision: number }>;
}

const pngPrefix = "data:image/png;base64,";
const invalidReplay = "The daemon returned invalid replay data.";
const unconfirmedRestore =
  "Could not confirm the restore. Check the current revision before trying again.";

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(invalidReplay);
  return value as Record<string, unknown>;
}

function revisionNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error(invalidReplay);
  return value;
}

function base64(value: unknown): value is string {
  return (
    typeof value === "string" && value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}

function file(value: unknown, format: ReplayFormat): ReplayFile {
  const { filename, mime, base64: data } = record(value);
  if (
    typeof filename !== "string" ||
    !filename.trim() ||
    filename.length > 256 ||
    filename === "." ||
    filename === ".." ||
    /[/\\\p{Cc}]/u.test(filename) ||
    typeof mime !== "string" ||
    (format === "gif"
      ? mime !== "image/gif"
      : !["image/png", "application/zip", "application/json"].includes(mime)) ||
    !base64(data)
  )
    throw new Error(invalidReplay);
  return { filename, mime, base64: data };
}

export function createAuditConnection(base: string, projectId: string): AuditConnection {
  const route = `${base}/api/projects/${encodeURIComponent(projectId)}/audit`;

  async function request(
    maxBytes: number,
    fallback: string,
    options: { query?: URLSearchParams; signal?: AbortSignal; body?: AuditAction },
  ) {
    const deadline = AbortSignal.timeout(options.body?.type === "export" ? 30_000 : 10_000);
    const response = await fetch(options.query ? `${route}?${options.query}` : route, {
      cache: "no-store",
      redirect: "error",
      signal: options.signal ? AbortSignal.any([options.signal, deadline]) : deadline,
      ...(options.body
        ? {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(options.body),
          }
        : {}),
    }).catch(() => {
      throw new Error(fallback);
    });
    if (!response.ok) {
      const reply = (await readBoundedJson(response, 8192, "replay error").catch(() => null)) as {
        error?: unknown;
      } | null;
      throw new Error(
        typeof reply?.error === "string" && reply.error.trim()
          ? reply.error.slice(0, 512)
          : fallback,
      );
    }
    const reply = await readBoundedJson(response, maxBytes, "replay response")
      .then(record)
      .catch(() => {
        throw new Error(fallback);
      });
    if (reply.projectId !== projectId) throw new Error(fallback);
    return reply;
  }

  return {
    async list(signal) {
      const reply = await request(2 * 1024 * 1024, "Could not load the audit trail.", { signal });
      const baseRevision = revisionNumber(reply.baseRevision);
      const revision = revisionNumber(reply.revision);
      const { truncated, entries } = reply;
      if (baseRevision > revision || typeof truncated !== "boolean" || !Array.isArray(entries))
        throw new Error(invalidReplay);
      let previous = baseRevision;
      const parsed = entries.map((value, index): AuditEntry => {
        const entry = record(value);
        const entryRevision = revisionNumber(entry.revision);
        const { timestamp, label, rationale } = entry;
        if (
          (index === 0 ? entryRevision > baseRevision + 1 : entryRevision !== previous + 1) ||
          entryRevision > revision ||
          typeof timestamp !== "string" ||
          typeof label !== "string" ||
          !label.trim() ||
          label.length > 256 ||
          (rationale !== undefined && typeof rationale !== "string")
        )
          throw new Error(invalidReplay);
        const date = new Date(timestamp);
        if (!Number.isFinite(date.getTime())) throw new Error(invalidReplay);
        previous = entryRevision;
        return {
          revision: entryRevision,
          timestamp: date.toISOString(),
          origin: parseOrigin(entry.origin),
          label,
          ...(rationale === undefined ? {} : { rationale }),
        };
      });
      if (previous !== revision) throw new Error(invalidReplay);
      return { baseRevision, revision, truncated, entries: parsed };
    },
    async image(revision, spriteId, frame, signal) {
      const query = new URLSearchParams({
        revision: String(revision),
        spriteId,
        frame: String(frame),
      });
      const reply = await request(24 * 1024 * 1024, "Could not load the revision preview.", {
        query,
        signal,
      });
      const { image } = reply;
      const width = revisionNumber(reply.width);
      const height = revisionNumber(reply.height);
      if (
        reply.revision !== revision ||
        !width ||
        !height ||
        width > MAX_DIMENSION ||
        height > MAX_DIMENSION ||
        typeof image !== "string" ||
        !image.startsWith(pngPrefix) ||
        !base64(image.slice(pngPrefix.length))
      )
        throw new Error(invalidReplay);
      return { revision, image, width, height };
    },
    async export(format, spriteId, frame, speed, signal) {
      const reply = await request(MAX_TRANSPORT_BYTES, "Could not prepare a replay download.", {
        signal,
        body: { type: "export", format, spriteId, frame, speed },
      });
      const revision = revisionNumber(reply.revision);
      if (
        !Array.isArray(reply.files) ||
        !reply.files.length ||
        (format === "gif" && reply.files.length !== 1)
      )
        throw new Error(invalidReplay);
      return { revision, files: reply.files.map((value) => file(value, format)) };
    },
    async restore(revision, expectedRevision) {
      try {
        const reply = await request(8192, unconfirmedRestore, {
          body: { type: "restore", revision, expectedRevision },
        });
        return { revision: revisionNumber(reply.revision) };
      } catch (cause) {
        if (cause instanceof Error && cause.message !== invalidReplay) throw cause;
        throw new Error(unconfirmedRestore);
      }
    },
  };
}
