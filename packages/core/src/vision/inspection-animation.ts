import { z } from "zod";
import { type CompositeOptions, Compositor } from "../compositor/index.js";
import {
  dimensionSchema,
  exceedsRasterLayerLimit,
  idSchema,
  type Layer,
  MAX_DIMENSION,
  type PixelBuffer,
  type Project,
  type RgbaBuffer,
  type Sprite,
} from "../model/schemas.js";
import { MAX_COORDINATE, type Point, type Rect } from "../raster/internal.js";
import { line } from "../raster/stroke.js";
import { type Filmstrip, renderFilmstrip } from "./render.js";

const framesSchema = z.array(z.number().int().min(0));
const local = z
  .number()
  .int()
  .min(0)
  .max(MAX_DIMENSION - 1);
const optionsSchema = z.strictObject({
  scale: z.number().int().min(1).optional(),
  onion: z.boolean().optional(),
  motionPath: z.strictObject({ layer: idSchema, x: local, y: local }).optional(),
  loopSeam: z.boolean().optional(),
});
const onionSkin: NonNullable<CompositeOptions["onionSkin"]> = {
  previous: 1,
  next: 1,
  opacity: 96,
  previousTint: { r: 255, g: 64, b: 64, a: 255 },
  nextTint: { r: 64, g: 128, b: 255, a: 255 },
};
const trail = { r: 0, g: 210, b: 255, a: 255 };
const trailBytes = [trail.r, trail.g, trail.b, trail.a];
const anchorBytes = [255, 200, 0, 255];

export type AnimationInspectionOptions = z.infer<typeof optionsSchema>;

export interface AnimationInspection extends Filmstrip {
  motionPath?: {
    layer: string;
    anchor: Point;
    points: { frame: number; point: Point | null }[];
  };
  loopSeam?: { fromFrame: number; toFrame: number };
}

/** Charge every frame plan, palette-index scan, and repeated sprite validation before composing. */
function guardWork(
  sprite: Sprite,
  sourceFrames: ReadonlyMap<number, number>,
  passes: number,
  onion: boolean,
): void {
  const { width, height, frames, layers, cels, tilemaps, tags, references } = sprite;
  const area = width * height;
  const sources = [...sourceFrames.values()].reduce((total, count) => total + count, 0);
  let records = 0;
  let visits = 0;
  let indexedVisits = 0;
  const chargeRecords = (count: number) => {
    records += count * passes;
    if (records > 4_194_304)
      throw new RangeError("Animation inspection validation work exceeds 4,194,304 record visits");
  };
  const chargeRaster = (count: number) => {
    visits += count;
    if (visits > 16_777_216)
      throw new RangeError("Animation inspection composite work exceeds 16,777,216 pixel visits");
  };
  chargeRecords(
    frames.length + layers.length + cels.length + tags.length + (references?.length ?? 0),
  );
  chargeRaster(area * (sources + (onion ? passes : 0)));

  const children = new Map<string | undefined, Layer[]>();
  for (const layer of layers) {
    const siblings = children.get(layer.parentId) ?? [];
    siblings.push(layer);
    children.set(layer.parentId, siblings);
  }
  const active = new Set<string>();
  const seen = new Set<string>();
  const walk = (parent: string | undefined, depth: number, visible: boolean) => {
    for (const layer of children.get(parent) ?? []) {
      if (seen.has(layer.id)) throw new RangeError("Invalid animation layer hierarchy");
      if (depth > 128) throw new RangeError("Animation inspection exceeds layer depth 128");
      seen.add(layer.id);
      chargeRecords(depth);
      const enabled = visible && layer.visible && layer.opacity !== 0;
      if (enabled) {
        active.add(layer.id);
        if (layer.type === "group") chargeRaster(area * sources);
      }
      walk(layer.id, depth + 1, enabled);
    }
  };
  walk(undefined, 1, true);
  if (seen.size !== layers.length) throw new RangeError("Invalid animation layer hierarchy");

  const ownersByBacking = new Map<ArrayBufferLike, number>();
  const indexedPlanes = new Set<Uint8Array>();
  const chargePlane = ({ colorMode, data }: PixelBuffer, owner: boolean) => {
    if (owner) {
      // Sprite validation compares a disjoint view against all prior owners on the same backing.
      const prior = ownersByBacking.get(data.buffer) ?? 0;
      chargeRecords(prior);
      ownersByBacking.set(data.buffer, prior + 1);
    }
    if (colorMode === "indexed" && !indexedPlanes.has(data)) {
      indexedPlanes.add(data);
      indexedVisits += data.length * passes;
      if (indexedVisits > 16_777_216)
        throw new RangeError(
          "Animation inspection indexed validation work exceeds 16,777,216 bytes",
        );
    }
  };
  for (const map of tilemaps ?? []) {
    chargeRecords(1 + map.cells.length + map.tiles.length);
    for (const tile of map.tiles) chargePlane(tile, true);
    if (active.has(map.layerId)) {
      const sampled =
        Math.min(width, map.columns * map.tileWidth) * Math.min(height, map.rows * map.tileHeight);
      chargeRaster((area + sampled) * sources);
    }
  }
  for (const cel of cels) {
    chargePlane(cel.buffer, cel.linkedTo === undefined);
    const uses = sourceFrames.get(cel.frameIndex);
    if (uses === undefined || !active.has(cel.layerId)) continue;
    const w = Math.max(0, Math.min(width, cel.x + cel.buffer.width) - Math.max(0, cel.x));
    const h = Math.max(0, Math.min(height, cel.y + cel.buffer.height) - Math.max(0, cel.y));
    chargeRaster((area + w * h) * uses);
  }
}

function trackMotion(
  sprite: Sprite,
  frames: readonly number[],
  { layer, x, y }: NonNullable<AnimationInspectionOptions["motionPath"]>,
): NonNullable<AnimationInspection["motionPath"]> {
  if (!sprite.layers.some((candidate) => candidate.id === layer && candidate.type === "image"))
    throw new RangeError("Motion path requires an existing image layer");
  const wanted = new Set(frames);
  const cels = new Map(
    sprite.cels
      .filter((cel) => cel.layerId === layer && wanted.has(cel.frameIndex))
      .map((cel) => [cel.frameIndex, cel]),
  );
  const points = frames.map((frame) => {
    const cel = cels.get(frame);
    if (!cel || x >= cel.buffer.width || y >= cel.buffer.height) return { frame, point: null };
    const point = { x: x + cel.x, y: y + cel.y };
    if (!Number.isSafeInteger(point.x) || !Number.isSafeInteger(point.y))
      throw new RangeError("Motion path point exceeds safe integer coordinates");
    return { frame, point };
  });
  return { layer, anchor: { x, y }, points };
}

function rasterPoint({ x, y }: Point): boolean {
  return Math.abs(x) <= MAX_COORDINATE && Math.abs(y) <= MAX_COORDINATE;
}

/** For model offsets beyond P3's input range, preserve its half-up Bresenham phase with exact
 * intermediates and visit only visible major-axis positions, regardless of endpoint distance.
 */
function traceDistantLine(
  { width, height }: RgbaBuffer,
  from: Point,
  to: Point,
  pixels: Set<number>,
): void {
  const dx = BigInt(to.x) - BigInt(from.x);
  const dy = BigInt(to.y) - BigInt(from.y);
  const abs = (value: bigint) => (value < 0n ? -value : value);
  const horizontal = abs(dx) >= abs(dy);
  const majorDelta = horizontal ? dx : dy;
  const minorDelta = horizontal ? dy : dx;
  const reverse = majorDelta < 0n;
  const start = reverse ? to : from;
  const major = abs(majorDelta);
  if (major === 0n) return;
  const minor = abs(minorDelta);
  const minorStep = reverse ? -minorDelta : minorDelta;
  const sign = minorStep < 0n ? -1n : 1n;
  const majorStart = BigInt(horizontal ? start.x : start.y);
  const minorStart = BigInt(horizontal ? start.y : start.x);
  const majorSide = horizontal ? width : height;
  const minorSide = BigInt(horizontal ? height : width);
  for (let u = 0; u < majorSide; u++) {
    const step = BigInt(u) - majorStart;
    if (step < 0n || step > major) continue;
    const v = minorStart + sign * ((step * minor + major / 2n) / major);
    if (v < 0n || v >= minorSide) continue;
    pixels.add(horizontal ? Number(v) * width + u : u * width + Number(v));
  }
}

function drawMotion(
  output: Filmstrip,
  { width, height }: Sprite,
  points: readonly (Point | null)[],
): void {
  const plane: RgbaBuffer = {
    width,
    height,
    colorMode: "rgba",
    data: new Uint8ClampedArray(width * height * 4),
  };
  const pixels = new Set<number>();
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1];
    const to = points[index];
    if (!from || !to) continue;
    if (rasterPoint(from) && rasterPoint(to)) {
      for (const pixel of line(plane, from, to, trail)) pixels.add(pixel);
    } else traceDistantLine(plane, from, to, pixels);
  }

  const { image, scale } = output;
  const mark = (rect: Rect, x: number, y: number, color: number[]) => {
    const left = rect.x + x * scale;
    const top = rect.y + y * scale;
    for (let dy = 0; dy < scale; dy++) {
      const offset = ((top + dy) * image.width + left) * 4;
      for (let dx = 0; dx < scale; dx++) image.data.set(color, offset + dx * 4);
    }
  };
  for (const [index, rect] of output.frames.entries()) {
    for (const pixel of pixels) mark(rect, pixel % width, Math.floor(pixel / width), trailBytes);
    const point = points[index];
    if (point && point.x >= 0 && point.y >= 0 && point.x < width && point.y < height)
      mark(rect, point.x, point.y, anchorBytes);
  }
}

/** Plain calls match P19. Diagnostics hide guides and omit references. The seam strip contains only
 * the last and first requested entries (even if they repeat). Neighbors are adjacent sprite frames,
 * without wrapping. Motion metadata follows request order; missing/short cels break the path.
 * Off-canvas points stay in metadata and the Bresenham trail clips at the sprite boundaries.
 */
export function renderAnimationInspection(
  project: Project,
  spriteId: string,
  frames: readonly number[],
  options: AnimationInspectionOptions = {},
): AnimationInspection {
  idSchema.parse(spriteId);
  if (!Array.isArray(frames) || frames.length < 1 || frames.length > 32)
    throw new RangeError("Filmstrip requires 1..32 frames");
  const requested = framesSchema.parse(frames);
  const { scale, onion, motionPath, loopSeam } = optionsSchema.parse(options);
  const sprite = project.sprites.find((candidate) => candidate.id === spriteId);
  if (!sprite) throw new RangeError("Sprite does not exist");
  const width = dimensionSchema.parse(sprite.width);
  const height = dimensionSchema.parse(sprite.height);
  if (requested.some((frame) => frame >= sprite.frames.length))
    throw new RangeError("Frame does not exist");
  const first = requested[0] as number;
  const last = requested[requested.length - 1] as number;
  const displayed = loopSeam ? [last, first] : requested;
  // Match P19's numeric labels and 12-pixel header at scale one before allocating source planes.
  const minWidth = displayed.reduce(
    (sum, frame) => sum + Math.max(width, String(frame).length * 4 - 1),
    displayed.length - 1,
  );
  if (minWidth > 1024 || height + 12 > 1024)
    throw new RangeError(
      "Filmstrip cannot fit within 1024 sides; request fewer frames or smaller artwork",
    );

  if (exceedsRasterLayerLimit(sprite.layers, 4096))
    throw new RangeError("Animation inspection exceeds 4096 layers");
  const source =
    onion || motionPath || loopSeam
      ? {
          ...sprite,
          layers: sprite.layers.map((layer) =>
            layer.isGuide ? { ...layer, visible: false } : layer,
          ),
        }
      : sprite;
  const distinct = new Set(displayed);
  const sourceFrames = new Map<number, number>();
  const add = (frame: number) => sourceFrames.set(frame, (sourceFrames.get(frame) ?? 0) + 1);
  for (const frame of distinct) {
    add(frame);
    if (onion && frame > 0) add(frame - 1);
    if (onion && frame + 1 < sprite.frames.length) add(frame + 1);
  }
  guardWork(source, sourceFrames, distinct.size, onion === true);

  const motion = motionPath && trackMotion(sprite, requested, motionPath);
  const palette = project.palettes.find((candidate) => candidate.id === sprite.paletteId);
  if (!palette) throw new RangeError("Sprite palette does not exist");
  const composer = new Compositor();
  const compositeOptions = onion ? { palette, onionSkin } : { palette };
  const rendered = new Map(
    [...distinct].map((frame) => [frame, composer.composite(source, frame, compositeOptions)]),
  );
  const output = renderFilmstrip(
    displayed.map((frame) => ({ frame, image: rendered.get(frame) as RgbaBuffer })),
    { scale },
  );
  if (motion) {
    const path = motion.points.map(({ point }) => point);
    drawMotion(output, sprite, loopSeam ? [path.at(-1) ?? null, path[0] ?? null] : path);
  }
  return {
    ...output,
    ...(motion ? { motionPath: motion } : {}),
    ...(loopSeam ? { loopSeam: { fromFrame: last, toFrame: first } } : {}),
  };
}
