import { z } from "zod";
import { hsvToRgba, rgbaToHsv } from "../color/index.js";
import { type RGBA, type RgbaBuffer, rgbaBufferSchema, rgbaSchema } from "../model/schemas.js";
import { colorKey, readColor } from "./internal.js";

const neighbors = z.union([z.literal(4), z.literal(8)]);
const unit = z.number().min(-1).max(1);
const offset = z.number().int().min(-1).max(1);
const operationSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("hsb"),
    hue: z.number().min(-360).max(360),
    saturation: unit,
    brightness: unit,
  }),
  z.strictObject({ type: z.literal("invert") }),
  z.strictObject({
    type: z.literal("outline"),
    placement: z.enum(["inner", "outer", "both"]),
    neighbors,
    color: rgbaSchema,
  }),
  z
    .strictObject({
      type: z.literal("shadow"),
      color: rgbaSchema,
      dx: offset.optional(),
      dy: offset.optional(),
    })
    .refine(
      (operation) => (operation.dx ?? 1) !== 0 || (operation.dy ?? 1) !== 0,
      "Shadow offset must not be zero",
    ),
  z.strictObject({ type: z.literal("cleanup"), neighbors }),
]);
export type AdjustmentOperation = z.infer<typeof operationSchema>;

function plain(input: unknown): void {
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
    throw new TypeError("Expected plain adjustment operation");
}

export function validateAdjustmentOperation(input: unknown): AdjustmentOperation {
  plain(input);
  if (Object.hasOwn(input as object, "color")) plain((input as { color: unknown }).color);
  return operationSchema.parse(input);
}

export function adjustBuffer(buffer: RgbaBuffer, operation: AdjustmentOperation): RgbaBuffer {
  rgbaBufferSchema.parse(buffer);
  const checked = validateAdjustmentOperation(operation);
  const result: RgbaBuffer = { ...buffer, data: new Uint8ClampedArray(buffer.data) };
  const visible = (x: number, y: number): boolean =>
    x >= 0 &&
    y >= 0 &&
    x < buffer.width &&
    y < buffer.height &&
    (buffer.data[(y * buffer.width + x) * 4 + 3] as number) > 0;
  const put = (index: number, color: RGBA): void => {
    result.data.set([color.r, color.g, color.b, color.a], index * 4);
  };
  const cache = new Map<number, RGBA>();
  for (let y = 0; y < buffer.height; y++) {
    for (let x = 0; x < buffer.width; x++) {
      const index = y * buffer.width + x;
      const occupied = visible(x, y);
      if (checked.type === "hsb" || checked.type === "invert") {
        if (!occupied) continue;
        const original = readColor(buffer, index * 4);
        const key = colorKey(original);
        let color = cache.get(key);
        if (!color) {
          if (checked.type === "invert")
            color = {
              r: 255 - original.r,
              g: 255 - original.g,
              b: 255 - original.b,
              a: original.a,
            };
          else {
            const hsv = rgbaToHsv(original);
            color = hsvToRgba({
              h: (((hsv.h + checked.hue) % 360) + 360) % 360,
              s: Math.max(0, Math.min(1, hsv.s + checked.saturation)),
              v: Math.max(0, Math.min(1, hsv.v + checked.brightness)),
              alpha: hsv.alpha,
            });
          }
          // Bounded memoization; high-color buffers still process in linear time without growing the map.
          if (cache.size < 65_536) cache.set(key, color);
        }
        put(index, color);
      } else if (checked.type === "shadow") {
        if (!occupied && visible(x - (checked.dx ?? 1), y - (checked.dy ?? 1)))
          put(index, checked.color);
      } else {
        let hasVisible = false;
        let hasTransparent = false;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if ((dx === 0 && dy === 0) || (checked.neighbors === 4 && dx !== 0 && dy !== 0))
              continue;
            if (visible(x + dx, y + dy)) hasVisible = true;
            else hasTransparent = true;
          }
        }
        if (checked.type === "cleanup") {
          if (occupied && !hasVisible) put(index, { r: 0, g: 0, b: 0, a: 0 });
        } else if (
          (occupied && hasTransparent && checked.placement !== "outer") ||
          (!occupied && hasVisible && checked.placement !== "inner")
        )
          put(index, checked.color);
      }
    }
  }
  return result;
}
