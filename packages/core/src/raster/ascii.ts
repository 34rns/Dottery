import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import { type ColorMode, colorModeSchema, type PixelBuffer } from "../model/schemas.js";
import { equal, type PixelColor, read, validateBuffer, validateColor, write } from "./internal.js";

export type AsciiLegend = Readonly<Record<string, PixelColor>>;

/** Exact reversible fixtures; each Unicode code point is one pixel, no whitespace trimming. */
export function fromAscii(
  text: string,
  legend: AsciiLegend,
  mode: ColorMode = "indexed",
): PixelBuffer {
  colorModeSchema.parse(mode);
  const rows = text.split("\n").map((row) => Array.from(row));
  const width = rows[0]?.length ?? 0;
  if (rows.some((row) => row.length !== width))
    throw new RangeError("ASCII rows must be rectangular");
  const buffer =
    mode === "indexed"
      ? createIndexedBuffer(width, rows.length)
      : createRgbaBuffer(width, rows.length);
  const colors = rows.flat().map((symbol) => {
    const color = legend[symbol];
    if (color === undefined) throw new TypeError(`Unknown ASCII symbol: ${symbol}`);
    validateColor(buffer, color);
    return color;
  });
  const changed = new Set<number>();
  for (const [index, color] of colors.entries()) write(buffer, index, color, changed);
  return buffer;
}

export function toAscii(buffer: PixelBuffer, legend: AsciiLegend): string {
  validateBuffer(buffer);
  const entries = Object.entries(legend);
  for (const [symbol, color] of entries) {
    if (Array.from(symbol).length !== 1) throw new TypeError("Legend keys must be one code point");
    validateColor(buffer, color);
  }
  const rows: string[] = [];
  for (let y = 0; y < buffer.height; y++) {
    let row = "";
    for (let x = 0; x < buffer.width; x++) {
      const color = read(buffer, y * buffer.width + x);
      const match = entries.find(([, candidate]) => equal(candidate, color));
      if (!match) throw new TypeError("Pixel is missing from the ASCII legend");
      row += match[0];
    }
    rows.push(row);
  }
  return rows.join("\n");
}
