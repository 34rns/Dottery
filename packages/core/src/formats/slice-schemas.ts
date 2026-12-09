import { z } from "zod";
import { decodeBase64 } from "../model/base64.js";
import { frameSchema, idSchema, MAX_BUFFER_BYTES } from "../model/schemas.js";
import type { RasterImage } from "./png.js";

export const MAX_RASTER_BYTES = 64 * 1024 * 1024;
export const MAX_SHEET_FRAMES = 4096;
const side = z.number().int().min(1).max(16384);
const gap = z.number().int().min(0).max(16384);
export const rasterDimensionsSchema = z
  .strictObject({ width: side, height: side })
  .refine(
    (value) => value.width * value.height * 4 <= MAX_RASTER_BYTES,
    "Raster image exceeds 64 MiB",
  );

export function plainOptions(input: unknown): void {
  if (
    input === null ||
    typeof input !== "object" ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
  )
    throw new TypeError("Expected plain options");
  if (
    Reflect.ownKeys(input).some(
      (key) =>
        typeof key !== "string" ||
        !Object.getOwnPropertyDescriptor(input, key)?.enumerable ||
        !Object.hasOwn(Object.getOwnPropertyDescriptor(input, key) ?? {}, "value"),
    )
  )
    throw new TypeError("Expected plain data properties");
}

export function validateRasterImage(image: RasterImage): void {
  plainOptions(image);
  if (Object.keys(image).length !== 3 || !Object.hasOwn(image, "data"))
    throw new TypeError("Expected a RasterImage");
  rasterDimensionsSchema.parse({ width: image.width, height: image.height });
  if (
    !(image.data instanceof Uint8ClampedArray) ||
    !(image.data.buffer instanceof ArrayBuffer) ||
    image.data.length !== image.width * image.height * 4
  )
    throw new TypeError("Expected exact non-shared RGBA bytes");
}

export const sliceOptionsSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("grid"),
    cellWidth: side,
    cellHeight: side,
    spacing: gap.optional(),
    margin: gap.optional(),
  }),
  z.strictObject({ mode: z.literal("rows-cols"), rows: side, columns: side }),
  z.strictObject({
    mode: z.literal("auto"),
    connectivity: z.union([z.literal(4), z.literal(8)]).optional(),
  }),
]);
export type SliceOptions = z.infer<typeof sliceOptionsSchema>;

export function decodeRasterBytes(text: string, byteLength: number): Uint8Array {
  if (
    !Number.isSafeInteger(byteLength) ||
    byteLength < 4 ||
    byteLength > MAX_RASTER_BYTES ||
    text.length !== Math.ceil(byteLength / 3) * 4
  )
    throw new RangeError("Raster base64 exceeds exact byte bounds");
  if (byteLength <= MAX_BUFFER_BYTES) return decodeBase64(text, byteLength);
  // Reuse canonical model decoding in complete triplets without widening document buffers.
  const chunkBytes = Math.floor(MAX_BUFFER_BYTES / 3) * 3;
  const data = new Uint8Array(byteLength);
  for (let offset = 0; offset < byteLength; offset += chunkBytes) {
    const length = Math.min(chunkBytes, byteLength - offset);
    const start = (offset / 3) * 4;
    data.set(decodeBase64(text.slice(start, start + Math.ceil(length / 3) * 4), length), offset);
  }
  return data;
}

export const serializedRasterImageSchema = z
  .strictObject({
    width: side,
    height: side,
    encoding: z.literal("base64"),
    data: z.string().max(Math.ceil(MAX_RASTER_BYTES / 3) * 4),
  })
  .superRefine((value, ctx) => {
    try {
      rasterDimensionsSchema.parse({ width: value.width, height: value.height });
      decodeRasterBytes(value.data, value.width * value.height * 4);
    } catch {
      ctx.addIssue({ code: "custom", message: "Invalid canonical RasterImage bytes or bounds" });
    }
  });
export type SerializedRasterImage = z.infer<typeof serializedRasterImageSchema>;
const importSpriteSheetOptionsSchema = z.strictObject({
  spriteId: idSchema,
  layerId: idSchema,
  slicing: sliceOptionsSchema,
  mode: z.enum(["append", "replace"]).optional(),
  durationMs: frameSchema.shape.durationMs.optional(),
  // Zero-based indices into the detected slices, listed in output order.
  frames: z
    .array(
      z.strictObject({
        sliceIndex: z
          .number()
          .int()
          .min(0)
          .max(MAX_SHEET_FRAMES - 1),
        durationMs: frameSchema.shape.durationMs.optional(),
      }),
    )
    .min(1)
    .max(MAX_SHEET_FRAMES)
    .refine(
      (frames) => new Set(frames.map(({ sliceIndex }) => sliceIndex)).size === frames.length,
      "Frame order must contain unique slice indices",
    )
    .optional(),
  requireUndo: z.boolean().optional(),
});
export const importSpriteSheetParamsSchema = importSpriteSheetOptionsSchema.extend({
  image: serializedRasterImageSchema,
});
export const importSpriteSheetCommandParamsSchema = z.union([
  importSpriteSheetParamsSchema,
  importSpriteSheetOptionsSchema.extend({ referenceId: idSchema }),
]);
export type ImportSpriteSheetCommandData = {
  type: "ImportSpriteSheet";
  params: z.infer<typeof importSpriteSheetCommandParamsSchema>;
};
