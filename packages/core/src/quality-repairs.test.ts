import { describe, expect, test } from "vitest";
import { createIndexedBuffer, createPalette } from "./model/factories.js";
import { findSafeFixes } from "./quality-repairs.js";
import { fromAscii } from "./raster/ascii.js";

const clear = { r: 0, g: 0, b: 0, a: 0 };
const hidden = { r: 201, g: 4, b: 85, a: 0 };
const ink = { r: 248, g: 35, b: 120, a: 255 };
const nearInk = { ...ink, b: 121 };
const fadedInk = { ...ink, a: 128 };
const rgba = (art: string) =>
  fromAscii(art, { ".": clear, "~": hidden, "#": ink, "%": nearInk, "+": fadedInk }, "rgba");

describe("safe orphan candidates", () => {
  test("uses visible eight-connectivity without changing the source or treating hidden RGB as ink", () => {
    const source = rgba("#.....\n.#....\n....~+");
    const original = source.data.slice();
    expect(findSafeFixes(source)).toEqual([
      { kind: "orphan", x: 5, y: 2, before: fadedInk, after: clear },
    ]);
    expect(source.data).toEqual(original);
  });

  test("keeps a lone visible pixel even when adjacent bytes hold hidden RGB", () => {
    expect(findSafeFixes(rgba("~+."))).toEqual([]);
    expect(findSafeFixes(rgba("~~~"))).toEqual([]);
  });

  test("does not wrap rows or let selecting all isolated candidates erase the entire cel", () => {
    const source = rgba("..#\n#..");
    const padded = new Uint8ClampedArray(source.data.length + 8);
    padded.set(source.data, 4);
    const view = { ...source, colorMode: "rgba" as const, data: padded.subarray(4, -4) };

    expect(findSafeFixes(view)).toEqual([
      { kind: "orphan", x: 0, y: 1, before: ink, after: clear },
    ]);
  });

  test("keeps one visible pixel at the output cap if every visible pixel looks isolated", () => {
    const data = Uint8Array.from({ length: 513 }, (_, index) => (index % 2 === 0 ? 1 : 0));
    const palette = createPalette({ colors: [clear, ink] });
    const exactlyAtCap = findSafeFixes(createIndexedBuffer(512, 1, data.subarray(0, 512)), palette);
    const beyondCap = findSafeFixes(createIndexedBuffer(513, 1, data), palette);

    expect(exactlyAtCap).toHaveLength(255);
    expect(exactlyAtCap[0]?.x).toBe(2);
    expect(beyondCap).toHaveLength(256);
    expect(beyondCap[0]?.x).toBe(0);
    expect(beyondCap[255]?.x).toBe(510);
  });

  test("resolves visibility from the indexed palette and clears only the native index", () => {
    const source = createIndexedBuffer(6, 1, Uint8Array.of(1, 1, 0, 0, 2, 3));
    const palette = createPalette({ colors: [clear, ink, hidden, fadedInk] });
    expect(findSafeFixes(source)).toEqual([]);
    expect(findSafeFixes(source, palette)).toEqual([
      { kind: "orphan", x: 5, y: 0, before: 3, after: 0 },
    ]);
    expect(source.data).toEqual(Uint8Array.of(1, 1, 0, 0, 2, 3));
  });
});

describe("safe exact duplicate-color candidates", () => {
  test("uses the first identical nonzero index, ignoring names and comparing all four bytes", () => {
    const colors = [
      { ...hidden, name: "Reserved" },
      { ...fadedInk, name: "First" },
      ink,
      { ...fadedInk, name: "Copy" },
      fadedInk,
      hidden,
      { ...hidden, name: "Hidden copy" },
      { ...hidden, b: 86 },
      nearInk,
    ];
    const palette = createPalette({ colors });
    const data = Uint8Array.of(0, 5, 6, 7, 8, 2, 3, 4, 1);
    const source = createIndexedBuffer(9, 1, data);

    expect(findSafeFixes(source, palette)).toEqual([
      { kind: "duplicate_color", x: 2, y: 0, before: 6, after: 5 },
      { kind: "duplicate_color", x: 6, y: 0, before: 3, after: 1 },
      { kind: "duplicate_color", x: 7, y: 0, before: 4, after: 1 },
    ]);
    expect(source.data).toEqual(data);
    expect(palette.colors).toEqual(colors);
  });

  test("returns a deterministic prefix of at most 256 candidates per source", () => {
    const source = createIndexedBuffer(257, 1, new Uint8Array(257).fill(2));
    const palette = createPalette({ colors: [clear, ink, ink] });
    const candidates = findSafeFixes(source, palette);

    expect(candidates).toHaveLength(256);
    expect(candidates[0]).toEqual({ kind: "duplicate_color", x: 0, y: 0, before: 2, after: 1 });
    expect(candidates[255]).toEqual({ kind: "duplicate_color", x: 255, y: 0, before: 2, after: 1 });
    expect(findSafeFixes(source, palette)).toEqual(candidates);
  });

  test("prefers an appearance-preserving remap when an indexed pixel is also isolated", () => {
    const source = createIndexedBuffer(5, 1, Uint8Array.of(1, 1, 0, 0, 2));
    const palette = createPalette({ colors: [clear, ink, ink] });
    expect(findSafeFixes(source, palette)).toEqual([
      { kind: "duplicate_color", x: 4, y: 0, before: 2, after: 1 },
    ]);
  });

  test("rejects an indexed buffer that cannot be resolved through its supplied palette", () => {
    const source = createIndexedBuffer(1, 1, Uint8Array.of(9));
    expect(() => findSafeFixes(source, createPalette({ colors: [clear, ink] }))).toThrow(
      RangeError,
    );
  });
});

describe("safe one-pixel contour candidates", () => {
  test("fills a blank nick across a straight backed contour without altering hidden exterior RGB", () => {
    const source = rgba("~~~~~\n##.##\n#####\n#####");
    const original = source.data.slice();
    expect(findSafeFixes(source)).toEqual([
      { kind: "jaggy", x: 2, y: 1, before: clear, after: ink },
    ]);
    expect(source.data).toEqual(original);
  });

  test.each([
    { art: ".....\n..#..\n#####\n#####", x: 2, y: 1 },
    { art: "#####\n#####\n..#..\n.....", x: 2, y: 2 },
    { art: "##..\n##..\n###.\n##..\n##..", x: 2, y: 2 },
    { art: "..##\n..##\n.###\n..##\n..##", x: 1, y: 2 },
  ])("clears a single same-color protrusion at ($x, $y)", ({ art, x, y }) => {
    expect(findSafeFixes(rgba(art))).toEqual([{ kind: "jaggy", x, y, before: ink, after: clear }]);
  });

  test.each([
    { reason: "a clean straight edge", art: ".....\n#####\n#####\n#####" },
    { reason: "a fully enclosed hole", art: "#####\n##.##\n#####\n#####" },
    { reason: "a nick with hidden RGB", art: ".....\n##~##\n#####\n#####" },
    { reason: "a different-color detail", art: ".....\n..%..\n#####\n#####" },
    { reason: "a semitransparent detail", art: ".....\n..+..\n#####\n#####" },
    { reason: "mixed-color backing", art: ".....\n##.##\n#####\n####%" },
    { reason: "a semitransparent backing pixel", art: ".....\n##.##\n##+##\n#####" },
    { reason: "a one-pixel-thick stroke", art: ".....\n..#..\n#####\n....." },
    { reason: "insufficient straight witnesses", art: "....\n#.##\n####\n####" },
    { reason: "a clipped context at the cel edge", art: "##.##\n#####\n#####\n....." },
  ])("protects $reason", ({ art }) => {
    expect(findSafeFixes(rgba(art))).toEqual([]);
  });

  test("keeps the first contour repair when nearby evidence windows can overlap", () => {
    const source = rgba("#####\n#####\n##.##\n.....\n##.##\n#####\n#####");
    expect(findSafeFixes(source)).toEqual([
      { kind: "jaggy", x: 2, y: 2, before: clear, after: ink },
    ]);
  });

  test("offers independent contour and orphan repairs together in row-major order", () => {
    const source = rgba(
      ".............\n##.##...##.##\n#####...#####\n#####...#####\n.............\n#...........#",
    );
    expect(findSafeFixes(source)).toEqual([
      { kind: "jaggy", x: 2, y: 1, before: clear, after: ink },
      { kind: "jaggy", x: 10, y: 1, before: clear, after: ink },
      { kind: "orphan", x: 0, y: 5, before: ink, after: clear },
      { kind: "orphan", x: 12, y: 5, before: ink, after: clear },
    ]);
  });

  test("accepts exact indexed color witnesses while preserving a nonzero transparent nick", () => {
    const palette = createPalette({ colors: [clear, ink, ink, hidden] });
    const legend = { ".": 0, "#": 1, X: 2, "~": 3 };
    const source = fromAscii(".....\n##.##\n##X##\n#####", legend);

    expect(findSafeFixes(source, palette)).toEqual([
      { kind: "jaggy", x: 2, y: 1, before: 0, after: 1 },
      { kind: "duplicate_color", x: 2, y: 2, before: 2, after: 1 },
    ]);
    expect(findSafeFixes(fromAscii(".....\n##~##\n#####\n#####", legend), palette)).toEqual([]);
  });
});
