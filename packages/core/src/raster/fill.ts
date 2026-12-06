import type { PixelBuffer } from "../model/schemas.js";
import {
  clipped,
  integer,
  type PixelColor,
  type Point,
  point,
  type Rect,
  read,
  rect,
  validateBuffer,
  validateColor,
  validateOptions,
  write,
} from "./internal.js";
import {
  bayerPattern,
  covered,
  type DitherPattern,
  type RasterMask,
  threshold,
  validateMask,
  validatePattern,
} from "./pattern.js";

export interface FloodOptions {
  contiguous?: boolean;
  tolerance?: number;
  mask?: RasterMask;
}

function within(a: PixelColor, b: PixelColor, tolerance: number): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= tolerance;
  if (typeof a === "number" || typeof b === "number") return false;
  return (
    Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b), Math.abs(a.a - b.a)) <=
    tolerance
  );
}

/** Four-connected scanline traversal, or global replacement of the original seed value.
 * Tolerance 0..255 is inclusive max-channel distance (RGBA, including hidden RGB) or
 * numeric index distance (indexed, without palette lookup). A mask never blocks traversal.
 */
export function floodFill(
  buffer: PixelBuffer,
  seed: Point,
  color: PixelColor,
  options: FloodOptions = {},
): Set<number> {
  validateBuffer(buffer);
  point(seed);
  validateColor(buffer, color);
  validateOptions(options);
  const tolerance = options.tolerance === undefined ? 0 : options.tolerance;
  integer(tolerance, "tolerance", 0, 255);
  if (options.contiguous !== undefined && typeof options.contiguous !== "boolean")
    throw new TypeError("contiguous must be boolean");
  validateMask(options.mask);
  const changed = new Set<number>();
  if (seed.x < 0 || seed.y < 0 || seed.x >= buffer.width || seed.y >= buffer.height) return changed;
  const target = read(buffer, seed.y * buffer.width + seed.x);
  const visited = new Uint8Array(buffer.width * buffer.height);
  const matches = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= buffer.width || y >= buffer.height) return false;
    const index = y * buffer.width + x;
    return !visited[index] && within(read(buffer, index), target, tolerance);
  };
  const replace = (x: number, y: number) => {
    const index = y * buffer.width + x;
    visited[index] = 1;
    if (covered(options.mask, x, y)) write(buffer, index, color, changed);
  };
  if (options.contiguous === false) {
    for (let y = 0; y < buffer.height; y++)
      for (let x = 0; x < buffer.width; x++) {
        if (matches(x, y)) replace(x, y);
      }
    return changed;
  }
  const stack: Point[] = [{ ...seed }];
  while (stack.length) {
    const current = stack.pop() as Point;
    if (!matches(current.x, current.y)) continue;
    let left = current.x;
    let right = current.x;
    while (matches(left - 1, current.y)) left--;
    while (matches(right + 1, current.y)) right++;
    let above = false;
    let below = false;
    for (let x = left; x <= right; x++) {
      replace(x, current.y);
      const nextAbove = matches(x, current.y - 1);
      const nextBelow = matches(x, current.y + 1);
      if (nextAbove && !above) stack.push({ x, y: current.y - 1 });
      if (nextBelow && !below) stack.push({ x, y: current.y + 1 });
      above = nextAbove;
      below = nextBelow;
    }
  }
  return changed;
}

/** Nonnegative rectangle; projects integer pixel centers onto from->to, clamps to [0,1].
 * Selects only the two exact endpoint colors; no color interpolation or quantization.
 * Absolute canvas anchoring; midpoint thresholds choose endColor on equality.
 * A zero-length direction selects startColor throughout; zero area is a no-op.
 */
export function gradientFill(
  buffer: PixelBuffer,
  area: Rect,
  from: Point,
  to: Point,
  startColor: PixelColor,
  endColor: PixelColor,
  pattern: DitherPattern = bayerPattern(4),
): Set<number> {
  validateBuffer(buffer);
  rect(area);
  point(from);
  point(to);
  validateColor(buffer, startColor);
  validateColor(buffer, endColor);
  validatePattern(pattern);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSquared = dx * dx + dy * dy;
  const bounds = clipped(buffer, area);
  const changed = new Set<number>();
  for (let y = bounds.y; y < bounds.y + bounds.height; y++) {
    for (let x = bounds.x; x < bounds.x + bounds.width; x++) {
      const progress =
        lengthSquared === 0
          ? 0
          : Math.max(0, Math.min(1, ((x - from.x) * dx + (y - from.y) * dy) / lengthSquared));
      write(
        buffer,
        y * buffer.width + x,
        progress >= threshold(pattern, x, y) ? endColor : startColor,
        changed,
      );
    }
  }
  return changed;
}
