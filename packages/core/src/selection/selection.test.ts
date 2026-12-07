import { describe, expect, it } from "vitest";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import {
  clearSelection,
  cloneSelection,
  colorRangeSelection,
  combineSelections,
  createSelection,
  deserializeSelection,
  ellipseSelection,
  invertSelection,
  moveSelection,
  polygonSelection,
  rectangleSelection,
  type SelectionMask,
  selectionBounds,
  selectionContains,
  serializeSelection,
  validateSelection,
  wandSelection,
} from "./index.js";

const ascii = (mask: SelectionMask): string =>
  Array.from({ length: mask.height }, (_, y) =>
    Array.from({ length: mask.width }, (_, x) => (selectionContains(mask, x, y) ? "#" : ".")).join(
      "",
    ),
  ).join("\n");

describe("packed selection masks", () => {
  it("packs row-major LSB first, masks tails, bounds emptiness and owns clones", () => {
    const full = createSelection(3, 3, true);
    expect([...full.data]).toEqual([255, 1]);
    expect(ascii(full)).toBe("###\n###\n###");
    expect(selectionBounds(full)).toEqual({ x: 0, y: 0, width: 3, height: 3 });
    const copy = cloneSelection(full);
    copy.data[0] = 0;
    expect([...full.data]).toEqual([255, 1]);
    const empty = clearSelection(full);
    expect(ascii(empty)).toBe("...\n...\n...");
    expect(selectionBounds(empty)).toBeUndefined();
    expect(ascii(invertSelection(empty))).toBe("###\n###\n###");
    expect([...invertSelection(full).data]).toEqual([0, 0]);
    expect(selectionContains(full, -1, 0)).toBe(false);
    expect(selectionContains(full, 3, 0)).toBe(false);
    expect(() => selectionContains(full, 0.5, 0)).toThrow();
    expect(() => createSelection(2049, 1)).toThrow();
    expect(() => createSelection(1, 0)).toThrow();
    expect(() => createSelection(1, 1, 1 as unknown as boolean)).toThrow();
    expect(createSelection(2048, 2048).data.length).toBe(524288);
  });

  it("strictly validates plain shape, byte lengths, non-shared bytes and zero tails", () => {
    for (const value of [
      null,
      [],
      { width: 1, height: 1, data: [1] },
      { width: 1, height: 1, data: new Uint8ClampedArray([1]) },
      { width: 1, height: 1, data: new Uint8Array([2]) },
      { width: 1, height: 1, data: new Uint8Array(2) },
      { width: 1.5, height: 1, data: new Uint8Array(1) },
      { width: 1, height: 1, data: new Uint8Array(1), extra: true },
      Object.assign(Object.create({ inherited: true }), createSelection(1, 1)),
      { width: 1, height: 1, data: new Uint8Array(new SharedArrayBuffer(1)) },
    ])
      expect(() => validateSelection(value)).toThrow();
    expect(() => validateSelection(createSelection(1, 1))).not.toThrow();
    const disguised = new Uint8Array(1);
    Object.defineProperty(disguised, "length", { value: 0 });
    expect(() => validateSelection({ width: 1, height: 1, data: disguised })).toThrow();
  });

  it("rejects resizable and subclassed backing views before using their bytes", () => {
    const resizable = Reflect.construct(ArrayBuffer, [1, { maxByteLength: 16 }]) as ArrayBuffer;
    expect(() =>
      validateSelection({ width: 1, height: 1, data: new Uint8Array(resizable) }),
    ).toThrow();
    class CustomBytes extends Uint8Array {}
    expect(() => validateSelection({ width: 1, height: 1, data: new CustomBytes(1) })).toThrow();
    expect(() =>
      validateSelection({ width: 1, height: 1, data: new Proxy(new Uint8Array(1), {}) }),
    ).toThrow();
  });

  it("round-trips canonical base64 with exact dimensions and independent storage", () => {
    const source = createSelection(3, 3, true);
    expect(serializeSelection(source)).toEqual({
      width: 3,
      height: 3,
      encoding: "base64",
      data: "/wE=",
    });
    const copy = deserializeSelection(JSON.parse(JSON.stringify(serializeSelection(source))));
    expect(ascii(copy)).toBe("###\n###\n###");
    copy.data[0] = 0;
    expect(source.data[0]).toBe(255);
    for (const input of [
      { width: 1, height: 1, encoding: "base64", data: "Ag==" },
      { width: 1, height: 1, encoding: "base64", data: "AB==" },
      { width: 1, height: 1, encoding: "base64", data: "AA==\n" },
      { width: 1, height: 1, encoding: "bytes", data: "AA==" },
      { width: 1, height: 1, encoding: "base64", data: "AA==", extra: true },
    ])
      expect(() => deserializeSelection(input)).toThrow();
  });
});

describe("selection geometry", () => {
  it("clips rectangles with P3 signed counting and exact bounds", () => {
    const mask = rectangleSelection(5, 4, { x: 3, y: 2, width: -3, height: -2 });
    expect(ascii(mask)).toBe(".....\n.###.\n.###.\n.....");
    expect(selectionBounds(mask)).toEqual({ x: 1, y: 1, width: 3, height: 2 });
    expect(ascii(rectangleSelection(3, 2, { x: -1, y: -1, width: 3, height: 3 }))).toBe("##.\n##.");
    expect(ascii(rectangleSelection(2, 2, { x: 1, y: 1, width: 0, height: 3 }))).toBe("..\n..");
  });

  it("reuses filled midpoint ellipse spans for odd, even, clipped and degenerate masks", () => {
    expect(ascii(ellipseSelection(5, 5, { x: 4, y: 4, width: -5, height: -5 }))).toBe(
      ".###.\n#####\n#####\n#####\n.###.",
    );
    expect(ascii(ellipseSelection(4, 4, { x: 0, y: 0, width: 4, height: 4 }))).toBe(
      ".##.\n####\n####\n.##.",
    );
    expect(ascii(ellipseSelection(3, 2, { x: -1, y: 0, width: 4, height: 4 }))).toBe("##.\n###");
    expect(ascii(ellipseSelection(2, 3, { x: 1, y: 0, width: 1, height: 3 }))).toBe(".#\n.#\n.#");
    expect(() => ellipseSelection(1, 1, { x: 0, y: 0, width: 8193, height: 1 })).toThrow();
  });

  it("fills pixel-center even/odd polygons including exact boundary centers", () => {
    const triangle = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 0, y: 4 },
    ];
    expect(ascii(polygonSelection(5, 5, triangle))).toBe("####.\n###..\n##...\n#....\n.....");
    expect(ascii(polygonSelection(5, 5, [...triangle].reverse()))).toBe(
      "####.\n###..\n##...\n#....\n.....",
    );
    const bowtie = [
      { x: 0, y: 0 },
      { x: 4, y: 4 },
      { x: 0, y: 4 },
      { x: 4, y: 0 },
    ];
    expect(ascii(polygonSelection(4, 4, bowtie))).toBe("####\n.##.\n.##.\n####");
    expect(ascii(polygonSelection(2, 2, []))).toBe("..\n..");
    expect(
      ascii(
        polygonSelection(2, 2, [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ]),
      ),
    ).toBe("..\n..");
    expect(() =>
      polygonSelection(1, 1, [
        { x: 0, y: 0 },
        { x: 0.1, y: 1 },
      ]),
    ).toThrow();
    expect(() =>
      polygonSelection(
        1,
        1,
        Array.from({ length: 4097 }, () => ({ x: 0, y: 0 })),
      ),
    ).toThrow();
  });
});

describe("matching, combination and movement", () => {
  it("selects four-connected or global wand matches from immutable indexed input", () => {
    const source = createIndexedBuffer(3, 3, new Uint8Array([1, 2, 1, 1, 2, 2, 2, 2, 1]));
    expect(ascii(wandSelection(source, { x: 0, y: 0 }))).toBe("#..\n#..\n...");
    expect(ascii(wandSelection(source, { x: 0, y: 0 }, { contiguous: false }))).toBe(
      "#.#\n#..\n..#",
    );
    expect(ascii(wandSelection(source, { x: 0, y: 0 }, { tolerance: 1 }))).toBe("###\n###\n###");
    expect(ascii(wandSelection(source, { x: -1, y: 0 }))).toBe("...\n...\n...");
    expect([...source.data]).toEqual([1, 2, 1, 1, 2, 2, 2, 2, 1]);
    expect(() => wandSelection(source, { x: 0, y: 0 }, { tolerance: 256 })).toThrow();
    expect(() =>
      wandSelection(source, { x: 0, y: 0 }, { contiguous: 1 as unknown as boolean }),
    ).toThrow();
  });

  it("uses inclusive max-channel tolerance including hidden RGB for color range", () => {
    const source = createRgbaBuffer(
      3,
      1,
      new Uint8ClampedArray([10, 20, 30, 0, 11, 19, 31, 0, 10, 20, 30, 2]),
    );
    const color = { r: 10, g: 20, b: 30, a: 0 };
    expect(ascii(colorRangeSelection(source, color))).toBe("#..");
    expect(ascii(colorRangeSelection(source, color, 1))).toBe("##.");
    expect(ascii(wandSelection(source, { x: 0, y: 0 }, { tolerance: 1 }))).toBe("##.");
    expect(
      ascii(colorRangeSelection(createIndexedBuffer(3, 1, new Uint8Array([3, 4, 5])), 4, 1)),
    ).toBe("###");
    expect(() => colorRangeSelection(source, 1)).toThrow();
    expect(() => colorRangeSelection(source, color, -1)).toThrow();
  });

  it("traverses scanline branches that split and rejoin without blocking on pending seeds", () => {
    const source = createIndexedBuffer(
      7,
      5,
      new Uint8Array([
        1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 1, 0, 1, 0, 0, 1, 1, 1,
        0, 1, 1, 1,
      ]),
    );
    for (const seed of [
      { x: 0, y: 0 },
      { x: 6, y: 4 },
    ])
      expect(ascii(wandSelection(source, seed))).toBe(
        "###.###\n#.#.#.#\n#######\n..#.#..\n###.###",
      );
  });

  it("combines packed masks without changing either input or unused tail bits", () => {
    const a = rectangleSelection(5, 1, { x: 0, y: 0, width: 3, height: 1 });
    const b = rectangleSelection(5, 1, { x: 2, y: 0, width: 3, height: 1 });
    expect(ascii(combineSelections(a, b, "add"))).toBe("#####");
    expect(ascii(combineSelections(a, b, "subtract"))).toBe("##...");
    expect(ascii(combineSelections(a, b, "intersect"))).toBe("..#..");
    expect(ascii(invertSelection(a))).toBe("...##");
    expect(ascii(a)).toBe("###..");
    expect(ascii(b)).toBe("..###");
    expect(() => combineSelections(a, createSelection(1, 5), "add")).toThrow();
    expect(() => combineSelections(a, b, "union" as "add")).toThrow();
  });

  it("moves only membership with independent X/Y clipping and positive modulo", () => {
    const mask = rectangleSelection(3, 3, { x: 0, y: 0, width: 2, height: 2 });
    expect(ascii(moveSelection(mask, -1, 1))).toBe("...\n#..\n#..");
    expect(ascii(moveSelection(mask, -4, 1, true))).toBe("...\n#.#\n#.#");
    expect(ascii(moveSelection(mask, 1, -4, false, true))).toBe(".##\n...\n.##");
    expect(ascii(moveSelection(mask, -4, -4, true, true))).toBe("#.#\n...\n#.#");
    expect(ascii(mask)).toBe("##.\n##.\n...");
    expect(() => moveSelection(mask, 0.5, 1)).toThrow();
    expect(() => moveSelection(mask, 0, 0, 1 as unknown as boolean)).toThrow();
  });
});
