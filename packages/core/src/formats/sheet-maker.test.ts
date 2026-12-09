/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the referenced outputs. */
import { strFromU8 } from "fflate";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { createCel, createProject } from "../model/factories.js";
import { createReferenceAsset } from "../model/reference.js";
import { serializeProject } from "../model/serialization.js";
import {
  createSheetMakerProject,
  decodePng,
  encodePng,
  prepareSheetMaker,
  type RasterImage,
  type SheetMakerOptions,
} from "./index.js";

const colors = {
  ".": [0, 0, 0, 0],
  R: [255, 0, 0, 255],
  B: [0, 0, 255, 255],
  G: [14, 200, 35, 127],
  H: [19, 27, 38, 0],
};

function raster(rows: string): RasterImage {
  const lines = rows.split("\n");
  return {
    width: lines[0]!.length,
    height: lines.length,
    data: Uint8ClampedArray.from(
      lines.flatMap((line) => [...line].flatMap((color) => colors[color as keyof typeof colors])),
    ),
  };
}

function fixture() {
  const project = createSheetMakerProject(["R.", "BR", ".B", "RR", "BB"].map(raster));
  const sprite = project.sprites[0]!;
  sprite.name = "Hero";
  for (const frame of sprite.frames) frame.durationMs = (frame.index + 1) * 35;
  sprite.tags = [
    { name: "Turn 左", from: 0, to: 2, direction: "pingpong", repeat: 3 },
    { name: "Back", from: 1, to: 2, direction: "reverse", repeat: 0 },
  ];
  return project;
}

const nonnegative = z.number().int().nonnegative();
const positive = z.number().int().positive();
const size = { width: positive, height: positive };
const frameRect = { x: nonnegative, y: nonnegative, ...size };
const sizedImage = {
  version: z.literal(1),
  image: z.string().endsWith(".png"),
  size: z.strictObject(size),
};
const godot = z.strictObject({
  ...sizedImage,
  frames: z.array(z.strictObject({ ...frameRect, durationMs: positive })).min(1),
  tags: z.array(
    z.strictObject({
      name: z.string().min(1),
      from: nonnegative,
      to: nonnegative,
      direction: z.enum(["forward", "reverse", "pingpong"]),
      repeat: nonnegative,
    }),
  ),
});
const xy = z.strictObject({ x: nonnegative, y: nonnegative });
const unity = z.strictObject({
  ...sizedImage,
  textureType: z.literal("Sprite (2D and UI)"),
  spriteMode: z.literal("Multiple"),
  filterMode: z.literal("Point (no filter)"),
  compression: z.literal("None"),
  pivot: z.strictObject({ x: z.literal(0.5), y: z.literal(0.5) }),
  slice: z.strictObject({
    pixelSize: z.strictObject({ x: positive, y: positive }),
    offset: xy,
    padding: xy,
  }),
  frames: z.array(z.strictObject(frameRect)).min(1),
});
const wh = { w: positive, h: positive };
const phaserRect = z.strictObject({ x: nonnegative, y: nonnegative, ...wh });
const phaser = z.strictObject({
  textures: z.tuple([
    z.strictObject({
      image: z.string().endsWith(".png"),
      format: z.literal("RGBA8888"),
      size: z.strictObject(wh),
      scale: z.literal(1),
      frames: z
        .array(
          z.strictObject({
            filename: z.string().regex(/^frame-\d{4}\.png$/),
            frame: phaserRect,
            rotated: z.literal(false),
            trimmed: z.literal(false),
            spriteSourceSize: phaserRect,
            sourceSize: z.strictObject(wh),
          }),
        )
        .min(1),
    }),
  ]),
});

describe("sheet maker pixels", () => {
  test.each([
    [
      "row",
      "R.BR.BRRBB",
      [
        [0, 0],
        [2, 0],
        [4, 0],
        [6, 0],
        [8, 0],
      ],
    ],
    [
      "grid",
      "R.BR.B\nRRBB..",
      [
        [0, 0],
        [2, 0],
        [4, 0],
        [0, 1],
        [2, 1],
      ],
    ],
    [
      "packed",
      "R.BR\n.BRR\nBB..",
      [
        [0, 0],
        [2, 0],
        [0, 1],
        [2, 1],
        [0, 2],
      ],
    ],
  ] as const)("%s preview and PNG use the same exact cells", (layout, golden, positions) => {
    const [sheet] = prepareSheetMaker(fixture(), "sheet", {
      format: "png",
      layout,
      columns: 3,
    }).sheets;
    expect(sheet!.files).toHaveLength(1);
    expect(sheet!.files[0]).toMatchObject({ filename: "hero.png", mime: "image/png" });
    expect(decodePng(sheet!.files[0]!.data)).toEqual(raster(golden));
    expect(sheet!.image).toEqual(raster(golden));
    expect(sheet!.frames).toEqual(positions.map(([x, y]) => ({ x, y, width: 2, height: 1 })));
  });

  test("replicates partial alpha and keeps padding outside the frame rectangles", () => {
    const project = createSheetMakerProject([raster("R"), raster("G")]);
    const [sheet] = prepareSheetMaker(project, "sheet", {
      format: "png",
      layout: "grid",
      padding: 1,
      scale: 2,
    }).sheets;
    expect(decodePng(sheet!.files[0]!.data)).toEqual(
      raster("........\n.RR..GG.\n.RR..GG.\n........"),
    );
    expect(sheet!.frames).toEqual([
      { x: 1, y: 1, width: 2, height: 2 },
      { x: 5, y: 1, width: 2, height: 2 },
    ]);
  });

  test("new frame projects keep natural owned bytes at a common top-left alignment", () => {
    const first = raster("RH");
    const second = raster("G\nB");
    const images = [first, second, first];
    const project = createSheetMakerProject(images);
    const sprite = project.sprites[0]!;
    expect(sprite).toMatchObject({ id: "sheet", width: 2, height: 2 });
    expect(sprite.frames).toEqual([0, 1, 2].map((index) => ({ index, durationMs: 100 })));
    expect(sprite.cels.map(({ x, y, buffer }) => [x, y, buffer])).toEqual(
      images.map((image) => [0, 0, { colorMode: "rgba", ...image }]),
    );
    const before = serializeProject(project);
    expect(serializeProject(createSheetMakerProject(images))).toBe(before);
    first.data.fill(0);
    expect(serializeProject(project)).toBe(before);
    const [sheet] = prepareSheetMaker(project, "sheet", {
      format: "png",
      layout: "row",
      perTag: true,
    }).sheets;
    expect(decodePng(sheet!.files[0]!.data)).toEqual(raster("R.G.R.\n..B..."));
  });

  test("exports the clipped art without visible guides or reference assets and leaves the project untouched", () => {
    const source = fixture();
    const sprite = source.sprites[0]!;
    const { assetId, asset } = createReferenceAsset(encodePng(raster("GG")), "image/png");
    const project = createProject({
      ...source,
      assets: { [assetId]: asset },
      sprites: [
        {
          ...sprite,
          layers: [...sprite.layers, { ...sprite.layers[0]!, id: "guide", isGuide: true }],
          cels: [
            { ...sprite.cels[0]!, x: -1 },
            ...sprite.cels.slice(1),
            createCel({
              layerId: "guide",
              frameIndex: 0,
              buffer: { colorMode: "rgba", ...raster("BB") },
            }),
          ],
          references: [
            {
              id: "overlay",
              name: "Reference",
              assetId,
              x: 0,
              y: 0,
              scale: 1,
              rotation: 0,
              flipH: false,
              flipV: false,
              opacity: 100,
              visible: true,
              locked: false,
              placement: "above",
              sourceInfo: { width: 2, height: 1, mime: "image/png", hash: assetId },
            },
          ],
        },
      ],
    });
    const before = serializeProject(project);
    const options = { format: "godot", layout: "row" } as const;
    const [sheet] = prepareSheetMaker(project, "sheet", options).sheets;
    expect(decodePng(sheet!.files[0]!.data)).toEqual(raster("..BR.BRRBB"));
    expect(godot.parse(JSON.parse(strFromU8(sheet!.files[1]!.data))).tags).toEqual(sprite.tags);
    expect(serializeProject(project)).toBe(before);
  });
});

describe("sheet maker engine files", () => {
  test("Godot records exact atlas regions and millisecond timing for each baked tag cycle", () => {
    const settings = { format: "godot", layout: "row", perTag: true } as const;
    const project = fixture();
    const { sheets } = prepareSheetMaker(project, "sheet", settings);
    expect(sheets.map(({ name }) => name)).toEqual(["hero-turn", "hero-back"]);
    expect(sheets.map((sheet) => decodePng(sheet.files[0]!.data))).toEqual([
      raster("R.BR.BBR"),
      raster(".BBR"),
    ]);
    expect(sheets[0]!.files[1]).toMatchObject({
      filename: "hero-turn.godot.json",
      mime: "application/json",
    });
    expect(sheets.map((sheet) => godot.parse(JSON.parse(strFromU8(sheet.files[1]!.data))))).toEqual(
      [
        {
          version: 1,
          image: "hero-turn.png",
          size: { width: 8, height: 1 },
          frames: [35, 70, 105, 70].map((durationMs, index) => ({
            x: index * 2,
            y: 0,
            width: 2,
            height: 1,
            durationMs,
          })),
          tags: [{ name: "Turn 左", from: 0, to: 3, direction: "forward", repeat: 3 }],
        },
        {
          version: 1,
          image: "hero-back.png",
          size: { width: 4, height: 1 },
          frames: [
            { x: 0, y: 0, width: 2, height: 1, durationMs: 105 },
            { x: 2, y: 0, width: 2, height: 1, durationMs: 70 },
          ],
          tags: [{ name: "Back", from: 0, to: 1, direction: "forward", repeat: 0 }],
        },
      ],
    );
    expect(prepareSheetMaker(project, "sheet", settings).sheets).toEqual(sheets);
  });

  test("Unity's grid settings reproduce the exact PNG content regions", () => {
    const [sheet] = prepareSheetMaker(fixture(), "sheet", {
      format: "unity",
      layout: "grid",
      columns: 3,
      padding: 1,
    }).sheets;
    expect(sheet!.files[1]).toMatchObject({
      filename: "hero.unity.json",
      mime: "application/json",
    });
    expect(unity.parse(JSON.parse(strFromU8(sheet!.files[1]!.data)))).toEqual({
      version: 1,
      image: "hero.png",
      size: { width: 12, height: 6 },
      textureType: "Sprite (2D and UI)",
      spriteMode: "Multiple",
      filterMode: "Point (no filter)",
      compression: "None",
      pivot: { x: 0.5, y: 0.5 },
      slice: { pixelSize: { x: 2, y: 1 }, offset: { x: 1, y: 1 }, padding: { x: 2, y: 2 } },
      frames: [
        { x: 1, y: 1, width: 2, height: 1 },
        { x: 5, y: 1, width: 2, height: 1 },
        { x: 9, y: 1, width: 2, height: 1 },
        { x: 1, y: 4, width: 2, height: 1 },
        { x: 5, y: 4, width: 2, height: 1 },
      ],
    });
  });

  test("Phaser emits Multi Atlas keys in sequence and uses scaled, unrotated frames", () => {
    const project = createSheetMakerProject([raster("R"), raster("B")]);
    const [sheet] = prepareSheetMaker(project, "sheet", {
      format: "phaser",
      layout: "row",
      scale: 2,
      padding: 1,
    }).sheets;
    expect(sheet!.files[1]).toMatchObject({
      filename: "sheet.phaser.json",
      mime: "application/json",
    });
    expect(phaser.parse(JSON.parse(strFromU8(sheet!.files[1]!.data)))).toEqual({
      textures: [
        {
          image: "sheet.png",
          format: "RGBA8888",
          size: { w: 8, h: 4 },
          scale: 1,
          frames: [1, 5].map((x, index) => ({
            filename: `frame-000${index}.png`,
            frame: { x, y: 1, w: 2, h: 2 },
            rotated: false,
            trimmed: false,
            spriteSourceSize: { x: 0, y: 0, w: 2, h: 2 },
            sourceSize: { w: 2, h: 2 },
          })),
        },
      ],
    });
  });

  test("GameMaker names a true strip and describes its padded cells", () => {
    const [sheet] = prepareSheetMaker(fixture(), "sheet", {
      format: "gamemaker",
      layout: "row",
      padding: 1,
    }).sheets;
    expect(sheet!.files.map(({ filename, mime }) => [filename, mime])).toEqual([
      ["hero_strip5.png", "image/png"],
      ["hero_strip5.gamemaker.txt", "text/plain"],
    ]);
    expect(strFromU8(sheet!.files[1]!.data)).toContain("5 equal cells of 4 x 3 px");
    expect(decodePng(sheet!.files[0]!.data).width).toBe(20);
  });

  test.each(["grid", "packed"] as const)("GameMaker labels %s as manual slicing", (layout) => {
    const [sheet] = prepareSheetMaker(fixture(), "sheet", {
      format: "gamemaker",
      layout,
      columns: 3,
    }).sheets;
    expect(sheet!.files[0]!.filename).toBe("hero.png");
    expect(strFromU8(sheet!.files[1]!.data)).toContain("Slice manually");
    expect(strFromU8(sheet!.files[1]!.data)).toContain("1: x=0 y=0 width=2 height=1 durationMs=35");
  });

  test("names are safe across platforms and do not collide after slugging", () => {
    const project = fixture();
    const sprite = project.sprites[0]!;
    sprite.name = "../COM¹";
    sprite.tags = ["../Walk", "wALK", "Walk-2", "🟣"].map((name) => ({
      name,
      from: 0,
      to: 0,
      repeat: 0,
      direction: "forward",
    }));
    expect(
      prepareSheetMaker(project, "sheet", { format: "png", layout: "row" }).sheets[0]!.files[0]!
        .filename,
    ).toBe("sprite-com1.png");
    expect(
      prepareSheetMaker(project, "sheet", {
        format: "png",
        layout: "row",
        perTag: true,
      }).sheets.map((sheet) => sheet.files[0]!.filename),
    ).toEqual([
      "sprite-com1-walk.png",
      "sprite-com1-walk-2.png",
      "sprite-com1-walk-2-2.png",
      "sprite-com1-tag.png",
    ]);
  });
});

describe("sheet maker limits", () => {
  test("rejects oversized aggregate pixels before preparing overlapping tag sheets", () => {
    expect(() =>
      prepareSheetMaker(fixture(), "sheet", {
        format: "png",
        layout: "grid",
        perTag: true,
        padding: 1000,
      }),
    ).toThrow(/Prepared sheet frames exceed aggregate 64 MiB/);
  });

  test("counts repeated ping-pong entries and caps the number of separate sheets", () => {
    const project = fixture();
    const sprite = project.sprites[0]!;
    sprite.tags = Array.from({ length: 129 }, (_, i) => ({ ...sprite.tags[0]!, name: `Tag ${i}` }));
    const settings = { format: "png", layout: "grid", perTag: true } as const;
    expect(() => prepareSheetMaker(project, "sheet", settings)).toThrow(/128 sheets/);
    sprite.frames = Array.from({ length: 2050 }, (_, index) => ({ index, durationMs: 100 }));
    sprite.tags = [{ name: "Large", from: 0, to: 2049, direction: "pingpong", repeat: 0 }];
    expect(() => prepareSheetMaker(project, "sheet", settings)).toThrow(/4096 frame/);
  });

  test.each([
    null,
    {},
    { layout: "horizontal", format: "png" },
    { layout: "row", format: "jpeg" },
    ...[{ scale: 1.25 }, { padding: -1 }, { columns: 0 }, { perTag: 1 }, { extra: true }].map(
      (extra) => ({ format: "png", layout: "row", ...extra }),
    ),
  ])("rejects invalid options %j", (options) => {
    const project = fixture();
    expect(() => prepareSheetMaker(project, "sheet", options as SheetMakerOptions)).toThrow();
  });

  test("rejects missing targets and invalid or oversized source rasters", () => {
    expect(() => prepareSheetMaker(fixture(), "missing", { format: "png", layout: "row" })).toThrow(
      /Sprite does not exist/,
    );
    expect(() => createSheetMakerProject([])).toThrow(/at least one/i);
    expect(() =>
      createSheetMakerProject([{ width: 1, height: 1, data: new Uint8ClampedArray(3) }]),
    ).toThrow(/RGBA bytes/);
    expect(() =>
      createSheetMakerProject([{ width: 2049, height: 1, data: new Uint8ClampedArray(2049 * 4) }]),
    ).toThrow(/2048/);
    const wide = { width: 2048, height: 1, data: new Uint8ClampedArray(2048 * 4) };
    const tall = { width: 1, height: 2048, data: new Uint8ClampedArray(2048 * 4) };
    expect(() => createSheetMakerProject([wide, tall, wide, tall, wide])).toThrow(
      /aggregate 64 MiB/,
    );
  });
});
