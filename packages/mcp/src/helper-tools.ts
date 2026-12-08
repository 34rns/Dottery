import { open } from "node:fs/promises";
import type { Project, RGBA, Sprite } from "@dottery/core";
import type { CommandData } from "@dottery/core/commands";
import { composite } from "@dottery/core/compositor";
import { decodePng, encodePng, exportSpriteSheet } from "@dottery/core/formats";
import {
  buildAnimationHelper,
  buildImportHelper,
  buildPaintHelper,
  buildPlaceSpriteHelper,
  buildTemplateHelper,
  buildTraceHelper,
  checkJaggies,
  type HelperEdit,
} from "@dottery/core/helpers";
import { renderPreview } from "@dottery/core/vision";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

type View = { project: Project; revision: number; pending: boolean };
type Context = {
  register<S extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: S,
    handler: (args: z.infer<z.ZodObject<S>>) => Promise<CallToolResult>,
    readOnly?: boolean,
  ): void;
  view(projectId: string): Promise<View>;
  edit(
    projectId: string,
    label: string,
    build: (project: Project) => { command: CommandData; details?: Record<string, unknown> },
  ): Promise<CallToolResult>;
  result(data: Record<string, unknown>, extra?: CallToolResult["content"]): CallToolResult;
  pixelColor(project: Project, sprite: Sprite, color: string | number): RGBA | number;
};
const id = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value.trim().length > 0);
const name = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => value.trim().length > 0);
const index = z.number().int().min(0);
const coordinate = z.number().int().min(-1_000_000).max(1_000_000);
const color = z.union([
  z.string().regex(/^#?(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i),
  z.number().int().min(0).max(255),
]);
const scope = { project_id: id, sprite_id: id };
const targetFields = { ...scope, layer: id, frame: index };
const region = z.strictObject({
  x: z.number().int().min(0).max(2047),
  y: z.number().int().min(0).max(2047),
  width: z.number().int().min(1).max(2048),
  height: z.number().int().min(1).max(2048),
});
const selection = z.strictObject({
  width: z.number().int().min(1).max(2048),
  height: z.number().int().min(1).max(2048),
  encoding: z.literal("base64"),
  data: z.string().max(699052),
});
const paintFields = { ...targetFields, region: region.optional(), selection: selection.optional() };
const neighbors = z.union([z.literal(4), z.literal(8)]).default(4);
const duration = z.number().int().min(1).default(100);
const frames = z.number().int().min(2).max(32).default(4);
const imageScale = z.number().int().min(1).max(2048).optional();
const MAX_IMAGE_BYTES = 256 * 1024;
const MAX_IMPORT_BYTES = 4 * 1024 * 1024;
const target = (args: { sprite_id: string; layer: string; frame: number }) => ({
  spriteId: args.sprite_id,
  layerId: args.layer,
  frameIndex: args.frame,
});
const adapted = ({ command, summary }: HelperEdit) => ({ command, details: { summary } });
function spriteIn(project: Project, spriteId: string) {
  const sprite = project.sprites.find((item) => item.id === spriteId);
  if (!sprite) throw new Error("Sprite does not exist; inspect get_sprite_info");
  return sprite;
}
function imageResult(context: Context, data: Record<string, unknown>, bytes: Uint8Array) {
  if (bytes.length > MAX_IMAGE_BYTES)
    throw new Error("Helper image exceeds 256 KiB; reduce scale or frames");
  return context.result(data, [
    { type: "image", mimeType: "image/png", data: Buffer.from(bytes).toString("base64") },
  ]);
}
async function importBytes(path: string | undefined, base64: string | undefined) {
  if ((path === undefined) === (base64 === undefined))
    throw new Error("Supply exactly one of path or base64");
  if (base64 !== undefined) {
    if (
      base64.length > Math.ceil(MAX_IMPORT_BYTES / 3) * 4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)
    )
      throw new Error("Import requires canonical base64 PNG up to 4 MiB");
    const bytes = Buffer.from(base64, "base64");
    if (bytes.length > MAX_IMPORT_BYTES || bytes.toString("base64") !== base64)
      throw new Error("Import exceeds 4 MiB or contains noncanonical base64");
    return bytes;
  }
  const handle = await open(path as string, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_IMPORT_BYTES)
      throw new Error("Import requires a PNG file up to 4 MiB");
    const bytes = Buffer.alloc(MAX_IMPORT_BYTES + 1);
    let size = 0;
    while (size < bytes.length) {
      const read = await handle.read(bytes, size, bytes.length - size, null);
      if (read.bytesRead === 0) break;
      size += read.bytesRead;
    }
    if (size > MAX_IMPORT_BYTES) throw new Error("Import file exceeds 4 MiB");
    return bytes.subarray(0, size);
  } finally {
    await handle.close();
  }
}

export function registerHelperTools(context: Context) {
  const { register, view, edit, result } = context;
  const paintOptions = <T extends { region?: unknown; selection?: unknown }>(args: T) => ({
    ...(args.region === undefined ? {} : { region: args.region }),
    ...(args.selection === undefined ? {} : { selection: args.selection }),
  });
  register(
    "outline",
    "Add a hard inner/outer/both outline through shared History. Region and explicit packed selection restrict writes.",
    { ...paintFields, color, mode: z.enum(["inner", "outer", "both"]).default("outer"), neighbors },
    async (args) =>
      edit(args.project_id, "Outline", (project) =>
        adapted(
          buildPaintHelper(project, target(args), {
            type: "outline",
            ...paintOptions(args),
            color: context.pixelColor(project, spriteIn(project, args.sprite_id), args.color),
            mode: args.mode,
            neighbors: args.neighbors,
          }),
        ),
      ),
  );
  register(
    "shade_from_light",
    "Map visible pixels to an ordered dark-to-light ramp by a deterministic directional projection. No antialiasing.",
    {
      ...paintFields,
      direction: z.enum([
        "top",
        "top-left",
        "left",
        "bottom",
        "bottom-right",
        "right",
        "top-right",
        "bottom-left",
      ]),
      ramp: z.array(color).min(2).max(32),
    },
    async (args) =>
      edit(args.project_id, "Directional shading", (project) =>
        adapted(
          buildPaintHelper(project, target(args), {
            type: "shade_from_light",
            ...paintOptions(args),
            direction: args.direction,
            ramp: args.ramp.map((value) =>
              context.pixelColor(project, spriteIn(project, args.sprite_id), value),
            ),
          }),
        ),
      ),
  );
  register(
    "apply_ramp",
    "Map visible pixel luminance onto an exact ordered color ramp; transparent pixels remain unchanged.",
    { ...paintFields, ramp_colors: z.array(color).min(2).max(32) },
    async (args) =>
      edit(args.project_id, "Apply ramp", (project) =>
        adapted(
          buildPaintHelper(project, target(args), {
            type: "apply_ramp",
            ...paintOptions(args),
            rampColors: args.ramp_colors.map((value) =>
              context.pixelColor(project, spriteIn(project, args.sprite_id), value),
            ),
          }),
        ),
      ),
  );
  register(
    "dither_region",
    "Fill an explicit region or cel with two exact colors using an existing deterministic pattern; selection restricts writes.",
    {
      ...paintFields,
      pattern: z.enum(["bayer2", "bayer4", "bayer8", "checker"]),
      colors: z.tuple([color, color]),
      coverage: z.number().min(0).max(1).default(0.5),
    },
    async (args) =>
      edit(args.project_id, "Dither region", (project) =>
        adapted(
          buildPaintHelper(project, target(args), {
            type: "dither_region",
            ...paintOptions(args),
            pattern: args.pattern,
            coverage: args.coverage,
            colors: args.colors.map((value) =>
              context.pixelColor(project, spriteIn(project, args.sprite_id), value),
            ),
          }),
        ),
      ),
  );
  register(
    "mirror_region",
    "Flip raw pixels inside the region on x or y, preserving bytes and restricting destinations to any supplied selection.",
    { ...paintFields, axis: z.enum(["x", "y"]) },
    async (args) =>
      edit(args.project_id, "Mirror region", (project) =>
        adapted(
          buildPaintHelper(project, target(args), {
            type: "mirror_region",
            ...paintOptions(args),
            axis: args.axis,
          }),
        ),
      ),
  );
  register(
    "recolor",
    "Replace exact raw matching colors in an explicit cel/region/selection as one Undo step.",
    { ...paintFields, from: color, to: color },
    async (args) =>
      edit(args.project_id, "Recolor", (project) => {
        const sprite = spriteIn(project, args.sprite_id);
        return adapted(
          buildPaintHelper(project, target(args), {
            type: "recolor",
            ...paintOptions(args),
            from: context.pixelColor(project, sprite, args.from),
            to: context.pixelColor(project, sprite, args.to),
          }),
        );
      }),
  );
  register(
    "clean_orphans",
    "Clear visible pixels with no visible 4/8-connected neighbor, preserving all other bytes.",
    { ...paintFields, neighbors },
    async (args) =>
      edit(args.project_id, "Clean orphans", (project) =>
        adapted(
          buildPaintHelper(project, target(args), {
            type: "clean_orphans",
            ...paintOptions(args),
            neighbors: args.neighbors,
          }),
        ),
      ),
  );
  register(
    "check_jaggies",
    "Report inconsistent pixel-edge step lengths using a deterministic heuristic. Read-only; it does not judge every stylistic line choice.",
    { ...targetFields, limit: z.number().int().min(1).max(4096).default(4096) },
    async (args) => {
      const current = await view(args.project_id);
      return result({
        project_id: args.project_id,
        revision: current.revision,
        pending: current.pending,
        changed: false,
        ...checkJaggies(current.project, target(args), args.limit),
      });
    },
    true,
  );
  register(
    "duplicate_and_shift",
    "Append copies of existing frames and shift the selected image cel in each copy. All copies form one Undo step.",
    {
      ...targetFields,
      frames: z.array(index).min(1).max(64),
      dx: coordinate,
      dy: coordinate,
      duration_ms: z.number().int().min(1).optional(),
    },
    async (args) =>
      edit(args.project_id, "Duplicate and shift", (project) =>
        adapted(
          buildAnimationHelper(project, target(args), {
            type: "duplicate_and_shift",
            frames: args.frames,
            dx: args.dx,
            dy: args.dy,
            ...(args.duration_ms === undefined ? {} : { durationMs: args.duration_ms }),
          }),
        ),
      ),
  );
  register(
    "tween_positions",
    "Interpolate integer cel offsets between existing keyframes. Preserve endpoints and existing interior pixels; fill missing interiors from the first key.",
    { ...targetFields, from: index, to: index },
    async (args) =>
      edit(args.project_id, "Tween positions", (project) =>
        adapted(
          buildAnimationHelper(project, target(args), {
            type: "tween_positions",
            from: args.from,
            to: args.to,
          }),
        ),
      ),
  );
  register(
    "walk_cycle_scaffold",
    "Append a deterministic offset scaffold from the source cel. This supplies frame structure and offsets, not generated character poses.",
    {
      ...targetFields,
      frames,
      step_x: coordinate.default(1),
      step_y: coordinate.default(1),
      duration_ms: duration,
    },
    async (args) =>
      edit(args.project_id, "Walk scaffold", (project) =>
        adapted(
          buildAnimationHelper(project, target(args), {
            type: "walk_cycle_scaffold",
            frames: args.frames,
            stepX: args.step_x,
            stepY: args.step_y,
            durationMs: args.duration_ms,
          }),
        ),
      ),
  );
  register(
    "generate_idle_bob",
    "Append source-cel copies with deterministic integer bob offsets and fixed timing.",
    {
      ...targetFields,
      frames,
      amplitude: z.number().int().min(0).max(64).default(1),
      duration_ms: duration,
    },
    async (args) =>
      edit(args.project_id, "Idle bob", (project) =>
        adapted(
          buildAnimationHelper(project, target(args), {
            type: "generate_idle_bob",
            frames: args.frames,
            amplitude: args.amplitude,
            durationMs: args.duration_ms,
          }),
        ),
      ),
  );
  register(
    "bounce_squash_stretch",
    "Append a nearest-sampled bounce/squash/stretch scaffold with integer dimensions and offsets.",
    {
      ...targetFields,
      frames,
      amplitude: z.number().int().min(0).max(64).default(2),
      strength: z.number().int().min(0).max(64).default(1),
      duration_ms: duration,
    },
    async (args) =>
      edit(args.project_id, "Bounce scaffold", (project) =>
        adapted(
          buildAnimationHelper(project, target(args), {
            type: "bounce_squash_stretch",
            frames: args.frames,
            amplitude: args.amplitude,
            strength: args.strength,
            durationMs: args.duration_ms,
          }),
        ),
      ),
  );
  register(
    "import_image",
    "Import one explicit local PNG path or canonical base64 PNG (4 MiB compressed cap). Nearest fit/quantization uses the existing target palette; one Undo step.",
    {
      ...targetFields,
      path: z.string().min(1).max(4096).optional(),
      base64: z
        .string()
        .min(1)
        .max(Math.ceil(MAX_IMPORT_BYTES / 3) * 4)
        .optional(),
      fit: z.enum(["none", "contain", "stretch"]).default("contain"),
      quantize: z.boolean().default(false),
      x: coordinate.default(0),
      y: coordinate.default(0),
    },
    async (args) => {
      const image = decodePng(await importBytes(args.path, args.base64));
      return edit(args.project_id, "Import image", (project) =>
        adapted(
          buildImportHelper(project, target(args), image, {
            fit: args.fit,
            quantize: args.quantize,
            x: args.x,
            y: args.y,
          }),
        ),
      );
    },
  );
  register(
    "trace_to_palette",
    "Map the target cel onto its existing palette without adding colors, as one Undo step.",
    targetFields,
    async (args) =>
      edit(args.project_id, "Trace to palette", (project) =>
        adapted(buildTraceHelper(project, target(args))),
      ),
  );
  register(
    "generate_template",
    "Create blank artwork plus visible non-exporting guide layers using explicit IDs. Native projects retain guides.",
    {
      project_id: id,
      sprite_id: id,
      layer_id: id,
      guide_layer_id: id,
      palette_id: id,
      size: z.union([z.literal(16), z.literal(32), z.literal(64)]),
      kind: z.enum(["character", "tile", "icon", "ui-button"]),
      colorMode: z.enum(["rgba", "indexed"]).default("rgba"),
      name: name.optional(),
    },
    async (args) =>
      edit(args.project_id, "Generate template", (project) =>
        adapted(
          buildTemplateHelper(project, {
            spriteId: args.sprite_id,
            layerId: args.layer_id,
            guideLayerId: args.guide_layer_id,
            paletteId: args.palette_id,
            size: args.size,
            kind: args.kind,
            colorMode: args.colorMode,
            ...(args.name === undefined ? {} : { name: args.name }),
          }),
        ),
      ),
  );
  register(
    "place_sprite",
    "Composite a source frame's artwork into an explicit target cel at integer coordinates. Transparent source leaves destination pixels; palette conversion uses target palette.",
    {
      ...targetFields,
      source_sprite_id: id,
      source_frame: index.default(0),
      x: coordinate,
      y: coordinate,
    },
    async (args) =>
      edit(args.project_id, "Place sprite", (project) =>
        adapted(
          buildPlaceSpriteHelper(project, target(args), {
            sourceSpriteId: args.source_sprite_id,
            sourceFrame: args.source_frame,
            x: args.x,
            y: args.y,
          }),
        ),
      ),
  );
  register(
    "render_onion_skin",
    "Return a capped integer-scaled onion preview of the requested frame. Read-only; may show staged edits.",
    {
      ...scope,
      frame: index,
      previous: z.number().int().min(0).max(8).default(1),
      next: z.number().int().min(0).max(8).default(1),
      opacity: z.number().int().min(0).max(255).default(96),
      scale: imageScale,
    },
    async (args) => {
      const current = await view(args.project_id);
      const sprite = spriteIn(current.project, args.sprite_id);
      const palette = current.project.palettes.find((value) => value.id === sprite.paletteId);
      const buffer = composite(sprite, args.frame, {
        ...(palette ? { palette } : {}),
        onionSkin: {
          previous: args.previous,
          next: args.next,
          opacity: args.opacity,
          previousTint: { r: 255, g: 64, b: 64, a: 255 },
          nextTint: { r: 64, g: 128, b: 255, a: 255 },
        },
      });
      const preview = renderPreview(
        buffer,
        args.scale === undefined ? undefined : { scale: args.scale },
      );
      return imageResult(
        context,
        {
          project_id: args.project_id,
          revision: current.revision,
          pending: current.pending,
          changed: false,
          width: preview.image.width,
          height: preview.image.height,
          scale: preview.scale,
        },
        encodePng(preview.image),
      );
    },
    true,
  );
  register(
    "create_spritesheet_from_tags",
    "Export selected named tag cycles in deterministic rows with real sheet metadata; artwork guides are excluded. Read-only, capped PNG.",
    {
      ...scope,
      tags: z.array(name).min(1).max(32).optional(),
      scale: z.number().int().min(1).max(16).default(1),
    },
    async (args) => {
      const current = await view(args.project_id);
      const sprite = spriteIn(current.project, args.sprite_id);
      const tags =
        args.tags === undefined
          ? sprite.tags
          : args.tags.map((name) => {
              const tag = sprite.tags.find((value) => value.name === name);
              if (!tag) throw new Error("Tag does not exist");
              return tag;
            });
      if (
        !tags.length ||
        tags.length > 32 ||
        new Set(tags.map((tag) => tag.name)).size !== tags.length
      )
        throw new Error("Select 1..32 distinct existing tags");
      if (
        tags.reduce(
          (count, tag) => count + (tag.to - tag.from + 1) * (tag.direction === "pingpong" ? 2 : 1),
          0,
        ) > 128
      )
        throw new Error("Tag sheet exceeds 128 frame visits; select fewer tags");
      const project = {
        ...current.project,
        sprites: current.project.sprites.map((item) =>
          item.id === sprite.id ? { ...item, tags } : item,
        ),
      };
      const sheet = exportSpriteSheet(project, sprite.id, { layout: "by-tag", scale: args.scale });
      return imageResult(
        context,
        {
          project_id: args.project_id,
          revision: current.revision,
          pending: current.pending,
          changed: false,
          width: sheet.image.width,
          height: sheet.image.height,
          metadata: JSON.parse(sheet.json),
        },
        sheet.png,
      );
    },
    true,
  );
}
