import { createProject } from "@dottery/core";
import { encodeNative } from "@dottery/core/formats";
import { describe, expect, it } from "vitest";
import { parseRecoveryRecord, validateRecoveryInterval } from "./record.js";

const valid = () => ({
  version: 1,
  id: "recovery-1",
  savedAt: 1_797_120_000_000,
  revision: 7,
  file: new Blob([new Uint8Array(encodeNative(createProject())).buffer]),
});

describe("recovery envelope", () => {
  it("accepts native bytes without copying or decoding them on the drawing thread", () => {
    const record = valid();
    expect(parseRecoveryRecord(record)).toBe(record);
  });

  it.each([
    ["future version", { version: 2 }],
    ["missing identity", { id: "" }],
    ["oversized identity", { id: "x".repeat(129) }],
    ["fractional revision", { revision: 0.5 }],
    ["unsafe revision", { revision: Number.MAX_SAFE_INTEGER + 1 }],
    ["negative date", { savedAt: -1 }],
    ["nonfinite date", { savedAt: Number.NaN }],
    ["unrenderable date", { savedAt: Number.MAX_SAFE_INTEGER }],
    ["plain byte payload", { file: new Uint8Array([1, 2, 3]) }],
    ["empty file", { file: new Blob([]) }],
    ["unexpected metadata", { other: true }],
  ])("rejects %s before decoding", (_name, patch) => {
    expect(() => parseRecoveryRecord({ ...valid(), ...patch })).toThrow(/recovery/i);
  });

  it("rejects a file larger than the native 128 MiB input cap before reading it", () => {
    const file = new Blob([]);
    Object.defineProperty(file, "size", { value: 128 * 1024 * 1024 + 1 });
    expect(() => parseRecoveryRecord({ ...valid(), file })).toThrow(/128 MiB/);
  });

  it.each([0, 10, 60, 3600])("accepts a recovery interval of %s seconds", (value) => {
    expect(validateRecoveryInterval(value)).toBe(value);
  });

  it.each([-1, 1, 9, 10.1, 3601, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects an invalid interval of %s seconds",
    (value) => {
      expect(() => validateRecoveryInterval(value)).toThrow(/0.*10.*3600/);
    },
  );
});
