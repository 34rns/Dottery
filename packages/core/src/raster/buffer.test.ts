import { describe, expect, it } from "vitest";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import type { BlendMode, RgbaBuffer } from "../model/schemas.js";
import { fromAscii, toAscii } from "./ascii.js";
import { blit, composite } from "./blend.js";
import { clear, copyRegion, fillRect, getPixel, setPixel } from "./buffer.js";

const red = { r: 255, g: 0, b: 0, a: 255 };
const transparent = { r: 0, g: 0, b: 0, a: 0 };
const legend = { ".": 0, "#": 1, A: 2, B: 3, C: 4 };

describe("buffer primitives and ASCII fixtures", () => {
  it("round trips readable indexed and RGBA goldens without exposing mutable colors", () => {
    expect(toAscii(fromAscii(".#A\nBC.", legend), legend)).toBe(".#A\nBC.");
    const rgbaLegend = { ".": transparent, "#": red };
    const buffer = fromAscii(".#\n#.", rgbaLegend, "rgba");
    expect(toAscii(buffer, rgbaLegend)).toBe(".#\n#.");
    const color = getPixel(buffer, 1, 0);
    expect(color).toEqual(red);
    if (typeof color === "object") color.r = 0;
    expect(getPixel(buffer, 1, 0)).toEqual(red);
    expect(() => fromAscii("..\n.", legend)).toThrow();
    expect(() => fromAscii("?", legend)).toThrow();
    expect(() => toAscii(createIndexedBuffer(1, 1), { "#": 1 })).toThrow();
  });

  it("gets and replaces pixels bounds-safely, including a 1x1 canvas", () => {
    const buffer = createIndexedBuffer(1, 1);
    expect(setPixel(buffer, 0, 0, 1)).toEqual(new Set([0]));
    expect(toAscii(buffer, legend)).toBe("#");
    expect(setPixel(buffer, 0, 0, 1).size).toBe(0);
    expect(setPixel(buffer, -1, 0, 2).size).toBe(0);
    expect(getPixel(buffer, 1, 0)).toBeUndefined();
    expect(getPixel(buffer, 0, -1)).toBeUndefined();
    expect(() => setPixel(buffer, 0.5, 0, 1)).toThrow();
    expect(() => setPixel(buffer, 0, 0, red)).toThrow();
    expect(() => setPixel(createRgbaBuffer(1, 1), 0, 0, 1)).toThrow();
    expect(() => setPixel(buffer, 0, 0, 256)).toThrow();
    expect(toAscii(buffer, legend)).toBe("#");
  });

  it("clears and clips fills without row wrapping, returning only distinct changes", () => {
    const buffer = fromAscii("....\n....\n....", legend);
    expect(fillRect(buffer, { x: -1, y: 1, width: 3, height: 4 }, 1)).toEqual(
      new Set([4, 5, 8, 9]),
    );
    expect(toAscii(buffer, legend)).toBe("....\n##..\n##..");
    expect(fillRect(buffer, { x: 0, y: 0, width: 0, height: 3 }, 2).size).toBe(0);
    expect(fillRect(buffer, { x: 4, y: 0, width: 4, height: 3 }, 2).size).toBe(0);
    expect(() => fillRect(buffer, { x: 0, y: 0, width: -1, height: 2 }, 2)).toThrow();
    expect(clear(buffer, 2).size).toBe(12);
    expect(toAscii(buffer, legend)).toBe("AAAA\nAAAA\nAAAA");
    expect(clear(buffer, 2).size).toBe(0);
    expect(clear(buffer).size).toBe(12);
    expect(toAscii(buffer, legend)).toBe("....\n....\n....");
    const rgba = createRgbaBuffer(1, 1);
    clear(rgba, red);
    clear(rgba);
    expect(getPixel(rgba, 0, 0)).toEqual(transparent);
  });

  it("copies requested dimensions with transparent padding and independent storage", () => {
    const buffer = fromAscii("#A\nBC", legend);
    const copy = copyRegion(buffer, { x: -1, y: -1, width: 3, height: 3 });
    expect(copy).toBeDefined();
    if (!copy) throw new Error("Expected region");
    expect(toAscii(copy, legend)).toBe("...\n.#A\n.BC");
    setPixel(copy, 1, 1, 2);
    expect(toAscii(buffer, legend)).toBe("#A\nBC");
    expect(copyRegion(buffer, { x: 0, y: 0, width: 0, height: 2 })).toBeUndefined();
    const one = copyRegion(buffer, { x: 1, y: 0, width: 1, height: 1 });
    expect(one && toAscii(one, legend)).toBe("A");
    expect(() => copyRegion(buffer, { x: 0, y: 0, width: 2049, height: 1 })).toThrow();
    const rgbaCopy = copyRegion(fromAscii("#", { "#": red }, "rgba"), {
      x: -1,
      y: 0,
      width: 2,
      height: 1,
    });
    expect(rgbaCopy && toAscii(rgbaCopy, { ".": transparent, "#": red })).toBe(".#");
  });
});

describe("deterministic blending", () => {
  const source = { r: 200, g: 100, b: 50, a: 128 };
  const destination = { r: 100, g: 150, b: 200, a: 128 };
  const cases: [BlendMode, number[]][] = [
    ["normal", [167, 117, 100, 192]],
    ["multiply", [126, 103, 96, 192]],
    ["screen", [174, 147, 154, 192]],
    ["overlay", [152, 126, 139, 192]],
    ["add", [185, 167, 167, 192]],
    ["subtract", [100, 100, 133, 192]],
    ["erase", [100, 150, 200, 64]],
  ];
  it.each(cases)("composites %s without rounding intermediate channels", (mode, expected) => {
    const result = composite(destination, source, mode);
    expect([result.r, result.g, result.b, result.a]).toEqual(expected);
    const buffer = createRgbaBuffer(1, 1);
    setPixel(buffer, 0, 0, destination);
    const stamp = createRgbaBuffer(1, 1);
    setPixel(stamp, 0, 0, source);
    expect(blit(buffer, stamp, 0, 0, { mode })).toEqual(new Set([0]));
    expect(getPixel(buffer, 0, 0)).toEqual(result);
    expect(toAscii(buffer, { "#": result })).toBe("#");
  });

  it("handles hidden RGB, exact opacity, erasure and transparent source no-ops", () => {
    expect(composite(destination, { ...source, a: 0 })).toEqual(destination);
    expect(composite({ ...destination, a: 0 }, source, "multiply")).toEqual(source);
    expect(composite({ ...destination, a: 0 }, source, "screen")).toEqual(source);
    expect(composite(red, { ...red, a: 255 }, "erase")).toEqual(transparent);
    expect(composite(transparent, { r: 255, g: 0, b: 0, a: 1 }, "normal", 128)).toEqual({
      r: 255,
      g: 0,
      b: 0,
      a: 1,
    });
    expect(composite(destination, source, "normal", 0)).toEqual(destination);
    expect(() => composite(destination, source, "invalid" as BlendMode)).toThrow();
    expect(() => composite(destination, source, "normal", 0.5)).toThrow();
  });

  it("clips blits and treats indexed zero as transparent without palette quantization", () => {
    const destination = fromAscii("AAAA\nAAAA", legend);
    const source = fromAscii("#.#\n.B.", legend);
    expect(blit(destination, source, -1, 0)).toEqual(new Set([1, 4]));
    expect(toAscii(destination, legend)).toBe("A#AA\nBAAA");
    expect(blit(destination, source, 9, 9).size).toBe(0);
    expect(blit(destination, destination, 0, 0).size).toBe(0);
    const before = destination.data.slice();
    expect(() => blit(destination, source, 0, 0, { mode: "multiply" })).toThrow();
    expect(() => blit(destination, source, 0, 0, { opacity: 128 })).toThrow();
    expect(() => blit(destination, createRgbaBuffer(1, 1), 0, 0)).toThrow();
    expect(destination.data).toEqual(before);
  });

  it("snapshots self-blits and overlapping typed views, even with different data objects", () => {
    const buffer = fromAscii("#ABC", legend);
    blit(buffer, buffer, 1, 0);
    expect(toAscii(buffer, legend)).toBe("##AB");
    const bytes = new Uint8Array([1, 2, 3, 4]);
    blit(
      { colorMode: "indexed", width: 3, height: 1, data: bytes.subarray(1) },
      { colorMode: "indexed", width: 3, height: 1, data: bytes.subarray(0, 3) },
      0,
      0,
    );
    expect([...bytes]).toEqual([1, 1, 2, 3]);
    const rgba = createRgbaBuffer(3, 1);
    rgba.data.set([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]);
    const view: RgbaBuffer = { ...rgba, width: 2, data: rgba.data.subarray(0, 8) };
    blit(rgba, view, 1, 0);
    expect([...rgba.data]).toEqual([255, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255]);
  });
});
