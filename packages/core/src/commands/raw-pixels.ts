import { z } from "zod";
import { hexToRgba, rgbaToHex } from "../color/index.js";
import { dimensionSchema, MAX_DIMENSION, type PixelBuffer } from "../model/schemas.js";
import {
  equal,
  type PixelColor,
  type Rect,
  read,
  validateBuffer,
  write,
} from "../raster/internal.js";

export const MAX_RAW_PIXELS = 262_144;
export const MAX_RAW_RUNS = 16_384;
const coordinate = z
  .number()
  .int()
  .min(0)
  .max(MAX_DIMENSION - 1);
export const rawPixelRegionSchema = z
  .strictObject({ x: coordinate, y: coordinate, width: dimensionSchema, height: dimensionSchema })
  .refine(({ width, height }) => width * height <= MAX_RAW_PIXELS, {
    message: `Raw region exceeds ${MAX_RAW_PIXELS} pixels; use a smaller region`,
  });
const rawRun = z.tuple([
  z.number().int().min(1).max(MAX_RAW_PIXELS),
  z.union([z.string().regex(/^#[\da-f]{8}$/i), z.number().int().min(0).max(255)]),
]);
export const rawPixelRunsSchema = z.array(rawRun).min(1).max(MAX_RAW_RUNS);
type RawRun = z.infer<typeof rawRun>;

function checkBounds(buffer: PixelBuffer, { x, y, width, height }: Rect): void {
  if (x + width > buffer.width || y + height > buffer.height)
    throw new RangeError("Raw region must lie inside the addressed image cel");
}

/** Encode row-major native bytes; runs may span the end of a region row. */
export function encodePixelRuns(buffer: PixelBuffer, input: Rect): RawRun[] {
  validateBuffer(buffer);
  const region = rawPixelRegionSchema.parse(input);
  checkBounds(buffer, region);
  const { x, y, width, height } = region;
  const runs: RawRun[] = [];
  let previous: PixelColor | undefined;
  let run: RawRun | undefined;
  for (let row = y; row < y + height; row++) {
    for (let index = row * buffer.width + x, end = index + width; index < end; index++) {
      const color = read(buffer, index);
      if (run && previous !== undefined && equal(previous, color)) run[0]++;
      else {
        if (runs.length === MAX_RAW_RUNS)
          throw new RangeError(`Raw region exceeds ${MAX_RAW_RUNS} runs; use a smaller region`);
        run = [1, typeof color === "number" ? color : rgbaToHex(color)];
        runs.push(run);
        previous = color;
      }
    }
  }
  return runs;
}

/** Apply validated run descriptors to a staged cel, replacing all channels including alpha. */
export function writePixelRuns(
  buffer: PixelBuffer,
  region: Rect,
  runs: RawRun[],
  validateColor: (color: PixelColor) => void,
): Set<number> {
  checkBounds(buffer, region);
  let remaining = region.width * region.height;
  const decoded = runs.map(([count, value]): [number, PixelColor] => {
    remaining -= count;
    if (remaining < 0) throw new RangeError("Raw run counts exceed the region pixel count");
    const color = typeof value === "number" ? value : hexToRgba(value);
    validateColor(color);
    return [count, color];
  });
  if (remaining !== 0) throw new RangeError("Raw run counts must fill the region exactly");

  const changed = new Set<number>();
  const { x, y, width } = region;
  let offset = 0;
  for (const [count, color] of decoded) {
    for (let end = offset + count; offset < end; offset++) {
      const index = (y + Math.floor(offset / width)) * buffer.width + x + (offset % width);
      write(buffer, index, color, changed);
    }
  }
  return changed;
}
