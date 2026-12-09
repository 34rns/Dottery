/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the referenced records. */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect, test } from "vitest";
import { buildVariant } from "../ai-variants.js";
import { exportApng, exportGif } from "../formats/animation.js";
import { exportPng, renderFrames } from "../formats/export.js";
import { decodeNative, encodeNative } from "../formats/native.js";
import { exportSpriteSheet } from "../formats/sheet.js";
import {
  createCel,
  createFrame,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import { canvasPinSchema, type Project } from "../model/schemas.js";
import {
  deserializeProject,
  type ProjectSnapshot,
  serializeProject,
} from "../model/serialization.js";
import { checkStyle } from "../style.js";
import { renderAnimationInspection } from "../vision/inspection-animation.js";
import { renderLayerInspection } from "../vision/inspection-layers.js";
import { createCommand, deserializeCommand, History, serializeCommand } from "./index.js";

const pin = {
  id: "pin",
  label: "wrong-color" as const,
  frame: 1,
  x: 2,
  y: 1,
  width: 2,
  height: 2,
  tag: "Yellow",
  resolved: false,
};

function fixture(size = 4) {
  const artwork = createRgbaBuffer(size, size);
  artwork.data.set([230, 23, 45, 255], 4);
  return createProject({
    id: "project",
    createdAt: "2026-12-09T00:00:00.000Z",
    palettes: [createPalette({ id: "palette" })],
    sprites: [
      createSprite({
        id: "sprite",
        paletteId: "palette",
        width: size,
        height: size,
        layers: [createLayer({ id: "art" }), createLayer({ id: "trace", isGuide: true })],
        frames: [createFrame(), createFrame({ index: 1 })],
        cels: [
          createCel({ layerId: "art", frameIndex: 0, buffer: artwork }),
          createCel({
            layerId: "trace",
            frameIndex: 0,
            buffer: createRgbaBuffer(1, 1, Uint8ClampedArray.of(0, 0, 255, 255)),
          }),
        ],
      }),
    ],
  });
}

function addPin(overrides: Record<string, unknown> = {}, guideId = "pins") {
  return {
    type: "AddCanvasPin",
    params: { spriteId: "sprite", guideId, pin: { ...pin, ...overrides } },
  };
}

function readPins(project: Project, spriteId = "sprite") {
  const sprite = project.sprites.find(({ id }) => id === spriteId)!;
  return sprite.layers.find((layer) => layer.pins !== undefined)?.pins;
}

const clear = { type: "ClearCanvasPins", params: { spriteId: "sprite" } };

test("first pin creates an independent metadata guide and edits round-trip through History", () => {
  const project = fixture();
  const history = new History(project);
  const before = serializeProject(project);
  expect(history.execute(clear).changes).toEqual([]);
  history.execute(deserializeCommand(serializeCommand(addPin())));
  const placed = serializeProject(project);
  expect(project.sprites[0]!.layers.map(({ id }) => id)).toEqual(["art", "trace", "pins"]);
  expect(project.sprites[0]!.layers.at(-1)).toMatchObject({ type: "image", isGuide: true });
  expect(readPins(project)).toEqual([pin]);
  expect(project.sprites[0]!.cels.map(({ layerId }) => layerId)).toEqual(["art", "trace"]);

  history.execute({
    type: "ResolveCanvasPin",
    params: { spriteId: "sprite", pinId: "pin", note: "Matched trim color" },
  });
  const resolved = serializeProject(project);
  expect(readPins(project)).toEqual([{ ...pin, resolved: true, note: "Matched trim color" }]);
  expect(
    history.execute({ type: "ResolveCanvasPin", params: { spriteId: "sprite", pinId: "pin" } })
      .changes,
  ).toEqual([]);

  history.execute(clear);
  expect(readPins(project)).toEqual([]);
  expect(history.undoCount).toBe(3);
  expect(history.execute(clear).changes).toEqual([]);
  history.undo();
  expect(serializeProject(project)).toBe(resolved);
  history.undo();
  expect(serializeProject(project)).toBe(placed);
  history.undo();
  expect(serializeProject(project)).toBe(before);
  history.redo();
  history.redo();
  history.redo();
  expect(readPins(project)).toEqual([]);
  history.execute(addPin({}, "unused-guide-id"));
  expect(project.sprites[0]!.layers.map(({ id }) => id)).toEqual(["art", "trace", "pins"]);
  expect(readPins(project)).toEqual([pin]);
});

test("pin history retains Undo even when the artwork alone exceeds the budget", () => {
  const project = fixture(64);
  const history = new History(project, { memoryBudgetBytes: 2048 });
  const before = serializeProject(project);
  history.execute(addPin());
  expect(history.undoCount).toBe(1);
  expect(history.memoryUsageBytes).toBeLessThan(2048);
  history.undo();
  expect(serializeProject(project)).toBe(before);
});

test("invalid pin descriptors and out-of-bounds targeting never provision a guide", () => {
  const project = fixture();
  const history = new History(project);
  const before = serializeProject(project);
  for (const overrides of [
    { x: -1 },
    { y: 0.5 },
    { frame: 0.5 },
    { height: 0 },
    { tag: "x".repeat(41) },
    { note: "x".repeat(257) },
    { label: "Wrong color" },
    { resolved: 0 },
    { extra: true },
  ])
    expect(() => createCommand(addPin(overrides))).toThrow();
  for (const overrides of [{ frame: 2 }, { x: 3 }, { y: 3 }])
    expect(() => history.execute(addPin(overrides))).toThrow(/canvas pin/i);
  expect(() => history.execute(addPin({}, "trace"))).toThrow(/unique/i);
  expect(() => history.execute(addPin({}, "palette"))).toThrow(/unique/i);
  expect(() =>
    history.execute({ type: "ResolveCanvasPin", params: { spriteId: "sprite", pinId: "pin" } }),
  ).toThrow(/pin.*exist/i);
  expect(serializeProject(project)).toBe(before);
  expect(history.undoCount).toBe(0);
});

test("the pin schema accepts the last pixel but rejects rectangles no sprite can contain", () => {
  const edge = { ...pin, x: 2047, y: 2047, width: 1, height: 1 };
  expect(canvasPinSchema.parse(edge)).toEqual(edge);
  expect(canvasPinSchema.safeParse({ ...edge, width: 2 }).success).toBe(false);
  expect(canvasPinSchema.safeParse({ ...edge, height: 2 }).success).toBe(false);
});

test("pin IDs are unique per sprite and a 129th pin is rejected atomically", () => {
  const project = fixture();
  const history = new History(project);
  history.execute({
    type: "Batch",
    params: {
      commands: Array.from({ length: 128 }, (_, index) => addPin({ id: `pin-${index}` })),
    },
  });
  const before = serializeProject(project);
  expect(readPins(project)).toHaveLength(128);
  expect(() => history.execute(addPin())).toThrow(/128/);
  expect(() =>
    history.execute({
      type: "ResolveCanvasPin",
      params: { spriteId: "sprite", pinId: "pin-0", note: "x".repeat(257) },
    }),
  ).toThrow();
  expect(serializeProject(project)).toBe(before);
  history.execute(clear);
  history.execute(addPin());
  expect(() => history.execute(addPin())).toThrow(/unique/i);
  expect(readPins(project)).toEqual([pin]);
});

test("snapshot ingress rejects pins on artwork, duplicate guides, cels on the pin guide, and stale geometry", () => {
  const project = fixture();
  new History(project).execute(addPin());
  const snapshot = serializeProject(project);
  const check = (change: (sprite: ProjectSnapshot["sprites"][number]) => void) => {
    const value: ProjectSnapshot = JSON.parse(snapshot);
    change(value.sprites[0]!);
    expect(() => deserializeProject(JSON.stringify(value))).toThrow(/canvas pin/i);
  };
  check(({ layers }) => (layers[2]!.isGuide = false));
  check(({ layers }) => (layers[2]!.type = "group"));
  check(({ layers }) => (layers[1]!.pins = []));
  check(({ layers }) => layers[2]!.pins!.push({ ...pin }));
  check(({ layers }) => (layers[2]!.pins![0]!.frame = 2));
  check(({ layers }) => (layers[2]!.pins![0]!.width = 3));
  check(({ cels }) => (cels[1]!.layerId = "pins"));
});

test("native keeps pin records without adding raster assets or changing artwork exports", () => {
  const project = fixture();
  const before = encodeNative(project);
  const readExports = () => [
    exportPng(project, "sprite", { frames: [0] }),
    exportGif(project, "sprite"),
    exportApng(project, "sprite"),
    exportSpriteSheet(project, "sprite"),
  ];
  const artwork = readExports();
  new History(project).execute(addPin());
  const native = encodeNative(project);
  expect(serializeProject(decodeNative(native))).toBe(serializeProject(project));
  const files = unzipSync(native);
  const originalFiles = unzipSync(before);
  expect(Object.keys(files)).toEqual(Object.keys(originalFiles));
  expect(files["cels/0.png"]).toEqual(originalFiles["cels/0.png"]);
  expect(files["cels/1.png"]).toEqual(originalFiles["cels/1.png"]);
  expect(JSON.parse(strFromU8(files["project.json"]!)).project.sprites[0].layers[2].pins).toEqual([
    pin,
  ]);
  expect(readExports()).toEqual(artwork);
  expect(
    renderFrames(project, "sprite", { layerIds: ["pins"] }).every(({ image }) =>
      image.data.every((byte) => byte === 0),
    ),
  ).toBe(true);
});

test("the pin guide does not consume an artwork layer slot or change diagnostic art", () => {
  const project = fixture();
  const defaultLayers = renderLayerInspection(project, "sprite", 0, { scale: 1 });
  new History(project).execute(addPin());
  expect(renderLayerInspection(project, "sprite", 0, { scale: 1 })).toEqual(defaultLayers);

  const large = fixture();
  large.sprites[0]!.layers.push(
    ...Array.from({ length: 4094 }, (_, index) => createLayer({ id: `empty-${index}` })),
  );
  const bible = { id: "style", name: "Style", palette: [{ r: 230, g: 23, b: 45, a: 255 }] };
  const art = () => [
    exportPng(large, "sprite", { frames: [0] }),
    renderLayerInspection(large, "sprite", 0, { layers: ["art"], scale: 1 }),
    renderAnimationInspection(large, "sprite", [0, 1], { scale: 1 }),
    checkStyle(large, "sprite", bible, 0),
  ];
  const before = art();
  new History(large).execute(addPin());
  expect(art()).toEqual(before);
});

test("legacy snapshots and ZIP manifests load without a pin guide and accept the first pin", () => {
  const project = fixture();
  const baseline = serializeProject(project);
  const files = unzipSync(encodeNative(project));
  const manifest = JSON.parse(strFromU8(files["project.json"]!));
  const legacySnapshot = { ...JSON.parse(baseline), schemaVersion: 1 };
  const legacyManifest = {
    ...manifest,
    version: 1,
    project: { ...manifest.project, schemaVersion: 1 },
  };
  const legacyArchive = zipSync({
    ...files,
    "project.json": strToU8(JSON.stringify(legacyManifest)),
  });
  for (const restored of [
    deserializeProject(JSON.stringify(legacySnapshot)),
    decodeNative(legacyArchive),
  ]) {
    expect(serializeProject(restored)).toBe(baseline);
    new History(restored).execute(addPin());
    expect(readPins(restored)).toEqual([pin]);
  }
});

test("pins follow retained frames without duplicating and Undo restores pins on a deleted frame", () => {
  const project = fixture();
  const history = new History(project);
  history.execute(addPin());
  history.execute({ type: "AddFrame", params: { spriteId: "sprite", index: 1 } });
  expect(readPins(project)).toEqual([{ ...pin, frame: 2 }]);
  history.execute({
    type: "DuplicateFrame",
    params: { spriteId: "sprite", frameIndex: 2, index: 0 },
  });
  expect(readPins(project)).toEqual([{ ...pin, frame: 3 }]);
  history.execute({ type: "MoveFrame", params: { spriteId: "sprite", from: 3, to: 0 } });
  const beforeDeletion = serializeProject(project);
  expect(readPins(project)).toEqual([{ ...pin, frame: 0 }]);
  history.execute({ type: "RemoveFrame", params: { spriteId: "sprite", frameIndex: 0 } });
  expect(readPins(project)).toEqual([]);
  history.undo();
  expect(serializeProject(project)).toBe(beforeDeletion);
});

test("pin rectangles scale, follow canvas anchors, clip, and disappear with their cropped region", () => {
  const project = fixture();
  const history = new History(project);
  history.execute(addPin());
  history.execute(addPin({ id: "left", x: 0, width: 1 }));
  const beforeResize = serializeProject(project);
  history.execute({
    type: "ResizeCanvas",
    params: { spriteId: "sprite", width: 3, height: 2, anchor: "bottom-right" },
  });
  expect(readPins(project)).toEqual([{ ...pin, x: 1, y: 0, height: 1 }]);
  history.execute({ type: "ScaleSprite", params: { spriteId: "sprite", factor: 2 } });
  expect(readPins(project)).toEqual([{ ...pin, x: 2, y: 0, width: 4, height: 2 }]);
  history.undo();
  history.undo();
  expect(serializeProject(project)).toBe(beforeResize);
});

test("the pin guide stays separate when flattening or duplicating artwork", () => {
  const project = fixture();
  const history = new History(project);
  history.execute({ type: "RemoveLayer", params: { spriteId: "sprite", layerId: "trace" } });
  history.execute(addPin());
  const artwork = exportPng(project, "sprite", { frames: [0] });
  expect(() =>
    history.execute({ type: "MergeDown", params: { spriteId: "sprite", layerId: "pins" } }),
  ).toThrow(/guide/i);
  history.execute({
    type: "DuplicateLayer",
    params: {
      spriteId: "sprite",
      layerId: "pins",
      ids: [{ sourceId: "pins", id: "copied-guide" }],
    },
  });
  expect(project.sprites[0]!.layers.at(-1)).toMatchObject({ id: "copied-guide", isGuide: true });
  expect(project.sprites[0]!.layers.at(-1)?.pins).toBeUndefined();
  history.undo();
  history.execute({ type: "Flatten", params: { spriteId: "sprite", layerId: "flat" } });
  expect(readPins(project)).toEqual([pin]);
  expect(project.sprites[0]!.layers.map(({ id }) => id)).toEqual(["flat", "pins"]);
  expect(exportPng(project, "sprite", { frames: [0] })).toEqual(artwork);
});

test("a variant copies pin metadata independently with sprite-scoped IDs", () => {
  const project = fixture();
  const history = new History(project);
  history.execute(addPin());
  history.execute(buildVariant(project, "sprite", "variant", "Variant"));
  expect(readPins(project, "variant")).toEqual([pin]);
  history.execute({
    type: "ResolveCanvasPin",
    params: { spriteId: "variant", pinId: "pin", note: "Only here" },
  });
  expect(readPins(project, "variant")).toEqual([{ ...pin, resolved: true, note: "Only here" }]);
  expect(readPins(project)).toEqual([pin]);
});
