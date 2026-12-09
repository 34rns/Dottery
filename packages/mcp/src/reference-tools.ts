import {
  createReferenceDraft,
  DEFAULT_REFERENCE_ASSET_BYTES,
  extractReferencePalette,
  type Project,
  type RgbaBuffer,
  referenceAssistOverlay,
  referenceMimeSchema,
  refImageSchema,
  rgbaSchema,
  type Sprite,
} from "@dottery/core";
import { colorDistance, rgbaToHex } from "@dottery/core/color";
import type { CommandData } from "@dottery/core/commands";
import { Compositor } from "@dottery/core/compositor";
import { encodePng, type RasterImage } from "@dottery/core/formats";
import { buildImportHelper } from "@dottery/core/helpers";
import type { Rect } from "@dottery/core/raster";
import { renderFilmstrip, renderPreview } from "@dottery/core/vision";
import { decodeReferenceSource } from "@dottery/daemon";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { DaemonClient } from "./daemon-client.js";
import type { Edit, RegisterTool, View } from "./tools.js";

const MAX_PNG_SIDE = 1024;
const MAX_PNG_BYTES = 256 * 1024;
const MAX_COMPARE_PIXELS = 512 * 512;
const MAX_INBOX_BYTES = 256 * 1024;
const MAX_INTAKE_RESULT_BYTES = 64 * 1024;
const id = refImageSchema.shape.id;
const originField = z.string().regex(/^ai:[A-Za-z0-9._-]{1,96}$/);
const index = z.number().int().min(0);
const imageSide = z.number().int().min(1).max(MAX_PNG_SIDE);
const canvasSide = z.number().int().min(1).max(2048);
const sourceSide = z.number().int().min(1).max(16384);
const placement = refImageSchema.shape.placement;
const colors = z.number().int().min(1).max(256);
const hexPalette = z.array(z.string().regex(/^#[0-9a-f]{8}$/)).max(256);
const scope = { project_id: id, sprite_id: id };
const referenceScope = { ...scope, reference_id: id };
const frame = index.default(0);
const referenceTarget = z.strictObject({ layer: id, frame: index });
const region = z.strictObject({
  x: index.max(2047),
  y: index.max(2047),
  width: canvasSide,
  height: canvasSide,
});
const method = z.enum(["nearest", "box", "median"]);
const layout = z.enum(["side-by-side", "overlay", "flicker-strip"]);
const fit = z.enum(["contain", "cover", "pixel-match"]);
const adoptMode = z.enum(["asSprite", "asReference"]);
const source = z.union([
  z.strictObject({ path: z.string().min(1).max(4096) }),
  z.strictObject({
    base64: z
      .string()
      .min(1)
      .max(Math.ceil(DEFAULT_REFERENCE_ASSET_BYTES / 3) * 4),
    mime: referenceMimeSchema,
  }),
]);
const intakePalette = z.array(rgbaSchema).max(256);
const intake = z.strictObject({
  projectId: id,
  spriteId: id,
  referenceId: id.optional(),
  revision: index,
  width: sourceSide,
  height: sourceSide,
  palette: intakePalette.optional(),
});
const referenceIntake = intake.extend({ referenceId: id, palette: intakePalette });
const inboxItem = z.strictObject({
  id,
  name: z.string().min(1).max(256),
  size: z.number().int().min(1).max(DEFAULT_REFERENCE_ASSET_BYTES),
});
const inboxOutput = z.strictObject({ items: z.array(inboxItem).max(128) });
const readOutput = {
  origin: originField,
  ...scope,
  revision: index,
  pending: z.boolean(),
  changed: z.literal(false),
};
const editOutput = {
  ...readOutput,
  pending: z.boolean().optional(),
  changed: z.boolean(),
  queued: index.optional(),
  history: z
    .strictObject({
      undoCount: index,
      redoCount: index,
      undoLabel: z.string().optional(),
      redoLabel: z.string().optional(),
    })
    .optional(),
};
const intakeOutput = {
  origin: originField,
  ...scope,
  revision: index,
  changed: z.literal(true),
  width: sourceSide,
  height: sourceSide,
  palette: hexPalette.optional(),
};
type ReferenceScope = z.infer<z.ZodObject<typeof referenceScope>>;
type Context = {
  client: DaemonClient;
  origin: `ai:${string}`;
  register: RegisterTool;
  view(projectId: string): Promise<View>;
  edit(
    projectId: string,
    label: string,
    build: (project: Project) => Edit | Promise<Edit>,
  ): Promise<CallToolResult>;
  result(data: Record<string, unknown>, content?: CallToolResult["content"]): CallToolResult;
  requireNoBatch(): void;
};

export function spriteIn(project: Project, spriteId: string) {
  const sprite = project.sprites.find((item) => item.id === spriteId);
  if (!sprite)
    throw new Error("Sprite does not exist; inspect list_projects and use its sprite_id");
  return sprite;
}

export function referenceIn(sprite: Sprite, referenceId: string) {
  const reference = sprite.references?.find((item) => item.id === referenceId);
  if (!reference) throw new Error("Reference does not exist in this sprite; call list_references");
  return reference;
}

export async function decoderFor(project: Project, args: ReferenceScope) {
  const reference = referenceIn(spriteIn(project, args.sprite_id), args.reference_id);
  const asset = project.assets?.[reference.assetId];
  if (!asset) throw new Error("Stored reference asset is missing; check the project snapshot");
  const { image } = await decodeReferenceSource(asset.bytes, asset.mime);
  return () => image;
}

function binarySource(base64: string) {
  const bytes = Buffer.from(base64, "base64");
  if (
    bytes.length === 0 ||
    bytes.length > DEFAULT_REFERENCE_ASSET_BYTES ||
    bytes.toString("base64") !== base64
  )
    throw new Error("Upload requires canonical base64 for a PNG, JPEG, WebP, or GIF up to 16 MiB");
  return bytes;
}

function intakeMeta(output: z.infer<typeof intake>) {
  return {
    project_id: output.projectId,
    sprite_id: output.spriteId,
    revision: output.revision,
    changed: true,
    width: output.width,
    height: output.height,
    ...(output.palette === undefined
      ? {}
      : { palette: output.palette.map((color) => rgbaToHex(color)) }),
  };
}

function readMeta(args: z.infer<z.ZodObject<typeof scope>>, current: View) {
  return {
    project_id: args.project_id,
    sprite_id: args.sprite_id,
    revision: current.revision,
    pending: current.pending,
    changed: false,
  };
}

function pngContent(image: RasterImage): CallToolResult["content"] {
  if (image.width > MAX_PNG_SIDE || image.height > MAX_PNG_SIDE)
    throw new Error(
      "Reference preview exceeds 1024 pixels per side; choose a smaller layout or size",
    );
  const bytes = encodePng({ width: image.width, height: image.height, data: image.data });
  if (bytes.byteLength > MAX_PNG_BYTES)
    throw new Error("Reference preview PNG exceeds 256 KiB; reduce the scale or size");
  return [{ type: "image", mimeType: "image/png", data: Buffer.from(bytes).toString("base64") }];
}

export function artFrame(project: Project, sprite: Sprite, frameIndex: number, bounds?: Rect) {
  if (!sprite.frames[frameIndex]) throw new Error("Frame does not exist; call get_sprite_info");
  const artwork = {
    ...sprite,
    layers: sprite.layers.map((layer) => (layer.isGuide ? { ...layer, visible: false } : layer)),
  };
  const palette = project.palettes.find((entry) => entry.id === sprite.paletteId);
  const compositor = new Compositor();
  return bounds === undefined
    ? compositor.composite(artwork, frameIndex, { palette })
    : compositor.compositeRegion(artwork, frameIndex, bounds, { palette });
}

export async function referenceDraft(
  project: Project,
  args: ReferenceScope,
  width: number,
  height: number,
  sample: z.infer<typeof method>,
  colorLimit?: number,
) {
  return createReferenceDraft(project, args.sprite_id, args.reference_id, {
    width,
    height,
    method: sample,
    ...(colorLimit === undefined ? {} : { colorLimit }),
    decodeImage: await decoderFor(project, args),
  });
}

function sideBySide(art: RgbaBuffer, draft: RgbaBuffer, scale: number) {
  const left = renderPreview(art, { scale }).image;
  const right = renderPreview(draft, { scale }).image;
  const width = left.width * 2 + 1;
  const data = new Uint8ClampedArray(width * left.height * 4);
  const stride = left.width * 4;
  for (let y = 0; y < left.height; y++) {
    data.set(left.data.subarray(y * stride, (y + 1) * stride), y * width * 4);
    data.set(right.data.subarray(y * stride, (y + 1) * stride), (y * width + left.width + 1) * 4);
  }
  return { image: { width, height: left.height, data }, scale };
}

function comparisonImage(
  art: RgbaBuffer,
  draft: RgbaBuffer,
  kind: z.infer<typeof layout>,
  scale: number,
) {
  switch (kind) {
    case "flicker-strip":
      return renderFilmstrip(
        [
          { image: art, frame: 0 },
          { image: draft, frame: 1 },
        ],
        { scale },
      );
    case "side-by-side":
      return sideBySide(art, draft, scale);
    case "overlay": {
      const { colorMode, ...image } = art;
      return renderPreview(
        { ...referenceAssistOverlay(image, draft, "preview"), colorMode },
        { scale },
      );
    }
  }
}

function rgbaWord(word: number) {
  return { r: word >>> 24, g: (word >>> 16) & 255, b: (word >>> 8) & 255, a: word & 255 };
}

function compareRegions(art: RgbaBuffer, draft: RgbaBuffer, bounds: Rect) {
  const blockWidth = Math.ceil(bounds.width / 8);
  const blockHeight = Math.ceil(bounds.height / 8);
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const artBytes = new DataView(art.data.buffer, art.data.byteOffset, art.data.byteLength);
  const referenceBytes = new DataView(
    draft.data.buffer,
    draft.data.byteOffset,
    draft.data.byteLength,
  );
  const worst = [];
  let total = 0;
  for (let y = bounds.y; y < bottom; y += blockHeight) {
    for (let x = bounds.x; x < right; x += blockWidth) {
      const width = Math.min(blockWidth, right - x);
      const height = Math.min(blockHeight, bottom - y);
      let difference = 0;
      for (let py = y; py < y + height; py++) {
        for (let px = x; px < x + width; px++) {
          const a = artBytes.getUint32(((py - bounds.y) * art.width + px - bounds.x) * 4);
          const b = referenceBytes.getUint32((py * draft.width + px) * 4);
          if (a !== b) difference += Math.sqrt(colorDistance(rgbaWord(a), rgbaWord(b)));
        }
      }
      total += difference;
      if (difference > 0)
        worst.push({ x, y, width, height, distance: difference / (width * height) });
    }
  }
  const mean_distance = total / (bounds.width * bounds.height);
  return {
    mean_distance,
    similarity: 1 / (1 + mean_distance),
    worst_regions: worst
      .sort((a, b) => b.distance - a.distance || a.y - b.y || a.x - b.x)
      .slice(0, 5),
  };
}

const projectPath = (id: string) => `/api/projects/${encodeURIComponent(id)}`;

export function registerReferenceTools(server: McpServer, context: Context) {
  const { register, view, edit, result, client, origin, requireNoBatch } = context;
  const loadInbox = async () =>
    inboxOutput.parse(await client.json("/api/inbox", undefined, MAX_INBOX_BYTES));

  register(
    "add_reference",
    "Add a PNG, JPEG, WebP or first GIF frame by a daemon-allowed file path or canonical base64 and MIME (16 MiB max). Defaults to centered contain below artwork. Returns dimensions and palette. Call end_batch before intake.",
    {
      ...scope,
      source,
      name: refImageSchema.shape.name.optional(),
      placement: placement.default("below"),
      fit: fit.default("contain"),
    },
    async (args) => {
      requireNoBatch();
      const current = await view(args.project_id);
      spriteIn(current.project, args.sprite_id);
      const fields = {
        spriteId: args.sprite_id,
        name: args.name,
        placement: args.placement,
        fit: args.fit,
        expectedRevision: current.revision,
      };
      const route = `${projectPath(args.project_id)}/references`;
      let response: unknown;
      if ("path" in args.source) {
        response = await client.json(
          `${route}/file`,
          { ...fields, path: args.source.path },
          MAX_INTAKE_RESULT_BYTES,
          origin,
        );
      } else {
        const query = new URLSearchParams({
          spriteId: fields.spriteId,
          placement: fields.placement,
          fit: fields.fit,
          expectedRevision: String(fields.expectedRevision),
          mime: args.source.mime,
        });
        if (fields.name !== undefined) query.set("name", fields.name);
        response = await client.postBinary(
          `${route}/upload?${query.toString()}`,
          binarySource(args.source.base64),
          origin,
          MAX_INTAKE_RESULT_BYTES,
        );
      }
      const output = referenceIntake.parse(response);
      return result({ ...intakeMeta(output), reference_id: output.referenceId });
    },
    false,
    z.strictObject({ ...intakeOutput, reference_id: id, palette: hexPalette }),
  );

  register(
    "list_references",
    "List the addressed sprite's references in stack order, with transforms and original image metadata.",
    scope,
    async (args) => {
      const current = await view(args.project_id);
      const references = spriteIn(current.project, args.sprite_id).references ?? [];
      return result({ ...readMeta(args, current), references });
    },
    true,
    z.strictObject({ ...readOutput, references: z.array(refImageSchema) }),
  );

  register(
    "get_reference_info",
    "Read an explicit reference's transform, visibility, lock and source metadata. Does not return asset bytes.",
    referenceScope,
    async (args) => {
      const current = await view(args.project_id);
      const reference = referenceIn(spriteIn(current.project, args.sprite_id), args.reference_id);
      return result({ ...readMeta(args, current), reference_id: args.reference_id, reference });
    },
    true,
    z.strictObject({ ...readOutput, reference_id: id, reference: refImageSchema }),
  );

  register(
    "update_reference",
    "Update one reference's transform, placement, tint, opacity (0–100), or visibility in one undo step. Offsets are sprite-space integers; references must be unlocked.",
    {
      ...referenceScope,
      x: refImageSchema.shape.x.optional(),
      y: refImageSchema.shape.y.optional(),
      scale: refImageSchema.shape.scale.optional(),
      rotation: refImageSchema.shape.rotation.optional(),
      flip_h: z.boolean().optional(),
      flip_v: z.boolean().optional(),
      tint_mode: refImageSchema.shape.tintMode,
      placement: placement.optional(),
      opacity: refImageSchema.shape.opacity.optional(),
      visible: z.boolean().optional(),
    },
    async ({
      project_id,
      sprite_id,
      reference_id,
      opacity,
      visible,
      flip_h,
      flip_v,
      tint_mode,
      ...fields
    }) => {
      const scope = { spriteId: sprite_id, referenceId: reference_id };
      const transform = Object.fromEntries(
        Object.entries({ ...fields, flipH: flip_h, flipV: flip_v, tintMode: tint_mode }).filter(
          ([, value]) => value !== undefined,
        ),
      );
      const commands: CommandData[] = [];
      if (Object.keys(transform).length)
        commands.push({ type: "SetReferenceTransform", params: { ...scope, ...transform } });
      if (opacity !== undefined)
        commands.push({ type: "SetReferenceOpacity", params: { ...scope, opacity } });
      if (visible !== undefined)
        commands.push({ type: "SetReferenceVisibility", params: { ...scope, visible } });
      if (!commands.length) throw new Error("Supply at least one reference property to update");
      return edit(project_id, "Update reference", () => ({
        command: { type: "Batch", params: { commands } },
        details: { sprite_id, reference_id },
      }));
    },
    false,
    z.strictObject({ ...editOutput, reference_id: id }),
  );

  register(
    "remove_reference",
    "Remove an unlocked reference from its sprite in one undo step. Artwork pixels are unchanged.",
    referenceScope,
    async (args) =>
      edit(args.project_id, "Remove reference", () => ({
        command: {
          type: "RemoveReference",
          params: { spriteId: args.sprite_id, referenceId: args.reference_id },
        },
        details: { sprite_id: args.sprite_id, reference_id: args.reference_id },
      })),
    false,
    z.strictObject({ ...editOutput, reference_id: id }),
  );

  register(
    "render_reference_compare",
    "Return one PNG showing guide-free artwork and the oriented reference nearest-sampled to the sprite canvas. Art is first in side-by-side and flicker-strip; overlay blends the reference at 50%. Integer scale reduces to fit 1024 pixels per side. PNG is capped at 256 KiB.",
    { ...referenceScope, frame, scale: canvasSide.default(1), layout },
    async (args) => {
      const current = await view(args.project_id);
      const sprite = spriteIn(current.project, args.sprite_id);
      const fitting =
        args.layout !== "overlay"
          ? Math.min(
              Math.floor((MAX_PNG_SIDE - 1) / (2 * sprite.width)),
              Math.floor(MAX_PNG_SIDE / sprite.height),
            )
          : Math.floor(MAX_PNG_SIDE / Math.max(sprite.width, sprite.height));
      if (fitting < 1)
        throw new Error(
          "Reference comparison cannot fit 1024 pixels per side; choose a smaller layout or sprite",
        );
      const scale = Math.min(args.scale, fitting);
      const art = artFrame(current.project, sprite, args.frame);
      const draft = await referenceDraft(current.project, args, art.width, art.height, "nearest");
      const rendered = comparisonImage(art, draft, args.layout, scale);
      const { image } = rendered;
      return result(
        {
          ...readMeta(args, current),
          reference_id: args.reference_id,
          frame: args.frame,
          layout: args.layout,
          scale: rendered.scale,
          width: image.width,
          height: image.height,
        },
        pngContent(image),
      );
    },
    true,
    z.strictObject({
      ...readOutput,
      reference_id: id,
      frame: index,
      layout,
      scale: imageSide,
      width: imageSide,
      height: imageSide,
    }),
  );

  register(
    "reference_palette",
    "Extract up to max_colors deterministic RGBA swatches from the original source, including reserved transparent zero.",
    { ...referenceScope, max_colors: colors.default(16) },
    async (args) => {
      const current = await view(args.project_id);
      const swatches = extractReferencePalette(
        current.project,
        args.sprite_id,
        args.reference_id,
        args.max_colors,
        await decoderFor(current.project, args),
      );
      return result({
        ...readMeta(args, current),
        reference_id: args.reference_id,
        colors: swatches.map((color) => rgbaToHex(color)),
      });
    },
    true,
    z.strictObject({ ...readOutput, reference_id: id, colors: hexPalette }),
  );

  register(
    "reference_pixelate",
    "Return an oriented, pixelated PNG at the specified size (1024 sides, 256 KiB) with optional palette size. With target, paste visible pixels at cel-local (0,0) into the explicit image layer/frame in one undo step; transparent source leaves pixels intact. Indexed targets use the sprite palette.",
    {
      ...referenceScope,
      width: imageSide,
      height: imageSide,
      colors: colors.optional(),
      method: method.default("nearest"),
      target: referenceTarget.optional(),
    },
    async (args) => {
      const details = {
        sprite_id: args.sprite_id,
        reference_id: args.reference_id,
        width: args.width,
        height: args.height,
        method: args.method,
      };
      const draftFor = (project: Project) =>
        referenceDraft(project, args, args.width, args.height, args.method, args.colors);
      const destination = args.target;
      if (!destination) {
        const current = await view(args.project_id);
        return result(
          { ...readMeta(args, current), ...details },
          pngContent(await draftFor(current.project)),
        );
      }
      return edit(args.project_id, "Pixelate reference into layer", async (project) => {
        const sprite = spriteIn(project, args.sprite_id);
        const existing = sprite.cels.find(
          (cel) => cel.layerId === destination.layer && cel.frameIndex === destination.frame,
        );
        const area = existing?.buffer ?? sprite;
        if (args.width > area.width || args.height > area.height)
          throw new Error("Pixelated image must fit the target cel; reduce width or height");
        const { colorMode: _, ...image } = await draftFor(project);
        const content = pngContent(image);
        const { command } = buildImportHelper(
          project,
          { spriteId: sprite.id, layerId: destination.layer, frameIndex: destination.frame },
          image,
          { fit: "none" },
        );
        return { command, details: { ...details, target: destination }, content };
      });
    },
    false,
    z.strictObject({
      ...editOutput,
      reference_id: id,
      width: imageSide,
      height: imageSide,
      method,
      target: referenceTarget.optional(),
    }),
  );

  register(
    "compare_to_reference",
    "Compare guide-free artwork and the oriented reference nearest-sampled to sprite size. Bounds are sprite-space; limit the region to 262,144 pixels. Returns mean OKLab-plus-alpha distance, similarity 1/(1+distance), and up to five ranked nonmatching regions.",
    { ...referenceScope, frame, region: region.optional() },
    async (args) => {
      const current = await view(args.project_id);
      const sprite = spriteIn(current.project, args.sprite_id);
      const bounds = args.region ?? { x: 0, y: 0, width: sprite.width, height: sprite.height };
      if (bounds.x + bounds.width > sprite.width || bounds.y + bounds.height > sprite.height)
        throw new Error("Comparison region must lie inside the sprite canvas");
      if (bounds.width * bounds.height > MAX_COMPARE_PIXELS)
        throw new Error("Comparison exceeds 262,144 pixels; supply a smaller sprite-space region");
      const art = artFrame(current.project, sprite, args.frame, bounds);
      const draft = await referenceDraft(
        current.project,
        args,
        sprite.width,
        sprite.height,
        "nearest",
      );
      return result({
        ...readMeta(args, current),
        reference_id: args.reference_id,
        frame: args.frame,
        region: bounds,
        ...compareRegions(art, draft, bounds),
      });
    },
    true,
    z.strictObject({
      ...readOutput,
      reference_id: id,
      frame: index,
      region,
      mean_distance: z.number().nonnegative(),
      similarity: z.number().min(0).max(1),
      worst_regions: z.array(region.extend({ distance: z.number().positive() })).max(5),
    }),
  );

  register(
    "list_inbox",
    "List supported image items in the local daemon inbox. Use an item ID with adopt_inbox_item.",
    {},
    async () => result({ ...(await loadInbox()), changed: false }),
    true,
    inboxOutput.extend({ origin: originField, changed: z.literal(false) }),
  );

  register(
    "adopt_inbox_item",
    "Adopt a listed inbox image as a new sprite or a reference on the addressed sprite, in one undo step. Call end_batch before intake.",
    { ...scope, item_id: id, mode: adoptMode },
    async (args) => {
      requireNoBatch();
      const current = await view(args.project_id);
      spriteIn(current.project, args.sprite_id);
      const output = intake.parse(
        await client.json(
          `${projectPath(args.project_id)}/inbox/adopt`,
          {
            spriteId: args.sprite_id,
            itemId: args.item_id,
            mode: args.mode,
            expectedRevision: current.revision,
          },
          MAX_INTAKE_RESULT_BYTES,
          origin,
        ),
      );
      return result({
        ...intakeMeta(output),
        item_id: args.item_id,
        mode: args.mode,
        ...(output.referenceId === undefined ? {} : { reference_id: output.referenceId }),
      });
    },
    false,
    z.strictObject({ ...intakeOutput, reference_id: id.optional(), item_id: id, mode: adoptMode }),
  );

  server.registerResource(
    "inbox",
    "dottery://inbox",
    {
      mimeType: "application/json",
      description: "Current image item IDs and metadata in the local Dottery inbox",
    },
    async (uri) => ({
      contents: [
        { uri: uri.href, mimeType: "application/json", text: JSON.stringify(await loadInbox()) },
      ],
    }),
  );
}
