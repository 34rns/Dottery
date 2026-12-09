import { strToU8 } from "fflate";
import { z } from "zod";
import {
  createCel,
  createFrame,
  createLayer,
  createPalette,
  createProject,
  createSprite,
} from "../model/factories.js";
import {
  idSchema,
  MAX_DIMENSION,
  type Project,
  projectSchema,
  type Tag,
} from "../model/schemas.js";
import { type ExportFrame, exportOptionsShape } from "./export.js";
import type { RasterImage } from "./png.js";
import { exportSpriteSheet } from "./sheet.js";
import { MAX_RASTER_BYTES, plainOptions, validateRasterImage } from "./slice-schemas.js";

export type SheetMakerFormat = "png" | "godot" | "unity" | "phaser" | "gamemaker";
export type SheetMakerOptions = {
  format: SheetMakerFormat;
  layout: "row" | "grid" | "packed";
  columns?: number;
  padding?: number;
  scale?: number;
  perTag?: boolean;
};

const optionsSchema = z.strictObject({
  format: z.enum(["png", "godot", "unity", "phaser", "gamemaker"]),
  layout: z.enum(["row", "grid", "packed"]),
  columns: z.number().int().min(1).max(16384).optional(),
  padding: exportOptionsShape.padding,
  scale: exportOptionsShape.scale,
  perTag: z.boolean().optional(),
});
const MAX_FRAME_ENTRIES = 4096;
const MAX_SHEETS = 128;
const MAX_FILE_BYTES = 128 * 1024 * 1024;

type SheetFrame = { x: number; y: number; width: number; height: number };
type SheetFile = { filename: string; mime: string; data: Uint8Array };
type SheetMakerSheet = {
  name: string;
  image: RasterImage;
  frames: SheetFrame[];
  files: SheetFile[];
};
type AtlasFrame = {
  filename: string;
  frame: { x: number; y: number; w: number; h: number };
  rotated: false;
  trimmed: boolean;
  spriteSourceSize: ExportFrame["spriteSourceSize"];
  sourceSize: ExportFrame["sourceSize"];
  duration: number;
};

function safeStem(name: string, fallback: string): string {
  const stem =
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 64) || fallback;
  return /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(stem) ? `sprite-${stem}` : stem;
}

function jsonFile(filename: string, value: unknown): SheetFile {
  return { filename, mime: "application/json", data: strToU8(JSON.stringify(value)) };
}

function engineFile(
  { name, image: { width, height }, frames }: SheetMakerSheet,
  options: z.output<typeof optionsSchema>,
  entries: AtlasFrame[],
  tags: readonly Tag[],
): SheetFile | undefined {
  const image = `${name}.png`;
  const base = { version: 1, image, size: { width, height } };
  const padding = options.padding ?? 0;
  switch (options.format) {
    case "png":
      return undefined;
    case "godot":
      return jsonFile(`${name}.godot.json`, {
        ...base,
        frames: frames.map((frame, index) => ({
          ...frame,
          durationMs: (entries[index] as AtlasFrame).duration,
        })),
        tags,
      });
    case "unity": {
      const cell = frames[0] as SheetFrame;
      return jsonFile(`${name}.unity.json`, {
        ...base,
        textureType: "Sprite (2D and UI)",
        spriteMode: "Multiple",
        filterMode: "Point (no filter)",
        compression: "None",
        pivot: { x: 0.5, y: 0.5 },
        slice: {
          pixelSize: { x: cell.width, y: cell.height },
          offset: { x: padding, y: padding },
          padding: { x: padding * 2, y: padding * 2 },
        },
        frames,
      });
    }
    case "phaser":
      return jsonFile(`${name}.phaser.json`, {
        textures: [
          {
            image,
            format: "RGBA8888",
            size: { w: width, h: height },
            scale: 1,
            frames: entries.map(({ duration: _, ...entry }) => entry),
          },
        ],
      });
    case "gamemaker": {
      const count = frames.length;
      const hint =
        options.layout === "row"
          ? `Import as a horizontal sprite strip: ${count} equal cells of ${width / count} x ${height} px, including transparent padding.`
          : "Slice manually in the Image Editor using the regions below. Add frames in the listed order and skip empty grid slots.";
      return {
        filename: `${name}.gamemaker.txt`,
        mime: "text/plain",
        data: strToU8(
          [
            `${image} — ${width} x ${height} px, ${count} frames`,
            hint,
            "Set a consistent sprite origin and configure playback speed in GameMaker. The listed durations are in milliseconds.",
            "Content regions (top-left origin):",
            ...frames.map(
              ({ x, y, width, height }, index) =>
                `${index + 1}: x=${x} y=${y} width=${width} height=${height} durationMs=${(entries[index] as AtlasFrame).duration}`,
            ),
            "",
          ].join("\n"),
        ),
      };
    }
  }
}

export function prepareSheetMaker(
  project: Project,
  spriteId: string,
  options: SheetMakerOptions,
): { sheets: SheetMakerSheet[] } {
  plainOptions(options);
  const opts = optionsSchema.parse(options);
  idSchema.parse(spriteId);
  projectSchema.parse(project);
  const sprite = project.sprites.find((candidate) => candidate.id === spriteId);
  if (!sprite) throw new RangeError("Sprite does not exist");

  const selectedTags = opts.perTag && sprite.tags.length ? sprite.tags : [undefined];
  if (selectedTags.length > MAX_SHEETS)
    throw new RangeError(`Sheet Maker supports at most ${MAX_SHEETS} sheets`);
  if (sprite.tags.length > MAX_FRAME_ENTRIES)
    throw new RangeError(`Sheet Maker supports at most ${MAX_FRAME_ENTRIES} tags`);
  const frameCount = selectedTags.reduce((sum, tag) => {
    if (!tag) return sum + sprite.frames.length;
    const count = tag.to - tag.from + 1;
    // Match one exported tag cycle without first allocating its potentially large order array.
    return sum + count + (tag.direction === "pingpong" ? Math.max(0, count - 2) : 0);
  }, 0);
  if (frameCount > MAX_FRAME_ENTRIES)
    throw new RangeError(
      `Sheet Maker supports at most ${MAX_FRAME_ENTRIES} frame entries across sheets`,
    );
  const scale = opts.scale ?? 1;
  const padding = opts.padding ?? 0;
  const cellWidth = sprite.width * scale + 2 * padding;
  const cellHeight = sprite.height * scale + 2 * padding;
  if (cellWidth * cellHeight * 4 * frameCount > MAX_RASTER_BYTES)
    throw new RangeError("Prepared sheet frames exceed aggregate 64 MiB");

  const basename = safeStem(sprite.name, "sheet");
  const stems = new Set<string>();
  let rasterBytes = 0;
  let fileBytes = 0;
  const sheets = selectedTags.map((tag) => {
    const stem = tag ? `${basename}-${safeStem(tag.name, "tag")}` : basename;
    let name = stem;
    for (let suffix = 2; stems.has(name); suffix++) name = `${stem}-${suffix}`;
    stems.add(name);

    const { image, png, json } = exportSpriteSheet(project, spriteId, {
      layout: opts.layout === "row" ? "horizontal" : opts.layout,
      columns: opts.columns ?? 4,
      metadata: "array",
      scale,
      padding,
      ...(tag ? { tag: tag.name } : {}),
    });
    // Grid and packed layouts can contain empty slots in their last row.
    rasterBytes += image.data.byteLength;
    if (rasterBytes > MAX_RASTER_BYTES)
      throw new RangeError("Sheet images exceed aggregate 64 MiB");

    const { frames: entries } = JSON.parse(json) as { frames: AtlasFrame[] };
    const frames = entries.map(({ frame: { x, y, w, h } }) => ({ x, y, width: w, height: h }));
    if (opts.format === "gamemaker" && opts.layout === "row") name += `_strip${frames.length}`;
    const files: SheetFile[] = [{ filename: `${name}.png`, mime: "image/png", data: png }];
    const sheet = { name, image, frames, files };
    const tags = tag
      ? [{ ...tag, from: 0, to: frames.length - 1, direction: "forward" as const }]
      : sprite.tags;
    const metadata = engineFile(sheet, opts, entries, tags);
    if (metadata) files.push(metadata);
    fileBytes += files.reduce((sum, file) => sum + file.data.byteLength, 0);
    if (fileBytes > MAX_FILE_BYTES) throw new RangeError("Sheet files exceed aggregate 128 MiB");
    return sheet;
  });
  return { sheets };
}

/** Build a detached RGBA project whose cels keep the uploaded pixels and dimensions. */
export function createSheetMakerProject(images: readonly RasterImage[]): Project {
  if (!Array.isArray(images) || images.length < 1 || images.length > MAX_FRAME_ENTRIES)
    throw new RangeError(`Choose at least one image and at most ${MAX_FRAME_ENTRIES} frames`);
  let width = 0;
  let height = 0;
  for (const image of images) {
    validateRasterImage(image);
    width = Math.max(width, image.width);
    height = Math.max(height, image.height);
  }
  if (width > MAX_DIMENSION || height > MAX_DIMENSION)
    throw new RangeError(`Frame dimensions must be within ${MAX_DIMENSION} pixels per side`);
  if (width * height * 4 * images.length > MAX_RASTER_BYTES)
    throw new RangeError("Aligned frame images exceed aggregate 64 MiB");

  const palette = createPalette({ id: "sheet-palette" });
  const layer = createLayer({ id: "sheet-images", name: "Images" });
  const sprite = createSprite({
    id: "sheet",
    name: "Sheet",
    width,
    height,
    paletteId: palette.id,
    layers: [layer],
    frames: images.map((_, index) => createFrame({ index })),
  });
  return createProject({
    id: "sheet-project",
    name: "Sheet Maker",
    createdAt: "1970-01-01T00:00:00.000Z",
    palettes: [palette],
    sprites: [
      {
        ...sprite,
        cels: images.map((image, frameIndex) =>
          createCel({
            layerId: layer.id,
            frameIndex,
            buffer: { ...image, colorMode: "rgba" },
          }),
        ),
      },
    ],
  });
}
