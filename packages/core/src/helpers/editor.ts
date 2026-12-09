import { type CelTarget, type CommandData, serializeBuffer } from "../commands/schemas.js";
import { isLocked, resolveTarget } from "../commands/target.js";
import { indexedToRgba, rgbaToIndexed } from "../image/conversion.js";
import { cloneBuffer } from "../model/clone.js";
import { createLayer, createSprite } from "../model/factories.js";
import {
  type ColorMode,
  type Palette,
  type PixelBuffer,
  type Project,
  paletteSchema,
} from "../model/schemas.js";
import { copyRegion } from "../raster/buffer.js";
import { type Point, plot, type Rect, read, write } from "../raster/internal.js";
import {
  createSelection,
  projectSelection,
  type SelectionMask,
  selectionBounds,
  serializeSelection,
  visitSelectedPixels,
} from "../selection/index.js";
import { type TransformOperation, transformSelectionRegion } from "../transform/index.js";
import { finishPixels, resolveHelperTarget } from "./internal.js";

export type EditorClipboard = {
  bounds: Rect;
  buffer: PixelBuffer;
  membership: SelectionMask;
  palette: Palette;
};

/** Remove unselected pixels from the owned crop while retaining selected transparent bytes. */
export function captureEditorClipboard(
  buffer: PixelBuffer,
  palette: Palette,
  selection?: SelectionMask,
): EditorClipboard {
  const bounds = selection
    ? selectionBounds(selection)
    : { x: 0, y: 0, width: buffer.width, height: buffer.height };
  if (!bounds) throw new Error("Clipboard source selection has no pixels");
  const { width, height } = bounds;
  const membership = selection
    ? projectSelection(selection, width, height, { x: -bounds.x, y: -bounds.y })
    : createSelection(width, height, true);
  const content = copyRegion(buffer, bounds);
  if (!content) throw new Error("Clipboard source is empty");
  if (selection) {
    const stride = content.colorMode === "rgba" ? 4 : 1;
    for (let index = 0; index < width * height; index++)
      if (((membership.data[index >> 3] as number) & (1 << (index & 7))) === 0)
        content.data.fill(0, index * stride, (index + 1) * stride);
  }
  return { bounds, buffer: content, membership, palette: paletteSchema.parse(palette) };
}

function isVisibleRegion(
  bounds: Rect,
  canvas: { width: number; height: number },
  placement: Point,
): boolean {
  const x = bounds.x + placement.x;
  const y = bounds.y + placement.y;
  return x >= 0 && y >= 0 && x + bounds.width <= canvas.width && y + bounds.height <= canvas.height;
}

export function buildCelTransform(
  project: Project,
  target: CelTarget,
  operation: TransformOperation,
  selection: SelectionMask | undefined,
): { command: CommandData; selection?: SelectionMask } {
  const { buffer, addressed, sprite } = resolveTarget(project, target);
  if (!selection) return { command: { type: "Transform", params: { target, operation } } };

  const after = cloneBuffer(buffer);
  const next = createSelection(buffer.width, buffer.height);
  transformSelectionRegion(after, selection, operation, { x: 0, y: 0 }, next);
  const bounds = selectionBounds(selection);
  if (bounds && !isVisibleRegion(bounds, sprite, addressed)) {
    // The sprite-space Transform descriptor cannot represent these off-canvas members.
    // Use the same Transform routine and commit its exact net raw-cel writes.
    return { command: finishPixels(project, target, buffer, after).command, selection: next };
  }
  return {
    command: {
      type: "Transform",
      params: {
        target,
        operation,
        scope: "selection",
        selection: serializeSelection(
          projectSelection(selection, sprite.width, sprite.height, addressed),
        ),
      },
    },
    selection: next,
  };
}

export function buildEditorCut(project: Project, target: CelTarget, clip: EditorClipboard) {
  const { buffer, addressed, sprite } = resolveTarget(project, target);
  const { bounds, membership } = clip;
  const all = createSelection(membership.width, membership.height, true);
  if (membership.data.every((byte, index) => byte === all.data[index])) {
    return { type: "ClearRegion", params: { target, rect: bounds } } satisfies CommandData;
  }
  if (isVisibleRegion(bounds, sprite, addressed)) {
    const mask = projectSelection(membership, sprite.width, sprite.height, {
      x: addressed.x + bounds.x,
      y: addressed.y + bounds.y,
    });
    return {
      type: "ClearRegion",
      params: { target, rect: bounds, context: { selection: serializeSelection(mask) } },
    } satisfies CommandData;
  }
  const after = cloneBuffer(buffer);
  const zero = buffer.colorMode === "indexed" ? 0 : { r: 0, g: 0, b: 0, a: 0 };
  const changed = new Set<number>();
  visitSelectedPixels(membership, (x, y) => {
    write(after, (bounds.y + y) * buffer.width + bounds.x + x, zero, changed);
  });
  return finishPixels(project, target, buffer, after).command;
}

function clipboardMode(clip: EditorClipboard, mode: ColorMode, palette: Palette): PixelBuffer {
  if (clip.buffer.colorMode === "rgba") {
    return mode === "rgba" ? clip.buffer : rgbaToIndexed(clip.buffer, palette);
  }
  const samePalette =
    mode === "indexed" &&
    clip.palette.colors.every((a, i) => {
      const b = palette.colors[i];
      return b && a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;
    });
  if (samePalette) return clip.buffer;
  const rgba = indexedToRgba(clip.buffer, clip.palette);
  return mode === "rgba" ? rgba : rgbaToIndexed(rgba, palette);
}

export function buildEditorPaste(
  project: Project,
  target: CelTarget,
  clip: EditorClipboard,
  position: Point,
) {
  // Check all sharing layers even if the supplied clip will not change any bytes.
  resolveTarget(project, target);
  const { buffer, palette } = resolveHelperTarget(project, target);
  const source = clipboardMode(clip, buffer.colorMode, palette);
  const after = cloneBuffer(buffer);
  const changed = new Set<number>();
  visitSelectedPixels(clip.membership, (x, y) => {
    plot(after, position.x + x, position.y + y, read(source, y * source.width + x), changed);
  });
  return finishPixels(project, target, buffer, after);
}

/** Create a new destination without borrowing or replacing any existing cel bytes. */
export function buildEditorPasteDestination(
  project: Project,
  anchor: CelTarget,
  clip: EditorClipboard,
  destination: "layer" | "sprite",
  position: Point,
  name?: string,
): { command: CommandData; target: CelTarget; size: { width: number; height: number } } {
  const { sprite, cel, palette } = resolveHelperTarget(project, anchor, { allowMissing: true });
  if (cel) resolveTarget(project, anchor);
  else if (isLocked(sprite, anchor.layerId)) throw new Error("Target layer is locked");
  const source = clipboardMode(clip, sprite.colorMode, palette);
  const layer = createLayer({
    name: (destination === "layer" ? name : undefined) ?? "Pasted layer",
  });
  if (destination === "layer") {
    const size = { width: sprite.width, height: sprite.height };
    const target = { ...anchor, layerId: layer.id };
    const content = copyRegion(source, { ...size, x: -position.x, y: -position.y });
    if (!content) throw new Error("Pasted layer canvas is empty");
    return {
      target,
      size,
      command: {
        type: "Batch",
        params: {
          requireUndo: true,
          commands: [
            { type: "AddLayer", params: { spriteId: sprite.id, layer } },
            { type: "SetCel", params: { target, buffer: serializeBuffer(content), x: 0, y: 0 } },
          ],
        },
      },
    };
  }
  const size = { width: source.width, height: source.height };
  const { tilemaps: _, ...created } = createSprite({
    ...size,
    name: name ?? "Pasted sprite",
    colorMode: sprite.colorMode,
    paletteId: palette.id,
    layers: [layer],
  });
  const target = { spriteId: created.id, layerId: layer.id, frameIndex: 0 };
  const snapshot = {
    ...created,
    cels: [{ layerId: layer.id, frameIndex: 0, x: 0, y: 0, buffer: serializeBuffer(source) }],
  };
  return {
    target,
    size,
    command: {
      type: "Batch",
      params: {
        requireUndo: true,
        commands: [{ type: "AddSprite", params: { sprite: snapshot } }],
      },
    },
  };
}
