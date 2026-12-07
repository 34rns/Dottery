import { cloneBuffer } from "../model/clone.js";
import type { PixelBuffer, RGBA } from "../model/schemas.js";
import { compositeUnchecked } from "./blend.js";
import { ellipseSpans } from "./geometry.js";
import {
  equal,
  integer,
  type PixelColor,
  type Point,
  point,
  read,
  validateBuffer,
  validateColor,
  validateOptions,
  write,
} from "./internal.js";
import { covered, type RasterMask, validateMask } from "./pattern.js";

export type Brush =
  | { kind: "square" | "circle"; size: number }
  | { kind: "custom"; buffer: PixelBuffer };
export interface StrokeOptions {
  brush?: Brush;
  mask?: RasterMask;
}
interface PreparedBrush {
  width: number;
  height: number;
  rows?: Map<number, [number, number]>;
  source?: PixelBuffer;
}
const DEFAULT_BRUSH: Brush = { kind: "square", size: 1 };
const MAX_STROKE_WORK = 16_777_216;

function prepare(buffer: PixelBuffer, color: PixelColor, brush: Brush): PreparedBrush {
  validateBuffer(buffer);
  validateColor(buffer, color);
  if (brush.kind === "custom") {
    validateBuffer(brush.buffer);
    if (brush.buffer.colorMode !== buffer.colorMode)
      throw new TypeError("Custom brush color modes must match");
    const source = cloneBuffer(brush.buffer);
    return { width: source.width, height: source.height, source };
  }
  if (brush.kind !== "circle" && brush.kind !== "square") throw new TypeError("Unknown brush kind");
  integer(brush.size, "brush size", 0, 2048);
  return {
    width: brush.size,
    height: brush.size,
    rows: brush.kind === "circle" ? ellipseSpans(brush.size, brush.size) : undefined,
  };
}

function brushSamples(
  center: Point,
  color: PixelColor,
  brush: PreparedBrush,
  visit: (x: number, y: number, color: PixelColor, composite: boolean) => void,
  mask?: RasterMask,
  clip?: PixelBuffer,
) {
  const x0 = center.x - Math.floor(brush.width / 2);
  const y0 = center.y - Math.floor(brush.height / 2);
  for (
    let y = Math.max(clip ? 0 : y0, y0);
    y < Math.min(clip?.height ?? Infinity, y0 + brush.height);
    y++
  ) {
    const row = brush.rows?.get(y - y0);
    if (brush.rows && !row) continue;
    const left = row ? row[0] : 0;
    const right = row ? row[1] : brush.width - 1;
    for (
      let x = Math.max(clip ? 0 : x0 + left, x0 + left);
      x <= Math.min(clip ? clip.width - 1 : Infinity, x0 + right);
      x++
    ) {
      if (!covered(mask, x, y)) continue;
      const source = brush.source ? read(brush.source, (y - y0) * brush.width + x - x0) : color;
      visit(x, y, source, brush.source !== undefined);
    }
  }
}

function paint(
  buffer: PixelBuffer,
  center: Point,
  color: PixelColor,
  brush: PreparedBrush,
  changed: Set<number>,
  mask?: RasterMask,
) {
  brushSamples(
    center,
    color,
    brush,
    (x, y, source, composite) => {
      const index = y * buffer.width + x;
      if (!composite) write(buffer, index, source, changed);
      else if (typeof source === "number") {
        if (source !== 0) write(buffer, index, source, changed);
      } else
        write(
          buffer,
          index,
          compositeUnchecked(read(buffer, index) as RGBA, source, "normal", 255),
          changed,
        );
    },
    mask,
    buffer,
  );
}

/** Brush top-left = center - floor(size/2), so even sizes extend one extra pixel left/up.
 * Solid brushes replace pixels. Custom stamps use normal source-over/index-zero transparency.
 */
export function stamp(
  buffer: PixelBuffer,
  center: Point,
  color: PixelColor,
  brush: Brush = DEFAULT_BRUSH,
  mask?: RasterMask,
): Set<number> {
  point(center);
  const prepared = prepare(buffer, color, brush);
  validateMask(mask);
  const changed = new Set<number>();
  paint(buffer, center, color, prepared, changed, mask);
  return changed;
}

interface Segment {
  start: Point;
  major: number;
  minor: number;
  sign: number;
  horizontal: boolean;
  first: number;
  last: number;
}

function segment(
  a: Point,
  b: Point,
  buffer: PixelBuffer,
  brush: PreparedBrush,
  uncut = false,
): Segment {
  const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  let start = a;
  let end = b;
  if (horizontal ? a.x > b.x : a.y > b.y) {
    start = b;
    end = a;
  }
  const major = horizontal ? end.x - start.x : end.y - start.y;
  const delta = horizontal ? end.y - start.y : end.x - start.x;
  const size = horizontal ? brush.width : brush.height;
  const bound = horizontal ? buffer.width : buffer.height;
  const origin = horizontal ? start.x : start.y;
  return {
    start,
    major,
    minor: Math.abs(delta),
    sign: Math.sign(delta),
    horizontal,
    first: uncut ? 0 : Math.max(0, -origin - (size - 1 - Math.floor(size / 2))),
    last: uncut ? major : Math.min(major, bound - 1 + Math.floor(size / 2) - origin),
  };
}

function visitCenters(segments: Segment[], visit: (center: Point) => void): void {
  const centers = new Set<string>();
  for (const current of segments) {
    for (let i = current.first; i <= current.last; i++) {
      const minor =
        current.major === 0
          ? 0
          : Math.floor((i * current.minor + Math.floor(current.major / 2)) / current.major);
      const x = current.start.x + (current.horizontal ? i : current.sign * minor);
      const y = current.start.y + (current.horizontal ? current.sign * minor : i);
      const key = `${x},${y}`;
      if (centers.has(key)) continue;
      centers.add(key);
      visit({ x, y });
    }
  }
}

/** Uncut P3 stroke samples for command mapping. Preflight includes the full symmetry orbit. */
export function visitLineSamples(
  buffer: PixelBuffer,
  from: Point,
  to: Point,
  color: PixelColor,
  options: StrokeOptions,
  orbitSize: number,
  visit: (x: number, y: number, color: PixelColor, composite: boolean) => void,
): void {
  point(from);
  point(to);
  validateOptions(options);
  validateMask(options.mask);
  const brush = prepare(buffer, color, options.brush ?? DEFAULT_BRUSH);
  const current = segment(from, to, buffer, brush, true);
  const visits = (current.major + 1) * brush.width * brush.height * orbitSize;
  if (visits > MAX_STROKE_WORK) throw new RangeError("Mapped stroke exceeds 16777216 visits");
  if (brush.width === 0 || brush.height === 0) return;
  visitCenters([current], (center) => brushSamples(center, color, brush, visit, options.mask));
}

/** Canonical major-axis Bresenham; half ties advance the minor axis, independent of direction.
 * Clipping skips invisible major-axis steps without changing Bresenham phase.
 * At most 65536 input points and 16777216 conservative stamp-pixel visits per call.
 * Repeated centers are stamped once; the result contains only net changed pixels.
 */
export function polyline(
  buffer: PixelBuffer,
  points: readonly Point[],
  color: PixelColor,
  options: StrokeOptions = {},
): Set<number> {
  validateOptions(options);
  integer(points.length, "path length", 0, 65536);
  points.forEach(point);
  const brush = prepare(buffer, color, options.brush === undefined ? DEFAULT_BRUSH : options.brush);
  validateMask(options.mask);
  const changed = new Set<number>();
  if (brush.width === 0 || brush.height === 0 || points.length === 0) return changed;
  const segments: Segment[] = [];
  for (let i = 1; i < points.length; i++)
    segments.push(segment(points[i - 1] as Point, points[i] as Point, buffer, brush));
  if (points.length === 1)
    segments.push(segment(points[0] as Point, points[0] as Point, buffer, brush));
  const visits = segments.reduce(
    (sum, value) =>
      sum +
      Math.max(0, value.last - value.first + 1) *
        Math.min(brush.width, buffer.width) *
        Math.min(brush.height, buffer.height),
    0,
  );
  if (visits > MAX_STROKE_WORK) throw new RangeError("Stroke exceeds 16777216 stamp-pixel visits");
  const original = brush.source ? cloneBuffer(buffer) : undefined;
  visitCenters(segments, (center) => paint(buffer, center, color, brush, changed, options.mask));
  if (original) {
    for (const index of changed) {
      if (equal(read(original, index), read(buffer, index))) changed.delete(index);
    }
  }
  return changed;
}

export function line(
  buffer: PixelBuffer,
  from: Point,
  to: Point,
  color: PixelColor,
  options: StrokeOptions = {},
): Set<number> {
  return polyline(buffer, [from, to], color, options);
}
