import { describe, expect, it } from "vitest";
import { rgbaToHex } from "../color/index.js";
import { createRgbaBuffer } from "../model/factories.js";
import type { RgbaBuffer } from "../model/schemas.js";
import { fromAscii, toAscii } from "../raster/index.js";
import { adjustBuffer, validateAdjustmentOperation } from "./index.js";

const zero = { r: 0, g: 0, b: 0, a: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 255 };
const legend = { ".": zero, R: red, B: blue };
const image = (text: string) => fromAscii(text, legend, "rgba") as RgbaBuffer;

describe("copy adjustments", () => {
  it("shifts HSV hue and adds saturation/brightness with alpha and hidden RGB preserved", () => {
    const source = createRgbaBuffer(
      3,
      1,
      new Uint8ClampedArray([255, 0, 0, 128, 91, 72, 53, 0, 128, 128, 128, 255]),
    );
    const before = [...source.data];
    expect([
      ...adjustBuffer(source, { type: "hsb", hue: 120, saturation: 0, brightness: 0 }).data,
    ]).toEqual([0, 255, 0, 128, 91, 72, 53, 0, 128, 128, 128, 255]);
    expect([
      ...adjustBuffer(image("R"), { type: "hsb", hue: -360, saturation: -1, brightness: -0.5 })
        .data,
    ]).toEqual([128, 128, 128, 255]);
    expect([
      ...adjustBuffer(image("R"), { type: "hsb", hue: 360, saturation: 1, brightness: 1 }).data,
    ]).toEqual([255, 0, 0, 255]);
    expect([...source.data]).toEqual(before);
  });

  it("inverts visible RGB exactly and leaves alpha/transparent hidden RGB alone", () => {
    const source = createRgbaBuffer(2, 1, new Uint8ClampedArray([17, 34, 51, 7, 9, 8, 7, 0]));
    const result = adjustBuffer(source, { type: "invert" });
    expect([...result.data]).toEqual([238, 221, 204, 7, 9, 8, 7, 0]);
    expect([...source.data]).toEqual([17, 34, 51, 7, 9, 8, 7, 0]);
    expect(result.data.buffer).not.toBe(source.data.buffer);
    expect(
      rgbaToHex({
        r: result.data[0] as number,
        g: result.data[1] as number,
        b: result.data[2] as number,
        a: result.data[3] as number,
      }),
    ).toBe("#eeddcc07");
  });

  it.each([
    ["inner", 4, ".....\n.BBB.\n.BRB.\n.BBB.\n....."],
    ["inner", 8, ".....\n.BBB.\n.BRB.\n.BBB.\n....."],
    ["outer", 4, ".BBB.\nBRRRB\nBRRRB\nBRRRB\n.BBB."],
    ["outer", 8, "BBBBB\nBRRRB\nBRRRB\nBRRRB\nBBBBB"],
    ["both", 4, ".BBB.\nBBBBB\nBBRBB\nBBBBB\n.BBB."],
    ["both", 8, "BBBBB\nBBBBB\nBBRBB\nBBBBB\nBBBBB"],
  ] as const)(
    "draws %s outline with %i neighbors from immutable source",
    (placement, neighbors, expected) => {
      const source = image(".....\n.RRR.\n.RRR.\n.RRR.\n.....");
      const before = [...source.data];
      const result = adjustBuffer(source, { type: "outline", placement, neighbors, color: blue });
      expect(toAscii(result, legend)).toBe(expected);
      expect([...source.data]).toEqual(before);
      expect([result.width, result.height]).toEqual([5, 5]);
    },
  );

  it("distinguishes diagonal inner neighbors and clips outlines at the canvas edge", () => {
    const source = image(".RR\nRRR\nRRR");
    expect(
      toAscii(
        adjustBuffer(source, { type: "outline", placement: "inner", neighbors: 4, color: blue }),
        legend,
      ),
    ).toBe(".BB\nBRB\nBBB");
    expect(
      toAscii(
        adjustBuffer(source, { type: "outline", placement: "inner", neighbors: 8, color: blue }),
        legend,
      ),
    ).toBe(".BB\nBBB\nBBB");
    expect(
      toAscii(
        adjustBuffer(image("R"), {
          type: "outline",
          placement: "outer",
          neighbors: 8,
          color: blue,
        }),
        legend,
      ),
    ).toBe("R");
  });

  it("places only a one-pixel hard shadow behind original visible pixels without cascading", () => {
    const source = image("RR.\n...\n...");
    expect(toAscii(adjustBuffer(source, { type: "shadow", color: blue }), legend)).toBe(
      "RR.\n.BB\n...",
    );
    expect(
      toAscii(adjustBuffer(image(".RR"), { type: "shadow", color: blue, dx: -1, dy: 0 }), legend),
    ).toBe("BRR");
    expect(toAscii(adjustBuffer(image("R"), { type: "shadow", color: blue }), legend)).toBe("R");
  });

  it.each([
    [4, "...\n.R.\n.RR"],
    [8, "R..\n.R.\n.RR"],
  ] as const)("cleans orphans with %i neighbors using source visibility", (neighbors, expected) => {
    const source = image("R..\n.R.\n.RR");
    // A four-connected pair survives; diagonal-only contact protects the corner only in 8 mode.
    expect(toAscii(adjustBuffer(source, { type: "cleanup", neighbors }), legend)).toBe(expected);
    expect(toAscii(source, legend)).toBe("R..\n.R.\n.RR");
    expect(toAscii(adjustBuffer(image("R"), { type: "cleanup", neighbors }), legend)).toBe(".");
  });

  it("uses positive alpha for effect membership and copies exact effect color alpha", () => {
    const source = createRgbaBuffer(2, 1, new Uint8ClampedArray([255, 0, 0, 1, 99, 88, 77, 0]));
    expect([
      ...adjustBuffer(source, { type: "shadow", dx: 1, dy: 0, color: { ...blue, a: 7 } }).data,
    ]).toEqual([255, 0, 0, 1, 0, 0, 255, 7]);
    expect([...adjustBuffer(source, { type: "cleanup", neighbors: 4 }).data]).toEqual([
      0, 0, 0, 0, 99, 88, 77, 0,
    ]);
  });

  it("reads frozen buffers and operations without writing source or changing canvas size", () => {
    const source = Object.freeze(image(".R.\n.R.\n..."));
    const before = [...source.data];
    const color = Object.freeze({ ...blue });
    const operations = [
      { type: "hsb", hue: 20, saturation: -0.5, brightness: 0.25 },
      { type: "invert" },
      { type: "outline", placement: "both", neighbors: 8, color },
      { type: "shadow", dx: -1, dy: -1, color },
      { type: "cleanup", neighbors: 4 },
    ];
    for (const operation of operations) {
      const result = adjustBuffer(source, validateAdjustmentOperation(Object.freeze(operation)));
      expect([...source.data]).toEqual(before);
      expect([result.width, result.height, result.data.length]).toEqual([3, 3, 36]);
      expect(result.data.buffer).not.toBe(source.data.buffer);
    }
  });
});

describe("adjustment validation", () => {
  it("rejects accessors and inherited color channels before evaluating them", () => {
    let calls = 0;
    const color = {
      ...blue,
      get r() {
        calls++;
        return 0;
      },
    };
    expect(() => validateAdjustmentOperation({ type: "shadow", color })).toThrow();
    expect(calls).toBe(0);
    expect(() =>
      validateAdjustmentOperation({ type: "shadow", color: Object.create(blue) }),
    ).toThrow();
  });

  it("returns an independently owned strict operation including its nested color", () => {
    const input = { type: "outline", placement: "outer", neighbors: 4, color: { ...blue } };
    const parsed = validateAdjustmentOperation(input);
    input.color.b = 0;
    expect(parsed).toEqual({ type: "outline", placement: "outer", neighbors: 4, color: blue });
  });

  it.each([
    null,
    [],
    { type: "invert", extra: true },
    { type: "hsb", hue: 361, saturation: 0, brightness: 0 },
    { type: "hsb", hue: 0, saturation: -1.1, brightness: 0 },
    { type: "hsb", hue: 0, saturation: 0, brightness: Number.NaN },
    { type: "outline", placement: "elsewhere", neighbors: 4, color: blue },
    { type: "outline", placement: "both", neighbors: 6, color: blue },
    { type: "shadow", dx: 0, dy: 0, color: blue },
    { type: "shadow", dx: 0.5, color: blue },
    { type: "shadow", dx: 2, color: blue },
    { type: "shadow", color: { ...blue, a: -1 } },
    { type: "shadow", color: { ...blue, name: "label" } },
    { type: "cleanup", neighbors: 0 },
  ])("rejects malformed operations %#", (input) => {
    expect(() => validateAdjustmentOperation(input)).toThrow();
  });
});
