import { expect, test, vi } from "vitest";
import { createAuditConnection } from "./audit.js";

test("the audit listing keeps the recorded edit at the retained baseline", async () => {
  const baseEdit = {
    revision: 42,
    timestamp: "2026-12-09T12:00:00.000Z",
    origin: "ai:brush",
    label: "Block in silhouette",
    rationale: "Establish the shape before adding color.",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        Response.json({
          projectId: "artwork",
          revision: 43,
          baseRevision: 42,
          truncated: true,
          entries: [baseEdit, { ...baseEdit, revision: 43, origin: "user", label: "Shade" }],
        }),
      ),
    ),
  );
  try {
    const reply = await createAuditConnection("http://127.0.0.1:7433", "artwork").list(
      new AbortController().signal,
    );
    expect(reply.entries[0]).toEqual(baseEdit);
    expect(reply.entries.map((entry) => entry.revision)).toEqual([42, 43]);
  } finally {
    vi.unstubAllGlobals();
  }
});
