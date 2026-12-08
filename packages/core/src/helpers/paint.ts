import { z } from "zod";
import { copyJson } from "../commands/json.js";
import { type CelTarget, colorSchema } from "../commands/schemas.js";
import { cloneBuffer } from "../model/clone.js";
import { MAX_DIMENSION, type Palette, type PixelBuffer, type Project } from "../model/schemas.js";
import { equal, type PixelColor, read, validateColor } from "../raster/internal.js";
import { bayerPattern, checkerPattern, threshold } from "../raster/pattern.js";
import { deserializeSelection } from "../selection/index.js";
import { finishPixels, type HelperEdit, resolveHelperTarget } from "./internal.js";

const extent = z.number().int().min(0).max(MAX_DIMENSION);
const neighbors = z.union([z.literal(4), z.literal(8)]);
const scope = {
  region: z.strictObject({ x: extent, y: extent, width: extent, height: extent }).optional(),
  selection: z
    .strictObject({
      width: z.number().int().min(1).max(MAX_DIMENSION),
      height: z.number().int().min(1).max(MAX_DIMENSION),
      encoding: z.literal("base64"),
      data: z.string().max(Math.ceil(Math.ceil(MAX_DIMENSION ** 2 / 8) / 3) * 4),
    })
    .optional(),
};
const ramp = z.array(colorSchema).min(2).max(32);

export const paintSchemas = {
  outline: z.strictObject({
    type: z.literal("outline"),
    color: colorSchema,
    mode: z.enum(["inner", "outer", "both"]).default("outer"),
    neighbors: neighbors.default(4),
    ...scope,
  }),
  shade_from_light: z.strictObject({
    type: z.literal("shade_from_light"),
    direction: z.enum([
      "top",
      "top-left",
      "left",
      "bottom",
      "bottom-right",
      "right",
      "top-right",
      "bottom-left",
    ]),
    ramp,
    ...scope,
  }),
  apply_ramp: z.strictObject({ type: z.literal("apply_ramp"), rampColors: ramp, ...scope }),
  dither_region: z.strictObject({
    type: z.literal("dither_region"),
    pattern: z.enum(["bayer2", "bayer4", "bayer8", "checker"]),
    colors: z.tuple([colorSchema, colorSchema]),
    coverage: z.number().min(0).max(1).default(0.5),
    ...scope,
  }),
  mirror_region: z.strictObject({
    type: z.literal("mirror_region"),
    axis: z.enum(["x", "y"]),
    ...scope,
  }),
  recolor: z.strictObject({
    type: z.literal("recolor"),
    from: colorSchema,
    to: colorSchema,
    ...scope,
  }),
  clean_orphans: z.strictObject({
    type: z.literal("clean_orphans"),
    neighbors: neighbors.default(4),
    ...scope,
  }),
};
const operationSchema = z.discriminatedUnion("type", [
  paintSchemas.outline,
  paintSchemas.shade_from_light,
  paintSchemas.apply_ramp,
  paintSchemas.dither_region,
  paintSchemas.mirror_region,
  paintSchemas.recolor,
  paintSchemas.clean_orphans,
]);
export type PaintOperation = z.input<typeof operationSchema>;

const MAX_WORK = 16_777_216;
function guardWork(work: number): void {
  if (work > MAX_WORK) throw new RangeError("Paint helper exceeds 16777216 pixel sample visits");
}

function visibleAt(buffer: PixelBuffer, palette: Palette): (x: number, y: number) => boolean {
  return (x, y) => {
    if (x < 0 || y < 0 || x >= buffer.width || y >= buffer.height) return false;
    const index = y * buffer.width + x;
    return buffer.colorMode === "rgba"
      ? (buffer.data[index * 4 + 3] as number) > 0
      : (palette.colors[buffer.data[index] as number]?.a ?? 0) > 0;
  };
}

function put(buffer: PixelBuffer, index: number, color: PixelColor): void {
  if (typeof color === "number") buffer.data[index] = color;
  else buffer.data.set([color.r, color.g, color.b, color.a], index * 4);
}

/** Builds net cel-local edits from immutable source samples; region/mask restrict destinations only. */
export function buildPaintHelper(
  project: Project,
  target: CelTarget,
  operation: unknown,
): HelperEdit {
  const checked = operationSchema.parse(copyJson(operation));
  const { buffer, palette } = resolveHelperTarget(project, target, { allowMissing: true });
  const region = checked.region ?? { x: 0, y: 0, width: buffer.width, height: buffer.height };
  if (region.x + region.width > buffer.width || region.y + region.height > buffer.height)
    throw new RangeError("Paint region must be inside the cel");
  const mask = checked.selection ? deserializeSelection(checked.selection) : undefined;
  if (mask && (mask.width !== buffer.width || mask.height !== buffer.height))
    throw new RangeError("Paint selection must match cel dimensions");
  const colors =
    checked.type === "outline"
      ? [checked.color]
      : checked.type === "recolor"
        ? [checked.from, checked.to]
        : checked.type === "shade_from_light"
          ? checked.ramp
          : checked.type === "apply_ramp"
            ? checked.rampColors
            : checked.type === "dither_region"
              ? checked.colors
              : [];
  for (const color of colors) {
    validateColor(buffer, color);
    if (typeof color === "number" && !palette.colors[color])
      throw new RangeError("Paint color must reference an existing palette index");
  }
  if (region.width === 0 || region.height === 0 || (mask && !mask.data.some((byte) => byte !== 0)))
    return finishPixels(project, target, buffer, buffer, { operation: checked.type });
  const neighborCount =
    checked.type === "outline" || checked.type === "clean_orphans" ? checked.neighbors : 0;
  // Include full-buffer copy/diff visits as well as the bounded neighborhood reads.
  guardWork(buffer.width * buffer.height * 2 + region.width * region.height * (neighborCount + 1));
  const after = cloneBuffer(buffer);
  const visible = visibleAt(buffer, palette);
  const pattern =
    checked.type === "dither_region"
      ? checked.pattern === "checker"
        ? checkerPattern()
        : bayerPattern(checked.pattern === "bayer2" ? 2 : checked.pattern === "bayer4" ? 4 : 8)
      : undefined;
  const directions = {
    top: [0, -1],
    "top-left": [-1, -1],
    left: [-1, 0],
    bottom: [0, 1],
    "bottom-right": [1, 1],
    right: [1, 0],
    "top-right": [1, -1],
    "bottom-left": [-1, 1],
  } as const;
  for (let y = region.y; y < region.y + region.height; y++) {
    for (let x = region.x; x < region.x + region.width; x++) {
      const index = y * buffer.width + x;
      if (mask && ((mask.data[index >> 3] as number) & (1 << (index & 7))) === 0) continue;
      if (checked.type === "mirror_region") {
        const sourceX = checked.axis === "x" ? region.x * 2 + region.width - 1 - x : x;
        const sourceY = checked.axis === "y" ? region.y * 2 + region.height - 1 - y : y;
        put(after, index, read(buffer, sourceY * buffer.width + sourceX));
      } else if (checked.type === "recolor") {
        if (equal(read(buffer, index), checked.from)) put(after, index, checked.to);
      } else if (checked.type === "dither_region" && pattern) {
        // colors[0] is the base; the covered raster mask places colors[1].
        put(after, index, checked.colors[checked.coverage >= threshold(pattern, x, y) ? 1 : 0]);
      } else if (checked.type === "shade_from_light") {
        if (!visible(x, y)) continue;
        const [dx, dy] = directions[checked.direction];
        const span = Math.abs(dx) * (region.width - 1) + Math.abs(dy) * (region.height - 1);
        const projection =
          (dx < 0 ? region.width - 1 - (x - region.x) : dx * (x - region.x)) +
          (dy < 0 ? region.height - 1 - (y - region.y) : dy * (y - region.y));
        // Positive projection points toward the light; ties round to the lighter ramp entry.
        const step =
          span === 0
            ? checked.ramp.length - 1
            : Math.round((projection * (checked.ramp.length - 1)) / span);
        put(after, index, checked.ramp[step] as PixelColor);
      } else if (checked.type === "apply_ramp") {
        if (!visible(x, y)) continue;
        const original = read(buffer, index);
        const color = typeof original === "number" ? palette.colors[original] : original;
        if (!color) throw new Error("Source palette index does not exist");
        // Encoded RGB BT.601 luma, with a single nearest-integer ramp quantization.
        const step = Math.round(
          ((299 * color.r + 587 * color.g + 114 * color.b) * (checked.rampColors.length - 1)) /
            255_000,
        );
        put(after, index, checked.rampColors[step] as PixelColor);
      } else if (checked.type === "outline" || checked.type === "clean_orphans") {
        const occupied = visible(x, y);
        let hasVisible = false;
        let hasTransparent = false;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if ((dx === 0 && dy === 0) || (checked.neighbors === 4 && dx !== 0 && dy !== 0))
              continue;
            if (visible(x + dx, y + dy)) hasVisible = true;
            else hasTransparent = true;
          }
        }
        if (checked.type === "clean_orphans") {
          if (occupied && !hasVisible)
            put(after, index, buffer.colorMode === "indexed" ? 0 : { r: 0, g: 0, b: 0, a: 0 });
        } else if (
          (occupied && hasTransparent && checked.mode !== "outer") ||
          (!occupied && hasVisible && checked.mode !== "inner")
        ) {
          put(after, index, checked.color);
        }
      }
    }
  }
  return finishPixels(project, target, buffer, after, { operation: checked.type });
}

interface Run {
  start: number;
  end: number;
}

/** Deterministic heuristic: adjacent thin stair runs differing by >1 pixel. No automatic repair. */
export function checkJaggies(
  project: Project,
  target: CelTarget,
  limit = 4096,
): {
  count: number;
  points: { x: number; y: number }[];
  truncated: boolean;
} {
  z.number().int().min(0).max(4096).parse(limit);
  const { buffer, palette } = resolveHelperTarget(project, target);
  const area = buffer.width * buffer.height;
  guardWork(area * 12);
  const visible = visibleAt(buffer, palette);
  const flags = new Uint8Array(area);
  for (const vertical of [false, true]) {
    const width = vertical ? buffer.height : buffer.width;
    const height = vertical ? buffer.width : buffer.height;
    const occupied = (along: number, across: number) =>
      vertical ? visible(across, along) : visible(along, across);
    let previousStarts = new Map<number, Run>();
    let previousEnds = new Map<number, Run>();
    for (let across = 0; across < height; across++) {
      const starts = new Map<number, Run>();
      const ends = new Map<number, Run>();
      let along = 0;
      while (along < width) {
        if (!occupied(along, across)) {
          along++;
          continue;
        }
        const start = along;
        while (along + 1 < width && occupied(along + 1, across)) along++;
        const end = along++;
        let thin = true;
        for (let at = start; at <= end; at++) {
          const before = occupied(at, across - 1);
          const after = occupied(at, across + 1);
          if ((before && after) || (at > start && at < end && (before || after))) {
            thin = false;
            break;
          }
        }
        if (!thin) continue;
        const run = { start, end };
        starts.set(start, run);
        ends.set(end, run);
        const candidates = [
          previousEnds.get(start),
          previousEnds.get(start - 1),
          previousStarts.get(end),
          previousStarts.get(end + 1),
        ];
        for (const previous of candidates) {
          if (!previous) continue;
          const ds = start - previous.start;
          const de = end - previous.end;
          if (ds * de <= 0 || Math.abs(end - start - (previous.end - previous.start)) <= 1)
            continue;
          const at = ds > 0 ? start : end;
          const x = vertical ? across : at;
          const y = vertical ? at : across;
          flags[y * buffer.width + x] = 1;
        }
      }
      previousStarts = starts;
      previousEnds = ends;
    }
  }
  let count = 0;
  const points: { x: number; y: number }[] = [];
  for (let index = 0; index < area; index++) {
    if (!flags[index]) continue;
    count++;
    if (points.length < limit)
      points.push({ x: index % buffer.width, y: Math.floor(index / buffer.width) });
  }
  return { count, points, truncated: count > points.length };
}
