import { z } from "zod";
import type { RasterImage } from "../formats/png.js";
import { plainOptions, validateRasterImage } from "../formats/slice-schemas.js";
import { indexedToRgba } from "../image/conversion.js";
import { colorKey, validateIndexedPalette } from "../image/internal.js";
import {
  type IndexedBuffer,
  type Palette,
  type PixelBuffer,
  paletteSchema,
  type RGBA,
  type RgbaBuffer,
} from "../model/schemas.js";
import { integer, type Rect, rect, roundRatio, validateBuffer } from "../raster/internal.js";
import {
  checkInspectionCount,
  checkInspectionProduct,
  DEFAULT_INSPECTION_SCALE,
  type InspectionSheet,
  inspectionScales,
  paintInspectionArt,
  renderInspectionCells,
} from "./inspection-sheet.js";
import { pixelKey } from "./internal.js";

export { renderZoomCropRegions, renderZoomCrops } from "./inspection-crops.js";

export const inspectionViewIds = [
  "color",
  "silhouette",
  "grayscale",
  "palette-index",
  "outline",
  "edges",
  "alpha",
  "clusters",
  "mirrored",
  "diff",
] as const;
export type InspectionView = (typeof inspectionViewIds)[number];

export const contextBackgroundIds = ["grass", "stone", "dark", "sky", "ui-panel"] as const;
export type ContextBackground = (typeof contextBackgroundIds)[number];

const contextBackgroundSchema = z.enum(contextBackgroundIds);
const viewOptionsSchema = z.strictObject({
  views: z.array(z.enum(inspectionViewIds)),
  scales: z.custom<readonly number[]>().optional(),
  background: z.enum(["transparent", ...contextBackgroundIds]).optional(),
  palette: paletteSchema.optional(),
  comparison: z.custom<RasterImage>().optional(),
  comparisonCoverage: z.custom<Rect>().optional(),
});

export interface InspectionViewOptions {
  views: readonly InspectionView[];
  scales?: readonly number[];
  background?: ContextBackground | "transparent";
  palette?: Palette;
  comparison?: RasterImage;
  /** Saved extent in comparison-image coordinates; outside the extent, padded pixels are absent. */
  comparisonCoverage?: Rect;
}

type ColorBytes = readonly [number, number, number, number];
const OTHER: ColorBytes = [255, 0, 255, 255];
const EDGE: ColorBytes = [214, 45, 96, 255];
const SOURCE_ONLY: ColorBytes = [42, 216, 128, 255];
const COMPARISON_ONLY: ColorBytes = [92, 124, 255, 255];

// Odd multiplication permutes the 21-bit space, so every admitted palette or cluster ID is unique.
function marker(id: number): ColorBytes {
  const bits = Math.imul(id, 0x9e3779) & 0x1fffff;
  return [64 + (bits & 127), 64 + ((bits >>> 7) & 127), 64 + (bits >>> 14), 255];
}

const paletteMarkers = Array.from({ length: 256 }, (_, index) => marker(index));

/** Opaque legend color for a stored or exactly matched index, including raw indexed zero. */
export function paletteIndexColor(index: number): RGBA {
  integer(index, "Palette index", 0, 255);
  const [r, g, b, a] = paletteMarkers[index] as ColorBytes;
  return { r, g, b, a };
}

const blank = (width: number, height: number): RasterImage => ({
  width,
  height,
  data: new Uint8ClampedArray(width * height * 4),
});

function paletteIndexImage(source: IndexedBuffer, palette: Palette | undefined): RasterImage {
  const count = palette === undefined ? 256 : validateIndexedPalette(palette).colors.length;
  const image = blank(source.width, source.height);
  for (const [offset, index] of source.data.entries()) {
    if (index >= count) throw new RangeError("Pixel index does not exist in palette");
    image.data.set(paletteMarkers[index] as ColorBytes, offset * 4);
  }
  return image;
}

function paletteMatches(palette: Palette | undefined): Map<number, ColorBytes> {
  const matches = new Map<number, ColorBytes>();
  for (const [index, color] of (palette?.colors ?? []).entries()) {
    const key = colorKey(color);
    if (!matches.has(key)) matches.set(key, paletteMarkers[index] as ColorBytes);
  }
  return matches;
}

const alphaAt = (buffer: RgbaBuffer, index: number): number => buffer.data[index * 4 + 3] as number;

function onBoundary(source: RgbaBuffer, index: number, x: number, y: number, byColor: boolean) {
  const { width, height } = source;
  if (x === 0 || x === width - 1 || y === 0 || y === height - 1) return true;
  const compare = byColor ? pixelKey : alphaAt;
  const check = byColor ? pixelKey(source, index) : 0;
  for (const adjacent of [index - 1, index + 1, index - width, index + width]) {
    if (byColor ? compare(source, adjacent) !== check : compare(source, adjacent) === 0)
      return true;
  }
  return false;
}

function clusterImage(source: RgbaBuffer): RasterImage {
  const { width, height } = source;
  const image = blank(width, height);
  const queue = new Uint32Array(width * height);
  let cluster = 0;
  let tail = 0;
  let key = 0;
  let color: ColorBytes = [0, 0, 0, 0];
  const visit = (index: number) => {
    if (image.data[index * 4 + 3] !== 0 || pixelKey(source, index) !== key) return;
    image.data.set(color, index * 4);
    queue[tail++] = index;
  };
  for (let start = 0; start < queue.length; start++) {
    if (alphaAt(source, start) === 0 || image.data[start * 4 + 3] !== 0) continue;
    key = pixelKey(source, start);
    color = marker(++cluster);
    tail = 0;
    visit(start);
    for (let head = 0; head < tail; head++) {
      const index = queue[head] as number;
      const x = index % width;
      if (x > 0) visit(index - 1);
      if (x < width - 1) visit(index + 1);
      if (index >= width) visit(index - width);
      if (index < (height - 1) * width) visit(index + width);
    }
  }
  return image;
}

function diffImage(source: RgbaBuffer, comparison: RasterImage, coverage?: Rect): RasterImage {
  const width = Math.max(source.width, comparison.width);
  const height = Math.max(source.height, comparison.height);
  const image = blank(width, height);
  const saved = coverage ?? { x: 0, y: 0, width: comparison.width, height: comparison.height };
  const savedRight = Math.min(comparison.width, saved.x + saved.width);
  const savedBottom = Math.min(comparison.height, saved.y + saved.height);
  for (let y = 0; y < height; y++) {
    const inSavedRow = y >= saved.y && y < savedBottom;
    for (let x = 0; x < width; x++) {
      const inSource = x < source.width && y < source.height;
      const inComparison = inSavedRow && x >= saved.x && x < savedRight;
      const to = (y * width + x) * 4;
      if (inSource && inComparison) {
        const from = (y * source.width + x) * 4;
        const against = (y * comparison.width + x) * 4;
        let delta = 0;
        for (let channel = 0; channel < 4; channel++) {
          delta = Math.max(
            delta,
            Math.abs(
              (source.data[from + channel] as number) -
                (comparison.data[against + channel] as number),
            ),
          );
        }
        if (delta !== 0) image.data.set([255, roundRatio(224 * (255 - delta), 255), 32, 255], to);
      } else if (inSource !== inComparison) {
        image.data.set(inSource ? SOURCE_ONLY : COMPARISON_ONLY, to);
      }
    }
  }
  return image;
}

function copyPixel(image: RasterImage, to: number, source: Uint8ClampedArray, from: number): void {
  for (let channel = 0; channel < 4; channel++)
    image.data[to + channel] = source[from + channel] as number;
}

function diagnosticImage(
  source: RgbaBuffer,
  view: InspectionView,
  palette: Palette | undefined,
  comparison: RasterImage | undefined,
  comparisonCoverage: Rect | undefined,
): RasterImage {
  const { width, height, data } = source;
  if (view === "color") return { width, height, data };
  if (view === "clusters") return clusterImage(source);
  if (view === "diff") {
    if (comparison === undefined) throw new TypeError("The diff view requires a comparison image");
    return diffImage(source, comparison, comparisonCoverage);
  }
  const image = blank(width, height);
  const matches = view === "palette-index" ? paletteMatches(palette) : undefined;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const offset = index * 4;
      const a = alphaAt(source, index);
      if (view === "mirrored") {
        copyPixel(image, offset, data, (y * width + width - x - 1) * 4);
      } else if (view === "alpha") {
        image.data.set([a, a, a, 255], offset);
      } else if (a !== 0) {
        switch (view) {
          case "silhouette":
            image.data[offset + 3] = 255;
            break;
          case "grayscale": {
            // Rec. 709 byte value, rounded half up; retain the source's straight alpha.
            const value = roundRatio(
              (data[offset] as number) * 2126 +
                (data[offset + 1] as number) * 7152 +
                (data[offset + 2] as number) * 722,
              10_000,
            );
            image.data.set([value, value, value, a], offset);
            break;
          }
          case "palette-index":
            image.data.set(matches?.get(pixelKey(source, index)) ?? OTHER, offset);
            break;
          case "outline":
            if (onBoundary(source, index, x, y, false)) copyPixel(image, offset, data, offset);
            break;
          case "edges":
            if (onBoundary(source, index, x, y, true)) image.data.set(EDGE, offset);
            break;
        }
      }
    }
  }
  return image;
}

const textures = {
  grass: [
    [53, 91, 48, 255],
    [61, 104, 51, 255],
    [79, 124, 56, 255],
  ],
  stone: [
    [73, 70, 73, 255],
    [114, 113, 118, 255],
    [128, 125, 128, 255],
  ],
  dark: [
    [24, 29, 42, 255],
    [40, 48, 66, 255],
  ],
  sky: [
    [100, 162, 213, 255],
    [115, 175, 220, 255],
    [153, 194, 226, 255],
  ],
  "ui-panel": [
    [213, 215, 223, 255],
    [226, 228, 236, 255],
    [154, 163, 180, 255],
  ],
} as const;

function pattern(background: ContextBackground, x: number, y: number): ColorBytes {
  switch (background) {
    case "grass": {
      const [base, alternate, speck] = textures.grass;
      if ((x * 13 + y * 7 + (y >> 2)) % 17 === 0) return speck;
      return ((x >> 3) + (y >> 3)) % 2 === 0 ? base : alternate;
    }
    case "stone": {
      const [grout, base, alternate] = textures.stone;
      const row = Math.floor(y / 6);
      const column = x + (row % 2) * 5;
      if (y % 6 === 0 || column % 10 === 0) return grout;
      return (row + Math.floor(column / 10)) % 2 === 0 ? base : alternate;
    }
    case "dark":
      return textures.dark[x % 8 === 0 && y % 8 === 0 ? 1 : 0];
    case "sky": {
      const [base, alternate, cloud] = textures.sky;
      if (y % 19 < 3 && (x + Math.floor(y / 19) * 8) % 41 < 18) return cloud;
      return (y >> 3) % 2 === 0 ? base : alternate;
    }
    case "ui-panel":
      return textures["ui-panel"][x === 0 || y === 0 ? 2 : y % 12 < 2 ? 0 : 1];
  }
}

function paintContext(
  image: RasterImage,
  source: RasterImage,
  rect: Rect,
  scale: number,
  background: ContextBackground,
  padding = 0,
): void {
  const startX = rect.x - padding;
  const startY = rect.y - padding;
  for (let y = 0; y < rect.height + padding * 2; y++) {
    for (let x = 0; x < rect.width + padding * 2; x++) {
      image.data.set(pattern(background, x, y), ((startY + y) * image.width + startX + x) * 4);
    }
  }
  paintInspectionArt(image, source, rect, scale, undefined, true);
}

/** Render view-major, then scale-major tiles; repeated requests retain their own slots. */
export function renderViews(source: PixelBuffer, options: InspectionViewOptions): InspectionSheet {
  validateBuffer(source);
  plainOptions(options);
  checkInspectionCount(options.views, "Inspection views");
  const {
    views,
    comparison,
    comparisonCoverage,
    palette,
    background = "transparent",
    scales: requestedScales,
  } = viewOptionsSchema.parse(options);
  const scales = inspectionScales(
    requestedScales === undefined ? [DEFAULT_INSPECTION_SCALE] : requestedScales,
  );
  checkInspectionProduct(views, scales);
  if (comparison !== undefined) validateRasterImage(comparison);
  let coverage: Rect | undefined;
  if (comparisonCoverage !== undefined) {
    if (comparison === undefined)
      throw new TypeError("Comparison coverage requires a comparison image");
    plainOptions(comparisonCoverage);
    coverage = rect(comparisonCoverage);
  }
  if (views.includes("diff") && comparison === undefined)
    throw new TypeError("The diff view requires a comparison image");
  if (
    source.colorMode === "indexed" &&
    palette === undefined &&
    views.some((view) => view !== "palette-index")
  )
    throw new TypeError("Indexed inspection views other than palette-index require a palette");

  let expanded: RgbaBuffer | undefined;
  const rgba = () => {
    if (source.colorMode === "rgba") return source;
    if (palette === undefined) throw new TypeError("Indexed inspection requires a palette");
    expanded ??= indexedToRgba(source, palette);
    return expanded;
  };
  const diagnostics = new Map<InspectionView, RasterImage>();
  return renderInspectionCells(
    views.flatMap((view) => {
      const width =
        view === "diff" && comparison ? Math.max(source.width, comparison.width) : source.width;
      const height =
        view === "diff" && comparison ? Math.max(source.height, comparison.height) : source.height;
      return scales.map((scale) => ({
        label: view,
        width,
        height,
        scale,
        draw(image: RasterImage, rect: Rect, fitted: number) {
          let raster = diagnostics.get(view);
          if (raster === undefined) {
            raster =
              view === "palette-index" && source.colorMode === "indexed"
                ? paletteIndexImage(source, palette)
                : diagnosticImage(rgba(), view, palette, comparison, coverage);
            diagnostics.set(view, raster);
          }
          if (background === "transparent") paintInspectionArt(image, raster, rect, fitted);
          else paintContext(image, raster, rect, fitted, background);
        },
      }));
    }),
  );
}

/** Use fixed screen-pixel textures and eight pixels of context beyond the exact art rectangle. */
export function renderInContext(
  source: RasterImage,
  backgrounds: readonly ContextBackground[],
  requestedScales?: readonly number[],
): InspectionSheet {
  validateRasterImage(source);
  checkInspectionCount(backgrounds, "Context backgrounds");
  const scales = inspectionScales(requestedScales === undefined ? [1, 2, 3] : requestedScales);
  checkInspectionProduct(backgrounds, scales);
  const padding = 8;
  const insets = { left: padding, top: padding, right: padding, bottom: padding };
  return renderInspectionCells(
    Array.from(backgrounds, (value) => contextBackgroundSchema.parse(value)).flatMap((background) =>
      scales.map((scale) => ({
        label: background,
        width: source.width,
        height: source.height,
        scale,
        insets,
        draw: (image: RasterImage, rect: Rect, fitted: number) =>
          paintContext(image, source, rect, fitted, background, padding),
      })),
    ),
  );
}
