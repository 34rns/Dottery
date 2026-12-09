import type { RasterImage } from "../formats/png.js";
import { plainOptions, validateRasterImage } from "../formats/slice-schemas.js";
import { integer, type Point, type Rect, roundRatio } from "../raster/internal.js";
import { drawInspectionText, inspectionTextWidth } from "./inspection-font.js";

export const INSPECTION_SIDE_LIMIT = 1024;
export const MAX_INSPECTION_TILES = 32;
export const DEFAULT_INSPECTION_SCALE = 16;

const GAP = 2;
const HEADER = 9;
const MAX_LABEL_GLYPHS = 64;

export interface InspectionSheet {
  image: RasterImage;
  tiles: { label: string; scale: number; contentRect: Rect }[];
}

interface InspectionInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const noInsets: InspectionInsets = { top: 0, right: 0, bottom: 0, left: 0 };

interface InspectionCell {
  label: string;
  width: number;
  height: number;
  scale?: number | undefined;
  insets?: InspectionInsets;
  draw(image: RasterImage, contentRect: Rect, scale: number): void;
}

interface SizedCell {
  width: number;
  height: number;
  text: string;
}

interface InspectionLayout {
  width: number;
  height: number;
  origins: Point[];
}

export function checkInspectionCount(values: unknown, name: string): void {
  if (!Array.isArray(values) || values.length < 1 || values.length > MAX_INSPECTION_TILES)
    throw new RangeError(`${name} requires 1..${MAX_INSPECTION_TILES} entries`);
}

export function inspectionScales(scales: readonly number[]): readonly number[] {
  checkInspectionCount(scales, "Inspection scales");
  for (const scale of scales) integer(scale, "Scale", 1, Number.MAX_SAFE_INTEGER);
  return scales;
}

export function checkInspectionProduct(
  first: readonly unknown[],
  second: readonly unknown[],
): void {
  if (first.length * second.length > MAX_INSPECTION_TILES)
    throw new RangeError(
      `Inspection supports at most ${MAX_INSPECTION_TILES} tiles; request fewer`,
    );
}

function displayLabel(label: string): string {
  if (typeof label !== "string" || label.length > 512 || !label.trim())
    throw new TypeError("Inspection label must contain 1..512 characters");
  const glyphs = Array.from(label.trim().replace(/\s+/g, " "));
  return glyphs.length > MAX_LABEL_GLYPHS
    ? `${glyphs.slice(0, MAX_LABEL_GLYPHS - 1).join("")}…`
    : glyphs.join("");
}

/** Find the least cross-axis space for an ordered partition into full rows or columns. */
function fitBands(cells: readonly SizedCell[], columns: boolean): InspectionLayout | undefined {
  const along = (cell: SizedCell) => (columns ? cell.height : cell.width);
  const across = (cell: SizedCell) => (columns ? cell.width : cell.height);
  const best = new Array<number>(cells.length + 1).fill(Infinity);
  const starts = new Array<number>(cells.length + 1).fill(0);
  best[0] = 0;
  for (let end = 1; end <= cells.length; end++) {
    let length = 0;
    let thickness = 0;
    for (let start = end - 1; start >= 0; start--) {
      const cell = cells[start] as SizedCell;
      length += along(cell) + (start === end - 1 ? 0 : GAP);
      if (length > INSPECTION_SIDE_LIMIT) break;
      thickness = Math.max(thickness, across(cell));
      const combined = (best[start] as number) + (start === 0 ? 0 : GAP) + thickness;
      if (combined < (best[end] as number)) {
        best[end] = combined;
        starts[end] = start;
      }
    }
  }
  const crossSize = best[cells.length] as number;
  if (crossSize > INSPECTION_SIDE_LIMIT) return undefined;

  const origins = new Array<Point>(cells.length);
  let longSize = 0;
  for (let end = cells.length; end > 0; ) {
    const start = starts[end] as number;
    const cross = (best[start] as number) + (start === 0 ? 0 : GAP);
    let offset = 0;
    for (let index = start; index < end; index++) {
      origins[index] = columns ? { x: cross, y: offset } : { x: offset, y: cross };
      offset += along(cells[index] as SizedCell) + GAP;
    }
    longSize = Math.max(longSize, offset - GAP);
    end = start;
  }
  return { width: columns ? crossSize : longSize, height: columns ? longSize : crossSize, origins };
}

function largestFit(min: number, max: number, fits: (scale: number) => boolean): number {
  while (min < max) {
    const next = Math.ceil((min + max) / 2);
    if (fits(next)) min = next;
    else max = next - 1;
  }
  return min;
}

/** Fit before allocating and let specialized cells paint their fixed-pixel margins around the art. */
export function renderInspectionCells(
  cells: readonly InspectionCell[],
  uniformScale = false,
): InspectionSheet {
  checkInspectionCount(cells, "Inspection sheet");
  const geometry = cells.map((cell) => {
    const label = displayLabel(cell.label);
    const scale = cell.scale === undefined ? DEFAULT_INSPECTION_SCALE : cell.scale;
    integer(scale, "Scale", 1, Number.MAX_SAFE_INTEGER);
    const insets = cell.insets ?? noInsets;
    return {
      cell,
      label,
      insets,
      limit: Math.max(
        1,
        Math.min(
          scale,
          Math.floor((INSPECTION_SIDE_LIMIT - insets.left - insets.right) / cell.width),
          Math.floor((INSPECTION_SIDE_LIMIT - HEADER - insets.top - insets.bottom) / cell.height),
        ),
      ),
    };
  });
  const sizeAt = (scales: readonly number[]) =>
    geometry.map(({ cell, label, insets }, index) => {
      const scale = scales[index] as number;
      const text = `${label} ${scale}X`;
      return {
        width: Math.max(inspectionTextWidth(text), cell.width * scale + insets.left + insets.right),
        height: cell.height * scale + HEADER + insets.top + insets.bottom,
        text,
      };
    });
  const fit = (sizes: readonly SizedCell[]) => fitBands(sizes, false) ?? fitBands(sizes, true);
  let scales = geometry.map(({ limit }) => limit);
  if (uniformScale) scales.fill(Math.min(...scales));
  let layout = fit(sizeAt(scales));
  if (!layout) {
    const fitError = () =>
      new RangeError(
        "Inspection sheet cannot fit at 1x within 1024 × 1024; request fewer tiles or a smaller region",
      );
    if (!fit(sizeAt(geometry.map(() => 1)))) throw fitError();
    const shared = largestFit(
      1,
      Math.max(...scales),
      (cap) => !!fit(sizeAt(geometry.map(({ limit }) => Math.min(cap, limit)))),
    );
    scales = geometry.map(({ limit }) => Math.min(shared, limit));
    if (!uniformScale) {
      // Spare room can preserve a larger requested scale, with input order breaking ties.
      for (const [index, { limit }] of geometry.entries()) {
        scales[index] = largestFit(scales[index] as number, limit, (candidate) => {
          scales[index] = candidate;
          return !!fit(sizeAt(scales));
        });
      }
    }
    layout = fit(sizeAt(scales));
    if (!layout) throw fitError();
  }

  const { width, height, origins } = layout;
  const image = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
  const sizes = sizeAt(scales);
  const tiles = geometry.map(({ cell, insets }, index) => {
    const { x, y } = origins[index] as Point;
    const scale = scales[index] as number;
    const contentRect = {
      x: x + insets.left,
      y: y + HEADER + insets.top,
      width: cell.width * scale,
      height: cell.height * scale,
    };
    drawInspectionText(image, (sizes[index] as SizedCell).text, x, y + 2);
    cell.draw(image, contentRect, scale);
    return { label: cell.label, scale, contentRect };
  });
  return { image, tiles };
}

/** Copy exact integer-scale pixels; optionally blend over an already painted opaque backdrop. */
export function paintInspectionArt(
  target: RasterImage,
  source: RasterImage,
  rect: Rect,
  scale: number,
  origin: Point = { x: 0, y: 0 },
  overOpaque = false,
): void {
  for (let y = 0; y < rect.height; y++) {
    const sy = origin.y + Math.floor(y / scale);
    let to = ((rect.y + y) * target.width + rect.x) * 4;
    for (let x = 0; x < rect.width; x++, to += 4) {
      const sx = origin.x + Math.floor(x / scale);
      if (sx < 0 || sx >= source.width || sy < 0 || sy >= source.height) {
        if (!overOpaque) target.data.fill(0, to, to + 4);
        continue;
      }
      const from = (sy * source.width + sx) * 4;
      const alpha = source.data[from + 3] as number;
      if (overOpaque && alpha === 0) continue;
      if (overOpaque && alpha < 255) {
        for (let channel = 0; channel < 3; channel++) {
          target.data[to + channel] = roundRatio(
            (source.data[from + channel] as number) * alpha +
              (target.data[to + channel] as number) * (255 - alpha),
            255,
          );
        }
      } else {
        target.data[to] = source.data[from] as number;
        target.data[to + 1] = source.data[from + 1] as number;
        target.data[to + 2] = source.data[from + 2] as number;
        target.data[to + 3] = alpha;
      }
    }
  }
}

/** Draw labeled cells at 1× or larger. Uniform mode chooses the largest common fitting integer
 * no greater than any cell's requested scale. By default, cells can fit at different scales.
 */
export function renderInspectionSheet(
  cells: readonly { label: string; image: RasterImage; scale?: number }[],
  options: { uniformScale?: boolean } = {},
): InspectionSheet {
  checkInspectionCount(cells, "Inspection sheet");
  plainOptions(options);
  if (options.uniformScale !== undefined && typeof options.uniformScale !== "boolean")
    throw new TypeError("Uniform scale must be a boolean");
  return renderInspectionCells(
    Array.from(cells, (cell) => {
      plainOptions(cell);
      const { image, label, scale } = cell;
      validateRasterImage(image);
      return {
        label,
        scale,
        width: image.width,
        height: image.height,
        draw: (target, contentRect, fittedScale) =>
          paintInspectionArt(target, image, contentRect, fittedScale),
      };
    }),
    options.uniformScale,
  );
}
