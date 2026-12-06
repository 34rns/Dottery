import { type BlendMode, blendModeSchema, type PixelBuffer, type RGBA } from "../model/schemas.js";
import {
  clipped,
  integer,
  point,
  read,
  rgba,
  roundRatio,
  validateBuffer,
  validateOptions,
  write,
} from "./internal.js";

export interface BlitOptions {
  mode?: BlendMode;
  opacity?: number;
}

/** Straight-alpha source-over, rounding half upward only at the final byte division.
 * Opacity is a byte; transparent source is a no-op, including hidden destination RGB.
 * Positive exact alpha retains straight RGB even when the final alpha byte rounds to zero.
 */
export function composite(
  destination: RGBA,
  source: RGBA,
  mode: BlendMode = "normal",
  opacity = 255,
): RGBA {
  rgba(destination);
  rgba(source);
  blendModeSchema.parse(mode);
  integer(opacity, "opacity", 0, 255);
  return compositeUnchecked(destination, source, mode, opacity);
}

export function compositeUnchecked(d: RGBA, s: RGBA, mode: BlendMode, opacity: number): RGBA {
  const alpha = s.a * opacity;
  if (alpha === 0) return { ...d };
  if (mode === "erase") {
    const numerator = d.a * (65025 - alpha);
    const a = roundRatio(numerator, 65025);
    return numerator === 0 ? { r: 0, g: 0, b: 0, a: 0 } : { ...d, a };
  }
  const a = alpha * 255 + d.a * (65025 - alpha);
  const outputAlpha = roundRatio(a, 65025);
  const channel = (back: number, front: number) => {
    let blend = front * 255;
    switch (mode) {
      case "multiply":
        blend = back * front;
        break;
      case "screen":
        blend = (back + front) * 255 - back * front;
        break;
      case "overlay":
        blend = back < 128 ? 2 * back * front : 65025 - 2 * (255 - back) * (255 - front);
        break;
      case "add":
        blend = Math.min(255, back + front) * 255;
        break;
      case "subtract":
        blend = Math.max(0, back - front) * 255;
        break;
    }
    return roundRatio(
      front * alpha * (255 - d.a) * 255 + back * d.a * (65025 - alpha) * 255 + blend * alpha * d.a,
      a * 255,
    );
  };
  return { r: channel(d.r, s.r), g: channel(d.g, s.g), b: channel(d.b, s.b), a: outputAlpha };
}

/** RGBA blends source-over. Indexed supports normal/full opacity only, skipping index zero.
 * Source bytes are snapshotted whenever typed-array storage overlaps destination storage.
 */
export function blit(
  destination: PixelBuffer,
  source: PixelBuffer,
  x: number,
  y: number,
  options: BlitOptions = {},
): Set<number> {
  validateBuffer(destination);
  validateBuffer(source);
  point({ x, y });
  validateOptions(options);
  const mode = options.mode === undefined ? "normal" : options.mode;
  const opacity = options.opacity === undefined ? 255 : options.opacity;
  blendModeSchema.parse(mode);
  integer(opacity, "opacity", 0, 255);
  if (source.colorMode !== destination.colorMode)
    throw new TypeError("Blit color modes must match");
  if (source.colorMode === "indexed" && (mode !== "normal" || opacity !== 255)) {
    throw new TypeError("Indexed blit requires normal mode and full opacity");
  }
  const overlap =
    source.data.buffer === destination.data.buffer &&
    source.data.byteOffset < destination.data.byteOffset + destination.data.byteLength &&
    destination.data.byteOffset < source.data.byteOffset + source.data.byteLength;
  const snapshot: PixelBuffer = overlap
    ? source.colorMode === "rgba"
      ? { ...source, data: source.data.slice() }
      : { ...source, data: source.data.slice() }
    : source;
  const bounds = clipped(destination, { x, y, width: source.width, height: source.height });
  const changed = new Set<number>();
  for (let dy = bounds.y; dy < bounds.y + bounds.height; dy++) {
    for (let dx = bounds.x; dx < bounds.x + bounds.width; dx++) {
      const target = dy * destination.width + dx;
      const color = read(snapshot, (dy - y) * source.width + dx - x);
      if (typeof color === "number") {
        if (color !== 0) write(destination, target, color, changed);
      } else {
        write(
          destination,
          target,
          compositeUnchecked(read(destination, target) as RGBA, color, mode, opacity),
          changed,
        );
      }
    }
  }
  return changed;
}
