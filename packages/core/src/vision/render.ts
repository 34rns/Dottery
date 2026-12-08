import { z } from "zod";
import type { RasterImage } from "../formats/png.js";
import { type RgbaBuffer, rgbaBufferSchema } from "../model/schemas.js";
import { integer, MAX_COORDINATE, type Rect } from "../raster/internal.js";

const SIDE = 1024;
const HEADER = 12;
const LEFT = 24;
const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const scaleOptionsSchema = z.strictObject({ scale: positive.optional() });
const previewOptionsSchema = scaleOptionsSchema.extend({
  grid: z.boolean().optional(),
  labels: z.boolean().optional(),
  labelEvery: positive.optional(),
  originX: z.number().int().min(-MAX_COORDINATE).max(MAX_COORDINATE).optional(),
  originY: z.number().int().min(-MAX_COORDINATE).max(MAX_COORDINATE).optional(),
});

export type PreviewOptions = z.infer<typeof previewOptionsSchema>;
export type FilmstripOptions = z.infer<typeof scaleOptionsSchema>;
export interface Preview {
  image: RasterImage;
  scale: number;
  contentRect: Rect;
}
export interface Filmstrip {
  image: RasterImage;
  scale: number;
  frames: (Rect & { frame: number })[];
}

const DIGITS: Readonly<Record<string, readonly string[]>> = {
  "0": ["###", "#.#", "#.#", "#.#", "###"],
  "1": [".#.", "##.", ".#.", ".#.", "###"],
  "2": ["###", "..#", "###", "#..", "###"],
  "3": ["###", "..#", "###", "..#", "###"],
  "4": ["#.#", "#.#", "###", "..#", "..#"],
  "5": ["###", "#..", "###", "..#", "###"],
  "6": ["###", "#..", "###", "#.#", "###"],
  "7": ["###", "..#", ".#.", ".#.", ".#."],
  "8": ["###", "#.#", "###", "#.#", "###"],
  "9": ["###", "#.#", "###", "..#", "###"],
  "-": ["...", "...", "###", "...", "..."],
};

function scaleToFit(requested: number | undefined, fitting: number): number {
  if (fitting < 1)
    throw new RangeError(
      "Image cannot fit within 1024 sides; request a smaller region or fewer frames",
    );
  return Math.min(requested ?? 16, fitting);
}

function blankImage(width: number, height: number): RasterImage {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  return { width, height, data };
}

function drawArt(
  target: RasterImage,
  source: RgbaBuffer,
  x: number,
  y: number,
  scale: number,
  gutter = 0,
): void {
  for (let sy = 0; sy < source.height; sy++) {
    for (let sx = 0; sx < source.width; sx++) {
      const start = (sy * source.width + sx) * 4;
      const rgba = source.data.subarray(start, start + 4);
      for (let dy = 0; dy < scale; dy++) {
        const offset =
          ((y + sy * (scale + gutter) + dy) * target.width + x + sx * (scale + gutter)) * 4;
        for (let dx = 0; dx < scale; dx++) target.data.set(rgba, offset + dx * 4);
      }
    }
  }
}

const labelWidth = (text: string): number => text.length * 4 - 1;

function drawLabel(image: RasterImage, value: number, x: number, y: number): void {
  for (const [index, digit] of Array.from(String(value)).entries()) {
    const glyph = DIGITS[digit] as readonly string[];
    for (let dy = 0; dy < 5; dy++) {
      for (let dx = 0; dx < 3; dx++) {
        if (glyph[dy]?.[dx] === "#")
          image.data.set([0, 0, 0, 255], ((y + dy) * image.width + x + index * 4 + dx) * 4);
      }
    }
  }
}

/** Art begins at (24,12) with labels, else (0,0); grid inserts only internal 1px gutters. */
export function renderPreview(buffer: RgbaBuffer, options?: PreviewOptions): Preview {
  rgbaBufferSchema.parse(buffer);
  const checked = previewOptionsSchema.parse(options === undefined ? {} : options);
  const gutter = checked.grid ? 1 : 0;
  const left = checked.labels ? LEFT : 0;
  const top = checked.labels ? HEADER : 0;
  const fitting = Math.min(
    Math.floor((SIDE - left - (buffer.width - 1) * gutter) / buffer.width),
    Math.floor((SIDE - top - (buffer.height - 1) * gutter) / buffer.height),
  );
  const scale = scaleToFit(checked.scale, fitting);
  const contentRect = {
    x: left,
    y: top,
    width: buffer.width * scale + (buffer.width - 1) * gutter,
    height: buffer.height * scale + (buffer.height - 1) * gutter,
  };
  const image = blankImage(left + contentRect.width, top + contentRect.height);
  if (gutter) {
    for (let y = top; y < image.height; y++) {
      for (let x = left; x < image.width; x++)
        image.data.set([128, 128, 128, 255], (y * image.width + x) * 4);
    }
  }
  drawArt(image, buffer, left, top, scale, gutter);
  if (checked.labels) {
    const every = checked.labelEvery ?? 8;
    const step = scale + gutter;
    for (let x = 0; x < buffer.width; x += every) {
      const value = (checked.originX ?? 0) + x;
      const start = left + x * step;
      const width = labelWidth(String(value));
      if (width < every * step && start + width <= image.width) drawLabel(image, value, start, 3);
    }
    for (let y = 0; y < buffer.height; y += every) {
      const value = (checked.originY ?? 0) + y;
      const start = top + y * step;
      const width = labelWidth(String(value));
      if (5 < every * step && width <= LEFT - 2 && start + 5 <= image.height)
        drawLabel(image, value, LEFT - 2 - width, start);
    }
  }
  return { image, scale, contentRect };
}

/** Every slot fits its numeric label and integer artwork, with a 12px header and 1px gaps. */
export function renderFilmstrip(
  frames: readonly { image: RgbaBuffer; frame: number }[],
  options?: FilmstripOptions,
): Filmstrip {
  if (!Array.isArray(frames) || frames.length < 1 || frames.length > 32)
    throw new RangeError("Filmstrip requires 1..32 frames");
  const checked = scaleOptionsSchema.parse(options === undefined ? {} : options);
  const first = frames[0];
  if (!first) throw new RangeError("Filmstrip requires frames");
  for (const entry of frames) {
    rgbaBufferSchema.parse(entry.image);
    integer(entry.frame, "frame", 0, Number.MAX_SAFE_INTEGER);
    if (entry.image.width !== first.image.width || entry.image.height !== first.image.height)
      throw new RangeError("Filmstrip frames must have the same dimensions");
  }
  const fitting = Math.min(
    Math.floor((SIDE - (frames.length - 1)) / (first.image.width * frames.length)),
    Math.floor((SIDE - HEADER) / first.image.height),
  );
  const labels = frames.map((entry) => labelWidth(String(entry.frame)));
  const stripWidth = (scale: number): number =>
    labels.reduce((sum, label) => sum + Math.max(first.image.width * scale, label), 0) +
    frames.length -
    1;
  let scale = scaleToFit(checked.scale, fitting);
  while (scale > 1 && stripWidth(scale) > SIDE) scale--;
  if (stripWidth(scale) > SIDE)
    throw new RangeError("Filmstrip labels cannot fit within 1024 sides; request fewer frames");
  const width = first.image.width * scale;
  const height = first.image.height * scale;
  const image = blankImage(stripWidth(scale), height + HEADER);
  const locations: Filmstrip["frames"] = [];
  let x = 0;
  for (const [index, entry] of frames.entries()) {
    drawArt(image, entry.image, x, HEADER, scale);
    drawLabel(image, entry.frame, x, 3);
    locations.push({ frame: entry.frame, x, y: HEADER, width, height });
    x += Math.max(width, labels[index] as number) + 1;
  }
  return { image, scale, frames: locations };
}
