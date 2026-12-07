import {
  type IndexedBuffer,
  indexedBufferSchema,
  type Palette,
  type RGBA,
  type RgbaBuffer,
  rgbaBufferSchema,
} from "../model/schemas.js";
import { integer } from "../raster/internal.js";
import {
  colorKey,
  distance,
  guardComparisons,
  type IndexOptions,
  MAX_UNIQUE_COLORS,
  plainColor,
  readColor,
  type Vector,
  validateIndexedPalette,
  validateIndexOptions,
  vector,
} from "./internal.js";

export function rgbaToIndexed(
  buffer: RgbaBuffer,
  palette: Palette,
  options?: IndexOptions,
): IndexedBuffer {
  rgbaBufferSchema.parse(buffer);
  const checked = validateIndexedPalette(palette);
  const dither = validateIndexOptions(options);
  const candidates = checked.colors.flatMap((color, index) =>
    index !== 0 && color.a > 0 ? [{ index, value: vector(plainColor(color)) }] : [],
  );
  let visible = 0;
  const originals = new Map<number, Vector>();
  for (let offset = 0; offset < buffer.data.length; offset += 4) {
    if (buffer.data[offset + 3] === 0) continue;
    visible++;
    const color = readColor(buffer, offset);
    const key = colorKey(color);
    if (!originals.has(key)) {
      if (originals.size === MAX_UNIQUE_COLORS)
        throw new RangeError("Image conversion exceeds 65,536 unique visible colors");
      originals.set(key, vector(color));
    }
  }
  if (visible > 0 && candidates.length === 0)
    throw new RangeError("Visible pixels require a nonzero positive-alpha palette entry");
  guardComparisons(dither ? visible : originals.size, candidates.length);
  const nearest = (value: Vector): number => {
    let best = 0;
    let minimum = Number.POSITIVE_INFINITY;
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (!candidate) continue;
      const delta = distance(value, candidate.value);
      if (delta < minimum) {
        minimum = delta;
        best = i;
      }
    }
    return best;
  };
  const result: IndexedBuffer = {
    colorMode: "indexed",
    width: buffer.width,
    height: buffer.height,
    data: new Uint8Array(buffer.width * buffer.height),
  };
  if (!dither) {
    const cache = new Map<number, number>();
    for (const [key, value] of originals) {
      const candidate = candidates[nearest(value)];
      if (candidate) cache.set(key, candidate.index);
    }
    for (let i = 0; i < result.data.length; i++) {
      if (buffer.data[i * 4 + 3] !== 0)
        result.data[i] = cache.get(colorKey(readColor(buffer, i * 4))) as number;
    }
    return result;
  }

  // Diffuse all four OKLab/alpha components in row-major order, never through transparent pixels.
  // Two padded Float64 rows bound diffusion scratch to (width+2)*4*8*2 bytes.
  let current = new Float64Array((buffer.width + 2) * 4);
  let next = new Float64Array(current.length);
  for (let y = 0; y < buffer.height; y++) {
    for (let x = 0; x < buffer.width; x++) {
      const index = y * buffer.width + x;
      if (buffer.data[index * 4 + 3] === 0) continue;
      const original = originals.get(colorKey(readColor(buffer, index * 4))) as Vector;
      const start = (x + 1) * 4;
      const value = original.map(
        (component, channel) => component + (current[start + channel] as number),
      ) as Vector;
      const chosen = candidates[nearest(value)];
      if (!chosen) throw new RangeError("No visible palette entry");
      result.data[index] = chosen.index;
      for (let channel = 0; channel < 4; channel++) {
        const error = (value[channel] as number) - (chosen.value[channel] as number);
        current[start + 4 + channel] = (current[start + 4 + channel] as number) + (error * 7) / 16;
        next[start - 4 + channel] = (next[start - 4 + channel] as number) + (error * 3) / 16;
        next[start + channel] = (next[start + channel] as number) + (error * 5) / 16;
        next[start + 4 + channel] = (next[start + 4 + channel] as number) + error / 16;
      }
    }
    [current, next] = [next, current];
    next.fill(0);
  }
  return result;
}

export function indexedToRgba(buffer: IndexedBuffer, palette: Palette): RgbaBuffer {
  indexedBufferSchema.parse(buffer);
  const checked = validateIndexedPalette(palette);
  for (const index of buffer.data) {
    if (index >= checked.colors.length)
      throw new RangeError("Pixel index does not exist in palette");
  }
  const result: RgbaBuffer = {
    colorMode: "rgba",
    width: buffer.width,
    height: buffer.height,
    data: new Uint8ClampedArray(buffer.width * buffer.height * 4),
  };
  for (let i = 0; i < buffer.data.length; i++) {
    const index = buffer.data[i] as number;
    if (index === 0) continue;
    const color = checked.colors[index] as RGBA;
    result.data.set([color.r, color.g, color.b, color.a], i * 4);
  }
  return result;
}

export function remapIndexed(buffer: IndexedBuffer, map: readonly number[]): IndexedBuffer {
  indexedBufferSchema.parse(buffer);
  if (!Array.isArray(map) || map.length < 1 || map.length > 256 || map[0] !== 0)
    throw new RangeError("Index map must contain 1..256 byte entries and preserve zero");
  for (const index of map) integer(index, "mapped index", 0, 255);
  for (const index of buffer.data) {
    if (index >= map.length) throw new RangeError("Index map is incomplete for the buffer");
  }
  return { ...buffer, data: Uint8Array.from(buffer.data, (index) => map[index] as number) };
}
