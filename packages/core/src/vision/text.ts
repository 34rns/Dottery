import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import {
  type ColorMode,
  colorModeSchema,
  MAX_DIMENSION,
  type PixelBuffer,
} from "../model/schemas.js";
import { integer, type PixelColor, type Rect, read, validateBuffer } from "../raster/internal.js";
import { checkColor, MAX_TEXT_PIXELS, pixelKey } from "./internal.js";

const SYMBOLS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const safeSymbol = (symbol: string): boolean =>
  Array.from(symbol).length === 1 && !/[\s\p{C}\p{Z}\p{M}]/u.test(symbol);

export interface RegionText {
  rows: string[];
  legend: Record<string, PixelColor>;
}

/** Raw indices and RGBA bytes are reversible; only all-zero pixels use the canonical dot. */
export function regionText(buffer: PixelBuffer, rect: Rect): RegionText {
  validateBuffer(buffer);
  integer(rect.x, "region x", 0, buffer.width - 1);
  integer(rect.y, "region y", 0, buffer.height - 1);
  integer(rect.width, "region width", 1, buffer.width - rect.x);
  integer(rect.height, "region height", 1, buffer.height - rect.y);
  if (rect.width * rect.height > MAX_TEXT_PIXELS)
    throw new RangeError("Text exceeds 4096 pixels; request a smaller region");
  const legend: Record<string, PixelColor> = Object.create(null);
  legend["."] = buffer.colorMode === "indexed" ? 0 : { r: 0, g: 0, b: 0, a: 0 };
  const symbols = new Map<number, string>([[0, "."]]);
  const rows: string[] = [];
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    let row = "";
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const index = y * buffer.width + x;
      const key = pixelKey(buffer, index);
      let symbol = symbols.get(key);
      if (symbol === undefined) {
        const ordinal = symbols.size - 1;
        if (ordinal >= 256)
          throw new RangeError("Text exceeds 256 nonzero colors; request a smaller region");
        symbol = SYMBOLS[ordinal] ?? String.fromCharCode(0x0100 + ordinal - SYMBOLS.length);
        symbols.set(key, symbol);
        legend[symbol] = read(buffer, index);
      }
      row += symbol;
    }
    rows.push(row);
  }
  return { rows, legend };
}

export function textBuffer(
  rows: readonly string[],
  legend: Readonly<Record<string, PixelColor>>,
  mode: ColorMode,
): PixelBuffer {
  colorModeSchema.parse(mode);
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_DIMENSION)
    throw new RangeError("Text must have nonempty rows within buffer dimensions and 4096 pixels");
  if (typeof legend !== "object" || legend === null || Array.isArray(legend))
    throw new TypeError("Expected a legend object");
  for (const [symbol, color] of Object.entries(legend)) {
    if (!safeSymbol(symbol)) throw new TypeError("Legend keys must be one printable code point");
    checkColor(mode, color);
  }
  let width = 0;
  const symbols: string[] = [];
  for (const row of rows) {
    if (typeof row !== "string" || row.length < 1 || row.length > MAX_TEXT_PIXELS * 2)
      throw new RangeError("Text rows must be nonempty and within 4096 pixels");
    const points = Array.from(row);
    if (width === 0) width = points.length;
    if (points.length !== width) throw new RangeError("Text rows must be rectangular");
    if (width > MAX_DIMENSION || symbols.length + width > MAX_TEXT_PIXELS)
      throw new RangeError("Text exceeds buffer dimensions or 4096 pixels; use a smaller region");
    for (const symbol of points) {
      if (!safeSymbol(symbol) || !Object.hasOwn(legend, symbol))
        throw new TypeError(`Undefined or unsafe text symbol: ${symbol}`);
      symbols.push(symbol);
    }
  }
  const buffer =
    mode === "indexed"
      ? createIndexedBuffer(width, rows.length)
      : createRgbaBuffer(width, rows.length);
  for (const [index, symbol] of symbols.entries()) {
    const color = legend[symbol] as PixelColor;
    if (typeof color === "number") buffer.data[index] = color;
    else buffer.data.set([color.r, color.g, color.b, color.a], index * 4);
  }
  return buffer;
}
