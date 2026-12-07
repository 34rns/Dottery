import { describe, expect, it } from "vitest";
import type { RGBA } from "../model/schemas.js";
import {
  colorDistance,
  hexToRgba,
  hslToRgba,
  hsvToRgba,
  oklabToRgba,
  rgbaToHex,
  rgbaToHsl,
  rgbaToHsv,
  rgbaToOklab,
} from "./index.js";

describe("byte and hex colors", () => {
  it.each([
    ["f80", { r: 255, g: 136, b: 0, a: 255 }, "#ff8800ff"],
    ["#AbC4", { r: 170, g: 187, b: 204, a: 68 }, "#aabbcc44"],
    ["102030", { r: 16, g: 32, b: 48, a: 255 }, "#102030ff"],
    ["#10203080", { r: 16, g: 32, b: 48, a: 128 }, "#10203080"],
  ])("decodes standard hex %s", (hex, color, canonical) => {
    expect(hexToRgba(hex)).toEqual(color);
    expect(rgbaToHex(color)).toBe(canonical);
  });
  it.each(["", "#12", "12345", "#123456789", "gggggg", " #fff", "#fff\n"])(
    "rejects malformed hex %j",
    (hex) => expect(() => hexToRgba(hex)).toThrow(),
  );
  it("rejects invalid channels and unknown properties", () => {
    for (const color of [
      { r: 0.5, g: 0, b: 0, a: 255 },
      { r: 0, g: -1, b: 0, a: 255 },
      { r: 0, g: 0, b: 256, a: 255 },
      { r: 0, g: 0, b: 0, a: Number.NaN },
      { r: 0, g: 0, b: 0, a: 0, name: "hidden" },
    ])
      expect(() => rgbaToHex(color)).toThrow();
  });
});

describe("HSV/HSL normalized components and degree hue", () => {
  it("converts literal primaries and gray with alpha", () => {
    expect(rgbaToHsv({ r: 0, g: 255, b: 0, a: 128 })).toEqual({
      h: 120,
      s: 1,
      v: 1,
      alpha: 128 / 255,
    });
    expect(rgbaToHsl({ r: 0, g: 0, b: 255, a: 255 })).toEqual({ h: 240, s: 1, l: 0.5, alpha: 1 });
    expect(rgbaToHsl({ r: 128, g: 128, b: 128, a: 0 })).toEqual({
      h: 0,
      s: 0,
      l: 128 / 255,
      alpha: 0,
    });
    expect(hsvToRgba({ h: 60, s: 1, v: 1, alpha: 0.5 })).toEqual({ r: 255, g: 255, b: 0, a: 128 });
    expect(hslToRgba({ h: 180, s: 1, l: 0.25, alpha: 1 })).toEqual({
      r: 0,
      g: 128,
      b: 128,
      a: 255,
    });
  });
  it("round trips an independently enumerated byte grid without losing alpha", () => {
    for (const r of [0, 1, 17, 128, 254, 255])
      for (const g of [0, 1, 127, 254, 255])
        for (const b of [0, 32, 128, 255]) {
          const color = { r, g, b, a: 73 };
          expect(hsvToRgba(rgbaToHsv(color))).toEqual(color);
          expect(hslToRgba(rgbaToHsl(color))).toEqual(color);
        }
  });
  it.each([-1, 360, Number.NaN, Number.POSITIVE_INFINITY])("rejects invalid hue %s", (h) => {
    expect(() => hsvToRgba({ h, s: 1, v: 1, alpha: 1 })).toThrow();
    expect(() => hslToRgba({ h, s: 1, l: 0.5, alpha: 1 })).toThrow();
  });
  it("validates normalized components and object shape", () => {
    expect(() => hsvToRgba({ h: 0, s: 1.01, v: 1, alpha: 1 })).toThrow();
    expect(() => hsvToRgba({ h: 0, s: 1, v: -0.01, alpha: 1 })).toThrow();
    expect(() => hslToRgba({ h: 0, s: 1, l: 0.5, alpha: -1 })).toThrow();
    expect(() => hslToRgba({ h: 0, s: 1, l: Number.NaN, alpha: 1 })).toThrow();
  });
});

describe("OKLab", () => {
  it.each([
    [{ r: 255, g: 0, b: 0, a: 255 }, [0.62795536, 0.22486306, 0.1258463]],
    [{ r: 0, g: 255, b: 0, a: 128 }, [0.86643961, -0.23388757, 0.17949848]],
    [{ r: 0, g: 0, b: 255, a: 0 }, [0.45201372, -0.03245698, -0.31152815]],
  ] satisfies [RGBA, number[]][])("matches published sRGB primary coordinates", (color, want) => {
    const lab = rgbaToOklab(color);
    expect(lab.l).toBeCloseTo(want[0] as number, 7);
    expect(lab.a).toBeCloseTo(want[1] as number, 7);
    expect(lab.b).toBeCloseTo(want[2] as number, 7);
    expect(lab.alpha).toBe(color.a / 255);
    expect(oklabToRgba(lab)).toEqual(color);
  });
  it("round trips mixed byte colors and clips out of gamut at final RGB", () => {
    for (const color of [
      { r: 0, g: 0, b: 0, a: 0 },
      { r: 255, g: 255, b: 255, a: 255 },
      { r: 15, g: 126, b: 201, a: 73 },
      { r: 199, g: 37, b: 83, a: 1 },
    ])
      expect(oklabToRgba(rgbaToOklab(color))).toEqual(color);
    expect(oklabToRgba({ l: 1, a: 0, b: 0, alpha: 0.5 })).toEqual({
      r: 255,
      g: 255,
      b: 255,
      a: 128,
    });
    expect(oklabToRgba({ l: 0, a: 0.5, b: 0.5, alpha: 1 })).toMatchObject({ b: 0, a: 255 });
  });
  it("rejects out of range or nonfinite Lab", () => {
    for (const lab of [
      { l: -1, a: 0, b: 0, alpha: 1 },
      { l: 1.01, a: 0, b: 0, alpha: 1 },
      { l: 0.5, a: -0.51, b: 0, alpha: 1 },
      { l: 0.5, a: 0, b: Number.NaN, alpha: 1 },
    ])
      expect(() => oklabToRgba(lab)).toThrow();
  });
  it("uses squared Lab and normalized alpha distance, ignoring hidden transparent RGB", () => {
    const black = { r: 0, g: 0, b: 0, a: 255 };
    expect(colorDistance(black, black)).toBe(0);
    expect(colorDistance(black, { ...black, a: 128 })).toBeCloseTo((127 / 255) ** 2, 14);
    expect(colorDistance({ r: 255, g: 17, b: 83, a: 0 }, { ...black, a: 0 })).toBe(0);
    expect(colorDistance(black, { r: 255, g: 255, b: 255, a: 255 })).toBeCloseTo(1, 6);
  });
});
