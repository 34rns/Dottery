import { mkdtemp, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCel,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  serializeProject,
} from "@dottery/core";
import { serializeBuffer } from "@dottery/core/commands";
import { afterEach, beforeEach, expect, test } from "vitest";
import { type DaemonHandle, startDaemon } from "./index.js";

const origin = "http://127.0.0.1:4173";
const path = "/api/projects/review";
let directory: string;
let daemon: DaemonHandle;
let original: string;

async function request(route: string, body?: unknown, editor = false) {
  const response = await fetch(`${daemon.url}${route}`, {
    method: body === undefined ? "GET" : "POST",
    signal: AbortSignal.timeout(3000),
    headers: {
      "content-type": "application/json",
      ...(editor ? { origin } : { authorization: `Bearer ${daemon.token}` }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { code: response.status, body: (await response.json()) as Record<string, unknown> };
}

function paint(x: number, options: Record<string, unknown> = {}) {
  return {
    origin: "ai:fixture",
    command: {
      type: "SetPixels",
      params: {
        target: { spriteId: "sprite", layerId: "ink", frameIndex: 0 },
        pixels: [{ x, y: 0, color: { r: 240, g: 40, b: 20, a: 255 } }],
      },
    },
    ...options,
  };
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "dottery-e16-"));
  daemon = await startDaemon({
    configPath: join(directory, "daemon.json"),
    allowedOrigins: [origin],
    port: 0,
  });
  const palette = createPalette({ id: "palette" });
  const sprite = createSprite({
    id: "sprite",
    width: 4,
    height: 2,
    paletteId: palette.id,
    layers: [createLayer({ id: "ink" })],
    cels: [createCel({ layerId: "ink", frameIndex: 0, buffer: createRgbaBuffer(4, 2) })],
  });
  original = serializeProject(
    createProject({ id: "review", palettes: [palette], sprites: [sprite] }),
  );
  expect((await request("/api/projects", { snapshot: original })).code).toBe(200);
});

test("priority STOP completes while an earlier atomic batch is still uploading", async () => {
  const leaf = paint(1).command;
  const payload = JSON.stringify(
    paint(1, { command: { type: "Batch", params: { commands: [leaf, paint(2).command] } } }),
  );
  const held = httpRequest(`${daemon.url}${path}/commands`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${daemon.token}`,
      "content-type": "application/json",
    },
  });
  const response = new Promise<number | undefined>((resolve, reject) => {
    held.on("error", reject);
    held.on("response", (reply) => {
      reply.resume();
      reply.on("end", () => resolve(reply.statusCode));
    });
  });
  held.write(payload.slice(0, 8));
  try {
    expect((await request("/api/projects")).code).toBe(200);
    expect((await request(`${path}/ai/stop`, {}, true)).code).toBe(200);
  } finally {
    held.end(payload.slice(8));
  }
  expect(await response).toBe(409);
  expect((await request(path)).body).toMatchObject({
    snapshot: original,
    revision: 0,
    history: { undoCount: 0 },
  });
});

test("explicit review-only writes cannot sneak through a nested artwork batch", async () => {
  const internal = { type: "RestoreProject", params: { snapshot: original } };
  const response = await request(`${path}/commands`, {
    origin: "ai:fixture",
    command: {
      type: "Batch",
      params: { commands: [paint(0).command, { type: "Batch", params: { commands: [internal] } }] },
    },
  });
  expect(response.code).toBe(403);
  expect((await request(path)).body).toMatchObject({ snapshot: original, revision: 0 });
});

afterEach(async () => {
  await daemon?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test("step-by-step checkpoints gate edits, expose exact before/after, and revert through one Undo", async () => {
  expect(
    (await request(`${path}/ai`, { type: "configure", mode: "step-by-step" }, true)).code,
  ).toBe(200);
  expect((await request(`${path}/commands`, paint(1))).code).toBe(200);
  expect((await request(`${path}/commands`, paint(2))).code).toBe(409);
  const { body } = await request(`${path}/ai`);
  const checkpoint = body.checkpoint as { id: string; before: string; after: string };
  expect(checkpoint).toMatchObject({ decision: "pending", canRevert: true });
  expect(checkpoint.before).toMatch(/^data:image\/png;base64,/);
  expect(checkpoint.after).not.toBe(checkpoint.before);
  expect(
    (await request(`${path}/ai`, { type: "decide", id: checkpoint.id, choice: "reverted" })).code,
  ).toBe(403);
  expect(
    (await request(`${path}/ai`, { type: "decide", id: checkpoint.id, choice: "reverted" }, true))
      .code,
  ).toBe(200);
  expect((await request(path)).body).toMatchObject({
    revision: 2,
    snapshot: original,
    history: { undoCount: 2 },
  });
  expect((await request(`${path}/ai`, { type: "decision", id: checkpoint.id })).body).toMatchObject(
    { checkpoint: { decision: "reverted" } },
  );
});

test("checkpoint Revert undoes paint applied before the AI locked a layer", async () => {
  expect((await request(`${path}/ai`, { type: "configure", mode: "checkpoints" }, true)).code).toBe(
    200,
  );
  expect((await request(`${path}/commands`, paint(2))).code).toBe(200);
  const lock = {
    type: "SetLayerProperties",
    params: { spriteId: "sprite", layerId: "ink", locked: true },
  };
  expect((await request(`${path}/commands`, paint(0, { command: lock }))).code).toBe(200);
  const locked = (await request(path)).body.snapshot;
  const { body } = await request(`${path}/ai`, {
    type: "submit",
    stage: "Paint and lock",
    summary: "Review placement",
  });
  const checkpoint = body.checkpoint as { id: string };
  expect(
    (await request(`${path}/ai`, { type: "decide", id: checkpoint.id, choice: "reverted" }, true))
      .code,
  ).toBe(200);
  expect((await request(path)).body).toMatchObject({
    snapshot: original,
    history: { undoCount: 3 },
  });
  expect((await request(`${path}/undo`, { origin: "user" }, true)).body).toMatchObject({
    resync: true,
  });
  expect((await request(path)).body.snapshot).toBe(locked);
});

test("checkpoint previews show the frame the AI actually painted", async () => {
  const target = { spriteId: "sprite", layerId: "ink", frameIndex: 1 };
  const commands = [
    { type: "AddFrame", params: { spriteId: "sprite", index: 1 } },
    { type: "SetCel", params: { target, buffer: serializeBuffer(createRgbaBuffer(4, 2)) } },
  ];
  expect(
    (
      await request(
        `${path}/commands`,
        { origin: "user", command: { type: "Batch", params: { commands } } },
        true,
      )
    ).code,
  ).toBe(200);
  expect(
    (await request(`${path}/ai`, { type: "configure", mode: "step-by-step" }, true)).code,
  ).toBe(200);
  const draw = paint(1);
  const drawFrame = {
    ...draw,
    command: { ...draw.command, params: { ...draw.command.params, target } },
  };
  expect((await request(`${path}/commands`, drawFrame)).code).toBe(200);
  const checkpoint = (await request(`${path}/ai`)).body.checkpoint as {
    before: string;
    after: string;
  };
  expect(checkpoint.before).toMatch(/^data:image\/png;base64,/);
  expect(checkpoint.after).not.toBe(checkpoint.before);
});

test("scope gates existing edit routes and STOP fences a held batch across Resume", async () => {
  const scope = {
    readOnly: false,
    protectedLayers: [],
    allowedLayers: ["ink"],
    region: { spriteId: "sprite", x: 0, y: 0, width: 2, height: 1 },
  };
  expect((await request(`${path}/ai`, { type: "configure", scope }, true)).code).toBe(200);
  expect((await request(`${path}/commands`, paint(3))).code).toBe(409);
  expect((await request(`${path}/commands`, paint(3, { origin: "user" }))).code).toBe(403);
  const { body } = await request(`${path}/ai`);
  expect((await request(`${path}/ai/stop`, {}, true)).code).toBe(200);
  expect((await request(`${path}/commands`, paint(1))).code).toBe(409);
  expect(
    (await request(`${path}/ai`, { type: "resume", expectedEpoch: body.epoch }, true)).code,
  ).toBe(409);
  expect((await request(`${path}/ai`)).body).toMatchObject({ stopped: true });
  expect((await request(`${path}/ai`, { type: "resume" }, true)).code).toBe(200);
  const leaf = paint(1).command;
  const batch = paint(1, {
    expectedAiEpoch: body.epoch,
    command: { type: "Batch", params: { commands: [leaf, leaf] } },
  });
  expect((await request(`${path}/commands`, batch)).code).toBe(409);
  expect((await request(path)).body).toMatchObject({
    snapshot: original,
    revision: 0,
    history: { undoCount: 0 },
  });
  expect((await request(`${path}/commands`, paint(1))).code).toBe(200);
  expect((await request(path)).body).toMatchObject({ revision: 1, history: { undoCount: 1 } });
});
