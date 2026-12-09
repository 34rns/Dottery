import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCel,
  createIndexedBuffer,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  deserializeProject,
  serializeProject,
} from "@dottery/core";
import { decodePng, encodePng, exportPng } from "@dottery/core/formats";
import { type DaemonHandle, startDaemon } from "@dottery/daemon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import fc from "fast-check";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as api from "./index.js";

let daemon: DaemonHandle;
let client: Client;
let dir: string;
const scope = { project_id: "p", sprite_id: "s" };
const target = { ...scope, layer: "l", frame: 0 };
function first<T>(items: readonly T[]): T {
  const item = items[0];
  if (item === undefined) throw new Error("Expected a fixture item");
  return item;
}
beforeEach(async () => {
  expect(api).toHaveProperty("createMcpServer");
  dir = await mkdtemp(join(tmpdir(), "dottery-mcp-tools-"));
  const configPath = join(dir, "daemon.json");
  daemon = await startDaemon({ port: 0, configPath, allowedOrigins: ["http://127.0.0.1:4173"] });
  const palette = createPalette({
    id: "pal",
    colors: [
      { r: 0, g: 0, b: 0, a: 0 },
      { r: 255, g: 0, b: 0, a: 255 },
      { r: 0, g: 255, b: 0, a: 255 },
    ],
  });
  const rgba = createSprite({ id: "s", width: 6, height: 6, paletteId: "pal" });
  first(rgba.layers).id = "l";
  rgba.cels = [createCel({ layerId: "l", frameIndex: 0, buffer: createRgbaBuffer(6, 6) })];
  const indexed = createSprite({
    id: "i",
    width: 6,
    height: 6,
    paletteId: "pal",
    colorMode: "indexed",
  });
  first(indexed.layers).id = "il";
  indexed.cels = [createCel({ layerId: "il", frameIndex: 0, buffer: createIndexedBuffer(6, 6) })];
  const project = createProject({ id: "p", palettes: [palette], sprites: [rgba, indexed] });
  await fetch(`${daemon.url}/api/projects`, {
    method: "POST",
    headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
    body: JSON.stringify({ snapshot: serializeProject(project) }),
  });
  const server = await api.createMcpServer({
    daemonUrl: daemon.url,
    configPath,
    clientName: "test",
  });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "test-client", version: "1" });
  await client.connect(clientTransport);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await client?.close();
  await daemon?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});
async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name: `dottery_${name}`, arguments: args });
  if (result.isError) throw new Error(JSON.stringify(result.content));
  return result.structuredContent as Record<string, unknown>;
}
async function snapshot() {
  const response = await fetch(`${daemon.url}/api/projects/p`, {
    headers: { authorization: `Bearer ${daemon.token}` },
  });
  const value = (await response.json()) as {
    snapshot: string;
    revision: number;
    history: { undoCount: number };
  };
  return { ...value, project: deserializeProject(value.snapshot) };
}
async function rows() {
  const buffer = first(first((await snapshot()).project.sprites).cels).buffer;
  return Array.from({ length: 6 }, (_, y) =>
    Array.from({ length: 6 }, (_, x) => (buffer.data[(y * 6 + x) * 4 + 3] ? "#" : ".")).join(""),
  );
}

test("canvas feedback stays on Sprite guides and detached proposals require editor approval", async () => {
  const initial = await snapshot();
  const pin = {
    id: "pin",
    label: "fix-shape",
    frame: 0,
    x: 1,
    y: 1,
    width: 2,
    height: 2,
    tag: "Silhouette",
    resolved: false,
  };
  await call("apply_operations", {
    project_id: "p",
    operations: [{ type: "AddCanvasPin", params: { spriteId: "s", guideId: "review-guide", pin } }],
  });
  expect(await call("get_pins", scope)).toMatchObject({ pins: [pin] });
  await call("resolve_pin", { ...scope, pin_id: "pin", note: "Revised silhouette" });
  expect(await call("get_pins", scope)).toMatchObject({ pins: [] });
  expect(await call("get_pins", { ...scope, include_resolved: true })).toMatchObject({
    pins: [{ id: "pin", resolved: true }],
  });
  expect(exportPng((await snapshot()).project, "s")).toEqual(exportPng(initial.project, "s"));
  const revision = (await snapshot()).revision;
  const proposal = await call("propose_change", {
    ...scope,
    label: "Silhouette pixel",
    operations: [
      {
        type: "SetPixels",
        params: {
          target: { spriteId: "s", layerId: "l", frameIndex: 0 },
          pixels: [{ x: 1, y: 0, color: { r: 255, g: 0, b: 0, a: 255 } }],
        },
      },
    ],
  });
  expect(proposal).toMatchObject({ revision, decision: "pending" });
  expect((await snapshot()).revision).toBe(revision);
  const url = `${daemon.url}/api/projects/p/proposals`;
  const body = JSON.stringify({ type: "decide", id: proposal.proposal_id, accept: true });
  const denied = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${daemon.token}` },
    body,
  });
  expect(denied.status).toBe(403);
  const approved = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:4173" },
    body,
  });
  expect(approved.status).toBe(200);
  expect(
    await call("get_proposal_result", { project_id: "p", proposal_id: proposal.proposal_id }),
  ).toMatchObject({ decision: "accepted" });
  expect((await rows())[0]).toBe(".#....");
  await call("undo", { project_id: "p" });
  expect((await rows())[0]).toBe("......");
  await call("clear_pins", scope);
  expect(await call("get_pins", { ...scope, include_resolved: true })).toMatchObject({ pins: [] });
  expect(initial.revision).toBe(0);
});
function captureCommandPosts() {
  const posts: unknown[] = [];
  const request = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((url, options) => {
    if (
      String(url) === `${daemon.url}/api/projects/p/commands` &&
      typeof options?.body === "string"
    )
      posts.push(JSON.parse(options.body));
    return request(url, options);
  });
  return posts;
}
test("discovers strict tools, reports sprite structure and compact AI origin", async () => {
  const { tools } = await client.listTools();
  expect(tools.length).toBe(140);
  expect(tools.every((tool) => tool.inputSchema.additionalProperties === false)).toBe(true);
  const info = await call("get_sprite_info", scope);
  expect(info).toMatchObject({
    origin: "ai:test",
    revision: 0,
    sprite: { width: 6, height: 6, colorMode: "rgba" },
  });
  expect((await call("list_projects")).projects).toMatchObject([{ id: "p", revision: 0 }]);
});

test("advertises watch only for command edits and batch commit", async () => {
  const { tools } = await client.listTools();
  for (const name of [
    "draw_line",
    "flood_fill",
    "set_pixels",
    "add_layer",
    "apply_operations",
    "outline",
    "update_reference",
    "reference_pixelate",
    "slice_reference_sheet",
    "end_batch",
  ]) {
    const input = tools.find((tool) => tool.name === `dottery_${name}`)?.inputSchema;
    expect(input?.properties?.watch, name).toMatchObject({ description: expect.any(String) });
    expect(input?.required, name).not.toContain("watch");
    expect(input?.additionalProperties, name).toBe(false);
  }
  for (const tool of tools.filter(
    (tool) =>
      tool.annotations?.readOnlyHint ||
      [
        "open_project",
        "save_project",
        "undo",
        "redo",
        "add_reference",
        "adopt_inbox_item",
        "begin_batch",
      ].some((name) => tool.name === `dottery_${name}`),
  )) {
    expect(tool.inputSchema.properties?.watch, tool.name).toBeUndefined();
  }
});

test("rejects invalid watch values and watch on reference previews without a target", async () => {
  const before = await snapshot();
  const posts = captureCommandPosts();
  const pixels = [{ x: 0, y: 0, color: "#f00" }];
  for (const watch of ["false", "instant", 1, null]) {
    await expect(call("set_pixels", { ...target, pixels, watch })).rejects.toThrow(/watch/i);
  }
  const reference = { ...scope, reference_id: "ref", watch: true };
  await expect(call("reference_pixelate", { ...reference, width: 1, height: 1 })).rejects.toThrow(
    /watch.*target/i,
  );
  await expect(call("slice_reference_sheet", { ...reference, auto: true })).rejects.toThrow(
    /watch.*target/i,
  );
  expect(posts).toEqual([]);
  expect(await snapshot()).toEqual(before);
});

test("forwards watch false only in the drawing alias envelope and retains one Undo", async () => {
  const before = await snapshot();
  const posts = captureCommandPosts();
  const edited = await call("draw_line", {
    ...target,
    x1: 1,
    y1: 0,
    x2: 3,
    y2: 0,
    color: "#f00",
    watch: false,
  });
  expect(edited).toMatchObject({ revision: 1, history: { undoCount: 1 } });
  expect(posts).toEqual([
    {
      origin: "ai:test",
      expectedAiEpoch: 0,
      label: "Draw line",
      expectedRevision: 0,
      watch: false,
      command: {
        type: "DrawLine",
        params: {
          target: { spriteId: "s", layerId: "l", frameIndex: 0 },
          from: { x: 1, y: 0 },
          to: { x: 3, y: 0 },
          color: { r: 255, g: 0, b: 0, a: 255 },
        },
      },
    },
  ]);
  expect(await rows()).toEqual([".###..", "......", "......", "......", "......", "......"]);
  await call("undo", { project_id: "p" });
  expect((await snapshot()).snapshot).toBe(before.snapshot);
});

test("passes watch through a helper and keeps it out of the next unconfigured edit", async () => {
  const posts = captureCommandPosts();
  await call("dither_region", {
    ...target,
    region: { x: 0, y: 0, width: 2, height: 1 },
    pattern: "checker",
    colors: ["#f00", "#0f0"],
    watch: true,
  });
  await call("set_pixels", { ...target, pixels: [{ x: 5, y: 5, color: "#f00" }] });
  expect(posts).toHaveLength(2);
  expect(posts[0]).toMatchObject({ label: "Dither region", watch: true, expectedRevision: 0 });
  expect(posts[1]).toMatchObject({ label: "Set pixels", expectedRevision: 1 });
  expect(posts[1]).not.toHaveProperty("watch");
});

test("strips watch before the reference transform tool builds command params", async () => {
  const png = encodePng({ width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255]) });
  const added = await call("add_reference", {
    ...scope,
    source: { base64: Buffer.from(png).toString("base64"), mime: "image/png" },
  });
  const posts = captureCommandPosts();
  const updated = await call("update_reference", {
    ...scope,
    reference_id: added.reference_id,
    x: 3,
    watch: "auto",
  });
  expect(updated).toMatchObject({ revision: 2, history: { undoCount: 2 } });
  expect(posts).toHaveLength(1);
  expect(posts[0]).toHaveProperty("watch", "auto");
  expect(posts[0]).not.toHaveProperty("command.params.commands.0.params.watch");
  expect(first(first((await snapshot()).project.sprites).references ?? []).x).toBe(3);
});

test("fuzzed MCP inputs cannot alter pixels, revision or history", async () => {
  const before = await snapshot();
  const validPixel = { x: 0, y: 0, color: "#f00" };
  const malformed = fc.oneof(
    fc
      .integer({ min: -32, max: 32 })
      .map((x) => ({ ...target, pixels: [{ ...validPixel, x: x + 0.5 }] })),
    fc.jsonValue().map((value) => ({ ...target, pixels: [validPixel], unexpected: value })),
    fc
      .constantFrom("not hex", "#00000", -1, 256, null)
      .map((color) => ({ ...target, pixels: [{ ...validPixel, color }] })),
    fc
      .jsonValue()
      .map((value) => ({ ...target, pixels: [validPixel, { ...validPixel, unexpected: value }] })),
  );
  await fc.assert(
    fc.asyncProperty(malformed, async (args) => {
      const result = await client.callTool({ name: "dottery_set_pixels", arguments: args });
      expect(result.isError).toBe(true);
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(4096);
    }),
    { seed: 22026, numRuns: 120 },
  );
  expect(await snapshot()).toEqual(before);
  expect(await call("get_sprite_info", scope)).toMatchObject({ revision: 0 });
});

test.each([
  [
    "set_pixels",
    { pixels: [{ x: 1, y: 1, color: "#ff000080" }] },
    ["......", ".#....", "......", "......", "......", "......"],
  ],
  [
    "draw_line",
    { x1: 0, y1: 0, x2: 5, y2: 5, color: "#f00" },
    ["#.....", ".#....", "..#...", "...#..", "....#.", ".....#"],
  ],
  [
    "draw_rect",
    { x: 1, y: 1, width: 4, height: 3, color: 1 },
    ["......", ".####.", ".#..#.", ".####.", "......", "......"],
  ],
  [
    "draw_ellipse",
    { x: 1, y: 1, width: 3, height: 3, color: "#f00", filled: true },
    ["......", "..#...", ".###..", "..#...", "......", "......"],
  ],
  [
    "flood_fill",
    { x: 0, y: 0, color: 1 },
    ["######", "######", "######", "######", "######", "######"],
  ],
  [
    "draw_polyline",
    {
      points: [
        { x: 0, y: 0 },
        { x: 2, y: 0 },
        { x: 2, y: 2 },
      ],
      color: "#f00",
    },
    ["###...", "..#...", "..#...", "......", "......", "......"],
  ],
] as const)("maps %s to exact core pixels and one history step", async (name, args, want) => {
  expect(await call(name, { ...target, ...args })).toMatchObject({
    revision: 1,
    origin: "ai:test",
    changed: true,
  });
  expect(await rows()).toEqual(want);
  expect((await snapshot()).history.undoCount).toBe(1);
  await call("undo", { project_id: "p" });
  expect(await rows()).toEqual(Array(6).fill("......"));
  await call("redo", { project_id: "p" });
  expect(await rows()).toEqual(want);
});

test("clear region preserves neighbors, exact alpha and indexed hex resolves only existing colors", async () => {
  await call("draw_rect", {
    ...target,
    x: 0,
    y: 0,
    width: 3,
    height: 2,
    color: "#ff000080",
    filled: true,
  });
  await call("clear_region", { ...target, x: 1, y: 0, width: 1, height: 2 });
  expect(await rows()).toEqual(["#.#...", "#.#...", "......", "......", "......", "......"]);
  expect(
    Array.from(first(first((await snapshot()).project.sprites).cels).buffer.data.slice(0, 4)),
  ).toEqual([255, 0, 0, 128]);
  await call("set_pixels", {
    project_id: "p",
    sprite_id: "i",
    layer: "il",
    frame: 0,
    pixels: [{ x: 2, y: 3, color: "#f00" }],
  });
  expect(first(first((await snapshot()).project.sprites.slice(1)).cels).buffer.data[20]).toBe(1);
  await expect(
    call("set_pixels", {
      project_id: "p",
      sprite_id: "i",
      layer: "il",
      frame: 0,
      pixels: [{ x: 0, y: 0, color: "#123456" }],
    }),
  ).rejects.toThrow(/palette/i);
});

test("invalid schemas, missing targets, locked content and atomic operation failures preserve state", async () => {
  const before = await snapshot();
  for (const args of [
    { ...target, pixels: [{ x: 0.5, y: 0, color: 1 }] },
    { ...target, pixels: [{ x: 0, y: 0, color: 256 }] },
    { ...target, pixels: [], extra: true },
    { ...target, layer: "gone", pixels: [{ x: 0, y: 0, color: 1 }] },
  ]) {
    await expect(call("set_pixels", args)).rejects.toThrow();
  }
  await expect(
    call("apply_operations", {
      project_id: "p",
      operations: [
        {
          type: "SetPixels",
          params: {
            target: { spriteId: "s", layerId: "l", frameIndex: 0 },
            pixels: [{ x: 1, y: 1, color: { r: 255, g: 0, b: 0, a: 255 } }],
          },
        },
        { type: "RemoveLayer", params: { spriteId: "s", layerId: "absent" } },
      ],
    }),
  ).rejects.toThrow();
  expect((await snapshot()).snapshot).toBe(before.snapshot);
  expect((await snapshot()).revision).toBe(0);
  await call("set_layer_props", { ...scope, layer: "l", locked: true });
  await expect(
    call("set_pixels", { ...target, pixels: [{ x: 0, y: 0, color: 1 }] }),
  ).rejects.toThrow(/lock/i);
  expect((await snapshot()).revision).toBe(1);
});

test("begin/end batches stage read-your-writes and commit exactly once", async () => {
  await call("begin_batch", { project_id: "p", label: "AI pass" });
  await expect(call("begin_batch", { project_id: "p", label: "nested" })).rejects.toThrow(/batch/i);
  await call("add_layer", { ...scope, layer_id: "new", name: "Ink" });
  await call("draw_line", { ...target, layer: "new", x1: 0, y1: 0, x2: 2, y2: 0, color: 1 });
  expect((await snapshot()).revision).toBe(0);
  expect(await call("get_sprite_info", scope)).toMatchObject({ pending: true, revision: 0 });
  expect(await call("end_batch", { project_id: "p" })).toMatchObject({
    revision: 1,
    changed: true,
  });
  expect((await snapshot()).history.undoCount).toBe(1);
  await call("undo", { project_id: "p" });
  expect(first((await snapshot()).project.sprites).layers).toHaveLength(1);
});

test.each([
  [undefined, undefined, undefined, undefined],
  ["auto", undefined, undefined, "auto"],
  [true, "auto", undefined, true],
  [false, true, undefined, false],
  [true, false, undefined, false],
  [false, "auto", true, true],
  [false, true, "auto", "auto"],
] as const)(
  "commits batch watch %s + %s with override %s as %s",
  async (firstMode, secondMode, override, want) => {
    const before = await snapshot();
    const posts = captureCommandPosts();
    await call("begin_batch", { project_id: "p", label: "Watch pass" });
    await call("add_layer", {
      ...scope,
      layer_id: "ink",
      name: "Ink",
      ...(firstMode === undefined ? {} : { watch: firstMode }),
    });
    await call("apply_operations", {
      project_id: "p",
      operations: [
        {
          type: "SetPixels",
          params: {
            target: { spriteId: "s", layerId: "l", frameIndex: 0 },
            pixels: [{ x: 0, y: 0, color: { r: 255, g: 0, b: 0, a: 255 } }],
          },
        },
      ],
      ...(secondMode === undefined ? {} : { watch: secondMode }),
    });
    expect(posts).toEqual([]);
    const committed = await call("end_batch", {
      project_id: "p",
      ...(override === undefined ? {} : { watch: override }),
    });
    expect(committed).toMatchObject({ revision: 1, history: { undoCount: 1 } });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      label: "Watch pass",
      expectedRevision: 0,
      command: { type: "Batch" },
    });
    if (want === undefined) expect(posts[0]).not.toHaveProperty("watch");
    else expect(posts[0]).toHaveProperty("watch", want);
    expect((await rows())[0]).toBe("#.....");
    await call("undo", { project_id: "p" });
    expect((await snapshot()).snapshot).toBe(before.snapshot);
  },
);

test("counts watch in the staged 1 MiB envelope before changing the pending batch", async () => {
  const posts = captureCommandPosts();
  await call("begin_batch", { project_id: "p", label: "Ink" });
  // This encoded buffer fits in the nested batch with less than one watch field to spare.
  const width = 148;
  const height = 1328;
  const args = {
    project_id: "p",
    operations: [
      {
        type: "SetCel",
        params: {
          target: { spriteId: "s", layerId: "l", frameIndex: 0 },
          buffer: {
            colorMode: "rgba",
            width,
            height,
            encoding: "base64",
            data: Buffer.alloc(width * height * 4).toString("base64"),
          },
        },
      },
    ],
  };
  await expect(call("apply_operations", { ...args, watch: "auto" })).rejects.toThrow(
    /Batch exceeds 1 MiB/,
  );
  expect(await call("apply_operations", args)).toMatchObject({ queued: 1 });
  await call("end_batch", { project_id: "p" });
  expect(posts).toHaveLength(1);
  expect(posts[0]).not.toHaveProperty("watch");
});

test("batch rejects intervening revisions and does not replay uncertain work", async () => {
  await call("begin_batch", { project_id: "p", label: "AI pass" });
  await call("draw_line", { ...target, x1: 0, y1: 0, x2: 1, y2: 0, color: 1 });
  await fetch(`${daemon.url}/api/projects/p/commands`, {
    method: "POST",
    headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
    body: JSON.stringify({
      origin: "user",
      command: { type: "RenameLayer", params: { spriteId: "s", layerId: "l", name: "User ink" } },
    }),
  });
  await expect(call("end_batch", { project_id: "p" })).rejects.toThrow(/changed|revision/i);
  expect(await rows()).toEqual(Array(6).fill("......"));
  await expect(call("end_batch", { project_id: "p" })).rejects.toThrow(/batch/i);
});

test("structure, palette and exports share real daemon history", async () => {
  const created = await call("create_sprite", {
    project_id: "p",
    width: 3,
    height: 2,
    colorMode: "indexed",
    palette_id: "pal",
  });
  expect(created).toMatchObject({ revision: 1 });
  await call("rename_layer", { ...scope, layer: "l", name: "Ink" });
  await call("add_frame", { ...scope, duration_ms: 80 });
  await call("draw_line", { ...target, frame: 1, x1: 0, y1: 0, x2: 1, y2: 1, color: 1 });
  await call("duplicate_frame", { ...scope, frame: 1 });
  await call("set_frame_duration", { ...scope, frame: 2, duration_ms: 200 });
  await call("create_tag", {
    ...scope,
    name: "Walk",
    from: 0,
    to: 2,
    direction: "pingpong",
    repeat: 2,
  });
  await call("add_color", { project_id: "p", palette_id: "pal", color: "#00f" });
  await call("set_palette", {
    project_id: "p",
    palette_id: "pal",
    colors: ["#0000", "#f00", "#0f0", "#00f"],
    name: "Game",
  });
  expect(await call("get_palette", { project_id: "p", palette_id: "pal" })).toMatchObject({
    palette: {
      name: "Game",
      colors: [
        { index: 0, hex: "#00000000" },
        { index: 1, hex: "#ff0000ff" },
        { index: 2, hex: "#00ff00ff" },
        { index: 3, hex: "#0000ffff" },
      ],
    },
  });
  await call("replace_color", { ...target, frame: 1, from: 1, to: 2 });
  const before = await snapshot();
  for (const [name, options] of [
    ["export_png", { frames: [1] }],
    ["export_spritesheet", { layout: "grid", columns: 2 }],
    ["export_gif", { tag: "Walk" }],
  ] as const) {
    expect(await call(name, { ...scope, options })).toMatchObject({
      revision: before.revision,
      changed: false,
    });
  }
  expect((await snapshot()).snapshot).toBe(before.snapshot);
  const nativePath = join(dir, "saved.dottery");
  expect(await call("save_project", { project_id: "p", path: nativePath })).toMatchObject({
    path: nativePath,
    revision: before.revision,
  });
  await expect(call("remove_layer", { ...scope, layer: "l" })).rejects.toThrow(/final layer/i);
  await call("add_layer", { ...scope, layer_id: "temporary", name: "Temporary" });
  await call("remove_layer", { ...scope, layer: "temporary" });
  expect(first((await snapshot()).project.sprites).layers).toHaveLength(1);
});

test("RGBA palette index zero keeps its actual channels rather than indexed transparency", async () => {
  const configPath = join(dir, "daemon.json");
  // A separate RGBA-only project may legitimately have an opaque palette entry zero.
  const palette = createPalette({ id: "opaque-pal", colors: [{ r: 12, g: 34, b: 56, a: 78 }] });
  const sprite = createSprite({ id: "opaque-s", width: 1, height: 1, paletteId: palette.id });
  const layer = first(sprite.layers);
  sprite.cels = [createCel({ layerId: layer.id, frameIndex: 0, buffer: createRgbaBuffer(1, 1) })];
  const project = createProject({ id: "opaque-p", palettes: [palette], sprites: [sprite] });
  await fetch(`${daemon.url}/api/projects`, {
    method: "POST",
    headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
    body: JSON.stringify({ snapshot: serializeProject(project) }),
  });
  await call("set_pixels", {
    project_id: project.id,
    sprite_id: sprite.id,
    layer: layer.id,
    frame: 0,
    pixels: [{ x: 0, y: 0, color: 0 }],
  });
  const connection = await api.DaemonClient.connect({ daemonUrl: daemon.url, configPath });
  const state = (await connection.json(`/api/projects/${project.id}`)) as { snapshot: string };
  expect(
    Array.from(first(first(deserializeProject(state.snapshot).sprites).cels).buffer.data),
  ).toEqual([12, 34, 56, 78]);
});

test("empty, nested-descriptor and cross-project batches reject without commits", async () => {
  await call("begin_batch", { project_id: "p", label: "empty" });
  await expect(call("end_batch", { project_id: "p" })).rejects.toThrow(/empty/i);
  await expect(
    call("apply_operations", {
      project_id: "p",
      operations: [{ type: "Batch", params: { commands: [] } }],
    }),
  ).rejects.toThrow();
  await call("begin_batch", { project_id: "p", label: "scope" });
  await expect(call("undo", { project_id: "p" })).rejects.toThrow(/batch/i);
  await expect(
    call("rename_layer", { ...scope, project_id: "other", layer: "l", name: "wrong" }),
  ).rejects.toThrow(/another project/i);
  await expect(call("end_batch", { project_id: "other" })).rejects.toThrow(/batch/i);
  await expect(call("end_batch", { project_id: "p" })).rejects.toThrow(/empty/i);
  expect((await snapshot()).revision).toBe(0);
});

function userEditBeforeNextAiPost(command: unknown): void {
  const original = globalThis.fetch;
  let waiting = true;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const body =
      typeof init?.body === "string" ? (JSON.parse(init.body) as { origin?: string }) : undefined;
    if (waiting && String(input).endsWith("/commands") && body?.origin === "ai:test") {
      waiting = false;
      const response = await original(`${daemon.url}/api/projects/p/commands`, {
        method: "POST",
        headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
        body: JSON.stringify({ origin: "user", command }),
      });
      expect(response.status).toBe(200);
    }
    return original(input, init);
  });
}

test("rejects stale missing-cel drawing without clearing a concurrent user's pixels", async () => {
  await call("add_layer", { ...scope, layer_id: "new-ink", name: "New ink" });
  const blue = Array.from({ length: 36 }, () => [0, 0, 255, 255]).flat();
  userEditBeforeNextAiPost({
    type: "SetCel",
    params: {
      target: { spriteId: "s", layerId: "new-ink", frameIndex: 0 },
      buffer: {
        colorMode: "rgba",
        width: 6,
        height: 6,
        encoding: "base64",
        data: Buffer.from(blue).toString("base64"),
      },
    },
  });
  await expect(
    call("set_pixels", { ...target, layer: "new-ink", pixels: [{ x: 0, y: 0, color: "#f00" }] }),
  ).rejects.toThrow(/revision/i);
  const state = await snapshot();
  const cel = first(state.project.sprites).cels.find((cel) => cel.layerId === "new-ink");
  expect(Array.from(cel?.buffer.data ?? [])).toEqual(blue);
  expect(state.revision).toBe(2);
  expect(state.history.undoCount).toBe(2);
});

test("end_batch rejects an edit arriving after its final snapshot check", async () => {
  await call("begin_batch", { project_id: "p", label: "Atomic revision guard" });
  await call("set_pixels", { ...target, pixels: [{ x: 0, y: 0, color: "#f00" }] });
  userEditBeforeNextAiPost({
    type: "RenameLayer",
    params: { spriteId: "s", layerId: "l", name: "User ink" },
  });
  await expect(call("end_batch", { project_id: "p" })).rejects.toThrow(/revision/i);
  expect((await snapshot()).revision).toBe(1);
  expect(await rows()).toEqual(Array(6).fill("......"));
  await expect(call("end_batch", { project_id: "p" })).rejects.toThrow(/batch/i);
});

test("vision text writes preserve exact alpha, transparent clearing, staged reads and one Undo", async () => {
  await call("begin_batch", { project_id: "p", label: "Text pass" });
  await call("draw_from_text", {
    ...target,
    x: 1,
    y: 2,
    rows: ["RR.", ".G."],
    legend: { R: "#ff000080", G: "#00ff00ff", ".": "#00000000" },
  });
  const read = await call("get_region_text", { ...target, x: 1, y: 2, width: 3, height: 2 });
  expect(read).toMatchObject({ pending: true, revision: 0, changed: false });
  const legend = read.legend as Record<string, string>;
  expect((read.rows as string[]).map((row) => Array.from(row, (symbol) => legend[symbol]))).toEqual(
    [
      ["#ff000080", "#ff000080", "#00000000"],
      ["#00000000", "#00ff00ff", "#00000000"],
    ],
  );
  expect((await snapshot()).revision).toBe(0);
  await call("end_batch", { project_id: "p" });
  expect(await rows()).toEqual(["......", "......", ".##...", "..#...", "......", "......"]);
  expect((await snapshot()).history.undoCount).toBe(1);
  await call("undo", { project_id: "p" });
  expect(await rows()).toEqual(Array(6).fill("......"));
});

test("indexed text preserves duplicate palette indices and rejects invalid text without edits", async () => {
  await call("add_color", { project_id: "p", palette_id: "pal", color: "#f00" });
  const indexed = { ...scope, sprite_id: "i", layer: "il", frame: 0 };
  await call("draw_from_text", {
    ...indexed,
    x: 0,
    y: 0,
    rows: ["AB."],
    legend: { A: 1, B: 3, ".": 0 },
  });
  const read = await call("get_region_text", { ...indexed, x: 0, y: 0, width: 3, height: 1 });
  const legend = read.legend as Record<string, number>;
  expect(Array.from((read.rows as string[])[0] ?? "", (symbol) => legend[symbol])).toEqual([
    1, 3, 0,
  ]);
  const before = await snapshot();
  for (const args of [
    { rows: ["AB", "A"], legend: { A: 1, B: 3 } },
    { rows: ["?"], legend: { A: 1 } },
    { rows: ["A"], legend: { A: 99 } },
    { rows: ["A"], legend: { AA: 1, A: 1 } },
  ])
    await expect(call("draw_from_text", { ...indexed, x: 0, y: 0, ...args })).rejects.toThrow();
  expect((await snapshot()).snapshot).toBe(before.snapshot);
  expect((await snapshot()).revision).toBe(before.revision);
});

test("vision measurements, exact frame diffs and revision journal include shared undo", async () => {
  await call("draw_from_text", {
    ...target,
    x: 1,
    y: 2,
    rows: ["XX", "X."],
    legend: { X: "#f00", ".": "#0000" },
  });
  expect(await call("get_bounding_box", target)).toMatchObject({
    bounds: { x: 1, y: 2, width: 2, height: 2 },
  });
  expect(await call("find_color", { ...target, color: "#f00", limit: 2 })).toMatchObject({
    count: 3,
    points: [
      { x: 1, y: 2 },
      { x: 2, y: 2 },
    ],
    truncated: true,
  });
  expect(await call("count_colors", target)).toMatchObject({
    colors: [
      { color: "#00000000", count: 33 },
      { color: "#ff0000ff", count: 3 },
    ],
  });
  expect(await call("check_symmetry", { ...target, axis: "x" })).toMatchObject({
    count: 6,
    truncated: false,
  });
  await call("add_frame", scope);
  expect(
    await call("diff_regions", {
      ...scope,
      before: { layer: "l", frame: 0 },
      after: { layer: "l", frame: 1 },
    }),
  ).toMatchObject({ count: 3 });
  const changes = await call("get_changes_since", { project_id: "p", revision: 0 });
  expect(changes).toMatchObject({
    revision: 2,
    changes: [
      { revision: 1, origin: "ai:test" },
      { revision: 2, structural: true },
    ],
  });
  await call("undo", { project_id: "p" });
  expect(await call("get_changes_since", { project_id: "p", revision: 2 })).toMatchObject({
    revision: 3,
    changes: [{ revision: 3, origin: "ai:test" }],
  });
});

test("vision previews return exact capped PNG pixels and labeled filmstrip placement", async () => {
  await call("draw_from_text", {
    ...target,
    x: 0,
    y: 0,
    rows: ["R.", ".G"],
    legend: { R: "#f00", G: "#0f0", ".": "#0000" },
  });
  const preview = await client.callTool({
    name: "dottery_render_preview",
    arguments: {
      ...target,
      region: { x: 0, y: 0, width: 2, height: 2 },
      scale: 2,
      grid: false,
      labels: false,
    },
  });
  expect(preview.isError).not.toBe(true);
  const image = (preview.content as { type: string; data?: string }[]).find(
    (item) => item.type === "image",
  );
  expect(image?.data).toBeDefined();
  const png = decodePng(Buffer.from(image?.data ?? "", "base64"));
  expect([png.width, png.height]).toEqual([4, 4]);
  expect(Array.from(png.data.slice(0, 8))).toEqual([255, 0, 0, 255, 255, 0, 0, 255]);
  expect(Array.from(png.data.slice(-8))).toEqual([0, 255, 0, 255, 0, 255, 0, 255]);
  const strip = await call("render_filmstrip", { ...scope, frames: [0], scale: 2 });
  expect(strip).toMatchObject({ scale: 2, frames: [{ frame: 0, y: 12, width: 12, height: 12 }] });
  const before = await snapshot();
  await expect(
    call("get_region_text", { ...target, x: 0, y: 0, width: 128, height: 128 }),
  ).rejects.toThrow();
  await expect(call("render_preview", { ...target, scale: 1.5 })).rejects.toThrow();
  expect((await snapshot()).snapshot).toBe(before.snapshot);
  expect((await snapshot()).revision).toBe(before.revision);
});

test("vision reads distinguish raw cel-local hidden bytes from sprite-space composites", async () => {
  await call("apply_operations", {
    project_id: "p",
    operations: [
      {
        type: "SetCel",
        params: {
          target: { spriteId: "s", layerId: "l", frameIndex: 0 },
          x: 2,
          y: 3,
          buffer: {
            colorMode: "rgba",
            width: 2,
            height: 1,
            encoding: "base64",
            data: Buffer.from([1, 2, 3, 0, 0, 255, 0, 255]).toString("base64"),
          },
        },
      },
    ],
  });
  const raw = await call("get_region_text", { ...target, x: 0, y: 0, width: 2, height: 1 });
  const decode = (read: Record<string, unknown>) =>
    (read.rows as string[]).map((row) =>
      Array.from(row, (symbol) => (read.legend as Record<string, string>)[symbol]),
    );
  expect(decode(raw)).toEqual([["#01020300", "#00ff00ff"]]);
  const visible = await call("get_region_text", {
    ...scope,
    frame: 0,
    x: 2,
    y: 3,
    width: 2,
    height: 1,
  });
  expect(decode(visible)).toEqual([["#00000000", "#00ff00ff"]]);
  await call("draw_from_text", { ...target, x: 0, y: 0, rows: [".."], legend: { ".": "#0000" } });
  await call("draw_from_text", { ...target, x: 0, y: 0, rows: raw.rows, legend: raw.legend });
  expect(
    decode(await call("get_region_text", { ...target, x: 0, y: 0, width: 2, height: 1 })),
  ).toEqual([["#01020300", "#00ff00ff"]]);
  const before = await snapshot();
  await expect(
    call("get_region_text", { ...target, layer: "gone", x: 0, y: 0, width: 1, height: 1 }),
  ).rejects.toThrow(/layer/i);
  await expect(call("get_bounding_box", { ...target, frame: 99 })).rejects.toThrow(/frame/i);
  await expect(
    call("diff_regions", {
      ...scope,
      before: { layer: "l", region: { x: 0, y: 0, width: 1, height: 1 } },
      after: { layer: "l" },
    }),
  ).rejects.toThrow();
  expect((await snapshot()).snapshot).toBe(before.snapshot);
});

test("small isolated group regions do not require rendering a maximum-size canvas", async () => {
  const project = createProject({
    id: "large",
    palettes: [createPalette({ id: "large-pal" })],
    sprites: [
      createSprite({
        id: "large-sprite",
        width: 2048,
        height: 2048,
        paletteId: "large-pal",
        layers: [
          createLayer({ id: "group", type: "group" }),
          createLayer({ id: "a", parentId: "group" }),
          createLayer({ id: "b", parentId: "group" }),
        ],
        cels: ["a", "b"].map((layerId) =>
          createCel({
            layerId,
            frameIndex: 0,
            buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([255, 0, 0, 255])),
          }),
        ),
      }),
    ],
  });
  const response = await fetch(`${daemon.url}/api/projects`, {
    method: "POST",
    headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
    body: JSON.stringify({ snapshot: serializeProject(project) }),
  });
  expect(response.status).toBe(200);
  expect(
    await call("get_region_text", {
      project_id: "large",
      sprite_id: "large-sprite",
      layer: "group",
      frame: 0,
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    }),
  ).toMatchObject({ revision: 0, rows: ["A"], legend: { A: "#ff0000ff" } });
});
