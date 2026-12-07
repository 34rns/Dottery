import { describe, expect, it } from "vitest";
import type { Point } from "../raster/internal.js";
import {
  mapDrawingPoint,
  prepareDrawingMapper,
  validateSymmetry,
  validateTileMode,
} from "./index.js";

const ascii = (points: Point[], width = 5, height = 5) => {
  const keys = new Set(points.map(({ x, y }) => `${x},${y}`));
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => (keys.has(`${x},${y}`) ? "#" : ".")).join(""),
  ).join("\n");
};

describe("integer drawing symmetry", () => {
  it("maps none and horizontal/vertical/both in original-first order", () => {
    const point = { x: 1, y: 0 };
    expect(ascii(mapDrawingPoint(point, 5, 5))).toBe(".#...\n.....\n.....\n.....\n.....");
    expect(ascii(mapDrawingPoint(point, 5, 5, { mode: "horizontal", axisX2: 4 }))).toBe(
      ".#.#.\n.....\n.....\n.....\n.....",
    );
    expect(ascii(mapDrawingPoint(point, 5, 5, { mode: "vertical", axisY2: 4 }))).toBe(
      ".#...\n.....\n.....\n.....\n.#...",
    );
    expect(mapDrawingPoint(point, 5, 5, { mode: "both", axisX2: 4, axisY2: 4 })).toEqual([
      { x: 1, y: 0 },
      { x: 3, y: 0 },
      { x: 1, y: 4 },
      { x: 3, y: 4 },
    ]);
  });

  it("supports half-pixel axes for even sprites and deduplicates axis samples", () => {
    expect(
      ascii(mapDrawingPoint({ x: 0, y: 1 }, 4, 3, { mode: "horizontal", axisX2: 3 }), 4, 3),
    ).toBe("....\n#..#\n....");
    expect(mapDrawingPoint({ x: 2, y: 2 }, 5, 5, { mode: "both", axisX2: 4, axisY2: 4 })).toEqual([
      { x: 2, y: 2 },
    ]);
    expect(mapDrawingPoint({ x: 1, y: 1 }, 4, 4, { mode: "vertical", axisY2: 3 })).toEqual([
      { x: 1, y: 1 },
      { x: 1, y: 2 },
    ]);
  });

  it("emits radial spokes clockwise, with exact quarter turns and deterministic nearest ties", () => {
    const four = { mode: "radial" as const, centerX2: 4, centerY2: 4, count: 4 };
    expect(mapDrawingPoint({ x: 4, y: 2 }, 5, 5, four)).toEqual([
      { x: 4, y: 2 },
      { x: 2, y: 4 },
      { x: 0, y: 2 },
      { x: 2, y: 0 },
    ]);
    expect(ascii(mapDrawingPoint({ x: 4, y: 2 }, 5, 5, { ...four, count: 8 }))).toBe(
      "..#..\n.#.#.\n#...#\n.#.#.\n..#..",
    );
    expect(mapDrawingPoint({ x: 4, y: 2 }, 5, 5, { ...four, count: 3 })).toEqual([
      { x: 4, y: 2 },
      { x: 1, y: 4 },
      { x: 1, y: 0 },
    ]);
    expect(
      mapDrawingPoint({ x: 0, y: 0 }, 4, 4, { mode: "radial", centerX2: 3, centerY2: 3, count: 4 }),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 3, y: 0 },
      { x: 3, y: 3 },
      { x: 0, y: 3 },
    ]);
    expect(
      mapDrawingPoint({ x: 1, y: 1 }, 3, 3, { mode: "radial", centerX2: 1, centerY2: 2, count: 4 }),
    ).toEqual([
      { x: 1, y: 1 },
      { x: 1, y: 2 },
      { x: 0, y: 1 },
    ]);
  });

  it("wraps after symmetry and before clipping for outside and negative source points", () => {
    const outside = { x: -1, y: -1 };
    expect(mapDrawingPoint(outside, 4, 3, { mode: "none" }, "none")).toEqual([]);
    expect(mapDrawingPoint(outside, 4, 3, { mode: "none" }, "x")).toEqual([]);
    expect(mapDrawingPoint(outside, 4, 3, { mode: "none" }, "y")).toEqual([]);
    expect(mapDrawingPoint(outside, 4, 3, { mode: "none" }, "both")).toEqual([{ x: 3, y: 2 }]);
    expect(mapDrawingPoint({ x: -1, y: 0 }, 4, 3, { mode: "horizontal", axisX2: 3 }, "x")).toEqual([
      { x: 3, y: 0 },
      { x: 0, y: 0 },
    ]);
    expect(mapDrawingPoint({ x: -1, y: 0 }, 4, 3, { mode: "horizontal", axisX2: 3 })).toEqual([]);
    expect(
      mapDrawingPoint({ x: 0, y: 0 }, 2, 2, { mode: "horizontal", axisX2: 2 }, "both"),
    ).toEqual([{ x: 0, y: 0 }]);
  });

  it("deduplicates radial rounding/wrap collisions, owns outputs and bounds every orbit", () => {
    const input = { x: 2, y: 2 };
    const result = mapDrawingPoint(input, 5, 5, {
      mode: "radial",
      centerX2: 4,
      centerY2: 4,
      count: 64,
    });
    expect(result).toEqual([{ x: 2, y: 2 }]);
    expect(result[0]).not.toBe(input);
    expect(
      mapDrawingPoint({ x: 3, y: 2 }, 5, 5, {
        mode: "radial",
        centerX2: 4,
        centerY2: 4,
        count: 64,
      }),
    ).toHaveLength(8);
    expect(
      mapDrawingPoint(
        input,
        1,
        1,
        { mode: "radial", centerX2: -3, centerY2: -3, count: 64 },
        "both",
      ),
    ).toEqual([{ x: 0, y: 0 }]);
  });
});

describe("validated symmetry boundary and prepared mapping", () => {
  it("validates strict discriminated symmetry/plain data, axis units and tile modes", () => {
    expect(validateSymmetry({ mode: "horizontal", axisX2: -2_000_000 })).toEqual({
      mode: "horizontal",
      axisX2: -2_000_000,
    });
    for (const invalid of [
      null,
      [],
      { mode: "none", extra: true },
      { mode: "horizontal", axisX2: 1.5 },
      { mode: "both", axisX2: 2 },
      { mode: "vertical", axisY2: 2_000_001 },
      { mode: "radial", centerX2: 0, centerY2: 0, count: 1 },
      { mode: "radial", centerX2: 0, centerY2: 0, count: 65 },
      { mode: "radial", centerX2: 0, centerY2: 0, count: 2.5 },
      Object.assign(Object.create({ inherited: true }), { mode: "none" }),
    ])
      expect(() => validateSymmetry(invalid)).toThrow();
    for (const mode of ["none", "x", "y", "both"] as const)
      expect(validateTileMode(mode)).toBe(mode);
    for (const invalid of [null, 0, {}, "xy", "X"])
      expect(() => validateTileMode(invalid)).toThrow();
  });

  it("prepares isolated configuration once but keeps point guards and fresh results", () => {
    const settings = { mode: "horizontal" as const, axisX2: 3 };
    const map = prepareDrawingMapper(4, 3, settings, "both");
    settings.axisX2 = 0;
    expect(map({ x: 0, y: 1 })).toEqual([
      { x: 0, y: 1 },
      { x: 3, y: 1 },
    ]);
    const result = map({ x: 0, y: 1 });
    if (result[0]) result[0].x = 2;
    expect(map({ x: 0, y: 1 })).toEqual([
      { x: 0, y: 1 },
      { x: 3, y: 1 },
    ]);
    expect(() => map({ x: 0.5, y: 0 })).toThrow();
    expect(() => map({ x: 1_000_001, y: 0 })).toThrow();
    expect(() => prepareDrawingMapper(0, 2)).toThrow();
    expect(() => mapDrawingPoint({ x: 0, y: 0 }, 2049, 2)).toThrow();
  });
});
