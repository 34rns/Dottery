import { decodeBase64, encodeBase64 } from "../model/base64.js";
import { MAX_DIMENSION, type PixelBuffer } from "../model/schemas.js";
import { ellipseSpans } from "../raster/geometry.js";
import {
  integer,
  type PixelColor,
  type Point,
  point,
  type Rect,
  rect,
  validateBuffer,
  validateColor,
} from "../raster/internal.js";

export type SelectionMask = { width: number; height: number; data: Uint8Array };
export type SerializedSelection = {
  width: number;
  height: number;
  encoding: "base64";
  data: string;
};

const isResizable = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "resizable")?.get;

function plain(input: unknown, keys: readonly string[]): Record<string, unknown> {
  if (
    typeof input !== "object" ||
    input === null ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
  )
    throw new TypeError("Expected plain selection object");
  for (const key of Reflect.ownKeys(input)) {
    if (
      typeof key !== "string" ||
      !keys.includes(key) ||
      !Object.hasOwn(Object.getOwnPropertyDescriptor(input, key) ?? {}, "value")
    )
      throw new TypeError("Unexpected selection property");
  }
  return input as Record<string, unknown>;
}

function dimensions(width: number, height: number): number {
  integer(width, "selection width", 1, MAX_DIMENSION);
  integer(height, "selection height", 1, MAX_DIMENSION);
  return Math.ceil((width * height) / 8);
}

function trimTail(mask: SelectionMask): void {
  const remainder = (mask.width * mask.height) % 8;
  if (remainder) {
    const last = mask.data.length - 1;
    mask.data[last] = (mask.data[last] as number) & ((1 << remainder) - 1);
  }
}

export function validateSelection(input: unknown): asserts input is SelectionMask {
  const value = plain(input, ["width", "height", "data"]);
  const length = dimensions(value.width as number, value.height as number);
  const data = value.data;
  if (
    !(data instanceof Uint8Array) ||
    Object.getPrototypeOf(data) !== Uint8Array.prototype ||
    ["length", "buffer", "byteLength", "byteOffset"].some((key) => Object.hasOwn(data, key)) ||
    !(data.buffer instanceof ArrayBuffer) ||
    isResizable?.call(data.buffer) === true ||
    data.length !== length
  )
    throw new TypeError("Expected exact non-shared packed selection bytes");
  const remainder = ((value.width as number) * (value.height as number)) % 8;
  if (remainder && (data[length - 1] as number) >> remainder !== 0)
    throw new RangeError("Unused selection bits must be zero");
}

export function createSelection(width: number, height: number, selected = false): SelectionMask {
  const length = dimensions(width, height);
  if (typeof selected !== "boolean") throw new TypeError("selected must be boolean");
  const mask = { width, height, data: new Uint8Array(length) };
  if (selected) {
    mask.data.fill(255);
    trimTail(mask);
  }
  return mask;
}

export function cloneSelection(mask: SelectionMask): SelectionMask {
  validateSelection(mask);
  return { width: mask.width, height: mask.height, data: new Uint8Array(mask.data) };
}

export function serializeSelection(mask: SelectionMask): SerializedSelection {
  validateSelection(mask);
  return {
    width: mask.width,
    height: mask.height,
    encoding: "base64",
    data: encodeBase64(mask.data),
  };
}

export function deserializeSelection(input: unknown): SelectionMask {
  const value = plain(input, ["width", "height", "encoding", "data"]);
  const width = value.width as number;
  const height = value.height as number;
  const length = dimensions(width, height);
  if (value.encoding !== "base64" || typeof value.data !== "string")
    throw new TypeError("Expected base64 selection data");
  const mask = { width, height, data: decodeBase64(value.data, length) };
  validateSelection(mask);
  return mask;
}

function has(mask: SelectionMask, index: number): boolean {
  return ((mask.data[index >> 3] as number) & (1 << (index & 7))) !== 0;
}

function set(mask: SelectionMask, x: number, y: number): void {
  const index = y * mask.width + x;
  mask.data[index >> 3] = (mask.data[index >> 3] as number) | (1 << (index & 7));
}

export function selectionContains(mask: SelectionMask, x: number, y: number): boolean {
  validateSelection(mask);
  integer(x, "x");
  integer(y, "y");
  return x >= 0 && y >= 0 && x < mask.width && y < mask.height && has(mask, y * mask.width + x);
}

export function visitSelectedPixels(
  mask: SelectionMask,
  visit: (x: number, y: number) => void,
): void {
  validateSelection(mask);
  for (let y = 0; y < mask.height; y++)
    for (let x = 0; x < mask.width; x++) if (has(mask, y * mask.width + x)) visit(x, y);
}

/** Rebase a packed mask onto a different integer grid, clipping to its bounds. */
export function projectSelection(
  mask: SelectionMask,
  width: number,
  height: number,
  offset: Point,
): SelectionMask {
  const result = createSelection(width, height);
  if (!Number.isSafeInteger(offset.x) || !Number.isSafeInteger(offset.y))
    throw new RangeError("Selection offset must use safe integers");
  visitSelectedPixels(mask, (x, y) => {
    const tx = x + offset.x;
    const ty = y + offset.y;
    if (tx >= 0 && ty >= 0 && tx < width && ty < height) set(result, tx, ty);
  });
  return result;
}

export function selectionBounds(mask: SelectionMask): Rect | undefined {
  validateSelection(mask);
  let left = mask.width;
  let top = mask.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < mask.height; y++)
    for (let x = 0; x < mask.width; x++) {
      if (!has(mask, y * mask.width + x)) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = y;
    }
  return right < 0
    ? undefined
    : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export function rectangleSelection(width: number, height: number, area: Rect): SelectionMask {
  dimensions(width, height);
  const bounds = rect(area, true);
  const mask = createSelection(width, height);
  for (let y = Math.max(0, bounds.y); y < Math.min(height, bounds.y + bounds.height); y++)
    for (let x = Math.max(0, bounds.x); x < Math.min(width, bounds.x + bounds.width); x++)
      set(mask, x, y);
  return mask;
}

export function ellipseSelection(width: number, height: number, area: Rect): SelectionMask {
  dimensions(width, height);
  const bounds = rect(area, true);
  integer(bounds.width, "ellipse width", 0, 8192);
  integer(bounds.height, "ellipse height", 0, 8192);
  const rows = ellipseSpans(bounds.width, bounds.height);
  const mask = createSelection(width, height);
  for (const [row, [left, right]] of rows) {
    const y = bounds.y + row;
    if (y < 0 || y >= height) continue;
    for (let x = Math.max(0, bounds.x + left); x <= Math.min(width - 1, bounds.x + right); x++)
      set(mask, x, y);
  }
  return mask;
}

/** Integer vertices, pixel centers (x+.5,y+.5), even/odd fill including boundary centers.
 * At most 4096 vertices: <=8,388,608 row-edge visits plus <=4,194,304 output pixels.
 * Rational intersections keep inclusive span endpoint rounding independent of epsilon.
 */
export function polygonSelection(
  width: number,
  height: number,
  points: readonly Point[],
): SelectionMask {
  dimensions(width, height);
  if (!Array.isArray(points) || points.length > 4096)
    throw new RangeError("Polygon requires at most 4096 vertices");
  for (const vertex of points) point(vertex);
  const mask = createSelection(width, height);
  if (points.length < 3) return mask;
  for (let y = 0; y < height; y++) {
    const crossings: { numerator: number; denominator: number }[] = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i] as Point;
      const b = points[(i + 1) % points.length] as Point;
      if (2 * y + 1 < 2 * Math.min(a.y, b.y) || 2 * y + 1 > 2 * Math.max(a.y, b.y)) continue;
      const dy = b.y - a.y;
      if (dy === 0) continue;
      const sign = dy < 0 ? -1 : 1;
      crossings.push({
        numerator: sign * (2 * a.x * dy + (2 * y + 1 - 2 * a.y) * (b.x - a.x)),
        denominator: Math.abs(dy),
      });
    }
    crossings.sort((a, b) => a.numerator / a.denominator - b.numerator / b.denominator);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const a = crossings[i] as { numerator: number; denominator: number };
      const b = crossings[i + 1] as { numerator: number; denominator: number };
      const left = Math.max(0, Math.ceil((a.numerator - a.denominator) / (2 * a.denominator)));
      const right = Math.min(
        width - 1,
        Math.floor((b.numerator - b.denominator) / (2 * b.denominator)),
      );
      for (let x = left; x <= right; x++) set(mask, x, y);
    }
  }
  return mask;
}

function matcher(
  buffer: PixelBuffer,
  color: PixelColor,
  tolerance: number,
): (index: number) => boolean {
  validateColor(buffer, color);
  integer(tolerance, "tolerance", 0, 255);
  if (typeof color === "number")
    return (index) => Math.abs((buffer.data[index] as number) - color) <= tolerance;
  return (index) => {
    const offset = index * 4;
    return (
      Math.max(
        Math.abs((buffer.data[offset] as number) - color.r),
        Math.abs((buffer.data[offset + 1] as number) - color.g),
        Math.abs((buffer.data[offset + 2] as number) - color.b),
        Math.abs((buffer.data[offset + 3] as number) - color.a),
      ) <= tolerance
    );
  };
}

export function colorRangeSelection(
  buffer: PixelBuffer,
  color: PixelColor,
  tolerance = 0,
): SelectionMask {
  validateBuffer(buffer);
  const matches = matcher(buffer, color, tolerance);
  const mask = createSelection(buffer.width, buffer.height);
  for (let y = 0; y < buffer.height; y++)
    for (let x = 0; x < buffer.width; x++) if (matches(y * buffer.width + x)) set(mask, x, y);
  return mask;
}

/** Immutable-source four-connected scanline traversal. States and seed stack are
 * bounded by pixel count (<=20 MiB scratch); pending seeds are never queued twice.
 */
export function wandSelection(
  buffer: PixelBuffer,
  seed: Point,
  options: { contiguous?: boolean; tolerance?: number } = {},
): SelectionMask {
  validateBuffer(buffer);
  point(seed);
  plain(options, ["contiguous", "tolerance"]);
  const tolerance = options.tolerance === undefined ? 0 : options.tolerance;
  integer(tolerance, "tolerance", 0, 255);
  if (options.contiguous !== undefined && typeof options.contiguous !== "boolean")
    throw new TypeError("contiguous must be boolean");
  if (seed.x < 0 || seed.y < 0 || seed.x >= buffer.width || seed.y >= buffer.height)
    return createSelection(buffer.width, buffer.height);
  const index = seed.y * buffer.width + seed.x;
  const offset = index * 4;
  const color: PixelColor =
    buffer.colorMode === "indexed"
      ? (buffer.data[index] as number)
      : {
          r: buffer.data[offset] as number,
          g: buffer.data[offset + 1] as number,
          b: buffer.data[offset + 2] as number,
          a: buffer.data[offset + 3] as number,
        };
  if (options.contiguous === false) return colorRangeSelection(buffer, color, tolerance);
  const matchesColor = matcher(buffer, color, tolerance);
  const mask = createSelection(buffer.width, buffer.height);
  const states = new Uint8Array(buffer.width * buffer.height);
  const stack = new Int32Array(states.length);
  let length = 1;
  stack[0] = index;
  states[index] = 2;
  const matches = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= buffer.width || y >= buffer.height) return false;
    const i = y * buffer.width + x;
    return states[i] !== 1 && matchesColor(i);
  };
  while (length) {
    const current = stack[--length] as number;
    if (states[current] === 1) continue;
    const y = Math.floor(current / buffer.width);
    let left = current % buffer.width;
    let right = left;
    while (matches(left - 1, y)) left--;
    while (matches(right + 1, y)) right++;
    let above = false;
    let below = false;
    for (let x = left; x <= right; x++) {
      const i = y * buffer.width + x;
      states[i] = 1;
      set(mask, x, y);
      const nextAbove = matches(x, y - 1);
      const nextBelow = matches(x, y + 1);
      if (nextAbove && !above && states[i - buffer.width] === 0) {
        states[i - buffer.width] = 2;
        stack[length++] = i - buffer.width;
      }
      if (nextBelow && !below && states[i + buffer.width] === 0) {
        states[i + buffer.width] = 2;
        stack[length++] = i + buffer.width;
      }
      above = nextAbove;
      below = nextBelow;
    }
  }
  return mask;
}

export function combineSelections(
  a: SelectionMask,
  b: SelectionMask,
  operation: "add" | "subtract" | "intersect",
): SelectionMask {
  validateSelection(a);
  validateSelection(b);
  if (a.width !== b.width || a.height !== b.height)
    throw new RangeError("Selection dimensions differ");
  if (!["add", "subtract", "intersect"].includes(operation))
    throw new TypeError("Invalid selection operation");
  const result = createSelection(a.width, a.height);
  for (let i = 0; i < result.data.length; i++) {
    const x = a.data[i] as number;
    const y = b.data[i] as number;
    result.data[i] = operation === "add" ? x | y : operation === "subtract" ? x & ~y : x & y;
  }
  return result;
}

export function invertSelection(mask: SelectionMask): SelectionMask {
  const result = cloneSelection(mask);
  for (let i = 0; i < result.data.length; i++) result.data[i] = ~(result.data[i] as number);
  trimTail(result);
  return result;
}

export function clearSelection(mask: SelectionMask): SelectionMask {
  validateSelection(mask);
  return createSelection(mask.width, mask.height);
}

export function moveSelection(
  mask: SelectionMask,
  dx: number,
  dy: number,
  wrapX = false,
  wrapY = false,
): SelectionMask {
  validateSelection(mask);
  integer(dx, "dx");
  integer(dy, "dy");
  if (typeof wrapX !== "boolean" || typeof wrapY !== "boolean")
    throw new TypeError("wrap must be boolean");
  const result = createSelection(mask.width, mask.height);
  for (let y = 0; y < mask.height; y++)
    for (let x = 0; x < mask.width; x++) {
      if (!has(mask, y * mask.width + x)) continue;
      const tx = wrapX ? (((x + dx) % mask.width) + mask.width) % mask.width : x + dx;
      const ty = wrapY ? (((y + dy) % mask.height) + mask.height) % mask.height : y + dy;
      if (tx >= 0 && ty >= 0 && tx < mask.width && ty < mask.height) set(result, tx, ty);
    }
  return result;
}
