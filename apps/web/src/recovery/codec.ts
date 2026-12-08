import type { Project } from "@dottery/core";
import { parseRecoveryRecord, type RecoveryRecord } from "./record.js";
import { recoveryAbort } from "./storage.js";

export type NativeRecoveryRequest =
  | { kind: "encode"; project: Project }
  | { kind: "decode"; file: Blob };

function nativeJob<T>(request: NativeRecoveryRequest, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(recoveryAbort());
    let worker: Worker;
    try {
      worker = new Worker(new URL("./native.worker.ts", import.meta.url), { type: "module" });
    } catch (cause) {
      reject(
        new Error("Recovery worker is unavailable. Use Save project to keep a native file.", {
          cause,
        }),
      );
      return;
    }
    const finish = (cause?: unknown, value?: T) => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      worker.terminate();
      if (cause) reject(cause);
      else resolve(value as T);
    };
    const abort = () => finish(recoveryAbort());
    // A stalled encoder must not keep autosave permanently busy.
    const timeout = setTimeout(
      () => finish(new Error("Recovery encoding timed out. Use Save project and retry.")),
      120_000,
    );
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<{ ok: boolean; value?: T; error?: string }>) => {
      if (event.data.ok) finish(undefined, event.data.value);
      else finish(new Error(event.data.error ?? "Native recovery encoding failed."));
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish(new Error("Native recovery worker failed. Use Save project and retry."));
    };
    worker.onmessageerror = () =>
      finish(new Error("Native recovery worker returned unreadable data."));
    try {
      // Structured cloning captures this committed revision once, only when the interval fires.
      worker.postMessage(request);
    } catch (cause) {
      finish(cause);
    }
  });
}

export async function encodeRecoveryRecord(
  project: Project,
  revision: number,
  signal?: AbortSignal,
): Promise<RecoveryRecord> {
  if (!Number.isSafeInteger(revision) || revision < 0)
    throw new Error("Recovery revision must be a nonnegative safe integer.");
  const bytes = await nativeJob<Uint8Array<ArrayBuffer>>({ kind: "encode", project }, signal);
  if (signal?.aborted) throw recoveryAbort();
  return parseRecoveryRecord({
    version: 1,
    id: crypto.randomUUID(),
    savedAt: Date.now(),
    revision,
    file: new Blob([bytes], { type: "application/octet-stream" }),
  });
}

export function decodeRecoveryRecord(value: unknown, signal?: AbortSignal): Promise<Project> {
  const record = parseRecoveryRecord(value);
  return nativeJob<Project>({ kind: "decode", file: record.file }, signal);
}

export function decodeProjectFile(file: Blob, signal?: AbortSignal): Promise<Project> {
  if (file.size === 0 || file.size > 128 * 1024 * 1024)
    return Promise.reject(new Error("Choose a nonempty Dottery project up to 128 MiB."));
  return nativeJob<Project>({ kind: "decode", file }, signal);
}

export function recoveryError(cause: unknown): string {
  return (cause instanceof Error ? cause.message : "Unknown storage error.").slice(0, 1000);
}
