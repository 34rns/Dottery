import { describe, expect, it } from "vitest";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import type { Palette } from "../model/schemas.js";
import { toRgba } from "./index.js";

const palette: Palette = {
  id: "p",
  name: "Test",
  colors: [
    { r: 99, g: 88, b: 77, a: 0 },
    { r: 1, g: 2, b: 3, a: 128 },
    { r: 1, g: 2, b: 3, a: 128 },
  ],
};

describe("vision RGBA expansion", () => {
  it("expands indices with canonical zero and exact named palette bytes", () => {
    const buffer = createIndexedBuffer(3, 1, new Uint8Array([0, 2, 1]));
    expect(toRgba(buffer, palette)).toEqual({
      colorMode: "rgba",
      width: 3,
      height: 1,
      data: new Uint8ClampedArray([0, 0, 0, 0, 1, 2, 3, 128, 1, 2, 3, 128]),
    });
    expect(Array.from(buffer.data)).toEqual([0, 2, 1]);
  });

  it("returns an independent exact RGBA copy including hidden RGB", () => {
    const buffer = createRgbaBuffer(1, 1, new Uint8ClampedArray([9, 8, 7, 0]));
    const copy = toRgba(buffer);
    expect(Array.from(copy.data)).toEqual([9, 8, 7, 0]);
    copy.data[0] = 0;
    expect(buffer.data[0]).toBe(9);
  });

  it("requires a valid indexed palette and rejects missing indices", () => {
    const buffer = createIndexedBuffer(1, 1, new Uint8Array([2]));
    expect(() => toRgba(buffer)).toThrow(/palette/i);
    expect(() => toRgba(buffer, { ...palette, colors: palette.colors.slice(0, 2) })).toThrow();
    expect(() => toRgba(buffer, { ...palette, colors: [{ r: 0, g: 0, b: 0, a: 255 }] })).toThrow();
    expect(() =>
      toRgba(buffer, {
        ...palette,
        colors: [
          { r: 0, g: 0, b: 0, a: 0 },
          { r: 256, g: 0, b: 0, a: 255 },
        ],
      }),
    ).toThrow();
  });
});
