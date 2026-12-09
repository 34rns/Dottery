import { describe, expect, it } from "vitest";
import { createIndexedBuffer, createPalette, createRgbaBuffer } from "../model/factories.js";
import type { RGBA, StyleBible } from "../model/schemas.js";
import { colorReport } from "./inspection-colors.js";

const clear = { r: 0, g: 0, b: 0, a: 0 };
const hidden = { r: 12, g: 30, b: 4, a: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const redNeighbor = { r: 254, g: 0, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 128 };
const green = { r: 0, g: 255, b: 0, a: 255 };

const bytes = ({ r, g, b, a }: RGBA) => [r, g, b, a];
const rgba = (colors: RGBA[]) =>
  createRgbaBuffer(colors.length, 1, new Uint8ClampedArray(colors.flatMap(bytes)));
const swatch = (color: RGBA) => Array<number[]>(12).fill(bytes(color)).flat();

describe("color inspection", () => {
  it("counts alpha-zero RGBA by exact bytes and matches palette usage without quantization", () => {
    const palette = createPalette({ colors: [clear, red, { ...red, name: "Reuse" }, green] });
    const source = rgba([red, hidden, redNeighbor, red, clear, blue]);
    const result = colorReport(source, palette);
    expect(result.totalPixels).toBe(6);
    expect(result.transparentPixels).toBe(2);
    expect(result.histogram).toEqual([
      { color: clear, count: 1 },
      { color: blue, count: 1 },
      { color: hidden, count: 1 },
      { color: redNeighbor, count: 1 },
      { color: red, count: 2 },
    ]);
    expect(result.paletteUsage).toEqual([
      { index: 0, color: clear, count: 1 },
      { index: 1, color: red, count: 2 },
      { index: 2, color: red, count: 2 },
      { index: 3, color: green, count: 0 },
    ]);
    expect(result.nearDuplicates.map(({ first, second }) => [first.color, second.color])).toEqual([
      [redNeighbor, red],
    ]);
    expect(result.nearDuplicates[0]?.distance).toBeCloseTo(0.00000408, 7);
  });

  it("keeps duplicate indexed entries separate, including transparent raw indices", () => {
    const alsoTransparent = { r: 90, g: 100, b: 110, a: 0 };
    const palette = createPalette({
      colors: [hidden, red, { ...red, name: "Second red" }, green, alsoTransparent],
    });
    const source = createIndexedBuffer(6, 1, new Uint8Array([2, 1, 2, 0, 4, 0]));
    const result = colorReport(source, palette);
    const first = { index: 1, color: red, count: 1 };
    const second = { index: 2, color: red, count: 2 };
    const expected = [
      { index: 0, color: hidden, count: 2 },
      first,
      second,
      { index: 4, color: alsoTransparent, count: 1 },
    ];
    expect(result.transparentPixels).toBe(3);
    expect(result.histogram).toEqual(expected);
    expect(result.paletteUsage).toEqual([
      ...expected.slice(0, 3),
      { index: 3, color: green, count: 0 },
      expected[3],
    ]);
    expect(result.nearDuplicates).toEqual([{ first, second, distance: 0 }]);
    expect(result.swatchRows[0]?.swatches.map(({ index, count }) => [index, count])).toEqual([
      [1, 1],
      [2, 2],
    ]);
    expect(source.data).toEqual(new Uint8Array([2, 1, 2, 0, 4, 0]));
  });

  it("renders declared dark-to-light ramp rows and zero-use shades in declared row order", () => {
    const dark = { r: 16, g: 18, b: 20, a: 255 };
    const light = { r: 210, g: 220, b: 230, a: 128 };
    const bible: StyleBible = {
      id: "style",
      name: "Style",
      palette: [blue, light, dark, red, green],
      ramps: [
        [red, green],
        [dark, light],
      ],
    };
    const palette = createPalette({ colors: [clear, red, red, dark, blue] });
    const source = createIndexedBuffer(5, 1, new Uint8Array([1, 1, 2, 3, 4]));
    const result = colorReport(source, palette, bible);
    expect(result.swatchRows).toEqual([
      {
        ramp: 0,
        swatches: [
          { color: red, count: 3, rect: { x: 0, y: 0, width: 12, height: 12 } },
          { color: green, count: 0, rect: { x: 13, y: 0, width: 12, height: 12 } },
        ],
      },
      {
        ramp: 1,
        swatches: [
          { color: dark, count: 1, rect: { x: 0, y: 13, width: 12, height: 12 } },
          { color: light, count: 0, rect: { x: 13, y: 13, width: 12, height: 12 } },
        ],
      },
    ]);
    expect(result.image).toEqual({
      width: 25,
      height: 25,
      data: new Uint8ClampedArray([
        ...Array(12)
          .fill([...swatch(red), ...bytes(clear), ...swatch(green)])
          .flat(),
        ...Array(25).fill(bytes(clear)).flat(),
        ...Array(12)
          .fill([...swatch(dark), ...bytes(clear), ...swatch(light)])
          .flat(),
      ]),
    });
  });

  it("sorts observed visible swatches by luma and keeps exact alpha in the fallback raster", () => {
    const result = colorReport(rgba([green, red, hidden, blue]));
    expect(result.swatchRows).toEqual([
      {
        ramp: null,
        swatches: [
          { color: blue, count: 1, rect: { x: 0, y: 0, width: 12, height: 12 } },
          { color: red, count: 1, rect: { x: 13, y: 0, width: 12, height: 12 } },
          { color: green, count: 1, rect: { x: 26, y: 0, width: 12, height: 12 } },
        ],
      },
    ]);
    expect(result.image).toEqual({
      width: 38,
      height: 12,
      data: new Uint8ClampedArray(
        Array(12)
          .fill([
            ...swatch(blue),
            ...bytes(clear),
            ...swatch(red),
            ...bytes(clear),
            ...swatch(green),
          ])
          .flat(),
      ),
    });
    const transparent = colorReport(rgba([hidden]));
    expect(transparent.swatchRows).toEqual([]);
    expect(transparent.image).toEqual({ width: 1, height: 1, data: new Uint8ClampedArray(4) });
  });

  it("bounds reported pairs and swatches while keeping the admitted histogram complete", () => {
    const closeColors = Array.from({ length: 20 }, (_, index) => ({
      r: 120 + (index % 5),
      g: 120 + Math.floor(index / 5),
      b: 120,
      a: 255,
    }));
    const pairs = colorReport(rgba(closeColors));
    expect(pairs.nearDuplicates).toHaveLength(128);
    expect(pairs.nearDuplicatesTruncated).toBe(true);
    expect(pairs.nearDuplicateColorsCompared).toBe(20);
    expect(pairs.nearDuplicates).toEqual(
      colorReport(rgba([...closeColors].reverse())).nearDuplicates,
    );

    const many = Array.from({ length: 260 }, (_, index) => ({
      r: index >> 8,
      g: index % 256,
      b: 255,
      a: 255,
    }));
    const mostUsed = { r: 1, g: 3, b: 255, a: 255 };
    const result = colorReport(rgba([...many, mostUsed]));
    expect(result.histogram).toHaveLength(260);
    expect(result.histogram.at(-1)).toEqual({ color: mostUsed, count: 2 });
    expect(result.nearDuplicateColorsCompared).toBe(256);
    expect(result.nearDuplicatesTruncated).toBe(true);
    const swatches = result.swatchRows.flatMap((row) => row.swatches);
    expect(swatches).toHaveLength(256);
    expect(swatches).toContainEqual(expect.objectContaining({ color: mostUsed, count: 2 }));
    expect(result.swatchesTruncated).toBe(true);
    expect([result.image.width, result.image.height]).toEqual([207, 207]);
  });

  it("rejects invalid indices, missing indexed palettes, and colors beyond the exact histogram cap", () => {
    const indexed = createIndexedBuffer(1, 1, Uint8Array.of(1));
    expect(() => colorReport(indexed)).toThrow(/palette/i);
    expect(() => colorReport(indexed, createPalette({ colors: [red, green] }))).toThrow(/zero/i);
    expect(() => colorReport(indexed, createPalette({ colors: [clear] }))).toThrow(/index/i);
    const colors = Array.from({ length: 4160 }, (_, index) => [index >> 8, index % 256, 0, 255]);
    const source = createRgbaBuffer(65, 64, new Uint8ClampedArray(colors.flat()));
    expect(() => colorReport(source)).toThrow(/4096.*color/i);
  });
});
