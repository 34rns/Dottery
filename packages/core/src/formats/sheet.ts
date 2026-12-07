import { z } from "zod";
import { type Project, projectSchema, type Tag } from "../model/schemas.js";
import {
  type ExportFrame,
  type ExportOptions,
  exportOptionsShape,
  renderFrames,
  tagCycle,
} from "./export.js";
import { encodePng, type RasterImage } from "./png.js";
import { plainOptions, rasterDimensionsSchema } from "./slice-schemas.js";

export type SheetOptions = ExportOptions & {
  layout?: "horizontal" | "vertical" | "grid" | "packed" | "by-tag";
  columns?: number;
  spacing?: number;
  metadata?: "array" | "hash";
};
const optionsSchema = z
  .strictObject({
    ...exportOptionsShape,
    layout: z.enum(["horizontal", "vertical", "grid", "packed", "by-tag"]).optional(),
    columns: z.number().int().min(1).max(16384).optional(),
    spacing: z.number().int().min(0).max(16384).optional(),
    metadata: z.enum(["array", "hash"]).optional(),
  })
  .refine(
    (value) => value.frames === undefined || value.tag === undefined,
    "Frames and tag are mutually exclusive",
  );
type FrameTag = { name: string; from: number; to: number; direction: Tag["direction"] };

function remapTags(tags: Tag[], frames: ExportFrame[], chronological: boolean): FrameTag[] {
  const output: FrameTag[] = [];
  const names = new Set(tags.map((tag) => tag.name));
  for (const tag of tags) {
    let run = 0;
    let start = -1;
    for (let index = 0; index <= frames.length; index++) {
      const frame = frames[index];
      const member =
        frame !== undefined && frame.frameIndex >= tag.from && frame.frameIndex <= tag.to;
      if (member && start < 0) start = index;
      if (!member && start >= 0) {
        run++;
        let name = tag.name;
        if (run > 1) {
          let suffix = run;
          while (names.has(`${tag.name}-${suffix}`)) suffix++;
          name = `${tag.name}-${suffix}`;
          names.add(name);
        }
        output.push({
          name,
          from: start,
          to: index - 1,
          direction: chronological ? tag.direction : "forward",
        });
        start = -1;
      }
    }
  }
  return output;
}

export function exportSpriteSheet(
  project: Project,
  spriteId: string,
  options?: SheetOptions,
): { image: RasterImage; png: Uint8Array; json: string } {
  if (options !== undefined) plainOptions(options);
  const opts = optionsSchema.parse(options ?? {});
  projectSchema.parse(project);
  const {
    layout = "horizontal",
    columns,
    spacing = 0,
    metadata = "array",
    ...exportOptions
  } = opts;
  if (layout === "grid" && columns === undefined)
    throw new RangeError("Grid layout requires columns");
  const sprite = project.sprites.find((sprite) => sprite.id === spriteId);
  const rowLengths: number[] = [];
  let expandedTags: FrameTag[] | undefined;
  let frames: ExportFrame[];
  if (layout === "by-tag" && opts.frames === undefined && sprite?.tags.length) {
    const tags =
      opts.tag === undefined ? sprite.tags : sprite.tags.filter((tag) => tag.name === opts.tag);
    if (!tags.length) throw new RangeError("Tag does not exist");
    const order: number[] = [];
    expandedTags = [];
    for (const tag of tags) {
      const cycle = tagCycle(tag);
      if (!cycle.length) continue;
      const from = order.length;
      for (const frameIndex of cycle) order.push(frameIndex);
      rowLengths.push(cycle.length);
      expandedTags.push({ name: tag.name, from, to: order.length - 1, direction: "forward" });
    }
    const { tag: _, frames: __, ...base } = exportOptions;
    frames = renderFrames(project, spriteId, { ...base, frames: order });
  } else {
    frames = renderFrames(project, spriteId, exportOptions);
    if (layout === "by-tag" && opts.frames !== undefined) {
      let previous: Tag | undefined;
      for (const frame of frames) {
        const tag = sprite?.tags.find(
          (tag) => frame.frameIndex >= tag.from && frame.frameIndex <= tag.to,
        );
        if (rowLengths.length && tag === previous)
          rowLengths[rowLengths.length - 1] = (rowLengths[rowLengths.length - 1] as number) + 1;
        else rowLengths.push(1);
        previous = tag;
      }
    }
  }
  const first = frames[0] as ExportFrame;
  const cw = first.image.width;
  const ch = first.image.height;
  let rows: number[];
  if (layout === "by-tag" && rowLengths.length) rows = rowLengths;
  else {
    let cols = layout === "vertical" ? 1 : frames.length;
    if (layout === "grid") cols = Math.min(columns as number, frames.length);
    if (layout === "packed") {
      const maximum = Math.floor((16384 + spacing) / (cw + spacing));
      cols = Math.min(maximum, Math.max(1, Math.ceil(Math.sqrt((frames.length * ch) / cw))));
      if (cols < 1) throw new RangeError("Packed sheet cannot fit a cell");
    }
    const rowCount = Math.ceil(frames.length / cols);
    rasterDimensionsSchema.parse({
      width: Math.min(cols, frames.length) * (cw + spacing) - spacing,
      height: rowCount * (ch + spacing) - spacing,
    });
    rows = Array.from({ length: rowCount }, (_, row) => Math.min(cols, frames.length - row * cols));
  }
  const width =
    rows.reduce((maximum, count) => Math.max(maximum, count), 0) * (cw + spacing) - spacing;
  const height = rows.length * (ch + spacing) - spacing;
  rasterDimensionsSchema.parse({ width, height });
  const image: RasterImage = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  const entries: {
    filename: string;
    frame: { x: number; y: number; w: number; h: number };
    rotated: false;
    trimmed: boolean;
    spriteSourceSize: ExportFrame["spriteSourceSize"];
    sourceSize: ExportFrame["sourceSize"];
    duration: number;
  }[] = [];
  const inset = (opts.padding ?? 0) + (opts.extrusion ?? 0);
  let position = 0;
  rows.forEach((count, row) => {
    for (let column = 0; column < count; column++) {
      const f = frames[position++] as ExportFrame;
      const x = column * (cw + spacing);
      const y = row * (ch + spacing);
      for (let line = 0; line < ch; line++)
        image.data.set(
          f.image.data.subarray(line * cw * 4, (line + 1) * cw * 4),
          ((y + line) * width + x) * 4,
        );
      entries.push({
        filename: f.filename,
        frame: { x: x + inset, y: y + inset, w: f.spriteSourceSize.w, h: f.spriteSourceSize.h },
        rotated: false,
        trimmed: f.trimmed,
        spriteSourceSize: f.spriteSourceSize,
        sourceSize: f.sourceSize,
        duration: f.durationMs,
      });
    }
  });
  const frameTags =
    expandedTags ??
    (opts.tag === undefined
      ? remapTags(sprite?.tags ?? [], frames, opts.frames === undefined)
      : [{ name: opts.tag, from: 0, to: frames.length - 1, direction: "forward" as const }]);
  const jsonFrames =
    metadata === "array"
      ? entries
      : Object.fromEntries(entries.map(({ filename, ...frame }) => [filename, frame]));
  const json = JSON.stringify({
    frames: jsonFrames,
    meta: {
      app: "Dottery",
      version: "1",
      image: "sheet.png",
      format: "RGBA8888",
      size: { w: width, h: height },
      scale: String(opts.scale ?? 1),
      frameTags,
    },
  });
  return { image, png: encodePng(image), json };
}
