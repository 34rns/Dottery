import { z } from "zod";
import { decodeBase64, encodeBase64 } from "../model/base64.js";
import {
  blendModeSchema,
  colorModeSchema,
  dimensionSchema,
  idSchema,
  MAX_BUFFER_BYTES,
  type PixelBuffer,
  pixelBufferSchema,
  rgbaSchema,
} from "../model/schemas.js";
import { validateMask } from "../raster/pattern.js";
import { deserializeSelection, type SerializedSelection } from "../selection/index.js";
import { validateSymmetry, validateTileMode } from "../symmetry/index.js";
import { validateTransformOperation } from "../transform/index.js";
import { copyJson, type JsonValue } from "./json.js";

export const MAX_COMMANDS = 1024;
export const MAX_BATCH_DEPTH = 16;
const coordinate = z.number().int().min(-1_000_000).max(1_000_000);
const byte = z.number().int().min(0).max(255);
export const colorSchema = z.union([byte, rgbaSchema]);
export const targetSchema = z.strictObject({
  spriteId: idSchema,
  layerId: idSchema,
  frameIndex: z.number().int().min(0),
});
const point = z.strictObject({ x: coordinate, y: coordinate });
const rect = point.extend({ width: coordinate, height: coordinate });
const bufferSchema = z
  .strictObject({
    colorMode: colorModeSchema,
    width: dimensionSchema,
    height: dimensionSchema,
    encoding: z.literal("base64"),
    data: z.string().max(Math.ceil(MAX_BUFFER_BYTES / 3) * 4),
  })
  .superRefine((buffer, ctx) => {
    try {
      decodeBase64(
        buffer.data,
        buffer.width * buffer.height * (buffer.colorMode === "rgba" ? 4 : 1),
      );
    } catch {
      ctx.addIssue({ code: "custom", path: ["data"], message: "Invalid canonical buffer bytes" });
    }
  });
export type SerializedBuffer = z.infer<typeof bufferSchema>;
export type CelTarget = z.infer<typeof targetSchema>;

export function serializeBuffer(buffer: PixelBuffer): SerializedBuffer {
  const parsed = pixelBufferSchema.parse(buffer);
  return {
    colorMode: parsed.colorMode,
    width: parsed.width,
    height: parsed.height,
    encoding: "base64",
    data: encodeBase64(parsed.data),
  };
}

export function decodeBuffer(buffer: SerializedBuffer): PixelBuffer {
  const bytes = decodeBase64(
    buffer.data,
    buffer.width * buffer.height * (buffer.colorMode === "rgba" ? 4 : 1),
  );
  return buffer.colorMode === "rgba"
    ? {
        colorMode: "rgba",
        width: buffer.width,
        height: buffer.height,
        data: new Uint8ClampedArray(bytes),
      }
    : { colorMode: "indexed", width: buffer.width, height: buffer.height, data: bytes };
}

const brush = z.union([
  z.strictObject({ kind: z.enum(["square", "circle"]), size: z.number().int().min(0).max(2048) }),
  z.strictObject({ kind: z.literal("custom"), buffer: bufferSchema }),
]);
const shape = z.strictObject({ filled: z.boolean().optional() });
const selection = z.unknown().transform((input): SerializedSelection => {
  deserializeSelection(input);
  return input as SerializedSelection;
});
const context = z.strictObject({
  selection: selection.optional(),
  symmetry: z.unknown().transform(validateSymmetry).optional(),
  tile: z.unknown().transform(validateTileMode).optional(),
});
export type DrawingContext = z.infer<typeof context>;
const mask = z
  .strictObject({
    pattern: z.strictObject({
      width: z.number().int().min(1).max(64),
      height: z.number().int().min(1).max(64),
      levels: z.number().int().min(1).max(4096),
      values: z.array(z.number().int().min(0).max(4095)).max(4096),
    }),
    coverage: z.number().min(0).max(1),
  })
  .superRefine((value, ctx) => {
    try {
      validateMask(value);
    } catch {
      ctx.addIssue({ code: "custom", message: "Invalid raster dither mask" });
    }
  });
const shapeParams = z.strictObject({
  target: targetSchema,
  context: context.optional(),
  rect,
  color: colorSchema,
  options: shape.optional(),
});
export const paramSchemas = {
  SetPixels: z.strictObject({
    target: targetSchema,
    context: context.optional(),
    pixels: z.array(point.extend({ color: colorSchema })).max(65536),
  }),
  DrawLine: z.strictObject({
    target: targetSchema,
    context: context.optional(),
    from: point,
    to: point,
    color: colorSchema,
    options: z.strictObject({ brush: brush.optional(), mask: mask.optional() }).optional(),
  }),
  DrawRect: shapeParams,
  DrawEllipse: shapeParams.refine(
    (params) => Math.abs(params.rect.width) <= 8192 && Math.abs(params.rect.height) <= 8192,
    "Ellipse extents exceed 8192",
  ),
  FloodFill: z.strictObject({
    target: targetSchema,
    context: context.optional(),
    seed: point,
    color: colorSchema,
    options: z
      .strictObject({
        contiguous: z.boolean().optional(),
        tolerance: byte.optional(),
        mask: mask.optional(),
      })
      .optional(),
  }),
  ClearRegion: z.strictObject({
    target: targetSchema,
    context: context.optional(),
    rect: point.extend({
      width: z.number().int().min(0).max(1_000_000),
      height: z.number().int().min(0).max(1_000_000),
    }),
    mask: mask.optional(),
  }),
  PasteBuffer: z.strictObject({
    target: targetSchema,
    context: context.optional(),
    buffer: bufferSchema,
    x: coordinate,
    y: coordinate,
    options: z
      .strictObject({ mode: blendModeSchema.optional(), opacity: byte.optional() })
      .optional(),
  }),
  Transform: z
    .strictObject({
      target: targetSchema,
      operation: z.unknown().transform(validateTransformOperation),
      scope: z.enum(["layer", "selection"]).optional(),
      selection: selection.optional(),
    })
    .refine(
      (params) => params.scope !== "selection" || params.selection !== undefined,
      "Selection scope requires a selection mask",
    ),
};
export type LeafCommandData = {
  [K in keyof typeof paramSchemas]: { type: K; params: z.infer<(typeof paramSchemas)[K]> };
}[keyof typeof paramSchemas];
export type CommandData = LeafCommandData | { type: "Batch"; params: { commands: CommandData[] } };
export type CommandType = CommandData["type"];
const envelope = z.strictObject({ type: z.string(), params: z.unknown() });
const batchParams = z.strictObject({ commands: z.array(z.unknown()).max(MAX_COMMANDS) });

export function parseCommand(input: unknown): CommandData {
  const json = copyJson(input);
  let count = 0;
  const parse = (value: JsonValue, depth: number): CommandData => {
    if (++count > MAX_COMMANDS || depth > MAX_BATCH_DEPTH)
      throw new RangeError("Batch work limit exceeded");
    const data = envelope.parse(value);
    if (data.type === "Batch") {
      const params = batchParams.parse(data.params);
      return {
        type: "Batch",
        params: {
          commands: params.commands.map((command) => parse(command as JsonValue, depth + 1)),
        },
      };
    }
    if (!Object.hasOwn(paramSchemas, data.type)) throw new TypeError("Unknown command type");
    const type = data.type as keyof typeof paramSchemas;
    return { type, params: paramSchemas[type].parse(data.params) } as LeafCommandData;
  };
  return parse(json, 0);
}
