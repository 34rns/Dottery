import { z } from "zod";
import { projectAuditSchema } from "./audit.js";
import { idSchema, nameSchema } from "./identity.js";
import { referenceAssetRecordSchema, referenceAssetSchema, refImageSchema } from "./reference.js";

export { idSchema } from "./identity.js";

export const SCHEMA_VERSION = 2;
export const MAX_DIMENSION = 2048;
export const MAX_BUFFER_BYTES = MAX_DIMENSION * MAX_DIMENSION * 4;

const integer = z.number().int();
const nonnegative = integer.min(0);
const positive = integer.min(1);
export const dimensionSchema = positive.max(MAX_DIMENSION);
const byte = integer.min(0).max(255);
export const colorModeSchema = z.enum(["rgba", "indexed"]);
export type ColorMode = z.infer<typeof colorModeSchema>;

export const rgbaSchema = z.strictObject({ r: byte, g: byte, b: byte, a: byte });
export type RGBA = z.infer<typeof rgbaSchema>;
export const paletteColorSchema = rgbaSchema.extend({ name: nameSchema.optional() });
export type PaletteColor = z.infer<typeof paletteColorSchema>;
export const paletteSchema = z.strictObject({
  id: idSchema,
  name: nameSchema,
  colors: z.array(paletteColorSchema).min(1).max(256),
});
export type Palette = z.infer<typeof paletteSchema>;

const artText = z.string().trim().min(1).max(256);
const artNote = z.string().trim().min(1).max(2048);
const outlineRule = z.enum(["none", "black", "colored", "selective"]);
const lightDirection = z.enum([
  "top",
  "top-right",
  "right",
  "bottom-right",
  "bottom",
  "bottom-left",
  "left",
  "top-left",
]);
const shadingLevels = positive.max(32);
export const artBriefSchema = z.strictObject({
  subject: artText.optional(),
  purpose: z.enum(["game-character", "tile", "icon", "ui", "vfx"]).optional(),
  canvasSize: z.strictObject({ width: dimensionSchema, height: dimensionSchema }).optional(),
  colorLimit: positive.max(256).optional(),
  stylePreset: artText.optional(),
  lightDirection: lightDirection.optional(),
  mood: artText.optional(),
  outlineRule: outlineRule.optional(),
  shadingLevels: shadingLevels.optional(),
  ditheringAllowed: z.boolean().optional(),
  cameraAngle: z.enum(["side", "three-quarter", "top-down", "isometric"]).optional(),
  animationNeeds: artNote.optional(),
  doNotes: artNote.optional(),
  dontNotes: artNote.optional(),
});
export type ArtBrief = z.infer<typeof artBriefSchema>;

function colorKey({ r, g, b, a }: RGBA) {
  return ((r * 256 + g) * 256 + b) * 256 + a;
}

export const styleBibleSchema = z
  .strictObject({
    id: idSchema,
    name: nameSchema,
    palette: z.array(rgbaSchema).min(1).max(256),
    ramps: z.array(z.array(rgbaSchema).min(2).max(32)).max(32).optional(),
    outlineRule: outlineRule.optional(),
    outlineColors: z.array(rgbaSchema).min(1).max(32).optional(),
    lightDirection: lightDirection.optional(),
    shadingLevels: shadingLevels.optional(),
    maxClustersPer100Pixels: positive.max(100).optional(),
    clusterRules: z
      .strictObject({
        minPixels: positive.max(64).optional(),
        connectivity: z.literal([4, 8]).optional(),
      })
      .optional(),
  })
  .superRefine((style, ctx) => {
    const palette = new Set(style.palette.map(colorKey));
    if (palette.size !== style.palette.length)
      issue(ctx, ["palette"], "Style palette colors must be unique");
    if (style.outlineRule === "colored" && !style.outlineColors)
      issue(ctx, ["outlineColors"], "A colored outline requires at least one outline color");
    if (
      (style.lightDirection !== undefined || style.shadingLevels !== undefined) &&
      !style.ramps?.length
    )
      issue(ctx, ["ramps"], "Lighting and shading rules require at least one color ramp");
    for (const [index, color] of (style.outlineColors ?? []).entries())
      if (!color.a || !palette.has(colorKey(color)))
        issue(
          ctx,
          ["outlineColors", index],
          "Outline colors must be visible colors from the style palette",
        );

    const used = new Set<number>();
    for (const [rampIndex, ramp] of (style.ramps ?? []).entries()) {
      let previousValue = -1;
      for (const [index, color] of ramp.entries()) {
        const path = ["ramps", rampIndex, index];
        const key = colorKey(color);
        // Rec. 709 weights in integer units; the common divisor does not change ordering.
        const value = color.r * 2126 + color.g * 7152 + color.b * 722;
        if (!color.a || !palette.has(key))
          issue(ctx, path, "Ramp colors must be visible colors from the style palette");
        if (used.has(key)) issue(ctx, path, "A color may appear in only one ramp position");
        if (value <= previousValue) issue(ctx, path, "Ramp colors must go from dark to light");
        used.add(key);
        previousValue = value;
      }
    }
  });
export type StyleBible = z.infer<typeof styleBibleSchema>;

export const rgbaBufferSchema = z
  .strictObject({
    colorMode: z.literal("rgba"),
    width: dimensionSchema,
    height: dimensionSchema,
    data: z.custom<Uint8ClampedArray>(
      (value) => value instanceof Uint8ClampedArray && value.buffer instanceof ArrayBuffer,
      "Expected non-shared Uint8ClampedArray RGBA bytes",
    ),
  })
  .superRefine((buffer, ctx) => {
    if (buffer.data.length !== buffer.width * buffer.height * 4) {
      ctx.addIssue({
        code: "custom",
        path: ["data"],
        message: "RGBA byte length must equal width * height * 4",
      });
    }
  });
export const indexedBufferSchema = z
  .strictObject({
    colorMode: z.literal("indexed"),
    width: dimensionSchema,
    height: dimensionSchema,
    data: z.custom<Uint8Array>(
      (value) => value instanceof Uint8Array && value.buffer instanceof ArrayBuffer,
      "Expected non-shared Uint8Array indexed bytes",
    ),
  })
  .superRefine((buffer, ctx) => {
    if (buffer.data.length !== buffer.width * buffer.height) {
      ctx.addIssue({
        code: "custom",
        path: ["data"],
        message: "Indexed byte length must equal width * height",
      });
    }
  });
export type RgbaBuffer = z.infer<typeof rgbaBufferSchema>;
export type IndexedBuffer = z.infer<typeof indexedBufferSchema>;
export const pixelBufferSchema = z.discriminatedUnion("colorMode", [
  rgbaBufferSchema,
  indexedBufferSchema,
]);
export type PixelBuffer = z.infer<typeof pixelBufferSchema>;

export const MAX_TILEMAP_TILES = 4096;
export const MAX_TILEMAP_CELLS = 1_048_576;
export const MAX_TILEMAP_BYTES = MAX_BUFFER_BYTES;
export const tileRefSchema = z.strictObject({
  tileIndex: nonnegative.max(MAX_TILEMAP_TILES - 1),
  flipX: z.boolean(),
  flipY: z.boolean(),
  rotate90: z.boolean(),
});
export type TileRef = z.infer<typeof tileRefSchema>;
export const tilemapFields = {
  layerId: idSchema,
  tileWidth: dimensionSchema,
  tileHeight: dimensionSchema,
  columns: dimensionSchema,
  rows: dimensionSchema,
  cells: z.array(tileRefSchema.nullable()).max(MAX_TILEMAP_CELLS),
};
export function validateTilemapLayout(
  map: {
    tileWidth: number;
    tileHeight: number;
    columns: number;
    rows: number;
    tiles: readonly { width: number; height: number; colorMode: ColorMode }[];
    cells: readonly (TileRef | null)[];
  },
  ctx: z.RefinementCtx,
): void {
  const invalid = (message: string) => ctx.addIssue({ code: "custom", message });
  if (map.columns * map.tileWidth > MAX_DIMENSION || map.rows * map.tileHeight > MAX_DIMENSION)
    invalid("Tilemap raster dimensions exceed 2048");
  if (map.cells.length !== map.columns * map.rows)
    invalid("Tilemap cells must match grid dimensions");
  let bytes = 0;
  for (const tile of map.tiles) {
    if (tile.width !== map.tileWidth || tile.height !== map.tileHeight)
      invalid("Tile dimensions must match tilemap");
    if (tile.colorMode !== map.tiles[0]?.colorMode) invalid("Tile modes must match");
    bytes += tile.width * tile.height * (tile.colorMode === "rgba" ? 4 : 1);
  }
  if (bytes > MAX_TILEMAP_BYTES) invalid("Tilemap tile payload exceeds 16 MiB");
  for (const ref of map.cells) {
    if (ref && ref.tileIndex >= map.tiles.length) invalid("Tile reference does not exist");
    if (ref?.rotate90 && map.tileWidth !== map.tileHeight)
      invalid("Rotation requires square tiles");
  }
}
export const tilemapSchema = z
  .strictObject({
    ...tilemapFields,
    tiles: z.array(pixelBufferSchema).max(MAX_TILEMAP_TILES),
  })
  .superRefine(validateTilemapLayout);
export type Tilemap = z.infer<typeof tilemapSchema>;
export function validateTilemapTotals(
  sprites: readonly {
    tilemaps?:
      | readonly {
          cells: readonly unknown[];
          tiles: readonly { width: number; height: number; colorMode: ColorMode }[];
        }[]
      | undefined;
  }[],
  ctx: z.RefinementCtx,
): void {
  let bytes = 0;
  let cells = 0;
  for (const sprite of sprites)
    for (const map of sprite.tilemaps ?? []) {
      cells += map.cells.length;
      for (const tile of map.tiles)
        bytes += tile.width * tile.height * (tile.colorMode === "rgba" ? 4 : 1);
    }
  if (bytes > 64 * 1024 * 1024 || cells > MAX_TILEMAP_CELLS)
    ctx.addIssue({
      code: "custom",
      message: "Aggregate tilemap payload exceeds 64 MiB or 1048576 cells",
    });
}

export const blendModeSchema = z.enum([
  "normal",
  "multiply",
  "screen",
  "overlay",
  "add",
  "subtract",
  "erase",
]);
export type BlendMode = z.infer<typeof blendModeSchema>;
export const canvasPinSchema = z
  .strictObject({
    id: idSchema,
    label: z.enum([
      "too-big",
      "too-small",
      "wrong-color",
      "fix-shape",
      "add-detail",
      "remove",
      "looks-good",
      "animate-this",
    ]),
    frame: nonnegative,
    x: nonnegative.max(MAX_DIMENSION - 1),
    y: nonnegative.max(MAX_DIMENSION - 1),
    width: dimensionSchema,
    height: dimensionSchema,
    tag: z.string().max(40).optional(),
    resolved: z.boolean(),
    note: z.string().max(256).optional(),
  })
  .refine(
    ({ x, y, width, height }) => x + width <= MAX_DIMENSION && y + height <= MAX_DIMENSION,
    "Canvas pin rectangle exceeds maximum sprite dimensions",
  );
export type CanvasPin = z.infer<typeof canvasPinSchema>;

export const layerSchema = z
  .strictObject({
    id: idSchema,
    name: nameSchema,
    type: z.enum(["image", "group", "tilemap"]),
    visible: z.boolean(),
    locked: z.boolean(),
    opacity: byte,
    blendMode: blendModeSchema,
    parentId: idSchema.optional(),
    isGuide: z.boolean().optional(),
    // An empty array still identifies the dedicated canvas pin guide.
    pins: z.array(canvasPinSchema).max(128).optional(),
  })
  .refine((layer) => layer.pins === undefined || (layer.type === "image" && layer.isGuide), {
    path: ["pins"],
    message: "Canvas pins require an image guide layer",
  });
export type Layer = z.infer<typeof layerSchema>;

/** Raster limits exclude the single metadata-only pin guide admitted by the model. */
export function exceedsRasterLayerLimit(layers: readonly Layer[], limit: number): boolean {
  return (
    layers.length > limit &&
    (layers.length !== limit + 1 || !layers.some((layer) => layer?.pins !== undefined))
  );
}

export const frameSchema = z.strictObject({ index: nonnegative, durationMs: positive });
export type Frame = z.infer<typeof frameSchema>;
export const celLinkSchema = z.strictObject({ layerId: idSchema, frameIndex: nonnegative });
export type CelLink = z.infer<typeof celLinkSchema>;
export const celFields = { layerId: idSchema, frameIndex: nonnegative, x: integer, y: integer };
export const celSchema = z.strictObject({
  ...celFields,
  buffer: pixelBufferSchema,
  linkedTo: celLinkSchema.optional(),
});
export type Cel = z.infer<typeof celSchema>;
export const tagSchema = z
  .strictObject({
    name: nameSchema,
    from: nonnegative,
    to: nonnegative,
    direction: z.enum(["forward", "reverse", "pingpong"]),
    repeat: nonnegative,
  })
  .refine((tag) => tag.from <= tag.to, {
    path: ["to"],
    message: "Tag end must not precede its start",
  });
export type Tag = z.infer<typeof tagSchema>;

export const spriteBaseSchema = z.strictObject({
  id: idSchema,
  name: nameSchema,
  width: dimensionSchema,
  height: dimensionSchema,
  colorMode: colorModeSchema,
  layers: z.array(layerSchema).min(1),
  frames: z.array(frameSchema).min(1),
  tags: z.array(tagSchema),
  paletteId: idSchema,
  styleBibleId: idSchema.optional(),
  pixelAspect: z.strictObject({ x: positive, y: positive }),
  gridSettings: z.strictObject({
    w: dimensionSchema,
    h: dimensionSchema,
    offsetX: integer,
    offsetY: integer,
  }),
  references: z.array(refImageSchema).optional(),
});
const spriteShape = spriteBaseSchema.extend({
  cels: z.array(celSchema),
  tilemaps: z.array(tilemapSchema).max(4096).optional(),
});
export type Sprite = z.infer<typeof spriteShape>;

export function celKey(cel: CelLink): string {
  return JSON.stringify([cel.layerId, cel.frameIndex]);
}

function issue(ctx: z.RefinementCtx, path: (string | number)[], message: string) {
  ctx.addIssue({ code: "custom", path, message });
}

type ByteRanges = Map<ArrayBufferLike, { start: number; end: number }[]>;

function claimBytes(ranges: ByteRanges, data: Uint8Array | Uint8ClampedArray): boolean {
  const start = data.byteOffset;
  const end = start + data.byteLength;
  const previous = ranges.get(data.buffer) ?? [];
  const independent = previous.every((range) => end <= range.start || start >= range.end);
  previous.push({ start, end });
  ranges.set(data.buffer, previous);
  return independent;
}

export const spriteSchema = spriteShape
  .superRefine((sprite, ctx) => {
    validateTilemapTotals([sprite], ctx);
    const layers = new Map(sprite.layers.map((layer) => [layer.id, layer]));
    if (layers.size !== sprite.layers.length) issue(ctx, ["layers"], "Layer IDs must be unique");
    if (
      sprite.references &&
      new Set(sprite.references.map((reference) => reference.id)).size !== sprite.references.length
    )
      issue(ctx, ["references"], "Reference IDs must be unique within a sprite");
    let hasPinGuide = false;
    for (const [index, layer] of sprite.layers.entries()) {
      if (layer.pins !== undefined) {
        const path = ["layers", index, "pins"];
        if (hasPinGuide) issue(ctx, path, "Only one canvas pin guide is allowed per sprite");
        hasPinGuide = true;
        if (new Set(layer.pins.map(({ id }) => id)).size !== layer.pins.length)
          issue(ctx, path, "Canvas pin IDs must be unique within a sprite");
        for (const [pinIndex, pin] of layer.pins.entries()) {
          if (pin.frame >= sprite.frames.length)
            issue(ctx, [...path, pinIndex, "frame"], "Canvas pin frame does not exist");
          if (pin.x + pin.width > sprite.width || pin.y + pin.height > sprite.height)
            issue(ctx, [...path, pinIndex], "Canvas pin rectangle must lie inside its sprite");
        }
      }
      if (layer.parentId !== undefined && layers.get(layer.parentId)?.type !== "group") {
        issue(ctx, ["layers", index, "parentId"], "Parent must reference a group in this sprite");
      }
      const seen = new Set<string>();
      let current: Layer | undefined = layer;
      while (current) {
        if (seen.has(current.id)) {
          issue(ctx, ["layers", index, "parentId"], "Layer parent cycle is not allowed");
          break;
        }
        seen.add(current.id);
        current = current.parentId === undefined ? undefined : layers.get(current.parentId);
      }
    }
    for (const [index, frame] of sprite.frames.entries()) {
      if (frame.index !== index)
        issue(ctx, ["frames", index, "index"], "Frame indices must be dense and zero-based");
    }
    const tagNames = new Set<string>();
    for (const [index, tag] of sprite.tags.entries()) {
      if (tag.to >= sprite.frames.length)
        issue(ctx, ["tags", index, "to"], "Tag range exceeds available frames");
      if (tagNames.has(tag.name))
        issue(ctx, ["tags", index, "name"], "Tag names must be unique within a sprite");
      tagNames.add(tag.name);
    }
    const cels = new Map(sprite.cels.map((cel) => [celKey(cel), cel]));
    if (cels.size !== sprite.cels.length)
      issue(ctx, ["cels"], "Only one cel per layer/frame is allowed");
    const ownedData: ByteRanges = new Map();
    const mappedLayers = new Set<string>();
    for (const [index, map] of (sprite.tilemaps ?? []).entries()) {
      const prefix = ["tilemaps", index];
      if (layers.get(map.layerId)?.type !== "tilemap" || mappedLayers.has(map.layerId))
        issue(ctx, prefix, "Tilemap must reference a unique tilemap layer");
      mappedLayers.add(map.layerId);
      for (const tile of map.tiles) {
        if (tile.colorMode !== sprite.colorMode) issue(ctx, prefix, "Tile mode must match sprite");
        if (!claimBytes(ownedData, tile.data))
          issue(ctx, prefix, "Tiles must own independent mutable bytes");
      }
    }
    for (const [index, cel] of sprite.cels.entries()) {
      const prefix = ["cels", index];
      const layer = layers.get(cel.layerId);
      if (layer?.type !== "image")
        issue(ctx, [...prefix, "layerId"], "Cel must reference an image layer in this sprite");
      else if (layer.pins !== undefined)
        issue(ctx, [...prefix, "layerId"], "Canvas pin guides cannot contain cels");
      if (cel.frameIndex >= sprite.frames.length)
        issue(ctx, [...prefix, "frameIndex"], "Cel frame does not exist");
      if (cel.buffer.colorMode !== sprite.colorMode)
        issue(ctx, [...prefix, "buffer"], "Cel buffer mode must match its sprite");
      if (cel.linkedTo) {
        const owner = cels.get(celKey(cel.linkedTo));
        if (!owner || owner === cel || owner.linkedTo) {
          issue(
            ctx,
            [...prefix, "linkedTo"],
            "Linked cel must reference a different unlinked owner in this sprite",
          );
        } else if (
          cel.buffer.data !== owner.buffer.data ||
          cel.buffer.width !== owner.buffer.width ||
          cel.buffer.height !== owner.buffer.height ||
          cel.buffer.colorMode !== owner.buffer.colorMode
        ) {
          issue(
            ctx,
            [...prefix, "buffer"],
            "Linked cel must share its owner's buffer, not a duplicate payload",
          );
        }
      } else {
        if (!claimBytes(ownedData, cel.buffer.data))
          issue(ctx, [...prefix, "buffer"], "Unlinked cels cannot share mutable bytes");
      }
    }
  })
  .transform((sprite) => {
    const cels = new Map(sprite.cels.map((cel) => [celKey(cel), cel]));
    for (const cel of sprite.cels) {
      if (cel.linkedTo) {
        const owner = cels.get(celKey(cel.linkedTo));
        if (owner) cel.buffer = owner.buffer;
      }
    }
    return sprite;
  });

export const artDirectionFields = {
  artBrief: artBriefSchema.optional(),
  styleBibles: z.array(styleBibleSchema).min(1).max(32).optional(),
} as const;

export const projectBaseSchema = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: idSchema,
  name: nameSchema,
  palettes: z.array(paletteSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  ...artDirectionFields,
  audit: projectAuditSchema.optional(),
});
export const projectSchema = projectBaseSchema
  .extend({
    sprites: z.array(spriteSchema),
    assets: referenceAssetRecordSchema(
      referenceAssetSchema,
      (asset) => asset.bytes.byteLength,
    ).optional(),
  })
  .superRefine((project, ctx) => {
    validateTilemapTotals(project.sprites, ctx);
    if (Date.parse(project.updatedAt) < Date.parse(project.createdAt))
      issue(ctx, ["updatedAt"], "Update time must not precede creation time");
    const ids = new Set<string>([project.id]);
    const unique = (id: string, path: (string | number)[]) => {
      if (ids.has(id)) issue(ctx, path, "Project entity IDs must be globally unique");
      ids.add(id);
    };
    for (const [index, palette] of project.palettes.entries())
      unique(palette.id, ["palettes", index, "id"]);
    const styleIds = new Set<string>();
    for (const [index, bible] of (project.styleBibles ?? []).entries()) {
      unique(bible.id, ["styleBibles", index, "id"]);
      styleIds.add(bible.id);
    }
    const palettes = new Map(project.palettes.map((palette) => [palette.id, palette]));
    const ownedData: ByteRanges = new Map();
    for (const [index, sprite] of project.sprites.entries()) {
      unique(sprite.id, ["sprites", index, "id"]);
      if (sprite.styleBibleId !== undefined && !styleIds.has(sprite.styleBibleId))
        issue(ctx, ["sprites", index, "styleBibleId"], "Sprite style bible does not exist");
      for (const [layerIndex, layer] of sprite.layers.entries())
        unique(layer.id, ["sprites", index, "layers", layerIndex, "id"]);
      for (const [referenceIndex, reference] of (sprite.references ?? []).entries()) {
        const path = ["sprites", index, "references", referenceIndex];
        unique(reference.id, [...path, "id"]);
        const asset = project.assets?.[reference.assetId];
        if (!asset) issue(ctx, [...path, "assetId"], "Reference asset does not exist");
        else if (asset.mime !== reference.sourceInfo.mime)
          issue(ctx, [...path, "sourceInfo", "mime"], "Reference source MIME must match its asset");
      }
      const palette = palettes.get(sprite.paletteId);
      if (!palette) issue(ctx, ["sprites", index, "paletteId"], "Sprite palette does not exist");
      if (sprite.colorMode === "indexed" && palette?.colors[0]?.a !== 0) {
        issue(
          ctx,
          ["sprites", index, "paletteId"],
          "Indexed palette entry zero must be transparent",
        );
      }
      for (const [celIndex, cel] of sprite.cels.entries()) {
        if (cel.linkedTo) continue;
        if (!claimBytes(ownedData, cel.buffer.data))
          issue(
            ctx,
            ["sprites", index, "cels", celIndex],
            "Unlinked owners cannot share bytes across sprites",
          );
        if (cel.buffer.colorMode === "indexed" && palette) {
          for (const color of cel.buffer.data) {
            if (color >= palette.colors.length) {
              issue(
                ctx,
                ["sprites", index, "cels", celIndex, "buffer", "data"],
                "Pixel index exceeds palette size",
              );
              break;
            }
          }
        }
      }
      for (const [mapIndex, map] of (sprite.tilemaps ?? []).entries())
        for (const tile of map.tiles) {
          const path = ["sprites", index, "tilemaps", mapIndex];
          if (!claimBytes(ownedData, tile.data))
            issue(ctx, path, "Tiles must own independent bytes across sprites and cels");
          if (
            tile.colorMode === "indexed" &&
            palette &&
            tile.data.some((color) => color >= palette.colors.length)
          )
            issue(ctx, path, "Tile index exceeds palette size");
        }
    }
    // Payload hashes are checked at ingress; document validation only checks ownership and metadata.
    for (const [id, asset] of Object.entries(project.assets ?? {}))
      if (!claimBytes(ownedData, asset.bytes))
        issue(ctx, ["assets", id, "bytes"], "Reference assets must own independent bytes");
  });
export type Project = z.infer<typeof projectSchema>;

export function validateProject(value: unknown): Project {
  return projectSchema.parse(value);
}
