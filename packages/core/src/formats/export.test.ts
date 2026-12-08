/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the referenced records. */
import { describe, expect, test } from "vitest";
import {
  createCel,
  createFrame,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import { serializeProject } from "../model/serialization.js";
import { exportImageSequence, exportPng, renderFrames } from "./export.js";
import { decodePng, type RasterImage } from "./png.js";
import { exportSpriteSheet } from "./sheet.js";
import { serializeRasterImage, sliceImage } from "./slice.js";
import { serializedRasterImageSchema } from "./slice-schemas.js";

const red = [255, 0, 0, 255];
const blue = [0, 0, 255, 255];
const zero = [0, 0, 0, 0];
function image(rows: string[]): RasterImage {
  return {
    width: rows[0]!.length,
    height: rows.length,
    data: Uint8ClampedArray.from(
      rows.flatMap((row) => [...row].flatMap((c) => (c === "R" ? red : c === "B" ? blue : zero))),
    ),
  };
}
function ascii(img: RasterImage): string {
  return Array.from({ length: img.height }, (_, y) =>
    Array.from({ length: img.width }, (_, x) => {
      const i = (y * img.width + x) * 4;
      return !img.data[i + 3] ? "." : img.data[i] ? "R" : "B";
    }).join(""),
  ).join("\n");
}
function fixture() {
  return createProject({
    id: "project",
    createdAt: "2026-12-07T00:00:00.000Z",
    palettes: [createPalette({ id: "palette" })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 4,
        height: 3,
        paletteId: "palette",
        layers: [createLayer({ id: "ink" })],
        frames: [10, 20, 30].map((durationMs, index) => createFrame({ index, durationMs })),
        cels: [
          image(["....", ".R..", "...."]),
          image(["....", "..B.", "...."]),
          image(["....", ".RB.", "...."]),
        ].map((img, frameIndex) =>
          createCel({
            layerId: "ink",
            frameIndex,
            buffer: createRgbaBuffer(img.width, img.height, img.data),
          }),
        ),
        tags: [
          { name: "walk", from: 0, to: 2, direction: "pingpong", repeat: 2 },
          { name: "back", from: 1, to: 2, direction: "reverse", repeat: 0 },
        ],
      }),
    ],
  });
}

describe("exact export preparation", () => {
  test("common alpha trim preserves registration, order, durations and ownership", () => {
    const p = fixture();
    const before = serializeProject(p);
    const frames = renderFrames(p, "sprite", { frames: [1, 0], trim: true });
    expect(frames.map((f) => [f.frameIndex, f.durationMs, f.filename, ascii(f.image)])).toEqual([
      [1, 20, "frame-0000.png", ".B"],
      [0, 10, "frame-0001.png", "R."],
    ]);
    expect(frames[0]).toMatchObject({
      sourceSize: { w: 4, h: 3 },
      spriteSourceSize: { x: 1, y: 1, w: 2, h: 1 },
      trimmed: true,
    });
    frames[0]!.image.data.fill(9);
    expect(ascii(frames[1]!.image)).toBe("R.");
    expect(serializeProject(p)).toBe(before);
  });
  test("integer scaling precedes edge/corner extrusion and transparent padding", () => {
    const [f] = renderFrames(fixture(), "sprite", {
      frames: [2],
      trim: true,
      scale: 2,
      extrusion: 1,
      padding: 1,
    });
    expect(ascii(f!.image)).toBe("........\n.RRRBBB.\n.RRRBBB.\n.RRRBBB.\n.RRRBBB.\n........");
    expect(f).toMatchObject({
      sourceSize: { w: 8, h: 6 },
      spriteSourceSize: { x: 2, y: 2, w: 4, h: 2 },
    });
  });
  test("empty selected frames trim to a common 1x1 origin", () => {
    const p = fixture();
    p.sprites[0]!.cels = [];
    const fs = renderFrames(p, "sprite", { trim: true });
    expect(fs.map((f) => ascii(f.image))).toEqual([".", ".", "."]);
    expect(fs[0]!.spriteSourceSize).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
  test("tag cycles expand once without repeated turning endpoints", () => {
    expect(renderFrames(fixture(), "sprite", { tag: "walk" }).map((f) => f.frameIndex)).toEqual([
      0, 1, 2, 1,
    ]);
    expect(renderFrames(fixture(), "sprite", { tag: "back" }).map((f) => f.frameIndex)).toEqual([
      2, 1,
    ]);
  });
  test("selected leaves retain ancestor visibility and isolated opacity", () => {
    const p = fixture();
    const s = p.sprites[0]!;
    s.layers = [
      createLayer({ id: "g", type: "group", opacity: 128 }),
      createLayer({ id: "ink", parentId: "g" }),
      createLayer({ id: "other", parentId: "g" }),
    ];
    s.cels.push(
      createCel({
        layerId: "other",
        frameIndex: 0,
        buffer: createRgbaBuffer(1, 1, Uint8ClampedArray.from(blue)),
      }),
    );
    const f = renderFrames(p, "sprite", { frames: [0], layerIds: ["ink"] })[0]!;
    expect([...f.image.data.slice(20, 24)]).toEqual([255, 0, 0, 128]);
    expect([...f.image.data.slice(0, 4)]).toEqual(zero);
    expect(ascii(renderFrames(p, "sprite", { frames: [0], layerIds: ["g"] })[0]!.image)).toBe(
      "B...\n.R..\n....",
    );
    s.layers[0]!.visible = false;
    expect(ascii(renderFrames(p, "sprite", { frames: [0], layerIds: ["ink"] })[0]!.image)).toBe(
      "....\n....\n....",
    );
  });
  test("PNG sequence uses exact prepared images and deterministic names/bytes", () => {
    const p = fixture();
    const opts = { frames: [2, 0], trim: true };
    const sequence = exportImageSequence(p, "sprite", opts);
    expect(sequence.map((f) => [f.filename, ascii(decodePng(f.data))])).toEqual([
      ["frame-0000.png", "RB"],
      ["frame-0001.png", "R."],
    ]);
    expect(sequence).toEqual(exportImageSequence(p, "sprite", opts));
    expect(ascii(decodePng(exportPng(p, "sprite", { frames: [0], trim: true })))).toBe("R");
    expect(() => exportPng(p, "sprite")).toThrow();
  });
  test.each([
    null,
    [],
    { scale: 0 },
    { scale: 1.2 },
    { padding: -1 },
    { extrusion: 4097 },
    { frames: [] },
    { frames: [99] },
    { frames: [0], tag: "walk" },
    { tag: "missing" },
    { layerIds: ["ink", "ink"] },
    { layerIds: ["missing"] },
    { ignored: true },
    { scale: 2048 },
  ])("rejects invalid/oversized export %j", (options) => {
    expect(() => renderFrames(fixture(), "sprite", options as never)).toThrow();
  });
  test("aggregate prepared pixels reject before output allocation", () => {
    expect(() => renderFrames(fixture(), "sprite", { scale: 700 })).toThrow();
  });
  test("export images may exceed document sides without changing model dimensions", () => {
    const p = fixture();
    const s = p.sprites[0]!;
    s.width = 2048;
    s.height = 1;
    s.cels = [
      createCel({
        layerId: "ink",
        frameIndex: 0,
        x: 2047,
        buffer: createRgbaBuffer(1, 1, Uint8ClampedArray.from(red)),
      }),
    ];
    const f = renderFrames(p, "sprite", { frames: [0], scale: 2 })[0]!;
    expect([f.image.width, f.image.height, s.width, s.height]).toEqual([4096, 2, 2048, 1]);
    expect([...f.image.data.slice(4094 * 4, 4096 * 4)]).toEqual([...red, ...red]);
    expect([...f.image.data.slice((4096 + 4094) * 4)]).toEqual([...red, ...red]);
  });
});

describe("sprite sheets and Aseprite metadata", () => {
  test.each([
    [
      "horizontal",
      {},
      [6, 1],
      [
        [0, 0],
        [2, 0],
        [4, 0],
      ],
      "R..BRB",
    ],
    [
      "vertical",
      {},
      [2, 3],
      [
        [0, 0],
        [0, 1],
        [0, 2],
      ],
      "R.\n.B\nRB",
    ],
    [
      "grid",
      { columns: 2 },
      [4, 2],
      [
        [0, 0],
        [2, 0],
        [0, 1],
      ],
      "R..B\nRB..",
    ],
    [
      "packed",
      {},
      [4, 2],
      [
        [0, 0],
        [2, 0],
        [0, 1],
      ],
      "R..B\nRB..",
    ],
  ] as const)("%s packs exact cells", (layout, extra, size, positions, golden) => {
    const result = exportSpriteSheet(fixture(), "sprite", { trim: true, layout, ...extra });
    expect([result.image.width, result.image.height]).toEqual(size);
    expect(ascii(result.image)).toBe(golden);
    expect(decodePng(result.png)).toEqual(result.image);
    const json = JSON.parse(result.json);
    expect(
      json.frames.map((f: { frame: { x: number; y: number } }) => [f.frame.x, f.frame.y]),
    ).toEqual(positions);
    expect(json.meta).toMatchObject({
      app: "Dottery",
      version: "1",
      image: "sheet.png",
      format: "RGBA8888",
      size: { w: size[0], h: size[1] },
      scale: "1",
    });
    expect(result).toEqual(
      exportSpriteSheet(fixture(), "sprite", { trim: true, layout, ...extra }),
    );
  });
  test("metadata excludes gutters/extrusion and supports a filename hash", () => {
    const result = exportSpriteSheet(fixture(), "sprite", {
      frames: [2, 0],
      trim: true,
      scale: 2,
      padding: 1,
      extrusion: 1,
      spacing: 3,
      metadata: "hash",
    });
    const json = JSON.parse(result.json);
    expect(Object.keys(json.frames)).toEqual(["frame-0000.png", "frame-0001.png"]);
    expect(json.frames["frame-0001.png"]).toEqual({
      frame: { x: 13, y: 2, w: 4, h: 2 },
      rotated: false,
      trimmed: true,
      spriteSourceSize: { x: 2, y: 2, w: 4, h: 2 },
      sourceSize: { w: 8, h: 6 },
      duration: 10,
    });
    expect([result.image.width, result.image.height]).toEqual([19, 6]);
  });
  test("by-tag rows expand cycles once and metadata stays forward", () => {
    const result = exportSpriteSheet(fixture(), "sprite", {
      layout: "by-tag",
      trim: true,
      spacing: 1,
    });
    const json = JSON.parse(result.json);
    expect([result.image.width, result.image.height]).toEqual([11, 3]);
    expect(json.frames.map((f: { duration: number }) => f.duration)).toEqual([
      10, 20, 30, 20, 30, 20,
    ]);
    expect(json.meta.frameTags).toEqual([
      { name: "walk", from: 0, to: 3, direction: "forward" },
      { name: "back", from: 4, to: 5, direction: "forward" },
    ]);
    const selected = JSON.parse(exportSpriteSheet(fixture(), "sprite", { tag: "back" }).json);
    expect(selected.meta.frameTags).toEqual([
      { name: "back", from: 0, to: 1, direction: "forward" },
    ]);
  });
  test("arbitrary orders split tag membership runs across unrelated frames", () => {
    const p = fixture();
    p.sprites[0]!.tags = [{ name: "pair", from: 0, to: 1, direction: "reverse", repeat: 0 }];
    expect(JSON.parse(exportSpriteSheet(p, "sprite").json).meta.frameTags).toEqual([
      { name: "pair", from: 0, to: 1, direction: "reverse" },
    ]);
    expect(
      JSON.parse(exportSpriteSheet(p, "sprite", { frames: [0, 2, 1] }).json).meta.frameTags,
    ).toEqual([
      { name: "pair", from: 0, to: 0, direction: "forward" },
      { name: "pair-2", from: 2, to: 2, direction: "forward" },
    ]);
  });
  test("explicit by-tag selections preserve requested order without repeating overlapping tags", () => {
    const result = exportSpriteSheet(fixture(), "sprite", { layout: "by-tag", frames: [2, 0, 1] });
    expect(JSON.parse(result.json).frames.map((f: { duration: number }) => f.duration)).toEqual([
      30, 10, 20,
    ]);
  });
  test.each([
    { layout: "grid" },
    { columns: 0 },
    { spacing: -1 },
    { layout: "wat" },
    { metadata: "wat" },
    { padding: 4096 },
    { spacing: 16384 },
  ])("rejects invalid/oversized sheet %j", (options) => {
    expect(() => exportSpriteSheet(fixture(), "sprite", options as never)).toThrow();
  });
});

describe("sheet slicing", () => {
  test("grid margins/spacing and rows-cols own exact source pixels", () => {
    const img = image([".......", ".RB.BR.", ".......", ".BR.RB.", "......."]);
    const sliced = sliceImage(img, {
      mode: "grid",
      cellWidth: 2,
      cellHeight: 1,
      margin: 1,
      spacing: 1,
    });
    expect(sliced.map((s) => [s.x, s.y, s.width, s.height, ascii(s.image)])).toEqual([
      [1, 1, 2, 1, "RB"],
      [4, 1, 2, 1, "BR"],
      [1, 3, 2, 1, "BR"],
      [4, 3, 2, 1, "RB"],
    ]);
    sliced[0]!.image.data.fill(0);
    expect(ascii(img)).toBe(".......\n.RB.BR.\n.......\n.BR.RB.\n.......");
    expect(
      sliceImage(image(["RB", "BR"]), { mode: "rows-cols", rows: 2, columns: 1 }).map((s) =>
        ascii(s.image),
      ),
    ).toEqual(["RB", "BR"]);
  });
  test("auto uses positive alpha components with stable top/left bounds", () => {
    const img = image(["R..B", ".R.B", "....", "B..."]);
    expect(sliceImage(img, { mode: "auto" }).map((s) => [s.x, s.y, ascii(s.image)])).toEqual([
      [0, 0, "R"],
      [3, 0, "B\nB"],
      [1, 1, "R"],
      [0, 3, "B"],
    ]);
    expect(
      sliceImage(img, { mode: "auto", connectivity: 8 }).map((s) => [s.x, s.y, ascii(s.image)]),
    ).toEqual([
      [0, 0, "R.\n.R"],
      [3, 0, "B\nB"],
      [0, 3, "B"],
    ]);
    expect(sliceImage(image([".."]), { mode: "auto" })).toEqual([]);
  });
  test.each([
    { mode: "grid", cellWidth: 2, cellHeight: 2 },
    { mode: "rows-cols", rows: 2, columns: 2 },
    { mode: "grid", cellWidth: 0, cellHeight: 1 },
    { mode: "auto", connectivity: 6 },
    { mode: "auto", extra: true },
    null,
    [],
  ])("rejects invalid slicing %j", (options) => {
    expect(() => sliceImage(image(["RRR"]), options as never)).toThrow();
  });
  test("validates transport geometry and canonical base64 without widening cel schemas", () => {
    expect(serializeRasterImage(image(["R"]))).toEqual({
      width: 1,
      height: 1,
      encoding: "base64",
      data: "/wAA/w==",
    });
    expect(() =>
      sliceImage({ width: 1, height: 1, data: new Uint8ClampedArray(3) }, { mode: "auto" }),
    ).toThrow();
    expect(() =>
      sliceImage(image(["R".repeat(4097)]), { mode: "grid", cellWidth: 1, cellHeight: 1 }),
    ).toThrow();
  });
  // Two 22 MB base64 validations, including under V8 coverage; this is a size test.
  test("serialized RasterImage accepts planes larger than the16MiB document buffer cap", {
    timeout: 20000,
  }, () => {
    const width = 4096;
    const height = 1025;
    const data = `${"A".repeat(Math.ceil((width * height * 4) / 3) * 4 - 1)}=`;
    expect(
      serializedRasterImageSchema.safeParse({ width, height, encoding: "base64", data }).success,
    ).toBe(true);
    expect(
      serializedRasterImageSchema.safeParse({
        width,
        height,
        encoding: "base64",
        data: `${data.slice(0, -2)}B=`,
      }).success,
    ).toBe(false);
  });
  test("auto bounds retain hidden channels and treat alpha1 as visible", () => {
    const img = {
      width: 2,
      height: 2,
      data: Uint8ClampedArray.from([255, 0, 0, 1, 0, 0, 255, 255, 19, 27, 38, 0, 255, 0, 0, 255]),
    };
    const slices = sliceImage(img, { mode: "auto" });
    expect(slices).toHaveLength(1);
    expect(slices[0]!.image).toEqual(img);
  });
  test("transport rejects shared bytes, extra properties and oversized pixel counts", () => {
    for (const img of [
      { width: 1, height: 1, data: new Uint8ClampedArray(new SharedArrayBuffer(4)) },
      { ...image(["R"]), extra: true },
      { width: 16384, height: 1025, data: new Uint8ClampedArray(4) },
      { width: 0, height: 1, data: new Uint8ClampedArray(0) },
    ])
      expect(() => serializeRasterImage(img)).toThrow();
  });
  test("auto rejects excessive component counts and overlapping aggregate crop bytes", () => {
    const countImage: RasterImage = {
      width: 130,
      height: 130,
      data: new Uint8ClampedArray(130 * 130 * 4),
    };
    for (let y = 0; y < 130; y += 2)
      for (let x = 0; x < 130; x += 2) countImage.data[(y * 130 + x) * 4 + 3] = 1;
    expect(() => sliceImage(countImage, { mode: "auto" })).toThrow(/4096/);
    const nested: RasterImage = {
      width: 2048,
      height: 2048,
      data: new Uint8ClampedArray(2048 * 2048 * 4),
    };
    for (let ring = 0; ring < 5; ring++) {
      const start = ring * 2;
      const end = 2047 - start;
      for (let i = start; i <= end; i++)
        for (const [x, y] of [
          [i, start],
          [i, end],
          [start, i],
          [end, i],
        ])
          nested.data[(y! * 2048 + x!) * 4 + 3] = 1;
    }
    expect(() => sliceImage(nested, { mode: "auto" })).toThrow(/aggregate/);
  });
});
