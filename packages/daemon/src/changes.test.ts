import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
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
  type Project,
  serializeProject,
} from "@dottery/core";
import type { CelTarget, CommandData } from "@dottery/core/commands";
import { afterEach, expect, test } from "vitest";
import WebSocketClient from "ws";
import { type DaemonHandle, startDaemon } from "./server.js";

const handles: DaemonHandle[] = [];
const directories: string[] = [];
const target = { spriteId: "sprite", layerId: "owner", frameIndex: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const zero = { r: 0, g: 0, b: 0, a: 0 };

type ChangesResponse = {
  projectId: string;
  fromRevision: number;
  revision: number;
  changes: {
    revision: number;
    origin: string;
    structural: boolean;
    targets: (CelTarget & { bounds: { x: number; y: number; width: number; height: number } })[];
    truncated: boolean;
  }[];
};

afterEach(async () => {
  while (handles.length) await handles.pop()?.close();
  while (directories.length)
    await rm(directories.pop() as string, { recursive: true, force: true });
});

function fixture(linkCount = 0, indexed = false): Project {
  const owner = createCel({
    layerId: "owner",
    frameIndex: 0,
    x: 2,
    y: 3,
    buffer: indexed ? createIndexedBuffer(5, 4) : createRgbaBuffer(5, 4),
  });
  const links = Array.from({ length: linkCount }, (_, index) =>
    createLinkedCel(owner, {
      layerId: "link",
      frameIndex: index + 1,
      x: 10,
      y: 8,
    }),
  );
  return createProject({
    id: "project",
    palettes: [createPalette({ id: "palette", colors: [zero, red, red] })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 32,
        height: 32,
        colorMode: indexed ? "indexed" : "rgba",
        paletteId: "palette",
        layers: [createLayer({ id: "owner" }), createLayer({ id: "link" })],
        frames: Array.from({ length: linkCount + 1 }, (_, index) => createFrame({ index })),
        cels: [owner, ...links],
      }),
    ],
  });
}

function headers(handle: DaemonHandle) {
  return { "content-type": "application/json", authorization: `Bearer ${handle.token}` };
}

function post(handle: DaemonHandle, suffix: string, value: unknown): Promise<Response> {
  return fetch(`${handle.url}/api/projects/project/${suffix}`, {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify(value),
  });
}

async function daemon(project = fixture()): Promise<DaemonHandle> {
  const directory = await mkdtemp(join(tmpdir(), "dottery-changes-"));
  directories.push(directory);
  const handle = await startDaemon({ port: 0, configPath: join(directory, "daemon.json") });
  handles.push(handle);
  const response = await fetch(`${handle.url}/api/projects`, {
    method: "POST",
    headers: headers(handle),
    body: JSON.stringify({ snapshot: serializeProject(project) }),
  });
  expect(response.status).toBe(200);
  return handle;
}

function paint(color = red, x = 1, y = 1, selected: CelTarget = target): CommandData {
  return { type: "SetPixels", params: { target: selected, pixels: [{ x, y, color }] } };
}

async function edit(handle: DaemonHandle, command: CommandData, origin = "user") {
  const response = await post(handle, "commands", { origin, command });
  expect(response.status).toBe(200);
  return response.json();
}

async function changes(handle: DaemonHandle, revision: number): Promise<ChangesResponse> {
  const response = await post(handle, "changes", { revision });
  expect(response.status).toBe(200);
  return (await response.json()) as ChangesResponse;
}

async function snapshot(handle: DaemonHandle) {
  const response = await fetch(`${handle.url}/api/projects/project`, { headers: headers(handle) });
  expect(response.status).toBe(200);
  return response.json();
}

test("reports exact net cel-local bounds for cropped owners and every linked placement", async () => {
  const handle = await daemon(fixture(1));
  for (const suffix of ["undo", "redo"])
    expect((await post(handle, suffix, { origin: "user" })).status).toBe(200);
  expect(await changes(handle, 0)).toEqual({
    projectId: "project",
    fromRevision: 0,
    revision: 0,
    changes: [],
  });
  await edit(handle, {
    type: "SetPixels",
    params: {
      target: { ...target, layerId: "link", frameIndex: 1 },
      pixels: [
        { x: 3, y: 2, color: red },
        { x: 1, y: 1, color: red },
        { x: 4, y: 3, color: zero },
      ],
    },
  });
  const before = await snapshot(handle);
  const expected = {
    projectId: "project",
    fromRevision: 0,
    revision: 1,
    changes: [
      {
        revision: 1,
        origin: "user",
        structural: false,
        targets: [
          { ...target, bounds: { x: 1, y: 1, width: 3, height: 2 } },
          {
            spriteId: "sprite",
            layerId: "link",
            frameIndex: 1,
            bounds: { x: 1, y: 1, width: 3, height: 2 },
          },
        ],
        truncated: false,
      },
    ],
  };
  expect(await changes(handle, 0)).toEqual(expected);
  expect(await changes(handle, 0)).toEqual(expected);
  expect(await changes(handle, 1)).toEqual({
    projectId: "project",
    fromRevision: 1,
    revision: 1,
    changes: [],
  });
  expect(await snapshot(handle)).toEqual(before);
});

test("journals WebSocket user edits, AI batches, Undo and Redo with their actual origins", async () => {
  const handle = await daemon();
  const socket = new WebSocketClient(
    `${handle.url.replace("http", "ws")}/api/projects/project/events`,
    { headers: { authorization: `Bearer ${handle.token}` } },
  );
  await once(socket, "message");
  const ack = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Missing edit acknowledgement")), 2000);
    socket.on("message", (data) => {
      const message = JSON.parse(data.toString());
      if (message.type === "ack") {
        clearTimeout(timeout);
        resolve();
      }
    });
  });
  socket.send(
    JSON.stringify({ type: "command", requestId: "user-edit", origin: "user", command: paint() }),
  );
  await ack;
  await edit(
    handle,
    { type: "Batch", params: { commands: [paint(red, 2, 0), paint(red, 4, 3)] } },
    "ai:painter",
  );
  expect(await edit(handle, paint(red, 2, 0))).toMatchObject({ revision: 2, patch: null });
  expect(
    await edit(handle, {
      type: "Batch",
      params: { commands: [paint(red, 0, 0), paint(zero, 0, 0)] },
    }),
  ).toMatchObject({ revision: 2, patch: null });
  for (const [suffix, origin] of [
    ["undo", "user"],
    ["redo", "ai:reviewer"],
  ] as const) {
    const response = await post(handle, suffix, { origin });
    expect(response.status).toBe(200);
  }
  const output = await changes(handle, 0);
  expect(output).toEqual({
    projectId: "project",
    fromRevision: 0,
    revision: 4,
    changes: [
      {
        revision: 1,
        origin: "user",
        structural: false,
        targets: [{ ...target, bounds: { x: 1, y: 1, width: 1, height: 1 } }],
        truncated: false,
      },
      ...[
        { revision: 2, origin: "ai:painter" },
        { revision: 3, origin: "user" },
        { revision: 4, origin: "ai:reviewer" },
      ].map((entry) => ({
        ...entry,
        structural: false,
        targets: [{ ...target, bounds: { x: 2, y: 0, width: 3, height: 4 } }],
        truncated: false,
      })),
    ],
  });
  expect(await changes(handle, 3)).toMatchObject({ changes: [output.changes[3]] });
});

test("metadata and mixed root patches require full inspection through Undo and Redo", async () => {
  const handle = await daemon();
  await edit(handle, {
    type: "Batch",
    params: {
      commands: [
        paint(),
        { type: "RenameLayer", params: { spriteId: "sprite", layerId: "owner", name: "Renamed" } },
      ],
    },
  });
  for (const suffix of ["undo", "redo"]) {
    const response = await post(handle, suffix, { origin: "user" });
    expect(response.status).toBe(200);
  }
  expect((await changes(handle, 0)).changes).toEqual(
    [1, 2, 3].map((revision) => ({
      revision,
      origin: "user",
      structural: true,
      targets: [],
      truncated: false,
    })),
  );
});

test("indexed edits report byte changes even when palette entries have the same visible color", async () => {
  const handle = await daemon(fixture(0, true));
  for (const color of [1, 2])
    await edit(handle, { type: "SetPixels", params: { target, pixels: [{ x: 4, y: 3, color }] } });
  expect((await changes(handle, 1)).changes).toEqual([
    {
      revision: 2,
      origin: "user",
      structural: false,
      targets: [{ ...target, bounds: { x: 4, y: 3, width: 1, height: 1 } }],
      truncated: false,
    },
  ]);
});

test.each([
  { linkCount: 63, truncated: false },
  { linkCount: 64, truncated: true },
])(
  "caps entries at 64 targets and reports omitted placements (links=$linkCount)",
  async ({ linkCount, truncated }) => {
    const handle = await daemon(fixture(linkCount));
    await edit(handle, paint());
    const output = await changes(handle, 0);
    expect(output.changes).toHaveLength(1);
    const entry = output.changes[0];
    expect(entry).toMatchObject({ revision: 1, structural: false, truncated });
    expect(entry?.targets).toHaveLength(64);
    expect(entry?.targets[0]).toEqual({ ...target, bounds: { x: 1, y: 1, width: 1, height: 1 } });
    expect(entry?.targets[63]).toEqual({
      spriteId: "sprite",
      layerId: "link",
      frameIndex: 63,
      bounds: { x: 1, y: 1, width: 1, height: 1 },
    });
  },
);

test("large edits that require transport resync still produce a compact exact summary", async () => {
  const handle = await daemon(
    createProject({
      id: "project",
      palettes: [createPalette({ id: "palette" })],
      sprites: [
        createSprite({
          id: "sprite",
          width: 256,
          height: 128,
          paletteId: "palette",
          layers: [createLayer({ id: "owner" })],
          cels: [
            createCel({ layerId: "owner", frameIndex: 0, buffer: createRgbaBuffer(256, 128) }),
          ],
        }),
      ],
    }),
  );
  expect(
    await edit(handle, {
      type: "FloodFill",
      params: { target, seed: { x: 0, y: 0 }, color: red },
    }),
  ).toMatchObject({ revision: 1, resync: true, patch: null });
  const output = await changes(handle, 0);
  expect(output.changes).toEqual([
    {
      revision: 1,
      origin: "user",
      structural: false,
      targets: [{ ...target, bounds: { x: 0, y: 0, width: 256, height: 128 } }],
      truncated: false,
    },
  ]);
  expect(JSON.stringify(output).length).toBeLessThan(512);
});

test("keeps only the newest 128 revisions and accepts exactly the oldest usable cursor", async () => {
  const handle = await daemon();
  for (let revision = 1; revision <= 130; revision++)
    await edit(handle, paint({ ...red, r: revision }));
  const output = await changes(handle, 2);
  expect(output).toMatchObject({ projectId: "project", fromRevision: 2, revision: 130 });
  expect(output.changes).toHaveLength(128);
  expect(output.changes[0]?.revision).toBe(3);
  expect(output.changes[127]?.revision).toBe(130);
  for (const revision of [0, 1, 131, Number.MAX_SAFE_INTEGER]) {
    const response = await post(handle, "changes", { revision });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: expect.stringMatching(/resync/i) });
  }
  expect(await changes(handle, 130)).toMatchObject({ revision: 130, changes: [] });
});

test("strict cursors, malformed JSON, query URLs and unauthorized requests cannot expose summaries", async () => {
  const handle = await daemon();
  await edit(handle, paint());
  const before = await snapshot(handle);
  for (const value of [
    {},
    { revision: -1 },
    { revision: 0.5 },
    { revision: Number.MAX_SAFE_INTEGER + 1 },
    { revision: "0" },
    { revision: null },
    { revision: 0, ignored: true },
    [],
    null,
  ]) {
    expect((await post(handle, "changes", value)).status).toBe(400);
  }
  for (const body of ["{", "", '{"revision":1e999}']) {
    const response = await fetch(`${handle.url}/api/projects/project/changes`, {
      method: "POST",
      headers: headers(handle),
      body,
    });
    expect(response.status).toBe(400);
  }
  for (const authorization of [undefined, "Bearer incorrect"]) {
    const response = await fetch(`${handle.url}/api/projects/project/changes`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(authorization ? { authorization } : {}),
      },
      body: '{"revision":0}',
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
  }
  expect((await post(handle, "changes?revision=0", { revision: 0 })).status).toBe(400);
  expect(
    (await fetch(`${handle.url}/api/projects/project/changes`, { headers: headers(handle) }))
      .status,
  ).toBe(404);
  const missing = await fetch(`${handle.url}/api/projects/missing/changes`, {
    method: "POST",
    headers: headers(handle),
    body: '{"revision":0}',
  });
  expect(missing.status).toBe(404);
  const future = await post(handle, "changes", { revision: 2 });
  expect(future.status).toBe(409);
  expect(await future.json()).toMatchObject({ error: expect.stringMatching(/resync/i) });
  expect(await snapshot(handle)).toEqual(before);
  expect((await changes(handle, 0)).changes).toHaveLength(1);
});

test("a changes read reserves its queue position before its slow body and later edits", async () => {
  const handle = await daemon();
  let finish!: () => void;
  const output = new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    const request = httpRequest(
      `${handle.url}/api/projects/project/changes`,
      { method: "POST", headers: headers(handle) },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode as number,
            body: JSON.parse(Buffer.concat(chunks).toString()),
          }),
        );
      },
    );
    request.on("error", reject);
    request.write('{"revision":');
    finish = () => request.end("0}");
  });
  // This unqueued probe ensures the slow request's headers have reached the daemon.
  await fetch(`${handle.url}/api/projects`, { headers: headers(handle) });
  const laterEdit = edit(handle, paint());
  await fetch(`${handle.url}/api/projects`, { headers: headers(handle) });
  finish();
  expect(await output).toEqual({
    status: 200,
    body: { projectId: "project", fromRevision: 0, revision: 0, changes: [] },
  });
  expect(await laterEdit).toMatchObject({ revision: 1 });
  expect((await changes(handle, 0)).changes).toHaveLength(1);
});
