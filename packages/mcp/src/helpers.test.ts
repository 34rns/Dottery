import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  deserializeProject,
  serializeProject,
} from "@dottery/core";
import { encodePng } from "@dottery/core/formats";
import { type DaemonHandle, startDaemon } from "@dottery/daemon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createMcpServer } from "./server.js";

let daemon: DaemonHandle;
let client: Client;
let dir: string;
const scope = { project_id: "p", sprite_id: "s" };
const target = { ...scope, layer: "ink", frame: 0 };
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dottery-helper-tools-"));
  const configPath = join(dir, "auth.json");
  daemon = await startDaemon({ port: 0, configPath });
  const palette = createPalette({
    id: "pal",
    colors: [
      { r: 0, g: 0, b: 0, a: 0 },
      { r: 255, g: 0, b: 0, a: 255 },
      { r: 0, g: 255, b: 0, a: 255 },
    ],
  });
  const sprite = createSprite({ id: "s", width: 6, height: 6, paletteId: "pal" });
  const layer = sprite.layers[0];
  if (!layer) throw new Error("No fixture layer");
  layer.id = "ink";
  const buffer = createRgbaBuffer(6, 6);
  buffer.data.set([255, 0, 0, 255], (2 * 6 + 2) * 4);
  sprite.cels = [createCel({ layerId: "ink", frameIndex: 0, buffer })];
  await fetch(`${daemon.url}/api/projects`, {
    method: "POST",
    headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
    body: JSON.stringify({
      snapshot: serializeProject(
        createProject({ id: "p", palettes: [palette], sprites: [sprite] }),
      ),
    }),
  });
  const server = await createMcpServer({
    configPath,
    daemonUrl: daemon.url,
    clientName: "helpers",
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "helper-test", version: "1" });
  await client.connect(b);
});
afterEach(async () => {
  await client?.close();
  await daemon?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});
async function call(name: string, args: Record<string, unknown>) {
  const value = await client.callTool({ name: `dottery_${name}`, arguments: args });
  if (value.isError) throw new Error(JSON.stringify(value.content));
  return value.structuredContent as Record<string, unknown>;
}
async function snapshot() {
  const response = await fetch(`${daemon.url}/api/projects/p`, {
    headers: { authorization: `Bearer ${daemon.token}` },
  });
  return (await response.json()) as {
    revision: number;
    snapshot: string;
    history: { undoCount: number };
  };
}
test.each([
  ["outline", { color: "#0f0", mode: "outer" }],
  ["shade_from_light", { direction: "top", ramp: ["#0f0", "#00f"] }],
  ["apply_ramp", { ramp_colors: ["#0f0", "#0f0"] }],
  [
    "dither_region",
    { colors: ["#f00", "#0f0"], pattern: "checker", region: { x: 0, y: 0, width: 2, height: 2 } },
  ],
  ["mirror_region", { axis: "x" }],
  ["recolor", { from: "#f00", to: "#0f0" }],
  ["clean_orphans", {}],
] as const)(
  "%s is a real command-backed helper with exact one-step Undo",
  async (name, options) => {
    const before = await snapshot();
    const edited = await call(name, { ...target, ...options });
    expect(edited).toMatchObject({
      changed: true,
      revision: 1,
      history: { undoCount: 1 },
      summary: { operation: name },
    });
    expect((await snapshot()).snapshot).not.toBe(before.snapshot);
    await call("undo", { project_id: "p" });
    expect((await snapshot()).snapshot).toBe(before.snapshot);
  },
);
test.each([
  ["duplicate_and_shift", { frames: [0], dx: 1, dy: 0 }],
  ["walk_cycle_scaffold", { frames: 4 }],
  ["generate_idle_bob", { frames: 4 }],
  ["bounce_squash_stretch", { frames: 4 }],
] as const)(
  "%s appends deterministic frames and restores the source with one Undo",
  async (name, options) => {
    const before = await snapshot();
    expect(await call(name, { ...target, ...options })).toMatchObject({
      changed: true,
      revision: 1,
      history: { undoCount: 1 },
    });
    const result = deserializeProject((await snapshot()).snapshot);
    expect(result.sprites[0]?.frames.length).toBeGreaterThan(1);
    expect(result.sprites[0]?.cels[0]?.buffer.data[(2 * 6 + 2) * 4]).toBe(255);
    await call("undo", { project_id: "p" });
    expect((await snapshot()).snapshot).toBe(before.snapshot);
  },
);
test("asset helpers import exact PNG, create non-exporting guides and place sprites", async () => {
  const png = encodePng({ width: 1, height: 1, data: new Uint8ClampedArray([0, 255, 0, 255]) });
  const before = await snapshot();
  await call("import_image", {
    ...target,
    base64: Buffer.from(png).toString("base64"),
    fit: "none",
    x: 0,
    y: 0,
  });
  expect(
    Array.from(
      deserializeProject((await snapshot()).snapshot).sprites[0]?.cels[0]?.buffer.data.slice(
        0,
        4,
      ) ?? [],
    ),
  ).toEqual([0, 255, 0, 255]);
  await call("undo", { project_id: "p" });
  expect((await snapshot()).snapshot).toBe(before.snapshot);
  await call("generate_template", {
    project_id: "p",
    sprite_id: "template",
    layer_id: "art",
    guide_layer_id: "guide",
    palette_id: "pal",
    size: 16,
    kind: "character",
  });
  const project = deserializeProject((await snapshot()).snapshot);
  expect(project.sprites.find((sprite) => sprite.id === "template")?.layers).toContainEqual(
    expect.objectContaining({ id: "guide", isGuide: true }),
  );
  await call("place_sprite", {
    project_id: "p",
    sprite_id: "template",
    layer: "art",
    frame: 0,
    source_sprite_id: "s",
    x: 1,
    y: 0,
  });
  expect(
    await call("get_bounding_box", { project_id: "p", sprite_id: "template", layer: "art" }),
  ).toMatchObject({ bounds: { x: 3, y: 2, width: 1, height: 1 } });
});
test("reports/images preserve revisions and invalid helper inputs preserve exact snapshots", async () => {
  const before = await snapshot();
  expect(await call("check_jaggies", target)).toMatchObject({
    changed: false,
    revision: 0,
    count: 0,
  });
  expect(await call("render_onion_skin", { ...scope, frame: 0, scale: 2 })).toMatchObject({
    changed: false,
    revision: 0,
  });
  for (const [name, args] of [
    ["outline", { ...target, color: "#f00", extra: true }],
    ["import_image", { ...target, base64: "garbage" }],
    ["duplicate_and_shift", { ...target, frames: [9], dx: 0, dy: 0 }],
    [
      "recolor",
      { ...target, from: "#f00", to: "#0f0", region: { x: 0.5, y: 0, width: 1, height: 1 } },
    ],
  ] as const)
    await expect(call(name, args)).rejects.toThrow();
  expect((await snapshot()).snapshot).toBe(before.snapshot);
  expect((await snapshot()).revision).toBe(0);
});

test("tween and trace helpers each produce one exact reversible history entry", async () => {
  await call("duplicate_frame", { ...scope, frame: 0 });
  await call("duplicate_frame", { ...scope, frame: 1 });
  await call("apply_operations", {
    project_id: "p",
    operations: [
      {
        type: "MoveCel",
        params: { target: { spriteId: "s", layerId: "ink", frameIndex: 2 }, x: 4, y: 2 },
      },
    ],
  });
  const beforeTween = await snapshot();
  await call("tween_positions", { ...target, from: 0, to: 2 });
  expect(
    deserializeProject((await snapshot()).snapshot).sprites[0]?.cels.find(
      (cel) => cel.frameIndex === 1,
    ),
  ).toMatchObject({ x: 2, y: 1 });
  await call("undo", { project_id: "p" });
  expect((await snapshot()).snapshot).toBe(beforeTween.snapshot);
  await call("set_pixels", { ...target, pixels: [{ x: 0, y: 0, color: "#fa0101" }] });
  const beforeTrace = await snapshot();
  await call("trace_to_palette", target);
  expect(
    Array.from(
      deserializeProject((await snapshot()).snapshot).sprites[0]?.cels[0]?.buffer.data.slice(
        0,
        4,
      ) ?? [],
    ),
  ).toEqual([255, 0, 0, 255]);
  await call("undo", { project_id: "p" });
  expect((await snapshot()).snapshot).toBe(beforeTrace.snapshot);
});

test("path import, staged helper reads and tag sheets retain their documented side effects", async () => {
  const path = join(dir, "input.png");
  await writeFile(
    path,
    encodePng({ width: 1, height: 1, data: new Uint8ClampedArray([0, 255, 0, 255]) }),
  );
  await call("begin_batch", { project_id: "p", label: "Helper pass" });
  await call("import_image", { ...target, path, fit: "none", x: 0, y: 0 });
  await call("outline", { ...target, color: "#0f0", mode: "outer" });
  expect((await snapshot()).revision).toBe(0);
  expect(await call("find_color", { ...target, color: "#0f0" })).toMatchObject({
    pending: true,
    count: 7,
  });
  await call("end_batch", { project_id: "p" });
  expect((await snapshot()).history.undoCount).toBe(1);
  await call("create_tag", { ...scope, name: "Idle", from: 0, to: 0 });
  const before = await snapshot();
  expect(await call("create_spritesheet_from_tags", { ...scope, tags: ["Idle"] })).toMatchObject({
    changed: false,
    revision: before.revision,
    width: 6,
    height: 6,
  });
  await expect(call("import_image", { ...target, path, base64: "AAAA" })).rejects.toThrow(
    /exactly one/i,
  );
  await expect(
    call("create_spritesheet_from_tags", { ...scope, tags: ["Absent"] }),
  ).rejects.toThrow(/tag/i);
  expect((await snapshot()).snapshot).toBe(before.snapshot);
  expect((await snapshot()).revision).toBe(before.revision);
});
