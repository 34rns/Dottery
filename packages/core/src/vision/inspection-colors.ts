import { colorDistance } from "../color/index.js";
import type { RasterImage } from "../formats/png.js";
import { colorKey, plainColor, validateIndexedPalette } from "../image/internal.js";
import {
  type Palette,
  type PixelBuffer,
  paletteSchema,
  type RGBA,
  type StyleBible,
  styleBibleSchema,
} from "../model/schemas.js";
import type { Rect } from "../raster/internal.js";
import { colorCounts } from "./measure.js";

const MAX_DIAGNOSTIC_COLORS = 256;
const MAX_PAIRS = 128;
// colorDistance is squared OKLab plus squared normalized alpha difference.
const NEAR_DISTANCE = 0.02 ** 2;
const SWATCH_SIDE = 12;
const SWATCH_STEP = SWATCH_SIDE + 1;
const FALLBACK_COLUMNS = 16;

interface ColorCount {
  color: RGBA;
  count: number;
}

interface HistogramEntry extends ColorCount {
  index?: number;
}

interface ColorPair {
  first: HistogramEntry;
  second: HistogramEntry;
  distance: number;
}

interface SwatchRow {
  ramp: number | null;
  swatches: (HistogramEntry & { rect: Rect })[];
}

export interface ColorReport {
  colorMode: PixelBuffer["colorMode"];
  totalPixels: number;
  transparentPixels: number;
  histogram: HistogramEntry[];
  paletteUsage?: (ColorCount & { index: number })[];
  nearDuplicates: ColorPair[];
  nearDuplicateColorsCompared: number;
  nearDuplicatesTruncated: boolean;
  swatchRows: SwatchRow[];
  swatchesTruncated: boolean;
  image: RasterImage;
}

const binKey = ({ index, color }: HistogramEntry) => index ?? colorKey(color);
const luma = ({ r, g, b }: RGBA) => 2126 * r + 7152 * g + 722 * b;

function pairedColors(colors: readonly HistogramEntry[]): ColorPair[] {
  const pairs: ColorPair[] = [];
  for (const [index, first] of colors.entries()) {
    for (let other = index + 1; other < colors.length; other++) {
      const second = colors[other] as HistogramEntry;
      const distance = colorDistance(first.color, second.color);
      if (distance <= NEAR_DISTANCE) pairs.push({ first, second, distance });
    }
  }
  // Ties keep ascending bin order because sort is stable.
  return pairs.sort((a, b) => a.distance - b.distance);
}

function renderSwatches(rows: readonly SwatchRow[]): RasterImage {
  const width = Math.max(1, ...rows.map(({ swatches }) => swatches.length * SWATCH_STEP - 1));
  const height = Math.max(1, rows.length * SWATCH_STEP - 1);
  const data = new Uint8ClampedArray(width * height * 4);
  for (const { swatches } of rows) {
    for (const { color, rect } of swatches) {
      const sample = [color.r, color.g, color.b, color.a];
      for (let y = rect.y; y < rect.y + rect.height; y++) {
        for (let x = rect.x; x < rect.x + rect.width; x++) data.set(sample, (y * width + x) * 4);
      }
    }
  }
  return { width, height, data };
}

/** Histogram keys keep hidden RGBA bytes and raw indices, including transparent palette entries.
 * Alpha-zero bins count toward usage but do not take up swatches or near-duplicate comparisons.
 * RGBA palette usage matches exact bytes; duplicate palette slots therefore share a count.
 * The histogram is exact up to P19's 4096-bin limit. Diagnostics consider the 256 most-used visible
 * bins (ties by RGBA bytes/index), report the 128 closest qualifying pairs, and flag truncation.
 */
export function colorReport(
  source: PixelBuffer,
  palette?: Palette,
  bible?: StyleBible,
): ColorReport {
  if (source.colorMode === "indexed" && palette === undefined)
    throw new TypeError("An indexed color report requires a palette");
  const checkedPalette =
    palette === undefined
      ? undefined
      : source.colorMode === "indexed"
        ? validateIndexedPalette(palette)
        : paletteSchema.parse(palette);
  const ramps = bible === undefined ? undefined : styleBibleSchema.parse(bible).ramps;
  const byColor = new Map<number, number>();
  const byIndex = new Map<number, number>();
  let transparentPixels = 0;
  const histogram = colorCounts(source)
    .map(({ color, count }): HistogramEntry => {
      const index = typeof color === "number" ? color : undefined;
      const entry = typeof color === "number" ? checkedPalette?.colors[color] : color;
      if (!entry) throw new RangeError("Pixel index does not exist in palette");
      const key = colorKey(entry);
      byColor.set(key, (byColor.get(key) ?? 0) + count);
      if (index !== undefined) byIndex.set(index, count);
      if (entry.a === 0) transparentPixels += count;
      return { color: plainColor(entry), count, ...(index === undefined ? {} : { index }) };
    })
    .sort((a, b) => binKey(a) - binKey(b));

  const paletteUsage = checkedPalette?.colors.map((entry, index) => ({
    index,
    color: plainColor(entry),
    count:
      (source.colorMode === "indexed" ? byIndex.get(index) : byColor.get(colorKey(entry))) ?? 0,
  }));
  const visible = histogram.filter(({ color }) => color.a > 0);
  const candidates = visible
    .sort((a, b) => b.count - a.count || binKey(a) - binKey(b))
    .slice(0, MAX_DIAGNOSTIC_COLORS);
  const pairs = pairedColors(candidates.sort((a, b) => binKey(a) - binKey(b)));
  const rows: HistogramEntry[][] = [];
  if (ramps?.length) {
    for (const ramp of ramps)
      rows.push(ramp.map((color) => ({ color, count: byColor.get(colorKey(color)) ?? 0 })));
  } else {
    candidates.sort((a, b) => luma(a.color) - luma(b.color) || binKey(a) - binKey(b));
    for (let index = 0; index < candidates.length; index += FALLBACK_COLUMNS)
      rows.push(candidates.slice(index, index + FALLBACK_COLUMNS));
  }
  const swatchRows = rows.map((colors, row) => ({
    ramp: ramps?.length ? row : null,
    swatches: colors.map((entry, column) => ({
      ...entry,
      rect: {
        x: column * SWATCH_STEP,
        y: row * SWATCH_STEP,
        width: SWATCH_SIDE,
        height: SWATCH_SIDE,
      },
    })),
  }));
  return {
    colorMode: source.colorMode,
    totalPixels: source.width * source.height,
    transparentPixels,
    histogram,
    ...(paletteUsage === undefined ? {} : { paletteUsage }),
    nearDuplicates: pairs.slice(0, MAX_PAIRS),
    nearDuplicateColorsCompared: candidates.length,
    nearDuplicatesTruncated: candidates.length < visible.length || pairs.length > MAX_PAIRS,
    swatchRows,
    swatchesTruncated: !ramps?.length && candidates.length < visible.length,
    image: renderSwatches(swatchRows),
  };
}
