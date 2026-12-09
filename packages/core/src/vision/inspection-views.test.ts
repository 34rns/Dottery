import { describe, expect, it } from "vitest";
import { decodePng, encodePng, type RasterImage } from "../formats/png.js";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import type { Palette, RgbaBuffer } from "../model/schemas.js";
import type { Rect } from "../raster/internal.js";
import { type InspectionSheet, renderInspectionSheet } from "./inspection-sheet.js";
import {
  contextBackgroundIds,
  inspectionViewIds,
  paletteIndexColor,
  renderInContext,
  renderViews,
  renderZoomCropRegions,
  renderZoomCrops,
} from "./inspection-views.js";

const black = [0, 0, 0, 255];
const clear = [0, 0, 0, 0];
const red = [255, 0, 0, 255];
const blue = [0, 0, 255, 128];
const hidden = [11, 12, 13, 0];

function raster(width: number, height: number, ...pixels: number[][]): RasterImage {
  return { width, height, data: new Uint8ClampedArray(pixels.flat()) };
}

function buffer(width: number, height: number, ...pixels: number[][]): RgbaBuffer {
  return createRgbaBuffer(width, height, new Uint8ClampedArray(pixels.flat()));
}

function pixel(image: RasterImage, x: number, y: number): number[] {
  const offset = (y * image.width + x) * 4;
  return Array.from(image.data.subarray(offset, offset + 4));
}

function pixels(sheet: InspectionSheet, tileIndex: number): number[][] {
  const rect = sheet.tiles[tileIndex]?.contentRect;
  if (!rect) throw new Error(`Missing inspection tile ${tileIndex}`);
  return Array.from({ length: rect.height * rect.width }, (_, index) =>
    pixel(sheet.image, rect.x + (index % rect.width), rect.y + Math.floor(index / rect.width)),
  );
}

function ink(image: RasterImage, x: number, y: number, width: number): string[] {
  return Array.from({ length: 5 }, (_, row) =>
    Array.from({ length: width }, (_, column) =>
      pixel(image, x + column, y + row)[0] === 0 ? "#" : ".",
    ).join(""),
  );
}

describe("inspection sheet", () => {
  it("reserves real bitmap label space for 1px art and preserves hidden RGBA through PNG", () => {
    const source = raster(1, 1, hidden);
    const sheet = renderInspectionSheet([
      { label: "A1", image: source, scale: 1 },
      { label: "B2", image: raster(1, 1, blue), scale: 2 },
    ]);
    expect(sheet.tiles.map(({ label, scale }) => [label, scale])).toEqual([
      ["A1", 1],
      ["B2", 2],
    ]);
    const first = sheet.tiles[0]?.contentRect;
    const second = sheet.tiles[1]?.contentRect;
    expect(first).toMatchObject({ x: 0, width: 1, height: 1 });
    expect(second?.x).toBeGreaterThan(7);
    expect(ink(sheet.image, 0, 2, 7)).toEqual([
      ".#...#.",
      "#.#.##.",
      "###..#.",
      "#.#..#.",
      "#.#.###",
    ]);
    expect(pixels(sheet, 0)).toEqual([hidden]);
    expect(pixels(sheet, 1)).toEqual([blue, blue, blue, blue]);
    const png = encodePng(sheet.image);
    expect(png).toEqual(
      encodePng(
        renderInspectionSheet([
          { label: "A1", image: source, scale: 1 },
          { label: "B2", image: raster(1, 1, blue), scale: 2 },
        ]).image,
      ),
    );
    expect(decodePng(png)).toEqual(sheet.image);
    sheet.image.data.fill(0);
    expect(Array.from(source.data)).toEqual(hidden);
  });

  it("wraps cells to preserve requested 2× and only reduces scales that cannot fit", () => {
    const image = { width: 300, height: 220, data: new Uint8ClampedArray(300 * 220 * 4) };
    const cells = [
      { label: "FIRST", image, scale: 2 },
      { label: "SECOND", image, scale: 2 },
    ];
    const sheet = renderInspectionSheet(cells);
    expect(sheet.tiles.map(({ scale }) => scale)).toEqual([2, 2]);
    expect(sheet.tiles[1]?.contentRect.y).toBeGreaterThan(440);
    const capped = renderInspectionSheet([
      ...cells,
      { label: "LARGE", image, scale: Number.MAX_SAFE_INTEGER },
      { label: "SMALL", image: raster(1, 1, red), scale: 3 },
    ]);
    expect(capped.image.width).toBeLessThanOrEqual(1024);
    expect(capped.image.height).toBeLessThanOrEqual(1024);
    expect(capped.tiles.map(({ scale }) => scale)).toEqual([2, 2, 1, 3]);
  });

  it("keeps paired artwork at the largest shared integer scale when requested", () => {
    const image = { width: 300, height: 300, data: new Uint8ClampedArray(300 * 300 * 4) };
    const pair = ["Before", "After"].map((label) => ({ label, image, scale: 3 }));
    expect(renderInspectionSheet(pair).tiles.map(({ scale }) => scale)).toEqual([2, 1]);
    const shared = renderInspectionSheet(pair, { uniformScale: true });
    expect(shared.tiles.map(({ scale }) => scale)).toEqual([1, 1]);
    expect(shared.tiles.map(({ contentRect }) => [contentRect.width, contentRect.height])).toEqual([
      [300, 300],
      [300, 300],
    ]);
    const tiny = raster(1, 1, red);
    expect(
      renderInspectionSheet(
        [
          { label: "A", image: tiny, scale: 7 },
          { label: "B", image: tiny, scale: 3 },
        ],
        { uniformScale: true },
      ).tiles.map(({ scale }) => scale),
    ).toEqual([3, 3]);
  });

  it("uses ordered columns if a tall narrow cell can only fit beside stacked cells", () => {
    const tall = { width: 400, height: 900, data: new Uint8ClampedArray(400 * 900 * 4) };
    const short = { width: 300, height: 440, data: new Uint8ClampedArray(300 * 440 * 4) };
    const sheet = renderInspectionSheet([
      { label: "TALL", image: tall, scale: 1 },
      ...Array.from({ length: 4 }, (_, index) => ({
        label: String(index),
        image: short,
        scale: 1,
      })),
    ]);
    expect(sheet.tiles.map(({ label }) => label)).toEqual(["TALL", "0", "1", "2", "3"]);
    expect(sheet.tiles[1]?.contentRect.x).toBeGreaterThan(400);
    expect(sheet.tiles[2]?.contentRect.y).toBeGreaterThan(440);
    expect(sheet.image.width * sheet.image.height).toBeLessThanOrEqual(1_048_576);
  });

  it("rejects an unfittable labeled sheet at 1× and validates runtime cells", () => {
    const large = { width: 700, height: 600, data: new Uint8ClampedArray(700 * 600 * 4) };
    expect(() =>
      renderInspectionSheet([
        { label: "ONE", image: large },
        { label: "TWO", image: large },
      ]),
    ).toThrow(/1x.*smaller|1x.*fewer/i);
    expect(() => renderInspectionSheet([])).toThrow();
    expect(() => renderInspectionSheet([{ label: " ", image: large }])).toThrow();
    expect(() => renderInspectionSheet([{ label: "A", image: large, scale: 1.5 }])).toThrow();
    expect(() => renderInspectionSheet([{ label: "A", image: raster(2, 1, red) }])).toThrow();
  });
});

describe("static inspection views", () => {
  it("renders exact color, silhouette, Rec.709 gray, alpha, and horizontally mirrored pixels", () => {
    const sheet = renderViews(buffer(3, 1, red, blue, hidden), {
      views: ["color", "silhouette", "grayscale", "alpha", "mirrored"],
      scales: [1],
    });
    expect(sheet.tiles.map(({ label }) => label)).toEqual([
      "color",
      "silhouette",
      "grayscale",
      "alpha",
      "mirrored",
    ]);
    expect(pixels(sheet, 0)).toEqual([red, blue, hidden]);
    expect(pixels(sheet, 1)).toEqual([black, black, clear]);
    expect(pixels(sheet, 2)).toEqual([[54, 54, 54, 255], [18, 18, 18, 128], clear]);
    expect(pixels(sheet, 3)).toEqual([[255, 255, 255, 255], [128, 128, 128, 255], black]);
    expect(pixels(sheet, 4)).toEqual([hidden, blue, red]);
  });

  it("preserves request order including repeated views and scales", () => {
    const sheet = renderViews(buffer(1, 1, red), {
      views: ["color", "alpha", "color"],
      scales: [2, 1, 2],
    });
    expect(sheet.tiles.map(({ label, scale }) => [label, scale])).toEqual([
      ["color", 2],
      ["color", 1],
      ["color", 2],
      ["alpha", 2],
      ["alpha", 1],
      ["alpha", 2],
      ["color", 2],
      ["color", 1],
      ["color", 2],
    ]);
  });

  it("separates duplicate stored indices and maps visible RGBA to its first exact palette entry", () => {
    const palette: Palette = {
      id: "fixture",
      name: "Fixture",
      colors: [
        { r: 80, g: 80, b: 80, a: 0 },
        { r: 255, g: 0, b: 0, a: 255 },
        { r: 255, g: 0, b: 0, a: 255, name: "Duplicate" },
        { r: 0, g: 0, b: 255, a: 128 },
      ],
    };
    const indexed = createIndexedBuffer(4, 1, Uint8Array.of(0, 1, 2, 3));
    const raw = renderViews(indexed, { views: ["palette-index", "color"], scales: [1], palette });
    const indices = Array.from({ length: 4 }, (_, index) =>
      Object.values(paletteIndexColor(index)),
    );
    expect(
      new Set(Array.from({ length: 256 }, (_, index) => JSON.stringify(paletteIndexColor(index))))
        .size,
    ).toBe(256);
    expect(pixels(raw, 0)).toEqual(indices);
    expect(pixels(raw, 1)).toEqual([clear, red, red, blue]);
    expect(pixels(renderViews(indexed, { views: ["palette-index"], scales: [1] }), 0)).toEqual(
      indices,
    );

    const composite = renderViews(buffer(5, 1, red, blue, [0, 0, 255, 255], hidden, black), {
      views: ["palette-index"],
      scales: [1],
      palette: { ...palette, colors: [{ r: 0, g: 0, b: 0, a: 255 }, ...palette.colors.slice(1)] },
    });
    expect(pixels(composite, 0)).toEqual([
      indices[1],
      indices[3],
      [255, 0, 255, 255],
      clear,
      indices[0],
    ]);
  });

  it("keeps only alpha boundaries in the outline and detects interior exact color edges", () => {
    const source = buffer(3, 3, red, red, red, red, blue, red, red, red, red);
    const sheet = renderViews(source, { views: ["outline", "edges"], scales: [1] });
    expect(pixels(sheet, 0)).toEqual([red, red, red, red, clear, red, red, red, red]);
    expect(pixels(sheet, 1)).toEqual(Array(9).fill([214, 45, 96, 255]));
    const solid = buffer(3, 3, ...Array(9).fill(red));
    expect(pixels(renderViews(solid, { views: ["edges"], scales: [1] }), 0)[4]).toEqual(clear);
  });

  it("assigns separate cluster colors across diagonal, color and alpha boundaries", () => {
    const source = buffer(3, 3, red, hidden, red, clear, red, [255, 0, 0, 128], clear, red, blue);
    const sheet = renderViews(source, {
      views: ["clusters"],
      scales: [1],
    });
    const colors = pixels(sheet, 0);
    expect(colors).toEqual([
      colors[0],
      clear,
      colors[2],
      clear,
      colors[4],
      colors[5],
      clear,
      colors[4],
      colors[8],
    ]);
    const clusters = [colors[0], colors[2], colors[4], colors[5], colors[8]];
    expect(new Set(clusters.map((color) => JSON.stringify(color))).size).toBe(5);
    expect(clusters.map((color) => color?.[3])).toEqual([255, 255, 255, 255, 255]);
  });

  it("compares exact hidden and alpha bytes and highlights size presence at a shared top left", () => {
    const sheet = renderViews(buffer(3, 1, hidden, blue, clear), {
      views: ["diff"],
      scales: [1],
      comparison: raster(2, 2, [11, 12, 14, 0], [0, 0, 255, 255], clear, clear),
    });
    expect(sheet.tiles[0]?.contentRect).toMatchObject({ width: 3, height: 2 });
    expect(pixels(sheet, 0)).toEqual([
      [255, 223, 32, 255],
      [255, 112, 32, 255],
      [42, 216, 128, 255],
      [92, 124, 255, 255],
      [92, 124, 255, 255],
      clear,
    ]);
    expect(
      pixels(
        renderViews(buffer(1, 1, hidden), {
          views: ["diff"],
          scales: [1],
          comparison: raster(1, 1, hidden),
        }),
        0,
      ),
    ).toEqual([clear]);
  });

  it("diffs only saved coverage when a cropped baseline has transparent padding", () => {
    const source = buffer(4, 2, red, clear, clear, clear, hidden, clear, clear, red);
    const added = [42, 216, 128, 255];
    const result = renderViews(source, {
      views: ["diff"],
      scales: [1],
      comparison: raster(3, 2, red, clear, clear, [11, 12, 14, 0], clear, red),
      comparisonCoverage: { x: -3, y: 1, width: 5, height: 2 },
    });
    expect(pixels(result, 0)).toEqual([
      added,
      added,
      added,
      added,
      [255, 223, 32, 255],
      clear,
      added,
      added,
    ]);
  });

  it("intersects declared comparison coverage with the actual baseline raster", () => {
    const result = renderViews(buffer(3, 1, clear, clear, clear), {
      views: ["diff"],
      scales: [1],
      comparison: raster(2, 1, clear, clear),
      comparisonCoverage: { x: 0, y: 0, width: 8, height: 8 },
    });
    expect(pixels(result, 0)).toEqual([clear, clear, [42, 216, 128, 255]]);
    const other = renderViews(buffer(1, 1, clear), {
      views: ["diff"],
      scales: [1],
      comparison: raster(3, 1, clear, clear, red),
      comparisonCoverage: { x: 0, y: 0, width: 2, height: 1 },
    });
    expect(pixels(other, 0)).toEqual([clear, [92, 124, 255, 255], clear]);
  });

  it("rejects invalid views, scales, missing diff data and over-cap tile requests", () => {
    const source = buffer(1, 1, red);
    expect(() => renderViews(source, { views: ["random" as "color"] })).toThrow();
    expect(() => renderViews(source, { views: ["color"], scales: [] })).toThrow();
    expect(() =>
      renderViews(source, { views: ["color"], scales: [Number.POSITIVE_INFINITY] }),
    ).toThrow();
    expect(() => renderViews(source, { views: ["diff"] })).toThrow(/comparison/i);
    expect(() => renderViews(source, { views: inspectionViewIds, scales: [1, 2, 3, 4] })).toThrow(
      /tiles/i,
    );
    expect(() => renderViews(createIndexedBuffer(1, 1), { views: ["color"] })).toThrow(/palette/i);
    expect(() => paletteIndexColor(256)).toThrow();
  });
});

describe("context views", () => {
  it("keeps default 1×, 2× and 3× artwork crisp with background visible around it", () => {
    const sheet = renderInContext(raster(3, 1, [255, 0, 0, 128], hidden, red), ["dark"]);
    expect(sheet.tiles.map(({ label, scale }) => [label, scale])).toEqual([
      ["dark", 1],
      ["dark", 2],
      ["dark", 3],
    ]);
    expect(pixels(sheet, 0)).toEqual([[148, 24, 33, 255], [24, 29, 42, 255], red]);
    expect(pixels(sheet, 2).slice(6, 9)).toEqual([red, red, red]);
    const art = sheet.tiles[0]?.contentRect;
    if (!art) throw new Error("Missing context tile");
    expect(pixel(sheet.image, art.x - 1, art.y)).toEqual([24, 29, 42, 255]);
    expect(
      pixels(
        renderViews(buffer(3, 1, [255, 0, 0, 128], hidden, red), {
          views: ["color"],
          background: "dark",
          scales: [1],
        }),
        0,
      ),
    ).toEqual([[148, 24, 33, 255], [24, 29, 42, 255], red]);
  });

  it("renders distinct deterministic opaque patterns for all background IDs", () => {
    const source = { width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4) };
    const sheet = renderInContext(source, contextBackgroundIds, [1]);
    expect(sheet.tiles.map(({ label }) => label)).toEqual([
      "grass",
      "stone",
      "dark",
      "sky",
      "ui-panel",
    ]);
    const textures = sheet.tiles.map((_, index) => pixels(sheet, index));
    for (const texture of textures) {
      expect(new Set(texture.map((rgba) => rgba[3]))).toEqual(new Set([255]));
      expect(new Set(texture.map((rgba) => rgba.join())).size).toBeGreaterThan(1);
    }
    expect(new Set(textures.map((texture) => JSON.stringify(texture))).size).toBe(5);
    expect(encodePng(sheet.image)).toEqual(
      encodePng(renderInContext(source, contextBackgroundIds, [1]).image),
    );
    expect(() => renderInContext(source, ["new" as "grass"])).toThrow();
  });
});

describe("inspection zoom crops", () => {
  it("renders callback-provided regions with the same crop padding, labels and rulers", () => {
    const regions = [
      { x: -1, y: 0, width: 2, height: 1 },
      { x: 1, y: 0, width: 2, height: 1 },
    ];
    const calls: Rect[] = [];
    const lazy = renderZoomCropRegions(
      regions,
      (region) => {
        calls.push(region);
        return region.x === -1 ? raster(2, 1, clear, red) : raster(2, 1, blue, clear);
      },
      3,
    );
    expect(calls).toEqual(regions);
    expect(lazy).toEqual(renderZoomCrops(raster(2, 1, red, blue), regions, 3));
  });

  it("preflights every crop before fetching pixels and requires exact callback dimensions", () => {
    const region = { x: 1, y: 1, width: 1, height: 1 };
    let calls = 0;
    expect(() =>
      renderZoomCropRegions(
        [region, { ...region, width: 1024 }],
        () => {
          calls++;
          return raster(1, 1, red);
        },
        1,
      ),
    ).toThrow(/cannot fit at 1x/i);
    expect(calls).toBe(0);
    expect(() => renderZoomCropRegions([region], () => raster(2, 1, red, red), 1)).toThrow(
      /region.*dimensions|dimensions.*region/i,
    );
  });

  it("renders numeric rulers outside even a single 1× pixel", () => {
    const regions = [{ x: -1, y: 12, width: 1, height: 1 }];
    const source = raster(1, 1, red);
    const sheet = renderZoomCrops(source, regions, 1);
    expect(sheet.regions).toEqual(regions);
    expect(sheet.regions).not.toBe(regions);
    const art = sheet.tiles[0]?.contentRect;
    if (!art) throw new Error("Missing zoom tile");
    expect(ink(sheet.image, art.x, art.y - 7, 7)).toEqual([
      ".....#.",
      "....##.",
      "###..#.",
      ".....#.",
      "....###",
    ]);
    expect(ink(sheet.image, art.x - 9, art.y, 7)).toEqual([
      ".#..###",
      "##....#",
      ".#..###",
      ".#..#..",
      "###.###",
    ]);
    expect(pixel(sheet.image, art.x, art.y - 1)).toEqual(black);
    expect(pixel(sheet.image, art.x - 1, art.y)).toEqual(black);
    expect(pixels(sheet, 0)).toEqual([clear]);
  });

  it("maps every crop pixel to its signed source coordinates, with transparent padding", () => {
    const source = raster(2, 2, red, hidden, blue, clear);
    const sheet = renderZoomCrops(source, [{ x: -1, y: 1, width: 3, height: 2 }], 2);
    expect(sheet.tiles[0]?.contentRect).toMatchObject({ width: 6, height: 4 });
    expect(pixels(sheet, 0)).toEqual([
      clear,
      clear,
      blue,
      blue,
      clear,
      clear,
      clear,
      clear,
      blue,
      blue,
      clear,
      clear,
      clear,
      clear,
      clear,
      clear,
      clear,
      clear,
      clear,
      clear,
      clear,
      clear,
      clear,
      clear,
    ]);
  });

  it("auto-crops visible art with one pixel of context and ignores hidden RGB for bounds", () => {
    const source = raster(3, 1, hidden, clear, red);
    const sheet = renderZoomCrops(source, undefined, 1);
    expect(sheet.regions).toEqual([{ x: 1, y: -1, width: 3, height: 3 }]);
    expect(pixels(sheet, 0)).toEqual([clear, clear, clear, clear, red, clear, clear, clear, clear]);
    expect(renderZoomCrops(raster(1, 1, hidden), undefined, 1).regions).toEqual([
      { x: 0, y: 0, width: 1, height: 1 },
    ]);
  });

  it("anchors a wide sparse auto-crop to visible art when its center is empty", () => {
    const data = new Uint8ClampedArray(4096 * 4);
    data.set(red, 0);
    data.set(blue, data.length - 4);
    const sheet = renderZoomCrops({ width: 4096, height: 1, data }, undefined, 1);
    expect(sheet.regions).toEqual([{ x: -1, y: -1, width: 64, height: 3 }]);
    expect(pixels(sheet, 0).filter((rgba) => rgba[3] !== 0)).toEqual([red]);
  });

  it("validates signed integral bounded regions and rejects when rulers cannot fit at 1×", () => {
    const source = raster(1, 1, red);
    expect(() => renderZoomCrops(source, [])).toThrow();
    expect(() => renderZoomCrops(source, [{ x: 1.25, y: 0, width: 1, height: 1 }])).toThrow();
    expect(() => renderZoomCrops(source, [{ x: 0, y: 0, width: 0, height: 1 }])).toThrow();
    expect(() => renderZoomCrops(source, [{ x: -1_000_001, y: 0, width: 1, height: 1 }])).toThrow();
    expect(() => renderZoomCrops(source, [{ x: 0, y: 0, width: 1024, height: 1 }])).toThrow(/1x/i);
  });
});
