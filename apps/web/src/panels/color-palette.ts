import { createPalette, type Palette, type Project, type RGBA, type Sprite } from "@dottery/core";
import { rgbaToHex } from "@dottery/core/color";
import type { CommandData } from "@dottery/core/commands";
import {
  editPalette,
  findNearestColor,
  generateRamp,
  importPalette,
  type PaletteFormat,
  type PaletteOperation,
  type RampOptions,
} from "@dottery/core/palette";

export const plainRgba = ({ r, g, b, a }: RGBA): RGBA => ({ r, g, b, a });

export function recentColors(colors: readonly RGBA[], limit = 12): RGBA[] {
  const seen = new Set<string>();
  return colors
    .filter((color) => {
      const key = rgbaToHex(plainRgba(color));
      if (seen.has(key) || seen.size >= limit) return false;
      seen.add(key);
      return true;
    })
    .map(plainRgba);
}

export function paletteHasIndexedUsers(project: Project, paletteId: string): boolean {
  return project.sprites.some(
    (sprite) => sprite.paletteId === paletteId && sprite.colorMode === "indexed",
  );
}

export function paletteEditCommand(
  palette: Palette,
  operation: PaletteOperation,
  protectZero: boolean,
): CommandData {
  if (
    protectZero &&
    ((operation.type === "remove" && operation.index === 0) ||
      (operation.type === "reorder" && operation.order[0] !== 0) ||
      (operation.type === "set" && operation.index === 0 && operation.color.a !== 0))
  )
    throw new Error("Indexed palette entry zero must stay in place and transparent.");
  editPalette(palette, operation);
  return { type: "EditPalette", params: { paletteId: palette.id, operation } };
}

export function reorderPaletteCommand(
  palette: Palette,
  from: number,
  to: number,
  protectZero: boolean,
): CommandData {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to < 0 ||
    from >= palette.colors.length ||
    to >= palette.colors.length
  )
    throw new RangeError("Choose existing palette entries to reorder.");
  const order = palette.colors.map((_, index) => index);
  order.splice(to, 0, ...order.splice(from, 1));
  return paletteEditCommand(palette, { type: "reorder", order }, protectZero);
}

function reserveZero(palette: Palette): Palette {
  if (palette.colors[0]?.a === 0) return palette;
  if (palette.colors.length === 256)
    throw new Error(
      "Indexed palettes need transparent entry zero. Import at most 255 opaque colors or make the first entry transparent.",
    );
  return createPalette({ ...palette, colors: [{ r: 0, g: 0, b: 0, a: 0 }, ...palette.colors] });
}

/** SetPalette has no automatic nearest map; include every old index for all shared indexed users. */
export function replacementPaletteCommand(
  project: Project,
  palette: Palette,
  incoming: Palette,
): CommandData {
  const indexed = paletteHasIndexedUsers(project, palette.id);
  const owned = createPalette({ ...incoming, id: palette.id });
  const replacement = indexed ? reserveZero(owned) : owned;
  const params = { paletteId: palette.id, name: replacement.name, colors: replacement.colors };
  if (!indexed) return { type: "SetPalette", params };

  const visible = replacement.colors.flatMap((color, index) =>
    index !== 0 && color.a > 0 ? [{ color, index }] : [],
  );
  if (
    visible.length === 0 &&
    project.sprites.some(
      (sprite) =>
        sprite.colorMode === "indexed" &&
        sprite.paletteId === palette.id &&
        sprite.cels.some((cel) =>
          cel.buffer.data.some((index) => index !== 0 && (palette.colors[index]?.a ?? 0) > 0),
        ),
    )
  )
    throw new Error(
      "This palette has no visible colors for the indexed pixels. Add a visible entry before importing.",
    );

  const visiblePalette = visible.length
    ? { ...replacement, colors: visible.map(({ color }) => color) }
    : undefined;
  const remap = palette.colors.map((color, index) => {
    if (index === 0) return 0;
    if (color.a === 0) return findNearestColor(replacement, plainRgba(color));
    if (!visiblePalette) return 0;
    return visible[findNearestColor(visiblePalette, plainRgba(color))]?.index ?? 0;
  });
  return { type: "SetPalette", params: { ...params, remap } };
}

export function rampPaletteCommand(
  palette: Palette,
  base: RGBA,
  count: number,
  options: RampOptions = {},
): CommandData {
  const colors = generateRamp(plainRgba(base), count, options);
  if (palette.colors.length + colors.length > 256)
    throw new RangeError(
      "The ramp would exceed 256 palette colors. Reduce its length or remove entries.",
    );
  // Appending leaves every existing index, including transparent zero, unchanged.
  return {
    type: "SetPalette",
    params: { paletteId: palette.id, colors: [...palette.colors, ...colors] },
  };
}

export function colorModeCommand(
  sprite: Sprite,
  palette: Palette,
  colorMode: Sprite["colorMode"],
): CommandData {
  const convert: CommandData = {
    type: "ConvertColorMode",
    params: { spriteId: sprite.id, colorMode, paletteId: palette.id },
  };
  if (colorMode !== "indexed" || palette.colors[0]?.a === 0) return convert;
  const prepared = reserveZero(palette);
  return {
    type: "Batch",
    params: {
      commands: [
        { type: "SetPalette", params: { paletteId: palette.id, colors: prepared.colors } },
        convert,
      ],
    },
  };
}

export async function readPaletteFile(
  file: Pick<File, "name" | "size" | "text" | "arrayBuffer">,
  format: PaletteFormat,
  palette: Palette,
  isCurrent: () => boolean,
): Promise<Palette | undefined> {
  if (file.size > 64 * 1024) throw new RangeError("Palette files must be 64 KiB or smaller.");
  if (!isCurrent()) return undefined;
  const input = format === "png" ? new Uint8Array(await file.arrayBuffer()) : await file.text();
  if (!isCurrent()) return undefined;
  return importPalette(
    input,
    format,
    palette.id,
    file.name.replace(/\.[^.]+$/, "") || "Imported palette",
  );
}
