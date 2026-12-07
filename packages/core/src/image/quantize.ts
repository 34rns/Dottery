import { oklabToRgba } from "../color/index.js";
import {
  type IndexedBuffer,
  type RGBA,
  type RgbaBuffer,
  rgbaBufferSchema,
} from "../model/schemas.js";
import { integer } from "../raster/internal.js";
import { rgbaToIndexed } from "./conversion.js";
import {
  colorKey,
  type IndexOptions,
  MAX_UNIQUE_COLORS,
  readColor,
  TRANSPARENT,
  type Vector,
  validateIndexOptions,
  vector,
} from "./internal.js";

interface Sample {
  color: RGBA;
  key: number;
  value: Vector;
  weight: number;
  order: number;
}
interface Box {
  samples: Sample[];
  weight: number;
  channel: number;
  span: number;
  order: number;
}

function histogram(buffer: RgbaBuffer): Sample[] {
  const samples = new Map<number, Sample>();
  for (let offset = 0; offset < buffer.data.length; offset += 4) {
    if (buffer.data[offset + 3] === 0) continue;
    const color = readColor(buffer, offset);
    const key = colorKey(color);
    const sample = samples.get(key);
    if (sample) sample.weight++;
    else {
      if (samples.size === MAX_UNIQUE_COLORS)
        throw new RangeError("Quantization exceeds 65,536 unique visible colors");
      samples.set(key, { color, key, value: vector(color), weight: 1, order: samples.size });
    }
  }
  return [...samples.values()];
}

function makeBox(samples: Sample[], order: number): Box {
  let weight = 0;
  const low = [Infinity, Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity, -Infinity];
  for (const sample of samples) {
    weight += sample.weight;
    for (let c = 0; c < 4; c++) {
      low[c] = Math.min(low[c] as number, sample.value[c] as number);
      high[c] = Math.max(high[c] as number, sample.value[c] as number);
    }
  }
  let channel = 0;
  let span = -1;
  for (let c = 0; c < 4; c++) {
    const range = (high[c] as number) - (low[c] as number);
    if (range > span) {
      span = range;
      channel = c;
    }
  }
  return { samples, weight, channel, span, order };
}

function medianCut(samples: Sample[], count: number): RGBA[] {
  if (samples.length <= count) return samples.map((sample) => ({ ...sample.color }));
  const boxes = [makeBox(samples, 0)];
  let birth = 1;
  while (boxes.length < count) {
    let chosen = -1;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i] as Box;
      const best = boxes[chosen];
      if (
        box.samples.length > 1 &&
        (!best ||
          box.span > best.span ||
          (box.span === best.span &&
            (box.weight > best.weight || (box.weight === best.weight && box.order < best.order))))
      )
        chosen = i;
    }
    const box = boxes[chosen] as Box;
    box.samples.sort(
      (a, b) =>
        (a.value[box.channel] as number) - (b.value[box.channel] as number) || a.order - b.order,
    );
    let accumulated = 0;
    let split = 0;
    do {
      accumulated += (box.samples[split] as Sample).weight;
      split++;
    } while (split < box.samples.length - 1 && accumulated < box.weight / 2);
    boxes.splice(
      chosen,
      1,
      makeBox(box.samples.slice(0, split), box.order),
      makeBox(box.samples.slice(split), birth++),
    );
  }
  const originalKeys = new Set(samples.map((sample) => sample.key));
  const used = new Set<number>();
  return boxes.map((box) => {
    const mean: Vector = [0, 0, 0, 0];
    for (const sample of box.samples)
      for (let c = 0; c < 4; c++)
        mean[c] = (mean[c] as number) + (sample.value[c] as number) * sample.weight;
    // Divide once; summing normalized fractions can exceed 1 for fully opaque samples.
    let color = oklabToRgba({
      l: Math.max(0, Math.min(1, mean[0] / box.weight)),
      a: Math.max(-0.5, Math.min(0.5, mean[1] / box.weight)),
      b: Math.max(-0.5, Math.min(0.5, mean[2] / box.weight)),
      alpha: Math.max(0, Math.min(1, mean[3] / box.weight)),
    });
    let key = colorKey(color);
    // Rounding may collapse centroids. A first-seen sample in its own disjoint box preserves count.
    if (
      used.has(key) ||
      (originalKeys.has(key) && !box.samples.some((sample) => sample.key === key))
    ) {
      color = {
        ...box.samples.reduce((first, sample) => (sample.order < first.order ? sample : first))
          .color,
      };
      key = colorKey(color);
    }
    used.add(key);
    return color;
  });
}

export function quantize(
  buffer: RgbaBuffer,
  count: number,
  options?: IndexOptions,
): { buffer: IndexedBuffer; colors: RGBA[] } {
  rgbaBufferSchema.parse(buffer);
  integer(count, "color count", 1, 256);
  validateIndexOptions(options);
  const samples = histogram(buffer);
  if (samples.length > 0 && count === 1)
    throw new RangeError("A visible image requires at least two colors including transparent zero");
  const colors = [{ ...TRANSPARENT }, ...(samples.length ? medianCut(samples, count - 1) : [])];
  return {
    buffer: rgbaToIndexed(buffer, { id: "quantized", name: "Quantized", colors }, options),
    colors,
  };
}

export function extractPalette(buffer: RgbaBuffer, maxColors = 256): RGBA[] {
  rgbaBufferSchema.parse(buffer);
  integer(maxColors, "maximum colors", 1, 256);
  const colors: RGBA[] = [{ ...TRANSPARENT }];
  const seen = new Set<number>();
  for (let offset = 0; offset < buffer.data.length; offset += 4) {
    if (buffer.data[offset + 3] === 0) continue;
    const color = readColor(buffer, offset);
    const key = colorKey(color);
    if (seen.has(key)) continue;
    if (colors.length === maxColors) return quantize(buffer, maxColors).colors;
    colors.push(color);
    seen.add(key);
  }
  return colors;
}
