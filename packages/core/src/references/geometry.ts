import { z } from "zod";
import { rasterDimensionsSchema } from "../formats/slice-schemas.js";
import { dimensionSchema, type Sprite } from "../model/schemas.js";
import { roundRatio } from "../raster/internal.js";

type Dimensions = { width: number; height: number };
const fitModeSchema = z.enum(["contain", "cover", "pixel-match"]);
export type ReferenceFitMode = z.infer<typeof fitModeSchema>;

function validateDimensions(source: Dimensions, canvas: Dimensions): void {
  rasterDimensionsSchema.parse({ width: source.width, height: source.height });
  dimensionSchema.parse(canvas.width);
  dimensionSchema.parse(canvas.height);
}

/** Center the scaled image with floor rounding. Pixel-match uses one canvas pixel per source pixel. */
export function fitReferenceToCanvas(
  source: Dimensions,
  canvas: Dimensions,
  mode: ReferenceFitMode,
): { x: number; y: number; scale: number } {
  validateDimensions(source, canvas);
  fitModeSchema.parse(mode);
  let numerator = 1;
  let denominator = 1;
  if (mode !== "pixel-match") {
    const widthFits = canvas.width * source.height <= canvas.height * source.width;
    const byWidth = mode === "contain" ? widthFits : !widthFits;
    numerator = byWidth ? canvas.width : canvas.height;
    denominator = byWidth ? source.width : source.height;
  }
  // Keep exact products until division. Clamp cover to the integer interval that covers both edges.
  const offset = (available: number, length: number) => {
    const space = available * denominator - length * numerator;
    const center = Math.floor(space / (2 * denominator));
    return mode === "cover" ? Math.max(center, Math.ceil(space / denominator)) || 0 : center;
  };
  return {
    x: offset(canvas.width, source.width),
    y: offset(canvas.height, source.height),
    scale: numerator / denominator,
  };
}

/** Choose the largest fitting power-of-two long side without enlarging the source.
 * Round the short side half-up, at least one pixel, then use the largest square grid
 * cell of 1, 2, 4, or 8 pixels that divides both dimensions, starting at the origin.
 */
export function referenceGridSuggestion(
  source: Dimensions,
  canvas: Dimensions,
): Dimensions & { gridSettings: Sprite["gridSettings"] } {
  validateDimensions(source, canvas);
  const longSide = Math.max(source.width, source.height);
  const limit = Math.min(
    longSide,
    Math.floor((canvas.width * longSide) / source.width),
    Math.floor((canvas.height * longSide) / source.height),
  );
  let size = 1;
  while (size * 2 <= limit) size *= 2;
  const width = Math.max(1, roundRatio(source.width * size, longSide));
  const height = Math.max(1, roundRatio(source.height * size, longSide));
  let cell = 8;
  while (width % cell !== 0 || height % cell !== 0) cell /= 2;
  return { width, height, gridSettings: { w: cell, h: cell, offsetX: 0, offsetY: 0 } };
}
