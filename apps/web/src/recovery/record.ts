export const MAX_RECOVERY_BYTES = 128 * 1024 * 1024;

export type RecoveryRecord = {
  version: 1;
  id: string;
  savedAt: number;
  revision: number;
  file: Blob;
};

export function parseRecoveryRecord(value: unknown): RecoveryRecord {
  if (!value || typeof value !== "object") throw new Error("Invalid recovery record.");
  const record = value as Partial<RecoveryRecord>;
  if (
    Object.keys(record).length !== 5 ||
    record.version !== 1 ||
    typeof record.id !== "string" ||
    record.id.length === 0 ||
    record.id.length > 128 ||
    !Number.isSafeInteger(record.savedAt) ||
    (record.savedAt ?? -1) < 0 ||
    (record.savedAt ?? 0) > 8_640_000_000_000_000 ||
    !Number.isSafeInteger(record.revision) ||
    (record.revision ?? -1) < 0 ||
    !(record.file instanceof Blob)
  ) {
    throw new Error("Invalid or unsupported recovery record. Retry or discard this recovery file.");
  }
  if (record.file.size === 0 || record.file.size > MAX_RECOVERY_BYTES) {
    throw new Error("Recovery file must contain native bytes and be at most 128 MiB.");
  }
  return record as RecoveryRecord;
}

export function validateRecoveryInterval(value: number): number {
  if (!Number.isInteger(value) || (value !== 0 && (value < 10 || value > 3600))) {
    throw new Error("Recovery interval must be 0 (off), or 10–3600 seconds.");
  }
  return value;
}
