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
import { serializeBuffer } from "@dottery/core/commands";
import { type DaemonHandle, startDaemon } from "@dottery/daemon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createMcpServer } from "./server.js";

const project_id = "p";
const sprite_id = "s";
const target = { project_id, sprite_id, layer: "ink", frame: 0 };
const tiles = { project_id, sprite_id, layer: "tiles" };
const red = [255, 0, 0, 255];
const green = [0, 255, 0, 128];
const hidden = [9, 8, 7, 0];
const zero = [0, 0, 0, 0];
const initial = [red, red, green, hidden, zero, green, zero, zero, red, zero, green, red];
let daemon: DaemonHandle;
let client: Client;
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dottery-mcp-editor-edits-"));
  const configPath = join(dir, "daemon.json");
  daemon = await startDaemon({ port: 0, configPath });
  const palette = createPalette({
    id: "palette",
    colors: [
      { r: 0, g: 0, b: 0, a: 0 },
      { r: 255, g: 0, b: 0, a: 255 },
      { r: 255, g: 0, b: 0, a: 255 },
    ],
  });
  const sprite = createSprite({
    id: sprite_id,
    paletteId: palette.id,
    width: 5,
    height: 4,
    layers: [
      createLayer({ id: "ink" }),
      createLayer({ id: "other" }),
      createLayer({ id: "empty" }),
      createLayer({ id: "locked", locked: true }),
      createLayer({ id: "tiles", type: "tilemap" }),
    ],
    cels: [
      createCel({
        layerId: "ink",
        frameIndex: 0,
        x: 2,
        y: 1,
        buffer: createRgbaBuffer(4, 3, new Uint8ClampedArray(initial.flat())),
      }),
      createCel({ layerId: "other", frameIndex: 0, buffer: createRgbaBuffer(5, 4) }),
      createCel({ layerId: "locked", frameIndex: 0, buffer: createRgbaBuffer(5, 4) }),
    ],
    tilemaps: [
      {
        layerId: "tiles",
        tileWidth: 1,
        tileHeight: 1,
        columns: 3,
        rows: 2,
        tiles: [createRgbaBuffer(1, 1, new Uint8ClampedArray(red))],
        cells: [null, null, null, null, null, null],
      },
    ],
  });
  const indexed = createSprite({
    id: "indexed",
    paletteId: palette.id,
    colorMode: "indexed",
    width: 4,
    height: 2,
    layers: [createLayer({ id: "indices" })],
    cels: [
      createCel({
        layerId: "indices",
        frameIndex: 0,
        buffer: createIndexedBuffer(4, 2, new Uint8Array([0, 1, 2, 0, 0, 0, 0, 0])),
      }),
    ],
  });
  const project = createProject({
    id: project_id,
    palettes: [palette],
    sprites: [sprite, indexed],
  });
  const response = await fetch(`${daemon.url}/api/projects`, {
    method: "POST",
    headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
    body: JSON.stringify({ snapshot: serializeProject(project) }),
  });
  expect(response.ok).toBe(true);
  const server = await createMcpServer({ daemonUrl: daemon.url, configPath, clientName: "editor" });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "editor-edits-test", version: "1" });
  await client.connect(clientTransport);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await client?.close();
  await daemon?.close();
  if (dir) await rm(dir, { force: true, recursive: true });
});

async function call(name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name: `dottery_${name}`, arguments: args });
  if (result.isError) throw new Error(JSON.stringify(result.content));
  return result.structuredContent as Record<string, unknown> | undefined;
}

async function snapshot() {
  const response = await fetch(`${daemon.url}/api/projects/${project_id}`, {
    headers: { authorization: `Bearer ${daemon.token}` },
  });
  const state = (await response.json()) as { snapshot: string; revision: number };
  return { ...state, project: deserializeProject(state.snapshot) };
}

async function pixels(layer = "ink", sprite = sprite_id) {
  const state = await snapshot();
  const buffer = state.project.sprites
    .find(({ id }) => id === sprite)
    ?.cels.find(({ layerId }) => layerId === layer)?.buffer;
  if (!buffer) throw new Error("Missing fixture cel");
  return Array.from(buffer.data);
}

test("selection geometry uses cel-local coordinates and broadcasts the clipped sprite mask", async () => {
  const posts: unknown[] = [];
  const request = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((url, options) => {
    if (String(url).endsWith("/editor") && typeof options?.body === "string")
      posts.push(JSON.parse(options.body));
    return request(url, options);
  });
  await expect(
    call("select", {
      ...target,
      operation: { type: "rectangle", region: { x: 2, y: 0, width: 2, height: 1 } },
    }),
  ).resolves.toMatchObject({
    revision: 0,
    changed: false,
    selection: { width: 4, height: 3, bounds: { x: 2, y: 0, width: 2, height: 1 } },
  });
  expect(posts).toMatchObject([
    {
      action: {
        type: "selection",
        target: { spriteId: "s", layerId: "ink", frameIndex: 0 },
        mask: { width: 5, height: 4, encoding: "base64", data: "AAIA" },
      },
    },
  ]);
  await expect(call("select", { ...target, operation: { type: "clear" } })).resolves.toMatchObject({
    selection: null,
  });
  expect(posts.at(-1)).toMatchObject({ action: { mask: null } });
  expect((await snapshot()).revision).toBe(0);
});

test("selection supports sampled colors, Boolean masks, geometry tools and wrapping without crossing targets", async () => {
  const select = (operation: Record<string, unknown>) => call("select", { ...target, operation });
  await expect(select({ type: "wand", seed: { x: 0, y: 0 } })).resolves.toMatchObject({
    selection: { bounds: { x: 0, y: 0, width: 2, height: 1 } },
  });
  await expect(
    select({ type: "color_range", color: "#09080700", combine: "add" }),
  ).resolves.toMatchObject({
    selection: { bounds: { x: 0, y: 0, width: 4, height: 1 } },
  });
  await expect(
    select({ type: "ellipse", region: { x: 0, y: 0, width: 2, height: 1 }, combine: "subtract" }),
  ).resolves.toMatchObject({ selection: { bounds: { x: 3, y: 0, width: 1, height: 1 } } });
  await expect(select({ type: "translate", dx: 1, dy: 1, wrapX: true })).resolves.toMatchObject({
    selection: { bounds: { x: 0, y: 1, width: 1, height: 1 } },
  });
  await expect(
    select({
      type: "polygon",
      points: [
        { x: 1, y: 0 },
        { x: 4, y: 0 },
        { x: 4, y: 3 },
        { x: 1, y: 3 },
      ],
      combine: "intersect",
    }),
  ).resolves.toMatchObject({ selection: { bounds: null } });
  await expect(select({ type: "invert" })).resolves.toMatchObject({
    selection: { bounds: { x: 0, y: 0, width: 4, height: 3 } },
  });
  await expect(
    call("select", { ...target, layer: "other", operation: { type: "translate", dx: 1, dy: 0 } }),
  ).rejects.toThrow(/select/i);
  await expect(
    call("select", { ...target, layer: "missing", operation: { type: "all" } }),
  ).rejects.toThrow(/image layer/i);
});

test("stages selection without an editor POST and discards the detached mask at batch end", async () => {
  const request = globalThis.fetch;
  let posts = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation((url, options) => {
    if (String(url).endsWith("/editor") && options?.method === "POST") posts++;
    return request(url, options);
  });
  await call("begin_batch", { project_id, label: "Staged selection" });
  await expect(
    call("select", {
      ...target,
      operation: { type: "rectangle", region: { x: 3, y: 0, width: 1, height: 1 } },
    }),
  ).resolves.toMatchObject({ pending: true });
  await expect(
    call("transform", { ...target, operation: { type: "shift", dx: 0, dy: 1 } }),
  ).resolves.toMatchObject({ pending: true, queued: 1 });
  await expect(call("clipboard_copy", { ...target, scope: "selection" })).resolves.toMatchObject({
    pending: true,
    clipboard: { bounds: { x: 3, y: 1, width: 1, height: 1 } },
  });
  expect((await snapshot()).revision).toBe(0);
  expect(posts).toBe(0);
  await call("end_batch", { project_id });
  expect((await snapshot()).revision).toBe(1);
  expect((await pixels()).slice(28, 32)).toEqual(hidden);
  expect(posts).toBe(0);
  await expect(
    call("select", { ...target, operation: { type: "translate", dx: 1, dy: 0 } }),
  ).rejects.toThrow(/select/i);
});

test("transforms raw off-sprite pixels, rejects extra operation parameters and shares Undo", async () => {
  const before = await snapshot();
  await expect(
    call("transform", { ...target, operation: { type: "flip", axis: "horizontal", factor: 2 } }),
  ).rejects.toThrow(/factor|operation/i);
  await expect(
    call("transform", {
      ...target,
      operation: { type: "flip", axis: "horizontal" },
      region: { x: 2, y: 0, width: 2, height: 1 },
      watch: false,
    }),
  ).resolves.toMatchObject({ revision: 1, changed: true, history: { undoCount: 1 } });
  expect((await pixels()).slice(0, 16)).toEqual([red, red, hidden, green].flat());
  await call("undo", { project_id });
  expect((await snapshot()).snapshot).toBe(before.snapshot);
});

test("rejects a retained selection after the addressed cel geometry changes", async () => {
  await call("select", {
    ...target,
    operation: { type: "rectangle", region: { x: 1, y: 1, width: 1, height: 1 } },
  });
  await call("apply_operations", {
    project_id,
    operations: [
      {
        type: "MoveCel",
        params: { target: { spriteId: "s", layerId: "ink", frameIndex: 0 }, x: 1, y: 1 },
      },
    ],
  });
  const operation = { type: "flip", axis: "vertical" };
  await expect(call("transform", { ...target, operation })).rejects.toThrow(/selection.*stale/i);
  expect(await pixels()).toEqual(initial.flat());
  await expect(call("transform", { ...target, operation, scope: "layer" })).resolves.toMatchObject({
    revision: 2,
    changed: true,
  });
  expect((await pixels()).slice(0, 16)).toEqual([red, zero, green, red].flat());
});

test.each(["committed", "staged", "before staging"])(
  "rejects a %s mask after deleting its frame and remapping an equal-sized cel",
  async (selectionTime) => {
    const survivor = [green, ...Array(11).fill(zero)].flat();
    const survivingBuffer = serializeBuffer(
      createRgbaBuffer(4, 3, new Uint8ClampedArray(survivor)),
    );
    await call("apply_operations", {
      project_id,
      operations: [
        {
          type: "SetLayerProperties",
          params: { spriteId: sprite_id, layerId: "locked", locked: false },
        },
        { type: "AddFrame", params: { spriteId: sprite_id } },
        {
          type: "SetCel",
          params: {
            target: { spriteId: sprite_id, layerId: target.layer, frameIndex: 1 },
            buffer: survivingBuffer,
            x: 2,
            y: 1,
          },
        },
      ],
    });
    if (selectionTime === "staged")
      await call("begin_batch", { project_id, label: "Remove frame" });
    await call("select", {
      ...target,
      operation: { type: "rectangle", region: { x: 0, y: 0, width: 1, height: 1 } },
    });
    if (selectionTime === "before staging")
      await call("begin_batch", { project_id, label: "Remove frame" });
    await call("apply_operations", {
      project_id,
      operations: [{ type: "RemoveFrame", params: { spriteId: sprite_id, frameIndex: 0 } }],
    });
    await expect(
      call("transform", { ...target, operation: { type: "shift", dx: 1, dy: 0 } }),
    ).rejects.toThrow(/selection.*stale.*select pixels again/i);
    if (selectionTime !== "committed") await call("end_batch", { project_id });
    expect((await snapshot()).revision).toBe(2);
    expect(await pixels()).toEqual(survivor);
  },
);

test("a retained mask cannot cut a same-size cel replacement at the same index and offset", async () => {
  await call("select", {
    ...target,
    operation: { type: "rectangle", region: { x: 0, y: 0, width: 1, height: 1 } },
  });
  const replacement = serializeBuffer(
    createRgbaBuffer(4, 3, new Uint8ClampedArray([green, ...Array(11).fill(zero)].flat())),
  );
  await call("apply_operations", {
    project_id,
    operations: [
      {
        type: "SetCel",
        params: {
          target: { spriteId: sprite_id, layerId: target.layer, frameIndex: 0 },
          buffer: replacement,
        },
      },
    ],
  });
  const before = await snapshot();
  await expect(call("clipboard_cut", target)).rejects.toThrow(
    /selection.*stale.*select pixels again/i,
  );
  const after = await snapshot();
  expect(after.snapshot).toBe(before.snapshot);
  expect(after.revision).toBe(before.revision);
});

test.each([
  { operation: { type: "rotate", degrees: 90 }, expected: [red, zero, red, zero] },
  { operation: { type: "rotate", degrees: 180 }, expected: [red, green, zero, red] },
  { operation: { type: "rotate", degrees: 270 }, expected: [hidden, zero, red, zero] },
  { operation: { type: "rotsprite", degrees: 90 }, expected: [red, zero, red, zero] },
  { operation: { type: "scale", factor: 2 }, expected: [red, red, red, red] },
  { operation: { type: "shift", dx: 1, dy: 0, wrapX: true }, expected: [hidden, red, red, green] },
])("applies exact raw-cel $operation", async ({ operation, expected }) => {
  await call("transform", { ...target, operation, scope: "layer" });
  expect((await pixels()).slice(0, 16)).toEqual(expected.flat());
});

test("clipboard captures owned raw pixels and replaces selected transparent pixels on paste", async () => {
  await call("clipboard_copy", {
    ...target,
    region: { x: 2, y: 0, width: 2, height: 1 },
  });
  await expect(
    call("clipboard_cut", {
      ...target,
      region: { x: 3, y: 0, width: 1, height: 1 },
      watch: false,
    }),
  ).resolves.toMatchObject({ revision: 1, history: { undoCount: 1 } });
  expect((await pixels()).slice(12, 16)).toEqual(zero);
  await call("clipboard_paste", { ...target, x: 1, y: 0, watch: false });
  expect((await pixels()).slice(0, 16)).toEqual([red, hidden, green, zero].flat());
  await call("undo", { project_id });
  expect((await pixels()).slice(0, 16)).toEqual([red, red, green, zero].flat());
});

test("paste replaces selected zero pixels but keeps holes in a packed clipboard mask", async () => {
  await call("clipboard_copy", {
    ...target,
    // Raw row 1, columns 0 and 2; column 1 is an unselected hole.
    selection: { width: 4, height: 3, encoding: "base64", data: "UAA=" },
  });
  await call("clipboard_paste", { ...target, x: 0, y: 0 });
  expect((await pixels()).slice(0, 16)).toEqual([zero, red, zero, hidden].flat());
});

test("pastes a retained RGBA mask as a named layer with one Undo", async () => {
  await call("clipboard_copy", {
    ...target,
    selection: { width: 4, height: 3, encoding: "base64", data: "DQA=" },
  });
  const before = await snapshot();
  const posts: unknown[] = [];
  const request = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((url, options) => {
    if (String(url).endsWith("/editor") && typeof options?.body === "string")
      posts.push(JSON.parse(options.body));
    return request(url, options);
  });
  const pasted = await call("clipboard_paste", {
    ...target,
    layer: "empty",
    destination: "layer",
    name: "Foreground copy",
    x: 1,
    y: 2,
    watch: false,
  });
  expect(pasted).toMatchObject({
    sprite_id,
    layer: expect.any(String),
    frame: 0,
    revision: 1,
    history: { undoCount: 1 },
    editor_sequence: 1,
  });
  const sprite = (await snapshot()).project.sprites.find(({ id }) => id === sprite_id);
  expect(sprite?.layers.at(-1)).toMatchObject({ id: pasted?.layer, name: "Foreground copy" });
  const cel = sprite?.cels.find(({ layerId }) => layerId === pasted?.layer);
  expect(cel).toMatchObject({ x: 0, y: 0, buffer: { width: 5, height: 4 } });
  expect(Array.from(cel?.buffer.data ?? [])).toEqual(
    [...Array(11).fill(zero), red, zero, green, hidden, ...Array(5).fill(zero)].flat(),
  );
  expect(posts).toMatchObject([
    {
      expectedRevision: 1,
      action: {
        type: "selection",
        target: { spriteId: sprite_id, layerId: pasted?.layer, frameIndex: 0 },
        mask: { width: 5, height: 4, encoding: "base64", data: "AGgA" },
      },
    },
  ]);
  await expect(
    call("clipboard_copy", { ...target, layer: pasted?.layer, scope: "selection" }),
  ).resolves.toMatchObject({
    revision: 1,
    clipboard: { bounds: { x: 1, y: 2, width: 4, height: 1 } },
  });
  await call("undo", { project_id });
  expect((await snapshot()).snapshot).toBe(before.snapshot);
});

test("pastes as a new sprite using the explicit destination palette and preserves indexed bytes", async () => {
  const indexed = { ...target, sprite_id: "indexed", layer: "indices" };
  await call("clipboard_copy", { ...indexed, region: { x: 1, y: 0, width: 3, height: 1 } });
  const before = await snapshot();
  const pasted = await call("clipboard_paste", {
    ...indexed,
    destination: "sprite",
    name: "Indexed copy",
  });
  expect(pasted).toMatchObject({
    sprite_id: expect.any(String),
    layer: expect.any(String),
    frame: 0,
    revision: 1,
    history: { undoCount: 1 },
  });
  const sprite = (await snapshot()).project.sprites.find(({ id }) => id === pasted?.sprite_id);
  expect(sprite?.id).not.toBe(indexed.sprite_id);
  expect(sprite).toMatchObject({
    name: "Indexed copy",
    paletteId: "palette",
    colorMode: "indexed",
    width: 3,
    height: 1,
    layers: [{ id: pasted?.layer }],
    cels: [{ layerId: pasted?.layer, frameIndex: 0, x: 0, y: 0 }],
  });
  expect(Array.from(sprite?.cels[0]?.buffer.data ?? [])).toEqual([1, 2, 0]);
  await call("undo", { project_id });
  expect((await snapshot()).snapshot).toBe(before.snapshot);
});

test.each(["layer", "sprite"])(
  "rejects paste as new %s through a locked target",
  async (destination) => {
    await call("clipboard_copy", { ...target, region: { x: 0, y: 0, width: 1, height: 1 } });
    const before = await snapshot();
    await expect(
      call("clipboard_paste", { ...target, layer: "locked", destination }),
    ).rejects.toThrow(/locked/i);
    expect((await snapshot()).snapshot).toBe(before.snapshot);
  },
);

test("preserves duplicate indexed entries and leaves the clipboard intact on a rejected cut", async () => {
  const indexed = { ...target, sprite_id: "indexed", layer: "indices" };
  await call("clipboard_copy", { ...indexed, region: { x: 1, y: 0, width: 2, height: 1 } });
  await expect(call("clipboard_cut", { ...target, layer: "locked" })).rejects.toThrow(/locked/i);
  await call("clipboard_paste", { ...indexed, x: 0, y: 1 });
  expect(await pixels("indices", "indexed")).toEqual([0, 1, 2, 0, 1, 2, 0, 0]);
});

test("reads tile cells and exact bitmap bytes, edits via tile commands, and undoes a stamp atomically", async () => {
  const ref = { tileIndex: 0, flipX: true, flipY: false, rotate90: false };
  const region = { x: 1, y: 0, width: 2, height: 2 };
  const buffer = { colorMode: "rgba", width: 1, height: 1, encoding: "base64", data: "AAEA/w==" };
  await expect(
    call("set_tile", { ...tiles, tile_index: 0, buffer, watch: false }),
  ).resolves.toMatchObject({
    revision: 1,
    history: { undoCount: 1 },
  });
  await expect(
    call("stamp_tiles", {
      ...tiles,
      cells: [
        { x: 2, y: 0, ref },
        { x: 1, y: 1, ref },
      ],
      watch: false,
    }),
  ).resolves.toMatchObject({ revision: 2, history: { undoCount: 2 } });
  await expect(call("get_tilemaps", { ...tiles, region, tile_index: 0 })).resolves.toMatchObject({
    tilemaps: [{ layer: "tiles", cells: [null, ref, ref, null], tile: { index: 0, buffer } }],
  });
  await expect(call("export_tilemap", { ...tiles, format: "tiled" })).resolves.toMatchObject({
    changed: false,
    revision: 2,
    files: [
      expect.objectContaining({ filename: "tilemap.json", mime: "application/json" }),
      expect.objectContaining({ filename: "tileset.png", mime: "image/png" }),
    ],
  });
  await expect(call("stamp_tiles", { ...tiles, cells: [{ x: 3, y: 0, ref }] })).rejects.toThrow(
    /outside/i,
  );
  await call("undo", { project_id });
  await expect(call("get_tilemaps", { ...tiles, region })).resolves.toMatchObject({
    tilemaps: [{ layer: "tiles", cells: [null, null, null, null] }],
  });
});
