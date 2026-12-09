import { Buffer } from "node:buffer";
import { mkdtemp, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canvasProposalSchema,
  createCel,
  createFrame,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  type Sprite,
  serializeProject,
} from "@dottery/core";
import { decodePng } from "@dottery/core/formats";
import { afterEach, beforeEach, expect, test } from "vitest";
import WebSocket from "ws";
import { type DaemonHandle, startDaemon } from "./index.js";
import { EDITOR_SUBPROTOCOL } from "./protocol.js";

const projectPath = "/api/projects/proposals-test";
const proposalsPath = `${projectPath}/proposals`;
const editorOrigin = "http://127.0.0.1:4173";
const red = { r: 240, g: 40, b: 20, a: 255 };
let daemon: DaemonHandle;
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "dottery-proposals-"));
  daemon = await startDaemon({
    configPath: join(directory, "daemon.json"),
    port: 0,
    allowedOrigins: [editorOrigin],
  });
});

afterEach(async () => {
  await daemon?.close();
  await rm(directory, { recursive: true, force: true });
});

async function request(path: string, body?: unknown, auth: "ai" | "editor" | "both" = "ai") {
  const response = await fetch(`${daemon.url}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      ...(auth === "ai" ? {} : { origin: editorOrigin }),
      ...(auth === "editor" ? {} : { authorization: `Bearer ${daemon.token}` }),
    },
    signal: AbortSignal.timeout(3000),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, value: (await response.json()) as unknown };
}

async function createArtwork(options: Partial<Sprite> = {}) {
  const snapshot = serializeProject(
    createProject({
      id: "proposals-test",
      palettes: [createPalette({ id: "palette" })],
      sprites: [
        createSprite({
          id: "sprite",
          name: "Sprite",
          width: 4,
          height: 1,
          paletteId: "palette",
          frames: [createFrame(), createFrame({ index: 1 })],
          layers: [createLayer({ id: "ink" }), createLayer({ id: "overlay" })],
          cels: [
            createCel({ layerId: "ink", frameIndex: 0, buffer: createRgbaBuffer(4, 1) }),
            createCel({ layerId: "ink", frameIndex: 1, buffer: createRgbaBuffer(4, 1) }),
            createCel({ layerId: "overlay", frameIndex: 0, buffer: createRgbaBuffer(4, 1) }),
          ],
          ...options,
        }),
      ],
    }),
  );
  expect((await request("/api/projects", { snapshot })).status).toBe(200);
  return snapshot;
}

function paint(x: number, layerId = "ink", frameIndex = 0, color = red) {
  return {
    type: "SetPixels",
    params: { target: { spriteId: "sprite", layerId, frameIndex }, pixels: [{ x, y: 0, color }] },
  };
}

function creation(operations: unknown[] = [paint(0)], options: { expectedAiEpoch?: number } = {}) {
  return {
    type: "propose",
    spriteId: "sprite",
    frame: 0,
    label: "Place accent",
    operations,
    ...options,
  };
}

async function propose(input = creation()) {
  const response = await request(proposalsPath, input);
  expect(response.status).toBe(200);
  return canvasProposalSchema.parse(response.value);
}

function decide(id: string, accept = true, auth: "ai" | "editor" | "both" = "editor") {
  return request(proposalsPath, { type: "decide", id, accept }, auth);
}

function preview(uri: string | null) {
  expect(uri).toMatch(/^data:image\/png;base64,/u);
  return decodePng(Buffer.from(uri?.split(",")[1] ?? "", "base64"));
}

test.each([0, 1])(
  "commits an exact detached preview on frame %i as one shared Undo",
  async (frame) => {
    const snapshot = await createArtwork();
    expect((await request(proposalsPath)).status).toBe(404);
    const pending = await propose({
      ...creation([paint(0, "ink", frame), paint(2, "ink", frame)]),
      frame,
    });
    expect(pending).toMatchObject({
      label: "Place accent",
      spriteId: "sprite",
      frame,
      baseRevision: 0,
      decision: "pending",
    });
    expect(preview(pending.before)).toMatchObject({
      width: 4,
      height: 1,
      data: new Uint8ClampedArray(16),
    });
    expect([...preview(pending.after).data]).toEqual([
      240, 40, 20, 255, 0, 0, 0, 0, 240, 40, 20, 255, 0, 0, 0, 0,
    ]);
    expect((await request(`${projectPath}/ai`, undefined, "editor")).value).toMatchObject({
      proposal: pending,
    });
    expect((await request(projectPath)).value).toMatchObject({
      snapshot,
      revision: 0,
      history: { undoCount: 0 },
    });
    expect((await request(proposalsPath, creation())).status).toBe(409);

    expect(await decide(pending.id)).toMatchObject({
      status: 200,
      value: { id: pending.id, decision: "accepted" },
    });
    expect((await request(`${proposalsPath}?id=${pending.id}`)).value).toMatchObject({
      decision: "accepted",
    });
    expect((await request(projectPath)).value).toMatchObject({
      revision: 1,
      history: { undoCount: 1, undoLabel: "Place accent" },
    });
    const exportResponse = await fetch(`${daemon.url}${projectPath}/export`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${daemon.token}` },
      signal: AbortSignal.timeout(3000),
      body: JSON.stringify({ format: "png", spriteId: "sprite", options: { frames: [frame] } }),
    });
    expect(exportResponse.status).toBe(200);
    expect(decodePng(new Uint8Array(await exportResponse.arrayBuffer()))).toEqual(
      preview(pending.after),
    );
    expect((await decide(pending.id)).status).toBe(409);
    expect((await request(`${projectPath}/undo`, { origin: "user" }, "editor")).status).toBe(200);
    expect((await request(projectPath)).value).toMatchObject({
      snapshot,
      revision: 2,
      history: { undoCount: 0 },
    });
  },
);

test("accepts the advertised operation count and rejects a larger request before staging", async () => {
  await createArtwork();
  const operations = Array.from({ length: 512 }, () => paint(0));
  expect((await request(proposalsPath, creation([...operations, paint(1)]))).status).toBe(400);
  expect((await propose(creation(operations))).decision).toBe("pending");
});

test("separates Bearer proposals from editor decisions; rejection leaves artwork alone", async () => {
  const snapshot = await createArtwork();
  expect((await request(proposalsPath, creation(), "editor")).status).toBe(403);
  const pending = await propose();
  expect((await decide(pending.id, true, "ai")).status).toBe(403);
  expect((await decide(pending.id, true, "both")).status).toBe(403);
  expect(await decide(pending.id, false)).toMatchObject({
    status: 200,
    value: { id: pending.id, decision: "rejected" },
  });
  const next = await propose(creation([paint(1)]));
  expect(next.id).not.toBe(pending.id);
  expect((await request(proposalsPath)).value).toMatchObject({ id: next.id, decision: "pending" });
  expect((await request(`${proposalsPath}?id=${pending.id}`)).value).toMatchObject({
    decision: "rejected",
  });
  expect((await request(projectPath)).value).toMatchObject({
    snapshot,
    revision: 0,
    history: { undoCount: 0 },
  });
});

test("invalidates editor proposal state immediately after an intervening manual revision", async () => {
  await createArtwork();
  const socket = new WebSocket(
    `${daemon.url.replace("http", "ws")}${projectPath}/events`,
    EDITOR_SUBPROTOCOL,
    { origin: editorOrigin },
  );
  const events: string[] = [];
  socket.on("message", (data) =>
    events.push((JSON.parse(data.toString()) as { type: string }).type),
  );
  try {
    await expect.poll(() => events).toEqual(["snapshot"]);
    const pending = await propose();
    await expect.poll(() => events).toEqual(["snapshot", "ai-review-changed"]);
    expect(
      (await request(`${projectPath}/commands`, { origin: "user", command: paint(3) }, "editor"))
        .status,
    ).toBe(200);
    await expect
      .poll(() => events)
      .toEqual(["snapshot", "ai-review-changed", "patch", "ai-review-changed"]);
    expect((await request(`${projectPath}/ai`, undefined, "editor")).value).toMatchObject({
      proposal: { id: pending.id, decision: "stale" },
    });
    expect((await decide(pending.id)).status).toBe(409);
    expect((await request(projectPath)).value).toMatchObject({
      revision: 1,
      history: { undoCount: 1 },
    });
  } finally {
    socket.close();
  }
});

test("STOP stales the proposal and Resume cannot admit an older MCP epoch", async () => {
  const snapshot = await createArtwork();
  const pending = await propose(creation([paint(0)], { expectedAiEpoch: 0 }));
  expect((await request(`${projectPath}/ai/stop`, {}, "editor")).status).toBe(200);
  expect((await request(`${proposalsPath}?id=${pending.id}`)).value).toMatchObject({
    decision: "stale",
  });
  expect((await request(proposalsPath, creation())).status).toBe(409);
  expect(
    (await request(`${projectPath}/ai`, { type: "resume", expectedEpoch: 1 }, "editor")).status,
  ).toBe(200);
  expect((await request(proposalsPath, creation([paint(1)], { expectedAiEpoch: 0 }))).status).toBe(
    409,
  );
  expect((await decide(pending.id)).status).toBe(409);
  expect((await propose(creation([paint(1)], { expectedAiEpoch: 1 }))).decision).toBe("pending");
  expect((await request(projectPath)).value).toMatchObject({
    snapshot,
    revision: 0,
    history: { undoCount: 0 },
  });
});

test("priority STOP fences a proposal whose JSON body arrives after its headers", async () => {
  const snapshot = await createArtwork();
  const payload = JSON.stringify(creation());
  const held = httpRequest(`${daemon.url}${proposalsPath}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${daemon.token}` },
  });
  const response = new Promise<{ code: number | undefined; text: string }>((resolve, reject) => {
    held.on("error", reject);
    held.on("response", (reply) => {
      reply.setEncoding("utf8");
      let text = "";
      reply.on("data", (chunk: string) => {
        text += chunk;
      });
      reply.on("end", () => resolve({ code: reply.statusCode, text }));
    });
  });
  held.write(payload.slice(0, 8));
  try {
    expect((await request(`${projectPath}/ai?epoch=1`)).status).toBe(200);
    expect((await request(`${projectPath}/ai/stop`, {}, "editor")).status).toBe(200);
  } finally {
    held.end(payload.slice(8));
  }
  expect(await response).toMatchObject({
    code: 409,
    text: expect.stringMatching(/discard the old edit/u),
  });
  expect((await request(proposalsPath)).status).toBe(404);
  expect((await request(projectPath)).value).toMatchObject({ snapshot, revision: 0 });
});

test("rechecks scope and checkpoint gates when a pending proposal is accepted", async () => {
  const snapshot = await createArtwork();
  const pending = await propose();
  const locked = { readOnly: false, protectedLayers: ["ink"], allowedLayers: null, region: null };
  const configure = (scope: typeof locked) =>
    request(`${projectPath}/ai`, { type: "configure", scope }, "editor");
  expect((await configure(locked)).status).toBe(200);
  expect(await decide(pending.id)).toMatchObject({
    status: 409,
    value: { error: expect.stringMatching(/protected/u) },
  });
  expect((await decide(pending.id, false)).status).toBe(200);
  expect((await request(proposalsPath, creation())).status).toBe(409);
  expect((await configure({ ...locked, protectedLayers: [], readOnly: true })).status).toBe(200);
  expect((await request(proposalsPath, creation())).status).toBe(409);
  expect((await configure({ ...locked, protectedLayers: [] })).status).toBe(200);
  const next = await propose();

  expect(
    (await request(`${projectPath}/ai`, { type: "configure", mode: "checkpoints" }, "editor"))
      .status,
  ).toBe(200);
  expect(
    (await request(`${projectPath}/ai`, { type: "submit", stage: "Review", summary: "Inspect" }))
      .status,
  ).toBe(200);
  expect(await decide(next.id)).toMatchObject({
    status: 409,
    value: { error: expect.stringMatching(/checkpoint/u) },
  });
  expect((await decide(next.id, false)).status).toBe(200);
  expect((await request(proposalsPath, creation())).status).toBe(409);
  expect((await request(projectPath)).value).toMatchObject({
    snapshot,
    revision: 0,
    history: { undoCount: 0 },
  });
});

test.each([
  { frameIndex: 0, x: 2, status: 200 },
  { frameIndex: 0, x: -1, status: 400 },
  { frameIndex: 1, x: 2, status: 400 },
])(
  "checks every linked placement at frame $frameIndex and offset $x",
  async ({ frameIndex, x, status }) => {
    const owner = createCel({ layerId: "ink", frameIndex: 0, buffer: createRgbaBuffer(2, 1) });
    const snapshot = await createArtwork({
      cels: [owner, createLinkedCel(owner, { layerId: "overlay", frameIndex, x })],
    });
    const response = await request(proposalsPath, creation());
    expect(response.status).toBe(status);
    if (status === 200) {
      const found = canvasProposalSchema.parse(response.value);
      expect([...preview(found.after).data]).toEqual([
        240, 40, 20, 255, 0, 0, 0, 0, 240, 40, 20, 255, 0, 0, 0, 0,
      ]);
      expect((await decide(found.id)).status).toBe(200);
    } else expect((await request(projectPath)).value).toMatchObject({ snapshot, revision: 0 });
  },
);

test("rejects invisible, cross-frame, empty, and structural edits before review", async () => {
  const snapshot = await createArtwork();
  const overlap = [paint(0), paint(0, "overlay", 0, { r: 10, g: 90, b: 20, a: 255 })];
  for (const operations of [
    [paint(0, "ink", 1)],
    [paint(0), paint(0, "ink", 0, { ...red, a: 0 })],
    overlap,
    [paint(4)],
    [paint(0), { type: "RemoveLayer", params: { spriteId: "sprite", layerId: "overlay" } }],
    [],
  ])
    expect((await request(proposalsPath, creation(operations))).status).toBe(400);
  expect(
    await request(proposalsPath, { ...creation([paint(0, "overlay", 1)]), frame: 1 }),
  ).toMatchObject({
    status: 400,
    value: { error: expect.stringMatching(/existing image cels/u) },
  });
  expect((await request(projectPath)).value).toMatchObject({
    snapshot,
    revision: 0,
    history: { undoCount: 0 },
  });
});

test("rejects an overlong side, even when the edit covers only one pixel", async () => {
  const snapshot = await createArtwork({ width: 257 });
  expect((await request(proposalsPath, creation())).status).toBe(413);
  expect((await request(projectPath)).value).toMatchObject({ snapshot, revision: 0 });
});

test("rejects exact previews that would exceed the PNG byte budget", async () => {
  const buffer = createRgbaBuffer(256, 256);
  let state = 91;
  for (let offset = 0; offset < buffer.data.length; offset += 4) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    buffer.data.set([state & 255, (state >>> 8) & 255, (state >>> 16) & 255, 255], offset);
  }
  const snapshot = await createArtwork({
    width: 256,
    height: 256,
    cels: [createCel({ layerId: "ink", frameIndex: 0, buffer })],
  });
  expect((await request(proposalsPath, creation())).status).toBe(413);
  expect((await request(projectPath)).value).toMatchObject({ snapshot, revision: 0 });
});
