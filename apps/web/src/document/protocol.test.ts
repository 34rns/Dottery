import { describe, expect, test } from "vitest";
import { daemonBaseUrl, parseProjectList, parseServerMessage } from "./protocol.js";

describe("loopback browser boundary", () => {
  test.each([
    ["http://127.0.0.1:7433", "http://127.0.0.1:7433"],
    ["ws://localhost:7433/", "http://localhost:7433"],
    ["http://[::1]:7433", "http://[::1]:7433"],
  ])("normalizes supported base %s", (input, expected) => {
    expect(daemonBaseUrl(input)).toBe(expected);
  });

  test.each([
    "http://127.1:7433",
    "http://2130706433:7433",
    "http://0x7f000001:7433",
    "http://127.0.0.1:7433/../",
    "http://127.0.0.1:7433/?",
    "http://127.0.0.1:7433/#",
    "http://127.0.0.1:7433?key=secret",
    "http://name:secret@localhost:7433",
    "http://localhost.evil.example:7433",
    "http://127.0.0.1:7433\\api",
    "file:///localhost",
    "http://localhost:7433/api/",
    "http://localhost:99999",
    " http://localhost:7433",
  ])("rejects ambiguous or non-loopback base %s", (input) => {
    expect(() => daemonBaseUrl(input)).toThrow();
  });

  test("strict project list parsing strips private optional paths and rejects duplicate IDs", () => {
    expect(
      parseProjectList({ projects: [{ id: "one", name: "One", revision: 0, path: "hidden" }] }),
    ).toEqual([{ id: "one", name: "One", revision: 0 }]);
    expect(() =>
      parseProjectList({
        projects: [
          { id: "one", name: "One", revision: 0 },
          { id: "one", name: "Other", revision: 1 },
        ],
      }),
    ).toThrow();
    expect(() =>
      parseProjectList({ projects: [{ id: "one", name: "One", revision: 0, extra: true }] }),
    ).toThrow();
  });

  test("strict ack/error parsing rejects unsafe revisions, IDs and unknown fields", () => {
    expect(
      parseServerMessage({ type: "error", requestId: "one", error: "A visible error" }),
    ).toEqual({ type: "error", requestId: "one", error: "A visible error" });
    for (const input of [
      { type: "ack", requestId: "one", revision: Number.MAX_SAFE_INTEGER + 1 },
      { type: "ack", requestId: " ", revision: 1 },
      { type: "ack", requestId: "one", revision: 1, extra: true },
      { type: "error", error: "" },
      {
        type: "snapshot",
        projectId: "one",
        revision: 0,
        snapshot: "{}",
        history: { undoCount: 0, redoCount: 0, undoLabel: "Bad" },
      },
    ])
      expect(() => parseServerMessage(input)).toThrow();
  });
});
