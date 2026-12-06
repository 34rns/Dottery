import { describe, expect, it } from "vitest";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import type { BlendMode, PixelBuffer, RGBA } from "../model/schemas.js";
import {
  type BlitOptions,
  type Brush,
  bayerPattern,
  blit,
  circle,
  clear,
  composite,
  copyRegion,
  customPattern,
  ellipse,
  type FloodOptions,
  fillRect,
  floodFill,
  fromAscii,
  getPixel,
  gradientFill,
  line,
  type PixelColor,
  pixelPerfect,
  polyline,
  type RasterMask,
  rectangle,
  type ShapeOptions,
  type StrokeOptions,
  setPixel,
  stamp,
  toAscii,
} from "./index.js";

const legend = { ".": 0, "#": 1, A: 2, B: 3 };

describe("runtime boundaries and offscreen work", () => {
  describe.each(["indexed", "rgba"] as const)("%s options containers", (mode) => {
    it.each(["blit", "line", "polyline", "rectangle", "ellipse", "circle", "floodFill"])(
      "%s rejects malformed options before changing pixels",
      (operation) => {
        const buffer = mode === "indexed" ? createIndexedBuffer(1, 1) : createRgbaBuffer(1, 1);
        const source = mode === "indexed" ? createIndexedBuffer(1, 1) : createRgbaBuffer(1, 1);
        const color = mode === "indexed" ? 1 : { r: 255, g: 0, b: 0, a: 255 };
        setPixel(source, 0, 0, color);
        const before = buffer.data.slice();
        const origin = { x: 0, y: 0 };
        const area = { ...origin, width: 1, height: 1 };
        const operations: Record<string, (options: unknown) => Set<number>> = {
          blit: (options) => blit(buffer, source, 0, 0, options as BlitOptions),
          line: (options) => line(buffer, origin, origin, color, options as StrokeOptions),
          polyline: (options) => polyline(buffer, [origin], color, options as StrokeOptions),
          rectangle: (options) => rectangle(buffer, area, color, options as ShapeOptions),
          ellipse: (options) => ellipse(buffer, area, color, options as ShapeOptions),
          circle: (options) => circle(buffer, origin, 0, color, options as ShapeOptions),
          floodFill: (options) => floodFill(buffer, origin, color, options as FloodOptions),
        };
        const draw = operations[operation] as (options: unknown) => Set<number>;
        for (const options of [false, true, 0, 42, "", "invalid", [], [1], null, () => ({})]) {
          expect(() => draw(options)).toThrow(TypeError);
          expect(buffer.data).toEqual(before);
        }
        expect(draw(undefined)).toEqual(new Set([0]));
        expect(getPixel(buffer, 0, 0)).toEqual(color);
        expect(draw({}).size).toBe(0);
      },
    );
  });

  it("rejects missing pixel-perfect samples rather than returning noninteger points", () => {
    expect(() => pixelPerfect(new Array(1))).toThrow();
  });

  it("returns an empty changed set when successive custom stamps restore the original pixels", () => {
    const buffer = fromAscii("#A", legend);
    const source = fromAscii("#A", legend);
    expect(
      line(buffer, { x: 0, y: 0 }, { x: 1, y: 0 }, 1, { brush: { kind: "custom", buffer: source } })
        .size,
    ).toBe(0);
    expect(toAscii(buffer, legend)).toBe("#A");
  });

  it("clips circles at the coordinate work limits while still validating their colors", () => {
    const buffer = createIndexedBuffer(1, 1);
    for (const x of [-1_000_000, 1_000_000]) {
      expect(circle(buffer, { x, y: 0 }, 1, 1).size).toBe(0);
    }
    expect(() => circle(buffer, { x: -1_000_000, y: 0 }, 1, 256)).toThrow();
    expect(toAscii(buffer, legend)).toBe(".");
  });

  it("rejects null optional values instead of silently applying defaults", () => {
    const buffer = fromAscii("#", legend);
    const nil = null as unknown as number;
    expect(() => clear(buffer, null as unknown as PixelColor)).toThrow();
    expect(() =>
      fillRect(buffer, { x: 0, y: 0, width: 1, height: 1 }, 2, null as unknown as RasterMask),
    ).toThrow();
    expect(() => blit(buffer, buffer, 0, 0, { mode: null as unknown as BlendMode })).toThrow();
    expect(() => blit(buffer, buffer, 0, 0, { opacity: nil })).toThrow();
    expect(() => floodFill(buffer, { x: 0, y: 0 }, 2, { tolerance: nil })).toThrow();
    expect(() =>
      line(buffer, { x: 0, y: 0 }, { x: 0, y: 0 }, 2, { brush: null as unknown as Brush }),
    ).toThrow();
    expect(toAscii(buffer, legend)).toBe("#");
  });

  it("returns padded regions entirely outside every edge, including a far negative origin", () => {
    const buffer = fromAscii("#", legend);
    for (const x of [-1_000_000, -1, 1, 1_000_000]) {
      const copy = copyRegion(buffer, { x, y: 0, width: 1, height: 1 });
      expect(copy && toAscii(copy, legend)).toBe(".");
    }
    for (const y of [-1_000_000, -1, 1, 1_000_000]) {
      const copy = copyRegion(buffer, { x: 0, y, width: 1, height: 1 });
      expect(copy && toAscii(copy, legend)).toBe(".");
    }
  });

  it("rejects malformed buffers, shared storage, geometry and late brush data before writes", () => {
    const buffer = fromAscii("..\n..", legend);
    const before = buffer.data.slice();
    const invalidBrush = {
      kind: "custom",
      buffer: { ...buffer, data: new Uint8Array(3) },
    } as Brush;
    expect(() =>
      line(buffer, { x: 0, y: 0 }, { x: 1, y: 1 }, 1, { brush: invalidBrush }),
    ).toThrow();
    expect(() =>
      polyline(
        buffer,
        [
          { x: 0, y: 0 },
          { x: 1, y: Number.NaN },
        ],
        1,
      ),
    ).toThrow();
    expect(() => rectangle(buffer, { x: 0, y: 0, width: 2, height: 1.5 }, 1)).toThrow();
    expect(() => ellipse(buffer, { x: 0, y: 0, width: 2, height: 2 }, 999)).toThrow();
    expect(() => stamp(buffer, { x: 0, y: 0 }, 1, { kind: "square", size: -1 })).toThrow();
    expect(() =>
      fillRect(buffer, { x: 0, y: 0, width: 2, height: 2 }, 1, {
        pattern: bayerPattern(2),
        coverage: 2,
      }),
    ).toThrow();
    expect(buffer.data).toEqual(before);
    const shared = {
      colorMode: "indexed",
      width: 2,
      height: 2,
      data: new Uint8Array(new SharedArrayBuffer(4)),
    } as PixelBuffer;
    expect(() => setPixel(shared, 0, 0, 1)).toThrow();
    expect([...shared.data]).toEqual([0, 0, 0, 0]);
  });

  it("rejects excessive stroke work before drawing its first otherwise valid segment", () => {
    const buffer = createIndexedBuffer(16, 16);
    const points = Array.from({ length: 5000 }, (_, i) => ({ x: i % 2 ? 15 : 0, y: 8 }));
    expect(() => polyline(buffer, points, 1, { brush: { kind: "square", size: 16 } })).toThrow();
    expect(buffer.data.some(Boolean)).toBe(false);
    expect(line(buffer, { x: -1_000_000, y: -1000 }, { x: 1_000_000, y: -1000 }, 1).size).toBe(0);
    expect(() => polyline(buffer, new Array(65537).fill({ x: 0, y: 0 }), 1)).toThrow();
  });

  it("clips custom stamped views before reads and snapshots all source pixels once per path", () => {
    const bytes = new Uint8Array([1, 2, 3, 0, 0]);
    const buffer: PixelBuffer = {
      colorMode: "indexed",
      width: 4,
      height: 1,
      data: bytes.subarray(1),
    };
    const source: PixelBuffer = {
      colorMode: "indexed",
      width: 3,
      height: 1,
      data: bytes.subarray(0, 3),
    };
    stamp(buffer, { x: 1, y: 0 }, 1, { kind: "custom", buffer: source });
    expect(toAscii(buffer, legend)).toBe("#AB.");
    const clipped = createIndexedBuffer(2, 2);
    stamp(clipped, { x: 0, y: 0 }, 1, { kind: "custom", buffer: fromAscii("#A\nB#", legend) });
    expect(toAscii(clipped, legend)).toBe("#.\n..");
    const zero = createIndexedBuffer(1, 1);
    expect(
      line(zero, { x: 0, y: 0 }, { x: 0, y: 0 }, 1, { brush: { kind: "circle", size: 0 } }).size,
    ).toBe(0);
    expect(toAscii(zero, legend)).toBe(".");
  });

  it("honors mask traversal in flood fill and leaves empty or wholly outside shapes unchanged", () => {
    const buffer = createIndexedBuffer(3, 3);
    floodFill(buffer, { x: 0, y: 0 }, 1, {
      mask: {
        pattern: customPattern([
          [0, 1],
          [1, 0],
        ]),
        coverage: 0.5,
      },
    });
    expect(toAscii(buffer, legend)).toBe("#.#\n.#.\n#.#");
    const before = buffer.data.slice();
    for (const draw of [ellipse, rectangle]) {
      expect(draw(buffer, { x: -10, y: -10, width: 3, height: 3 }, 2).size).toBe(0);
      expect(draw(buffer, { x: 0, y: 0, width: 3, height: 0 }, 2, { filled: true }).size).toBe(0);
    }
    expect(circle(buffer, { x: -10, y: -10 }, 2, 2).size).toBe(0);
    expect(
      gradientFill(
        buffer,
        { x: 10, y: 0, width: 3, height: 3 },
        { x: 0, y: 0 },
        { x: 1, y: 1 },
        1,
        2,
      ).size,
    ).toBe(0);
    expect(buffer.data).toEqual(before);
    const one = createIndexedBuffer(1, 1);
    circle(one, { x: 0, y: 0 }, 0, 1);
    expect(toAscii(one, legend)).toBe("#");
    expect(circle(one, { x: 0, y: 0 }, 0, 1).size).toBe(0);
    expect(pixelPerfect([{ x: 2, y: 2 }])).toEqual([{ x: 2, y: 2 }]);
  });
});

it("Bayer eight has the independently checked eighth-coverage placement", () => {
  const buffer = createIndexedBuffer(8, 8);
  fillRect(buffer, { x: 0, y: 0, width: 8, height: 8 }, 1, {
    pattern: bayerPattern(8),
    coverage: 0.125,
  });
  expect(toAscii(buffer, legend)).toBe(
    "#...#...\n........\n..#...#.\n........\n#...#...\n........\n..#...#.\n........",
  );
});

it("clipped major-axis Bresenham agrees with incremental error accumulation in every octant", () => {
  for (let x0 = -3; x0 <= 5; x0++) {
    for (let y0 = -3; y0 <= 5; y0++) {
      for (const end of [
        { x: -4, y: -1 },
        { x: -1, y: 6 },
        { x: 7, y: 2 },
        { x: 2, y: -4 },
      ]) {
        const buffer = createIndexedBuffer(3, 3);
        const expected = new Set<number>();
        const horizontal = Math.abs(end.x - x0) >= Math.abs(end.y - y0);
        let start = { x: x0, y: y0 };
        let finish = end;
        if (horizontal ? start.x > finish.x : start.y > finish.y) [start, finish] = [finish, start];
        const major = horizontal ? finish.x - start.x : finish.y - start.y;
        const minorDelta = horizontal ? finish.y - start.y : finish.x - start.x;
        let x = start.x;
        let y = start.y;
        let error = 0;
        for (let i = 0; i <= major; i++) {
          if (x >= 0 && x < 3 && y >= 0 && y < 3) expected.add(y * 3 + x);
          if (horizontal) x++;
          else y++;
          error += 2 * Math.abs(minorDelta);
          if (error >= major) {
            if (horizontal) y += Math.sign(minorDelta);
            else x += Math.sign(minorDelta);
            error -= 2 * major;
          }
        }
        expect(line(buffer, { x: x0, y: y0 }, end, 1)).toEqual(expected);
      }
    }
  }
});

describe("independent exact alpha and blend references", () => {
  it("quantizes straight RGB independently when a positive exact alpha rounds to zero", () => {
    expect(
      composite({ r: 0, g: 50, b: 100, a: 0 }, { r: 201, g: 17, b: 99, a: 1 }, "multiply", 1),
    ).toEqual({ r: 201, g: 17, b: 99, a: 0 });
    expect(
      composite({ r: 201, g: 17, b: 99, a: 1 }, { r: 0, g: 0, b: 0, a: 254 }, "erase"),
    ).toEqual({ r: 201, g: 17, b: 99, a: 0 });
  });
  const modes: BlendMode[] = [
    "normal",
    "multiply",
    "screen",
    "overlay",
    "add",
    "subtract",
    "erase",
  ];
  // BigInt reference retains rational overlap terms through the final rounded byte.
  function reference(d: RGBA, s: RGBA, mode: BlendMode, opacity: number): RGBA {
    const q = (n: bigint, denominator: bigint) =>
      Number((2n * n + denominator) / (2n * denominator));
    const sa = BigInt(s.a) * BigInt(opacity);
    const da = BigInt(d.a);
    if (sa === 0n) return { ...d };
    if (mode === "erase") {
      const numerator = da * (65025n - sa);
      const a = q(numerator, 65025n);
      return numerator ? { ...d, a } : { r: 0, g: 0, b: 0, a: 0 };
    }
    const denominator = 255n * sa + da * (65025n - sa);
    const a = q(denominator, 65025n);
    if (!denominator) return { r: 0, g: 0, b: 0, a: 0 };
    const channel = (back: number, front: number) => {
      const b = BigInt(back);
      const f = BigInt(front);
      let blend = f * 255n;
      if (mode === "multiply") blend = b * f;
      if (mode === "screen") blend = 65025n - (255n - b) * (255n - f);
      if (mode === "overlay")
        blend = back < 128 ? 2n * b * f : 65025n - 2n * (255n - b) * (255n - f);
      if (mode === "add") blend = BigInt(Math.min(255, back + front)) * 255n;
      if (mode === "subtract") blend = BigInt(Math.max(0, back - front)) * 255n;
      return q(
        sa * ((255n - da) * f * 255n + da * blend) + (65025n - sa) * da * b * 255n,
        denominator * 255n,
      );
    };
    return { r: channel(d.r, s.r), g: channel(d.g, s.g), b: channel(d.b, s.b), a };
  }

  it.each(modes)(
    "%s agrees with BigInt at alpha/opacity boundaries and both overlay branches",
    (mode) => {
      for (const alpha of [0, 1, 2, 63, 127, 128, 254, 255]) {
        for (const backAlpha of [0, 1, 127, 255]) {
          for (const opacity of [0, 1, 128, 254, 255]) {
            const source = { r: 251, g: 17, b: 128, a: alpha };
            const destination = { r: 3, g: 127, b: 128, a: backAlpha };
            expect(composite(destination, source, mode, opacity)).toEqual(
              reference(destination, source, mode, opacity),
            );
          }
        }
      }
    },
  );

  it("gives the explicit half-opacity blend golden and transparent blits return no changes", () => {
    expect(
      composite(
        { r: 100, g: 150, b: 200, a: 128 },
        { r: 200, g: 100, b: 50, a: 128 },
        "normal",
        128,
      ),
    ).toEqual({ r: 140, g: 130, b: 140, a: 160 });
    const source = createRgbaBuffer(1, 1);
    const buffer = createRgbaBuffer(1, 1);
    const hidden = { r: 73, g: 89, b: 101, a: 0 };
    setPixel(buffer, 0, 0, hidden);
    for (const mode of modes) expect(blit(buffer, source, 0, 0, { mode }).size).toBe(0);
    expect(getPixel(buffer, 0, 0)).toEqual(hidden);
  });
});
