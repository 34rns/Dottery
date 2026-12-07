import { describe, expect, it } from "vitest";
import { colorDistance } from "../color/index.js";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import type { Palette, RGBA } from "../model/schemas.js";
import { extractPalette, indexedToRgba, quantize, remapIndexed, rgbaToIndexed } from "./index.js";

const zero = { r: 0, g: 0, b: 0, a: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 128 };
const black = { r: 0, g: 0, b: 0, a: 255 };
const white = { r: 255, g: 255, b: 255, a: 255 };
const palette: Palette = {
  id: "test",
  name: "Test",
  colors: [zero, { ...red, name: "Red" }, { ...blue, name: "Blue" }],
};
const rgba = (...colors: RGBA[]) =>
  createRgbaBuffer(
    colors.length,
    1,
    new Uint8ClampedArray(colors.flatMap((c) => [c.r, c.g, c.b, c.a])),
  );

describe("indexed conversion", () => {
  it("round trips labeled colors and partial alpha while normalizing hidden transparent RGB", () => {
    const source = rgba(red, blue, { r: 99, g: 88, b: 77, a: 0 });
    const before = [...source.data];
    const indexed = rgbaToIndexed(source, palette);
    expect([...indexed.data]).toEqual([1, 2, 0]);
    expect([...indexedToRgba(indexed, palette).data]).toEqual([
      255, 0, 0, 255, 0, 0, 255, 128, 0, 0, 0, 0,
    ]);
    expect([...source.data]).toEqual(before);
    expect(indexed.data.buffer).not.toBe(source.data.buffer);
    expect(palette.colors[1]?.name).toBe("Red");
  });

  it("keeps positive alpha visible and resolves duplicate-color ties to the first valid index", () => {
    const colors = [zero, { r: 255, g: 0, b: 0, a: 0 }, red, red];
    expect([...rgbaToIndexed(rgba({ ...red, a: 1 }), { ...palette, colors }).data]).toEqual([2]);
    expect(() => rgbaToIndexed(rgba(red), { ...palette, colors: [zero] })).toThrow();
    expect([...rgbaToIndexed(rgba(zero), { ...palette, colors: [zero] }).data]).toEqual([0]);
  });

  it("validates palette bytes, zero, buffers, options and every decoded index", () => {
    expect(() => rgbaToIndexed(rgba(red), { ...palette, colors: [red, blue] })).toThrow();
    expect(() =>
      rgbaToIndexed(rgba(red), { ...palette, colors: [zero, { ...red, r: 256 }] }),
    ).toThrow();
    expect(() => rgbaToIndexed({ ...rgba(red), width: 2 }, palette)).toThrow();
    expect(() => rgbaToIndexed(rgba(red), palette, { dither: 1 } as never)).toThrow();
    expect(() => rgbaToIndexed(rgba(red), palette, { extra: true } as never)).toThrow();
    expect(() => rgbaToIndexed(rgba(red), palette, null as never)).toThrow();
    expect(() =>
      indexedToRgba(createIndexedBuffer(2, 1, new Uint8Array([1, 3])), palette),
    ).toThrow();
    expect(() => indexedToRgba(createIndexedBuffer(1, 1), { ...palette, colors: [red] })).toThrow();
  });

  it("uses the shared OKLab-plus-alpha metric across all positive-alpha candidates", () => {
    const colors = [zero, { ...black, name: "Black" }, { ...white, name: "White" }, red, blue];
    const source = rgba({ r: 31, g: 211, b: 142, a: 37 }, { r: 179, g: 128, b: 3, a: 199 });
    const result = rgbaToIndexed(source, { ...palette, colors });
    for (let i = 0; i < source.width; i++) {
      const offset = i * 4;
      const color = {
        r: source.data[offset] as number,
        g: source.data[offset + 1] as number,
        b: source.data[offset + 2] as number,
        a: source.data[offset + 3] as number,
      };
      const selected = colors[result.data[i] as number] as RGBA;
      const selectedDistance = colorDistance(color, {
        r: selected.r,
        g: selected.g,
        b: selected.b,
        a: selected.a,
      });
      for (const candidate of colors.slice(1)) {
        const { r, g, b, a } = candidate;
        expect(selectedDistance).toBeLessThanOrEqual(colorDistance(color, { r, g, b, a }));
      }
    }
  });

  it("supports the maximum byte index and decodes owned output without palette aliases", () => {
    const full = {
      ...palette,
      colors: [zero, ...Array.from({ length: 254 }, () => ({ ...red })), blue],
    };
    const source = createIndexedBuffer(2, 1, new Uint8Array([0, 255]));
    const decoded = indexedToRgba(source, full);
    expect([...decoded.data]).toEqual([0, 0, 0, 0, 0, 0, 255, 128]);
    decoded.data[7] = 0;
    expect(full.colors[255]?.a).toBe(128);
    expect([...source.data]).toEqual([0, 255]);
    expect([...rgbaToIndexed(rgba(blue), full).data]).toEqual([255]);
    expect([
      ...remapIndexed(
        source,
        Array.from({ length: 256 }, (_, i) => i),
      ).data,
    ]).toEqual([0, 255]);
  });

  it("remaps owned indices only through a complete byte map preserving zero", () => {
    const source = createIndexedBuffer(3, 1, new Uint8Array([0, 1, 2]));
    expect([...remapIndexed(source, [0, 2, 1]).data]).toEqual([0, 2, 1]);
    expect([...remapIndexed(source, [0, 0, 1]).data]).toEqual([0, 0, 1]);
    expect([...source.data]).toEqual([0, 1, 2]);
    for (const map of [[], [1, 2, 0], [0, 1], [0, -1, 2], [0, 1, 256], [0, 1, 1.5]]) {
      expect(() => remapIndexed(source, map)).toThrow();
    }
    expect(() => remapIndexed(source, new Array(257).fill(0))).toThrow();
    const sparse = new Array<number>(3);
    sparse[0] = 0;
    sparse[2] = 2;
    expect(() => remapIndexed(source, sparse)).toThrow();
  });
});

describe("palette extraction and quantization", () => {
  it("reserves zero and keeps exact first-seen colors when they fit", () => {
    const source = rgba(blue, red, blue, { ...red, a: 0 });
    expect(extractPalette(source, 3)).toEqual([zero, blue, red]);
    const result = quantize(source, 3);
    expect(result.colors).toEqual([zero, blue, red]);
    expect([...result.buffer.data]).toEqual([1, 2, 1, 0]);
    expect(quantize(source, 256).colors).toEqual([zero, blue, red]);
    (result.colors[1] as RGBA).r = 42;
    expect([...source.data]).toEqual([
      0, 0, 255, 128, 255, 0, 0, 255, 0, 0, 255, 128, 255, 0, 0, 0,
    ]);
  });

  it("guards a visible count-one request and handles transparent-only input", () => {
    expect(quantize(rgba({ ...red, a: 0 }), 1).colors).toEqual([zero]);
    expect([...quantize(rgba(zero, zero), 8).buffer.data]).toEqual([0, 0]);
    expect(() => quantize(rgba(red), 1)).toThrow();
    expect(() => extractPalette(rgba(red), 1)).toThrow();
    for (const count of [0, 257, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => quantize(rgba(red), count)).toThrow();
      expect(() => extractPalette(rgba(red), count)).toThrow();
    }
  });

  it("uses frequency-weighted OKLab representatives instead of an unweighted RGB average", () => {
    const result = quantize(rgba(black, black, black, white), 2);
    // Weighted OKLab L=.25 maps back to sRGB byte 34, not RGB average 64 or midpoint 128.
    expect(result.colors).toEqual([zero, { r: 34, g: 34, b: 34, a: 255 }]);
    expect([...result.buffer.data]).toEqual([1, 1, 1, 1]);
  });

  it("keeps opaque weighted means within normalized bounds despite floating point accumulation", () => {
    const source = rgba(...Array.from({ length: 9 }, (_, r) => ({ r, g: 0, b: 0, a: 255 })));
    const result = quantize(source, 2);
    expect(result.colors).toHaveLength(2);
    expect(result.colors[1]?.a).toBe(255);
    expect([...result.buffer.data]).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
  });

  it("fills the requested budget deterministically and never fabricates dither indices", () => {
    const source = rgba(black, white, red, blue, { r: 0, g: 255, b: 0, a: 255 }, zero);
    const before = [...source.data];
    const plain = quantize(source, 4);
    const dithered = quantize(source, 4, { dither: true });
    expect(plain.colors).toHaveLength(4);
    expect(extractPalette(source, 4)).toEqual(plain.colors);
    expect(quantize(source, 4)).toEqual(plain);
    expect(quantize(source, 4, { dither: true })).toEqual(dithered);
    expect(dithered.colors).toEqual(plain.colors);
    for (const index of dithered.buffer.data) expect(index).toBeLessThan(4);
    expect(dithered.buffer.data[5]).toBe(0);
    expect([...source.data]).toEqual(before);
  });

  it("keeps all requested representatives distinct even for nearby colors and partial alpha", () => {
    const source = rgba(
      ...Array.from({ length: 256 }, (_, i) => ({
        r: i % 8,
        g: Math.floor(i / 8) % 8,
        b: Math.floor(i / 64),
        a: (i % 2) + 1,
      })),
    );
    for (const count of [2, 7, 31, 255, 256]) {
      const result = quantize(source, count);
      expect(result.colors).toHaveLength(count);
      expect(
        new Set(result.colors.map((color) => `${color.r},${color.g},${color.b},${color.a}`)).size,
      ).toBe(count);
      for (const index of result.buffer.data) {
        expect(index).toBeGreaterThan(0);
        expect(index).toBeLessThan(count);
      }
    }
  });

  it("diffuses errors in OKLab in left-to-right Floyd–Steinberg order", () => {
    const gray = { r: 128, g: 128, b: 128, a: 255 };
    const source = rgba(gray, gray, gray, gray);
    const bw = { ...palette, colors: [zero, black, white] };
    expect([...rgbaToIndexed(source, bw).data]).toEqual([2, 2, 2, 2]);
    expect([...rgbaToIndexed(source, bw, { dither: true }).data]).toEqual([2, 1, 2, 2]);
    const vertical = createRgbaBuffer(1, 4, source.data);
    expect([...rgbaToIndexed(vertical, bw, { dither: true }).data]).toEqual([2, 1, 2, 2]);
    const square = createRgbaBuffer(2, 2, source.data);
    expect([...rgbaToIndexed(square, bw, { dither: true }).data]).toEqual([2, 1, 2, 2]);
  });

  it("does not diffuse into transparent pixels or map low-alpha pixels to zero", () => {
    const source = rgba({ ...red, a: 1 }, { ...white, a: 0 }, { ...blue, a: 1 });
    const result = rgbaToIndexed(
      source,
      { ...palette, colors: [zero, { ...red, a: 1 }, { ...blue, a: 1 }] },
      { dither: true },
    );
    expect([...result.data]).toEqual([1, 0, 2]);
  });
});

describe("deterministic work bounds", () => {
  it("bounds a high-color histogram without mutating input", () => {
    const data = new Uint8ClampedArray(512 * 129 * 4);
    for (let i = 0; i < data.length / 4; i++)
      data.set([Math.floor(i / 65_536), Math.floor(i / 256) % 256, i % 256, 255], i * 4);
    const source = createRgbaBuffer(512, 129, data);
    expect(() => quantize(source, 2)).toThrow(/65,536/);
    expect(() => extractPalette(source)).toThrow(/65,536/);
    expect(() => rgbaToIndexed(source, palette)).toThrow(/65,536/);
    expect(source.data).toEqual(data);
  });

  it("rejects excessive per-pixel dither comparisons but memoizes ordinary conversion", () => {
    const source = createRgbaBuffer(2048, 33);
    for (let i = 3; i < source.data.length; i += 4) source.data[i] = 255;
    const full = {
      ...palette,
      colors: [zero, ...Array.from({ length: 255 }, () => ({ ...black }))],
    };
    expect(() => rgbaToIndexed(source, full, { dither: true })).toThrow(/16,777,216/);
    const result = rgbaToIndexed(source, full);
    expect(result.data.every((index) => index === 1)).toBe(true);
    expect(source.data[3]).toBe(255);
  });
});
