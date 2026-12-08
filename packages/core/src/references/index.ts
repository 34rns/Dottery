import { z } from "zod";
import { plainOptions, validateRasterImage } from "../formats/slice-schemas.js";
import {
  colorKey,
  distance,
  guardComparisons,
  MAX_UNIQUE_COLORS,
  readColor,
  vector,
} from "../image/internal.js";
import { extractPalette } from "../image/quantize.js";
import {
  type ReferenceImageDecoder,
  referenceAssetSchema,
  refImageSchema,
} from "../model/reference.js";
import {
  dimensionSchema,
  idSchema,
  MAX_DIMENSION,
  type Palette,
  type Project,
  paletteSchema,
  type RGBA,
  type RgbaBuffer,
} from "../model/schemas.js";
import { integer } from "../raster/internal.js";
import { orientReference, resampleReference } from "./resample.js";

export {
  fitReferenceToCanvas,
  type ReferenceFitMode,
  referenceGridSuggestion,
} from "./geometry.js";

const pixelateOptionsSchema = z.strictObject({
  width: dimensionSchema,
  height: dimensionSchema,
  method: z.enum(["nearest", "box", "median"]),
  palette: paletteSchema.nullish(),
  decodeImage: z.custom<ReferenceImageDecoder>(
    (value) => typeof value === "function",
    "Expected a reference image decoder",
  ),
});
export type PixelateReferenceOptions = z.infer<typeof pixelateOptionsSchema>;

export function decodeReference(
  project: Project,
  spriteId: string,
  referenceId: string,
  decodeImage: ReferenceImageDecoder,
) {
  idSchema.parse(spriteId);
  idSchema.parse(referenceId);
  const sprite = project.sprites.find((candidate) => candidate.id === spriteId);
  if (!sprite) throw new RangeError("Sprite does not exist");
  const found = sprite.references?.find((reference) => reference.id === referenceId);
  if (!found) throw new RangeError("Reference does not exist in the specified sprite");
  const reference = refImageSchema.parse(found);
  const stored = project.assets?.[reference.assetId];
  if (!stored) throw new RangeError("Reference asset does not exist");
  const asset = referenceAssetSchema.parse(stored);
  if (asset.mime !== reference.sourceInfo.mime)
    throw new RangeError("Reference source MIME must match its asset");
  if (typeof decodeImage !== "function") throw new TypeError("Expected a reference image decoder");
  const decoded = decodeImage(new Uint8Array(asset.bytes));
  validateRasterImage(decoded);
  if (
    decoded.width !== reference.sourceInfo.width ||
    decoded.height !== reference.sourceInfo.height
  )
    throw new RangeError("Decoded reference source dimensions must match source metadata");
  return { decoded, reference, sprite };
}

function applyPalette(buffer: RgbaBuffer, palette: Palette): void {
  const candidates = palette.colors
    .filter((color) => color.a > 0)
    .map((color) => ({ color, value: vector(color) }));
  const matches = new Map<number, RGBA>();
  for (let offset = 0; offset < buffer.data.length; offset += 4) {
    if (buffer.data[offset + 3] === 0) continue;
    const color = readColor(buffer, offset);
    const key = colorKey(color);
    let nearest = matches.get(key);
    if (nearest === undefined) {
      const first = candidates[0];
      if (!first) throw new RangeError("Visible pixels require a positive-alpha palette entry");
      if (matches.size === MAX_UNIQUE_COLORS)
        throw new RangeError("Reference palette matching exceeds 65,536 unique visible colors");
      guardComparisons(matches.size + 1, candidates.length);
      const value = vector(color);
      nearest = first.color;
      let best = Infinity;
      for (const candidate of candidates) {
        const delta = distance(candidate.value, value);
        if (delta < best) {
          nearest = candidate.color;
          best = delta;
        }
      }
      matches.set(key, nearest);
    }
    buffer.data[offset] = nearest.r;
    buffer.data[offset + 1] = nearest.g;
    buffer.data[offset + 2] = nearest.b;
  }
}

/** Resize the oriented source to the requested dimensions. Placement, display scale, opacity
 * and tint are preview metadata. Palette matching replaces RGB while retaining sampled alpha.
 */
export function pixelateReference(
  project: Project,
  spriteId: string,
  referenceId: string,
  options: PixelateReferenceOptions,
): RgbaBuffer {
  plainOptions(options);
  const { width, height, method, palette, decodeImage } = pixelateOptionsSchema.parse(options);
  const { decoded, reference } = decodeReference(project, spriteId, referenceId, decodeImage);
  const result = resampleReference(orientReference(decoded, reference), width, height, method);
  if (palette) applyPalette(result, palette);
  return result;
}

/** Extract from the original source order, counting the core transparent entry in maxColors.
 * Large rasters use a deterministic nearest sample grid within the core quantizer's bounds.
 */
export function extractReferencePalette(
  project: Project,
  spriteId: string,
  referenceId: string,
  maxColors: number,
  decodeImage: ReferenceImageDecoder,
): RGBA[] {
  integer(maxColors, "maximum colors", 1, 256);
  const { decoded } = decodeReference(project, spriteId, referenceId, decodeImage);
  const { width, height } = decoded;
  const scale = Math.min(
    1,
    MAX_DIMENSION / Math.max(width, height),
    Math.sqrt(MAX_UNIQUE_COLORS / (width * height)),
  );
  if (scale === 1) return extractPalette({ ...decoded, colorMode: "rgba" }, maxColors);
  const sampled = resampleReference(
    orientReference(decoded),
    Math.max(1, Math.floor(width * scale)),
    Math.max(1, Math.floor(height * scale)),
    "nearest",
  );
  if (!sampled.data.some((value, index) => index % 4 === 3 && value > 0)) {
    let target = 0;
    for (let from = 0; from < decoded.data.length && target < sampled.data.length; from += 4) {
      if (!decoded.data[from + 3]) continue;
      sampled.data.set(decoded.data.subarray(from, from + 4), target);
      target += 4;
    }
  }
  return extractPalette(sampled, maxColors);
}
