import { describe, expect, it } from "vitest";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import { fromAscii, toAscii } from "./ascii.js";
import { getPixel, setPixel } from "./buffer.js";
import { pixelPerfect } from "./pixel-perfect.js";
import { circle, ellipse, rectangle } from "./shapes.js";
import { line, polyline, stamp } from "./stroke.js";

const legend = { ".": 0, "#": 1, A: 2, B: 3 };
const image = (width = 5, height = 5) => createIndexedBuffer(width, height);

describe("Bresenham strokes and brushes", () => {
  it("draws a clipped Bresenham golden, retaining phase across distant outside endpoints", () => {
    const buffer = image();
    line(buffer, { x: 0, y: 0 }, { x: 4, y: 2 }, 1);
    expect(toAscii(buffer, legend)).toBe("#....\n.##..\n...##\n.....\n.....");
    expect(line(buffer, { x: 4, y: 2 }, { x: 0, y: 0 }, 1).size).toBe(0);
    const outside = image();
    line(outside, { x: -1_000_000, y: -1_000_000 }, { x: 1_000_000, y: 1_000_000 }, 1);
    expect(toAscii(outside, legend)).toBe("#....\n.#...\n..#..\n...#.\n....#");
    expect(() => line(outside, { x: -1_000_001, y: 0 }, { x: 0, y: 0 }, 2)).toThrow();
  });

  it("covers every octant with reversible endpoints and connected samples", () => {
    const ends = [
      { x: 4, y: 3 },
      { x: 3, y: 4 },
      { x: 1, y: 4 },
      { x: 0, y: 3 },
      { x: 0, y: 1 },
      { x: 1, y: 0 },
      { x: 3, y: 0 },
      { x: 4, y: 1 },
    ];
    for (const end of ends) {
      const a = image();
      const b = image();
      const start = { x: 2, y: 2 };
      expect(line(a, start, end, 1).size).toBe(3);
      line(b, end, start, 1);
      expect(a.data).toEqual(b.data);
      expect(getPixel(a, end.x, end.y)).toBe(1);
    }
  });

  it("stamps anchored square and symmetric circle brushes of several sizes", () => {
    const square = image();
    stamp(square, { x: 2, y: 2 }, 1, { kind: "square", size: 2 });
    expect(toAscii(square, legend)).toBe(".....\n.##..\n.##..\n.....\n.....");
    const disk = image();
    stamp(disk, { x: 2, y: 2 }, 1, { kind: "circle", size: 3 });
    expect(toAscii(disk, legend)).toBe(".....\n..#..\n.###.\n..#..\n.....");
    const even = image(4, 4);
    stamp(even, { x: 2, y: 2 }, 1, { kind: "circle", size: 4 });
    expect(toAscii(even, legend)).toBe(".##.\n####\n####\n.##.");
    const one = image(1, 1);
    stamp(one, { x: 0, y: 0 }, 1, { kind: "circle", size: 1 });
    expect(toAscii(one, legend)).toBe("#");
    expect(stamp(one, { x: 0, y: 0 }, 2, { kind: "square", size: 0 }).size).toBe(0);
  });

  it("interpolates polylines, deduplicates repeated centers and validates late points before writing", () => {
    const buffer = image();
    const path = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 4 },
    ];
    expect(polyline(buffer, path, 1).size).toBe(9);
    expect(toAscii(buffer, legend)).toBe("#####\n....#\n....#\n....#\n....#");
    expect(polyline(buffer, path, 1).size).toBe(0);
    expect(polyline(buffer, [], 1).size).toBe(0);
    expect(() => polyline(buffer, [...path, { x: 1.5, y: 1 }], 2)).toThrow();
    expect(toAscii(buffer, legend)).toBe("#####\n....#\n....#\n....#\n....#");
    const thick = image();
    line(thick, { x: 0, y: 2 }, { x: 4, y: 2 }, 1, { brush: { kind: "square", size: 2 } });
    expect(toAscii(thick, legend)).toBe(".....\n#####\n#####\n.....\n.....");
  });

  it("uses custom colored buffer stamps with transparency and snapshots aliased sources", () => {
    const buffer = image();
    const brush = { kind: "custom" as const, buffer: fromAscii("#A\n.B", legend) };
    stamp(buffer, { x: 1, y: 1 }, 1, brush);
    expect(toAscii(buffer, legend)).toBe("#A...\n.B...\n.....\n.....\n.....");
    const self = fromAscii("#AB.", legend);
    stamp(self, { x: 3, y: 0 }, 1, { kind: "custom", buffer: self });
    expect(toAscii(self, legend)).toBe("##AB");
    const rgba = createRgbaBuffer(1, 1);
    const color = { r: 200, g: 0, b: 0, a: 128 };
    setPixel(rgba, 0, 0, color);
    const target = createRgbaBuffer(1, 1);
    polyline(
      target,
      [
        { x: 0, y: 0 },
        { x: 0, y: 0 },
      ],
      color,
      { brush: { kind: "custom", buffer: rgba } },
    );
    expect(getPixel(target, 0, 0)).toEqual(color);
    expect(() => stamp(buffer, { x: 0, y: 0 }, 1, { kind: "custom", buffer: rgba })).toThrow();
  });
});

describe("rectangles, midpoint ellipses and circles", () => {
  it("normalizes signed pixel extents in all four drag directions", () => {
    for (const area of [
      { x: 1, y: 1, width: 3, height: 3 },
      { x: 3, y: 1, width: -3, height: 3 },
      { x: 1, y: 3, width: 3, height: -3 },
      { x: 3, y: 3, width: -3, height: -3 },
    ]) {
      const buffer = image();
      expect(rectangle(buffer, area, 1).size).toBe(8);
      expect(toAscii(buffer, legend)).toBe(".....\n.###.\n.#.#.\n.###.\n.....");
      rectangle(buffer, area, 1, { filled: true });
      expect(toAscii(buffer, legend)).toBe(".....\n.###.\n.###.\n.###.\n.....");
      expect(rectangle(buffer, area, 1, { filled: true }).size).toBe(0);
    }
    const clipped = image(3, 3);
    rectangle(clipped, { x: -1, y: -1, width: 3, height: 3 }, 1);
    expect(toAscii(clipped, legend)).toBe(".#.\n##.\n...");
  });

  it("draws even and odd symmetric midpoint ellipses and fills their scanlines", () => {
    const odd = image();
    ellipse(odd, { x: 0, y: 0, width: 5, height: 5 }, 1);
    expect(toAscii(odd, legend)).toBe(".###.\n#...#\n#...#\n#...#\n.###.");
    const even = image(4, 4);
    ellipse(even, { x: 3, y: 3, width: -4, height: -4 }, 1);
    expect(toAscii(even, legend)).toBe(".##.\n#..#\n#..#\n.##.");
    ellipse(even, { x: 0, y: 0, width: 4, height: 4 }, 1, { filled: true });
    expect(toAscii(even, legend)).toBe(".##.\n####\n####\n.##.");
    const disk = image();
    circle(disk, { x: 2, y: 2 }, 2, 1, { filled: true });
    expect(toAscii(disk, legend)).toBe(".###.\n#####\n#####\n#####\n.###.");
  });

  it("preserves both reflections for all small even/odd/degenerate bounds", () => {
    for (let width = 1; width <= 9; width++) {
      for (let height = 1; height <= 9; height++) {
        for (const filled of [true, false]) {
          const buffer = image(width, height);
          ellipse(buffer, { x: 0, y: 0, width, height }, 1, { filled });
          const rows = toAscii(buffer, legend).split("\n");
          expect(rows).toEqual(rows.map((row) => [...row].reverse().join("")));
          expect(rows).toEqual([...rows].reverse());
          expect(buffer.data.some((pixel) => pixel === 1)).toBe(true);
        }
      }
    }
  });

  it("handles zero area, 1x1, degenerate axes and clipping, rejecting unsafe work before writes", () => {
    for (const draw of [rectangle, ellipse]) {
      const buffer = image(1, 1);
      expect(draw(buffer, { x: 0, y: 0, width: 0, height: 1 }, 1).size).toBe(0);
      expect(draw(buffer, { x: 0, y: 0, width: 1, height: 1 }, 1)).toEqual(new Set([0]));
      expect(toAscii(buffer, legend)).toBe("#");
    }
    const axis = image();
    ellipse(axis, { x: 2, y: -1, width: 1, height: 7 }, 1);
    expect(toAscii(axis, legend)).toBe("..#..\n..#..\n..#..\n..#..\n..#..");
    const clipped = image(3, 3);
    circle(clipped, { x: 0, y: 0 }, 1, 1, { filled: true });
    expect(toAscii(clipped, legend)).toBe("##.\n#..\n...");
    expect(() => ellipse(clipped, { x: 0, y: 0, width: 8193, height: 2 }, 2)).toThrow();
    expect(() => circle(clipped, { x: 0, y: 0 }, -1, 2)).toThrow();
    expect(toAscii(clipped, legend)).toBe("##.\n#..\n...");
  });
});

it("pixelPerfect removes L corners while retaining endpoints and genuine diagonal points", () => {
  const path = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 2, y: 1 },
    { x: 2, y: 2 },
  ];
  const filtered = pixelPerfect(path);
  expect(filtered).toEqual([
    { x: 0, y: 0 },
    { x: 1, y: 1 },
    { x: 2, y: 2 },
  ]);
  const buffer = image(3, 3);
  polyline(buffer, filtered, 1);
  expect(toAscii(buffer, legend)).toBe("#..\n.#.\n..#");
  expect(pixelPerfect([])).toEqual([]);
  expect(
    pixelPerfect([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ]),
  ).toEqual([{ x: 0, y: 0 }]);
  expect(() => pixelPerfect([{ x: 0.5, y: 0 }])).toThrow();
  expect(path).toHaveLength(5);
});
