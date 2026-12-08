import { z } from "zod";
import { Compositor } from "../compositor/index.js";
import { idSchema, type Project, projectSchema, type Sprite, type Tag } from "../model/schemas.js";
import { encodePng, type RasterImage } from "./png.js";
import { MAX_RASTER_BYTES, plainOptions, rasterDimensionsSchema } from "./slice-schemas.js";

export type ExportOptions = {
  scale?: number;
  frames?: readonly number[];
  layerIds?: readonly string[];
  tag?: string;
  trim?: boolean;
  padding?: number;
  extrusion?: number;
};
export type ExportFrame = {
  frameIndex: number;
  durationMs: number;
  filename: string;
  image: RasterImage;
  sourceSize: { w: number; h: number };
  spriteSourceSize: { x: number; y: number; w: number; h: number };
  trimmed: boolean;
};
export const exportOptionsShape = {
  scale: z.number().int().min(1).max(2048).optional(),
  frames: z
    .array(z.number().int().min(0))
    .min(1)
    .max(MAX_RASTER_BYTES / 4)
    .optional(),
  layerIds: z.array(idSchema).max(4096).optional(),
  tag: z.string().min(1).optional(),
  trim: z.boolean().optional(),
  padding: z.number().int().min(0).max(4096).optional(),
  extrusion: z.number().int().min(0).max(4096).optional(),
};
const optionsSchema = z
  .strictObject(exportOptionsShape)
  .refine(
    (value) => value.frames === undefined || value.tag === undefined,
    "Frames and tag are mutually exclusive",
  );

export function tagCycle(tag: Tag): number[] {
  const order = Array.from({ length: tag.to - tag.from + 1 }, (_, i) => tag.from + i);
  if (tag.direction === "reverse") order.reverse();
  else if (tag.direction === "pingpong") for (let i = tag.to - 1; i > tag.from; i--) order.push(i);
  return order;
}

function selectedSprite(sprite: Sprite, ids?: readonly string[]): Sprite {
  const selected = new Set(ids ?? sprite.layers.map((layer) => layer.id));
  const layers = new Map(sprite.layers.map((layer) => [layer.id, layer]));
  if (ids && (selected.size !== ids.length || ids.some((id) => !layers.has(id))))
    throw new RangeError("Selected layers must exist and not repeat");
  const included = new Set(selected);
  for (const layer of sprite.layers) {
    let parent = layer.parentId;
    while (parent !== undefined) {
      if (selected.has(parent)) included.add(layer.id);
      parent = layers.get(parent)?.parentId;
    }
  }
  for (const id of [...included]) {
    let parent = layers.get(id)?.parentId;
    while (parent !== undefined) {
      included.add(parent);
      parent = layers.get(parent)?.parentId;
    }
  }
  const guides = new Set<string>();
  for (const layer of sprite.layers) {
    let current = layer;
    while (true) {
      if (current.isGuide) {
        guides.add(layer.id);
        break;
      }
      const parent = current.parentId === undefined ? undefined : layers.get(current.parentId);
      if (!parent) break;
      current = parent;
    }
  }
  // Borrow the complete cel graph read-only: links can own bytes on an excluded layer.
  return {
    ...sprite,
    layers: sprite.layers.map((layer) =>
      included.has(layer.id) && !guides.has(layer.id) ? layer : { ...layer, visible: false },
    ),
  };
}

export function renderFrames(
  project: Project,
  spriteId: string,
  options?: ExportOptions,
): ExportFrame[] {
  if (options !== undefined) plainOptions(options);
  const opts = optionsSchema.parse(options ?? {});
  projectSchema.parse(project);
  idSchema.parse(spriteId);
  const original = project.sprites.find((sprite) => sprite.id === spriteId);
  if (!original) throw new RangeError("Sprite does not exist");
  const sprite = selectedSprite(original, opts.layerIds);
  const tag = opts.tag === undefined ? undefined : sprite.tags.find((tag) => tag.name === opts.tag);
  if (opts.tag !== undefined && !tag) throw new RangeError("Tag does not exist");
  const order = opts.frames ?? (tag ? tagCycle(tag) : sprite.frames.map((frame) => frame.index));
  if (order.some((index) => index >= sprite.frames.length))
    throw new RangeError("Frame does not exist");
  const scale = opts.scale ?? 1;
  const padding = opts.padding ?? 0;
  const extrusion = opts.extrusion ?? 0;
  const compositor = new Compositor();
  const palette = project.palettes.find((palette) => palette.id === sprite.paletteId);
  const composite = (index: number) =>
    compositor.composite(sprite, index, palette ? { palette } : undefined);
  let x = 0;
  let y = 0;
  let w = sprite.width;
  let h = sprite.height;
  if (opts.trim) {
    let left = sprite.width;
    let top = sprite.height;
    let right = -1;
    let bottom = -1;
    for (const index of order) {
      const rendered = composite(index);
      for (let py = 0; py < sprite.height; py++)
        for (let px = 0; px < sprite.width; px++) {
          if (!rendered.data[(py * sprite.width + px) * 4 + 3]) continue;
          left = Math.min(left, px);
          top = Math.min(top, py);
          right = Math.max(right, px);
          bottom = Math.max(bottom, py);
        }
    }
    x = right < 0 ? 0 : left;
    y = right < 0 ? 0 : top;
    w = right < 0 ? 1 : right - left + 1;
    h = right < 0 ? 1 : bottom - top + 1;
  }
  const contentWidth = w * scale;
  const contentHeight = h * scale;
  const width = contentWidth + 2 * (padding + extrusion);
  const height = contentHeight + 2 * (padding + extrusion);
  rasterDimensionsSchema.parse({ width, height });
  if (width * height * 4 * order.length > MAX_RASTER_BYTES)
    throw new RangeError("Prepared frames exceed aggregate 64 MiB");
  return order.map((frameIndex, position) => {
    const source = composite(frameIndex);
    const data = new Uint8ClampedArray(width * height * 4);
    // Nearest replication then clamped edge/corner sampling; padding stays transparent.
    for (let dy = padding; dy < height - padding; dy++)
      for (let dx = padding; dx < width - padding; dx++) {
        const sx =
          x + Math.floor(Math.max(0, Math.min(contentWidth - 1, dx - padding - extrusion)) / scale);
        const sy =
          y +
          Math.floor(Math.max(0, Math.min(contentHeight - 1, dy - padding - extrusion)) / scale);
        const sourceOffset = (sy * sprite.width + sx) * 4;
        data.set(source.data.subarray(sourceOffset, sourceOffset + 4), (dy * width + dx) * 4);
      }
    return {
      frameIndex,
      durationMs: sprite.frames[frameIndex]?.durationMs as number,
      filename: `frame-${String(position).padStart(4, "0")}.png`,
      image: { width, height, data },
      sourceSize: { w: sprite.width * scale, h: sprite.height * scale },
      spriteSourceSize: { x: x * scale, y: y * scale, w: contentWidth, h: contentHeight },
      trimmed: x !== 0 || y !== 0 || w !== sprite.width || h !== sprite.height,
    };
  });
}

export function exportPng(project: Project, spriteId: string, options?: ExportOptions): Uint8Array {
  const frames = renderFrames(project, spriteId, options);
  if (frames.length !== 1) throw new RangeError("PNG export requires exactly one selected frame");
  return encodePng((frames[0] as ExportFrame).image);
}
export function exportImageSequence(
  project: Project,
  spriteId: string,
  options?: ExportOptions,
): { filename: string; data: Uint8Array }[] {
  return renderFrames(project, spriteId, options).map((frame) => ({
    filename: frame.filename,
    data: encodePng(frame.image),
  }));
}
