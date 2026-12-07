import { z } from "zod";
import { hexToRgba, rgbaToHex } from "../color/index.js";
import {
  type Palette,
  type PaletteColor,
  paletteColorSchema,
  paletteSchema,
} from "../model/schemas.js";
import { decodeStrip, encodeStrip } from "./png.js";

export type PaletteFormat = "hex" | "gpl" | "pal" | "png" | "json";
const formatSchema = z.enum(["hex", "gpl", "pal", "png", "json"]);
const payloadSchema = z.strictObject({
  version: z.literal(1),
  colors: z.array(paletteColorSchema).min(1).max(256),
});
const MAX_TEXT_BYTES = 65536;

function text(input: string | Uint8Array): string {
  if (typeof input !== "string") throw new TypeError("Text palette requires a string");
  if (input.length > MAX_TEXT_BYTES) throw new RangeError("Palette text exceeds 64 KiB");
  let bytes = 0;
  for (const character of input) {
    const point = character.codePointAt(0) as number;
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    if (bytes > MAX_TEXT_BYTES) throw new RangeError("Palette text exceeds 64 KiB UTF-8");
  }
  return input;
}

function lines(input: string): string[] {
  const result = input.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  if (result.length > 1024 || result.some((line) => line.length > 2048))
    throw new RangeError("Palette text exceeds 1024 lines or 2048 characters per line");
  return result.map((line) => line.trim()).filter((line) => line !== "");
}

const comment = (line: string): boolean => /^(?:;|\/\/|#)/.test(line);
const rgb = (r: string, g: string, b: string): PaletteColor =>
  paletteColorSchema.parse({ r: Number(r), g: Number(g), b: Number(b), a: 255 });

function parseHex(source: string[]): PaletteColor[] {
  const result: PaletteColor[] = [];
  for (const line of source) {
    if (/^#?[\da-f]+$/i.test(line)) result.push(hexToRgba(line));
    else if (!comment(line)) throw new TypeError("Invalid hex palette entry");
  }
  return result;
}

function parseGpl(source: string[]): PaletteColor[] {
  if (source.shift() !== "GIMP Palette") throw new TypeError("Missing GIMP Palette header");
  const result: PaletteColor[] = [];
  let metadata = true;
  for (const line of source) {
    if (comment(line)) continue;
    if (metadata && line.startsWith("Name:")) continue;
    if (metadata && line.startsWith("Columns:")) {
      const value = line.slice(8).trim();
      if (!/^\d+$/.test(value) || Number(value) > 256)
        throw new TypeError("Invalid GPL column count");
      continue;
    }
    metadata = false;
    const match = /^(\d+)\s+(\d+)\s+(\d+)(?:\s+(.+))?$/.exec(line);
    if (!match) throw new TypeError("Invalid GPL RGB entry");
    const color = rgb(match[1] as string, match[2] as string, match[3] as string);
    const name = match[4]?.trim();
    result.push(name ? { ...color, name } : color);
  }
  return result;
}

function parsePal(source: string[]): PaletteColor[] {
  const content = source.filter((line) => !comment(line));
  if (content.shift() !== "JASC-PAL" || content.shift() !== "0100")
    throw new TypeError("Expected JASC-PAL 0100 header");
  const rawCount = content.shift() ?? "";
  if (!/^\d+$/.test(rawCount)) throw new TypeError("Invalid JASC palette count");
  const count = Number(rawCount);
  if (count < 1 || count > 256 || content.length !== count)
    throw new RangeError("JASC color count does not match its rows");
  return content.map((line) => {
    const match = /^(\d+)\s+(\d+)\s+(\d+)$/.exec(line);
    if (!match) throw new TypeError("Invalid JASC RGB entry");
    return rgb(match[1] as string, match[2] as string, match[3] as string);
  });
}

/** Import assigns caller-provided identity; JSON uses {version:1,colors:[RGBA+name?]}. */
export function importPalette(
  input: string | Uint8Array,
  format: PaletteFormat,
  id: string,
  name: string,
): Palette {
  formatSchema.parse(format);
  let colors: PaletteColor[];
  if (format === "png") colors = decodeStrip(input);
  else {
    const value = text(input);
    if (format === "json")
      colors = payloadSchema.parse(JSON.parse(value.replace(/^\uFEFF/, ""))).colors;
    else {
      const rows = lines(value);
      switch (format) {
        case "hex":
          colors = parseHex(rows);
          break;
        case "gpl":
          colors = parseGpl(rows);
          break;
        case "pal":
          colors = parsePal(rows);
          break;
      }
    }
  }
  return paletteSchema.parse({ id, name, colors });
}

const lineName = (name: string): string => name.replace(/\s+/g, " ").trim();

/** GPL/JASC are RGB-only: export drops alpha; import assigns opaque alpha 255. */
export function exportPalette(palette: Palette, format: PaletteFormat): string | Uint8Array {
  const owned = paletteSchema.parse(palette);
  formatSchema.parse(format);
  const colors = owned.colors;
  switch (format) {
    case "hex":
      return `${colors.map(({ r, g, b, a }) => rgbaToHex({ r, g, b, a }).slice(1)).join("\n")}\n`;
    case "gpl":
      return `GIMP Palette\nName: ${lineName(owned.name)}\nColumns: 0\n#\n${colors.map(({ r, g, b, name }) => `${r} ${g} ${b}${name === undefined ? "" : ` ${lineName(name)}`}`).join("\n")}\n`;
    case "pal":
      return `JASC-PAL\n0100\n${colors.length}\n${colors.map(({ r, g, b }) => `${r} ${g} ${b}`).join("\n")}\n`;
    case "json":
      return `${JSON.stringify({ version: 1, colors })}\n`;
    case "png":
      return encodeStrip(owned.colors);
  }
}
