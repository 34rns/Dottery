import { z } from "zod";
import {
  type ImportSpriteSheetCommandData,
  importSpriteSheetCommandParamsSchema,
} from "../formats/slice-schemas.js";
import { validateAdjustmentOperation } from "../image/index.js";
import { decodeBase64, encodeBase64 } from "../model/base64.js";
import {
  blendModeSchema,
  colorModeSchema,
  dimensionSchema,
  idSchema,
  MAX_BUFFER_BYTES,
  type PixelBuffer,
  paletteSchema,
  pixelBufferSchema,
  rgbaSchema,
  tileRefSchema,
} from "../model/schemas.js";
import { serializedTilemapSchema } from "../model/serialization.js";
import { validatePaletteOperation } from "../palette/index.js";
import { validateMask } from "../raster/pattern.js";
import { deserializeSelection, type SerializedSelection } from "../selection/index.js";
import { type StructureCommandData, structureParamSchemas } from "../structure/schemas.js";
import { validateSymmetry, validateTileMode } from "../symmetry/index.js";
import { validateTransformOperation } from "../transform/index.js";
import { copyJson, type JsonValue } from "./json.js";
import { rawPixelRegionSchema, rawPixelRunsSchema } from "./raw-pixels.js";

export const MAX_COMMANDS = 1024;
export const MAX_BULK_COMMANDS = 10_000;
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
  RestoreProject: z.strictObject({
    snapshot: z.string().min(1),
    stageRevert: z.literal(true).optional(),
  }),
  PromoteVariant: z
    .strictObject({ sourceId: idSchema, variantId: idSchema })
    .refine(
      ({ sourceId, variantId }) => sourceId !== variantId,
      "Source and variant IDs must be distinct",
    ),
  SetTilemap: z.strictObject({ spriteId: idSchema, map: serializedTilemapSchema }),
  StampTiles: z.strictObject({
    spriteId: idSchema,
    layerId: idSchema,
    cells: z
      .array(z.strictObject({ x: coordinate, y: coordinate, ref: tileRefSchema.nullable() }))
      .max(65536),
  }),
  SetTile: z.strictObject({
    spriteId: idSchema,
    layerId: idSchema,
    tileIndex: z.number().int().min(0).max(4095),
    buffer: bufferSchema,
  }),
  ImportSpriteSheet: importSpriteSheetCommandParamsSchema,
  ...structureParamSchemas,
  SetPixels: z.strictObject({
    target: targetSchema,
    context: context.optional(),
    pixels: z.array(point.extend({ color: colorSchema })).max(65536),
  }),
  SetPixelsRaw: z.strictObject({
    target: targetSchema,
    region: rawPixelRegionSchema,
    colorMode: colorModeSchema,
    runs: rawPixelRunsSchema,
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
  EditPalette: z.strictObject({
    paletteId: idSchema,
    operation: z.unknown().transform(validatePaletteOperation),
  }),
  SetPalette: z.strictObject({
    paletteId: idSchema,
    colors: paletteSchema.shape.colors,
    name: paletteSchema.shape.name.optional(),
    remap: z.array(byte).min(1).max(256).optional(),
  }),
  ConvertColorMode: z.strictObject({
    spriteId: idSchema,
    colorMode: colorModeSchema,
    paletteId: idSchema.optional(),
    dither: z.boolean().optional(),
  }),
  RemapPalette: z.strictObject({
    spriteId: idSchema,
    paletteId: idSchema,
    map: z.array(byte).min(1).max(256).optional(),
  }),
  ReplaceColor: z.strictObject({
    target: targetSchema,
    from: colorSchema,
    to: colorSchema,
    selection: selection.optional(),
  }),
  AdjustColors: z.strictObject({
    target: targetSchema,
    operation: z.unknown().transform(validateAdjustmentOperation),
    selection: selection.optional(),
  }),
};
export type LeafCommandData = {
  [K in keyof typeof paramSchemas]: { type: K; params: z.infer<(typeof paramSchemas)[K]> };
}[keyof typeof paramSchemas];
export type StructuralColorCommandData = Extract<
  LeafCommandData,
  {
    type: "EditPalette" | "SetPalette" | "ConvertColorMode" | "RemapPalette";
  }
>;
export type PixelColorCommandData = Extract<
  LeafCommandData,
  { type: "ReplaceColor" | "AdjustColors" }
>;
export type DrawingCommandData = Exclude<
  LeafCommandData,
  | StructureCommandData
  | StructuralColorCommandData
  | PixelColorCommandData
  | ImportSpriteSheetCommandData
  | ProjectReplacementCommandData
  | { type: "Transform" | "SetPixelsRaw" }
  | TilemapCommandData
>;
export type ProjectReplacementCommandData = Extract<
  LeafCommandData,
  { type: "RestoreProject" | "PromoteVariant" }
>;
export type TilemapCommandData = Extract<
  LeafCommandData,
  { type: "SetTilemap" | "StampTiles" | "SetTile" }
>;
export type { ImportSpriteSheetCommandData } from "../formats/slice-schemas.js";
export type { StructureCommandData } from "../structure/schemas.js";
export type CommandData =
  | LeafCommandData
  | { type: "Batch"; params: { commands: CommandData[]; requireUndo?: true; bulk?: true } };
export type CommandType = CommandData["type"];

export function isProjectReplacement(data: CommandData): data is ProjectReplacementCommandData {
  return data.type === "RestoreProject" || data.type === "PromoteVariant";
}

export function isStageRevert(data: CommandData): boolean {
  return data.type === "RestoreProject" && data.params.stageRevert === true;
}

const envelope = z.strictObject({ type: z.string(), params: z.unknown() });
const batchParams = z.strictObject({
  commands: z.array(z.unknown()).max(MAX_COMMANDS),
  requireUndo: z.literal(true).optional(),
});
const bulkBatchParams = batchParams.extend({
  commands: z.array(z.unknown()).min(1).max(MAX_BULK_COMMANDS),
  bulk: z.literal(true),
});

function parseLeaf(data: z.infer<typeof envelope>): LeafCommandData {
  if (!Object.hasOwn(paramSchemas, data.type)) throw new TypeError("Unknown command type");
  const type = data.type as keyof typeof paramSchemas;
  return { type, params: paramSchemas[type].parse(data.params) } as LeafCommandData;
}

export function parseCommand(input: unknown): CommandData {
  const json = copyJson(input);
  let count = 0;
  const parse = (value: JsonValue, depth: number): CommandData => {
    if (++count > MAX_COMMANDS || depth > MAX_BATCH_DEPTH)
      throw new RangeError("Batch work limit exceeded");
    const data = envelope.parse(value);
    if (data.type !== "Batch") return parseLeaf(data);
    if (
      depth === 0 &&
      data.params !== null &&
      typeof data.params === "object" &&
      Object.hasOwn(data.params, "bulk")
    ) {
      const { commands, requireUndo } = bulkBatchParams.parse(data.params);
      return {
        type: "Batch",
        params: {
          bulk: true,
          commands: commands.map((command) => {
            const leaf = envelope.parse(command);
            if (leaf.type === "Batch") throw new TypeError("Bulk Batch accepts only leaf commands");
            return parseLeaf(leaf);
          }),
          ...(requireUndo ? { requireUndo } : {}),
        },
      };
    }
    const { commands, requireUndo } = batchParams.parse(data.params);
    return {
      type: "Batch",
      params: {
        commands: commands.map((command) => parse(command as JsonValue, depth + 1)),
        ...(requireUndo ? { requireUndo } : {}),
      },
    };
  };
  return parse(json, 0);
}
