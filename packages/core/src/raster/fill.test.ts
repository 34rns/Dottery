import { describe, expect, it } from "vitest";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import type { PixelBuffer } from "../model/schemas.js";
import { fromAscii, toAscii } from "./ascii.js";
import { fillRect, getPixel, setPixel } from "./buffer.js";
import { floodFill, gradientFill } from "./fill.js";
import {
  bayerPattern,
  checkerPattern,
  customPattern,
  type DitherPattern,
  patternAt,
} from "./pattern.js";
import { line, stamp } from "./stroke.js";

const legend = { ".": 0, "#": 1, A: 2, B: 3, C: 4 };

describe("scanline and global flood fill", () => {
  it("fills only the original four-connected component, including narrow corridors", () => {
    const buffer = fromAscii("..#..\n.##..\n...#.\n##.#.\n...#.", legend);
    expect(floodFill(buffer, { x: 0, y: 0 }, 2).size).toBe(10);
    expect(toAscii(buffer, legend)).toBe("AA#..\nA##..\nAAA#.\n##A#.\nAAA#.");
    expect(floodFill(buffer, { x: 0, y: 0 }, 2).size).toBe(0);
    expect(floodFill(buffer, { x: -1, y: 0 }, 2).size).toBe(0);
    const diagonal = fromAscii(".#\n#.", legend);
    floodFill(diagonal, { x: 0, y: 0 }, 2);
    expect(toAscii(diagonal, legend)).toBe("A#\n#.");
  });

  it("global fill reaches disconnected matches but not other original values", () => {
    const buffer = fromAscii(".#.\n###\n.#.", legend);
    expect(floodFill(buffer, { x: 0, y: 0 }, 2, { contiguous: false }).size).toBe(4);
    expect(toAscii(buffer, legend)).toBe("A#A\n###\nA#A");
    const one = fromAscii(".", legend);
    expect(floodFill(one, { x: 0, y: 0 }, 1)).toEqual(new Set([0]));
    expect(toAscii(one, legend)).toBe("#");
    expect(floodFill(one, { x: 0, y: 0 }, 1).size).toBe(0);
  });

  it("uses inclusive per-channel RGBA tolerance and ordinal indexed tolerance without a palette", () => {
    const buffer = createRgbaBuffer(4, 1);
    const colors = {
      ".": { r: 10, g: 20, b: 30, a: 40 },
      A: { r: 12, g: 18, b: 32, a: 42 },
      B: { r: 13, g: 20, b: 30, a: 40 },
      "#": { r: 255, g: 0, b: 0, a: 255 },
    };
    buffer.data.set([10, 20, 30, 40, 12, 18, 32, 42, 13, 20, 30, 40, 10, 20, 30, 40]);
    floodFill(buffer, { x: 0, y: 0 }, colors["#"], { tolerance: 2 });
    expect(toAscii(buffer, colors)).toBe("##B.");
    const indexed = fromAscii("#AB#", legend);
    floodFill(indexed, { x: 0, y: 0 }, 4, { tolerance: 1 });
    expect(toAscii(indexed, legend)).toBe("CCB#");
    const exact = fromAscii("#AB#", legend);
    floodFill(exact, { x: 0, y: 0 }, 4, { contiguous: false });
    expect(toAscii(exact, legend)).toBe("CABC");
    const transparentRgb = fromAscii(
      ".A",
      {
        ".": { r: 0, g: 0, b: 0, a: 0 },
        A: { r: 1, g: 0, b: 0, a: 0 },
      },
      "rgba",
    );
    expect(floodFill(transparentRgb, { x: 0, y: 0 }, colors["#"]).size).toBe(1);
  });

  it("terminates when replacement remains within tolerance and validates before mutation", () => {
    const buffer = fromAscii("#A\nA#", legend);
    expect(floodFill(buffer, { x: 0, y: 0 }, 2, { tolerance: 1 }).size).toBe(2);
    expect(toAscii(buffer, legend)).toBe("AA\nAA");
    const before = buffer.data.slice();
    expect(() => floodFill(buffer, { x: 0, y: 0 }, 1, { tolerance: -1 })).toThrow();
    expect(() => floodFill(buffer, { x: 0, y: 0 }, 1, { tolerance: 1.5 })).toThrow();
    expect(() => floodFill(buffer, { x: 0, y: 0 }, { r: 0, g: 0, b: 0, a: 0 })).toThrow();
    expect(buffer.data).toEqual(before);
  });
});

describe("ordered dithering and masks", () => {
  it.each([2, 4, 8] as const)(
    "Bayer %s gives balanced canvas-anchored 50 percent masks",
    (size) => {
      const pattern = bayerPattern(size);
      expect(new Set(pattern.values).size).toBe(size * size);
      const buffer = createIndexedBuffer(4, 4);
      fillRect(buffer, { x: 0, y: 0, width: 4, height: 4 }, 1, { pattern, coverage: 0.5 });
      expect(toAscii(buffer, legend)).toBe("#.#.\n.#.#\n#.#.\n.#.#");
      expect(patternAt(pattern, -1, -1)).toBe(patternAt(pattern, size - 1, size - 1));
    },
  );

  it("Bayer four has the hand-checked quarter-coverage rank placement", () => {
    const buffer = createIndexedBuffer(4, 4);
    fillRect(buffer, { x: 0, y: 0, width: 4, height: 4 }, 1, {
      pattern: bayerPattern(4),
      coverage: 0.25,
    });
    expect(toAscii(buffer, legend)).toBe("#.#.\n....\n#.#.\n....");
  });

  it("checker and custom masks work for clipped fills, brushes and interpolated lines", () => {
    const mask = { pattern: checkerPattern(), coverage: 0.5 };
    const buffer = createIndexedBuffer(4, 4);
    fillRect(buffer, { x: -1, y: -1, width: 4, height: 4 }, 1, mask);
    expect(toAscii(buffer, legend)).toBe("#.#.\n.#..\n#.#.\n....");
    const brush = createIndexedBuffer(4, 4);
    stamp(brush, { x: 2, y: 2 }, 1, { kind: "square", size: 4 }, mask);
    expect(toAscii(brush, legend)).toBe("#.#.\n.#.#\n#.#.\n.#.#");
    const stroke = createIndexedBuffer(4, 2);
    line(stroke, { x: 0, y: 1 }, { x: 4, y: 1 }, 1, { brush: { kind: "square", size: 2 }, mask });
    expect(toAscii(stroke, legend)).toBe("#.#.\n.#.#");
    const custom = { pattern: customPattern([[0, 1, 2]]), coverage: 0.5 };
    const stripes = createIndexedBuffer(6, 1);
    fillRect(stripes, { x: 0, y: 0, width: 6, height: 1 }, 1, custom);
    expect(toAscii(stripes, legend)).toBe("##.##.");
    expect(
      fillRect(stripes, { x: 0, y: 0, width: 6, height: 1 }, 2, { ...custom, coverage: 0 }).size,
    ).toBe(0);
  });

  it("rejects malformed patterns and late options before any visible writes", () => {
    const buffer = createIndexedBuffer(2, 2);
    for (const matrix of [[], [[]], [[0], [0, 1]], [[-1]], [[0, 2]], [[0.5]]]) {
      expect(() => customPattern(matrix)).toThrow();
    }
    expect(() => bayerPattern(3 as 2)).toThrow();
    expect(() => patternAt(checkerPattern(), 0.5, 0)).toThrow();
    const bad: DitherPattern = { width: 2, height: 2, values: [0, 1, 0, 4], levels: 2 };
    expect(() =>
      fillRect(buffer, { x: 0, y: 0, width: 2, height: 2 }, 1, { pattern: bad, coverage: 0.5 }),
    ).toThrow();
    expect(() =>
      line(buffer, { x: 0, y: 0 }, { x: 1, y: 1 }, 1, {
        mask: { pattern: checkerPattern(), coverage: Number.NaN },
      }),
    ).toThrow();
    expect(toAscii(buffer, legend)).toBe("..\n..");
    const one = createIndexedBuffer(1, 1);
    fillRect(one, { x: 0, y: 0, width: 1, height: 1 }, 1, {
      pattern: customPattern([[0]]),
      coverage: 1,
    });
    expect(toAscii(one, legend)).toBe("#");
  });
});

describe("dithered endpoint-only linear gradient", () => {
  it("projects onto a line and selects only its endpoint colors", () => {
    const buffer = createIndexedBuffer(5, 3);
    const area = { x: 0, y: 0, width: 5, height: 3 };
    gradientFill(buffer, area, { x: 0, y: 0 }, { x: 4, y: 0 }, 1, 2, checkerPattern());
    expect(toAscii(buffer, legend)).toBe("##AAA\n#A#AA\n##AAA");
    expect(new Set(buffer.data)).toEqual(new Set([1, 2]));
    expect(
      gradientFill(buffer, area, { x: 0, y: 0 }, { x: 4, y: 0 }, 1, 2, checkerPattern()).size,
    ).toBe(0);
  });

  it("handles RGBA endpoints without interpolation, 1x1, reverse axes, clipping and zero area", () => {
    const black = { r: 0, g: 0, b: 0, a: 128 };
    const white = { r: 255, g: 255, b: 255, a: 255 };
    const buffer = createRgbaBuffer(3, 1);
    gradientFill(
      buffer,
      { x: -1, y: 0, width: 5, height: 1 },
      { x: 2, y: 0 },
      { x: 0, y: 0 },
      black,
      white,
      checkerPattern(),
    );
    expect(toAscii(buffer, { "#": black, A: white })).toBe("A##");
    const one = createIndexedBuffer(1, 1);
    gradientFill(one, { x: 0, y: 0, width: 1, height: 1 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 1, 2);
    expect(toAscii(one, legend)).toBe("#");
    expect(
      gradientFill(one, { x: 0, y: 0, width: 0, height: 1 }, { x: 0, y: 0 }, { x: 1, y: 1 }, 1, 2)
        .size,
    ).toBe(0);
    expect(() =>
      gradientFill(
        one,
        { x: 0, y: 0, width: 1, height: 1 },
        { x: 0, y: 0 },
        { x: 1, y: 1 },
        1,
        300,
      ),
    ).toThrow();
    expect(getPixel(one, 0, 0)).toBe(1);
    const invalid = { ...one, data: new Uint8Array(2) } as PixelBuffer;
    expect(() => setPixel(invalid, 0, 0, 1)).toThrow();
  });
});
