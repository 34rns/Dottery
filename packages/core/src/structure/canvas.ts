import { composite, compositeLayers } from "../compositor/index.js";
import { rgbaToIndexed } from "../image/index.js";
import {
  dimensionSchema,
  type Layer,
  type Palette,
  type PixelBuffer,
  type Project,
  type Sprite,
} from "../model/schemas.js";
import { transformBuffer } from "../transform/index.js";
import { findLayer, guardOutput, removeCels, requireNewIds } from "./internal.js";
import type { StructureCommandData } from "./schemas.js";

export type CanvasCommand = Extract<
  StructureCommandData,
  { type: "MergeDown" | "Flatten" | "TrimSprite" | "ResizeCanvas" | "ScaleSprite" }
>;

function paletteFor(project: Project, sprite: Sprite): Palette {
  const palette = project.palettes.find((palette) => palette.id === sprite.paletteId);
  if (!palette) throw new RangeError("Sprite palette missing");
  return palette;
}

function guardFrames(sprite: Sprite): void {
  guardOutput(
    sprite.frames.map(() => ({ width: sprite.width, height: sprite.height, colorMode: "rgba" })),
  );
}

function bake(project: Project, sprite: Sprite, roots?: readonly string[]): PixelBuffer[] {
  guardFrames(sprite);
  const palette = paletteFor(project, sprite);
  return sprite.frames.map(({ index }) => {
    const rgba = roots
      ? compositeLayers(sprite, index, roots, { palette })
      : composite(sprite, index, { palette });
    return sprite.colorMode === "indexed" ? rgbaToIndexed(rgba, palette) : rgba;
  });
}

function installBaked(sprite: Sprite, layerId: string, buffers: PixelBuffer[]): void {
  for (const [frameIndex, buffer] of buffers.entries())
    sprite.cels.push({ layerId, frameIndex, x: 0, y: 0, buffer });
}

function transformPins(sprite: Sprite, dx: number, dy: number, scale = 1): void {
  const guide = sprite.layers.find((layer) => layer.pins !== undefined);
  if (!guide?.pins) return;
  guide.pins = guide.pins.flatMap((pin) => {
    const x = Math.max(0, pin.x * scale + dx);
    const y = Math.max(0, pin.y * scale + dy);
    const right = Math.min(sprite.width, (pin.x + pin.width) * scale + dx);
    const bottom = Math.min(sprite.height, (pin.y + pin.height) * scale + dy);
    return x < right && y < bottom ? [{ ...pin, x, y, width: right - x, height: bottom - y }] : [];
  });
}

function resize(sprite: Sprite, width: number, height: number, dx: number, dy: number): void {
  for (const cel of sprite.cels) {
    if (!Number.isSafeInteger(cel.x + dx) || !Number.isSafeInteger(cel.y + dy))
      throw new RangeError("Cel offset exceeds safe integer range");
  }
  for (const cel of sprite.cels) {
    cel.x += dx;
    cel.y += dy;
  }
  sprite.width = width;
  sprite.height = height;
  transformPins(sprite, dx, dy);
}

export function applyCanvasCommand(project: Project, sprite: Sprite, command: CanvasCommand): void {
  if (sprite.tilemaps?.length && command.type !== "MergeDown")
    throw new Error(`${command.type} is not supported for sprites with tilemaps`);
  switch (command.type) {
    case "MergeDown": {
      const upper = findLayer(sprite, command.params.layerId);
      const siblings = sprite.layers.filter((layer) => layer.parentId === upper.parentId);
      const lower = siblings[siblings.indexOf(upper) - 1];
      if (upper.type !== "image" || lower?.type !== "image")
        throw new RangeError("MergeDown requires an immediately lower image sibling");
      if (upper.pins !== undefined || lower.pins !== undefined)
        throw new Error("MergeDown cannot include the canvas pin guide");
      if (Boolean(upper.isGuide) !== Boolean(lower.isGuide))
        throw new Error("MergeDown cannot mix guide and artwork layers; keep guides separate");
      const buffers = bake(project, sprite, [lower.id, upper.id]);
      removeCels(
        sprite,
        new Set(sprite.cels.filter((cel) => cel.layerId === lower.id || cel.layerId === upper.id)),
      );
      sprite.layers = sprite.layers.filter((layer) => layer !== upper);
      lower.visible = true;
      lower.opacity = 255;
      lower.blendMode = "normal";
      installBaked(sprite, lower.id, buffers);
      break;
    }
    case "Flatten": {
      const { layerId, name = "Flattened" } = command.params;
      if (sprite.layers.some((layer) => layer.isGuide && layer.pins === undefined))
        throw new Error("Flatten cannot preserve guide separation; remove guide layers first");
      requireNewIds(project, [layerId]);
      const buffers = bake(project, sprite);
      const layer: Layer = {
        id: layerId,
        name,
        type: "image",
        visible: true,
        locked: false,
        opacity: 255,
        blendMode: "normal",
      };
      const pinGuide = sprite.layers.find((candidate) => candidate.pins !== undefined);
      if (pinGuide) delete pinGuide.parentId;
      sprite.layers = pinGuide ? [layer, pinGuide] : [layer];
      sprite.cels = [];
      installBaked(sprite, layerId, buffers);
      break;
    }
    case "TrimSprite": {
      guardFrames(sprite);
      const palette = paletteFor(project, sprite);
      let left = sprite.width;
      let top = sprite.height;
      let right = -1;
      let bottom = -1;
      for (const frame of sprite.frames) {
        const rgba = composite(sprite, frame.index, { palette });
        for (let y = 0; y < sprite.height; y++)
          for (let x = 0; x < sprite.width; x++) {
            if (rgba.data[(y * sprite.width + x) * 4 + 3] === 0) continue;
            left = Math.min(left, x);
            top = Math.min(top, y);
            right = Math.max(right, x);
            bottom = Math.max(bottom, y);
          }
      }
      if (right < 0) resize(sprite, 1, 1, 0, 0);
      else resize(sprite, right - left + 1, bottom - top + 1, -left, -top);
      break;
    }
    case "ResizeCanvas": {
      const { width, height, anchor } = command.params;
      const dx = width - sprite.width;
      const dy = height - sprite.height;
      const x =
        anchor.endsWith("left") || anchor === "left"
          ? 0
          : anchor.endsWith("right") || anchor === "right"
            ? dx
            : Math.floor(dx / 2);
      const y = anchor.startsWith("top")
        ? 0
        : anchor.startsWith("bottom")
          ? dy
          : Math.floor(dy / 2);
      resize(sprite, width, height, x, y);
      break;
    }
    case "ScaleSprite": {
      const { factor } = command.params;
      const width = dimensionSchema.parse(sprite.width * factor);
      const height = dimensionSchema.parse(sprite.height * factor);
      const owners = sprite.cels.filter((cel) => !cel.linkedTo);
      const outputs = owners.map((cel) => ({
        width: dimensionSchema.parse(cel.buffer.width * factor),
        height: dimensionSchema.parse(cel.buffer.height * factor),
        colorMode: cel.buffer.colorMode,
      }));
      guardOutput(outputs);
      for (const cel of sprite.cels)
        if (!Number.isSafeInteger(cel.x * factor) || !Number.isSafeInteger(cel.y * factor))
          throw new RangeError("Scaled cel offsets exceed safe integer range");
      const buffers = new Map(
        owners.map((cel) => [
          cel.buffer.data,
          transformBuffer(cel.buffer, { type: "scale", factor }),
        ]),
      );
      for (const cel of sprite.cels) {
        const scaled = buffers.get(cel.buffer.data);
        if (!scaled) throw new Error("Missing scaled owner buffer");
        cel.buffer = scaled;
        cel.x *= factor;
        cel.y *= factor;
      }
      sprite.width = width;
      sprite.height = height;
      transformPins(sprite, 0, 0, factor);
      break;
    }
  }
}
