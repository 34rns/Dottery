import {
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  type Project,
  type RGBA,
} from "@dottery/core";
import { hexToRgba } from "@dottery/core/color";
import {
  type ExportOptions,
  encodePng,
  exportApng,
  exportGif,
  exportSpriteSheet,
  type RasterImage,
  renderFrames,
  type SheetOptions,
} from "@dottery/core/formats";
import { composite } from "@dottery/core/raster";

export type ExportFormat = "png" | "sheet" | "gif" | "apng" | "sequence";
export type ExportSettings = {
  format: ExportFormat;
  range: "current" | "all" | "tag";
  tag: string;
  scale: number;
  trim: boolean;
  padding: number;
  background: string | null;
  filenameTemplate: string;
  layout: NonNullable<SheetOptions["layout"]>;
  columns: number;
  spacing: number;
};
export type ExportFile = { filename: string; mime: string; data: Uint8Array };
export type PreparedExport = {
  images: RasterImage[];
  frameNames: string[];
  encode: () => ExportFile[];
};

export function defaultExportSettings(): ExportSettings {
  return {
    format: "png",
    range: "current",
    tag: "",
    scale: 1,
    trim: false,
    padding: 0,
    background: null,
    filenameTemplate: "{sprite}_{tag}_{frame}",
    layout: "horizontal",
    columns: 4,
    spacing: 0,
  };
}

function integer(value: number, min: number, max: number, name: string) {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new RangeError(`${name} must be a whole number from ${min} to ${max}.`);
}

function validate(settings: ExportSettings) {
  if (!settings || !["png", "sheet", "gif", "apng", "sequence"].includes(settings.format))
    throw new Error("Choose a supported export format.");
  if (!["current", "all", "tag"].includes(settings.range)) throw new Error("Choose a frame range.");
  if (!["horizontal", "vertical", "grid", "packed", "by-tag"].includes(settings.layout))
    throw new Error("Choose a supported sheet layout.");
  integer(settings.scale, 1, 2048, "Scale");
  integer(settings.padding, 0, 4096, "Padding");
  integer(settings.columns, 1, 16384, "Columns");
  integer(settings.spacing, 0, 16384, "Spacing");
  if (typeof settings.trim !== "boolean") throw new Error("Trim must be on or off.");
  if (typeof settings.tag !== "string") throw new Error("Choose a tag.");
  const template = settings.filenameTemplate;
  if (typeof template !== "string" || !template.trim() || template.length > 200)
    throw new Error("Filename template must contain 1–200 characters.");
  if (/[{}]/.test(template.replace(/\{(?:sprite|tag|frame)\}/g, "")))
    throw new Error("Filename template supports only {sprite}, {tag} and {frame}.");
  if (settings.background !== null) hexToRgba(settings.background);
}

/** Portable basename only; case-insensitive collision suffixes are stable in export order. */
function filenames() {
  const used = new Set<string>();
  return (input: string, extension: string) => {
    let stem = input
      .normalize("NFC")
      .replace(/[\p{Cc}<>:"/\\|?*]/gu, "_")
      .replace(/^[. _]+|[. ]+$/g, "");
    stem = Array.from(stem).slice(0, 120).join("");
    while (new TextEncoder().encode(stem).length > 180)
      stem = Array.from(stem).slice(0, -1).join("");
    stem = stem.replace(/[. ]+$/g, "") || "export";
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)) stem = `_${stem}`;
    let name = `${stem}.${extension}`,
      suffix = 2;
    while (used.has(name.toLowerCase())) name = `${stem}_${suffix++}.${extension}`;
    used.add(name.toLowerCase());
    return name;
  };
}

function background(image: RasterImage, color: RGBA | null) {
  if (!color) return;
  for (let at = 0; at < image.data.length; at += 4) {
    const a = image.data[at + 3] as number;
    if (a === 255) continue;
    const result =
      a === 0
        ? color
        : composite(color, {
            r: image.data[at] as number,
            g: image.data[at + 1] as number,
            b: image.data[at + 2] as number,
            a,
          });
    image.data.set([result.r, result.g, result.b, result.a], at);
  }
}

function boundedFiles(files: ExportFile[]) {
  if (files.reduce((sum, file) => sum + file.data.length, 0) > 128 * 1024 * 1024)
    throw new RangeError("Export files exceed 128 MiB. Export fewer frames or reduce the scale.");
  return files;
}

/** Read-only preparation. All pixels/layouts come from P8; preview uses the same output images. */
export function prepareExport(
  project: Project,
  spriteId: string,
  frameIndex: number,
  settings: ExportSettings,
): PreparedExport {
  validate(settings);
  const sprite = project.sprites.find((candidate) => candidate.id === spriteId);
  if (!sprite) throw new Error("The export sprite no longer exists.");
  integer(frameIndex, 0, sprite.frames.length - 1, "Current frame");
  const selectedTag =
    settings.range === "tag" ? sprite.tags.find((tag) => tag.name === settings.tag) : undefined;
  if (settings.range === "tag" && !selectedTag) throw new Error("Choose an existing tag.");
  const tagCount = (tag: (typeof sprite.tags)[number]) =>
    tag.direction === "pingpong" ? Math.max(1, 2 * (tag.to - tag.from)) : tag.to - tag.from + 1;
  const byTag =
    settings.format === "sheet" &&
    settings.layout === "by-tag" &&
    settings.range === "all" &&
    sprite.tags.length;
  const count = byTag
    ? sprite.tags.reduce((sum, tag) => sum + tagCount(tag), 0)
    : selectedTag
      ? tagCount(selectedTag)
      : settings.range === "current"
        ? 1
        : sprite.frames.length;
  if (count > 4096 || sprite.width * sprite.height * count > 16_777_216)
    throw new RangeError(
      "Export exceeds 4096 frames or 16,777,216 source pixels. Select fewer frames.",
    );
  const options: ExportOptions = {
    scale: settings.scale,
    trim: settings.trim,
    padding: settings.padding,
    ...(settings.range === "current"
      ? { frames: [frameIndex] }
      : selectedTag
        ? { tag: selectedTag.name }
        : {}),
  };
  const color = settings.background === null ? null : hexToRgba(settings.background);
  const tagName = selectedTag?.name ?? settings.range;
  const template = (tag: string, frame: string) =>
    settings.filenameTemplate.replace(/\{(sprite|tag|frame)\}/g, (_, token: string) =>
      token === "sprite" ? sprite.name : token === "tag" ? tag : frame,
    );
  const names = filenames();
  if (settings.format === "sheet") {
    const sheet = exportSpriteSheet(project, spriteId, {
      ...options,
      layout: settings.layout,
      columns: settings.columns,
      spacing: settings.spacing,
    });
    background(sheet.image, color);
    const metadata = JSON.parse(sheet.json) as {
      frames: { filename: string }[];
      meta: { image: string; frameTags: { name: string; from: number; to: number }[] };
    };
    const frameNames = metadata.frames.map((entry, index) => {
      const rowTag = byTag
        ? metadata.meta.frameTags.find((tag) => index >= tag.from && index <= tag.to)?.name
        : undefined;
      entry.filename = names(
        template(rowTag ?? tagName, String(index + 1).padStart(4, "0")),
        "png",
      );
      return entry.filename;
    });
    const outputName = filenames()(template(tagName, "sheet"), "png");
    metadata.meta.image = outputName;
    return {
      images: [sheet.image],
      frameNames,
      encode: () =>
        boundedFiles([
          { filename: outputName, mime: "image/png", data: encodePng(sheet.image) },
          {
            filename: `${outputName.slice(0, -4)}.json`,
            mime: "application/json",
            data: new TextEncoder().encode(JSON.stringify(metadata, null, 2)),
          },
        ]),
    };
  }
  const frames = renderFrames(project, spriteId, options);
  for (const frame of frames) background(frame.image, color);
  const images = frames.map((frame) => frame.image);
  const frameNames = frames.map((_, index) =>
    names(template(tagName, String(index + 1).padStart(4, "0")), "png"),
  );
  if (settings.format === "gif" || settings.format === "apng") {
    const format = settings.format;
    let animationProject = project,
      animationSprite = spriteId;
    let animationOptions = { ...options, repeat: selectedTag?.repeat ?? 0 };
    if (color) {
      const first = images[0] as RasterImage;
      if (first.width > 2048 || first.height > 2048)
        throw new RangeError(
          "Background GIF/APNG frames must fit 2048 × 2048. Reduce scale/padding or use transparency.",
        );
      // Factories own every byte; the isolated carrier preserves prepared pixels and tag timing.
      animationSprite = "export-sprite";
      animationProject = createProject({
        id: "export-project",
        palettes: [createPalette({ id: "export-palette" })],
        sprites: [
          createSprite({
            id: animationSprite,
            width: first.width,
            height: first.height,
            paletteId: "export-palette",
            layers: [createLayer({ id: "export-layer" })],
            frames: frames.map((frame, index) => ({ index, durationMs: frame.durationMs })),
            cels: frames.map((frame, frameIndex) => ({
              layerId: "export-layer",
              frameIndex,
              x: 0,
              y: 0,
              buffer: createRgbaBuffer(frame.image.width, frame.image.height, frame.image.data),
            })),
          }),
        ],
      });
      animationOptions = { repeat: selectedTag?.repeat ?? 0 };
    }
    const filename = filenames()(template(tagName, "0001"), format === "apng" ? "apng" : "gif");
    return {
      images,
      frameNames,
      encode: () =>
        boundedFiles([
          {
            filename,
            mime: format === "apng" ? "image/apng" : "image/gif",
            data: (format === "apng" ? exportApng : exportGif)(
              animationProject,
              animationSprite,
              animationOptions,
            ),
          },
        ]),
    };
  }
  return {
    images,
    frameNames,
    encode: () =>
      boundedFiles(
        images.map((image, index) => ({
          filename: frameNames[index] as string,
          mime: "image/png",
          data: encodePng(image),
        })),
      ),
  };
}
