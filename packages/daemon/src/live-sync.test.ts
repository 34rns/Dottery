import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCel,
  createFrame,
  createIndexedBuffer,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  deserializeProject,
  serializeProject,
} from "@dottery/core";
import { applyPatch } from "@dottery/core/commands";
import { decodeNative, decodePng, encodeNative } from "@dottery/core/formats";
import { afterEach, expect, test } from "vitest";
import WebSocketClient, { type ClientOptions } from "ws";
import { loadOrCreateConfig, validateOrigins } from "./config.js";
import { type DaemonHandle, startDaemon } from "./index.js";
import type { PatchMessage } from "./protocol.js";

const handles: DaemonHandle[] = [];
const directories: string[] = [];

afterEach(async () => {
  while (handles.length) await handles.pop()?.close();
  while (directories.length)
    await rm(directories.pop() as string, { recursive: true, force: true });
});

function projectSnapshot(): string {
  return serializeProject(
    createProject({
      id: "project",
      name: "Test project",
      palettes: [createPalette({ id: "palette" })],
      sprites: [
        createSprite({
          id: "sprite",
          width: 2,
          height: 2,
          paletteId: "palette",
          cels: [
            {
              layerId: "layer",
              frameIndex: 0,
              x: 0,
              y: 0,
              buffer: createRgbaBuffer(2, 2),
            },
          ],
          layers: [
            {
              id: "layer",
              name: "Layer",
              type: "image",
              visible: true,
              locked: false,
              opacity: 255,
              blendMode: "normal",
            },
          ],
        }),
      ],
    }),
  );
}

async function daemon(options: Parameters<typeof startDaemon>[0] = {}) {
  const directory = await mkdtemp(join(tmpdir(), "dottery-daemon-"));
  directories.push(directory);
  const handle = await startDaemon({
    configPath: join(directory, "daemon.json"),
    ...options,
    port: 0,
  });
  handles.push(handle);
  return handle;
}

function headers(handle: DaemonHandle) {
  return { "content-type": "application/json", authorization: `Bearer ${handle.token}` };
}

async function create(handle: DaemonHandle) {
  const response = await request(handle.url, "/api/projects", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ snapshot: projectSnapshot() }),
  });
  expect(response.status).toBe(200);
}

function paint(r: number, x = 0) {
  return {
    type: "SetPixels",
    params: {
      target: { spriteId: "sprite", layerId: "layer", frameIndex: 0 },
      pixels: [{ x, y: 0, color: { r, g: 0, b: 0, a: 255 } }],
    },
  };
}

async function connect(
  handle: DaemonHandle,
  options: ClientOptions = { headers: { authorization: `Bearer ${handle.token}` } },
  protocols: string[] = [],
) {
  const socket = new WebSocketClient(
    `${handle.url.replace("http", "ws")}/api/projects/project/events`,
    protocols,
    options,
  );
  const messages: Record<string, unknown>[] = [];
  const waiters: Array<() => void> = [];
  socket.on("message", (data) => {
    messages.push(JSON.parse(data.toString()));
    for (const check of [...waiters]) check();
  });
  const waitFor = (predicate: (messages: Record<string, unknown>[]) => boolean) =>
    new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("Expected WebSocket event was not received")),
        2000,
      );
      const check = () => {
        if (!predicate(messages)) return;
        clearTimeout(timeout);
        waiters.splice(waiters.indexOf(check), 1);
        resolve();
      };
      waiters.push(check);
      check();
    });
  await waitFor((events) => events.some((event) => event.type === "snapshot"));
  return { socket, messages, waitFor };
}

const watchProtocols = ["dottery-v1", "dottery-watch-v1"];

const connectWatch = (handle: DaemonHandle, options?: ClientOptions) =>
  connect(handle, options, watchProtocols);

test("Watch negotiation preserves legacy patch and paused snapshot envelopes", async () => {
  const origin = "http://127.0.0.1:5173";
  const handle = await daemon({ allowedOrigins: [origin] });
  await create(handle);
  const legacy = await connect(handle, { origin });
  const watch = await connectWatch(handle, { origin });
  const edit = () =>
    request(handle.url, "/api/projects/project/commands", {
      method: "POST",
      headers: headers(handle),
      body: JSON.stringify({ origin: "ai:painter", command: paint(19) }),
    });
  const reply = await edit();
  expect(reply.status).toBe(200);
  const { patch, history } = (await reply.json()) as Pick<PatchMessage, "patch" | "history">;
  await Promise.all(
    [legacy, watch].map((client) => client.waitFor((events) => events.length === 2)),
  );
  const legacyPatch = {
    type: "patch",
    projectId: "project",
    revision: 1,
    origin: "ai:painter",
    patch,
    history,
  };
  expect(legacy.messages[1]).toEqual(legacyPatch);
  expect(watch.messages[1]).toEqual({
    ...legacyPatch,
    watch: {
      mode: "auto",
      kind: "pixels",
      label: "SetPixels",
      ...paint(19).params.target,
      points: [{ x: 0, y: 0 }],
    },
  });
  expect(legacy.socket.protocol).toBe("");
  expect(watch.socket.protocol).toBe("dottery-watch-v1");

  watch.socket.send(JSON.stringify({ type: "watch-control", requestId: "pause", paused: true }));
  await watch.waitFor((events) => events.some((event) => event.requestId === "pause"));
  expect(watch.messages.slice(2)).toEqual([
    { type: "watch-state", projectId: "project", paused: true },
    { type: "ack", requestId: "pause", revision: 1 },
  ]);

  for (const client of [legacy, watch]) {
    client.socket.send(JSON.stringify({ type: "resync" }));
    await client.waitFor(
      (events) => events.filter((event) => event.type === "snapshot").length === 2,
    );
  }
  const legacySnapshot = {
    type: "snapshot",
    projectId: "project",
    revision: 1,
    snapshot: expect.any(String),
    history,
  };
  expect(legacy.messages.map((event) => event.type)).toEqual(["snapshot", "patch", "snapshot"]);
  expect(legacy.messages.at(-1)).toEqual(legacySnapshot);
  expect(watch.messages.at(-1)).toEqual({ ...legacy.messages.at(-1), aiPaused: true });
  const fallback = await connect(handle, { origin }, ["dottery-v1", "other-v1"]);
  expect(fallback.socket.protocol).toBe("dottery-v1");
  expect(fallback.messages[0]).toEqual(legacy.messages.at(-1));
  const http = await request(handle.url, "/api/projects/project", { headers: headers(handle) });
  expect(await http.json()).toEqual(legacy.messages.at(-1));

  legacy.socket.send(
    JSON.stringify({ type: "watch-control", requestId: "legacy-resume", paused: false }),
  );
  await legacy.waitFor((events) => events.some((event) => event.requestId === "legacy-resume"));
  expect(legacy.messages.at(-1)).toMatchObject({ type: "error", requestId: "legacy-resume" });
  expect((await edit()).status).toBe(409);
});

test("AI watch hints use the addressed cel's sprite coordinates and retain input point order", async () => {
  const handle = await daemon();
  const project = deserializeProject(projectSnapshot());
  const sprite = project.sprites[0];
  const owner = sprite?.cels[0];
  if (!sprite || !owner) throw new Error("Missing fixture cel");
  owner.x = 1;
  sprite.frames.push(createFrame({ index: 1 }));
  sprite.cels.push(createLinkedCel(owner, { layerId: "layer", frameIndex: 1, x: -1, y: 1 }));
  const post = (path: string, body: unknown) =>
    request(handle.url, `/api/projects${path}`, {
      method: "POST",
      headers: headers(handle),
      body: JSON.stringify(body),
    });
  expect((await post("", { snapshot: serializeProject(project) })).status).toBe(200);
  const client = await connectWatch(handle);
  const target = { spriteId: "sprite", layerId: "layer", frameIndex: 1 };
  const color = { r: 23, g: 0, b: 0, a: 255 };
  const edits = [
    {
      request: {
        label: "Marks",
        command: {
          type: "SetPixels",
          params: {
            target,
            pixels: [
              { x: 1, y: 0, color },
              { x: 0, y: 0, color },
            ],
          },
        },
      },
      hint: {
        ...target,
        mode: "auto",
        kind: "pixels",
        label: "Marks",
        points: [
          { x: 0, y: 1 },
          { x: -1, y: 1 },
        ],
      },
    },
    {
      request: {
        watch: false,
        command: {
          type: "DrawLine",
          params: { target, from: { x: 1, y: 1 }, to: { x: 0, y: 1 }, color },
        },
      },
      hint: {
        ...target,
        mode: false,
        kind: "line",
        label: "DrawLine",
        points: [
          { x: 0, y: 2 },
          { x: -1, y: 2 },
        ],
      },
    },
    {
      request: {
        watch: true,
        command: {
          type: "FloodFill",
          params: { target, seed: { x: 1, y: 1 }, color: { ...color, r: 25 } },
        },
      },
      hint: { ...target, mode: true, kind: "fill", label: "FloodFill", points: [{ x: 0, y: 2 }] },
    },
    {
      request: {
        watch: "auto",
        command: {
          type: "AddLayer",
          params: { spriteId: "sprite", layer: createLayer({ id: "outline", name: "Outline" }) },
        },
      },
      hint: {
        mode: "auto",
        kind: "layer",
        label: "AddLayer",
        spriteId: "sprite",
        layerId: "outline",
      },
    },
  ];
  for (const [index, edit] of edits.entries()) {
    const revision = index + 1;
    const reply = await post("/project/commands", { origin: "ai:painter", ...edit.request });
    expect(reply.status).toBe(200);
    const result = await reply.json();
    expect(result).toMatchObject({ revision, patch: { version: 1 } });
    expect(result).not.toHaveProperty("watch");
    await client.waitFor((events) => events.some((event) => event.revision === revision));
    expect(client.messages.at(-1)).toMatchObject({ type: "patch", origin: "ai:painter" });
    expect(client.messages.at(-1)?.watch).toEqual(edit.hint);
  }
  expect(
    (await post("/project/commands", { origin: "user", command: paint(17), watch: true })).status,
  ).toBe(200);
  await client.waitFor((events) => events.some((event) => event.revision === 5));
  expect(client.messages.at(-1)).not.toHaveProperty("watch");
  expect(
    (await post("/project/commands", { origin: "ai:painter", command: paint(24), watch: "false" }))
      .status,
  ).toBe(400);
  client.socket.send(JSON.stringify({ type: "resync" }));
  await client.waitFor(
    (events) => events.filter((event) => event.type === "snapshot").length === 2,
  );
  expect(client.messages.at(-1)).toMatchObject({ type: "snapshot", revision: 5 });
});

test("oversized point lists and mixed batches retain their watch mode and one-step history", async () => {
  const handle = await daemon();
  await create(handle);
  const client = await connectWatch(handle);
  const source = paint(23);
  const pixels = Array.from({ length: 1025 }, () => ({
    x: 1,
    y: 1,
    color: { r: 8, g: 0, b: 0, a: 255 },
  }));
  const edits = [
    {
      command: { type: "SetPixels", params: { target: source.params.target, pixels } },
      label: "Many samples",
      watch: true,
    },
    {
      command: {
        type: "Batch",
        params: {
          commands: [
            source,
            {
              type: "RenameLayer",
              params: { spriteId: "sprite", layerId: "layer", name: "Outline" },
            },
          ],
        },
      },
      label: "Paint and name",
      watch: false,
    },
  ];
  for (const [index, edit] of edits.entries()) {
    const revision = index + 1;
    const reply = await request(handle.url, "/api/projects/project/commands", {
      method: "POST",
      headers: headers(handle),
      body: JSON.stringify({ origin: "ai:painter", ...edit }),
    });
    expect(reply.status).toBe(200);
    await client.waitFor((events) => events.some((event) => event.revision === revision));
    expect(client.messages.at(-1)).toMatchObject({
      type: "patch",
      history: { undoCount: revision, undoLabel: edit.label },
    });
    expect(client.messages.at(-1)?.watch).toEqual({
      mode: edit.watch,
      kind: "edit",
      label: edit.label,
    });
  }
});

test("Take over is ordered with edits, broadcasts and persists until an approved browser resumes", async () => {
  const browserOrigin = "http://127.0.0.1:5173";
  const handle = await daemon({ allowedOrigins: [browserOrigin] });
  await create(handle);
  const other = deserializeProject(projectSnapshot());
  other.id = "another-project";
  const post = (path: string, body: unknown) =>
    request(handle.url, `/api/projects${path}`, {
      method: "POST",
      headers: headers(handle),
      body: JSON.stringify(body),
    });
  expect((await post("", { snapshot: serializeProject(other) })).status).toBe(200);
  const control = await connectWatch(handle, { origin: browserOrigin });
  const observer = await connectWatch(handle);
  control.socket.send(
    JSON.stringify({
      type: "command",
      requestId: "before",
      origin: "ai:painter",
      command: paint(17),
    }),
  );
  control.socket.send(JSON.stringify({ type: "watch-control", requestId: "pause", paused: true }));
  control.socket.send(JSON.stringify({ type: "undo", requestId: "after", origin: "ai:painter" }));
  await control.waitFor(
    (events) =>
      events.some((event) => event.requestId === "after") &&
      events.some((event) => event.requestId === "pause"),
  );
  expect(control.messages).toContainEqual({ type: "ack", requestId: "pause", revision: 1 });
  expect(control.messages.find((event) => event.requestId === "after")).toMatchObject({
    type: "error",
    error: expect.stringMatching(/paused.*resume/i),
  });
  await observer.waitFor((events) => events.some((event) => event.type === "watch-state"));
  expect(observer.messages.slice(1)).toMatchObject([
    { type: "patch", revision: 1 },
    { type: "watch-state", projectId: "project", paused: true },
  ]);
  observer.socket.send(
    JSON.stringify({ type: "watch-control", requestId: "native-resume", paused: false }),
  );
  await observer.waitFor((events) => events.some((event) => event.requestId === "native-resume"));
  expect(observer.messages.at(-1)).toMatchObject({ type: "error", requestId: "native-resume" });
  control.socket.send(
    JSON.stringify({
      type: "watch-control",
      requestId: "invalid-resume",
      paused: false,
      origin: "user",
    }),
  );
  await control.waitFor((events) => events.some((event) => event.requestId === "invalid-resume"));
  expect(control.messages.at(-1)).toMatchObject({ type: "error", requestId: "invalid-resume" });

  const edit = { origin: "ai:painter", command: paint(34) };
  for (const action of ["commands", "undo", "redo"]) {
    const reply = await post(
      `/project/${action}`,
      action === "commands" ? edit : { origin: edit.origin },
    );
    expect(reply.status).toBe(409);
    expect(await reply.json()).toEqual({ error: expect.stringMatching(/paused.*resume/i) });
  }
  expect((await post("/another-project/commands", edit)).status).toBe(200);
  expect((await post("/project/undo", { origin: "user" })).status).toBe(200);
  expect((await post("/project/redo", { origin: "user" })).status).toBe(200);
  expect(
    (await post("/project/commands", { ...edit, origin: "user", command: paint(23, 1) })).status,
  ).toBe(200);
  const current = () => request(handle.url, "/api/projects/project", { headers: headers(handle) });
  expect(await (await current()).json()).toMatchObject({
    revision: 4,
    history: { undoCount: 2, redoCount: 0 },
  });
  control.socket.terminate();
  const reconnected = await connectWatch(handle, { origin: browserOrigin });
  expect(reconnected.messages[0]).toMatchObject({ type: "snapshot", revision: 4, aiPaused: true });
  reconnected.socket.send(
    JSON.stringify({ type: "watch-control", requestId: "resume", paused: false }),
  );
  await reconnected.waitFor((events) => events.some((event) => event.requestId === "resume"));
  expect(reconnected.messages.slice(1)).toEqual([
    { type: "watch-state", projectId: "project", paused: false },
    { type: "ack", requestId: "resume", revision: 4 },
  ]);
  expect(await (await current()).json()).not.toHaveProperty("aiPaused");
  expect((await post("/project/commands", edit)).status).toBe(200);
});

test("HTTP request arrival reserves its place before a slow body completes", async () => {
  const handle = await daemon();
  await create(handle);
  const client = await connect(handle);
  const payload = JSON.stringify({ origin: "user", command: paint(11) });
  let finish!: () => void;
  const first = new Promise<number>((resolve, reject) => {
    const req = httpRequest(
      `${handle.url}/api/projects/project/commands`,
      { method: "POST", headers: headers(handle) },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode as number));
      },
    );
    req.on("error", reject);
    req.write(payload.slice(0, 10));
    finish = () => req.end(payload.slice(10));
  });
  // A following GET on the same server ensures the first headers reached its request handler.
  const probe = await request(handle.url, "/api/projects", { headers: headers(handle) });
  expect(probe.status).toBe(200);
  client.socket.send(
    JSON.stringify({ type: "command", requestId: "second", origin: "ai:test", command: paint(22) }),
  );
  await new Promise((resolve) => setImmediate(resolve));
  finish();
  expect(await first).toBe(200);
  await client.waitFor((events) => events.some((event) => event.type === "ack"));
  const patches = client.messages.filter((event) => event.type === "patch");
  expect(patches.map((event) => event.origin)).toEqual(["user", "ai:test"]);
  expect(patches.map((event) => event.revision)).toEqual([1, 2]);
});

test("two clients converge, Batch is one undo step, noops and errors retain revision, reconnect hydrates", async () => {
  const handle = await daemon();
  await create(handle);
  const left = await connect(handle);
  const right = await connect(handle);
  left.socket.send(
    JSON.stringify({ type: "command", requestId: "left", origin: "user", command: paint(11) }),
  );
  await right.waitFor((events) => events.some((event) => event.revision === 1));
  right.socket.send(
    JSON.stringify({
      type: "command",
      requestId: "right",
      origin: "ai:painter",
      label: "AI edit",
      command: { type: "Batch", params: { commands: [paint(22), paint(33, 1)] } },
    }),
  );
  await left.waitFor((events) => events.some((event) => event.revision === 2));
  await right.waitFor((events) =>
    events.some((event) => event.type === "ack" && event.requestId === "right"),
  );
  expect(left.messages.filter((event) => event.type === "patch")).toEqual(
    right.messages.filter((event) => event.type === "patch"),
  );
  const replicas = [left, right].map((client) => {
    const project = deserializeProject(client.messages[0]?.snapshot as string);
    for (const event of client.messages)
      if (event.type === "patch") applyPatch(project, event.patch);
    return serializeProject(project);
  });
  expect(replicas[0]).toBe(replicas[1]);
  const undo = await request(handle.url, "/api/projects/project/undo", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ origin: "user" }),
  });
  expect(await undo.json()).toMatchObject({
    revision: 3,
    history: { undoCount: 1, redoCount: 1, redoLabel: "AI edit" },
  });
  const noop = await request(handle.url, "/api/projects/project/commands", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ origin: "user", command: paint(11) }),
  });
  expect(await noop.json()).toMatchObject({ revision: 3, patch: null });
  const invalid = await request(handle.url, "/api/projects/project/commands", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ origin: "user", command: { type: "Unknown", params: {} } }),
  });
  expect(invalid.status).toBe(400);
  right.socket.terminate();
  const redo = await request(handle.url, "/api/projects/project/redo", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ origin: "user" }),
  });
  expect(await redo.json()).toMatchObject({ revision: 4, history: { undoCount: 2, redoCount: 0 } });
  const reconnected = await connect(handle);
  const snapshot = reconnected.messages[0];
  expect(snapshot).toMatchObject({ type: "snapshot", revision: 4 });
  const decoded = JSON.parse(snapshot?.snapshot as string);
  expect(Buffer.from(decoded.sprites[0].cels[0].buffer.data, "base64")).toEqual(
    Buffer.from([22, 0, 0, 255, 33, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0]),
  );
  reconnected.socket.send(JSON.stringify({ type: "resync" }));
  await reconnected.waitFor(
    (events) => events.filter((event) => event.type === "snapshot").length === 2,
  );
});

test("snapshot and native input limits reject oversized declared bodies and files before decoding", async () => {
  const handle = await daemon();
  const declared = await new Promise<number>((resolve, reject) => {
    const req = httpRequest(
      `${handle.url}/api/projects`,
      {
        method: "POST",
        headers: { ...headers(handle), "content-length": String(128 * 1024 * 1024 + 1) },
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode as number));
      },
    );
    req.on("error", reject);
    req.end();
  });
  expect(declared).toBe(413);
  const path = join(directories.at(-1) as string, "oversized.dottery");
  await writeFile(path, "");
  await truncate(path, 128 * 1024 * 1024 + 1);
  const opened = await request(handle.url, "/api/projects/open", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ path }),
  });
  expect(opened.status).toBe(400);
  const list = await request(handle.url, "/api/projects", { headers: headers(handle) });
  expect(await list.json()).toEqual({ projects: [] });
});

test("daemon close is idempotent and terminates open event streams", async () => {
  const handle = await daemon();
  await create(handle);
  const client = await connect(handle);
  const closed = once(client.socket, "close");
  await Promise.all([handle.close(), handle.close()]);
  await closed;
  expect(client.socket.readyState).toBe(WebSocketClient.CLOSED);
});

test("failed native encoding keeps the exact existing target file and leaves no temporary file", async () => {
  const handle = await daemon();
  const project = deserializeProject(projectSnapshot());
  const sprite = project.sprites[0];
  const owner = sprite?.cels[0];
  if (!sprite || !owner) throw new Error("Missing fixture sprite");
  sprite.frames = Array.from({ length: 4097 }, (_, index) => createFrame({ index }));
  sprite.cels = [
    owner,
    ...sprite.frames
      .slice(1)
      .map((frame) => createLinkedCel(owner, { layerId: "layer", frameIndex: frame.index })),
  ];
  const created = await request(handle.url, "/api/projects", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ snapshot: serializeProject(project) }),
  });
  expect(created.status).toBe(200);
  const directory = directories.at(-1) as string;
  const path = join(directory, "keep.dottery");
  const original = Buffer.from([1, 2, 3, 4, 5]);
  await writeFile(path, original);
  const failed = await request(handle.url, "/api/projects/project/save", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ path }),
  });
  expect(failed.status).toBe(400);
  expect(await readFile(path)).toEqual(original);
  expect((await readdir(directory)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
});

test("duplicate websocket request IDs cannot apply an edit twice", async () => {
  const handle = await daemon();
  await create(handle);
  const client = await connect(handle);
  client.socket.send(
    JSON.stringify({ type: "command", requestId: "same", origin: "user", command: paint(11) }),
  );
  await client.waitFor((events) => events.some((event) => event.type === "ack"));
  client.socket.send(
    JSON.stringify({ type: "command", requestId: "same", origin: "user", command: paint(22) }),
  );
  await client.waitFor((events) =>
    events.some((event) => event.type === "error" || event.revision === 2),
  );
  expect(client.messages.filter((event) => event.type === "patch")).toHaveLength(1);
  expect(client.messages.at(-1)).toMatchObject({ type: "error", requestId: "same" });
});

test("Host, Origin and bearer checks protect HTTP and WebSocket upgrades", async () => {
  const handle = await daemon({ allowedOrigins: ["http://127.0.0.1:5173"] });
  await create(handle);
  for (const origin of [
    "null",
    "http://evil.example",
    "http://127.0.0.1:5174",
    "http://127.0.0.1:5173.evil.example",
  ]) {
    const response = await request(handle.url, "/api/projects", {
      headers: { ...headers(handle), origin },
    });
    expect(response.status).toBe(403);
  }
  const approved = await request(handle.url, "/api/projects", {
    headers: { origin: "http://127.0.0.1:5173" },
  });
  expect(approved.status).toBe(200);
  expect(approved.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:5173");
  const browser = new WebSocketClient(
    `${handle.url.replace("http", "ws")}/api/projects/project/events`,
    { origin: "http://127.0.0.1:5173" },
  );
  const [snapshot] = await once(browser, "message");
  expect(JSON.parse(snapshot.toString())).toMatchObject({ type: "snapshot", revision: 0 });
  browser.terminate();
  const preflight = await request(handle.url, "/api/projects", {
    method: "OPTIONS",
    headers: { origin: "http://127.0.0.1:5173", "access-control-request-method": "POST" },
  });
  expect(preflight.status).toBe(204);
  for (const host of [
    "evil.example",
    "127.0.0.1",
    "127.0.0.1.evil.example:7433",
    "localhost:7433",
  ]) {
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        `${handle.url}/api/projects`,
        { headers: { ...headers(handle), host } },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode as number));
        },
      );
      req.on("error", reject);
      req.end();
    });
    expect(status).toBe(400);
  }
  for (const values of [
    {},
    { authorization: "Bearer bad" },
    { authorization: `Bearer ${handle.token}`, origin: "null" },
  ]) {
    const status = await new Promise<number>((resolve, reject) => {
      const socket = new WebSocketClient(
        `${handle.url.replace("http", "ws")}/api/projects/project/events`,
        { headers: values },
      );
      socket.on("unexpected-response", (_request, res) => {
        res.resume();
        resolve(res.statusCode as number);
      });
      socket.on("open", () => {
        socket.terminate();
        reject(new Error("Unauthorized socket opened"));
      });
      socket.on("error", reject);
    });
    expect([401, 403]).toContain(status);
  }
});

test("strict HTTP and malformed/binary/oversized socket messages leave project and history intact", async () => {
  const handle = await daemon();
  await create(handle);
  const client = await connect(handle);
  for (const text of [
    "{",
    JSON.stringify({ type: "resync", extra: true }),
    JSON.stringify({ type: "undo", requestId: "bad", origin: "ai:" }),
    JSON.stringify({
      type: "command",
      requestId: "bad-key",
      origin: "user",
      command: paint(11),
      ignored: 1,
    }),
  ]) {
    const previous = client.messages.length;
    client.socket.send(text);
    await client.waitFor((events) => events.length > previous);
    expect(client.messages.at(-1)?.type).toBe("error");
  }
  client.socket.send(Buffer.from("{}"));
  await client.waitFor((events) => events.filter((event) => event.type === "error").length === 5);
  const malformed = await request(handle.url, "/api/projects/project/commands", {
    method: "POST",
    headers: headers(handle),
    body: "{",
  });
  expect(malformed.status).toBe(400);
  const chunked = await new Promise<number>((resolve, reject) => {
    const req = httpRequest(
      `${handle.url}/api/projects/project/commands`,
      { method: "POST", headers: headers(handle) },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode as number));
      },
    );
    req.on("error", reject);
    req.write(" ".repeat(512 * 1024));
    req.end(" ".repeat(512 * 1024 + 1));
  });
  expect(chunked).toBe(413);
  const oversized = await connect(handle);
  const closed = once(oversized.socket, "close");
  oversized.socket.send(" ".repeat(1024 * 1024 + 1));
  const [code] = await closed;
  expect(code).toBe(1009);
  const current = await request(handle.url, "/api/projects/project", { headers: headers(handle) });
  expect(await current.json()).toMatchObject({
    revision: 0,
    history: { undoCount: 0, redoCount: 0 },
  });
});

test("exports exact native and PNG bytes, sheet metadata and animation signatures without edits", async () => {
  const handle = await daemon();
  const snapshot = deserializeProject(projectSnapshot());
  const cel = snapshot.sprites[0]?.cels[0];
  if (!cel) throw new Error("Missing fixture cel");
  cel.buffer = createRgbaBuffer(
    2,
    2,
    new Uint8ClampedArray([7, 8, 9, 0, 22, 33, 44, 255, 0, 0, 0, 0, 0, 0, 0, 0]),
  );
  const response = await request(handle.url, "/api/projects", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ snapshot: serializeProject(snapshot) }),
  });
  expect(response.status).toBe(200);
  for (const format of ["native", "png", "gif", "apng", "sheet"]) {
    const output = await request(handle.url, "/api/projects/project/export", {
      method: "POST",
      headers: headers(handle),
      body: JSON.stringify({ format, spriteId: "sprite" }),
    });
    expect(output.status).toBe(200);
    if (format === "sheet") {
      const data = (await output.json()) as {
        image: string;
        metadata: {
          frames: Array<{ frame: { w: number; h: number } }>;
          meta: { size: { w: number; h: number } };
        };
      };
      expect(data.metadata.frames[0]?.frame).toEqual({ x: 0, y: 0, w: 2, h: 2 });
      expect(data.metadata.meta.size).toEqual({ w: 2, h: 2 });
      expect(decodePng(Buffer.from(data.image, "base64")).width).toBe(2);
    } else {
      const bytes = new Uint8Array(await output.arrayBuffer());
      if (format === "native")
        expect(serializeProject(decodeNative(bytes))).toBe(serializeProject(snapshot));
      if (format === "png")
        expect([...decodePng(bytes).data.slice(4, 8)]).toEqual([22, 33, 44, 255]);
      if (format === "gif") expect(Buffer.from(bytes.slice(0, 6)).toString()).toBe("GIF89a");
      if (format === "apng") expect(Buffer.from(bytes).includes(Buffer.from("acTL"))).toBe(true);
    }
  }
  const current = await request(handle.url, "/api/projects/project", { headers: headers(handle) });
  expect(await current.json()).toMatchObject({
    revision: 0,
    history: { undoCount: 0, redoCount: 0 },
  });
});

test("open/save preserves hidden RGBA, index bytes, cel links and tiles and failed replacement keeps the target", async () => {
  const handle = await daemon();
  const directory = directories.at(-1) as string;
  const path = join(directory, "native.dottery");
  const rgbaOwner = createCel({
    layerId: "rgba-layer",
    frameIndex: 0,
    buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([11, 22, 33, 0])),
  });
  const indexedOwner = createCel({
    layerId: "index-layer",
    frameIndex: 0,
    buffer: createIndexedBuffer(1, 1, new Uint8Array([2])),
  });
  const project = createProject({
    id: "exact",
    palettes: [
      createPalette({
        id: "palette",
        colors: [
          { r: 1, g: 2, b: 3, a: 0 },
          { r: 2, g: 3, b: 4, a: 255 },
          { r: 2, g: 3, b: 4, a: 255 },
        ],
      }),
    ],
    sprites: [
      createSprite({
        id: "rgba",
        width: 1,
        height: 1,
        paletteId: "palette",
        layers: [createLayer({ id: "rgba-layer" })],
        frames: [createFrame(), createFrame({ index: 1 })],
        cels: [rgbaOwner, createLinkedCel(rgbaOwner, { layerId: "rgba-layer", frameIndex: 1 })],
      }),
      createSprite({
        id: "indexed",
        width: 1,
        height: 1,
        colorMode: "indexed",
        paletteId: "palette",
        layers: [
          createLayer({ id: "index-layer" }),
          createLayer({ id: "tile-layer", type: "tilemap" }),
        ],
        cels: [indexedOwner],
        tilemaps: [
          {
            layerId: "tile-layer",
            tileWidth: 1,
            tileHeight: 1,
            columns: 1,
            rows: 1,
            tiles: [createIndexedBuffer(1, 1, new Uint8Array([2]))],
            cells: [{ tileIndex: 0, flipX: false, flipY: false, rotate90: false }],
          },
        ],
      }),
    ],
  });
  await writeFile(path, encodeNative(project));
  const opened = await request(handle.url, "/api/projects/open", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ path }),
  });
  expect(opened.status).toBe(200);
  const loaded = (await opened.json()) as { snapshot: string };
  expect(loaded.snapshot).toBe(serializeProject(project));
  const saved = await request(handle.url, "/api/projects/exact/save", {
    method: "POST",
    headers: headers(handle),
    body: "{}",
  });
  expect(saved.status).toBe(200);
  expect(serializeProject(decodeNative(await readFile(path)))).toBe(serializeProject(project));
  const targetDirectory = join(directory, "target");
  await mkdir(targetDirectory);
  await writeFile(join(targetDirectory, "keep"), "keep");
  const failed = await request(handle.url, "/api/projects/exact/save", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ path: targetDirectory }),
  });
  expect(failed.status).toBe(400);
  expect(await readFile(join(targetDirectory, "keep"), "utf8")).toBe("keep");
  expect((await readdir(directory)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
});

test.each([false, true])(
  "legacy .pforge opens and migrates on Save without replacing files (collision: %s)",
  async (collision) => {
    const handle = await daemon();
    const directory = await mkdtemp(join(tmpdir(), "dottery-legacy-"));
    directories.push(directory);
    const legacy = join(directory, "character.PFORGE");
    const modern = join(directory, "character.dottery");
    const original = encodeNative(deserializeProject(projectSnapshot()));
    await writeFile(legacy, original);
    if (collision) await writeFile(modern, "existing");
    const post = (path: string, body: unknown) =>
      request(handle.url, path, {
        method: "POST",
        headers: headers(handle),
        body: JSON.stringify(body),
      });
    const opened = await post("/api/projects/open", { path: legacy });
    expect(opened.status).toBe(200);
    const before = (await opened.json()) as { snapshot: string };
    expect(await readFile(legacy)).toEqual(Buffer.from(original));
    const first = await post("/api/projects/project/save", {});
    if (collision) {
      expect(first.status).toBe(409);
      expect(await readFile(modern, "utf8")).toBe("existing");
      const alternative = join(directory, "migrated.dottery");
      expect((await post("/api/projects/project/save", { path: alternative })).status).toBe(200);
      expect(serializeProject(decodeNative(await readFile(alternative)))).toBe(before.snapshot);
    } else {
      expect(first.status).toBe(200);
      expect(await first.json()).toMatchObject({ path: modern });
      expect(serializeProject(decodeNative(await readFile(modern)))).toBe(before.snapshot);
      expect(
        (await post("/api/projects/project/commands", { origin: "user", command: paint(80) }))
          .status,
      ).toBe(200);
      const saved = await post("/api/projects/project/save", {});
      expect(await saved.json()).toMatchObject({ path: modern, revision: 1 });
    }
    expect(await readFile(legacy)).toEqual(Buffer.from(original));
  },
);

test("a v1 shared snapshot opens as v2 without changing its art or revision", async () => {
  const handle = await daemon();
  const current = JSON.parse(projectSnapshot());
  const opened = await request(handle.url, "/api/projects", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ snapshot: JSON.stringify({ ...current, schemaVersion: 1 }) }),
  });
  expect(opened.status).toBe(200);
  const reply = (await opened.json()) as { snapshot: string; revision: number };
  expect(reply.revision).toBe(0);
  expect(JSON.parse(reply.snapshot)).toEqual({ ...current, schemaVersion: 2 });
});

test("concurrent config creation converges on one atomically published random token", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dottery-daemon-"));
  directories.push(directory);
  const path = join(directory, "config.json");
  const values = await Promise.all(Array.from({ length: 12 }, () => loadOrCreateConfig(path)));
  expect(new Set(values.map((value) => value.config.token)).size).toBe(1);
  expect(values[0]?.config.token).toMatch(/^[0-9a-f]{64}$/);
  const info = await stat(path);
  expect(info.size).toBeLessThan(1024);
});

test("a large committed patch uses a bounded resync event and HTTP resync result", async () => {
  const handle = await daemon();
  const project = deserializeProject(projectSnapshot());
  const sprite = project.sprites[0];
  if (!sprite) throw new Error("Missing fixture sprite");
  sprite.width = 256;
  sprite.height = 128;
  const cel = sprite.cels[0];
  if (!cel) throw new Error("Missing fixture cel");
  cel.buffer = createRgbaBuffer(256, 128);
  const created = await request(handle.url, "/api/projects", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ snapshot: serializeProject(project) }),
  });
  expect(created.status).toBe(200);
  const client = await connectWatch(handle);
  const legacy = await connect(handle);
  const response = await request(handle.url, "/api/projects/project/commands", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({
      origin: "ai:fill",
      command: {
        type: "FloodFill",
        params: {
          target: { spriteId: "sprite", layerId: "layer", frameIndex: 0 },
          seed: { x: 0, y: 0 },
          color: { r: 1, g: 2, b: 3, a: 255 },
        },
      },
    }),
  });
  expect(await response.json()).toMatchObject({ revision: 1, resync: true, patch: null });
  await client.waitFor((events) => events.some((event) => event.type === "resync"));
  expect(client.messages.at(-1)).toMatchObject({ type: "resync", revision: 1, origin: "ai:fill" });
  expect(client.messages.at(-1)?.watch).toEqual({ mode: "auto", kind: "edit", label: "FloodFill" });
  expect(Buffer.byteLength(JSON.stringify(client.messages.at(-1)))).toBeLessThan(1024);
  await legacy.waitFor((events) => events.some((event) => event.type === "resync"));
  expect(legacy.messages.at(-1)).toEqual({
    type: "resync",
    projectId: "project",
    revision: 1,
    origin: "ai:fill",
    history: { undoCount: 1, redoCount: 0, undoLabel: "FloodFill" },
  });
  client.socket.send(JSON.stringify({ type: "resync" }));
  await client.waitFor(
    (events) => events.filter((event) => event.type === "snapshot").length === 2,
  );
  expect(client.messages.at(-1)?.revision).toBe(1);
});

test("invalid bind options and config files fail closed without rewriting config", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dottery-daemon-"));
  directories.push(directory);
  const path = join(directory, "config.json");
  await writeFile(path, "not-json");
  await expect(startDaemon({ configPath: path, host: "0.0.0.0", port: 0 })).rejects.toThrow();
  await expect(startDaemon({ configPath: path, port: -1 })).rejects.toThrow();
  await expect(
    startDaemon({ configPath: path, port: 0, allowedOrigins: ["https://evil.example"] }),
  ).rejects.toThrow();
  expect(() => validateOrigins(["http://127.0.0.1:5173/"])).toThrow();
  await expect(loadOrCreateConfig(path)).rejects.toThrow();
  expect(await readFile(path, "utf8")).toBe("not-json");
});

test("invalid UTF-8 JSON is rejected instead of silently replacing bytes in document metadata", async () => {
  const handle = await daemon();
  const text = JSON.stringify({ snapshot: projectSnapshot().replace("Test project", "Test-name") });
  const bytes = Buffer.from(text);
  const index = bytes.indexOf(Buffer.from("Test-name"));
  bytes[index] = 255;
  const response = await request(handle.url, "/api/projects", {
    method: "POST",
    headers: headers(handle),
    body: bytes,
  });
  expect(response.status).toBe(400);
  const list = await request(handle.url, "/api/projects", { headers: headers(handle) });
  expect(await list.json()).toEqual({ projects: [] });
});

test("normalized request paths retain the same HTTP arrival ordering", async () => {
  const handle = await daemon();
  await create(handle);
  const client = await connect(handle);
  const payload = JSON.stringify({ origin: "user", command: paint(11) });
  let finish!: () => void;
  const done = new Promise<void>((resolve, reject) => {
    const req = httpRequest(
      `${handle.url}/api/projects/unused/../project/commands`,
      {
        method: "POST",
        headers: headers(handle),
        path: "/api/projects/unused/../project/commands",
      },
      (res) => {
        res.resume();
        res.on("end", resolve);
      },
    );
    req.on("error", reject);
    req.write(payload.slice(0, 10));
    finish = () => req.end(payload.slice(10));
  });
  await request(handle.url, "/api/projects", { headers: headers(handle) });
  client.socket.send(
    JSON.stringify({
      type: "command",
      requestId: "normalized",
      origin: "ai:test",
      command: paint(22),
    }),
  );
  await new Promise((resolve) => setImmediate(resolve));
  finish();
  await done;
  await client.waitFor((events) => events.filter((event) => event.type === "patch").length === 2);
  expect(
    client.messages.filter((event) => event.type === "patch").map((event) => event.origin),
  ).toEqual(["user", "ai:test"]);
});

test("empty project creation, list and no-op history have exact server shapes", async () => {
  const handle = await daemon();
  const empty = serializeProject(createProject({ id: "empty", name: "Empty" }));
  const created = await request(handle.url, "/api/projects", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ snapshot: empty }),
  });
  expect(await created.json()).toEqual({
    type: "snapshot",
    projectId: "empty",
    revision: 0,
    snapshot: empty,
    history: { undoCount: 0, redoCount: 0 },
  });
  const list = await request(handle.url, "/api/projects", { headers: headers(handle) });
  expect(await list.json()).toEqual({ projects: [{ id: "empty", name: "Empty", revision: 0 }] });
  for (const kind of ["undo", "redo"]) {
    const noop = await request(handle.url, `/api/projects/empty/${kind}`, {
      method: "POST",
      headers: headers(handle),
      body: JSON.stringify({ origin: "user" }),
    });
    expect(await noop.json()).toEqual({
      revision: 0,
      history: { undoCount: 0, redoCount: 0 },
      patch: null,
    });
  }
});

test("socket startup snapshot includes earlier queued HTTP edit with no subscription gap", async () => {
  const handle = await daemon();
  await create(handle);
  const payload = JSON.stringify({ origin: "user", command: paint(11) });
  let finish!: () => void;
  const edit = new Promise<void>((resolve, reject) => {
    const req = httpRequest(
      `${handle.url}/api/projects/project/commands`,
      { method: "POST", headers: headers(handle) },
      (res) => {
        res.resume();
        res.on("end", resolve);
      },
    );
    req.on("error", reject);
    req.write(payload.slice(0, 10));
    finish = () => req.end(payload.slice(10));
  });
  await request(handle.url, "/api/projects", { headers: headers(handle) });
  const connecting = connect(handle);
  finish();
  await edit;
  const client = await connecting;
  expect(client.messages[0]).toMatchObject({
    type: "snapshot",
    revision: 1,
    history: { undoCount: 1 },
  });
  const next = await request(handle.url, "/api/projects/project/commands", {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ origin: "user", command: paint(22) }),
  });
  expect(next.status).toBe(200);
  await client.waitFor((events) => events.some((event) => event.type === "patch"));
  expect(client.messages[1]).toMatchObject({ type: "patch", revision: 2 });
});

async function request(
  base: string,
  path: string,
  init: RequestInit & { headers?: Record<string, string> } = {},
): Promise<Response> {
  return fetch(`${base}${path}`, init);
}

test("creates a project over HTTP and broadcasts an ordered patch before its ack", async () => {
  const handle = await daemon();
  const created = await request(handle.url, "/api/projects", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${handle.token}` },
    body: JSON.stringify({ snapshot: projectSnapshot() }),
  });
  expect(created.status).toBe(200);
  const snapshot = (await created.json()) as { projectId: string; revision: number };
  expect(snapshot.projectId).toBe("project");
  expect(snapshot.revision).toBe(0);

  const socket = new WebSocketClient(
    `${handle.url.replace("http", "ws")}/api/projects/project/events`,
    {
      headers: { authorization: `Bearer ${handle.token}` },
    },
  );
  const messages: string[] = [];
  socket.on("message", (data) => messages.push(data.toString()));
  await once(socket, "open");
  await new Promise((resolve) => setImmediate(resolve));
  expect(JSON.parse(messages[0] as string).type).toBe("snapshot");

  const command = {
    type: "command",
    requestId: "request-1",
    origin: "ai:test",
    command: {
      type: "SetPixels",
      params: {
        target: { spriteId: "sprite", layerId: "layer", frameIndex: 0 },
        pixels: [{ x: 0, y: 0, color: { r: 255, g: 0, b: 0, a: 255 } }],
      },
    },
  };
  socket.send(JSON.stringify(command));
  await new Promise<void>((resolve) => {
    const check = () =>
      messages.some((message) => JSON.parse(message).type === "ack")
        ? resolve()
        : setImmediate(check);
    check();
  });
  expect(messages.map((message) => JSON.parse(message).type)).toEqual(["snapshot", "patch", "ack"]);
  expect(JSON.parse(messages[1] as string).revision).toBe(1);
  socket.close();
});

test("requires an approved origin or the persisted bearer token and reuses the token", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dottery-daemon-"));
  const configPath = join(directory, "daemon.json");
  try {
    const first = await daemon({ configPath, allowedOrigins: ["http://127.0.0.1:5173"] });
    const missing = await request(first.url, "/api/projects");
    expect(missing.status).toBe(401);
    const invalidOrigin = await request(first.url, "/api/projects", {
      headers: { origin: "null", authorization: `Bearer ${first.token}` },
    });
    expect(invalidOrigin.status).toBe(403);
    const config = await readFile(configPath, "utf8");
    expect(config).toContain("token");
    await first.close();
    handles.splice(handles.indexOf(first), 1);
    const second = await daemon({ configPath });
    expect(second.token).toBe(first.token);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("saves native bytes atomically and preserves the existing file after a failed save", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dottery-daemon-"));
  const path = join(directory, "project.dottery");
  try {
    const handle = await daemon();
    const created = await request(handle.url, "/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${handle.token}` },
      body: JSON.stringify({ snapshot: projectSnapshot() }),
    });
    expect(created.status).toBe(200);
    const save = await request(handle.url, "/api/projects/project/save", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${handle.token}` },
      body: JSON.stringify({ path }),
    });
    expect(save.status).toBe(200);
    const original = await readFile(path);
    const failed = await request(handle.url, "/api/projects/project/save", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${handle.token}` },
      body: JSON.stringify({ path: join(directory, "missing", "project.dottery") }),
    });
    expect(failed.status).toBeGreaterThanOrEqual(400);
    expect(await readFile(path)).toEqual(original);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects an oversized command body before parsing it", async () => {
  const handle = await daemon();
  const created = await request(handle.url, "/api/projects", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${handle.token}` },
    body: JSON.stringify({ snapshot: projectSnapshot() }),
  });
  expect(created.status).toBe(200);
  const response = await request(handle.url, "/api/projects/project/commands", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${handle.token}` },
    body: JSON.stringify({
      origin: "user",
      command: { type: "SetPixels", params: {} },
      padding: "x".repeat(1024 * 1024),
    }),
  });
  expect(response.status).toBe(413);
});
