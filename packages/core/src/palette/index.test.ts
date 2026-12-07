import { describe, expect, it } from "vitest";
import { rgbaToHsl } from "../color/index.js";
import { type Palette, type PaletteColor, paletteSchema } from "../model/schemas.js";
import {
  editPalette,
  findNearestColor,
  generateRamp,
  starterPalettes,
  validatePaletteOperation,
} from "./index.js";

const clear = { r: 0, g: 0, b: 0, a: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const green = { r: 0, g: 255, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 255 };
const palette = (): Palette => ({
  id: "sample",
  name: "Sample",
  colors: [
    { ...clear, name: "Clear" },
    { ...red, name: "Red" },
    { ...green, name: "Green" },
    { ...blue, name: "Blue" },
  ],
});

describe("palette matching and ownership", () => {
  it("accepts named entries and chooses the first exact tie", () => {
    const input = palette();
    input.colors.push({ ...red, name: "Another red" });
    expect(findNearestColor(input, red)).toBe(1);
    expect(findNearestColor(input, { r: 255, g: 125, b: 23, a: 0 })).toBe(0);
    expect(() => findNearestColor({ ...input, colors: [] }, red)).toThrow();
  });
  it("validates and owns operation arrays and colors", () => {
    const source = { type: "reorder", order: [0, 2, 1] };
    const operation = validatePaletteOperation(source);
    source.order[0] = 2;
    expect(operation).toEqual({ type: "reorder", order: [0, 2, 1] });
    const colorInput = { type: "add", color: { ...red, name: "Red" } };
    const parsed = validatePaletteOperation(colorInput);
    colorInput.color.r = 0;
    expect(parsed).toEqual({ type: "add", color: { ...red, name: "Red" } });
  });
  it.each([
    { type: "unknown" },
    { type: "merge", extra: true },
    { type: "remove", index: -1 },
    { type: "remove", index: 0.5 },
    { type: "reorder", order: [0, 0] },
    { type: "reorder", order: [] },
    { type: "rename", index: 0, name: " " },
    { type: "set", index: 0, color: { ...red, a: 256 } },
    { type: "sort", by: "red" },
  ])("rejects malformed operation %j", (operation) =>
    expect(() => validatePaletteOperation(operation)).toThrow(),
  );
  it("rejects class and accessor operations without invoking getters", () => {
    let called = false;
    expect(() =>
      validatePaletteOperation({
        get type() {
          called = true;
          return "merge";
        },
      }),
    ).toThrow();
    expect(called).toBe(false);
    expect(() => validatePaletteOperation(new Map())).toThrow();
  });
});

describe("palette edits return complete old-to-new maps", () => {
  it("adds, renames, and sets without mutating existing colors or labels", () => {
    const input = palette();
    const added = editPalette(input, { type: "add", color: { r: 255, g: 255, b: 255, a: 255 } });
    expect(added.remap).toEqual([0, 1, 2, 3]);
    expect(added.palette.colors).toHaveLength(5);
    const renamed = editPalette(input, { type: "rename", index: 1, name: "Flame" });
    expect(renamed.palette.colors[1]).toEqual({ ...red, name: "Flame" });
    const changed = editPalette(input, { type: "set", index: 1, color: blue });
    expect(changed.palette.colors[1]).toEqual(blue);
    expect(input).toEqual(palette());
    (changed.palette.colors[0] as PaletteColor).r = 7;
    expect(input.colors[0]?.r).toBe(0);
    expect(changed.palette.id).toBe("sample");
    expect(changed.palette.name).toBe("Sample");
  });
  it("reorders by a permutation with a reversible old-index map", () => {
    const result = editPalette(palette(), { type: "reorder", order: [0, 3, 1, 2] });
    expect(result.remap).toEqual([0, 2, 3, 1]);
    expect(result.palette.colors).toEqual([
      palette().colors[0],
      palette().colors[3],
      palette().colors[1],
      palette().colors[2],
    ]);
    expect(() => editPalette(palette(), { type: "reorder", order: [0, 1] })).toThrow();
    expect(() => editPalette(palette(), { type: "reorder", order: [0, 1, 2, 4] })).toThrow();
  });
  it("removes a color by nearest remaining match, with stable ties", () => {
    const input: Palette = {
      id: "p",
      name: "P",
      colors: [clear, red, { ...red, name: "duplicate" }, blue],
    };
    expect(editPalette(input, { type: "remove", index: 1 }).remap).toEqual([0, 1, 1, 2]);
    expect(() =>
      editPalette({ ...input, colors: [clear] }, { type: "remove", index: 0 }),
    ).toThrow();
    expect(() => editPalette(input, { type: "remove", index: 4 })).toThrow();
  });
  it("merges only exact RGBA duplicates and retains first labels", () => {
    const input = palette();
    input.colors.push(
      { ...red, name: "duplicate" },
      { ...red, a: 128 },
      { r: 1, g: 0, b: 0, a: 0 },
    );
    const result = editPalette(input, { type: "merge" });
    expect(result.remap).toEqual([0, 1, 2, 3, 1, 4, 5]);
    expect(result.palette.colors[1]?.name).toBe("Red");
    expect(result.palette.colors).toHaveLength(6);
  });
  it("sorts stably by hue or perceptual lightness, keeping entry zero fixed", () => {
    const input: Palette = {
      id: "p",
      name: "P",
      colors: [clear, blue, green, red, { ...red, name: "tie" }],
    };
    expect(editPalette(input, { type: "sort", by: "hue" }).remap).toEqual([0, 4, 3, 1, 2]);
    expect(editPalette(input, { type: "sort", by: "lightness" }).remap).toEqual([0, 1, 4, 2, 3]);
    expect(input.colors[1]).toEqual(blue);
  });
  it("enforces palette size and edit indices", () => {
    expect(() =>
      editPalette(
        { id: "p", name: "P", colors: Array.from({ length: 256 }, () => red) },
        { type: "add", color: blue },
      ),
    ).toThrow();
    expect(() => editPalette(palette(), { type: "rename", index: 7, name: "Missing" })).toThrow();
    expect(() => editPalette(palette(), { type: "set", index: 7, color: red })).toThrow();
  });
});

describe("color ramps", () => {
  it("returns an owned base for count one", () => {
    const result = generateRamp(red, 1);
    expect(result).toEqual([red]);
    expect(result[0]).not.toBe(red);
  });
  it("supports the full 256-color ramp budget", () => {
    const ramp = generateRamp(red, 256);
    expect(ramp).toHaveLength(256);
    expect(ramp[0]).toEqual({ r: 51, g: 0, b: 26, a: 255 });
  });
  it("spans requested lightness and shifts cool shadows/warm highlights", () => {
    const ramp = generateRamp({ ...green, a: 73 }, 3);
    expect(ramp).toEqual([
      { r: 0, g: 51, b: 26, a: 73 },
      { r: 13, g: 255, b: 13, a: 73 },
      { r: 237, g: 255, b: 230, a: 73 },
    ]);
    expect(ramp.map((color) => color.a)).toEqual([73, 73, 73]);
    const hsl = ramp.map(rgbaToHsl);
    expect(Math.abs((hsl[0]?.h as number) - 150)).toBeLessThan(1);
    expect(hsl[0]?.l).toBeCloseTo(0.1, 2);
    expect(hsl[1]?.h).toBeCloseTo(120, 0);
    expect(Math.abs((hsl[2]?.h as number) - 102.5)).toBeLessThan(2);
    expect(hsl[2]?.l).toBeCloseTo(0.95, 2);
  });
  it("honors explicit endpoint hues, strength, lightness and zero shift", () => {
    const ramp = generateRamp(red, 2, {
      shadowHue: 300,
      highlightHue: 60,
      hueShift: 1,
      minLightness: 0.25,
      maxLightness: 0.75,
    });
    expect(ramp).toEqual([
      { r: 128, g: 0, b: 128, a: 255 },
      { r: 255, g: 255, b: 128, a: 255 },
    ]);
    expect(generateRamp(red, 2, { hueShift: 0 })).toEqual([
      { r: 51, g: 0, b: 0, a: 255 },
      { r: 255, g: 230, b: 230, a: 255 },
    ]);
  });
  it.each([
    { count: 0 },
    { count: 257 },
    { count: 1.5 },
    { count: 2, options: { hueShift: 2 } },
    { count: 2, options: { shadowHue: 360 } },
    { count: 2, options: { maxLightness: Number.NaN } },
    { count: 2, options: { minLightness: 0.8, maxLightness: 0.2 } },
  ])("rejects invalid ramp request %j", ({ count, options }) =>
    expect(() => generateRamp(red, count, options)).toThrow(),
  );
});

describe("original starter sets", () => {
  it("provides five distinct usable owned sets with transparent zero", () => {
    const sets = starterPalettes();
    expect(sets).toHaveLength(5);
    expect(new Set(sets.map((set) => set.id)).size).toBe(5);
    expect(new Set(sets.map((set) => JSON.stringify(set.colors))).size).toBe(5);
    for (const set of sets) {
      expect(paletteSchema.safeParse(set).success).toBe(true);
      expect(set.colors[0]?.a).toBe(0);
      expect(set.colors.length).toBeGreaterThan(3);
    }
    ((sets[0] as Palette).colors[0] as PaletteColor).r = 99;
    (sets[0] as Palette).name = "changed";
    expect(starterPalettes()[0]?.colors[0]?.r).toBe(0);
    expect(starterPalettes()[0]?.name).not.toBe("changed");
    expect(sets[1]?.colors[0]?.r).toBe(0);
  });
});
