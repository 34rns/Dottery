import { rgbaToIndexed } from "../image/conversion.js";
import { encodeBase64 } from "../model/base64.js";
import { MAX_DIMENSION, type PixelBuffer, type Project, type Sprite } from "../model/schemas.js";
import type { Rect } from "../raster/internal.js";
import { applyCanvasCommand } from "../structure/canvas.js";
import { applyCelCommand } from "../structure/cel.js";
import { applyFrameCommand } from "../structure/frame.js";
import { decodePng, type RasterImage } from "./png.js";
import {
  decodeRasterBytes,
  type ImportSpriteSheetCommandData,
  MAX_RASTER_BYTES,
  MAX_SHEET_FRAMES,
  plainOptions,
  type SerializedRasterImage,
  type SliceOptions,
  sliceOptionsSchema,
  validateRasterImage,
} from "./slice-schemas.js";

export type { SerializedRasterImage, SliceOptions } from "./slice-schemas.js";

export type ImageSlice = Rect & { image: RasterImage };

/** Find source-space slices without copying their pixels. */
export function sliceRectangles(
  image: RasterImage,
  options: SliceOptions,
  maxSlices = MAX_SHEET_FRAMES,
): Rect[] {
  validateRasterImage(image);
  plainOptions(options);
  const opts = sliceOptionsSchema.parse(options);
  const rects: Rect[] = [];
  if (opts.mode !== "auto") {
    const margin = opts.mode === "grid" ? (opts.margin ?? 0) : 0;
    const spacing = opts.mode === "grid" ? (opts.spacing ?? 0) : 0;
    const width = opts.mode === "grid" ? opts.cellWidth : image.width / opts.columns;
    const height = opts.mode === "grid" ? opts.cellHeight : image.height / opts.rows;
    const columns = (image.width - margin * 2 + spacing) / (width + spacing);
    const rows = (image.height - margin * 2 + spacing) / (height + spacing);
    if (
      ![width, height, columns, rows].every((value) => Number.isInteger(value) && value > 0) ||
      rows * columns > maxSlices
    )
      throw new RangeError(
        `Slice grid must fit exactly within margins/spacing and ${maxSlices} frames`,
      );
    for (let row = 0; row < rows; row++)
      for (let column = 0; column < columns; column++)
        rects.push({
          x: margin + column * (width + spacing),
          y: margin + row * (height + spacing),
          width,
          height,
        });
  } else {
    const pixels = image.width * image.height;
    const visited = new Uint8Array(pixels);
    const queue = new Uint32Array(pixels);
    for (let start = 0; start < pixels; start++) {
      if (visited[start] || !image.data[start * 4 + 3]) continue;
      if (rects.length === maxSlices) throw new RangeError(`Slicing exceeds ${maxSlices} frames`);
      let head = 0;
      let tail = 1;
      queue[0] = start;
      visited[start] = 1;
      let left = image.width;
      let right = 0;
      let top = image.height;
      let bottom = 0;
      while (head < tail) {
        const current = queue[head++] as number;
        const x = current % image.width;
        const y = Math.floor(current / image.width);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            if ((!dx && !dy) || ((opts.connectivity ?? 4) === 4 && dx !== 0 && dy !== 0)) continue;
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= image.width || ny >= image.height) continue;
            const next = ny * image.width + nx;
            if (visited[next] || !image.data[next * 4 + 3]) continue;
            visited[next] = 1;
            queue[tail++] = next;
          }
      }
      rects.push({ x: left, y: top, width: right - left + 1, height: bottom - top + 1 });
    }
    rects.sort((a, b) => a.y - b.y || a.x - b.x);
  }
  if (rects.reduce((sum, rect) => sum + rect.width * rect.height * 4, 0) > MAX_RASTER_BYTES)
    throw new RangeError("Slices exceed aggregate 64 MiB");
  return rects;
}

function materialize(image: RasterImage, rects: Rect[]): ImageSlice[] {
  return rects.map((rect) => {
    const data = new Uint8ClampedArray(rect.width * rect.height * 4);
    for (let y = 0; y < rect.height; y++) {
      const start = ((rect.y + y) * image.width + rect.x) * 4;
      data.set(image.data.subarray(start, start + rect.width * 4), y * rect.width * 4);
    }
    return { ...rect, image: { width: rect.width, height: rect.height, data } };
  });
}

export function sliceImage(image: RasterImage, options: SliceOptions): ImageSlice[] {
  return materialize(image, sliceRectangles(image, options));
}
export function serializeRasterImage(image: RasterImage): SerializedRasterImage {
  validateRasterImage(image);
  return {
    width: image.width,
    height: image.height,
    encoding: "base64",
    data: encodeBase64(image.data),
  };
}

export function validateImportSlices(rects: readonly Rect[], existingFrames: number): void {
  if (!rects.length) throw new RangeError("Cannot import an empty sheet");
  if (
    rects.some((rect) => rect.width > MAX_DIMENSION || rect.height > MAX_DIMENSION) ||
    rects.length + existingFrames > MAX_SHEET_FRAMES
  )
    throw new RangeError(
      `Imported document cels/frames exceed ${MAX_DIMENSION} sides or ${MAX_SHEET_FRAMES} frames`,
    );
}

function readStoredPng(project: Project, sprite: Sprite, referenceId: string): RasterImage {
  const reference = sprite.references?.find(({ id }) => id === referenceId);
  if (!reference) throw new RangeError("Reference does not exist in the specified sprite");
  const asset = project.assets?.[reference.assetId];
  if (asset?.mime !== "image/png")
    throw new RangeError("Sheet source must be a stored PNG reference");
  const image = decodePng(asset.bytes);
  if (image.width !== reference.sourceInfo.width || image.height !== reference.sourceInfo.height)
    throw new RangeError("Decoded reference source dimensions must match source metadata");
  return image;
}

/** Internal command stage: only the registry's isolated clone may be edited here. */
export function applyImportSpriteSheet(
  project: Project,
  command: ImportSpriteSheetCommandData,
): void {
  const { params } = command;
  const { spriteId, layerId, slicing, mode = "append", durationMs = 100, frames } = params;
  const sprite = project.sprites.find((sprite) => sprite.id === spriteId);
  if (!sprite) throw new RangeError("Sprite does not exist");
  if (sprite.layers.find((layer) => layer.id === layerId)?.type !== "image")
    throw new RangeError("Import requires an existing image layer");
  const image =
    "referenceId" in params
      ? readStoredPng(project, sprite, params.referenceId)
      : {
          width: params.image.width,
          height: params.image.height,
          data: new Uint8ClampedArray(
            decodeRasterBytes(params.image.data, params.image.width * params.image.height * 4),
          ),
        };
  const rects = sliceRectangles(image, slicing);
  validateImportSlices(rects, mode === "append" ? sprite.frames.length : 0);
  if (
    frames &&
    (frames.length !== rects.length || frames.some((frame) => frame.sliceIndex >= rects.length))
  )
    throw new RangeError("Frame order must include each detected slice exactly once");
  const width = Math.max(...rects.map((rect) => rect.width));
  const height = Math.max(...rects.map((rect) => rect.height));
  const palette = project.palettes.find((palette) => palette.id === sprite.paletteId);
  const buffers = materialize(image, rects).map((slice) => {
    const rgba = { colorMode: "rgba" as const, ...slice.image };
    if (sprite.colorMode === "rgba") return rgba;
    if (!palette) throw new RangeError("Palette does not exist");
    return rgbaToIndexed(rgba, palette);
  });
  if (mode === "replace") {
    for (let index = sprite.frames.length - 1; index > 0; index--)
      applyFrameCommand(sprite, { type: "RemoveFrame", params: { spriteId, frameIndex: index } });
    while (sprite.cels[0])
      applyCelCommand(sprite, {
        type: "DeleteCel",
        params: { target: { spriteId, layerId: sprite.cels[0].layerId, frameIndex: 0 } },
      });
    for (const tag of [...sprite.tags])
      applyFrameCommand(sprite, { type: "DeleteTag", params: { spriteId, name: tag.name } });
    applyFrameCommand(sprite, {
      type: "SetFrameDuration",
      params: { spriteId, frameIndex: 0, durationMs: frames?.[0]?.durationMs ?? durationMs },
    });
  }
  const nextWidth = mode === "replace" ? width : Math.max(sprite.width, width);
  const nextHeight = mode === "replace" ? height : Math.max(sprite.height, height);
  if (sprite.width !== nextWidth || sprite.height !== nextHeight)
    applyCanvasCommand(project, sprite, {
      type: "ResizeCanvas",
      params: { spriteId, width: nextWidth, height: nextHeight, anchor: "top-left" },
    });
  const first = mode === "replace" ? 0 : sprite.frames.length;
  for (let i = 0; i < buffers.length; i++) {
    const frameIndex = first + i;
    const frame = frames?.[i];
    if (mode === "append" || i > 0)
      applyFrameCommand(sprite, {
        type: "AddFrame",
        params: { spriteId, durationMs: frame?.durationMs ?? durationMs },
      });
    const buffer = buffers[frame?.sliceIndex ?? i] as PixelBuffer;
    applyCelCommand(sprite, {
      type: "SetCel",
      params: {
        target: { spriteId, layerId, frameIndex },
        x: 0,
        y: 0,
        buffer: {
          colorMode: buffer.colorMode,
          width: buffer.width,
          height: buffer.height,
          encoding: "base64",
          data: encodeBase64(buffer.data),
        },
      },
    });
  }
}
