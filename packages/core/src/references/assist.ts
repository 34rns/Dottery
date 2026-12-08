import { z } from "zod";
import { oklabToRgba } from "../color/index.js";
import { utf8Length } from "../commands/json.js";
import { type CommandData, serializeBuffer, targetSchema } from "../commands/schemas.js";
import type { RasterImage } from "../formats/png.js";
import { plainOptions, validateRasterImage } from "../formats/slice-schemas.js";
import { indexedToRgba, rgbaToIndexed } from "../image/conversion.js";
import {
  colorKey,
  distance,
  MAX_COLOR_COMPARISONS,
  MAX_UNIQUE_COLORS,
  readColor,
  type Vector,
  vector,
} from "../image/internal.js";
import { extractPalette } from "../image/quantize.js";
import {
  type Cel,
  type Layer,
  type Palette,
  type PixelBuffer,
  type Project,
  projectSchema,
  type RGBA,
  type RgbaBuffer,
  rgbaBufferSchema,
} from "../model/schemas.js";
import { compositeUnchecked } from "../raster/blend.js";
import { integer, roundRatio } from "../raster/internal.js";
import { requireNewIds } from "../structure/internal.js";
import { type PixelateReferenceOptions, pixelateReference } from "./index.js";
import { orientReference, resampleReference } from "./resample.js";

export type ReferenceDraftOptions = Omit<PixelateReferenceOptions, "palette"> & {
  colorLimit?: number;
  palette?: Palette;
};

const layerKindSchema = z.enum(["draft", "trace"]);
const overlayModeSchema = z.enum(["preview", "difference"]);
export type ReferenceLayerKind = z.infer<typeof layerKindSchema>;
export type ReferenceAssistMode = z.infer<typeof overlayModeSchema>;

/** Use the E2 resize and optional current-palette RGB matching, or limit full RGBA entries. */
export function createReferenceDraft(
  project: Project,
  spriteId: string,
  referenceId: string,
  options: ReferenceDraftOptions,
): RgbaBuffer {
  plainOptions(options);
  const { colorLimit, palette, ...resize } = options;
  if (palette === null) throw new TypeError("Expected a palette");
  if (colorLimit !== undefined) {
    integer(colorLimit, "Color limit", 1, 256);
    if (palette !== undefined) throw new TypeError("Choose a color limit or a palette");
  }
  const draft = pixelateReference(project, spriteId, referenceId, { ...resize, palette });
  if (colorLimit === undefined) return draft;
  const { colors, useColorBuckets } = fitReferencePalette(draft, colorLimit);
  const limited = { id: "reference-assist", name: "Reference assist", colors };
  const source = useColorBuckets ? bucketColors(draft) : draft;
  return indexedToRgba(rgbaToIndexed(source, limited), limited);
}

type WeightedColor = { color: RGBA; weight: number };
const MAX_RESAMPLED_PALETTE_PIXELS = 16_384;

function colorHistogram(input: RgbaBuffer): {
  samples: Map<number, WeightedColor>;
  overflow: boolean;
} {
  const { data } = input;
  const pixels = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const samples = new Map<number, WeightedColor>();
  for (let offset = 0; offset < data.length; offset += 4) {
    if (data[offset + 3] === 0) continue;
    const key = pixels.getUint32(offset);
    const sample = samples.get(key);
    if (sample) sample.weight++;
    else {
      if (samples.size === MAX_UNIQUE_COLORS) return { samples, overflow: true };
      samples.set(key, { color: readColor(input, offset), weight: 1 });
    }
  }
  return { samples, overflow: false };
}

function bucketColors(input: RgbaBuffer): RgbaBuffer {
  const data = new Uint8ClampedArray(input.data.length);
  // At most 16^4 positive-alpha representatives for the existing bounded nearest mapper.
  // Quantize channels to the nearest multiple of 17 and keep nonzero alpha visible.
  const bucket = (channel: number) => roundRatio(channel, 17) * 17;
  for (let offset = 0; offset < data.length; offset += 4) {
    const alpha = input.data[offset + 3] as number;
    if (alpha === 0) continue;
    data[offset] = bucket(input.data[offset] as number);
    data[offset + 1] = bucket(input.data[offset + 1] as number);
    data[offset + 2] = bucket(input.data[offset + 2] as number);
    data[offset + 3] = Math.max(1, bucket(alpha));
  }
  return { ...input, data };
}

function refineCenters(seeds: RGBA[], colors: Iterable<WeightedColor>): Vector[] {
  const centers = seeds.map(vector);
  const samples = Array.from(colors, ({ color, weight }) => ({ value: vector(color), weight }));
  const iterations = Math.min(
    12,
    Math.floor(MAX_COLOR_COMPARISONS / (samples.length * centers.length)),
  );
  for (let iteration = 0; iteration < iterations; iteration++) {
    const totals = centers.map(() => ({ sum: [0, 0, 0, 0] as Vector, weight: 0 }));
    for (const { value, weight } of samples) {
      let nearest = 0;
      let best = Infinity;
      for (let index = 0; index < centers.length; index++) {
        const delta = distance(centers[index] as Vector, value);
        if (delta < best) {
          nearest = index;
          best = delta;
        }
      }
      const total = totals[nearest] as (typeof totals)[number];
      total.weight += weight;
      total.sum[0] += value[0] * weight;
      total.sum[1] += value[1] * weight;
      total.sum[2] += value[2] * weight;
      total.sum[3] += value[3] * weight;
    }
    let shifted = false;
    for (const [index, { sum, weight }] of totals.entries()) {
      if (!weight) continue;
      const next = sum.map((component) => component / weight) as Vector;
      if (distance(next, centers[index] as Vector) > 0) shifted = true;
      centers[index] = next;
    }
    if (!shifted) break;
  }
  return centers;
}

function fitSamplePalette(
  input: RgbaBuffer,
  samples: Map<number, WeightedColor>,
  count: number,
): RGBA[] {
  const seeds = extractPalette(input, count);
  if (samples.size < count) return seeds;

  const centers = refineCenters(seeds.slice(1), samples.values());
  const transparent = seeds[0] as RGBA;
  const colors = new Map([[colorKey(transparent), transparent]]);
  for (const [l, a, b, alpha] of centers) {
    // Repeated floating-point sums can take an otherwise valid mean just above 1.
    const color = oklabToRgba({ l: Math.min(1, l), a, b, alpha: Math.min(1, alpha) });
    colors.set(colorKey(color), color);
  }
  // Byte rounding can collapse centers; fill those slots with first-seen unused samples.
  for (const [key, { color }] of samples) {
    if (colors.size === count) break;
    if (!colors.has(key)) colors.set(key, color);
  }
  return [...colors.values()];
}

function fitReferencePalette(input: RgbaBuffer, count: number) {
  rgbaBufferSchema.parse(input);
  integer(count, "Color count", 1, 256);
  const original = colorHistogram(input);
  if (!original.overflow)
    return { colors: fitSamplePalette(input, original.samples, count), useColorBuckets: false };

  const scale = Math.sqrt(MAX_RESAMPLED_PALETTE_PIXELS / (input.width * input.height));
  const sampled = resampleReference(
    orientReference(input),
    Math.max(1, Math.floor(input.width * scale)),
    Math.max(1, Math.floor(input.height * scale)),
    "nearest",
  );
  let { samples } = colorHistogram(sampled);
  const minimum = Math.max(1, count - 1);
  if (samples.size < minimum) {
    // A sparse or repeating source can hide all visible colors between sample centers.
    let offset = 0;
    for (const { color } of original.samples.values()) {
      const { r, g, b, a } = color;
      sampled.data.set([r, g, b, a], offset);
      offset += 4;
      if (offset === minimum * 4) break;
    }
    samples = colorHistogram(sampled).samples;
  }
  return { colors: fitSamplePalette(sampled, samples, count), useColorBuckets: true };
}

/** Preserve exact first-seen colors when they fit. Otherwise refine bounded median-cut seeds
 * with weighted OKLab/alpha k-means, always reserving transparent zero. */
export function referenceAssistPalette(input: RgbaBuffer, count: number): RGBA[] {
  return fitReferencePalette(input, count).colors;
}

function traceEdges(draft: RgbaBuffer): RgbaBuffer {
  const { width, height, data } = draft;
  const result = new Uint8ClampedArray(data.length);
  const pixels = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const edges = new DataView(result.buffer);
  const stride = width * 4;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = y * stride + x * 4;
      if (data[offset + 3] === 0) continue;
      const color = pixels.getUint32(offset);
      if (
        x === 0 ||
        x === width - 1 ||
        y === 0 ||
        y === height - 1 ||
        pixels.getUint32(offset - 4) !== color ||
        pixels.getUint32(offset + 4) !== color ||
        pixels.getUint32(offset - stride) !== color ||
        pixels.getUint32(offset + stride) !== color
      )
        edges.setUint32(offset, color);
    }
  }
  return { width, height, colorMode: "rgba", data: result };
}

const DEFAULT_UNDO_BYTES = 64 * 1024 * 1024;
type BufferGeometry = Pick<PixelBuffer, "width" | "height" | "colorMode">;

const jsonBytes = (value: unknown): number => utf8Length(JSON.stringify(value));

function snapshotBufferBytes({ colorMode, width, height }: BufferGeometry): number {
  const rawBytes = width * height * (colorMode === "indexed" ? 1 : 4);
  return (
    jsonBytes({ colorMode, width, height, encoding: "base64", data: "" }) +
    4 * Math.ceil(rawBytes / 3)
  );
}

function snapshotCelBytes(
  { linkedTo, ...cel }: Omit<Cel, "buffer">,
  buffer: BufferGeometry,
): number {
  if (linkedTo) return jsonBytes({ ...cel, linkedTo });
  return jsonBytes({ ...cel, buffer: null }) - 4 + snapshotBufferBytes(buffer);
}

function guardLayerUndo(
  project: Project,
  layer: Layer,
  frameIndex: number,
  buffer: BufferGeometry,
) {
  // Estimate one edit against this project snapshot using History's default budget.
  // rootPatch retains two project snapshots, or just their sprites arrays when an asset store
  // exists. The new cel and layer appear only in the after snapshot. The 4 KiB margin covers
  // the Patch1/History envelope and maximum escaped project ID and caller-supplied label.
  const newCel = { layerId: layer.id, frameIndex, x: 0, y: 0 };
  const added = jsonBytes(layer) + snapshotCelBytes(newCel, buffer) + 2;
  const maxBefore = Math.floor((DEFAULT_UNDO_BYTES - added - 4096) / 2);
  let before = 0;
  function add(bytes: number) {
    before += bytes;
    if (before > maxBefore)
      throw new RangeError(
        "This layer would exceed the 64 MiB Undo limit. Use a smaller project or remove large unused cels.",
      );
  }
  // Count metadata item by item, allowing one comma per item, without encoding any pixel bytes.
  if (project.assets) add(2);
  else {
    add(jsonBytes({ ...project, sprites: [], palettes: [] }));
    for (const palette of project.palettes) add(jsonBytes(palette) + 1);
  }
  for (const { layers, frames, tags, references, cels, tilemaps, ...metadata } of project.sprites) {
    add(
      jsonBytes({
        ...metadata,
        layers: [],
        frames: [],
        tags: [],
        cels: [],
        references: references && [],
        tilemaps: tilemaps && [],
      }) + 1,
    );
    for (const { buffer: pixels, ...cel } of cels) add(snapshotCelBytes(cel, pixels) + 1);
    for (const { cells, tiles, ...map } of tilemaps ?? []) {
      add(jsonBytes({ ...map, cells: [], tiles: [] }) + 1);
      for (const tile of tiles) add(snapshotBufferBytes(tile) + 1);
      for (const cell of cells) add(cell === null ? 5 : jsonBytes(cell) + 1);
    }
    for (const entries of [layers, frames, tags, references ?? []])
      for (const entry of entries) add(jsonBytes(entry) + 1);
  }
}

/** Build one undoable layer edit for an explicit frame, without retaining input bytes. */
export function createReferenceLayerCommand(
  project: Project,
  spriteId: string,
  frameIndex: number,
  layerId: string,
  kind: ReferenceLayerKind,
  draft: RgbaBuffer,
): CommandData {
  const target = targetSchema.parse({ spriteId, frameIndex, layerId });
  const trace = layerKindSchema.parse(kind) === "trace";
  rgbaBufferSchema.parse(draft);
  const checked = projectSchema.parse(project);
  const sprite = checked.sprites.find((item) => item.id === spriteId);
  if (!sprite) throw new RangeError("Sprite does not exist");
  if (!sprite.frames[frameIndex]) throw new RangeError("Frame does not exist");
  if (draft.width !== sprite.width || draft.height !== sprite.height)
    throw new RangeError("Draft dimensions must match the sprite canvas");
  requireNewIds(checked, [layerId]);
  if (checked.sprites.some((item) => item.references?.some((ref) => ref.id === layerId)))
    throw new RangeError("New layer IDs must be globally unique");

  const layer: Layer = {
    id: layerId,
    name: trace ? "Trace guide" : "Draft (from ref)",
    type: "image",
    visible: true,
    locked: false,
    opacity: 255,
    blendMode: "normal",
    ...(trace ? { isGuide: true } : {}),
  };
  guardLayerUndo(checked, layer, frameIndex, sprite);
  const rgba = trace ? traceEdges(draft) : draft;
  const palette = checked.palettes.find((item) => item.id === sprite.paletteId) as Palette;
  const buffer = sprite.colorMode === "indexed" ? rgbaToIndexed(rgba, palette) : rgba;
  return {
    type: "Batch",
    params: {
      commands: [
        { type: "AddLayer", params: { spriteId, layer } },
        { type: "SetCel", params: { target, buffer: serializeBuffer(buffer) } },
      ],
    },
  };
}

function differenceTint(art: RGBA, draft: RGBA): RGBA {
  // Compare visible coverage and premultiplied channels, so hidden RGB can't trigger a highlight.
  const delta = Math.max(
    255 * Math.abs(art.a - draft.a),
    Math.abs(art.r * art.a - draft.r * draft.a),
    Math.abs(art.g * art.a - draft.g * draft.a),
    Math.abs(art.b * art.a - draft.b * draft.a),
  );
  return {
    r: 255,
    g: 64,
    b: 0,
    a: delta === 0 ? 0 : Math.max(1, roundRatio(delta * 192, 255 * 255)),
  };
}

/** Composite a half-opacity draft or per-pixel comparison tint into a separate display image. */
export function referenceAssistOverlay(
  art: RasterImage,
  draft: RgbaBuffer,
  mode: ReferenceAssistMode,
): RasterImage {
  plainOptions(art);
  const { width, height, data } = art;
  validateRasterImage({ width, height, data });
  rgbaBufferSchema.parse(draft);
  const preview = overlayModeSchema.parse(mode) === "preview";
  if (width !== draft.width || height !== draft.height)
    throw new RangeError("Art and draft dimensions must match");

  const base: RgbaBuffer = { width, height, data, colorMode: "rgba" };
  const result = new Uint8ClampedArray(data);
  for (let offset = 0; offset < data.length; offset += 4) {
    if (preview && draft.data[offset + 3] === 0) continue;
    const behind = readColor(base, offset);
    const sample = readColor(draft, offset);
    const above = preview ? sample : differenceTint(behind, sample);
    if (above.a === 0) continue;
    const { r, g, b, a } = compositeUnchecked(behind, above, "normal", preview ? 128 : 255);
    result.set([r, g, b, a], offset);
  }
  return { width, height, data: result };
}
