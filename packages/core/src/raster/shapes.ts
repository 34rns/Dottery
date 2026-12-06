import type { PixelBuffer } from "../model/schemas.js";
import { ellipseBoundary, ellipseSpans } from "./geometry.js";
import {
  clipped,
  integer,
  type PixelColor,
  type Point,
  plot,
  point,
  type Rect,
  rect,
  validateBuffer,
  validateColor,
  validateOptions,
} from "./internal.js";

export interface ShapeOptions {
  filled?: boolean;
}

function prepare(buffer: PixelBuffer, area: Rect, color: PixelColor, options: ShapeOptions): Rect {
  validateBuffer(buffer);
  const bounds = rect(area, true);
  validateColor(buffer, color);
  validateOptions(options);
  if (options.filled !== undefined && typeof options.filled !== "boolean") {
    throw new TypeError("filled must be boolean");
  }
  return bounds;
}

/** Signed extents count pixels; e.g. x=3,width=-3 covers x=1..3. Zero extent is empty. */
export function rectangle(
  buffer: PixelBuffer,
  area: Rect,
  color: PixelColor,
  options: ShapeOptions = {},
): Set<number> {
  const bounds = prepare(buffer, area, color, options);
  const visible = clipped(buffer, bounds);
  const changed = new Set<number>();
  for (let y = visible.y; y < visible.y + visible.height; y++) {
    for (let x = visible.x; x < visible.x + visible.width; x++) {
      if (
        options.filled ||
        x === bounds.x ||
        y === bounds.y ||
        x === bounds.x + bounds.width - 1 ||
        y === bounds.y + bounds.height - 1
      ) {
        plot(buffer, x, y, color, changed);
      }
    }
  }
  return changed;
}

/** Midpoint outline or scanline-filled ellipse; each absolute extent is at most 8192. */
export function ellipse(
  buffer: PixelBuffer,
  area: Rect,
  color: PixelColor,
  options: ShapeOptions = {},
): Set<number> {
  const bounds = prepare(buffer, area, color, options);
  return ellipsePixels(buffer, bounds, color, options);
}

function ellipsePixels(
  buffer: PixelBuffer,
  bounds: Rect,
  color: PixelColor,
  options: ShapeOptions,
): Set<number> {
  integer(bounds.width, "ellipse width", 0, 8192);
  integer(bounds.height, "ellipse height", 0, 8192);
  const changed = new Set<number>();
  if (options.filled) {
    const rows = ellipseSpans(bounds.width, bounds.height);
    for (const [y, [left, right]] of rows) {
      if (bounds.y + y < 0 || bounds.y + y >= buffer.height) continue;
      for (
        let x = Math.max(0, bounds.x + left);
        x <= Math.min(buffer.width - 1, bounds.x + right);
        x++
      ) {
        plot(buffer, x, bounds.y + y, color, changed);
      }
    }
  } else {
    ellipseBoundary(bounds.width, bounds.height, (x, y) =>
      plot(buffer, bounds.x + x, bounds.y + y, color, changed),
    );
  }
  return changed;
}

/** Radius 0 draws one pixel; integer radii 0..4095 produce diameter 2r+1. */
export function circle(
  buffer: PixelBuffer,
  center: Point,
  radius: number,
  color: PixelColor,
  options: ShapeOptions = {},
): Set<number> {
  point(center);
  integer(radius, "radius", 0, 4095);
  prepare(buffer, { ...center, width: 0, height: 0 }, color, options);
  return ellipsePixels(
    buffer,
    { x: center.x - radius, y: center.y - radius, width: radius * 2 + 1, height: radius * 2 + 1 },
    color,
    options,
  );
}
