import { z } from "zod";
import type { CommandData } from "../commands/schemas.js";
import { isLocked } from "../commands/target.js";
import { serializeRasterImage, sliceRectangles, validateImportSlices } from "../formats/slice.js";
import {
  importSpriteSheetParamsSchema,
  plainOptions,
  type SliceOptions,
  sliceOptionsSchema,
} from "../formats/slice-schemas.js";
import type { ReferenceImageDecoder } from "../model/reference.js";
import type { Project } from "../model/schemas.js";
import type { Rect } from "../raster/internal.js";
import { decodeReference } from "./index.js";

const MAX_REFERENCE_SHEET_SLICES = 128;
const optionsSchema = z.strictObject({
  slice: sliceOptionsSchema,
  decodeImage: z.custom<ReferenceImageDecoder>(
    (value) => typeof value === "function",
    "Expected a reference image decoder",
  ),
  target: importSpriteSheetParamsSchema.pick({ layerId: true, durationMs: true }).optional(),
});

/** Use the original decoded raster. Reference display transforms do not affect its slices. */
export function prepareReferenceSheet(
  project: Project,
  spriteId: string,
  referenceId: string,
  options: {
    slice: SliceOptions;
    decodeImage: ReferenceImageDecoder;
    target?: { layerId: string; durationMs?: number };
  },
): { source: { width: number; height: number }; slices: Rect[]; command?: CommandData } {
  plainOptions(options);
  plainOptions(options.slice);
  if (options.target !== undefined) plainOptions(options.target);
  const { slice, target, decodeImage } = optionsSchema.parse(options);
  const { decoded, sprite } = decodeReference(project, spriteId, referenceId, decodeImage);
  if (target) {
    if (sprite.layers.find(({ id }) => id === target.layerId)?.type !== "image")
      throw new RangeError("Import requires an existing image layer");
    if (isLocked(sprite, target.layerId)) throw new Error("Import target layer is locked");
  }

  const source = { width: decoded.width, height: decoded.height };
  const slices = sliceRectangles(decoded, slice, MAX_REFERENCE_SHEET_SLICES);
  validateImportSlices(slices, target ? sprite.frames.length : 0);
  if (!target) return { source, slices };
  if (
    sprite.tilemaps?.length &&
    slices.some(({ width, height }) => width > sprite.width || height > sprite.height)
  )
    throw new RangeError("Import cannot resize a sprite with tilemaps");

  // Canonical JSON omits explicit undefined options and represents a zero gap as +0.
  const slicing = JSON.parse(JSON.stringify(slice)) as SliceOptions;
  return {
    source,
    slices,
    command: {
      type: "ImportSpriteSheet",
      params: {
        spriteId,
        layerId: target.layerId,
        image: serializeRasterImage(decoded),
        slicing,
        mode: "append",
        requireUndo: true,
        ...(target.durationMs === undefined ? {} : { durationMs: target.durationMs }),
      },
    },
  };
}
