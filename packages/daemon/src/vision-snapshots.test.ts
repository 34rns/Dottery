import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCel,
  createFrame,
  createLayer,
  createPalette,
  createProject,
  createReferenceAsset,
  createRgbaBuffer,
  createSprite,
  type Project,
  serializeProject,
} from "@dottery/core";
import { decodePng, encodePng } from "@dottery/core/formats";
import { afterEach, expect, test } from "vitest";
import WebSocket from "ws";
import { type SnapshotMessage, WATCH_SUBPROTOCOL } from "./protocol.js";
import { type DaemonHandle, startDaemon } from "./server.js";

const projectPath = "/api/projects/project";
const route = `${projectPath}/vision/snapshot`;
const origin = "http://127.0.0.1:5173";
const target = { spriteId: "sprite", frameIndex: 1 };
const beforePixels = [0, 0, 0, 0, 255, 0, 0, 255];
const afterPixels = [0, 0, 0, 0, 18, 52, 86, 255];
const edit = {
  origin: "user",
  command: {
    type: "SetPixels",
    params: {
      target: { ...target, layerId: "ink" },
      pixels: [{ x: 0, y: 0, color: { r: 18, g: 52, b: 86, a: 255 } }],
    },
  },
};
const handles: DaemonHandle[] = [];
const directories: string[] = [];

type Metadata = {
  snapshotId: string;
  projectId: string;
  spriteId: string;
  frameIndex: number;
  revision: number;
  width: number;
  height: number;
};

afterEach(async () => {
  while (handles.length) await handles.pop()?.close();
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

function fixture(id = "project"): Project {
  const { assetId, asset } = createReferenceAsset(
    encodePng({ width: 1, height: 1, data: new Uint8ClampedArray([0, 255, 255, 255]) }),
    "image/png",
  );
  const frameZero = createRgbaBuffer(1, 1, new Uint8ClampedArray([0, 255, 0, 255]));
  const frameOne = createRgbaBuffer(1, 1, new Uint8ClampedArray([255, 0, 0, 255]));
  const guide = createRgbaBuffer(1, 1, new Uint8ClampedArray([0, 0, 255, 255]));
  return createProject({
    id,
    palettes: [createPalette({ id: "palette" })],
    assets: { [assetId]: asset },
    sprites: [
      createSprite({ id: "other-sprite", paletteId: "palette", width: 1, height: 1 }),
      createSprite({
        id: target.spriteId,
        width: 2,
        height: 1,
        paletteId: "palette",
        frames: [createFrame(), createFrame({ index: 1 })],
        layers: [
          createLayer({ id: "ink" }),
          createLayer({ id: "guide", type: "group", isGuide: true }),
          createLayer({ id: "guide-ink", parentId: "guide" }),
        ],
        cels: [
          createCel({ layerId: "ink", frameIndex: 0, buffer: frameZero }),
          createCel({ layerId: "ink", frameIndex: 1, x: 1, buffer: frameOne }),
          createCel({ layerId: "guide-ink", frameIndex: 1, buffer: guide }),
        ],
        references: [
          {
            id: "reference",
            name: "Comparison photo",
            assetId,
            x: 1,
            y: 0,
            scale: 1,
            rotation: 0,
            flipH: false,
            flipV: false,
            opacity: 100,
            placement: "above",
            locked: false,
            visible: true,
            sourceInfo: { width: 1, height: 1, mime: "image/png", hash: assetId },
          },
        ],
      }),
    ],
  });
}

function bearer(handle: DaemonHandle) {
  return { authorization: `Bearer ${handle.token}` };
}

function post(
  handle: DaemonHandle,
  path: string,
  body: unknown,
  headers: Record<string, string> = bearer(handle),
) {
  return fetch(`${handle.url}${path}`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function get(handle: DaemonHandle, path: string, headers: Record<string, string> = bearer(handle)) {
  return fetch(`${handle.url}${path}`, { headers });
}

async function register(handle: DaemonHandle, project: Project) {
  const response = await post(handle, "/api/projects", { snapshot: serializeProject(project) });
  expect(response.status).toBe(200);
  await response.arrayBuffer();
}

async function daemon(project = fixture()) {
  const directory = await mkdtemp(join(tmpdir(), "dottery-vision-snapshot-"));
  directories.push(directory);
  const handle = await startDaemon({ port: 0, configPath: join(directory, "daemon.json") });
  handles.push(handle);
  await register(handle, project);
  return handle;
}

async function capture(handle: DaemonHandle, path = route, selection = target): Promise<Metadata> {
  const reply = await post(handle, path, selection, { ...bearer(handle), connection: "close" });
  expect(reply.status).toBe(200);
  expect(reply.headers.get("cache-control")).toBe("no-store");
  return (await reply.json()) as Metadata;
}

async function retrieve(handle: DaemonHandle, id: string): Promise<Metadata & { png: string }> {
  const reply = await get(handle, `${route}?id=${encodeURIComponent(id)}`);
  expect(reply.status).toBe(200);
  expect(reply.headers.get("cache-control")).toBe("no-store");
  return (await reply.json()) as Metadata & { png: string };
}

test("captures native artwork PNG bytes for the explicit frame and preserves them across edits", async () => {
  const handle = await daemon();
  const socket = new WebSocket(
    `${handle.url.replace("http", "ws")}${projectPath}/events`,
    WATCH_SUBPROTOCOL,
    { origin },
  );
  await once(socket, "message");
  const events: unknown[] = [];
  socket.on("message", (data) => events.push(JSON.parse(data.toString())));
  socket.send(JSON.stringify({ type: "watch-control", requestId: "pause", paused: true }));
  await expect.poll(() => events.at(-1)).toMatchObject({ type: "ack", requestId: "pause" });
  events.length = 0;

  const initial = (await (await get(handle, projectPath)).json()) as SnapshotMessage;
  const exported = await post(handle, `${projectPath}/export`, {
    format: "png",
    spriteId: target.spriteId,
    options: { frames: [target.frameIndex] },
  });
  expect(exported.status).toBe(200);
  const originalPng = Buffer.from(await exported.arrayBuffer());
  const before = await capture(handle);
  expect(before).toEqual({
    snapshotId: expect.any(String),
    projectId: "project",
    ...target,
    revision: 0,
    width: 2,
    height: 1,
  });
  expect(await (await get(handle, projectPath)).json()).toEqual(initial);

  const changed = await post(handle, `${projectPath}/commands`, edit);
  expect(changed.status).toBe(200);
  const edited = await (await get(handle, projectPath)).json();
  const after = await capture(handle);
  expect(after).toEqual({ ...before, snapshotId: expect.any(String), revision: 1 });
  expect(after.snapshotId).not.toBe(before.snapshotId);
  const previous = await retrieve(handle, before.snapshotId);
  expect(previous).toEqual({ ...before, png: originalPng.toString("base64") });
  expect([...decodePng(originalPng).data]).toEqual(beforePixels);
  const latest = await retrieve(handle, after.snapshotId);
  const latestPng = Buffer.from(latest.png, "base64");
  expect(latest).toEqual({ ...after, png: latestPng.toString("base64") });
  expect([...decodePng(latestPng).data]).toEqual(afterPixels);

  const current = (await (await get(handle, projectPath)).json()) as SnapshotMessage;
  expect(current).toEqual(edited);
  expect(current).toMatchObject({ revision: 1, history: { undoCount: 1, redoCount: 0 } });
  expect(current.snapshot).not.toBe(initial.snapshot);
  socket.send(JSON.stringify({ type: "resync" }));
  await expect.poll(() => events.at(-1)).toMatchObject({ type: "snapshot" });
  expect(events).toEqual([
    expect.objectContaining({ type: "patch", revision: 1 }),
    { ...current, aiPaused: true },
  ]);
});

test("requires a valid Bearer token on both routes, even from an approved origin", async () => {
  const handle = await daemon();
  const { snapshotId } = await capture(handle);
  const endpoint = `${route}?id=${snapshotId}`;
  const unauthorized: Record<string, string>[] = [
    {},
    { authorization: "Bearer incorrect" },
    { origin },
    { origin, authorization: "Bearer incorrect" },
  ];
  for (const headers of unauthorized) {
    expect((await post(handle, route, target, headers)).status).toBe(401);
    expect((await get(handle, endpoint, headers)).status).toBe(401);
  }
  expect((await get(handle, endpoint, { ...bearer(handle), origin: "null" })).status).toBe(403);
});

test("rejects invalid targets and queries and hides snapshots from other project paths", async () => {
  const handle = await daemon();
  await register(handle, fixture("other"));
  const { snapshotId } = await capture(handle);
  for (const input of [
    { ...target, layerId: "ink" },
    { spriteId: target.spriteId },
    { ...target, spriteId: " " },
    { ...target, spriteId: "missing" },
    { ...target, frameIndex: "1" },
    { ...target, frameIndex: -1 },
    { ...target, frameIndex: 0.5 },
    { ...target, frameIndex: 2 },
  ]) {
    expect((await post(handle, route, input)).status).toBe(400);
  }
  for (const query of [
    "",
    "?id=",
    "?id=%",
    `?snapshotId=${snapshotId}`,
    `?id=${snapshotId}&other=1`,
    `?id=${snapshotId}&id=${snapshotId}`,
  ]) {
    expect((await get(handle, `${route}${query}`)).status).toBe(400);
  }
  expect((await post(handle, `${route}?id=${snapshotId}`, target)).status).toBe(400);
  expect((await post(handle, route, { ...target, extra: "x".repeat(2048) })).status).toBe(413);
  expect((await post(handle, "/api/projects/%20/vision/snapshot", target)).status).toBe(400);
  expect((await post(handle, "/api/projects/missing/vision/snapshot", target)).status).toBe(404);
  const unknown = await get(handle, `${route}?id=unknown`);
  expect(unknown.status).toBe(404);
  const wrongProject = await get(handle, `/api/projects/other/vision/snapshot?id=${snapshotId}`);
  expect(wrongProject.status).toBe(404);
  expect(await wrongProject.json()).toEqual(await unknown.json());
  expect((await retrieve(handle, snapshotId)).projectId).toBe("project");
});

test("queues a capture behind an earlier edit whose HTTP body is still arriving", async () => {
  const handle = await daemon();
  const payload = JSON.stringify(edit);
  let finish!: () => void;
  const first = new Promise<number | undefined>((resolve, reject) => {
    const client = request(
      `${handle.url}${projectPath}/commands`,
      { method: "POST", headers: { ...bearer(handle), "content-type": "application/json" } },
      (reply) => {
        reply.resume();
        reply.on("end", () => resolve(reply.statusCode));
      },
    );
    client.on("error", reject);
    client.write(payload.slice(0, 8));
    finish = () => client.end(payload.slice(8));
  });
  const probe = await get(handle, "/api/projects");
  expect(await probe.json()).toMatchObject({ projects: [{ id: "project", revision: 0 }] });
  const [status, metadata] = await Promise.all([
    first,
    capture(handle),
    // The listing can finish while the edit's body is open because it uses no project queue.
    get(handle, "/api/projects")
      .then((reply) => reply.json())
      .finally(finish),
  ]);
  expect(status).toBe(200);
  expect(metadata.revision).toBe(1);
  const { png } = await retrieve(handle, metadata.snapshotId);
  expect([...decodePng(Buffer.from(png, "base64")).data]).toEqual(afterPixels);
});

test("evicts the oldest capture across projects when a 33rd entry is admitted", async () => {
  const handle = await daemon();
  await register(handle, fixture("other"));
  const { snapshotId: oldest } = await capture(handle);
  const otherRoute = "/api/projects/other/vision/snapshot";
  const second = await capture(handle, otherRoute);
  for (let index = 0; index < 30; index++) await capture(handle, otherRoute);
  await retrieve(handle, oldest);
  const newest = await capture(handle, otherRoute);
  expect((await get(handle, `${route}?id=${oldest}`)).status).toBe(404);
  for (const { snapshotId } of [second, newest])
    expect((await get(handle, `${otherRoute}?id=${snapshotId}`)).status).toBe(200);
});

function noiseSprite(id: string, side: number) {
  const noise = createHash("shake256", { outputLength: side * side * 3 })
    .update(id)
    .digest();
  const pixels = new Uint8ClampedArray(side * side * 4);
  for (let index = 0; index < side * side; index++) {
    pixels.set(noise.subarray(index * 3, index * 3 + 3), index * 4);
    pixels[index * 4 + 3] = 255;
  }
  const layer = createLayer();
  return createSprite({
    id,
    width: side,
    height: side,
    paletteId: "palette",
    layers: [layer],
    cels: [
      createCel({ layerId: layer.id, frameIndex: 0, buffer: createRgbaBuffer(side, side, pixels) }),
    ],
  });
}

test("enforces the encoded PNG and raster work caps without evicting an existing capture", async () => {
  const project = fixture();
  project.sprites.push(
    noiseSprite("too-many-bytes", 1024),
    createSprite({ id: "too-many-pixels", width: 1025, height: 1025, paletteId: "palette" }),
  );
  const handle = await daemon(project);
  const kept = await capture(handle);
  for (const [spriteId, error] of [
    ["too-many-bytes", /2 MiB/],
    ["too-many-pixels", /pixels/],
  ] as const) {
    const reply = await post(handle, route, { spriteId, frameIndex: 0 });
    expect(reply.status).toBe(413);
    expect(await reply.json()).toEqual({ error: expect.stringMatching(error) });
  }
  expect(await retrieve(handle, kept.snapshotId)).toMatchObject(kept);
});

test("evicts by retained PNG bytes before the entry count is reached", async () => {
  const project = fixture();
  project.sprites.push(noiseSprite("noisy-sprite", 768));
  const handle = await daemon(project);
  const selection = { spriteId: "noisy-sprite", frameIndex: 0 };
  const first = await capture(handle, route, selection);
  const { png } = await retrieve(handle, first.snapshotId);
  const pngBytes = Buffer.byteLength(png, "base64");
  expect(pngBytes).toBeLessThanOrEqual(2 * 1024 * 1024);
  expect(5 * pngBytes).toBeGreaterThan(8 * 1024 * 1024);
  const second = await capture(handle, route, selection);
  for (let index = 0; index < 3; index++) await capture(handle, route, selection);
  expect((await get(handle, `${route}?id=${first.snapshotId}`)).status).toBe(404);
  expect((await retrieve(handle, second.snapshotId)).png).toBe(png);
}, 15_000);
