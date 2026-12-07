import { describe, expect, it } from "vitest";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import type { PixelBuffer } from "../model/schemas.js";
import { fromAscii, toAscii } from "../raster/ascii.js";
import { transformBuffer, validateTransformOperation } from "./index.js";

const legend = { ".": 0, A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, "#": 7 };
const source = () => fromAscii("ABC\nDEF", legend);
const render = (buffer: PixelBuffer) => toAscii(buffer, legend);

describe("exact pixel transforms", () => {
  it("flips horizontally and vertically with owned storage", () => {
    const input = source();
    expect(render(transformBuffer(input, { type: "flip", axis: "horizontal" }))).toBe("CBA\nFED");
    expect(render(transformBuffer(input, { type: "flip", axis: "vertical" }))).toBe("DEF\nABC");
    const result = transformBuffer(input, { type: "flip", axis: "horizontal" });
    result.data.fill(0);
    expect(render(input)).toBe("ABC\nDEF");
  });

  it("rotates clockwise through all quarter turns with swapped dimensions", () => {
    const input = source();
    expect(render(transformBuffer(input, { type: "rotate", degrees: 90 }))).toBe("DA\nEB\nFC");
    expect(render(transformBuffer(input, { type: "rotate", degrees: 180 }))).toBe("FED\nCBA");
    expect(render(transformBuffer(input, { type: "rotate", degrees: 270 }))).toBe("CF\nBE\nAD");
    expect(render(input)).toBe("ABC\nDEF");
  });

  it("scales by exact integer replication and rejects oversized output before allocation", () => {
    expect(render(transformBuffer(fromAscii("AB\nC.", legend), { type: "scale", factor: 2 }))).toBe(
      "AABB\nAABB\nCC..\nCC..",
    );
    expect(render(transformBuffer(fromAscii("AB", legend), { type: "scale", factor: 3 }))).toBe(
      "AAABBB\nAAABBB\nAAABBB",
    );
    const input = source();
    const identity = transformBuffer(input, { type: "scale", factor: 1 });
    expect(identity.data).not.toBe(input.data);
    expect(() =>
      transformBuffer(createIndexedBuffer(1025, 1), { type: "scale", factor: 2 }),
    ).toThrow();
    expect(transformBuffer(createIndexedBuffer(1024, 1), { type: "scale", factor: 2 }).width).toBe(
      2048,
    );
  });

  it("shifts with zero exposure and independent positive-modulo wrapping", () => {
    const input = source();
    expect(render(transformBuffer(input, { type: "shift", dx: 1, dy: 1 }))).toBe("...\n.AB");
    expect(render(transformBuffer(input, { type: "shift", dx: -4, dy: 0, wrapX: true }))).toBe(
      "BCA\nEFD",
    );
    expect(render(transformBuffer(input, { type: "shift", dx: 0, dy: -3, wrapY: true }))).toBe(
      "DEF\nABC",
    );
    expect(
      render(transformBuffer(input, { type: "shift", dx: -4, dy: -3, wrapX: true, wrapY: true })),
    ).toBe("EFD\nBCA");
    expect(render(transformBuffer(input, { type: "shift", dx: 9, dy: 0 }))).toBe("...\n...");
  });

  it("preserves RGBA hidden channels and unconverted palette indices", () => {
    const input = createRgbaBuffer(2, 1, new Uint8ClampedArray([1, 2, 3, 0, 255, 128, 64, 7]));
    const result = transformBuffer(input, { type: "rotate", degrees: 90 });
    expect(result.colorMode).toBe("rgba");
    expect(result.data).toBeInstanceOf(Uint8ClampedArray);
    expect([...result.data]).toEqual([1, 2, 3, 0, 255, 128, 64, 7]);
    expect(result.width).toBe(1);
    expect(result.height).toBe(2);
    const indices = createIndexedBuffer(2, 1, new Uint8Array([255, 128]));
    expect([...transformBuffer(indices, { type: "flip", axis: "horizontal" }).data]).toEqual([
      128, 255,
    ]);
  });
});

describe("8x Scale2x Rotsprite", () => {
  it("smooths the diagonal before rotation instead of ordinary low-resolution nearest rotation", () => {
    expect(
      render(transformBuffer(fromAscii("#.\n.#", legend), { type: "rotsprite", degrees: 45 })),
    ).toBe(".#.\n.#.\n.#.");
    expect(
      render(
        transformBuffer(fromAscii("AB.\n.BC\n..C", legend), { type: "rotsprite", degrees: 37 }),
      ),
    ).toBe(".....\n..AB.\n..B..\n..CC.\n.....");
  });

  it("clamps Scale2x border neighbors and samples the upper central high-res pixel", () => {
    expect(
      render(
        transformBuffer(fromAscii("###\n###\n###", legend), { type: "rotsprite", degrees: 45 }),
      ),
    ).toBe("..#..\n.###.\n####.\n.##..\n.....");
    const single = createRgbaBuffer(1, 1, new Uint8ClampedArray([17, 33, 250, 0]));
    const rotated = transformBuffer(single, { type: "rotsprite", degrees: 20 });
    for (let i = 0; i < rotated.data.length; i += 4) {
      const pixel = [...rotated.data.slice(i, i + 4)];
      expect([
        [0, 0, 0, 0],
        [17, 33, 250, 0],
      ]).toContainEqual(pixel);
    }
    expect([...single.data]).toEqual([17, 33, 250, 0]);
  });

  it("keeps distinct fully transparent RGB values through Scale2x comparisons and rotation", () => {
    const a = [17, 33, 250, 0];
    const b = [230, 119, 2, 0];
    const input = createRgbaBuffer(2, 2, new Uint8ClampedArray([...a, ...b, ...b, ...a]));
    const rotated = transformBuffer(input, { type: "rotsprite", degrees: 45 });
    const zero = [0, 0, 0, 0];
    expect([...rotated.data]).toEqual([
      ...zero,
      ...a,
      ...zero,
      ...b,
      ...a,
      ...b,
      ...zero,
      ...a,
      ...zero,
    ]);
  });

  it("uses exact owned fastpaths for normalized quarter turns including negative angles", () => {
    const input = source();
    for (const [degrees, want] of [
      [0, "ABC\nDEF"],
      [360, "ABC\nDEF"],
      [450, "DA\nEB\nFC"],
      [-90, "CF\nBE\nAD"],
      [180, "FED\nCBA"],
    ] as const) {
      const output = transformBuffer(input, { type: "rotsprite", degrees });
      expect(render(output)).toBe(want);
      expect(output.data).not.toBe(input.data);
    }
    expect(
      transformBuffer(createIndexedBuffer(2048, 1), { type: "rotsprite", degrees: 90 }).height,
    ).toBe(2048);
  });

  it("preflights final dimensions and a 64 MiB cumulative scratch/output budget", () => {
    const input = createIndexedBuffer(512, 512);
    expect(() => transformBuffer(input, { type: "rotsprite", degrees: 45 })).toThrow(/scratch/i);
    expect(input.data.every((x) => x === 0)).toBe(true);
    expect(() =>
      transformBuffer(createIndexedBuffer(2048, 2048), { type: "rotsprite", degrees: 45 }),
    ).toThrow(/dimension/i);
  });

  it("does not turn tiny or almost-quarter arbitrary angles into exact fastpaths", () => {
    const input = createIndexedBuffer(512, 512);
    for (const degrees of [Number.EPSILON, -Number.EPSILON, 90 - 64 * Number.EPSILON]) {
      expect(() => transformBuffer(input, { type: "rotsprite", degrees })).toThrow(/scratch/i);
    }
  });
});

describe("runtime transform boundary", () => {
  it("returns detached validated descriptors and rejects unknown/malformed inputs", () => {
    const input = { type: "shift", dx: 1, dy: -1, wrapY: true };
    expect(validateTransformOperation(input)).toEqual(input);
    expect(validateTransformOperation(input)).not.toBe(input);
    for (const invalid of [
      null,
      [],
      { type: "flip", axis: "x" },
      { type: "rotate", degrees: 45 },
      { type: "scale", factor: 0 },
      { type: "scale", factor: 1.5 },
      { type: "shift", dx: 0, dy: 0, wrapX: 1 },
      { type: "shift", dx: 1_000_001, dy: 0 },
      { type: "rotsprite", degrees: Number.NaN },
      { type: "rotsprite", degrees: Infinity },
      { type: "rotate", degrees: 90, extra: true },
      Object.assign(Object.create({ inherited: true }), { type: "rotate", degrees: 90 }),
    ])
      expect(() => validateTransformOperation(invalid)).toThrow();
    const buffer = source();
    expect(() => transformBuffer(buffer, { type: "rotate", degrees: 45 } as never)).toThrow();
    expect(render(buffer)).toBe("ABC\nDEF");
    expect(() =>
      transformBuffer(
        { colorMode: "indexed", width: 3, height: 2, data: new Uint8Array(1) },
        { type: "scale", factor: 1 },
      ),
    ).toThrow();
  });
});
