import { expect, test } from "vitest";
import { History } from "../commands/index.js";
import { decodePng, encodePng, type RasterImage } from "../formats/index.js";
import {
  createCel,
  createFrame,
  createLayer,
  createPalette,
  createProject,
  createReferenceAsset,
  createSprite,
  prepareReferenceSheet,
  serializeProject,
} from "../index.js";
import { fromAscii, toAscii } from "../raster/ascii.js";

const legend = {
  ".": { r: 0, g: 0, b: 0, a: 0 },
  R: { r: 255, g: 0, b: 0, a: 255 },
  G: { r: 0, g: 255, b: 0, a: 255 },
  B: { r: 0, g: 0, b: 255, a: 255 },
  b: { r: 0, g: 0, b: 255, a: 128 },
  H: { r: 19, g: 27, b: 38, a: 0 },
};

function fixture(source: string | RasterImage) {
  const oldBuffer = fromAscii("G", legend, "rgba");
  const { width, height, data } =
    typeof source === "string" ? fromAscii(source, legend, "rgba") : source;
  const image = { width, height, data: new Uint8ClampedArray(data) };
  const { assetId, asset } = createReferenceAsset(encodePng(image), "image/png");
  const sprite = createSprite({
    id: "sprite",
    width: 1,
    height: 1,
    paletteId: "palette",
    frames: [createFrame({ durationMs: 45 })],
    layers: [
      createLayer({ id: "old" }),
      createLayer({ id: "group", type: "group" }),
      createLayer({ id: "ink", parentId: "group" }),
    ],
    cels: [createCel({ layerId: "old", frameIndex: 0, x: -1, y: 1, buffer: oldBuffer })],
    tags: [{ name: "Old", from: 0, to: 0, direction: "forward", repeat: 0 }],
    references: [
      {
        id: "sheet",
        name: "Pose study",
        assetId,
        x: 23,
        y: -5,
        scale: 0.5,
        rotation: 90,
        flipH: true,
        flipV: true,
        opacity: 0,
        placement: "side",
        locked: true,
        visible: false,
        tintMode: "grayscale",
        sourceInfo: { width, height, mime: "image/png", hash: assetId },
      },
    ],
  });
  const project = createProject({
    id: "project",
    sprites: [sprite],
    palettes: [createPalette({ id: "palette" })],
    assets: { [assetId]: asset },
  });
  return { project, assetId, asset, image };
}

const cases = [
  {
    name: "grid",
    text: ".......\n.RH.GB.\n.......\n.bR.HG.\n.......",
    slice: { mode: "grid", cellWidth: 2, cellHeight: 1, margin: 1, spacing: 1 },
    source: { width: 7, height: 5 },
    rects: [
      { x: 1, y: 1, width: 2, height: 1 },
      { x: 4, y: 1, width: 2, height: 1 },
      { x: 1, y: 3, width: 2, height: 1 },
      { x: 4, y: 3, width: 2, height: 1 },
    ],
    cels: ["RH", "GB", "bR", "HG"],
    canvas: [2, 1],
  },
  {
    name: "auto",
    // Red starts to the right of green but its bounding box starts further left.
    text: "H.G.R..B\n....R..B\nRRRRR...\n........\n.b......",
    slice: { mode: "auto" },
    source: { width: 8, height: 5 },
    rects: [
      { x: 0, y: 0, width: 5, height: 3 },
      { x: 2, y: 0, width: 1, height: 1 },
      { x: 7, y: 0, width: 1, height: 2 },
      { x: 1, y: 4, width: 1, height: 1 },
    ],
    cels: ["H.G.R\n....R\nRRRRR", "G", "B\nB", "b"],
    canvas: [5, 3],
  },
] as const;

test.each(cases)(
  "prepares $name rectangles and appends exact source cels in row order",
  (entry) => {
    const { project, assetId, asset, image } = fixture(entry.text);
    const before = serializeProject(project);
    const options = { slice: entry.slice, decodeImage: decodePng };
    expect(prepareReferenceSheet(project, "sprite", "sheet", options)).toEqual({
      source: entry.source,
      slices: entry.rects,
    });

    const { source, slices, command } = prepareReferenceSheet(project, "sprite", "sheet", {
      ...options,
      target: { layerId: "ink", durationMs: 73 },
    });
    expect({ source, slices }).toEqual({ source: entry.source, slices: entry.rects });
    expect(command).toMatchObject({
      type: "ImportSpriteSheet",
      params: { spriteId: "sprite", layerId: "ink", mode: "append" },
    });
    expect(serializeProject(project)).toBe(before);

    const history = new History(project);
    history.execute(command);
    const sprite = project.sprites[0];
    if (!sprite) throw new Error("Missing fixture sprite");
    expect([sprite.width, sprite.height]).toEqual(entry.canvas);
    expect(sprite.tags).toEqual([{ name: "Old", from: 0, to: 0, direction: "forward", repeat: 0 }]);
    expect(sprite.frames.map(({ durationMs }) => durationMs)).toEqual([45, 73, 73, 73, 73]);
    expect(sprite.cels.map((cel) => [cel.layerId, cel.frameIndex, cel.x, cel.y])).toEqual([
      ["old", 0, -1, 1],
      ["ink", 1, 0, 0],
      ["ink", 2, 0, 0],
      ["ink", 3, 0, 0],
      ["ink", 4, 0, 0],
    ]);
    expect(sprite.cels.map(({ buffer }) => toAscii(buffer, legend))).toEqual(["G", ...entry.cels]);
    expect(sprite.references).toEqual(JSON.parse(before).sprites[0].references);
    const stored = project.assets?.[assetId];
    expect(stored?.bytes).toEqual(asset.bytes);
    expect(stored && decodePng(stored.bytes)).toEqual(image);
    expect(history.undoCount).toBe(1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  },
);

test("metadata does not copy crops and gives the decoder owned input bytes", () => {
  class NoCrop extends Uint8ClampedArray {
    override subarray(): never {
      throw new Error("No crops should be copied for metadata");
    }
  }
  const { project } = fixture("RH");
  const before = serializeProject(project);
  const result = prepareReferenceSheet(project, "sprite", "sheet", {
    slice: { mode: "rows-cols", rows: 1, columns: 2 },
    decodeImage: (bytes) => {
      const decoded = decodePng(bytes);
      bytes.fill(0);
      return { ...decoded, data: new NoCrop(decoded.data) };
    },
  });
  expect(result).toEqual({
    source: { width: 2, height: 1 },
    slices: [
      { x: 0, y: 0, width: 1, height: 1 },
      { x: 1, y: 0, width: 1, height: 1 },
    ],
  });
  expect(serializeProject(project)).toBe(before);
});

test("the descriptor owns its pixels and slicing settings and defaults to 100 ms", () => {
  const { project, image } = fixture("RH");
  const slice = {
    mode: "grid" as const,
    cellWidth: 1,
    cellHeight: 1,
    margin: -0,
    spacing: undefined,
  };
  const { command } = prepareReferenceSheet(project, "sprite", "sheet", {
    slice,
    decodeImage: () => image,
    target: { layerId: "ink" },
  });
  slice.cellWidth = 2;
  image.data.fill(0);
  const history = new History(project);
  history.execute(command);
  const sprite = project.sprites[0];
  expect(sprite?.frames.map(({ durationMs }) => durationMs)).toEqual([45, 100, 100]);
  expect(sprite?.cels.map(({ buffer }) => toAscii(buffer, legend))).toEqual(["G", "R", "H"]);
});

test.each(["single edit", "batch", "transaction"] as const)(
  "reference imports preserve history when the %s does not fit Undo",
  (mode) => {
    const { project } = fixture("RH");
    const history = new History(project, { memoryBudgetBytes: 1024 });
    history.execute({
      type: "SetPixels",
      params: {
        target: { spriteId: "sprite", layerId: "old", frameIndex: 0 },
        pixels: [{ x: 0, y: 0, color: legend.R }],
      },
    });
    expect(history.undo()).toBeDefined();
    const before = serializeProject(project);
    const { command } = prepareReferenceSheet(project, "sprite", "sheet", {
      slice: { mode: "grid", cellWidth: 1, cellHeight: 1 },
      decodeImage: decodePng,
      target: { layerId: "ink" },
    });
    if (mode === "transaction") {
      history.begin("Import poses");
      history.execute(command);
      expect(() => history.commit()).toThrow(/undo history limit/i);
      history.rollback();
    } else {
      const edit = mode === "batch" ? { type: "Batch", params: { commands: [command] } } : command;
      expect(() => history.execute(edit)).toThrow(/undo history limit/i);
    }
    expect(serializeProject(project)).toBe(before);
    expect(history.redo()).toBeDefined();
    expect(project.sprites[0]?.cels[0]?.buffer.data).toEqual(
      new Uint8ClampedArray([255, 0, 0, 255]),
    );
  },
);

test.each([
  [{ mode: "grid", cellWidth: 2, cellHeight: 1 }, "R.".repeat(128), "R.".repeat(129)],
  [{ mode: "auto" }, "R.".repeat(128), "R.".repeat(129)],
] as const)("accepts 128 slices and rejects 129 (%j)", (slice, accepted, rejected) => {
  const options = { slice, decodeImage: decodePng };
  expect(
    prepareReferenceSheet(fixture(accepted).project, "sprite", "sheet", options).slices,
  ).toHaveLength(128);
  expect(() =>
    prepareReferenceSheet(fixture(rejected).project, "sprite", "sheet", options),
  ).toThrow(/128/);
});

test("rejects missing source, invalid slice settings, and an empty auto slice", () => {
  const { project } = fixture("H..H");
  const options = { slice: { mode: "auto" }, decodeImage: decodePng } as const;
  expect(() => prepareReferenceSheet(project, "missing", "sheet", options)).toThrow(/sprite/i);
  expect(() => prepareReferenceSheet(project, "sprite", "missing", options)).toThrow(/reference/i);
  expect(() =>
    prepareReferenceSheet({ ...project, assets: {} }, "sprite", "sheet", options),
  ).toThrow(/asset/i);
  expect(() => prepareReferenceSheet(project, "sprite", "sheet", options)).toThrow(/empty/i);
  expect(() =>
    prepareReferenceSheet(project, "sprite", "sheet", {
      ...options,
      slice: { mode: "grid", cellWidth: 3, cellHeight: 1 },
    }),
  ).toThrow(/fit exactly/i);
  expect(() =>
    prepareReferenceSheet(project, "sprite", "sheet", {
      ...options,
      decodeImage: () => ({ width: 1, height: 1, data: new Uint8ClampedArray(4) }),
    }),
  ).toThrow(/dimensions/i);
});

test("rejects invalid append targets and sheets beyond the cel or frame limits", () => {
  const { project } = fixture("RG");
  const options = {
    slice: { mode: "grid", cellWidth: 1, cellHeight: 1 },
    decodeImage: decodePng,
  } as const;
  const append = (layerId: string, durationMs = 10) =>
    prepareReferenceSheet(project, "sprite", "sheet", {
      ...options,
      target: { layerId, durationMs },
    });
  const before = serializeProject(project);
  expect(() => append("missing")).toThrow(/image layer/i);
  expect(() => append("group")).toThrow(/image layer/i);
  expect(() => append("ink", 0)).toThrow();
  const replace = { layerId: "ink", mode: "replace" };
  expect(() =>
    prepareReferenceSheet(project, "sprite", "sheet", { ...options, target: replace }),
  ).toThrow(/mode/);
  expect(serializeProject(project)).toBe(before);
  const sprite = project.sprites[0];
  const group = sprite?.layers.find(({ id }) => id === "group");
  if (!sprite || !group) throw new Error("Missing fixture sprite or group");
  group.locked = true;
  expect(() => append("ink")).toThrow(/locked/i);
  group.locked = false;
  sprite.frames = Array.from({ length: 4095 }, (_, index) => createFrame({ index }));
  expect(() => append("ink")).toThrow(/4096/);

  const wide = fixture({
    width: 2049,
    height: 1,
    data: new Uint8ClampedArray(2049 * 4).fill(255),
  }).project;
  expect(() =>
    prepareReferenceSheet(wide, "sprite", "sheet", {
      ...options,
      slice: { mode: "auto" },
      target: { layerId: "ink" },
    }),
  ).toThrow(/2048/);
});
