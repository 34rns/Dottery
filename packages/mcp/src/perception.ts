import {
  MAX_DIMENSION,
  type Palette,
  type PixelBuffer,
  type Project,
  type RgbaBuffer,
} from "@dottery/core";
import { rgbaToHex } from "@dottery/core/color";
import { decodePng, encodePng, type RasterImage } from "@dottery/core/formats";
import { copyRegion, MAX_COORDINATE, type Rect } from "@dottery/core/raster";
import {
  colorReport,
  contextBackgroundIds,
  inspectionViewIds,
  paletteIndexColor,
  renderInContext,
  renderInspectionSheet,
  renderLayerInspection,
  renderViews,
  renderZoomCropRegions,
  renderZoomCrops,
  toRgba,
} from "@dottery/core/vision";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { DaemonClient } from "./daemon-client.js";
import { artFrame, referenceDraft, spriteIn } from "./reference-tools.js";
import type { RegisterTool, View } from "./tools.js";

const id = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value.trim() !== "");
const index = z.number().int().nonnegative();
const scale = z.number().int().min(1).max(2048);
const side = z.number().int().min(1).max(MAX_DIMENSION);
const rect = z.strictObject({
  x: index.max(MAX_DIMENSION - 1),
  y: index.max(MAX_DIMENSION - 1),
  width: side,
  height: side,
});
const signedCoordinate = z.number().int().min(-MAX_COORDINATE).max(MAX_COORDINATE);
const cropRect = rect.extend({ x: signedCoordinate, y: signedCoordinate });
const target = { project_id: id, sprite_id: id };
const scope = { ...target, frame: index.default(0) };
const sourceFields = { ...scope, layer: id.optional(), region: rect.optional() };
const snapshotMeta = z.strictObject({
  snapshotId: id,
  projectId: id,
  spriteId: id,
  frameIndex: index,
  revision: index,
  width: side,
  height: side,
});
const MAX_SNAPSHOT_PNG = 2 * 1024 * 1024;
const MAX_SNAPSHOT_BASE64 = Math.ceil(MAX_SNAPSHOT_PNG / 3) * 4;
const MAX_IMAGE_PNG = 256 * 1024;
const snapshotImage = snapshotMeta.extend({ png: z.string().max(MAX_SNAPSHOT_BASE64) });

type Source = {
  project_id: string;
  sprite_id: string;
  frame: number;
  layer?: string | undefined;
  region?: Rect | undefined;
};
type Context = {
  register: RegisterTool;
  client: DaemonClient;
  view: (projectId: string) => Promise<View>;
  readBuffer: (
    project: Project,
    source: { sprite_id: string; frame: number; layer: string; region?: Rect },
  ) => PixelBuffer;
  result: (data: Record<string, unknown>, content?: CallToolResult["content"]) => CallToolResult;
};

const snapshotPath = (projectId: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/vision/snapshot`;
const asImage = ({ width, height, data }: RgbaBuffer | RasterImage): RasterImage => ({
  width,
  height,
  data,
});
const rgbaImage = (buffer: PixelBuffer, palette?: Palette) =>
  asImage(buffer.colorMode === "rgba" ? buffer : toRgba(buffer, palette));
const sourceRegion = ({ width, height }: { width: number; height: number }, region?: Rect): Rect =>
  region ?? { x: 0, y: 0, width, height };
const meta = (
  { project_id, sprite_id }: Pick<Source, "project_id" | "sprite_id">,
  { revision, pending }: View,
) => ({
  project_id,
  sprite_id,
  revision,
  pending,
  changed: false,
});

function crop(image: RasterImage, region: Rect): RasterImage {
  const clipped = copyRegion({ ...image, colorMode: "rgba" }, region);
  if (clipped?.colorMode !== "rgba") throw new RangeError("Choose a positive image region");
  return asImage(clipped);
}

export function perceptionPng(image: RasterImage): CallToolResult["content"] {
  if (image.width > 1024 || image.height > 1024)
    throw new RangeError(
      "Inspection PNG cannot exceed 1024 pixels per side; choose a smaller region",
    );
  const bytes = encodePng(asImage(image));
  if (bytes.byteLength > MAX_IMAGE_PNG)
    throw new RangeError(
      "Inspection PNG exceeds 256 KiB; choose a smaller region, fewer views, or lower scales",
    );
  return [{ type: "image", mimeType: "image/png", data: Buffer.from(bytes).toString("base64") }];
}

export function registerPerceptionTools({ register, client, view, readBuffer, result }: Context) {
  function imageResult<T extends { image: RasterImage }>(
    report: T,
    details: Record<string, unknown>,
  ) {
    const { image, ...rest } = report;
    return result(
      { ...details, ...rest, width: image.width, height: image.height },
      perceptionPng(image),
    );
  }

  function fetchSource(current: View, { sprite_id, layer, frame, region }: Source) {
    const sprite = spriteIn(current.project, sprite_id);
    if (layer !== undefined && sprite.layers.find(({ id }) => id === layer)?.type !== "image")
      throw new Error(
        "Choose an explicit image layer for raw pixels; use solo_layer_view for a group or tilemap",
      );
    const buffer =
      layer === undefined
        ? artFrame(current.project, sprite, frame, region)
        : readBuffer(current.project, { sprite_id, layer, frame, ...(region ? { region } : {}) });
    const palette = current.project.palettes.find(({ id }) => id === sprite.paletteId);
    const bible = current.project.styleBibles?.find(({ id }) => id === sprite.styleBibleId);
    return { sprite, buffer, palette, bible };
  }

  async function getSnapshot(projectId: string, spriteId: string, snapshotId: string) {
    const record = snapshotImage.parse(
      await client.json(
        `${snapshotPath(projectId)}?id=${encodeURIComponent(snapshotId)}`,
        undefined,
        MAX_SNAPSHOT_BASE64 + 2048,
      ),
    );
    if (
      record.projectId !== projectId ||
      record.spriteId !== spriteId ||
      record.snapshotId !== snapshotId
    )
      throw new Error("Vision snapshot does not belong to the addressed project and sprite");
    const bytes = Buffer.from(record.png, "base64");
    if (bytes.byteLength > MAX_SNAPSHOT_PNG || bytes.toString("base64") !== record.png)
      throw new Error("Daemon returned invalid snapshot PNG bytes");
    const image = decodePng(bytes);
    if (image.width !== record.width || image.height !== record.height)
      throw new Error("Snapshot PNG dimensions do not match its metadata");
    return { frame: record.frameIndex, revision: record.revision, image };
  }

  register(
    "capture_snapshot",
    "Remember one committed artwork frame for later comparison. The daemon keeps a bounded in-memory copy without changing document history.",
    scope,
    async ({ project_id, sprite_id, frame }) => {
      const reply = snapshotMeta.parse(
        await client.json(snapshotPath(project_id), { spriteId: sprite_id, frameIndex: frame }),
      );
      if (
        reply.projectId !== project_id ||
        reply.spriteId !== sprite_id ||
        reply.frameIndex !== frame
      )
        throw new Error("Daemon acknowledged a different snapshot target");
      return result({
        project_id,
        sprite_id,
        frame,
        snapshot_id: reply.snapshotId,
        width: reply.width,
        height: reply.height,
        revision: reply.revision,
        pending: false,
        changed: false,
      });
    },
  );

  register(
    "render_views",
    "Compare visual diagnostics of artwork in one labeled PNG. Select a true raw image layer to distinguish duplicate indexed colors. Diff needs a snapshot or reference baseline.",
    {
      ...sourceFields,
      views: z.array(z.enum(inspectionViewIds)).min(1).max(10),
      scales: z.array(scale).min(1).max(4).optional(),
      background: z.enum(["transparent", ...contextBackgroundIds]).optional(),
      comparison: z
        .union([z.strictObject({ snapshot_id: id }), z.strictObject({ reference_id: id })])
        .optional(),
    },
    async (args) => {
      const { project_id, sprite_id, layer, frame, region, views, scales, background, comparison } =
        args;
      if (views.includes("diff") !== (comparison !== undefined))
        throw new Error("Supply a comparison baseline with the diff view");
      if (layer !== undefined && comparison !== undefined)
        throw new Error("Diff comparisons use sprite-space artwork; omit layer");
      const current = await view(project_id);
      const { sprite, buffer, palette } = fetchSource(current, args);
      let baseline: RasterImage | undefined;
      let baselineMeta: Record<string, unknown> | undefined;
      let comparisonCoverage: Rect | undefined;
      if (comparison !== undefined) {
        if ("snapshot_id" in comparison) {
          const saved = await getSnapshot(project_id, sprite_id, comparison.snapshot_id);
          baseline = saved.image;
          baselineMeta = { ...comparison, revision: saved.revision, frame: saved.frame };
          if (region)
            comparisonCoverage = {
              x: -region.x,
              y: -region.y,
              width: saved.image.width,
              height: saved.image.height,
            };
        } else {
          baseline = asImage(
            await referenceDraft(
              current.project,
              { project_id, sprite_id, reference_id: comparison.reference_id },
              sprite.width,
              sprite.height,
              "nearest",
            ),
          );
          baselineMeta = comparison;
        }
        if (region) baseline = crop(baseline, region);
      }
      const report = renderViews(buffer, {
        views,
        ...(scales === undefined ? {} : { scales }),
        ...(background === undefined ? {} : { background }),
        ...(palette === undefined ? {} : { palette }),
        ...(baseline === undefined ? {} : { comparison: baseline }),
        ...(comparisonCoverage === undefined ? {} : { comparisonCoverage }),
      });
      return imageResult(report, {
        ...meta(args, current),
        frame,
        layer,
        source_region: sourceRegion(buffer, region),
        ...(baselineMeta ? { comparison: baselineMeta } : {}),
        ...(views.includes("palette-index") && palette
          ? {
              palette_legend: palette.colors.map(({ r, g, b, a }, index) => ({
                index,
                color: rgbaToHex({ r, g, b, a }),
                label_color: rgbaToHex(paletteIndexColor(index)),
              })),
            }
          : {}),
      });
    },
    true,
  );

  register(
    "render_in_context",
    "Judge the sprite at game sizes against grass, stone, dark, sky and UI panel sample backgrounds.",
    {
      ...scope,
      region: rect.optional(),
      backgrounds: z.array(z.enum(contextBackgroundIds)).min(1).max(5).optional(),
      scales: z
        .array(z.literal([1, 2, 3]))
        .min(1)
        .max(3)
        .optional(),
    },
    async (args) => {
      const current = await view(args.project_id);
      const { buffer, palette } = fetchSource(current, args);
      return imageResult(
        renderInContext(
          rgbaImage(buffer, palette),
          args.backgrounds ?? contextBackgroundIds,
          args.scales,
        ),
        {
          ...meta(args, current),
          frame: args.frame,
          source_region: sourceRegion(buffer, args.region),
        },
      );
    },
    true,
  );

  register(
    "zoom_crops",
    "Inspect exact regions or automatic details in one PNG with coordinate rulers. Coordinates are cel-local for an image-layer read and sprite-space otherwise.",
    {
      ...scope,
      layer: id.optional(),
      regions: z.array(cropRect).min(1).max(8).optional(),
      auto: z.literal(true).optional(),
      scale: scale.optional(),
    },
    async (args) => {
      if ((args.regions === undefined) === (args.auto === undefined))
        throw new Error("Choose either regions or auto: true");
      const current = await view(args.project_id);
      const details = { ...meta(args, current), frame: args.frame, layer: args.layer };
      if (args.regions && args.layer === undefined) {
        const sprite = spriteIn(current.project, args.sprite_id);
        if (!sprite.frames[args.frame])
          throw new Error("Frame does not exist; call get_sprite_info");
        const sheet = renderZoomCropRegions(
          args.regions,
          (region) => {
            const x = Math.max(0, region.x);
            const y = Math.max(0, region.y);
            const width = Math.min(sprite.width, region.x + region.width) - x;
            const height = Math.min(sprite.height, region.y + region.height) - y;
            if (width <= 0 || height <= 0)
              return {
                width: region.width,
                height: region.height,
                data: new Uint8ClampedArray(region.width * region.height * 4),
              };
            const art = artFrame(current.project, sprite, args.frame, { x, y, width, height });
            if (
              x === region.x &&
              y === region.y &&
              width === region.width &&
              height === region.height
            )
              return asImage(art);
            return crop(asImage(art), { ...region, x: region.x - x, y: region.y - y });
          },
          args.scale,
        );
        return imageResult(sheet, details);
      }
      const { buffer, palette } = fetchSource(current, args);
      return imageResult(
        renderZoomCrops(rgbaImage(buffer, palette), args.regions, args.scale),
        details,
      );
    },
    true,
  );

  async function layerResult(
    args: z.infer<z.ZodObject<typeof scope>> & {
      region?: Rect | undefined;
      scale?: number | undefined;
    },
    layers?: string[],
  ) {
    const current = await view(args.project_id);
    const sheet = renderLayerInspection(current.project, args.sprite_id, args.frame, {
      ...(layers === undefined ? {} : { layers }),
      ...(args.region ? { region: args.region } : {}),
      ...(args.scale === undefined ? {} : { scale: args.scale }),
    });
    return imageResult(sheet, { ...meta(args, current), frame: args.frame, region: args.region });
  }
  register(
    "solo_layer_view",
    "See one exact layer, including a hidden layer, in sprite coordinates without changing visibility. Groups and tilemaps render in isolation.",
    { ...scope, layer: id, region: rect.optional(), scale: scale.optional() },
    async (args) => layerResult(args, [args.layer]),
    true,
  );
  register(
    "layer_breakdown",
    "Inspect separate, labeled layers in one sheet. Select up to 24 explicit IDs, or inspect all when they fit.",
    {
      ...scope,
      layers: z.array(id).min(1).max(24).optional(),
      region: rect.optional(),
      scale: scale.optional(),
    },
    async (args) => layerResult(args, args.layers),
    true,
  );

  register(
    "before_after_strip",
    "Compare a saved vision snapshot with current artwork. Side-by-side shows two views; flicker-strip repeats BEFORE and AFTER for alternation.",
    {
      ...target,
      snapshot_id: id,
      frame: index.optional(),
      region: rect.optional(),
      scale: scale.optional(),
      layout: z.enum(["side-by-side", "flicker-strip"]).default("side-by-side"),
    },
    async (args) => {
      const [current, saved] = await Promise.all([
        view(args.project_id),
        getSnapshot(args.project_id, args.sprite_id, args.snapshot_id),
      ]);
      const frame = args.frame ?? saved.frame;
      const { buffer, palette } = fetchSource(current, { ...args, frame });
      const before = args.region ? crop(saved.image, args.region) : saved.image;
      const after = rgbaImage(buffer, palette);
      const chosenScale = args.scale ?? 1;
      const pair = [
        { label: "BEFORE", image: before, scale: chosenScale },
        { label: "AFTER", image: after, scale: chosenScale },
      ];
      return imageResult(
        renderInspectionSheet(args.layout === "flicker-strip" ? [...pair, ...pair] : pair, {
          uniformScale: true,
        }),
        {
          ...meta(args, current),
          frame,
          snapshot_id: args.snapshot_id,
          snapshot_revision: saved.revision,
          snapshot_frame: saved.frame,
          layout: args.layout,
          region: args.region,
        },
      );
    },
    true,
  );

  register(
    "color_report",
    "Inspect exact color usage, palette ramps, and near-duplicate colors, with a swatch PNG and row geometry. Read an image layer to count exact palette indices.",
    sourceFields,
    async (args) => {
      const current = await view(args.project_id);
      const { buffer, palette, bible } = fetchSource(current, args);
      return imageResult(colorReport(buffer, palette, bible), {
        ...meta(args, current),
        frame: args.frame,
        layer: args.layer,
        source_region: sourceRegion(buffer, args.region),
      });
    },
    true,
  );
}
