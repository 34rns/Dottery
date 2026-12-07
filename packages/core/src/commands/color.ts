import { adjustBuffer, indexedToRgba, remapIndexed, rgbaToIndexed } from "../image/index.js";
import {
  celKey,
  type Palette,
  type PixelBuffer,
  type Project,
  type RGBA,
  type Sprite,
} from "../model/schemas.js";
import { editPalette, findNearestColor } from "../palette/index.js";
import { equal, type PixelColor, read, write } from "../raster/internal.js";
import { selectionContains } from "../selection/index.js";
import { decodeSpriteSelection } from "./drawing.js";
import type {
  LeafCommandData,
  PixelColorCommandData,
  StructuralColorCommandData,
} from "./schemas.js";
import { isLocked, resolveTarget } from "./target.js";

export function isStructuralColorCommand(
  command: LeafCommandData,
): command is StructuralColorCommandData {
  return (
    command.type === "EditPalette" ||
    command.type === "SetPalette" ||
    command.type === "ConvertColorMode" ||
    command.type === "RemapPalette"
  );
}

function getPalette(project: Project, id: string): Palette {
  const palette = project.palettes.find((palette) => palette.id === id);
  if (!palette) throw new Error("Palette does not exist");
  return palette;
}

function getSprite(project: Project, id: string): Sprite {
  const sprite = project.sprites.find((sprite) => sprite.id === id);
  if (!sprite) throw new Error("Sprite does not exist");
  return sprite;
}

function rgba({ r, g, b, a }: RGBA): RGBA {
  return { r, g, b, a };
}

function transparentZero(palette: Palette): void {
  if (palette.colors[0]?.a !== 0) throw new Error("Indexed palette entry zero must be transparent");
}

function validateMap(map: readonly number[], oldPalette: Palette, palette: Palette): void {
  transparentZero(palette);
  if (
    map.length !== oldPalette.colors.length ||
    map[0] !== 0 ||
    map.some((index) => !Number.isInteger(index) || index < 0 || index >= palette.colors.length)
  )
    throw new Error("Indexed map must be complete, in range and preserve transparent zero");
}

/** Visible matching excludes transparent entries, even when alpha distance favors them. */
function automaticMap(
  oldPalette: Palette,
  palette: Palette,
  sprites: Sprite[],
  preferred?: number[],
): number[] {
  transparentZero(palette);
  const used = new Set<number>();
  for (const sprite of sprites) {
    for (const cel of sprite.cels)
      if (!cel.linkedTo) for (const index of cel.buffer.data) used.add(index);
    for (const map of sprite.tilemaps ?? [])
      for (const tile of map.tiles) for (const index of tile.data) used.add(index);
  }
  const visible = palette.colors.flatMap((color, index) =>
    index !== 0 && color.a > 0 ? [{ color, index }] : [],
  );
  return oldPalette.colors.map((color, index) => {
    if (index === 0) return 0;
    const candidate = preferred?.[index] ?? findNearestColor(palette, rgba(color));
    if (
      color.a === 0 ||
      !used.has(index) ||
      (candidate !== 0 && (palette.colors[candidate]?.a ?? 0) > 0)
    )
      return candidate;
    if (visible.length === 0)
      throw new Error("No visible palette entry for used positive-alpha color");
    const nearest = findNearestColor(
      { ...palette, colors: visible.map(({ color }) => color) },
      rgba(color),
    );
    return (visible[nearest] as { index: number }).index;
  });
}

/** Convert each owner once, then restore every link to the owner's exact buffer. */
function mapOwners(
  sprite: Sprite,
  transform: (buffer: PixelBuffer, layerId: string, frameIndex: number) => PixelBuffer,
): void {
  const owners = new Map<string, PixelBuffer>();
  for (const cel of sprite.cels)
    if (!cel.linkedTo) {
      cel.buffer = transform(cel.buffer, cel.layerId, cel.frameIndex);
      owners.set(celKey(cel), cel.buffer);
    }
  for (const cel of sprite.cels)
    if (cel.linkedTo) {
      const buffer = owners.get(celKey(cel.linkedTo));
      if (!buffer) throw new Error("Linked owner does not exist");
      cel.buffer = buffer;
    }
  for (const map of sprite.tilemaps ?? [])
    map.tiles = map.tiles.map((tile) => transform(tile, map.layerId, -1));
}

function requireWritableOwner(
  project: Project,
  sprite: Sprite,
  layerId: string,
  frameIndex: number,
): void {
  if (frameIndex >= 0) resolveTarget(project, { spriteId: sprite.id, layerId, frameIndex });
  else if (isLocked(sprite, layerId)) throw new Error("Tilemap layer is locked");
}

function remapSprite(
  project: Project,
  sprite: Sprite,
  oldPalette: Palette,
  palette: Palette,
  map?: number[],
): void {
  if (map) validateMap(map, oldPalette, palette);
  else transparentZero(palette);
  mapOwners(sprite, (buffer, layerId, frameIndex) => {
    if (buffer.colorMode !== "indexed")
      throw new Error("Palette remapping requires indexed buffers");
    const changed = buffer.data.some((index) => {
      const destination = map?.[index] ?? index;
      const oldColor = oldPalette.colors[index];
      const color = palette.colors[destination];
      if (!oldColor || !color) throw new Error("Pixel index exceeds replacement palette");
      // Index zero always resolves to transparent black, independent of palette RGB.
      return index !== destination || (index !== 0 && !equal(oldColor, color));
    });
    if (changed) requireWritableOwner(project, sprite, layerId, frameIndex);
    return map ? remapIndexed(buffer, map) : buffer;
  });
}

export function applyStructuralColorCommand(
  project: Project,
  command: StructuralColorCommandData,
): void {
  switch (command.type) {
    case "EditPalette":
    case "SetPalette": {
      const oldPalette = getPalette(project, command.params.paletteId);
      const users = project.sprites.filter(
        (sprite) => sprite.colorMode === "indexed" && sprite.paletteId === oldPalette.id,
      );
      let palette: Palette;
      let map: number[] | undefined;
      if (command.type === "EditPalette") {
        const edited = editPalette(oldPalette, command.params.operation);
        palette = edited.palette;
        map = users.length ? automaticMap(oldPalette, palette, users, edited.remap) : undefined;
      } else {
        palette = {
          ...oldPalette,
          colors: command.params.colors,
          name: command.params.name ?? oldPalette.name,
        };
        map = command.params.remap;
        if (map) validateMap(map, oldPalette, palette);
      }
      for (const sprite of users) remapSprite(project, sprite, oldPalette, palette, map);
      project.palettes[project.palettes.indexOf(oldPalette)] = palette;
      return;
    }
    case "RemapPalette": {
      const sprite = getSprite(project, command.params.spriteId);
      if (sprite.colorMode !== "indexed")
        throw new Error("RemapPalette requires an indexed sprite");
      const oldPalette = getPalette(project, sprite.paletteId);
      const palette = getPalette(project, command.params.paletteId);
      const map = command.params.map ?? automaticMap(oldPalette, palette, [sprite]);
      remapSprite(project, sprite, oldPalette, palette, map);
      sprite.paletteId = palette.id;
      return;
    }
    case "ConvertColorMode": {
      const sprite = getSprite(project, command.params.spriteId);
      const oldPalette = getPalette(project, sprite.paletteId);
      const palette = getPalette(project, command.params.paletteId ?? sprite.paletteId);
      if (command.params.colorMode === sprite.colorMode) {
        if (sprite.colorMode === "indexed" && palette.id !== oldPalette.id) {
          remapSprite(
            project,
            sprite,
            oldPalette,
            palette,
            automaticMap(oldPalette, palette, [sprite]),
          );
        }
      } else {
        mapOwners(sprite, (buffer, layerId, frameIndex) => {
          requireWritableOwner(project, sprite, layerId, frameIndex);
          return buffer.colorMode === "rgba"
            ? rgbaToIndexed(buffer, palette, { dither: command.params.dither ?? false })
            : indexedToRgba(buffer, oldPalette);
        });
      }
      sprite.colorMode = command.params.colorMode;
      sprite.paletteId = palette.id;
    }
  }
}

export function applyPixelColorCommand(
  command: PixelColorCommandData,
  target: ReturnType<typeof resolveTarget>,
  palette: Palette,
  validateColor: (color: PixelColor) => void,
): Set<number> {
  const { buffer, addressed } = target;
  const selection =
    command.params.selection === undefined
      ? undefined
      : decodeSpriteSelection(command.params.selection, target);
  const changed = new Set<number>();
  let adjusted: PixelBuffer | undefined;
  if (command.type === "ReplaceColor") {
    validateColor(command.params.from);
    validateColor(command.params.to);
  } else {
    const source = buffer.colorMode === "rgba" ? buffer : indexedToRgba(buffer, palette);
    const output = adjustBuffer(source, command.params.operation);
    adjusted = buffer.colorMode === "rgba" ? output : rgbaToIndexed(output, palette);
  }
  for (let index = 0; index < buffer.width * buffer.height; index++) {
    if (
      selection &&
      !selectionContains(
        selection,
        (index % buffer.width) + addressed.x,
        Math.floor(index / buffer.width) + addressed.y,
      )
    )
      continue;
    if (command.type === "ReplaceColor") {
      if (equal(read(buffer, index), command.params.from))
        write(buffer, index, command.params.to, changed);
    } else if (adjusted) write(buffer, index, read(adjusted, index), changed);
  }
  return changed;
}
