import { z } from "zod";
import { type RGBA, rgbaSchema } from "../model/schemas.js";

export type HSV = { h: number; s: number; v: number; alpha: number };
export type HSL = { h: number; s: number; l: number; alpha: number };
export type OKLab = { l: number; a: number; b: number; alpha: number };

const unit = z.number().min(0).max(1);
const hue = z.number().min(0).lt(360);
const hsvSchema = z.strictObject({ h: hue, s: unit, v: unit, alpha: unit });
const hslSchema = z.strictObject({ h: hue, s: unit, l: unit, alpha: unit });
const labSchema = z.strictObject({
  l: unit,
  a: z.number().min(-0.5).max(0.5),
  b: z.number().min(-0.5).max(0.5),
  alpha: unit,
});
const clamp = (value: number): number => Math.min(1, Math.max(0, value));
// All inverse conversions clip final RGB gamut, then round byte channels half upward.
const byte = (value: number): number => Math.floor(clamp(value) * 255 + 0.5 + Number.EPSILON * 255);

export function rgbaToHex(color: RGBA): string {
  const { r, g, b, a } = rgbaSchema.parse(color);
  return `#${[r, g, b, a].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

export function hexToRgba(hex: string): RGBA {
  if (typeof hex !== "string" || !/^#?(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(hex))
    throw new TypeError("Expected 3, 4, 6, or 8 hexadecimal digits with optional #");
  let value = hex.replace(/^#/, "");
  if (value.length < 5) value = [...value].map((digit) => digit + digit).join("");
  if (value.length === 6) value += "ff";
  return {
    r: Number.parseInt(value.slice(0, 2), 16),
    g: Number.parseInt(value.slice(2, 4), 16),
    b: Number.parseInt(value.slice(4, 6), 16),
    a: Number.parseInt(value.slice(6, 8), 16),
  };
}

function components(color: RGBA) {
  const { r, g, b, a } = rgbaSchema.parse(color);
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  const sector =
    delta === 0
      ? 0
      : max === red
        ? (green - blue) / delta
        : max === green
          ? (blue - red) / delta + 2
          : (red - green) / delta + 4;
  return { h: (((sector * 60) % 360) + 360) % 360, max, min, delta, alpha: a / 255 };
}

export function rgbaToHsv(color: RGBA): HSV {
  const { h, max, delta, alpha } = components(color);
  return { h, s: max === 0 ? 0 : delta / max, v: max, alpha };
}

export function rgbaToHsl(color: RGBA): HSL {
  const { h, max, min, delta, alpha } = components(color);
  const l = (max + min) / 2;
  return { h, s: delta === 0 ? 0 : clamp(delta / (1 - Math.abs(2 * l - 1))), l, alpha };
}

function fromChroma(h: number, chroma: number, offset: number, alpha: number): RGBA {
  const x = chroma * (1 - Math.abs(((h / 60) % 2) - 1));
  const sector = Math.floor(h / 60);
  const channels = [
    [chroma, x, 0],
    [x, chroma, 0],
    [0, chroma, x],
    [0, x, chroma],
    [x, 0, chroma],
    [chroma, 0, x],
  ][sector] as number[];
  return {
    r: byte((channels[0] as number) + offset),
    g: byte((channels[1] as number) + offset),
    b: byte((channels[2] as number) + offset),
    a: byte(alpha),
  };
}

export function hsvToRgba(input: HSV): RGBA {
  const { h, s, v, alpha } = hsvSchema.parse(input);
  return fromChroma(h, v * s, v - v * s, alpha);
}

export function hslToRgba(input: HSL): RGBA {
  const { h, s, l, alpha } = hslSchema.parse(input);
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  return fromChroma(h, chroma, l - chroma / 2, alpha);
}

const linear = (channel: number): number =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
const srgb = (channel: number): number =>
  channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;

/** Björn Ottosson's sRGB/OKLab matrices; L/alpha are 0..1, a/b are -0.5..0.5. */
export function rgbaToOklab(color: RGBA): OKLab {
  const value = rgbaSchema.parse(color);
  const r = linear(value.r / 255);
  const g = linear(value.g / 255);
  const b = linear(value.b / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    l: clamp(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s),
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    alpha: value.a / 255,
  };
}

export function oklabToRgba(input: OKLab): RGBA {
  const value = labSchema.parse(input);
  const l = (value.l + 0.3963377774 * value.a + 0.2158037573 * value.b) ** 3;
  const m = (value.l - 0.1055613458 * value.a - 0.0638541728 * value.b) ** 3;
  const s = (value.l - 0.0894841775 * value.a - 1.291485548 * value.b) ** 3;
  return {
    r: byte(srgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)),
    g: byte(srgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)),
    b: byte(srgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)),
    a: byte(value.alpha),
  };
}

/** Squared Euclidean OKLab plus squared normalized alpha; hidden RGB is black. */
export function colorDistance(a: RGBA, b: RGBA): number {
  const left = rgbaSchema.parse(a);
  const right = rgbaSchema.parse(b);
  const lab = (value: RGBA) => rgbaToOklab(value.a === 0 ? { r: 0, g: 0, b: 0, a: 0 } : value);
  const x = lab(left);
  const y = lab(right);
  return (x.l - y.l) ** 2 + (x.a - y.a) ** 2 + (x.b - y.b) ** 2 + (x.alpha - y.alpha) ** 2;
}
