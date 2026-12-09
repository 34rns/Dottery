import { z } from "zod";
import { createIndexedBuffer } from "../model/factories.js";
import { type IndexedBuffer, MAX_DIMENSION, type PixelBuffer } from "../model/schemas.js";
import { copyRegion } from "../raster/buffer.js";
import { MAX_COORDINATE, type Point, plot, read, validateBuffer } from "../raster/internal.js";
import {
  type SelectionMask,
  selectionBounds,
  validateSelection,
  visitSelectedPixels,
} from "../selection/index.js";

const coordinate = z.number().int().min(-MAX_COORDINATE).max(MAX_COORDINATE);
export const transformOperationSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("flip"), axis: z.enum(["horizontal", "vertical"]) }),
  z.strictObject({
    type: z.literal("rotate"),
    degrees: z.union([z.literal(90), z.literal(180), z.literal(270)]),
  }),
  z.strictObject({ type: z.literal("scale"), factor: z.number().int().min(1).max(MAX_DIMENSION) }),
  z.strictObject({
    type: z.literal("shift"),
    dx: coordinate,
    dy: coordinate,
    wrapX: z.boolean().optional(),
    wrapY: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal("rotsprite"), degrees: z.number().finite() }),
]);

export type TransformOperation = z.infer<typeof transformOperationSchema>;

export interface SelectedBuffer {
  content: PixelBuffer;
  membership: IndexedBuffer;
}

export function validateTransformOperation(input: unknown): TransformOperation {
  if (
    typeof input !== "object" ||
    input === null ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) ||
    Reflect.ownKeys(input).some(
      (key) =>
        typeof key !== "string" ||
        !Object.hasOwn(Object.getOwnPropertyDescriptor(input, key) ?? {}, "value"),
    )
  )
    throw new TypeError("Expected plain transform operation");
  return transformOperationSchema.parse(input);
}

function output(buffer: PixelBuffer, width: number, height: number): PixelBuffer {
  if (width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION)
    throw new RangeError("Transform output dimensions exceed 1..2048");
  return buffer.colorMode === "rgba"
    ? { colorMode: "rgba", width, height, data: new Uint8ClampedArray(width * height * 4) }
    : { colorMode: "indexed", width, height, data: new Uint8Array(width * height) };
}

function copyPixel(source: PixelBuffer, destination: PixelBuffer, from: number, to: number): void {
  if (source.colorMode === "indexed") destination.data[to] = source.data[from] as number;
  else
    for (let channel = 0; channel < 4; channel++)
      destination.data[to * 4 + channel] = source.data[from * 4 + channel] as number;
}

function exact(
  buffer: PixelBuffer,
  operation: Exclude<TransformOperation, { type: "rotsprite" }>,
): PixelBuffer {
  const swaps = operation.type === "rotate" && operation.degrees !== 180;
  const factor = operation.type === "scale" ? operation.factor : 1;
  const width = (swaps ? buffer.height : buffer.width) * factor;
  const height = (swaps ? buffer.width : buffer.height) * factor;
  const result = output(buffer, width, height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let sx = x;
      let sy = y;
      switch (operation.type) {
        case "flip":
          if (operation.axis === "horizontal") sx = width - 1 - x;
          else sy = height - 1 - y;
          break;
        case "rotate":
          if (operation.degrees === 90) {
            sx = y;
            sy = buffer.height - 1 - x;
          } else if (operation.degrees === 180) {
            sx = width - 1 - x;
            sy = height - 1 - y;
          } else {
            sx = buffer.width - 1 - y;
            sy = x;
          }
          break;
        case "scale":
          sx = Math.floor(x / factor);
          sy = Math.floor(y / factor);
          break;
        case "shift":
          sx = x - operation.dx;
          sy = y - operation.dy;
          if (operation.wrapX) sx = ((sx % width) + width) % width;
          if (operation.wrapY) sy = ((sy % height) + height) % height;
          break;
      }
      if (sx >= 0 && sy >= 0 && sx < buffer.width && sy < buffer.height)
        copyPixel(buffer, result, sy * buffer.width + sx, y * width + x);
    }
  return result;
}

interface Plane {
  width: number;
  height: number;
  data: Uint32Array | Float64Array;
}

// Float64 stores this 33-bit tuple exactly: selected bit plus all 32 color bits.
const SELECTED = 0x1_0000_0000;

function packed(buffer: PixelBuffer, membership?: IndexedBuffer): Plane {
  const size = buffer.width * buffer.height;
  const data = membership ? new Float64Array(size) : new Uint32Array(size);
  for (let i = 0; i < data.length; i++) {
    if (membership && membership.data[i] === 0) continue;
    if (buffer.colorMode === "indexed") data[i] = buffer.data[i] as number;
    else {
      const offset = i * 4;
      data[i] =
        ((buffer.data[offset] as number) |
          ((buffer.data[offset + 1] as number) << 8) |
          ((buffer.data[offset + 2] as number) << 16) |
          ((buffer.data[offset + 3] as number) << 24)) >>>
        0;
    }
    if (membership) data[i] = (data[i] as number) + SELECTED;
  }
  return { width: buffer.width, height: buffer.height, data };
}

/** Canonical Scale2x, comparing the entire exact color/index including hidden RGB.
 * Border neighbors clamp to the nearest edge; no palette lookup or alpha special case.
 */
function scale2x(source: Plane): Plane {
  const { width, height, data } = source;
  const size = width * height * 4;
  const next = {
    width: width * 2,
    height: height * 2,
    data: data instanceof Float64Array ? new Float64Array(size) : new Uint32Array(size),
  };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const e = data[y * width + x] as number;
      const b = data[Math.max(0, y - 1) * width + x] as number;
      const d = data[y * width + Math.max(0, x - 1)] as number;
      const f = data[y * width + Math.min(width - 1, x + 1)] as number;
      const h = data[Math.min(height - 1, y + 1) * width + x] as number;
      const offset = y * 2 * next.width + x * 2;
      const edge = b !== h && d !== f;
      next.data[offset] = edge && d === b ? d : e;
      next.data[offset + 1] = edge && b === f ? f : e;
      next.data[offset + next.width] = edge && d === h ? d : e;
      next.data[offset + next.width + 1] = edge && h === f ? f : e;
    }
  return next;
}

/** Clockwise screen rotation about geometric centers ((size-1)/2).
 * Bounds are ceil(|w*cos|+|h*sin|), ceil(|w*sin|+|h*cos|). Three Scale2x
 * passes precede inverse-nearest rotation on an 8*outWidth by 8*outHeight grid;
 * nearest ties use floor(v+.5). Downsampling selects index (8*x+4,8*y+4),
 * the higher of the two central indices. Exposed pixels are exact zero.
 * Before any scratch/output allocation, all four packed Scale2x planes, the
 * rotated plane and final bytes together must fit 64 MiB (conservative even
 * when old planes are reclaimed). Selected transforms use 8-byte tuple planes
 * and include the final membership bytes. Quarter turns bypass scratch and stay exact.
 */
function rotsprite(buffer: PixelBuffer, degrees: number): PixelBuffer;
function rotsprite(buffer: PixelBuffer, degrees: number, membership: IndexedBuffer): SelectedBuffer;
function rotsprite(
  buffer: PixelBuffer,
  degrees: number,
  membership?: IndexedBuffer,
): PixelBuffer | SelectedBuffer {
  // Preserve tiny nonzero remainders; adding 360 first can round them to a quarter turn.
  const remainder = degrees % 360;
  if (remainder % 90 === 0) {
    const normalized = (remainder + 360) % 360;
    const operation =
      normalized === 0
        ? ({ type: "scale", factor: 1 } as const)
        : ({ type: "rotate", degrees: normalized as 90 | 180 | 270 } as const);
    return membership ? exactSelected(buffer, membership, operation) : exact(buffer, operation);
  }
  const radians = (remainder * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const width = Math.ceil(buffer.width * Math.abs(cos) + buffer.height * Math.abs(sin));
  const height = Math.ceil(buffer.width * Math.abs(sin) + buffer.height * Math.abs(cos));
  if (width > MAX_DIMENSION || height > MAX_DIMENSION)
    throw new RangeError("Rotsprite output dimensions exceed 2048");
  const planeBytes = membership ? 8 : 4;
  const bytes =
    buffer.width * buffer.height * 85 * planeBytes +
    width * height * 64 * planeBytes +
    width * height * ((buffer.colorMode === "rgba" ? 4 : 1) + (membership ? 1 : 0));
  if (bytes > 64 * 1024 * 1024) throw new RangeError("Rotsprite scratch/output exceeds 64 MiB");
  let plane = packed(buffer, membership);
  for (let pass = 0; pass < 3; pass++) plane = scale2x(plane);
  const rotatedWidth = width * 8;
  const rotatedHeight = height * 8;
  const size = rotatedWidth * rotatedHeight;
  const rotated = membership ? new Float64Array(size) : new Uint32Array(size);
  const cx = (plane.width - 1) / 2;
  const cy = (plane.height - 1) / 2;
  const ox = (rotatedWidth - 1) / 2;
  const oy = (rotatedHeight - 1) / 2;
  for (let y = 0; y < rotatedHeight; y++)
    for (let x = 0; x < rotatedWidth; x++) {
      const dx = x - ox;
      const dy = y - oy;
      const sx = Math.floor(cos * dx + sin * dy + cx + 0.5);
      const sy = Math.floor(-sin * dx + cos * dy + cy + 0.5);
      if (sx >= 0 && sy >= 0 && sx < plane.width && sy < plane.height)
        rotated[y * rotatedWidth + x] = plane.data[sy * plane.width + sx] as number;
    }
  const result = output(buffer, width, height);
  const members = membership ? (output(membership, width, height) as IndexedBuffer) : undefined;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const value = rotated[(y * 8 + 4) * rotatedWidth + x * 8 + 4] as number;
      const index = y * width + x;
      if (members) members.data[index] = value >= SELECTED ? 1 : 0;
      if (buffer.colorMode === "indexed") result.data[index] = value;
      else {
        result.data[index * 4] = value & 255;
        result.data[index * 4 + 1] = (value >>> 8) & 255;
        result.data[index * 4 + 2] = (value >>> 16) & 255;
        result.data[index * 4 + 3] = value >>> 24;
      }
    }
  return members ? { content: result, membership: members } : result;
}

function exactSelected(
  buffer: PixelBuffer,
  membership: IndexedBuffer,
  operation: Exclude<TransformOperation, { type: "rotsprite" }>,
): SelectedBuffer {
  const content = exact(buffer, operation);
  const members = exact(membership, operation) as IndexedBuffer;
  const stride = buffer.colorMode === "rgba" ? 4 : 1;
  for (let i = 0; i < members.data.length; i++)
    if (members.data[i] === 0) content.data.fill(0, i * stride, (i + 1) * stride);
  return { content, membership: members };
}

export function transformBuffer(buffer: PixelBuffer, operation: TransformOperation): PixelBuffer {
  validateBuffer(buffer);
  const parsed = validateTransformOperation(operation);
  return parsed.type === "rotsprite" ? rotsprite(buffer, parsed.degrees) : exact(buffer, parsed);
}

/** Membership is an equal-sized indexed buffer of 0/1 bytes, independent of color/alpha.
 * Unselected content is ignored and returned as exact zero. Rotsprite compares and
 * samples (membership, exact color) together, so selected transparent zero remains distinct.
 */
export function transformSelectedBuffer(
  buffer: PixelBuffer,
  membership: PixelBuffer,
  operation: TransformOperation,
): SelectedBuffer {
  validateBuffer(buffer);
  validateBuffer(membership);
  if (
    membership.colorMode !== "indexed" ||
    membership.width !== buffer.width ||
    membership.height !== buffer.height ||
    membership.data.some((value) => value !== 0 && value !== 1)
  )
    throw new TypeError("Selection membership must be an equal-sized indexed buffer of 0/1 bytes");
  const parsed = validateTransformOperation(operation);
  return parsed.type === "rotsprite"
    ? rotsprite(buffer, parsed.degrees, membership)
    : exactSelected(buffer, membership, parsed);
}

/** Exact selection edit on a command-owned buffer. The mask origin is buffer-local. */
export function transformSelectionRegion(
  buffer: PixelBuffer,
  selection: SelectionMask,
  operation: TransformOperation,
  origin: Point,
  destinationMask?: SelectionMask,
): Set<number> {
  if (destinationMask) {
    validateSelection(destinationMask);
    if (destinationMask.width !== buffer.width || destinationMask.height !== buffer.height)
      throw new Error("Destination mask dimensions must match the target buffer");
  }
  const changed = new Set<number>();
  const bounds = selectionBounds(selection);
  if (!bounds) return changed;
  const anchorX = bounds.x + origin.x;
  const anchorY = bounds.y + origin.y;
  const source = copyRegion(buffer, { ...bounds, x: anchorX, y: anchorY });
  if (!source) return changed;
  const zero = buffer.colorMode === "indexed" ? 0 : { r: 0, g: 0, b: 0, a: 0 };
  const membership = createIndexedBuffer(bounds.width, bounds.height);
  visitSelectedPixels(selection, (x, y) => {
    membership.data[(y - bounds.y) * bounds.width + (x - bounds.x)] = 1;
  });

  // A selection shift moves its original members; standalone shift would clip them first.
  const { content, membership: members } =
    operation.type === "shift"
      ? { content: source, membership }
      : transformSelectedBuffer(source, membership, operation);
  for (let y = 0; y < bounds.height; y++)
    for (let x = 0; x < bounds.width; x++)
      if (membership.data[y * bounds.width + x])
        plot(buffer, anchorX + x, anchorY + y, zero, changed);
  for (let y = 0; y < content.height; y++)
    for (let x = 0; x < content.width; x++) {
      if (!members.data[y * members.width + x]) continue;
      let dx = anchorX + x;
      let dy = anchorY + y;
      if (operation.type === "shift") {
        dx += operation.dx;
        dy += operation.dy;
        if (operation.wrapX) dx = ((dx % buffer.width) + buffer.width) % buffer.width;
        if (operation.wrapY) dy = ((dy % buffer.height) + buffer.height) % buffer.height;
      }
      plot(buffer, dx, dy, read(content, y * content.width + x), changed);
      if (destinationMask && dx >= 0 && dy >= 0 && dx < buffer.width && dy < buffer.height) {
        const index = dy * buffer.width + dx;
        destinationMask.data[index >> 3] =
          (destinationMask.data[index >> 3] as number) | (1 << (index & 7));
      }
    }
  return changed;
}
