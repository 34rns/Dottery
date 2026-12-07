import { z } from "zod";
import { rgbaToOklab } from "../color/index.js";
import { type Palette, paletteSchema, type RGBA, type RgbaBuffer } from "../model/schemas.js";

export const TRANSPARENT: RGBA = { r: 0, g: 0, b: 0, a: 0 };
// Bound histogram storage and nearest-search work independently of the 2048-side model limit.
export const MAX_UNIQUE_COLORS = 65_536;
export const MAX_COLOR_COMPARISONS = 16_777_216;
const optionsSchema = z.strictObject({ dither: z.boolean().optional() });
export type IndexOptions = z.infer<typeof optionsSchema>;
export type Vector = [number, number, number, number];

export function validateIndexOptions(options: IndexOptions | undefined): boolean {
  return options === undefined ? false : (optionsSchema.parse(options).dither ?? false);
}

export function validateIndexedPalette(palette: Palette): Palette {
  const result = paletteSchema.parse(palette);
  if (result.colors[0]?.a !== 0)
    throw new RangeError("Indexed palette entry zero must be transparent");
  return result;
}

export function plainColor(color: RGBA): RGBA {
  return { r: color.r, g: color.g, b: color.b, a: color.a };
}

export function readColor(buffer: RgbaBuffer, offset: number): RGBA {
  return {
    r: buffer.data[offset] as number,
    g: buffer.data[offset + 1] as number,
    b: buffer.data[offset + 2] as number,
    a: buffer.data[offset + 3] as number,
  };
}

export function colorKey(color: RGBA): number {
  return color.r * 16_777_216 + color.g * 65_536 + color.b * 256 + color.a;
}

export function vector(color: RGBA): Vector {
  const lab = rgbaToOklab(plainColor(color));
  return [lab.l, lab.a, lab.b, lab.alpha];
}

export function distance(left: Vector, right: Vector): number {
  let sum = 0;
  for (let c = 0; c < 4; c++) sum += ((left[c] as number) - (right[c] as number)) ** 2;
  return sum;
}

export function guardComparisons(colors: number, entries: number): void {
  if (colors * entries > MAX_COLOR_COMPARISONS)
    throw new RangeError("Image nearest-color work exceeds 16,777,216 comparisons");
}
