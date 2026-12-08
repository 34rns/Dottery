import { describe, expect, it } from "vitest";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import { boundingBox, colorCounts, diffBuffers, findColor, symmetryMismatches } from "./index.js";

describe("vision measurements", () => {
  it("bounds visible pixels only, with exclusive right and bottom edges", () => {
    const indexed = createIndexedBuffer(4, 3, new Uint8Array([0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 3, 0]));
    expect(boundingBox(indexed)).toEqual({ x: 1, y: 1, width: 2, height: 2 });
    const rgba = createRgbaBuffer(3, 2);
    rgba.data.set([77, 88, 99, 0], 0);
    expect(boundingBox(rgba)).toBeNull();
    rgba.data.set([0, 0, 0, 1], 20);
    expect(boundingBox(rgba)).toEqual({ x: 2, y: 1, width: 1, height: 1 });
    expect(boundingBox(createIndexedBuffer(1, 1))).toBeNull();
  });

  it("counts raw indices including zero in exact first-seen order", () => {
    expect(colorCounts(createIndexedBuffer(5, 1, new Uint8Array([8, 0, 9, 8, 0])))).toEqual([
      { color: 8, count: 2 },
      { color: 0, count: 2 },
      { color: 9, count: 1 },
    ]);
  });

  it("keeps hidden RGB and alpha distinct in color counts and searches", () => {
    const buffer = createRgbaBuffer(
      4,
      1,
      new Uint8ClampedArray([7, 8, 9, 0, 0, 0, 0, 0, 7, 8, 9, 1, 7, 8, 9, 0]),
    );
    expect(colorCounts(buffer)).toEqual([
      { color: { r: 7, g: 8, b: 9, a: 0 }, count: 2 },
      { color: { r: 0, g: 0, b: 0, a: 0 }, count: 1 },
      { color: { r: 7, g: 8, b: 9, a: 1 }, count: 1 },
    ]);
    expect(findColor(buffer, { r: 7, g: 8, b: 9, a: 0 }, 1)).toEqual({
      count: 2,
      points: [{ x: 0, y: 0 }],
      truncated: true,
    });
    expect(findColor(buffer, { r: 7, g: 8, b: 9, a: 1 })).toEqual({
      count: 1,
      points: [{ x: 2, y: 0 }],
      truncated: false,
    });
  });

  it("accepts 4096 unique colors and rejects 4097 without unbounded results", () => {
    const buffer = createRgbaBuffer(2048, 3);
    for (let x = 0; x < 4096; x++) buffer.data.set([x % 256, Math.floor(x / 256), 0, 255], x * 4);
    buffer.data.set(buffer.data.subarray(0, 4), 4096 * 4);
    for (let x = 4097; x < 6144; x++) buffer.data.set(buffer.data.subarray(0, 4), x * 4);
    expect(colorCounts(buffer)).toHaveLength(4096);
    buffer.data.set([0, 16, 0, 255], 4096 * 4);
    expect(() => colorCounts(buffer)).toThrow(/smaller region/i);
  });

  it("counts all hits but defaults to at most 4096 row-major points", () => {
    const result = findColor(createIndexedBuffer(65, 64), 0);
    expect(result.count).toBe(4160);
    expect(result.points).toHaveLength(4096);
    expect(result.points[4095]).toEqual({ x: 0, y: 63 });
    expect(result.truncated).toBe(true);
    expect(findColor(createIndexedBuffer(2, 1), 0, 0)).toEqual({
      count: 2,
      points: [],
      truncated: true,
    });
    expect(findColor(createIndexedBuffer(2, 1), 1, 0)).toEqual({
      count: 0,
      points: [],
      truncated: false,
    });
  });

  it("counts both sides of horizontal and vertical mismatches", () => {
    const buffer = createIndexedBuffer(3, 2, new Uint8Array([1, 0, 2, 1, 0, 1]));
    expect(symmetryMismatches(buffer, "x")).toEqual({
      count: 2,
      points: [
        { x: 0, y: 0 },
        { x: 2, y: 0 },
      ],
      truncated: false,
    });
    expect(symmetryMismatches(buffer, "y", 1)).toEqual({
      count: 2,
      points: [{ x: 2, y: 0 }],
      truncated: true,
    });
    expect(symmetryMismatches(createIndexedBuffer(1, 1), "x")).toEqual({
      count: 0,
      points: [],
      truncated: false,
    });
  });

  it("uses raw transparent RGB for symmetry and diffs", () => {
    const before = createRgbaBuffer(2, 1, new Uint8ClampedArray([1, 2, 3, 0, 0, 0, 0, 0]));
    const after = createRgbaBuffer(2, 1, new Uint8ClampedArray([1, 2, 4, 0, 0, 0, 0, 0]));
    expect(symmetryMismatches(before, "x", 0)).toEqual({ count: 2, points: [], truncated: true });
    expect(diffBuffers(before, after)).toEqual({
      count: 1,
      points: [{ x: 0, y: 0 }],
      truncated: false,
    });
    expect(diffBuffers(before, before)).toEqual({ count: 0, points: [], truncated: false });
  });

  it("diffs indices row-major with full counts and capped coordinates", () => {
    const before = createIndexedBuffer(2, 2, new Uint8Array([0, 1, 2, 3]));
    const after = createIndexedBuffer(2, 2, new Uint8Array([1, 1, 4, 5]));
    expect(diffBuffers(before, after, 2)).toEqual({
      count: 3,
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 1 },
      ],
      truncated: true,
    });
    expect(() => diffBuffers(before, createIndexedBuffer(4, 1))).toThrow(/dimensions|size/i);
    expect(() => diffBuffers(before, createRgbaBuffer(2, 2))).toThrow(/mode/i);
  });

  it.each([-1, 1.5, 4097, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid point limit %s",
    (limit) => {
      const buffer = createIndexedBuffer(1, 1);
      expect(() => findColor(buffer, 0, limit)).toThrow();
      expect(() => symmetryMismatches(buffer, "x", limit)).toThrow();
      expect(() => diffBuffers(buffer, buffer, limit)).toThrow();
    },
  );

  it("rejects invalid axes and search colors", () => {
    const buffer = createIndexedBuffer(1, 1);
    expect(() => symmetryMismatches(buffer, "z" as "x")).toThrow();
    expect(() => findColor(buffer, 256)).toThrow();
    expect(() => findColor(buffer, { r: 0, g: 0, b: 0, a: 0 })).toThrow();
    expect(() => findColor(createRgbaBuffer(1, 1), { r: -1, g: 0, b: 0, a: 0 })).toThrow();
  });
});
