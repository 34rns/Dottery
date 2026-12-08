import { parseRecoveryRecord, type RecoveryRecord } from "./record.js";

export const RECOVERY_DB_NAME = "dottery.recovery.v1";
export const RECOVERY_STORE = "recovery";
export const RECOVERY_KEY = "current";
export type RecoveryExpectation = string | null | undefined;

export class RecoveryConflictError extends Error {
  constructor() {
    super(
      "Recovery changed in another session or has an unanswered file. Reload to review it; the stored file was kept.",
    );
    this.name = "RecoveryConflictError";
  }
}

/** undefined is an empty slot; null is an existing corrupt envelope without an ID. */
export function recoveryExpectation(value: unknown): RecoveryExpectation {
  if (value === undefined) return undefined;
  if (value && typeof value === "object" && "id" in value && typeof value.id === "string") {
    return value.id;
  }
  return null;
}

export function recoveryAbort(): DOMException {
  return new DOMException("Recovery work was canceled.", "AbortError");
}

function openDatabase(signal?: AbortSignal): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(recoveryAbort());
    let request: IDBOpenDBRequest;
    let settled = false;
    const fail = (cause: unknown) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      reject(cause);
    };
    const abort = () => fail(recoveryAbort());
    try {
      request = indexedDB.open(RECOVERY_DB_NAME, 1);
    } catch (cause) {
      fail(cause);
      return;
    }
    signal?.addEventListener("abort", abort, { once: true });
    request.onupgradeneeded = () => request.result.createObjectStore(RECOVERY_STORE);
    request.onerror = () => fail(request.error ?? new Error("IndexedDB could not open."));
    request.onblocked = () =>
      fail(new Error("Recovery storage is blocked. Close other Dottery tabs and retry."));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (settled || signal?.aborted) {
        db.close();
        fail(recoveryAbort());
        return;
      }
      settled = true;
      signal?.removeEventListener("abort", abort);
      resolve(db);
    };
  });
}

async function transaction(
  change?: { expectedId: RecoveryExpectation; record?: RecoveryRecord },
  signal?: AbortSignal,
): Promise<unknown> {
  const db = await openDatabase(signal);
  try {
    if (signal?.aborted) throw recoveryAbort();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(
        RECOVERY_STORE,
        change ? "readwrite" : "readonly",
        change ? { durability: "strict" } : undefined,
      );
      const store = tx.objectStore(RECOVERY_STORE);
      let value: unknown, failure: unknown;
      const abort = () => {
        failure = recoveryAbort();
        // A completed transaction cannot be undone; its complete event still owns the result.
        try {
          tx.abort();
        } catch {
          /* already committed */
        }
      };
      signal?.addEventListener("abort", abort, { once: true });
      const cleanup = () => signal?.removeEventListener("abort", abort);
      tx.oncomplete = () => {
        cleanup();
        resolve(value);
      };
      tx.onabort = () => {
        cleanup();
        reject(failure ?? tx.error ?? new Error("Recovery transaction was interrupted."));
      };
      const request = store.get(RECOVERY_KEY);
      request.onsuccess = () => {
        value = request.result;
        if (!change) return;
        try {
          if (signal?.aborted) throw recoveryAbort();
          if (recoveryExpectation(value) !== change.expectedId) throw new RecoveryConflictError();
          if (change.record) store.put(change.record, RECOVERY_KEY);
          else store.delete(RECOVERY_KEY);
        } catch (cause) {
          failure = cause;
          tx.abort();
        }
      };
    });
  } finally {
    db.close();
  }
}

/** Raw unknown is intentional: the gate must let users discard a corrupt envelope. */
export function readRecoveryRecord(signal?: AbortSignal): Promise<unknown> {
  return transaction(undefined, signal);
}

/** Compare and put/delete share one transaction; resolve only after its atomic commit. */
export async function writeRecoveryRecord(
  record: RecoveryRecord,
  expectedId: RecoveryExpectation,
  signal?: AbortSignal,
): Promise<void> {
  await transaction({ expectedId, record: parseRecoveryRecord(record) }, signal);
}

export async function discardRecoveryRecord(
  expectedId: RecoveryExpectation,
  signal?: AbortSignal,
): Promise<void> {
  await transaction({ expectedId }, signal);
}

export async function assertRecoveryCurrent(
  expectedId: RecoveryExpectation,
  signal?: AbortSignal,
): Promise<void> {
  if (recoveryExpectation(await readRecoveryRecord(signal)) !== expectedId)
    throw new RecoveryConflictError();
}
