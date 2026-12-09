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

  test("Watch hints use bounded integer sprite coordinates and accept only AI origins", () => {
    const control = { type: "watch-state", projectId: "one", paused: true };
    expect(parseServerMessage(control)).toEqual(control);
    expect(() => parseServerMessage({ ...control, paused: 1 })).toThrow();
    const resync = {
      type: "resync",
      projectId: "one",
      revision: 1,
      origin: "ai:studio",
      history: { undoCount: 1, redoCount: 0 },
      watch: { mode: true, kind: "fill", label: "Flood fill", points: [{ x: -2, y: 4 }] },
    };
    expect(parseServerMessage(resync)).toEqual(resync);
    expect(() => parseServerMessage({ ...resync, origin: "user" })).toThrow();
    expect(() =>
      parseServerMessage({ ...resync, watch: { ...resync.watch, points: [{ x: 0.5, y: 4 }] } }),
    ).toThrow();
  });

  test("editor control events use the separate sequence and strict typed action schema", () => {
    const message = {
      type: "editor-control",
      projectId: "one",
      sequence: 7,
      action: { type: "zoom", zoom: 8 },
    };
    expect(parseServerMessage(message)).toEqual(message);
    expect(() => parseServerMessage({ ...message, sequence: 0 })).toThrow();
    expect(() => parseServerMessage({ ...message, revision: 7 })).toThrow();
    expect(() => parseServerMessage({ ...message, action: { type: "zoom", zoom: 1.5 } })).toThrow();
    expect(() =>
      parseServerMessage({ ...message, action: { type: "settings", autosaveSeconds: 0 } }),
    ).toThrow();
  });

  test("AI review notifications invalidate only their project and carry no review data", () => {
    const message = { type: "ai-review-changed", projectId: "one" };
    expect(parseServerMessage(message)).toEqual(message);
    expect(() => parseServerMessage({ ...message, revision: 1 })).toThrow();
    expect(() => parseServerMessage({ ...message, projectId: " " })).toThrow();
  });

  test("only selection controls can identify their confirmed artwork revision", () => {
    const selection = {
      type: "editor-control",
      projectId: "one",
      sequence: 7,
      action: {
        type: "selection",
        target: { spriteId: "sprite", layerId: "layer", frameIndex: 0 },
        mask: null,
      },
    };
    expect(parseServerMessage(selection)).toEqual(selection);
    expect(parseServerMessage({ ...selection, documentRevision: 0 })).toEqual({
      ...selection,
      documentRevision: 0,
    });
    for (const documentRevision of [null, -1, "3", 2.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => parseServerMessage({ ...selection, documentRevision })).toThrow();
    }
    expect(() =>
      parseServerMessage({ ...selection, action: { type: "fit" }, documentRevision: 3 }),
    ).toThrow();
  });
});
