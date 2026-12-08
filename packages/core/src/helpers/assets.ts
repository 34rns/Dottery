import { z } from "zod";
import { createCommand } from "../commands/registry.js";
import { type CelTarget, type CommandData, serializeBuffer } from "../commands/schemas.js";
import { renderFrames } from "../formats/export.js";
import type { RasterImage } from "../formats/png.js";
import { plainOptions, validateRasterImage } from "../formats/slice-schemas.js";
import { indexedToRgba, rgbaToIndexed } from "../image/conversion.js";
import { colorKey, guardComparisons, MAX_UNIQUE_COLORS, readColor } from "../image/internal.js";
import { cloneBuffer } from "../model/clone.js";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import {
  colorModeSchema,
  idSchema,
  layerSchema,
  type Palette,
  type PixelBuffer,
  type Project,
  projectSchema,
  type RGBA,
  type RgbaBuffer,
} from "../model/schemas.js";
import { findNearestColor } from "../palette/index.js";
import { line, rectangle } from "../raster/index.js";
import { requireNewIds } from "../structure/internal.js";
import { finishPixels, type HelperEdit, resolveHelperTarget } from "./internal.js";

const coordinate = z.number().int().min(-1_000_000).max(1_000_000);
export const importHelperOptionsSchema = z.strictObject({
  x: coordinate.default(0),
  y: coordinate.default(0),
  fit: z.enum(["none", "contain", "stretch"]).default("contain"),
  quantize: z.boolean().default(false),
});
export type ImportHelperOptions = z.input<typeof importHelperOptionsSchema>;
export const placeSpriteHelperOptionsSchema = z.strictObject({
  sourceSpriteId: idSchema,
  sourceFrame: z.number().int().min(0).default(0),
  x: coordinate,
  y: coordinate,
});
export type PlaceSpriteHelperOptions = z.input<typeof placeSpriteHelperOptionsSchema>;
export const templateHelperOptionsSchema = z.strictObject({
  spriteId: idSchema,
  layerId: idSchema,
  guideLayerId: idSchema,
  paletteId: idSchema,
  name: layerSchema.shape.name.optional(),
  size: z.union([z.literal(16), z.literal(32), z.literal(64)]),
  kind: z.enum(["character", "tile", "icon", "ui-button"]),
  colorMode: colorModeSchema.default("rgba"),
});
export type TemplateHelperOptions = z.input<typeof templateHelperOptionsSchema>;

function quantizeRgba(buffer: RgbaBuffer, palette: Palette): RgbaBuffer {
  if (palette.colors[0]?.a === 0) return indexedToRgba(rgbaToIndexed(buffer, palette), palette);
  // RGBA palettes may have 256 opaque entries, so adding a synthetic indexed zero would lose one.
  const visiblePalette = { ...palette, colors: palette.colors.filter((color) => color.a > 0) };
  const result = createRgbaBuffer(buffer.width, buffer.height);
  const cache = new Map<number, RGBA>();
  for (let offset = 0; offset < buffer.data.length; offset += 4) {
    if (!buffer.data[offset + 3]) continue;
    const color = readColor(buffer, offset);
    const key = colorKey(color);
    let matched = cache.get(key);
    if (!matched) {
      if (!visiblePalette.colors.length)
        throw new RangeError("Visible pixels require a positive-alpha palette color");
      if (cache.size === MAX_UNIQUE_COLORS)
        throw new RangeError("Image conversion exceeds 65,536 unique visible colors");
      guardComparisons(cache.size + 1, visiblePalette.colors.length);
      matched = visiblePalette.colors[findNearestColor(visiblePalette, color)];
      if (!matched) throw new RangeError("No visible palette color");
      cache.set(key, matched);
    }
    result.data.set([matched.r, matched.g, matched.b, matched.a], offset);
  }
  return result;
}

/** Positive source alpha replaces a pixel exactly; transparent source pixels leave destination bytes intact. */
function overlay(
  before: PixelBuffer,
  source: RgbaBuffer,
  palette: Palette,
  quantize: boolean,
): PixelBuffer {
  const converted =
    before.colorMode === "indexed"
      ? rgbaToIndexed(source, palette)
      : quantize
        ? quantizeRgba(source, palette)
        : source;
  const after = cloneBuffer(before);
  const stride = before.colorMode === "rgba" ? 4 : 1;
  for (let index = 0; index < before.width * before.height; index++) {
    if (!source.data[index * 4 + 3]) continue;
    after.data.set(converted.data.subarray(index * stride, (index + 1) * stride), index * stride);
  }
  return after;
}

export function buildImportHelper(
  project: Project,
  target: CelTarget,
  image: RasterImage,
  options: unknown = {},
): HelperEdit {
  plainOptions(options);
  const opts = importHelperOptionsSchema.parse(options);
  validateRasterImage(image);
  const { buffer, palette } = resolveHelperTarget(project, target, { allowMissing: true });
  let width = image.width;
  let height = image.height;
  if (opts.fit === "stretch") {
    width = buffer.width;
    height = buffer.height;
  } else if (opts.fit === "contain") {
    const scale = Math.min(buffer.width / width, buffer.height / height);
    // Round fitted dimensions once, then nearest sample by floor; no fractional raster coordinates persist.
    width = Math.max(1, Math.floor(width * scale + 0.5));
    height = Math.max(1, Math.floor(height * scale + 0.5));
  }
  // Sample only the clipped destination: a 64 MiB source never needs a full-sized clone.
  const sampled = createRgbaBuffer(buffer.width, buffer.height);
  const left = Math.max(0, opts.x);
  const top = Math.max(0, opts.y);
  const right = Math.min(buffer.width, opts.x + width);
  const bottom = Math.min(buffer.height, opts.y + height);
  for (let y = top; y < bottom; y++) {
    const sy = Math.floor(((y - opts.y) * image.height) / height);
    for (let x = left; x < right; x++) {
      const sx = Math.floor(((x - opts.x) * image.width) / width);
      const offset = (sy * image.width + sx) * 4;
      if (image.data[offset + 3])
        sampled.data.set(image.data.subarray(offset, offset + 4), (y * buffer.width + x) * 4);
    }
  }
  return finishPixels(project, target, buffer, overlay(buffer, sampled, palette, opts.quantize), {
    operation: "import_image",
    fit: opts.fit,
    width,
    height,
    x: opts.x,
    y: opts.y,
  });
}

/** Trace visible colors only; zero-alpha RGBA bytes and invisible indexed entries retain their exact values. */
export function buildTraceHelper(project: Project, target: CelTarget): HelperEdit {
  const { buffer, palette } = resolveHelperTarget(project, target);
  const rgba = buffer.colorMode === "rgba" ? buffer : indexedToRgba(buffer, palette);
  return finishPixels(project, target, buffer, overlay(buffer, rgba, palette, true), {
    operation: "trace_to_palette",
  });
}

export function buildTemplateHelper(project: Project, options: unknown): HelperEdit {
  plainOptions(options);
  const opts = templateHelperOptionsSchema.parse(options);
  projectSchema.parse(project);
  requireNewIds(project, [opts.spriteId, opts.layerId, opts.guideLayerId]);
  const palette = project.palettes.find((palette) => palette.id === opts.paletteId);
  if (!palette) throw new RangeError("Template palette does not exist");
  const size = opts.size;
  const guides = createRgbaBuffer(size, size);
  const color: RGBA = { r: 72, g: 160, b: 208, a: 255 };
  const margin = size / 8;
  const center = size / 2;
  rectangle(
    guides,
    { x: margin, y: margin, width: size - 2 * margin, height: size - 2 * margin },
    color,
  );
  line(guides, { x: center, y: margin }, { x: center, y: size - margin - 1 }, color);
  const y = opts.kind === "character" ? (size * 3) / 4 : center;
  line(guides, { x: margin, y }, { x: size - margin - 1, y }, color);
  if (opts.kind === "character")
    rectangle(guides, { x: size / 4, y: margin, width: size / 2, height: size / 4 }, color);
  else if (opts.kind === "tile")
    rectangle(guides, { x: 0, y: 0, width: size, height: size }, color);
  else if (opts.kind === "ui-button")
    rectangle(
      guides,
      { x: margin, y: size / 4, width: size - 2 * margin, height: size / 2 },
      color,
    );
  const art =
    opts.colorMode === "rgba" ? createRgbaBuffer(size, size) : createIndexedBuffer(size, size);
  const guide = opts.colorMode === "rgba" ? guides : rgbaToIndexed(guides, palette);
  const layer = {
    type: "image" as const,
    visible: true,
    locked: false,
    opacity: 255,
    blendMode: "normal" as const,
  };
  const command = createCommand({
    type: "AddSprite",
    params: {
      sprite: {
        id: opts.spriteId,
        name: opts.name ?? `${opts.kind} ${size}`,
        width: size,
        height: size,
        colorMode: opts.colorMode,
        paletteId: opts.paletteId,
        layers: [
          { ...layer, id: opts.layerId, name: "Artwork" },
          { ...layer, id: opts.guideLayerId, name: "Guides", isGuide: true },
        ],
        frames: [{ index: 0, durationMs: 100 }],
        tags: [],
        cels: [
          { layerId: opts.layerId, frameIndex: 0, x: 0, y: 0, buffer: serializeBuffer(art) },
          { layerId: opts.guideLayerId, frameIndex: 0, x: 0, y: 0, buffer: serializeBuffer(guide) },
        ],
        pixelAspect: { x: 1, y: 1 },
        gridSettings: { w: 1, h: 1, offsetX: 0, offsetY: 0 },
      },
    },
  });
  return {
    command: { type: command.type, params: command.params } as CommandData,
    summary: {
      operation: "generate_template",
      spriteId: opts.spriteId,
      layerId: opts.layerId,
      guideLayerId: opts.guideLayerId,
      size,
      kind: opts.kind,
      colorMode: opts.colorMode,
    },
  };
}

export function buildPlaceSpriteHelper(
  project: Project,
  target: CelTarget,
  options: unknown,
): HelperEdit {
  plainOptions(options);
  const opts = placeSpriteHelperOptionsSchema.parse(options);
  resolveHelperTarget(project, target, { allowMissing: true });
  const source = renderFrames(project, opts.sourceSpriteId, { frames: [opts.sourceFrame] })[0];
  if (!source) throw new RangeError("Source frame does not exist");
  const edit = buildImportHelper(project, target, source.image, {
    fit: "none",
    x: opts.x,
    y: opts.y,
  });
  return {
    command: edit.command,
    summary: {
      ...edit.summary,
      operation: "place_sprite",
      sourceSpriteId: opts.sourceSpriteId,
      sourceFrame: opts.sourceFrame,
    },
  };
}
