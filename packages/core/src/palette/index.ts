import { z } from "zod";
import {
  colorDistance,
  hexToRgba,
  hslToRgba,
  rgbaToHsl,
  rgbaToHsv,
  rgbaToOklab,
} from "../color/index.js";
import {
  type Palette,
  type PaletteColor,
  paletteColorSchema,
  paletteSchema,
  type RGBA,
  rgbaSchema,
} from "../model/schemas.js";

export { exportPalette, importPalette, type PaletteFormat } from "./formats.js";

const indexSchema = z.number().int().min(0).max(255);
const operationSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("add"), color: paletteColorSchema }),
  z.strictObject({ type: z.literal("remove"), index: indexSchema }),
  z.strictObject({
    type: z.literal("reorder"),
    order: z
      .array(indexSchema)
      .min(1)
      .max(256)
      .refine((order) => new Set(order).size === order.length, "Order must contain unique indices"),
  }),
  z.strictObject({
    type: z.literal("rename"),
    index: indexSchema,
    name: paletteColorSchema.shape.name.unwrap(),
  }),
  z.strictObject({ type: z.literal("set"), index: indexSchema, color: paletteColorSchema }),
  z.strictObject({ type: z.literal("merge") }),
  z.strictObject({ type: z.literal("sort"), by: z.enum(["hue", "lightness"]) }),
]);
export type PaletteOperation = z.infer<typeof operationSchema>;
export type RampOptions = {
  shadowHue?: number;
  highlightHue?: number;
  hueShift?: number;
  minLightness?: number;
  maxLightness?: number;
};
const rampOptionsSchema = z.strictObject({
  shadowHue: z.number().min(0).lt(360).optional(),
  highlightHue: z.number().min(0).lt(360).optional(),
  hueShift: z.number().min(0).max(1).optional(),
  minLightness: z.number().min(0).max(1).optional(),
  maxLightness: z.number().min(0).max(1).optional(),
});

function plain(input: unknown): void {
  if (
    typeof input !== "object" ||
    input === null ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) ||
    Reflect.ownKeys(input).some(
      (key) =>
        typeof key !== "string" ||
        !Object.hasOwn(Object.getOwnPropertyDescriptor(input, key) ?? {}, "value"),
    )
  )
    throw new TypeError("Expected plain palette operation");
}

export function validatePaletteOperation(input: unknown): PaletteOperation {
  plain(input);
  if (Object.hasOwn(input as object, "color")) plain((input as { color: unknown }).color);
  return operationSchema.parse(input);
}

// Palette colors may carry a label; strict RGBA conversion functions must receive only channels.
const rgba = ({ r, g, b, a }: PaletteColor): RGBA => ({ r, g, b, a });

function nearest(colors: PaletteColor[], color: RGBA): number {
  let best = 0;
  let distance = Number.POSITIVE_INFINITY;
  for (const [index, entry] of colors.entries()) {
    const candidate = colorDistance(rgba(entry), color);
    if (candidate < distance) {
      best = index;
      distance = candidate;
    }
  }
  return best;
}

export function findNearestColor(palette: Palette, color: RGBA): number {
  const owned = paletteSchema.parse(palette);
  return nearest(owned.colors, rgbaSchema.parse(color));
}

/** Pure helper; document commands additionally enforce referenced transparency and locks. */
export function editPalette(
  palette: Palette,
  input: PaletteOperation,
): { palette: Palette; remap: number[] } {
  const owned = paletteSchema.parse(palette);
  const operation = validatePaletteOperation(input);
  const colors = owned.colors;
  let remap = colors.map((_, index) => index);
  switch (operation.type) {
    case "add":
      if (colors.length === 256) throw new RangeError("Palette cannot exceed 256 colors");
      colors.push(operation.color);
      break;
    case "remove": {
      if (colors.length === 1) throw new RangeError("Cannot remove the final palette color");
      const removed = colors[operation.index];
      if (!removed) throw new RangeError("Palette index does not exist");
      colors.splice(operation.index, 1);
      const replacement = nearest(colors, rgba(removed));
      remap = remap.map((index) =>
        index === operation.index ? replacement : index > operation.index ? index - 1 : index,
      );
      break;
    }
    case "reorder": {
      if (
        operation.order.length !== colors.length ||
        operation.order.some((index) => index >= colors.length)
      )
        throw new RangeError("Order must be an exact palette permutation");
      const reordered = operation.order.map((index, next) => {
        remap[index] = next;
        return colors[index] as PaletteColor;
      });
      owned.colors = reordered;
      break;
    }
    case "rename":
    case "set": {
      const color = colors[operation.index];
      if (!color) throw new RangeError("Palette index does not exist");
      colors[operation.index] =
        operation.type === "set" ? operation.color : { ...color, name: operation.name };
      break;
    }
    case "merge": {
      const merged: PaletteColor[] = [];
      const seen = new Map<string, number>();
      remap = colors.map((color) => {
        const key = `${color.r},${color.g},${color.b},${color.a}`;
        const previous = seen.get(key);
        if (previous !== undefined) return previous;
        const index = merged.length;
        seen.set(key, index);
        merged.push(color);
        return index;
      });
      owned.colors = merged;
      break;
    }
    case "sort": {
      const sorted = colors.map((color, index) => ({
        color,
        index,
        key: operation.by === "hue" ? rgbaToHsv(rgba(color)).h : rgbaToOklab(rgba(color)).l,
      }));
      const first = sorted.shift();
      sorted.sort((a, b) => a.key - b.key || a.index - b.index);
      if (first) sorted.unshift(first);
      owned.colors = sorted.map(({ color, index }, next) => {
        remap[index] = next;
        return color;
      });
      break;
    }
  }
  return { palette: owned, remap };
}

/** HSL lightness spans the endpoints; hue follows the shortest arc to each endpoint. */
export function generateRamp(base: RGBA, count: number, options: RampOptions = {}): RGBA[] {
  const color = rgbaSchema.parse(base);
  z.number().int().min(1).max(256).parse(count);
  const settings = rampOptionsSchema.parse(options);
  const min = settings.minLightness ?? 0.1;
  const max = settings.maxLightness ?? 0.95;
  if (min > max) throw new RangeError("Ramp lightness endpoints must be ascending");
  if (count === 1) return [color];
  const hsl = rgbaToHsl(color);
  const shift = settings.hueShift ?? 0.25;
  return Array.from({ length: count }, (_, index) => {
    const t = index / (count - 1);
    const target = t < 0.5 ? (settings.shadowHue ?? 240) : (settings.highlightHue ?? 50);
    const delta = ((target - hsl.h + 540) % 360) - 180;
    const h = (((hsl.h + delta * Math.abs(2 * t - 1) * shift) % 360) + 360) % 360;
    return hslToRgba({ ...hsl, h, l: min + (max - min) * t });
  });
}

/** Five small original sets authored for Dottery; no external palette assets. */
export function starterPalettes(): Palette[] {
  const sets = [
    {
      id: "dottery-ember",
      name: "Ember Orchard",
      hex: [
        "00000000",
        "211b30",
        "563443",
        "a24c48",
        "e48356",
        "f5c37b",
        "fff0c2",
        "73824e",
        "384b47",
      ],
    },
    {
      id: "dottery-tide",
      name: "Quiet Tide",
      hex: [
        "00000000",
        "16283c",
        "24566a",
        "318e99",
        "78c4bc",
        "d1e7cf",
        "f5d9a1",
        "bc866e",
        "694e64",
      ],
    },
    {
      id: "dottery-moss",
      name: "Moss Lantern",
      hex: [
        "00000000",
        "202d26",
        "3b4d36",
        "647a42",
        "a1ad63",
        "e0d890",
        "f7edca",
        "9c674b",
        "573b3b",
      ],
    },
    {
      id: "dottery-violet",
      name: "Violet Rooftops",
      hex: [
        "00000000",
        "251e3e",
        "4f3b6d",
        "81639b",
        "bd91bc",
        "ecc3ce",
        "ffe4c1",
        "c78b70",
        "5d778a",
      ],
    },
    {
      id: "dottery-graphite",
      name: "Graphite Signal",
      hex: [
        "00000000",
        "171d25",
        "394451",
        "647382",
        "9aa8b2",
        "d8dedb",
        "fff3dc",
        "ee9958",
        "6cb8ad",
      ],
    },
  ];
  return sets.map(({ id, name, hex }) => ({ id, name, colors: hex.map(hexToRgba) }));
}
