import type { BlendMode, PixelBuffer, RGBA } from "../model/schemas.js";
import { compositeUnchecked } from "../raster/blend.js";
import { copyRegion } from "../raster/buffer.js";
import { visitFloodPixels } from "../raster/fill.js";
import { ellipseSamples, rectangleSamples } from "../raster/geometry.js";
import { type PixelColor, read, rect, write } from "../raster/internal.js";
import { covered } from "../raster/pattern.js";
import { visitLineSamples } from "../raster/stroke.js";
import {
  deserializeSelection,
  type SelectionMask,
  type SerializedSelection,
  selectionContains,
} from "../selection/index.js";
import { prepareDrawingMapper } from "../symmetry/index.js";
import { type DrawingContext, decodeBuffer, type LeafCommandData } from "./schemas.js";
import type { resolveTarget } from "./target.js";

// This budgets source candidates times orbit size, including samples rejected by selection/clipping.
export const MAX_MAPPED_WORK = 16_777_216;
type DrawingCommand = Exclude<LeafCommandData, { type: "Transform" }>;
type Target = ReturnType<typeof resolveTarget>;

export function decodeSpriteSelection(input: SerializedSelection, target: Target): SelectionMask {
  const selection = deserializeSelection(input);
  if (selection.width !== target.sprite.width || selection.height !== target.sprite.height)
    throw new RangeError("Selection dimensions must match the sprite");
  return selection;
}

export function hasDrawingContext(context?: DrawingContext): boolean {
  return (
    context?.selection !== undefined ||
    (context?.symmetry !== undefined && context.symmetry.mode !== "none") ||
    (context?.tile !== undefined && context.tile !== "none")
  );
}

/** All source geometry is local to the addressed cel, before owner canonicalization. */
export function drawWithContext(
  command: DrawingCommand,
  target: Target,
  validateColor: (color: PixelColor) => void,
  sourceBuffer: (buffer: PixelBuffer) => PixelBuffer,
  reserve: (work: number) => void,
): Set<number> {
  const { buffer, sprite, addressed } = target;
  const context = command.params.context ?? {};
  const selection =
    context.selection === undefined ? undefined : decodeSpriteSelection(context.selection, target);
  const symmetry = context.symmetry;
  const orbit =
    symmetry?.mode === "radial"
      ? symmetry.count
      : symmetry?.mode === "both"
        ? 4
        : symmetry && symmetry.mode !== "none"
          ? 2
          : 1;
  const changed = new Set<number>();
  const mapPoint = prepareDrawingMapper(sprite.width, sprite.height, symmetry, context.tile);
  const emit = (
    x: number,
    y: number,
    color: PixelColor,
    composite = false,
    mode: BlendMode = "normal",
    opacity = 255,
  ) => {
    for (const destination of mapPoint({ x: x + addressed.x, y: y + addressed.y })) {
      if (selection && !selectionContains(selection, destination.x, destination.y)) continue;
      const localX = destination.x - addressed.x;
      const localY = destination.y - addressed.y;
      if (localX < 0 || localY < 0 || localX >= buffer.width || localY >= buffer.height) continue;
      const index = localY * buffer.width + localX;
      if (!composite) write(buffer, index, color, changed);
      else if (typeof color === "number") {
        if (color !== 0) write(buffer, index, color, changed);
      } else
        write(
          buffer,
          index,
          compositeUnchecked(read(buffer, index) as RGBA, color, mode, opacity),
          changed,
        );
    }
  };
  switch (command.type) {
    case "SetPixels":
      reserve(command.params.pixels.length * orbit);
      for (const pixel of command.params.pixels) {
        validateColor(pixel.color);
        emit(pixel.x, pixel.y, pixel.color);
      }
      break;
    case "DrawLine": {
      const { from, to, color, options } = command.params;
      validateColor(color);
      const brush = options?.brush;
      const preparedBrush =
        brush?.kind === "custom"
          ? { kind: "custom" as const, buffer: sourceBuffer(decodeBuffer(brush.buffer)) }
          : brush;
      const width =
        preparedBrush?.kind === "custom" ? preparedBrush.buffer.width : (preparedBrush?.size ?? 1);
      const height =
        preparedBrush?.kind === "custom" ? preparedBrush.buffer.height : (preparedBrush?.size ?? 1);
      reserve(
        (Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) + 1) * width * height * orbit,
      );
      visitLineSamples(
        buffer,
        from,
        to,
        color,
        { brush: preparedBrush, mask: options?.mask },
        orbit,
        emit,
      );
      break;
    }
    case "DrawRect":
    case "DrawEllipse": {
      const { color, options } = command.params;
      validateColor(color);
      const bounds = rect(command.params.rect, true);
      reserve(
        (command.type === "DrawEllipse" && !options?.filled
          ? 4 * (bounds.width + bounds.height)
          : bounds.width * bounds.height) * orbit,
      );
      (command.type === "DrawRect" ? rectangleSamples : ellipseSamples)(
        bounds,
        options?.filled ?? false,
        (x, y) => emit(x, y, color),
      );
      break;
    }
    case "ClearRegion": {
      const bounds = rect(command.params.rect);
      reserve(bounds.width * bounds.height * orbit);
      const zero = buffer.colorMode === "indexed" ? 0 : { r: 0, g: 0, b: 0, a: 0 };
      rectangleSamples(bounds, true, (x, y) => {
        if (covered(command.params.mask, x, y)) emit(x, y, zero);
      });
      break;
    }
    case "PasteBuffer": {
      const { x, y, options } = command.params;
      const source = sourceBuffer(decodeBuffer(command.params.buffer));
      const mode = options?.mode ?? "normal";
      const opacity = options?.opacity ?? 255;
      if (source.colorMode === "indexed" && (mode !== "normal" || opacity !== 255))
        throw new TypeError("Indexed blit requires normal mode and full opacity");
      reserve(source.width * source.height * orbit);
      for (let sy = 0; sy < source.height; sy++)
        for (let sx = 0; sx < source.width; sx++)
          emit(x + sx, y + sy, read(source, sy * source.width + sx), true, mode, opacity);
      break;
    }
    case "FloodFill": {
      const { seed, color, options } = command.params;
      validateColor(color);
      const wrapX = context.tile === "x" || context.tile === "both";
      const wrapY = context.tile === "y" || context.tile === "both";
      if (wrapX || wrapY) {
        // Tile connectivity is over the sprite; zero padding represents absent cel content.
        const source = copyRegion(buffer, {
          x: -addressed.x,
          y: -addressed.y,
          width: sprite.width,
          height: sprite.height,
        });
        if (!source) break;
        reserve(source.width * source.height * orbit);
        visitFloodPixels(
          source,
          { x: seed.x + addressed.x, y: seed.y + addressed.y },
          { contiguous: options?.contiguous, tolerance: options?.tolerance },
          (x, y) => {
            const lx = x - addressed.x;
            const ly = y - addressed.y;
            if (covered(options?.mask, lx, ly)) emit(lx, ly, color);
          },
          wrapX,
          wrapY,
        );
      } else {
        reserve(buffer.width * buffer.height * orbit);
        visitFloodPixels(buffer, seed, options ?? {}, (x, y) => emit(x, y, color));
      }
      break;
    }
  }
  return changed;
}
