import { type ColorMode, type PixelBuffer, rgbaSchema } from "../model/schemas.js";
import { integer, type PixelColor, type Point } from "../raster/internal.js";

export const MAX_TEXT_PIXELS = 4096;
export const MAX_POINTS = 4096;

export function checkColor(mode: ColorMode, color: PixelColor): void {
  if (mode === "rgba") rgbaSchema.parse(color);
  else integer(color as number, "palette index", 0, 255);
}

/** Pack all four bytes, including hidden transparent RGB, without signed bitwise coercion. */
export function pixelKey(buffer: PixelBuffer, index: number): number {
  if (buffer.colorMode === "indexed") return buffer.data[index] as number;
  const offset = index * 4;
  return (
    (buffer.data[offset] as number) * 16_777_216 +
    (buffer.data[offset + 1] as number) * 65_536 +
    (buffer.data[offset + 2] as number) * 256 +
    (buffer.data[offset + 3] as number)
  );
}

export interface PixelMatches {
  count: number;
  points: Point[];
  truncated: boolean;
}

export function matches(
  width: number,
  height: number,
  limit: number,
  predicate: (index: number, x: number, y: number) => boolean,
): PixelMatches {
  integer(limit, "point limit", 0, MAX_POINTS);
  const points: Point[] = [];
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!predicate(y * width + x, x, y)) continue;
      count++;
      if (points.length < limit) points.push({ x, y });
    }
  }
  return { count, points, truncated: count > points.length };
}
