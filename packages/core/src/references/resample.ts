import type { RasterImage } from "../formats/png.js";
import type { RefImage } from "../model/reference.js";
import type { RgbaBuffer } from "../model/schemas.js";
import { roundRatio } from "../raster/internal.js";

type SampleSource = RasterImage & { offsetAt(x: number, y: number): number };
export type ResampleMethod = "nearest" | "box" | "median";

/** Sample a clockwise quarter turn followed by horizontal/vertical flips in display axes. */
export function orientReference(image: RasterImage, transform?: RefImage): SampleSource {
  const rotation = transform?.rotation ?? 0;
  const swaps = rotation === 90 || rotation === 270;
  const width = swaps ? image.height : image.width;
  const height = swaps ? image.width : image.height;
  return {
    width,
    height,
    data: image.data,
    offsetAt(x, y) {
      const u = transform?.flipH ? width - 1 - x : x;
      const v = transform?.flipV ? height - 1 - y : y;
      switch (rotation) {
        case 0:
          return 4 * (v * image.width + u);
        case 90:
          return 4 * ((image.height - 1 - u) * image.width + v);
        case 180:
          return 4 * ((image.height - 1 - v) * image.width + image.width - 1 - u);
        case 270:
          return 4 * (u * image.width + image.width - 1 - v);
      }
    },
  };
}

class WeightedMedian {
  // The largest footprint weighs 16,777,216 * 255, fitting an unsigned 32-bit bin.
  private readonly weights = new Uint32Array(256);
  private readonly values: number[] = [];

  add(value: number, weight: number): void {
    const previous = this.weights[value] as number;
    if (previous === 0) this.values.push(value);
    this.weights[value] = previous + weight;
  }

  take(total: number): number {
    this.values.sort((a, b) => a - b);
    let result = 0;
    for (const [index, value] of this.values.entries()) {
      total -= 2 * (this.weights[value] as number);
      if (total <= 0) {
        // An exact half-count falls between two bins; average and round half up.
        result = total === 0 ? roundRatio(value + (this.values[index + 1] as number), 2) : value;
        break;
      }
    }
    for (const value of this.values) this.weights[value] = 0;
    this.values.length = 0;
    return result;
  }
}

function copyPixel(source: SampleSource, from: number, data: Uint8ClampedArray, to: number): void {
  for (let channel = 0; channel < 4; channel++)
    data[to + channel] = source.data[from + channel] as number;
}

/** Scale each footprint axis by its target length to keep overlap weights integral.
 * Alpha measures coverage; RGB excludes hidden color and weights partial alpha.
 * Zero-alpha output is transparent black.
 */
function sampleAreas(
  source: SampleSource,
  { width, height, data }: RgbaBuffer,
  method: "box" | "median",
): void {
  const median =
    method === "median"
      ? {
          r: new WeightedMedian(),
          g: new WeightedMedian(),
          b: new WeightedMedian(),
          a: new WeightedMedian(),
        }
      : undefined;
  const area = source.width * source.height;
  for (let y = 0; y < height; y++) {
    const top = y * source.height;
    const bottom = top + source.height;
    const firstY = Math.floor(top / height);
    const endY = Math.ceil(bottom / height);
    for (let x = 0; x < width; x++) {
      const left = x * source.width;
      const right = left + source.width;
      const firstX = Math.floor(left / width);
      const endX = Math.ceil(right / width);
      const to = 4 * (y * width + x);
      if (firstX + 1 === endX && firstY + 1 === endY) {
        const from = source.offsetAt(firstX, firstY);
        if (source.data[from + 3] !== 0) copyPixel(source, from, data, to);
        continue;
      }
      let reds = 0;
      let greens = 0;
      let blues = 0;
      let alphaWeight = 0;
      for (let sy = firstY; sy < endY; sy++) {
        const rows = Math.min(bottom, (sy + 1) * height) - Math.max(top, sy * height);
        for (let sx = firstX; sx < endX; sx++) {
          const columns = Math.min(right, (sx + 1) * width) - Math.max(left, sx * width);
          const coverage = rows * columns;
          const from = source.offsetAt(sx, sy);
          const alpha = source.data[from + 3] as number;
          const weight = alpha * coverage;
          median?.a.add(alpha, coverage);
          if (weight === 0) continue;
          alphaWeight += weight;
          const r = source.data[from] as number;
          const g = source.data[from + 1] as number;
          const b = source.data[from + 2] as number;
          if (median) {
            median.r.add(r, weight);
            median.g.add(g, weight);
            median.b.add(b, weight);
          } else {
            reds += r * weight;
            greens += g * weight;
            blues += b * weight;
          }
        }
      }
      const a = median ? median.a.take(area) : roundRatio(alphaWeight, area);
      if (median) {
        reds = median.r.take(alphaWeight);
        greens = median.g.take(alphaWeight);
        blues = median.b.take(alphaWeight);
      }
      if (a === 0) continue;
      data[to] = median ? reds : roundRatio(reds, alphaWeight);
      data[to + 1] = median ? greens : roundRatio(greens, alphaWeight);
      data[to + 2] = median ? blues : roundRatio(blues, alphaWeight);
      data[to + 3] = a;
    }
  }
}

export function resampleReference(
  source: SampleSource,
  width: number,
  height: number,
  method: ResampleMethod,
): RgbaBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  const result: RgbaBuffer = { colorMode: "rgba", width, height, data };
  if (method === "nearest") {
    for (let y = 0; y < height; y++) {
      const sy = Math.floor(((2 * y + 1) * source.height) / (2 * height));
      for (let x = 0; x < width; x++) {
        // Nearest takes the source cell containing the target center; ties go right/down.
        const sx = Math.floor(((2 * x + 1) * source.width) / (2 * width));
        copyPixel(source, source.offsetAt(sx, sy), data, 4 * (y * width + x));
      }
    }
  } else sampleAreas(source, result, method);
  return result;
}
