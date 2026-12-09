import { z } from "zod";
import {
  dimensionSchema,
  frameSchema,
  idSchema,
  MAX_DIMENSION,
  rgbaSchema,
  tagSchema,
} from "./model/schemas.js";
import { MAX_COORDINATE } from "./raster/internal.js";
import { deserializeSelection } from "./selection/index.js";

const coordinate = z.number().int().min(-MAX_COORDINATE).max(MAX_COORDINATE);
const doubledCoordinate = z
  .number()
  .int()
  .min(-2 * MAX_COORDINATE)
  .max(2 * MAX_COORDINATE);
const byte = z.number().int().min(0).max(255);
const flag = z.boolean().optional();
const frameIndex = frameSchema.shape.index;
const onionCount = z.number().int().min(0).max(32);
const tint = z.string().regex(/^#?(?:[\da-fA-F]{3}|[\da-fA-F]{4}|[\da-fA-F]{6}|[\da-fA-F]{8})$/u);

const tool = z.enum([
  "pan",
  "pencil",
  "eraser",
  "line",
  "rectangle",
  "ellipse",
  "fill",
  "picker",
  "gradient",
  "select-rect",
  "select-ellipse",
  "lasso",
  "wand",
  "move",
  "zoom",
  "tile-stamp",
]);
const toolOptions = z
  .strictObject({
    size: z.number().int().min(1).max(64).optional(),
    shape: z.enum(["square", "circle"]).optional(),
    pixelPerfect: flag,
    filled: flag,
    pressure: flag,
    primary: rgbaSchema.optional(),
    secondary: rgbaSchema.optional(),
    contiguous: flag,
    tolerance: byte.optional(),
    symmetry: z
      .strictObject({
        mode: z.enum(["none", "horizontal", "vertical", "both", "radial"]),
        x2: doubledCoordinate,
        y2: doubledCoordinate,
        count: z.number().int().min(2).max(32),
      })
      .optional(),
    tileMode: z.enum(["none", "x", "y", "both"]).optional(),
  })
  .refine((options) => Object.values(options).some((value) => value !== undefined), {
    message: "At least one tool option is required",
  });
const guide = z.strictObject({
  enabled: z.boolean(),
  spacingX: dimensionSchema,
  spacingY: dimensionSchema,
  offsetX: coordinate,
  offsetY: coordinate,
});
const celTarget = z.strictObject({ spriteId: idSchema, layerId: idSchema, frameIndex });
const maxMaskBytes = Math.ceil(MAX_DIMENSION ** 2 / 8);
const selectionMask = z
  .strictObject({
    width: dimensionSchema,
    height: dimensionSchema,
    encoding: z.literal("base64"),
    data: z.string().max(Math.ceil(maxMaskBytes / 3) * 4),
  })
  .superRefine((value, context) => {
    try {
      deserializeSelection(value);
    } catch {
      context.addIssue({
        code: "custom",
        path: ["data"],
        message: "Invalid packed selection data",
      });
    }
  });

export const editorActionSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("tool"), tool }),
  z.strictObject({ type: z.literal("tool_options"), options: toolOptions }),
  z.strictObject({ type: z.literal("zoom"), zoom: z.number().int().min(1).max(1024) }),
  z.strictObject({ type: z.literal("fit") }),
  // Pan deltas are CSS pixels; the view converts them to integer device pixels.
  z.strictObject({ type: z.literal("pan"), dx: coordinate, dy: coordinate }),
  z
    .strictObject({ type: z.literal("grid"), visible: flag, guide: guide.optional() })
    .refine(({ visible, guide }) => visible !== undefined || guide !== undefined, {
      message: "At least one grid setting is required",
    }),
  z.strictObject({ type: z.literal("references"), visible: z.boolean() }),
  z.strictObject({
    type: z.literal("onion"),
    enabled: z.boolean(),
    previous: onionCount.optional(),
    next: onionCount.optional(),
    opacity: byte.optional(),
    previousTint: tint.optional(),
    nextTint: tint.optional(),
    position: z.enum(["under", "over"]).optional(),
    excludedLayerIds: z
      .array(idSchema)
      .max(128)
      .overwrite((ids) => [...new Set(ids)])
      .optional(),
  }),
  z
    .strictObject({
      type: z.literal("timeline"),
      operation: z.enum(["play", "pause", "scrub"]),
      spriteId: idSchema,
      frameIndex: frameIndex.optional(),
    })
    .refine(({ operation, frameIndex }) => operation !== "scrub" || frameIndex !== undefined, {
      path: ["frameIndex"],
      message: "A frame index is required when scrubbing",
    }),
  z
    .strictObject({
      type: z.literal("timeline_options"),
      spriteId: idSchema,
      loop: flag,
      speed: z.literal([0.25, 0.5, 1, 2, 4]).optional(),
      tagName: tagSchema.shape.name.or(z.literal("")).optional(),
    })
    .refine(
      ({ loop, speed, tagName }) =>
        loop !== undefined || speed !== undefined || tagName !== undefined,
      { message: "At least one timeline option is required" },
    ),
  z
    .strictObject({
      type: z.literal("settings"),
      theme: z.enum(["dark", "light", "system"]).optional(),
      reducedMotion: flag,
      textScale: z.number().int().min(100).max(150).optional(),
    })
    .refine(
      ({ theme, reducedMotion, textScale }) =>
        theme !== undefined || reducedMotion !== undefined || textScale !== undefined,
      { message: "At least one editor setting is required" },
    ),
  z.strictObject({
    type: z.literal("selection"),
    target: celTarget,
    mask: selectionMask.nullable(),
  }),
  z.strictObject({ type: z.literal("active_target"), target: celTarget }),
]);

export type EditorAction = z.infer<typeof editorActionSchema>;

export type EditorControlEvent = {
  type: "editor-control";
  projectId: string;
  sequence: number;
  action: EditorAction;
  /** Confirmed document revision at which a selection target was resolved. */
  documentRevision?: number;
};
