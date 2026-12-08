import { Buffer } from "node:buffer";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { type ClientRequest, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPalette,
  createProject,
  createSprite,
  deserializeProject,
  serializeProject,
} from "@dottery/core";
import { encodeNative, encodePng } from "@dottery/core/formats";
import { afterEach, expect, test } from "vitest";
import WebSocket from "ws";
import {
  type DaemonHandle,
  type SnapshotMessage,
  type StartDaemonOptions,
  startDaemon,
} from "./index.js";

const base = "/api/projects/project";
const fileRoute = `${base}/references/file`;
const uploadRoute = `${base}/references/upload?spriteId=sprite`;
const adoptRoute = `${base}/inbox/adopt`;
const origin = "http://127.0.0.1:5173";
const brushBytes = [90, 12, 34, 255, 16, 32, 64, 0];
const png = new Uint8Array(
  encodePng({ width: 2, height: 1, data: new Uint8ClampedArray(brushBytes) }),
);
const directories: string[] = [];
const handles: DaemonHandle[] = [];
type InboxResponse = { items: { id: string; name: string; size: number }[] };

afterEach(async () => {
  while (handles.length) await handles.pop()?.close();
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

async function tempFolder() {
  const directory = await mkdtemp(join(tmpdir(), "dottery-reference-routes-"));
  directories.push(directory);
  return directory;
}

function fixture(id = "project") {
  return createProject({
    id,
    createdAt: "2026-12-08T00:00:00.000Z",
    palettes: [createPalette({ id: "palette" })],
    sprites: [createSprite({ id: "sprite", paletteId: "palette", width: 4, height: 4 })],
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

function upload(
  handle: DaemonHandle,
  route: string,
  body = png,
  headers: Record<string, string> = bearer(handle),
) {
  return fetch(`${handle.url}${route}`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/octet-stream" },
    body,
  });
}

async function daemon(directory: string, options: StartDaemonOptions = {}) {
  const handle = await startDaemon({
    configPath: join(directory, "daemon.json"),
    port: 0,
    ...options,
  });
  handles.push(handle);
  return handle;
}

async function create(handle: DaemonHandle, projectId?: string) {
  const snapshot = serializeProject(fixture(projectId));
  const response = await post(handle, "/api/projects", { snapshot });
  expect(response.status).toBe(200);
  return snapshot;
}

async function current(handle: DaemonHandle) {
  const response = await fetch(`${handle.url}${base}`, { headers: bearer(handle) });
  expect(response.status).toBe(200);
  return (await response.json()) as SnapshotMessage;
}

test("raw reference routes require the Bearer token even at an approved browser origin", async () => {
  const directory = await tempFolder();
  const handle = await daemon(directory, { referenceRoots: [directory], allowedOrigins: [origin] });
  await create(handle);
  const path = join(directory, "reference.png");
  await writeFile(path, png);
  const unauthorized: Record<string, string>[] = [
    { origin },
    { origin, authorization: "Bearer wrong" },
    {},
  ];
  for (const headers of unauthorized) {
    expect((await post(handle, fileRoute, { spriteId: "sprite", path }, headers)).status).toBe(401);
    expect((await upload(handle, uploadRoute, png, headers)).status).toBe(401);
  }
  expect(
    (await upload(handle, uploadRoute, png, { ...bearer(handle), origin: "null" })).status,
  ).toBe(403);
  expect((await current(handle)).revision).toBe(0);
  const authorized = await upload(handle, uploadRoute, png, { ...bearer(handle), origin });
  expect(authorized.status).toBe(200);
  expect(authorized.headers.get("access-control-allow-origin")).toBe(origin);
});

test("Take over blocks authenticated AI intake but keeps Inbox reads and manual adoption available", async () => {
  const directory = await tempFolder();
  const inboxPath = join(directory, "inbox");
  const handle = await daemon(directory, {
    watchInbox: true,
    inboxPath,
    referenceRoots: [directory],
  });
  const initial = await create(handle);
  const path = join(inboxPath, "Brush.png");
  await writeFile(path, png);
  const inbox = async () => {
    const response = await fetch(`${handle.url}/api/inbox`, { headers: { origin } });
    expect(response.status).toBe(200);
    return (await response.json()) as InboxResponse;
  };
  await expect.poll(async () => (await inbox()).items.length).toBe(1);
  const itemId = (await inbox()).items[0]?.id;
  const controller = new WebSocket(
    `${handle.url.replace("http", "ws")}/api/projects/project/events`,
    ["dottery-v1", "dottery-watch-v1"],
    { origin },
  );
  await once(controller, "message");
  const announced = once(controller, "message");
  controller.send(JSON.stringify({ type: "watch-control", requestId: "pause", paused: true }));
  const [message] = await announced;
  expect(JSON.parse(message.toString())).toEqual({
    type: "watch-state",
    projectId: "project",
    paused: true,
  });

  const ai = { ...bearer(handle), "x-dottery-origin": "ai:reference-test" };
  for (const response of [
    await upload(handle, uploadRoute, png, ai),
    await post(handle, fileRoute, { spriteId: "sprite", path }, ai),
    await post(handle, adoptRoute, { spriteId: "sprite", itemId, mode: "asReference" }, ai),
    await post(handle, adoptRoute, { spriteId: "sprite", itemId, mode: "asSprite" }, ai),
  ]) {
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: expect.stringMatching(/paused.*resume/i) });
  }
  expect(await current(handle)).toMatchObject({ revision: 0, snapshot: initial });
  expect((await inbox()).items[0]?.id).toBe(itemId);
  const manual = await post(
    handle,
    adoptRoute,
    { spriteId: "sprite", itemId, mode: "asReference" },
    { origin },
  );
  expect(manual.status).toBe(200);
  expect(await current(handle)).toMatchObject({
    revision: 1,
    history: { undoCount: 1 },
  });
});

test("file imports respect configured roots and report allowlist errors without paths", async () => {
  const directory = await tempFolder();
  const allowed = join(directory, "allowed");
  const elsewhere = join(directory, "allowed-other");
  const path = join(elsewhere, "reference.png");
  await Promise.all([mkdir(allowed), mkdir(elsewhere)]);
  await writeFile(path, png);
  const handle = await daemon(directory, { referenceRoots: [allowed] });
  const initial = await create(handle);
  const denied = await post(handle, fileRoute, { spriteId: "sprite", path });
  expect(denied.status).toBe(400);
  const error = (await denied.json()) as { error: string };
  expect(error).toEqual({ error: expect.stringMatching(/allow|root/i) });
  expect(error.error).not.toContain(directory);
  const missing = await post(handle, fileRoute, {
    spriteId: "sprite",
    path: join(allowed, "missing.png"),
  });
  expect(missing.status).toBe(400);
  expect(((await missing.json()) as { error: string }).error).not.toContain(directory);
  const malformed = await fetch(`${handle.url}${fileRoute}`, {
    method: "POST",
    headers: { ...bearer(handle), "content-type": "application/json" },
    body: `{"spriteId":"sprite","path":${JSON.stringify(path)}!}`,
  });
  expect(malformed.status).toBe(400);
  expect(await malformed.json()).toEqual({ error: "Invalid JSON request body" });
  expect(await current(handle)).toMatchObject({
    snapshot: initial,
    revision: 0,
    history: { undoCount: 0, redoCount: 0 },
  });
});

test("project-directory file import and binary upload share the exact original asset and Undo", async () => {
  const directory = await tempFolder();
  const project = fixture();
  const path = join(directory, "reference.png");
  const nativePath = join(directory, "project.dottery");
  await Promise.all([writeFile(path, png), writeFile(nativePath, encodeNative(project))]);
  const handle = await daemon(directory);
  const opened = await post(handle, "/api/projects/open", { path: nativePath });
  expect(opened.status).toBe(200);
  const { snapshot: initial } = (await opened.json()) as SnapshotMessage;
  const file = await post(
    handle,
    fileRoute,
    {
      spriteId: "sprite",
      path,
      name: "Named reference",
      placement: "above",
      fit: "pixel-match",
      expectedRevision: 0,
    },
    { ...bearer(handle), "x-dottery-origin": "ai:reference-test" },
  );
  expect(file.status).toBe(200);
  const first = (await file.json()) as { referenceId: string };
  expect(first).toEqual({
    projectId: "project",
    spriteId: "sprite",
    referenceId: expect.any(String),
    revision: 1,
    width: 2,
    height: 1,
    palette: [
      { r: 0, g: 0, b: 0, a: 0 },
      { r: 90, g: 12, b: 34, a: 255 },
    ],
  });
  const binary = await upload(
    handle,
    `${uploadRoute}&mime=image%2Fpng&placement=side&expectedRevision=1`,
  );
  expect(binary.status).toBe(200);
  const second = (await binary.json()) as { referenceId: string };
  expect(second).toMatchObject({ revision: 2, referenceId: expect.any(String) });
  expect(second.referenceId).not.toBe(first.referenceId);
  const change = await post(handle, `${base}/changes`, { revision: 0 });
  expect(await change.json()).toMatchObject({
    changes: [{ origin: "ai:reference-test" }, { origin: "user" }],
  });
  const snapshot = await current(handle);
  expect(snapshot.history.undoCount).toBe(2);
  const edited = deserializeProject(snapshot.snapshot);
  const assets = Object.values(edited.assets ?? {});
  expect(assets).toHaveLength(1);
  expect(assets[0]).toEqual({ mime: "image/png", bytes: png });
  expect(edited.sprites[0]?.references).toMatchObject([
    { id: first.referenceId, name: "Named reference", placement: "above", scale: 1, x: 1, y: 1 },
    { id: second.referenceId, placement: "side", scale: 2, x: 0, y: 1 },
  ]);
  const undo = await post(handle, `${base}/undo`, { origin: "user" });
  expect(undo.status).toBe(200);
  const once = deserializeProject((await current(handle)).snapshot);
  expect(once.sprites[0]?.references).toHaveLength(1);
  expect(once.assets).toEqual(edited.assets);
  expect((await post(handle, `${base}/undo`, { origin: "user" })).status).toBe(200);
  expect(await current(handle)).toMatchObject({
    snapshot: initial,
    revision: 4,
    history: { undoCount: 0, redoCount: 2 },
  });
});

test("binary intake rejects invalid metadata, fake images, and all but one conditional edit", async () => {
  const handle = await daemon(await tempFolder());
  await create(handle);
  for (const suffix of [
    "&spriteId=other",
    "&expectedRevision=",
    "&fit=shrink",
    "&unexpected=1",
    "&mime=image%2Fjpeg",
  ])
    expect((await upload(handle, `${uploadRoute}${suffix}`)).status).toBe(400);
  expect((await upload(handle, uploadRoute, new Uint8Array())).status).toBe(400);
  expect((await upload(handle, uploadRoute, new Uint8Array([1, 2, 3]))).status).toBe(400);
  const responses = await Promise.all([
    upload(handle, `${uploadRoute}&expectedRevision=0`),
    upload(handle, `${uploadRoute}&expectedRevision=0`),
  ]);
  expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
  expect(await current(handle)).toMatchObject({
    revision: 1,
    history: { undoCount: 1, redoCount: 0 },
  });
});

test("upload admission is daemon-wide and releases aborted and completed requests", async () => {
  const handle = await daemon(await tempFolder());
  await create(handle);
  await create(handle, "other");
  const otherUpload = "/api/projects/other/references/upload?spriteId=sprite";
  const held: ClientRequest[] = [];
  try {
    for (let index = 0; index < 4; index++) {
      const client = request(`${handle.url}${uploadRoute}`, {
        method: "POST",
        headers: {
          ...bearer(handle),
          "content-type": "application/octet-stream",
          "content-length": png.byteLength,
          expect: "100-continue",
        },
      });
      held.push(client);
      client.on("error", () => undefined);
      const continued = once(client, "continue");
      client.flushHeaders();
      await continued;
    }

    const busy = await upload(handle, `${otherUpload}&expectedRevision=0`, png, {
      ...bearer(handle),
      origin,
    });
    expect(busy.status).toBe(503);
    expect(busy.headers.get("connection")).toBe("close");
    expect(busy.headers.get("access-control-allow-origin")).toBe(origin);
    await busy.arrayBuffer();

    // Abort an upload still waiting behind the held head of the other project's queue.
    const queued = held.at(-1);
    if (!queued) throw new Error("Expected a queued upload");
    queued.destroy();
    await expect
      .poll(async () => {
        const next = await upload(handle, `${otherUpload}&expectedRevision=0`);
        await next.arrayBuffer();
        return next.status;
      })
      .toBe(200);

    const completed = await upload(handle, `${otherUpload}&expectedRevision=1`);
    expect(completed.status).toBe(200);
    expect(await completed.json()).toMatchObject({ revision: 2 });
  } finally {
    for (const client of held) client.destroy();
  }
});

test("binary intake admits valid images over the command cap but enforces its own 16 MiB cap", async () => {
  const handle = await daemon(await tempFolder());
  await create(handle);
  const data = new Uint8ClampedArray(600 * 600 * 4);
  let state = 123;
  for (let index = 0; index < data.length; index++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    data[index] = state >>> 24;
  }
  const larger = new Uint8Array(encodePng({ width: 600, height: 600, data }));
  expect(larger.byteLength).toBeGreaterThan(1024 * 1024);
  expect((await upload(handle, uploadRoute, larger)).status).toBe(200);
  const declared = await new Promise<number>((resolve, reject) => {
    const client = request(
      `${handle.url}${uploadRoute}`,
      {
        method: "POST",
        headers: { ...bearer(handle), "content-length": 16 * 1024 * 1024 + 1 },
      },
      (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode as number));
      },
    );
    client.on("error", reject);
    client.end();
  });
  expect(declared).toBe(413);
  const chunked = await new Promise<number>((resolve, reject) => {
    const client = request(
      `${handle.url}${uploadRoute}`,
      {
        method: "POST",
        headers: { ...bearer(handle), "transfer-encoding": "chunked" },
      },
      (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode as number));
      },
    );
    client.on("error", reject);
    client.end(Buffer.alloc(16 * 1024 * 1024 + 1));
  });
  expect(chunked).toBe(413);
  expect(await current(handle)).toMatchObject({ revision: 1, history: { undoCount: 1 } });
});

test("library startup leaves a disabled inbox directory untouched", async () => {
  const directory = await tempFolder();
  const inboxPath = join(directory, "disabled-inbox");
  const handle = await daemon(directory, { inboxPath });
  await expect(stat(inboxPath)).rejects.toMatchObject({ code: "ENOENT" });
  const response = await fetch(`${handle.url}/api/inbox`, { headers: bearer(handle) });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ items: [] });
});

test("approved browser adopts opaque inbox items as exact editable art or a reference", async () => {
  const directory = await tempFolder();
  const inboxPath = join(directory, "inbox");
  await writeFile(
    join(directory, "daemon.json"),
    JSON.stringify({ token: "ab".repeat(32), watchInbox: true, inboxPath, referenceRoots: [] }),
  );
  const handle = await daemon(directory);
  const initial = await create(handle);
  const path = join(inboxPath, "Brush.png");
  await writeFile(path, png);
  expect((await fetch(`${handle.url}/api/inbox`)).status).toBe(401);
  expect((await post(handle, fileRoute, { spriteId: "sprite", path })).status).toBe(400);
  const list = async () => {
    const response = await fetch(`${handle.url}/api/inbox`, { headers: { origin } });
    expect(response.status).toBe(200);
    return (await response.json()) as InboxResponse;
  };
  await expect.poll(async () => (await list()).items.length).toBe(1);
  const { items } = await list();
  expect(items).toEqual([{ id: expect.any(String), name: "Brush.png", size: png.byteLength }]);
  const item = items[0];
  if (!item) throw new Error("Expected one inbox item");
  expect(item.id).not.toContain(directory);
  const art = await post(
    handle,
    adoptRoute,
    {
      spriteId: "sprite",
      itemId: item.id,
      mode: "asSprite",
      expectedRevision: 0,
    },
    { origin },
  );
  expect(art.status).toBe(200);
  const adopted = (await art.json()) as { spriteId: string };
  expect(adopted).toEqual({
    projectId: "project",
    spriteId: expect.any(String),
    revision: 1,
    width: 2,
    height: 1,
  });
  expect(adopted.spriteId).not.toBe("sprite");
  const snapshot = await current(handle);
  expect(snapshot.history.undoCount).toBe(1);
  const edited = deserializeProject(snapshot.snapshot);
  expect(edited.sprites[1]).toMatchObject({
    id: adopted.spriteId,
    width: 2,
    height: 1,
    paletteId: "palette",
  });
  expect(Array.from(edited.sprites[1]?.cels[0]?.buffer.data ?? [])).toEqual(brushBytes);
  expect((await post(handle, `${base}/undo`, { origin: "user" })).status).toBe(200);
  expect((await current(handle)).snapshot).toBe(initial);
  const reference = await post(
    handle,
    adoptRoute,
    {
      spriteId: "sprite",
      itemId: item.id,
      mode: "asReference",
      expectedRevision: 2,
    },
    { origin },
  );
  expect(reference.status).toBe(200);
  expect(await reference.json()).toMatchObject({
    spriteId: "sprite",
    referenceId: expect.any(String),
    revision: 3,
  });
  expect((await stat(path)).isFile()).toBe(true);
});

test("inbox rejects artwork larger than the sprite model without an edit", async () => {
  const directory = await tempFolder();
  const inboxPath = join(directory, "inbox");
  await mkdir(inboxPath);
  const image = encodePng({ width: 2049, height: 1, data: new Uint8ClampedArray(2049 * 4) });
  await writeFile(join(inboxPath, "Wide.png"), image);
  const handle = await daemon(directory, { watchInbox: true, inboxPath });
  const initial = await create(handle);
  const listed = await fetch(`${handle.url}/api/inbox`, { headers: bearer(handle) });
  expect(listed.status).toBe(200);
  const { items } = (await listed.json()) as InboxResponse;
  expect(items).toHaveLength(1);
  const response = await post(handle, adoptRoute, {
    spriteId: "sprite",
    itemId: items[0]?.id,
    mode: "asSprite",
  });
  expect(response.status).toBe(400);
  expect(await current(handle)).toMatchObject({
    snapshot: initial,
    revision: 0,
    history: { undoCount: 0 },
  });
});
