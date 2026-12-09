import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCel,
  createFrame,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  serializeProject,
} from "@dottery/core";
import { decodePng, encodePng, type RasterImage } from "@dottery/core/formats";
import { startDaemon } from "@dottery/daemon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createMcpServer } from "./server.js";

const project_id = "perception-project";
const target = { sprite_id: "courier" };
const red = [255, 0, 0, 255] as const;
const green = [0, 255, 0, 255] as const;
const blue = [0, 0, 255, 255] as const;
const clear = [0, 0, 0, 0] as const;
let directory: string;
let client: Client;
let daemon: Awaited<ReturnType<typeof startDaemon>>;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "dottery-perception-"));
  const configPath = join(directory, "daemon.json");
  daemon = await startDaemon({ configPath, port: 0 });
  const palette = createPalette({
    id: "colors",
    colors: [
      { r: 0, g: 0, b: 0, a: 0 },
      { r: 255, g: 0, b: 0, a: 255 },
      { r: 0, g: 255, b: 0, a: 255 },
    ],
  });
  const ink = createLayer({ id: "ink", name: "Ink" });
  const hidden = createLayer({
    id: "hidden",
    name: "Hidden accent",
    visible: false,
    blendMode: "erase",
  });
  const guide = createLayer({ id: "guide", name: "Guide", isGuide: true });
  const dot = (bytes: readonly number[]) => createRgbaBuffer(1, 1, new Uint8ClampedArray(bytes));
  const project = createProject({
    id: project_id,
    palettes: [palette],
    sprites: [
      createSprite({
        id: target.sprite_id,
        width: 3,
        height: 2,
        paletteId: palette.id,
        layers: [ink, hidden, guide],
        frames: [createFrame(), createFrame({ index: 1 })],
        cels: [
          createCel({ layerId: ink.id, frameIndex: 0, buffer: dot(red) }),
          createCel({ layerId: ink.id, frameIndex: 1, x: 1, buffer: dot(red) }),
          createCel({ layerId: hidden.id, frameIndex: 0, x: 2, y: 1, buffer: dot(green) }),
          createCel({ layerId: guide.id, frameIndex: 0, x: 1, y: 1, buffer: dot(blue) }),
        ],
      }),
    ],
  });
  const created = await fetch(`${daemon.url}/api/projects`, {
    method: "POST",
    headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
    body: JSON.stringify({ snapshot: serializeProject(project) }),
  });
  expect(created.ok).toBe(true);
  const server = await createMcpServer({ configPath, daemonUrl: daemon.url });
  const [left, right] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "perception-test", version: "1" });
  await server.connect(left);
  await client.connect(right);
});

afterEach(async () => {
  await client?.close();
  await daemon?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const scope = name === "undo" ? { project_id } : { project_id, ...target };
  const result = await client.callTool({
    name: `dottery_${name}`,
    arguments: { ...scope, ...args },
  });
  if (result.isError) throw new Error(JSON.stringify(result.content));
  return result as CallToolResult;
}

function png(result: CallToolResult): RasterImage {
  const images = result.content.filter((entry) => entry.type === "image");
  expect(images).toHaveLength(1);
  const image = images[0];
  if (image?.type !== "image") throw new Error("Expected an image");
  expect(image.mimeType).toBe("image/png");
  const bytes = Buffer.from(image.data, "base64");
  expect(bytes.length).toBeLessThanOrEqual(256 * 1024);
  const decoded = decodePng(bytes);
  expect(decoded.width).toBeLessThanOrEqual(1024);
  expect(decoded.height).toBeLessThanOrEqual(1024);
  return decoded;
}

type Tile = {
  label: string;
  scale: number;
  contentRect: { x: number; y: number; width: number; height: number };
};
const tiles = (result: CallToolResult) => result.structuredContent?.tiles as Tile[];
function pixel(image: RasterImage, tile: Tile | undefined, x: number, y: number) {
  if (!tile) throw new Error("Missing labeled inspection tile");
  const start =
    ((tile.contentRect.y + y * tile.scale) * image.width + tile.contentRect.x + x * tile.scale) * 4;
  return [...image.data.slice(start, start + 4)];
}

async function command(command: unknown) {
  const response = await fetch(`${daemon.url}/api/projects/${project_id}/commands`, {
    method: "POST",
    headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
    body: JSON.stringify({ origin: "user", command }),
  });
  expect(response.ok, await response.text()).toBe(true);
}

function resize(width: number, height: number) {
  return {
    type: "ResizeCanvas",
    params: { spriteId: target.sprite_id, width, height, anchor: "top-left" },
  };
}

test("a small explicit crop does not incur full-sprite blend work", async () => {
  await command({
    type: "Batch",
    params: {
      commands: [
        resize(2048, 2048),
        ...Array.from({ length: 5 }, (_, index) => ({
          type: "AddLayer",
          params: {
            spriteId: target.sprite_id,
            layer: createLayer({ type: "group", id: `depth-${index}` }),
          },
        })),
      ],
    },
  });
  const region = { x: -1, y: 0, width: 2, height: 1 };
  const result = await call("zoom_crops", { regions: [region], scale: 1 });
  expect(result.structuredContent?.regions).toEqual([region]);
  const image = png(result);
  expect(pixel(image, tiles(result)[0], 0, 0)).toEqual(clear);
  expect(pixel(image, tiles(result)[0], 1, 0)).toEqual(red);
});

test("snapshot comparisons use a common scale and keep canvas growth visible in crops", async () => {
  const old = (await call("capture_snapshot")).structuredContent?.snapshot_id;
  await command(resize(300, 300));
  const same = (await call("capture_snapshot")).structuredContent?.snapshot_id;
  const options = { views: ["diff"], comparison: { snapshot_id: old }, scales: [1] };
  const all = await call("render_views", options);
  const partial = await call("render_views", {
    ...options,
    region: { x: 3, y: 0, width: 2, height: 1 },
  });
  const added = pixel(png(all), tiles(all)[0], 3, 0);
  expect(added).not.toEqual(pixel(png(all), tiles(all)[0], 2, 0));
  expect(pixel(png(partial), tiles(partial)[0], 0, 0)).toEqual(added);
  const comparison = await call("before_after_strip", { snapshot_id: same, scale: 3 });
  expect(tiles(comparison).map(({ scale }) => scale)).toEqual([1, 1]);
  const flicker = await call("before_after_strip", {
    snapshot_id: same,
    scale: 3,
    layout: "flicker-strip",
  });
  expect(tiles(flicker).map(({ scale }) => scale)).toEqual([1, 1, 1, 1]);
});

test("plain animation filmstrips also bound aggregate group work", async () => {
  await command({
    type: "Batch",
    params: {
      commands: [
        resize(384, 384),
        ...Array.from({ length: 60 }, (_, index) => ({
          type: "AddLayer",
          params: {
            spriteId: target.sprite_id,
            layer: createLayer({ type: "group", id: `large-group-${index}` }),
          },
        })),
      ],
    },
  });
  await expect(call("render_filmstrip", { frames: [0, 1], scale: 1 })).rejects.toThrow(
    /composite work/i,
  );
});

test("SDK views, context, crops and isolated layers return one labeled PNG each", async () => {
  const result = await call("render_views", { views: ["color", "mirrored", "alpha"], scales: [1] });
  const [color, mirrored, alpha] = tiles(result);
  const image = png(result);
  expect(pixel(image, color, 0, 0)).toEqual(red);
  expect(pixel(image, color, 1, 1)).toEqual(clear);
  expect(pixel(image, mirrored, 2, 0)).toEqual(red);
  expect(pixel(image, alpha, 0, 0)).toEqual([255, 255, 255, 255]);
  expect(pixel(image, alpha, 1, 1)).toEqual([0, 0, 0, 255]);
  expect(
    (await call("render_views", { views: ["color", "mirrored", "alpha"], scales: [1] })).content,
  ).toEqual(result.content);
  const context = await call("render_in_context", {
    backgrounds: ["grass", "stone", "dark", "sky", "ui-panel"],
    scales: [1, 2, 3],
  });
  expect(tiles(context).map(({ scale }) => scale)).toHaveLength(15);
  expect(new Set(tiles(context).map(({ scale }) => scale))).toEqual(new Set([1, 2, 3]));
  png(context);

  const region = { x: 0, y: 0, width: 2, height: 2 };
  const explicit = await call("zoom_crops", { regions: [region], scale: 4 });
  expect(explicit.structuredContent).toMatchObject({ regions: [region] });
  png(explicit);
  const automatic = await call("zoom_crops", { auto: true });
  const recommended = automatic.structuredContent?.regions;
  expect(recommended).toEqual([{ x: -1, y: -1, width: 3, height: 3 }]);
  const repeated = await call("zoom_crops", { regions: recommended });
  expect(png(repeated)).toEqual(png(automatic));
  await expect(call("zoom_crops", { regions: [region], auto: true })).rejects.toThrow(
    /choose|supply|either/i,
  );

  const solo = await call("solo_layer_view", { layer: "hidden", scale: 1 });
  expect(pixel(png(solo), tiles(solo)[0], 2, 1)).toEqual(green);
  expect(solo.structuredContent).toMatchObject({
    revision: 0,
    changed: false,
    layers: [{ id: "hidden", visible: false, blendMode: "erase" }],
  });
  const breakdown = await call("layer_breakdown", { layers: ["guide", "ink"], scale: 1 });
  const art = png(breakdown);
  expect(pixel(art, tiles(breakdown)[0], 1, 1)).toEqual(blue);
  expect(pixel(art, tiles(breakdown)[1], 0, 0)).toEqual(red);
  await expect(call("solo_layer_view", { layer: "missing" })).rejects.toThrow(/layer/i);
});

test("SDK snapshots, comparisons, color reports, and animation diagnostics use exact frames and shared revisions", async () => {
  const before = await call("capture_snapshot", { frame: 0 });
  const snapshot_id = before.structuredContent?.snapshot_id;
  expect(snapshot_id).toEqual(expect.any(String));
  expect(before.structuredContent).toMatchObject({ revision: 0, changed: false, frame: 0 });
  await call("set_pixels", {
    layer: "ink",
    frame: 0,
    pixels: [{ x: 0, y: 0, color: "#00ff00ff" }],
  });
  const comparison = await call("before_after_strip", {
    snapshot_id,
    scale: 1,
    layout: "flicker-strip",
  });
  const strip = png(comparison);
  expect(pixel(strip, tiles(comparison)[0], 0, 0)).toEqual(red);
  expect(pixel(strip, tiles(comparison)[1], 0, 0)).toEqual(green);
  expect(pixel(strip, tiles(comparison)[2], 0, 0)).toEqual(red);
  expect(comparison.structuredContent).toMatchObject({
    revision: 1,
    snapshot_revision: 0,
    changed: false,
  });
  const diff = await call("render_views", {
    views: ["diff"],
    comparison: { snapshot_id },
    scales: [1],
  });
  const heat = png(diff);
  expect(pixel(heat, tiles(diff)[0], 0, 0)).not.toEqual(pixel(heat, tiles(diff)[0], 1, 0));
  const reference = encodePng({ width: 1, height: 1, data: new Uint8ClampedArray(red) });
  const added = await call("add_reference", {
    source: { mime: "image/png", base64: Buffer.from(reference).toString("base64") },
    name: "Small reference",
  });
  const reference_id = added.structuredContent?.reference_id;
  expect(reference_id).toEqual(expect.any(String));
  png(await call("render_views", { views: ["diff"], comparison: { reference_id }, scales: [1] }));
  await expect(call("render_views", { views: ["diff"] })).rejects.toThrow(/comparison|baseline/i);

  const colors = await call("color_report", { layer: "ink", frame: 0 });
  expect(colors.structuredContent).toMatchObject({ revision: 2, changed: false });
  png(colors);
  const film = await call("render_filmstrip", {
    frames: [0, 1],
    scale: 1,
    onion: true,
    motion_path: { layer: "ink", x: 0, y: 0 },
    loop_seam: true,
  });
  expect(film.structuredContent).toMatchObject({ revision: 2, changed: false });
  expect(film.structuredContent).toHaveProperty("motion_path");
  expect(film.structuredContent).toHaveProperty("loop_seam");
  png(film);
  await call("undo");
  await call("undo");
  const same = await call("before_after_strip", { snapshot_id, scale: 1 });
  expect(pixel(png(same), tiles(same)[1], 0, 0)).toEqual(red);
});
