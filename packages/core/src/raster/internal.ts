import { type PixelBuffer, pixelBufferSchema, type RGBA } from "../model/schemas.js";

export type PixelColor = RGBA | number;
export interface Point {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Coordinates and extents are bounded to +/-1,000,000 for exact integer products. */
export const MAX_COORDINATE = 1_000_000;

export function integer(value: number, name: string, min = -MAX_COORDINATE, max = MAX_COORDINATE) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}]`);
  }
}

export function validateBuffer(buffer: PixelBuffer): void {
  pixelBufferSchema.parse(buffer);
}

export function validateOptions(options: unknown): void {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new TypeError("Options must be a non-null, non-array object");
  }
}

export function point(point: Point): void {
  integer(point.x, "x");
  integer(point.y, "y");
}

export function rect(rect: Rect, signed = false): Rect {
  point(rect);
  integer(rect.width, "width", signed ? -MAX_COORDINATE : 0);
  integer(rect.height, "height", signed ? -MAX_COORDINATE : 0);
  return {
    x: rect.width < 0 ? rect.x + rect.width + 1 : rect.x,
    y: rect.height < 0 ? rect.y + rect.height + 1 : rect.y,
    width: Math.abs(rect.width),
    height: Math.abs(rect.height),
  };
}

export function rgba(color: RGBA): void {
  if (typeof color !== "object" || color === null) throw new TypeError("Expected RGBA color");
  for (const channel of [color.r, color.g, color.b, color.a]) integer(channel, "channel", 0, 255);
}

export function validateColor(buffer: PixelBuffer, color: PixelColor): void {
  if (buffer.colorMode === "rgba") {
    if (typeof color === "number") throw new TypeError("RGBA buffer requires RGBA color");
    rgba(color);
  } else {
    if (typeof color !== "number") throw new TypeError("Indexed buffer requires a byte index");
    integer(color, "index", 0, 255);
  }
}

export function read(buffer: PixelBuffer, index: number): PixelColor {
  if (buffer.colorMode === "indexed") return buffer.data[index] as number;
  const offset = index * 4;
  return {
    r: buffer.data[offset] as number,
    g: buffer.data[offset + 1] as number,
    b: buffer.data[offset + 2] as number,
    a: buffer.data[offset + 3] as number,
  };
}

export function equal(a: PixelColor, b: PixelColor): boolean {
  return typeof a === "number" || typeof b === "number"
    ? a === b
    : a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;
}

export function write(buffer: PixelBuffer, index: number, color: PixelColor, changed: Set<number>) {
  if (equal(read(buffer, index), color)) return;
  if (typeof color === "number") buffer.data[index] = color;
  else buffer.data.set([color.r, color.g, color.b, color.a], index * 4);
  changed.add(index);
}

export function plot(
  buffer: PixelBuffer,
  x: number,
  y: number,
  color: PixelColor,
  changed: Set<number>,
) {
  if (x >= 0 && y >= 0 && x < buffer.width && y < buffer.height) {
    write(buffer, y * buffer.width + x, color, changed);
  }
}

export function clipped(buffer: PixelBuffer, area: Rect): Rect {
  const x = Math.max(0, area.x);
  const y = Math.max(0, area.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(buffer.width, area.x + area.width) - x),
    height: Math.max(0, Math.min(buffer.height, area.y + area.height) - y),
  };
}

export const roundRatio = (numerator: number, denominator: number): number =>
  Math.floor((numerator + denominator / 2) / denominator);
