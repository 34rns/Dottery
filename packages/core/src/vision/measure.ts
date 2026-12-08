import type { PixelBuffer } from "../model/schemas.js";
import { type PixelColor, type Rect, read, validateBuffer } from "../raster/internal.js";
import { checkColor, MAX_POINTS, matches, type PixelMatches, pixelKey } from "./internal.js";

export function boundingBox(buffer: PixelBuffer): Rect | null {
  validateBuffer(buffer);
  let left = buffer.width;
  let top = buffer.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < buffer.height; y++) {
    for (let x = 0; x < buffer.width; x++) {
      const index = y * buffer.width + x;
      if (buffer.data[buffer.colorMode === "rgba" ? index * 4 + 3 : index] === 0) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  return right === -1
    ? null
    : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export function colorCounts(buffer: PixelBuffer): { color: PixelColor; count: number }[] {
  validateBuffer(buffer);
  const counts = new Map<number, { color: PixelColor; count: number }>();
  for (let index = 0; index < buffer.width * buffer.height; index++) {
    const key = pixelKey(buffer, index);
    const found = counts.get(key);
    if (found) found.count++;
    else {
      if (counts.size >= 4096)
        throw new RangeError("Counts exceed 4096 unique colors; request a smaller region");
      counts.set(key, { color: read(buffer, index), count: 1 });
    }
  }
  return Array.from(counts.values());
}

export function findColor(
  buffer: PixelBuffer,
  color: PixelColor,
  limit = MAX_POINTS,
): PixelMatches {
  validateBuffer(buffer);
  checkColor(buffer.colorMode, color);
  const key =
    typeof color === "number"
      ? color
      : color.r * 16_777_216 + color.g * 65_536 + color.b * 256 + color.a;
  return matches(buffer.width, buffer.height, limit, (index) => pixelKey(buffer, index) === key);
}

/** The named axis is the reflected coordinate; count each differing pixel, including both sides. */
export function symmetryMismatches(
  buffer: PixelBuffer,
  axis: "x" | "y",
  limit = MAX_POINTS,
): PixelMatches {
  validateBuffer(buffer);
  if (axis !== "x" && axis !== "y") throw new TypeError("Symmetry axis must be x or y");
  return matches(buffer.width, buffer.height, limit, (index, x, y) => {
    const opposite =
      axis === "x"
        ? y * buffer.width + buffer.width - x - 1
        : (buffer.height - y - 1) * buffer.width + x;
    return pixelKey(buffer, index) !== pixelKey(buffer, opposite);
  });
}

export function diffBuffers(
  before: PixelBuffer,
  after: PixelBuffer,
  limit = MAX_POINTS,
): PixelMatches {
  validateBuffer(before);
  validateBuffer(after);
  if (before.colorMode !== after.colorMode)
    throw new TypeError("Diff buffers must have the same mode");
  if (before.width !== after.width || before.height !== after.height)
    throw new RangeError("Diff buffers must have the same dimensions");
  return matches(
    before.width,
    before.height,
    limit,
    (index) => pixelKey(before, index) !== pixelKey(after, index),
  );
}
