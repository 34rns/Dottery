import {
  createCel,
  createFrame,
  createLayer,
  createRgbaBuffer,
  createSprite,
  frameSchema,
  type Layer,
  type Project,
} from "@dottery/core";
import {
  type CelTarget,
  type CommandData,
  type ImportSpriteSheetCommandData,
  MAX_COMMANDS,
  serializeBuffer,
} from "@dottery/core/commands";
import {
  decodePng,
  type RasterImage,
  type SliceOptions,
  serializeRasterImage,
  sliceImage,
} from "@dottery/core/formats";
import { isCelLayer } from "../panels/layers.js";

export const MAX_PNG_FILE_BYTES = 128 * 1024 * 1024;
type ImportFrames = NonNullable<ImportSpriteSheetCommandData["params"]["frames"]>;
export type ImportTarget = {
  project: Project;
  spriteId: string;
  layerId: string | undefined;
  revision: number;
};

export function captureImportTarget(target: ImportTarget) {
  const sprite = target.project.sprites.find((sprite) => sprite.id === target.spriteId);
  return { ...target, sprite, layer: sprite?.layers.find((layer) => layer.id === target.layerId) };
}

export function isImportTargetCurrent(
  captured: ReturnType<typeof captureImportTarget>,
  target: ImportTarget,
): boolean {
  const current = captureImportTarget(target);
  return (
    captured.project === target.project &&
    captured.spriteId === target.spriteId &&
    captured.layerId === target.layerId &&
    captured.revision === target.revision &&
    captured.sprite !== undefined &&
    captured.sprite === current.sprite &&
    captured.layer === current.layer
  );
}

export function frameImportError(
  project: Project,
  spriteId: string,
  layerId: string | undefined,
): string | null {
  const sprite = project.sprites.find((sprite) => sprite.id === spriteId);
  const layer = sprite?.layers.find((layer) => layer.id === layerId);
  if (!sprite || !isCelLayer(layer)) return "Choose an explicit image layer to append frames.";
  const seen = new Set<string>();
  let current: Layer | undefined = layer;
  while (current) {
    if (seen.has(current.id)) return "Layer ancestry is invalid.";
    seen.add(current.id);
    if (current.locked) return "The image layer or its group is locked.";
    if (current.parentId === undefined) break;
    current = sprite.layers.find((entry) => entry.id === current?.parentId);
    if (!current) return "Layer ancestry is invalid.";
  }
  return null;
}

function integer(value: string | undefined, label: string, min = 1, max = 16384): number {
  const number = Number(value);
  if (!value?.trim() || !Number.isSafeInteger(number) || number < min || number > max)
    throw new RangeError(`${label} must be a whole number from ${min} to ${max}.`);
  return number;
}

export function parseSliceOptions(
  mode: SliceOptions["mode"],
  fields: Record<string, string>,
): SliceOptions {
  if (mode === "grid")
    return {
      mode,
      cellWidth: integer(fields.cellWidth, "Cell width"),
      cellHeight: integer(fields.cellHeight, "Cell height"),
      margin: integer(fields.margin, "Margin", 0),
      spacing: integer(fields.spacing, "Spacing", 0),
    };
  if (mode === "rows-cols")
    return {
      mode,
      rows: integer(fields.rows, "Rows"),
      columns: integer(fields.columns, "Columns"),
    };
  const connectivity = integer(fields.connectivity, "Connectivity", 4, 8);
  if (connectivity !== 4 && connectivity !== 8)
    throw new RangeError("Connectivity must be 4 or 8.");
  return { mode, connectivity };
}

export function prepareSlices(image: RasterImage, slicing: SliceOptions) {
  const slices = sliceImage(image, slicing);
  if (!slices.length) throw new RangeError("No slices found. The auto-detected sheet is empty.");
  if (slices.some((slice) => slice.width > 2048 || slice.height > 2048))
    throw new RangeError("Each imported slice must be at most 2048 × 2048 pixels.");
  return slices;
}

export function importSheetAction(
  options: ImportTarget & {
    image: RasterImage;
    slicing: SliceOptions;
    destination: "frames" | "sprites";
    durationMs: number;
    name: string;
    referenceId?: string;
    frames?: ImportFrames;
    requireUndo?: boolean;
  },
): { command: CommandData; label: string; activate: CelTarget } {
  const {
    project,
    spriteId,
    layerId,
    image,
    slicing,
    destination,
    durationMs,
    frames,
    referenceId,
  } = options;
  frameSchema.parse({ index: 0, durationMs });
  const sprite = project.sprites.find((sprite) => sprite.id === spriteId);
  const palette = project.palettes.find((palette) => palette.id === sprite?.paletteId);
  if (!sprite || !palette) throw new Error("The selected sprite or palette no longer exists.");
  const slices = prepareSlices(image, slicing);
  const undoPolicy = options.requireUndo ? { requireUndo: true as const } : {};
  if (destination === "frames") {
    const error = frameImportError(project, spriteId, layerId);
    if (error || layerId === undefined) throw new Error(error ?? "Choose an image layer.");
    if (sprite.frames.length + slices.length > 4096)
      throw new RangeError("Import would exceed 4096 frames.");
    return {
      command: {
        type: "ImportSpriteSheet",
        params: {
          spriteId,
          layerId,
          ...(referenceId === undefined ? { image: serializeRasterImage(image) } : { referenceId }),
          slicing,
          mode: "append",
          durationMs,
          ...(frames ? { frames } : {}),
          ...undoPolicy,
        },
      },
      label: `Import ${slices.length} frames`,
      activate: { spriteId, layerId, frameIndex: sprite.frames.length },
    };
  }
  if (slices.length >= MAX_COMMANDS)
    throw new RangeError(
      `A single import supports at most ${MAX_COMMANDS - 1} separate sprites (Batch limit).`,
    );
  const name =
    options.name
      .replace(/\.png$/i, "")
      .trim()
      .slice(0, 220) || "Imported sprite";
  if (
    frames &&
    (frames.length !== slices.length ||
      new Set(frames.map((frame) => frame.sliceIndex)).size !== slices.length)
  )
    throw new RangeError("Frame order must include each detected slice exactly once.");
  const targets: CelTarget[] = [];
  const commands: CommandData[] = slices.map((_, index) => {
    const frame = frames?.[index];
    const slice = slices[frame?.sliceIndex ?? index];
    if (!slice) throw new RangeError("Frame order contains an unknown slice.");
    const layer = createLayer({ name: "Imported image" });
    const buffer = createRgbaBuffer(slice.width, slice.height, slice.image.data);
    const created = createSprite({
      name: `${name} ${index + 1}`,
      width: slice.width,
      height: slice.height,
      paletteId: palette.id,
      colorMode: "rgba",
      layers: [layer],
      frames: [createFrame({ durationMs: frame?.durationMs ?? durationMs })],
      cels: [createCel({ layerId: layer.id, frameIndex: 0, buffer })],
    });
    targets.push({ spriteId: created.id, layerId: layer.id, frameIndex: 0 });
    const { tilemaps: _tilemaps, ...snapshot } = created;
    return {
      type: "AddSprite",
      params: {
        sprite: {
          ...snapshot,
          cels: [{ layerId: layer.id, frameIndex: 0, x: 0, y: 0, buffer: serializeBuffer(buffer) }],
        },
      },
    };
  });
  const activate = targets[0];
  if (!activate) throw new Error("Cannot import an empty sheet.");
  return {
    command: { type: "Batch", params: { commands, ...undoPolicy } },
    label: `Import ${slices.length} sprites`,
    activate,
  };
}

type PngFile = Pick<File, "name" | "type" | "size" | "arrayBuffer">;

export async function readPngFile(
  file: PngFile,
  isCurrent: () => boolean,
): Promise<RasterImage | null> {
  if (!isCurrent()) return null;
  if (file.size > MAX_PNG_FILE_BYTES)
    throw new RangeError("PNG file exceeds 128 MiB. Choose a smaller sheet.");
  if (file.size < 1) throw new RangeError("The selected file is empty.");
  if (file.type !== "image/png" && !/\.png$/i.test(file.name))
    throw new Error("Choose a PNG image.");
  const bytes = await file.arrayBuffer();
  if (!isCurrent()) return null;
  if (bytes.byteLength > MAX_PNG_FILE_BYTES) throw new RangeError("PNG file exceeds 128 MiB.");
  return decodePng(new Uint8Array(bytes));
}
