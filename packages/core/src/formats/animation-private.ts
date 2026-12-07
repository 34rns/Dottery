import * as gifenc from "gifenc";
import type { RasterImage } from "./png.js";

// Bundlers select gifenc's ESM entry; native Node exposes its CommonJS object as default.
const codec = typeof gifenc.GIFEncoder === "function" ? gifenc : gifenc.default;
export const { GIFEncoder } = codec;
const { applyPalette, quantize } = codec;

/** Exact RGB first; the fallback has at most 4096 histogram bins, independent of image size. */
export function gifPixels(
  image: RasterImage,
  threshold: number,
  maxColors: number,
  transparent: boolean,
): { palette: number[][]; indices: Uint8Array } {
  const { data } = image;
  const reserved = transparent ? 1 : 0;
  const capacity = maxColors - reserved;
  const colors = new Map<number, number>();
  const palette = transparent ? [[0, 0, 0]] : [];
  let visible = 0;
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] as number) <= threshold) continue;
    visible++;
    if (colors.size > capacity) continue;
    const key =
      (data[i] as number) * 65536 + (data[i + 1] as number) * 256 + (data[i + 2] as number);
    if (!colors.has(key)) {
      colors.set(key, palette.length);
      palette.push([data[i] as number, data[i + 1] as number, data[i + 2] as number]);
    }
  }
  if (visible && capacity < 1)
    throw new Error("GIF maxColors cannot represent visible color and transparency");
  const indices = new Uint8Array(image.width * image.height);
  if (colors.size <= capacity) {
    for (let i = 0; i < indices.length; i++) {
      const offset = i * 4;
      if ((data[offset + 3] as number) <= threshold) continue;
      const key =
        (data[offset] as number) * 65536 +
        (data[offset + 1] as number) * 256 +
        (data[offset + 2] as number);
      indices[i] = colors.get(key) as number;
    }
    return { palette, indices };
  }
  // Exclude transparent pixels from RGB quantization; hidden RGB must not consume its color budget.
  const opaque = new Uint8Array(visible * 4);
  let cursor = 0;
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] as number) <= threshold) continue;
    opaque[cursor++] = data[i] as number;
    opaque[cursor++] = data[i + 1] as number;
    opaque[cursor++] = data[i + 2] as number;
    opaque[cursor++] = 255;
  }
  const reduced = quantize(opaque, capacity, { format: "rgb444" });
  if (!reduced.length || reduced.length > capacity)
    throw new Error("GIF quantizer exceeded palette bounds");
  const mapped = applyPalette(opaque, reduced, "rgb444");
  cursor = 0;
  for (let i = 0; i < indices.length; i++) {
    if ((data[i * 4 + 3] as number) > threshold)
      indices[i] = (mapped[cursor++] as number) + reserved;
  }
  return { palette: transparent ? [[0, 0, 0], ...reduced] : reduced, indices };
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

export function apngDelayCount(durationMs: number): number {
  if (durationMs / gcd(durationMs, 1000) <= 65535) return 1;
  return Math.ceil(Math.floor(durationMs / 1000) / 65535) + (durationMs % 1000 ? 1 : 0);
}

/** Reduced milliseconds fit directly when possible; otherwise hold whole seconds, then remainder. */
export function apngDelays(durationMs: number): { numerator: number; denominator: number }[] {
  const divisor = gcd(durationMs, 1000);
  if (durationMs / divisor <= 65535)
    return [{ numerator: durationMs / divisor, denominator: 1000 / divisor }];
  const seconds = Math.floor(durationMs / 1000);
  const remainder = durationMs % 1000;
  const count = apngDelayCount(durationMs);
  if (count > 4096) throw new Error("APNG split frame count exceeds 4096");
  const result: { numerator: number; denominator: number }[] = [];
  for (let left = seconds; left > 0; left -= 65535)
    result.push({ numerator: Math.min(left, 65535), denominator: 1 });
  if (remainder) {
    const d = gcd(remainder, 1000);
    result.push({ numerator: remainder / d, denominator: 1000 / d });
  }
  return result;
}
