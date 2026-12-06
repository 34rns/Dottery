import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import { MAX_DIMENSION, type PixelBuffer } from "../model/schemas.js";
import {
  clipped,
  integer,
  type PixelColor,
  point,
  type Rect,
  read,
  rect,
  validateBuffer,
  validateColor,
  write,
} from "./internal.js";
import { covered, type RasterMask, validateMask } from "./pattern.js";

/** Bounds-safe read; outside returns undefined. RGBA values are detached copies. */
export function getPixel(buffer: PixelBuffer, x: number, y: number): PixelColor | undefined {
  validateBuffer(buffer);
  point({ x, y });
  return x < 0 || y < 0 || x >= buffer.width || y >= buffer.height
    ? undefined
    : read(buffer, y * buffer.width + x);
}

/** Exact replacement, without alpha compositing. All mutations return changed pixel indices. */
export function setPixel(
  buffer: PixelBuffer,
  x: number,
  y: number,
  color: PixelColor,
): Set<number> {
  validateBuffer(buffer);
  point({ x, y });
  validateColor(buffer, color);
  const changed = new Set<number>();
  if (x >= 0 && y >= 0 && x < buffer.width && y < buffer.height) {
    write(buffer, y * buffer.width + x, color, changed);
  }
  return changed;
}

/** Nonnegative extents; zero area is a no-op; outside coordinates clip to the canvas. */
export function fillRect(
  buffer: PixelBuffer,
  area: Rect,
  color: PixelColor,
  mask?: RasterMask,
): Set<number> {
  validateBuffer(buffer);
  rect(area);
  validateColor(buffer, color);
  validateMask(mask);
  const bounds = clipped(buffer, area);
  const changed = new Set<number>();
  for (let y = bounds.y; y < bounds.y + bounds.height; y++) {
    for (let x = bounds.x; x < bounds.x + bounds.width; x++) {
      if (covered(mask, x, y)) write(buffer, y * buffer.width + x, color, changed);
    }
  }
  return changed;
}

export function clear(buffer: PixelBuffer, color?: PixelColor): Set<number> {
  return fillRect(
    buffer,
    { x: 0, y: 0, width: buffer.width, height: buffer.height },
    color === undefined ? (buffer.colorMode === "indexed" ? 0 : { r: 0, g: 0, b: 0, a: 0 }) : color,
  );
}

/** Independent requested-size copy with zero padding; empty area returns undefined. */
export function copyRegion(buffer: PixelBuffer, area: Rect): PixelBuffer | undefined {
  validateBuffer(buffer);
  rect(area);
  integer(area.width, "copy width", 0, MAX_DIMENSION);
  integer(area.height, "copy height", 0, MAX_DIMENSION);
  if (area.width === 0 || area.height === 0) return undefined;
  const result =
    buffer.colorMode === "rgba"
      ? createRgbaBuffer(area.width, area.height)
      : createIndexedBuffer(area.width, area.height);
  const bounds = clipped(buffer, area);
  const stride = buffer.colorMode === "rgba" ? 4 : 1;
  if (bounds.width === 0 || bounds.height === 0) return result;
  for (let y = bounds.y; y < bounds.y + bounds.height; y++) {
    const start = (y * buffer.width + bounds.x) * stride;
    const target = ((y - area.y) * area.width + bounds.x - area.x) * stride;
    result.data.set(buffer.data.subarray(start, start + bounds.width * stride), target);
  }
  return result;
}
