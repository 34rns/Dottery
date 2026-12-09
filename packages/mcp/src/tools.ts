import {
  blendModeSchema,
  canvasProposalSchema,
  cloneProject,
  colorModeSchema,
  createCel,
  createIndexedBuffer,
  createLayer,
  createProject,
  createRgbaBuffer,
  createSprite,
  deserializeProject,
  type PixelBuffer,
  type Project,
  type RGBA,
  reviewOnlyCommands,
  type Sprite,
  serializeProject,
} from "@dottery/core";
import { hexToRgba, rgbaToHex } from "@dottery/core/color";
import {
  type CelTarget,
  type CommandData,
  createCommand,
  encodePixelRuns,
  History,
  MAX_BULK_COMMANDS,
  MAX_COMMANDS,
  MAX_RAW_PIXELS,
  MAX_RAW_RUNS,
  type Patch,
  rawPixelRegionSchema,
  rawPixelRunsSchema,
  registry,
  serializeBuffer,
} from "@dottery/core/commands";
import { Compositor, composite, compositeLayers } from "@dottery/core/compositor";
import { encodePng } from "@dottery/core/formats";
import { copyRegion, getPixel, type Rect } from "@dottery/core/raster";
import {
  boundingBox,
  colorCounts,
  diffBuffers,
  findColor,
  regionText,
  renderAnimationInspection,
  renderPreview,
  symmetryMismatches,
  textBuffer,
  toRgba,
} from "@dottery/core/vision";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { registerAiReviewTools } from "./ai-review-tools.js";
import { registerArtDirection } from "./art-direction.js";
import { type DaemonClient, MAX_COMMAND_BYTES } from "./daemon-client.js";
import { registerEditorEdits } from "./editor-edits.js";
import { registerEditorViews } from "./editor-views.js";
import { registerEditorWorkflows } from "./editor-workflows.js";
import { compactToolError } from "./errors.js";
import { registerHelperTools } from "./helper-tools.js";
import { perceptionPng, registerPerceptionTools } from "./perception.js";
import { registerPrompts } from "./prompts.js";
import { registerQualityTools } from "./quality-tools.js";
import { registerReferenceTools } from "./reference-tools.js";
import { registerReferenceWorkflows } from "./reference-workflows.js";

export const MAX_RESULT_BYTES = 1024 * 1024;
export const MAX_EXPORT_BYTES = 256 * 1024;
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
const hex = z.string().regex(/^#?(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i);
const color = z
  .union([hex, z.number().int().min(0).max(255)])
  .describe(
    "Exact hex RGBA or existing palette index; indexed hex must already exist in the palette",
  );
const projectFields = {
  project_id: id.describe("Explicit daemon project ID from list_projects/open_project"),
};
const spriteFields = { ...projectFields, sprite_id: id };
const layerFields = { ...spriteFields, layer: id.describe("Exact layer ID, not its display name") };
const targetFields = { ...layerFields, frame: index.describe("Zero-based frame index") };
const rectFields = {
  x: coordinate,
  y: coordinate,
  width: z.number().int().min(1).max(8192),
  height: z.number().int().min(1).max(8192),
};
const historySchema = z.object({
  undoCount: index,
  redoCount: index,
  undoLabel: z.string().optional(),
  redoLabel: z.string().optional(),
});
const snapshotSchema = z.object({
  aiEpoch: index.optional(),
  projectId: id,
  revision: index,
  snapshot: z.string(),
  history: historySchema,
});
const mutationSchema = z.object({
  revision: index,
  history: historySchema,
  patch: z.unknown(),
  resync: z.boolean().optional(),
});
const watchDescription =
  "Playback: 'auto' or omission uses editor settings, true requests playback, false applies instantly.";
const watchSchema = z
  .union([z.literal("auto"), z.boolean()])
  .optional()
  .describe(watchDescription);
const targetWatchSchema = watchSchema.describe(`${watchDescription} Requires an edit target.`);
const batchWatchSchema = watchSchema.describe(
  "Override staged playback: 'auto' uses editor settings, true requests playback, false applies instantly. Omit to keep the staged preference.",
);
type WatchMode = Exclude<z.infer<typeof watchSchema>, undefined>;

// Only tools that submit through /commands can carry a playback preference.
const watchTools = new Set([
  "create_sprite",
  "set_pixels",
  "set_pixels_raw",
  "draw_line",
  "draw_rect",
  "draw_ellipse",
  "flood_fill",
  "clear_region",
  "draw_polyline",
  "add_layer",
  "remove_layer",
  "rename_layer",
  "set_layer_props",
  "add_frame",
  "duplicate_frame",
  "animation_quick_start",
  "transform",
  "clipboard_cut",
  "clipboard_paste",
  "set_tile",
  "stamp_tiles",
  "set_frame_duration",
  "create_tag",
  "set_palette",
  "add_color",
  "replace_color",
  "end_batch",
  "apply_operations",
  "draw_from_text",
  "outline",
  "shade_from_light",
  "apply_ramp",
  "dither_region",
  "mirror_region",
  "recolor",
  "clean_orphans",
  "duplicate_and_shift",
  "tween_positions",
  "walk_cycle_scaffold",
  "generate_idle_bob",
  "bounce_squash_stretch",
  "import_image",
  "trace_to_palette",
  "generate_template",
  "place_sprite",
  "update_reference",
  "remove_reference",
]);
const watchWithTargetTools = new Set(["reference_pixelate", "slice_reference_sheet"]);

function mergeWatch(previous?: WatchMode, next?: WatchMode): WatchMode | undefined {
  if (previous === false || next === false) return false;
  if (previous === true || next === true) return true;
  return previous ?? next;
}

const projectPath = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}`;
export type View = { project: Project; revision: number; pending: boolean; aiEpoch?: number };
export type Edit = {
  command: CommandData;
  details?: Record<string, unknown>;
  content?: CallToolResult["content"];
};
type RawEditOptions = { dry_run?: true | undefined; expected_revision?: number | undefined };
type RawChangeTarget = CelTarget & { bounds: Rect };

function summarizeRawChange(project: Project, patch: Patch) {
  const changed = patch.changes.length !== 0;
  const structural = patch.changes.some((change) => change.kind === "value");
  const targets: RawChangeTarget[] = [];
  let bounds: Rect | null = null;
  let truncated = false;
  if (structural) return { changed, structural, bounds, targets, truncated };

  for (const change of patch.changes) {
    if (change.kind !== "pixels") continue;
    let left = change.width;
    let top = change.height;
    let right = 0;
    let bottom = 0;
    for (const pixel of change.pixels) {
      const x = pixel.index % change.width;
      const y = Math.floor(pixel.index / change.width);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
    }
    const area = { x: left, y: top, width: right - left, height: bottom - top };
    if (bounds) {
      const x = Math.min(bounds.x, area.x);
      const y = Math.min(bounds.y, area.y);
      bounds = {
        x,
        y,
        width: Math.max(bounds.x + bounds.width, right) - x,
        height: Math.max(bounds.y + bounds.height, bottom) - y,
      };
    } else bounds = area;

    const { spriteId, layerId, frameIndex } = change.target;
    const sprite = project.sprites.find((sprite) => sprite.id === spriteId);
    const owner = sprite?.cels.find(
      (cel) => cel.layerId === layerId && cel.frameIndex === frameIndex,
    );
    for (const cel of sprite?.cels ?? []) {
      if (cel.buffer.data !== owner?.buffer.data) continue;
      if (targets.length === 64) {
        truncated = true;
        break;
      }
      targets.push({ spriteId, layerId: cel.layerId, frameIndex: cel.frameIndex, bounds: area });
    }
  }
  return { changed, structural, bounds, targets, truncated };
}

function previewRawChange(project: Project, command: CommandData, label: string) {
  const detached = cloneProject(project);
  const history = new History(detached, { maxEntries: 1 });
  const patch = history.execute(command, { label });
  if (patch.changes.length && history.undoCount === 0)
    throw new RangeError("Edit exceeds the Undo history limit");
  return summarizeRawChange(detached, patch);
}

function stagedBatchCommand(commands: CommandData[], allowBulk: boolean): CommandData {
  if (allowBulk) {
    const leaves: Exclude<CommandData, { type: "Batch" }>[] = [];
    let count = 1;
    let requireUndo = false;
    const collect = (command: CommandData): void => {
      count++;
      if (command.type === "Batch") {
        requireUndo ||= command.params.requireUndo === true;
        for (const child of command.params.commands) collect(child);
      } else leaves.push(command);
    };
    for (const command of commands) collect(command);
    if (count > MAX_COMMANDS)
      return validated({
        type: "Batch",
        params: { bulk: true, commands: leaves, ...(requireUndo ? { requireUndo: true } : {}) },
      });
  }
  return validated({ type: "Batch", params: { commands } });
}

export type RegisterTool = <S extends z.ZodRawShape>(
  toolName: string,
  description: string,
  shape: S,
  handler: (args: z.infer<z.ZodObject<S>>) => Promise<CallToolResult>,
  readOnly?: boolean,
  outputSchema?: z.ZodType,
) => void;

function validated(input: unknown): CommandData {
  const command = createCommand(input);
  return { type: command.type, params: command.params } as CommandData;
}
function spriteIn(project: Project, spriteId: string): Sprite {
  const sprite = project.sprites.find((sprite) => sprite.id === spriteId);
  if (!sprite)
    throw new Error(
      "Sprite does not exist; use get_sprite_info with a sprite ID from list_projects",
    );
  return sprite;
}
function paletteIn(project: Project, paletteId: string) {
  const palette = project.palettes.find((palette) => palette.id === paletteId);
  if (!palette)
    throw new Error("Palette does not exist; use an existing palette_id from get_sprite_info");
  return palette;
}
function pixelColor(project: Project, sprite: Sprite, value: string | number): RGBA | number {
  const palette = paletteIn(project, sprite.paletteId);
  if (typeof value === "number") {
    const entry = palette.colors[value];
    if (!entry) throw new Error("Palette index does not exist; call get_palette first");
    return sprite.colorMode === "indexed" ? value : entryChannels(entry);
  }
  const rgba = hexToRgba(value);
  if (sprite.colorMode === "rgba") return rgba;
  const found =
    rgba.a === 0
      ? 0
      : palette.colors.findIndex(
          (entry, i) => i > 0 && rgbaToHex(entryChannels(entry)) === rgbaToHex(rgba),
        );
  if (found < 0)
    throw new Error(
      "Hex color is absent from this indexed palette; add_color first or use an existing palette index",
    );
  return found;
}
function entryChannels(entry: RGBA): RGBA {
  return { r: entry.r, g: entry.g, b: entry.b, a: entry.a };
}
function blankCel(sprite: Sprite, layerId: string, frameIndex: number) {
  return validated({
    type: "SetCel",
    params: {
      target: { spriteId: sprite.id, layerId, frameIndex },
      buffer: serializeBuffer(
        sprite.colorMode === "rgba"
          ? createRgbaBuffer(sprite.width, sprite.height)
          : createIndexedBuffer(sprite.width, sprite.height),
      ),
    },
  });
}
function drawing(
  project: Project,
  args: { sprite_id: string; layer: string; frame: number },
  build: (sprite: Sprite) => unknown,
): Edit {
  const sprite = spriteIn(project, args.sprite_id);
  const command = validated(build(sprite));
  return {
    command: sprite.cels.some((cel) => cel.layerId === args.layer && cel.frameIndex === args.frame)
      ? command
      : validated({
          type: "Batch",
          params: { commands: [blankCel(sprite, args.layer, args.frame), command] },
        }),
  };
}
function target(args: { sprite_id: string; layer: string; frame: number }) {
  return { spriteId: args.sprite_id, layerId: args.layer, frameIndex: args.frame };
}

const visionRegion = z.strictObject({
  x: z.number().int().min(0).max(2047),
  y: z.number().int().min(0).max(2047),
  width: z.number().int().min(1).max(2048),
  height: z.number().int().min(1).max(2048),
});
type VisionTarget = { sprite_id: string; layer?: string; frame: number; region?: Rect };
function visionBuffer(project: Project, args: VisionTarget): PixelBuffer {
  const sprite = spriteIn(project, args.sprite_id);
  if (!sprite.frames[args.frame]) throw new Error("Frame does not exist");
  const palette = paletteIn(project, sprite.paletteId);
  const layer =
    args.layer === undefined ? undefined : sprite.layers.find((layer) => layer.id === args.layer);
  if (args.layer !== undefined && !layer)
    throw new Error("Layer does not exist; inspect get_sprite_info");
  let buffer: PixelBuffer;
  if (layer?.type === "image") {
    buffer =
      sprite.cels.find((cel) => cel.layerId === layer.id && cel.frameIndex === args.frame)
        ?.buffer ??
      (sprite.colorMode === "indexed"
        ? createIndexedBuffer(sprite.width, sprite.height)
        : createRgbaBuffer(sprite.width, sprite.height));
  } else if (args.region && !layer) {
    return new Compositor().compositeRegion(sprite, args.frame, args.region, { palette });
  } else if (layer) {
    return compositeLayers(sprite, args.frame, [layer.id], {
      palette,
      ...(args.region === undefined ? {} : { region: args.region }),
    });
  } else {
    buffer = composite(sprite, args.frame, { palette });
  }
  if (!args.region) return buffer;
  const rect = args.region;
  if (rect.x + rect.width > buffer.width || rect.y + rect.height > buffer.height)
    throw new Error("Vision region must lie inside the addressed canvas");
  const cropped = copyRegion(buffer, rect);
  if (!cropped) throw new Error("Vision region must not be empty");
  return cropped;
}
const wireColor = (value: RGBA | number) => (typeof value === "number" ? value : rgbaToHex(value));

export function registerTools(
  server: McpServer,
  client: DaemonClient,
  origin: `ai:${string}`,
): void {
  const toolNames = new Set<string>();
  let batch:
    | {
        projectId: string;
        revision: number;
        label: string;
        commands: CommandData[];
        view: View;
        history: History;
        raw: boolean;
        watch?: WatchMode;
      }
    | undefined;
  let tail: Promise<unknown> = Promise.resolve();
  // The serialized handler owns this preference until its async work finishes.
  let callWatch: WatchMode | undefined;
  let callAiEpoch: number | undefined;
  const result = (
    data: Record<string, unknown>,
    extra: CallToolResult["content"] = [],
  ): CallToolResult => {
    const structuredContent = { origin, ...data };
    const output: CallToolResult = {
      content: [{ type: "text", text: JSON.stringify(structuredContent) }, ...extra],
      structuredContent,
    };
    if (Buffer.byteLength(JSON.stringify(output)) > MAX_RESULT_BYTES)
      throw new Error(
        "MCP result exceeds 1 MiB; request fewer frames, smaller scale, or a smaller project summary",
      );
    return output;
  };
  const view = async (projectId: string): Promise<View> => {
    if (batch?.projectId === projectId) return batch.view;
    const value = snapshotSchema.parse(await client.json(projectPath(projectId)));
    return {
      project: deserializeProject(value.snapshot),
      revision: value.revision,
      aiEpoch: callAiEpoch ?? value.aiEpoch ?? 0,
      pending: false,
    };
  };
  const commandBody = (
    command: CommandData,
    label: string,
    expectedRevision: number,
    watch?: WatchMode,
    expectedAiEpoch = 0,
  ) => ({
    origin,
    command,
    label,
    expectedRevision,
    expectedAiEpoch,
    ...(watch === undefined ? {} : { watch }),
  });
  const checkCommandBytes = (body: ReturnType<typeof commandBody>, pending = false): void => {
    if (Buffer.byteLength(JSON.stringify(body)) > MAX_COMMAND_BYTES)
      throw new Error(
        pending
          ? "Batch exceeds 1 MiB; end this batch before adding more operations"
          : "Command exceeds 1 MiB; send fewer operations/pixels",
      );
  };
  const post = async (projectId: string, body: ReturnType<typeof commandBody>) =>
    mutationSchema.parse(await client.json(`${projectPath(projectId)}/commands`, body));
  const edit = async (
    projectId: string,
    label: string,
    build: (project: Project, current: View) => Edit | Promise<Edit>,
    raw?: RawEditOptions,
  ): Promise<CallToolResult> => {
    if (batch && batch.projectId !== projectId)
      throw new Error("A batch is open for another project; end_batch for that project first");
    const current = await view(projectId);
    if (raw?.expected_revision !== undefined && raw.expected_revision !== current.revision)
      throw new Error("Project revision changed; inspect current state and rebuild the edit");
    const { command: input, details, content } = await build(current.project, current);
    const command = validated(input);
    const commands = batch ? [...batch.commands, command] : [command];
    const watch = batch ? mergeWatch(batch.watch, callWatch) : callWatch;
    const combined = batch ? stagedBatchCommand(commands, batch.raw || raw !== undefined) : command;
    const body = commandBody(
      combined,
      batch?.label ?? label,
      current.revision,
      watch,
      current.aiEpoch,
    );
    checkCommandBytes(body, batch !== undefined);
    if (raw?.dry_run) {
      const summary = previewRawChange(current.project, command, body.label);
      return result({
        project_id: projectId,
        revision: current.revision,
        // A staged delta can cancel earlier edits without advancing the committed revision.
        ...(current.pending
          ? {}
          : { predicted_revision: current.revision + Number(summary.changed) }),
        pending: current.pending,
        dry_run: true,
        ...summary,
      });
    }
    if (batch) {
      const patch = batch.history.execute(command);
      const summary = raw ? summarizeRawChange(batch.view.project, patch) : undefined;
      batch.commands = commands;
      batch.watch = watch;
      batch.raw ||= raw !== undefined;
      return result(
        {
          project_id: projectId,
          revision: batch.revision,
          pending: true,
          queued: commands.length,
          ...summary,
          changed: false,
          ...details,
        },
        content,
      );
    }
    // The conditional daemon POST applies to this same revision, including when its patch is too
    // large for the response. Detached History also verifies that the edit can keep its Undo.
    const summary = raw ? previewRawChange(current.project, command, label) : undefined;
    const output = await post(projectId, body);
    return result(
      {
        project_id: projectId,
        revision: output.revision,
        ...summary,
        changed: output.resync === true || output.patch !== null,
        history: output.history,
        ...details,
      },
      content,
    );
  };
  const register = <S extends z.ZodRawShape>(
    toolName: string,
    description: string,
    shape: S,
    handler: (args: z.infer<z.ZodObject<S>>) => Promise<CallToolResult>,
    readOnly = false,
    outputSchema?: z.ZodType,
  ) => {
    const wireName = `dottery_${toolName}`;
    const schema = z.strictObject(shape);
    const needsTarget = watchWithTargetTools.has(toolName);
    const supportsWatch = needsTarget || watchTools.has(toolName);
    const watchField =
      toolName === "end_batch" ? batchWatchSchema : needsTarget ? targetWatchSchema : watchSchema;
    const inputSchema = supportsWatch ? schema.extend({ watch: watchField }) : schema;
    server.registerTool<z.ZodType, typeof inputSchema>(
      wireName,
      {
        title: toolName.replaceAll("_", " "),
        description: `${description} Pixel edits use integer cel-local coordinates: top-left origin, x right, y down. Vision reads use the coordinate space specified above. Returns compact JSON with ai origin and committed revision; pending means no daemon edit yet.`,
        inputSchema,
        ...(outputSchema === undefined ? {} : { outputSchema }),
        annotations: {
          readOnlyHint: readOnly,
          destructiveHint: !readOnly,
          idempotentHint: readOnly,
          openWorldHint: false,
        },
      },
      async (args: Record<string, unknown>) => {
        // Read the server epoch at ingress, independently of older operations in this MCP queue.
        const projectId = args.project_id;
        const fence =
          !readOnly &&
          toolName !== "create_project" &&
          typeof projectId === "string" &&
          projectId.length > 0 &&
          projectId.length <= 128
            ? client
                .json(`${projectPath(projectId)}/ai?epoch=1`)
                .then((data) => ({ epoch: z.object({ epoch: index }).parse(data).epoch }))
                .catch((error: unknown) => ({ error }))
            : undefined;
        const run = async (): Promise<CallToolResult> => {
          try {
            const receipt = await fence;
            if (receipt && "error" in receipt) {
              if (toolName === "end_batch" && batch?.projectId !== projectId)
                throw new Error("No batch is open for this project");
              if (batch && batch.projectId !== projectId)
                throw new Error(
                  "A batch is open for another project; end_batch for that project first",
                );
              throw receipt.error;
            }
            callAiEpoch = receipt?.epoch;
            if (!supportsWatch) return await handler(schema.parse(args));
            const { watch, ...toolArgs } = args;
            callWatch = watchSchema.parse(watch);
            if (callWatch !== undefined && needsTarget && toolArgs.target === undefined)
              throw new Error("watch requires an edit target for this tool");
            return await handler(schema.parse(toolArgs));
          } catch (error) {
            const message =
              error instanceof z.ZodError
                ? error.issues
                    .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
                    .join("; ")
                    .slice(0, 1500)
                : error instanceof Error
                  ? error.message.slice(0, 1500)
                  : "Tool failed";
            return compactToolError(origin, message);
          } finally {
            callWatch = undefined;
            callAiEpoch = undefined;
          }
        };
        const pending = tail.then(run);
        tail = pending.catch(() => undefined);
        return pending;
      },
    );
    toolNames.add(wireName);
  };
  register(
    "list_projects",
    "List live daemon projects and their sprite IDs. Open an existing native file if the list is empty.",
    {},
    async () => {
      const listing = z
        .object({
          projects: z.array(
            z.object({ id, name: z.string(), revision: index, path: z.string().optional() }),
          ),
        })
        .parse(await client.json("/api/projects"));
      const projects = [];
      for (const item of listing.projects) {
        const current = await view(item.id);
        projects.push({
          ...item,
          revision: current.revision,
          sprites: current.project.sprites.map((sprite) => ({
            id: sprite.id,
            name: sprite.name,
            palette_id: sprite.paletteId,
          })),
        });
      }
      return result({ projects, changed: false });
    },
    true,
  );
  register(
    "open_project",
    "Open a local .dottery or compatible .pforge project in the daemon; returns its explicit project ID. Existing loaded IDs reject.",
    { path: z.string().min(1).max(4096) },
    async (args) => {
      if (batch) throw new Error("End the current batch before opening a project");
      const output = snapshotSchema.parse(await client.json("/api/projects/open", args));
      const project = deserializeProject(output.snapshot);
      return result({
        project_id: output.projectId,
        revision: output.revision,
        changed: false,
        sprites: project.sprites.map((sprite) => ({
          id: sprite.id,
          name: sprite.name,
          palette_id: sprite.paletteId,
        })),
      });
    },
  );
  register(
    "create_sprite",
    "Create a transparent sprite and initial image cel as one undo step in an existing project. palette_id must already exist.",
    {
      ...projectFields,
      width: z.number().int().min(1).max(2048),
      height: z.number().int().min(1).max(2048),
      colorMode: z.enum(["rgba", "indexed"]),
      palette_id: id,
      name: name.optional(),
    },
    async (args) =>
      edit(args.project_id, "Create sprite", (project) => {
        paletteIn(project, args.palette_id);
        const sprite = createSprite({
          width: args.width,
          height: args.height,
          colorMode: args.colorMode,
          paletteId: args.palette_id,
          ...(args.name === undefined ? {} : { name: args.name }),
        });
        const layer = sprite.layers[0];
        if (!layer) throw new Error("Sprite factory produced no initial layer");
        sprite.cels = [
          createCel({
            layerId: layer.id,
            frameIndex: 0,
            buffer:
              sprite.colorMode === "rgba"
                ? createRgbaBuffer(sprite.width, sprite.height)
                : createIndexedBuffer(sprite.width, sprite.height),
          }),
        ];
        const serialized = JSON.parse(
          serializeProject(createProject({ palettes: project.palettes, sprites: [sprite] })),
        ) as { sprites: unknown[] };
        return {
          command: validated({ type: "AddSprite", params: { sprite: serialized.sprites[0] } }),
          details: { sprite_id: sprite.id, layer: layer.id, frame: 0 },
        };
      }),
  );
  register(
    "save_project",
    "Atomically save the entire live project to a local native file. Omit path only after an earlier open/save established it.",
    { ...projectFields, path: z.string().min(1).max(4096).optional() },
    async (args) => {
      if (batch) throw new Error("End the batch before saving; staged edits are not saved");
      const saved = z
        .object({ path: z.string(), revision: index })
        .parse(
          await client.json(
            `${projectPath(args.project_id)}/save`,
            args.path === undefined ? {} : { path: args.path },
          ),
        );
      return result({ ...saved, project_id: args.project_id, changed: false });
    },
  );
  register(
    "get_sprite_info",
    "Read exact dimensions, cel offsets, layers, frames, tags, palette and tilemap layout. Use IDs from this result for edits.",
    spriteFields,
    async (args) => {
      const current = await view(args.project_id);
      const sprite = spriteIn(current.project, args.sprite_id);
      return result({
        project_id: args.project_id,
        revision: current.revision,
        pending: current.pending,
        changed: false,
        sprite: {
          ...sprite,
          cels: sprite.cels.map((cel) => ({
            layer: cel.layerId,
            frame: cel.frameIndex,
            x: cel.x,
            y: cel.y,
            width: cel.buffer.width,
            height: cel.buffer.height,
            ...(cel.linkedTo ? { linkedTo: cel.linkedTo } : {}),
          })),
          tilemaps: sprite.tilemaps?.map((map) => ({
            layer: map.layerId,
            columns: map.columns,
            rows: map.rows,
            tileWidth: map.tileWidth,
            tileHeight: map.tileHeight,
            tileCount: map.tiles.length,
          })),
          palette: paletteIn(current.project, sprite.paletteId),
        },
      });
    },
    true,
  );
  register(
    "set_pixels",
    "Set exact RGBA/index bytes at listed pixels. Clips coordinates outside the addressed cel; creates a blank missing image cel in the same undo step.",
    {
      ...targetFields,
      pixels: z
        .array(z.strictObject({ x: coordinate, y: coordinate, color }))
        .min(1)
        .max(65536),
    },
    async (args) =>
      edit(args.project_id, "Set pixels", (project) =>
        drawing(project, args, (sprite) => ({
          type: "SetPixels",
          params: {
            target: target(args),
            pixels: args.pixels.map((pixel) => ({
              ...pixel,
              color: pixelColor(project, sprite, pixel.color),
            })),
          },
        })),
      ),
  );
  register(
    "draw_line",
    "Draw a gap-free integer Bresenham line between inclusive endpoints.",
    { ...targetFields, x1: coordinate, y1: coordinate, x2: coordinate, y2: coordinate, color },
    async (args) =>
      edit(args.project_id, "Draw line", (project) =>
        drawing(project, args, (sprite) => ({
          type: "DrawLine",
          params: {
            target: target(args),
            from: { x: args.x1, y: args.y1 },
            to: { x: args.x2, y: args.y2 },
            color: pixelColor(project, sprite, args.color),
          },
        })),
      ),
  );
  for (const [toolName, type] of [
    ["draw_rect", "DrawRect"],
    ["draw_ellipse", "DrawEllipse"],
  ] as const)
    register(
      toolName,
      `Draw an exact ${toolName === "draw_rect" ? "rectangle" : "midpoint ellipse"}; width/height count pixels. filled defaults false.`,
      { ...targetFields, ...rectFields, color, filled: z.boolean().default(false) },
      async (args) =>
        edit(args.project_id, toolName, (project) =>
          drawing(project, args, (sprite) => ({
            type,
            params: {
              target: target(args),
              rect: { x: args.x, y: args.y, width: args.width, height: args.height },
              color: pixelColor(project, sprite, args.color),
              options: { filled: args.filled },
            },
          })),
        ),
    );
  register(
    "flood_fill",
    "Replace seed-connected color using scanline fill. tolerance is inclusive byte distance; contiguous defaults true.",
    {
      ...targetFields,
      x: coordinate,
      y: coordinate,
      color,
      tolerance: z.number().int().min(0).max(255).default(0),
      contiguous: z.boolean().default(true),
    },
    async (args) =>
      edit(args.project_id, "Flood fill", (project) =>
        drawing(project, args, (sprite) => ({
          type: "FloodFill",
          params: {
            target: target(args),
            seed: { x: args.x, y: args.y },
            color: pixelColor(project, sprite, args.color),
            options: { tolerance: args.tolerance, contiguous: args.contiguous },
          },
        })),
      ),
  );
  register(
    "clear_region",
    "Set a rectangular region to transparent zero; preserves pixels outside it.",
    { ...targetFields, ...rectFields },
    async (args) =>
      edit(args.project_id, "Clear region", (project) =>
        drawing(project, args, () => ({
          type: "ClearRegion",
          params: {
            target: target(args),
            rect: { x: args.x, y: args.y, width: args.width, height: args.height },
          },
        })),
      ),
  );
  register(
    "draw_polyline",
    "Draw connected inclusive Bresenham segments as one undo step. At most 512 points; one point draws one pixel.",
    {
      ...targetFields,
      points: z
        .array(z.strictObject({ x: coordinate, y: coordinate }))
        .min(1)
        .max(512),
      color,
    },
    async (args) =>
      edit(args.project_id, "Draw polyline", (project) =>
        drawing(project, args, (sprite) => {
          const converted = pixelColor(project, sprite, args.color);
          const firstPoint = args.points[0];
          if (!firstPoint) throw new Error("Polyline requires at least one point");
          const commands = args.points.slice(1).map((to, i) => ({
            type: "DrawLine",
            params: { target: target(args), from: args.points[i], to, color: converted },
          }));
          if (!commands.length)
            commands.push({
              type: "DrawLine",
              params: {
                target: target(args),
                from: firstPoint,
                to: firstPoint,
                color: converted,
              },
            });
          return { type: "Batch", params: { commands } };
        }),
      ),
  );
  register(
    "add_layer",
    "Add an image layer (or group). Missing image cels are created when drawing. IDs must be globally unique.",
    {
      ...spriteFields,
      layer_id: id,
      name,
      type: z.enum(["image", "group"]).default("image"),
      parent_id: id.optional(),
      index: index.optional(),
    },
    async (args) =>
      edit(args.project_id, "Add layer", () => ({
        command: validated({
          type: "AddLayer",
          params: {
            spriteId: args.sprite_id,
            layer: createLayer({
              id: args.layer_id,
              name: args.name,
              type: args.type,
              ...(args.parent_id === undefined ? {} : { parentId: args.parent_id }),
            }),
            ...(args.index === undefined ? {} : { index: args.index }),
          },
        }),
      })),
  );
  register(
    "remove_layer",
    "Remove this layer and its cels/subtree through core history. Undo restores content.",
    layerFields,
    async (args) =>
      edit(args.project_id, "Remove layer", () => ({
        command: validated({
          type: "RemoveLayer",
          params: { spriteId: args.sprite_id, layerId: args.layer },
        }),
      })),
  );
  register(
    "rename_layer",
    "Change a layer display name; its ID remains stable.",
    { ...layerFields, name },
    async (args) =>
      edit(args.project_id, "Rename layer", () => ({
        command: validated({
          type: "RenameLayer",
          params: { spriteId: args.sprite_id, layerId: args.layer, name: args.name },
        }),
      })),
  );
  register(
    "set_layer_props",
    "Set visibility, lock, byte opacity or blend mode. Locked shared content remains protected.",
    {
      ...layerFields,
      visible: z.boolean().optional(),
      locked: z.boolean().optional(),
      opacity: z.number().int().min(0).max(255).optional(),
      blend_mode: blendModeSchema.optional(),
    },
    async (args) =>
      edit(args.project_id, "Layer properties", () => ({
        command: validated({
          type: "SetLayerProperties",
          params: {
            spriteId: args.sprite_id,
            layerId: args.layer,
            ...(args.visible === undefined ? {} : { visible: args.visible }),
            ...(args.locked === undefined ? {} : { locked: args.locked }),
            ...(args.opacity === undefined ? {} : { opacity: args.opacity }),
            ...(args.blend_mode === undefined ? {} : { blendMode: args.blend_mode }),
          },
        }),
      })),
  );
  register(
    "add_frame",
    "Insert an empty frame (append by default). Drawing creates missing image cels atomically.",
    { ...spriteFields, index: index.optional(), duration_ms: z.number().int().min(1).default(100) },
    async (args) =>
      edit(args.project_id, "Add frame", () => ({
        command: validated({
          type: "AddFrame",
          params: {
            spriteId: args.sprite_id,
            durationMs: args.duration_ms,
            ...(args.index === undefined ? {} : { index: args.index }),
          },
        }),
      })),
  );
  register(
    "duplicate_frame",
    "Copy a frame including its cels. Insert immediately after it by default.",
    { ...spriteFields, frame: index, index: index.optional() },
    async (args) =>
      edit(args.project_id, "Duplicate frame", () => ({
        command: validated({
          type: "DuplicateFrame",
          params: {
            spriteId: args.sprite_id,
            frameIndex: args.frame,
            ...(args.index === undefined ? {} : { index: args.index }),
          },
        }),
      })),
  );
  register(
    "set_frame_duration",
    "Set a frame duration in positive integer milliseconds.",
    { ...spriteFields, frame: index, duration_ms: z.number().int().min(1) },
    async (args) =>
      edit(args.project_id, "Frame duration", () => ({
        command: validated({
          type: "SetFrameDuration",
          params: {
            spriteId: args.sprite_id,
            frameIndex: args.frame,
            durationMs: args.duration_ms,
          },
        }),
      })),
  );
  register(
    "create_tag",
    "Name an inclusive frame range; repeat is total cycles, zero is unbounded.",
    {
      ...spriteFields,
      name,
      from: index,
      to: index,
      direction: z.enum(["forward", "reverse", "pingpong"]).default("forward"),
      repeat: index.default(0),
    },
    async (args) =>
      edit(args.project_id, "Create tag", () => ({
        command: validated({
          type: "CreateTag",
          params: {
            spriteId: args.sprite_id,
            tag: {
              name: args.name,
              from: args.from,
              to: args.to,
              direction: args.direction,
              repeat: args.repeat,
            },
          },
        }),
      })),
  );
  register(
    "get_palette",
    "Read palette entries as exact hex with zero-based indices.",
    { ...projectFields, palette_id: id },
    async (args) => {
      const current = await view(args.project_id);
      const palette = paletteIn(current.project, args.palette_id);
      return result({
        project_id: args.project_id,
        revision: current.revision,
        pending: current.pending,
        changed: false,
        palette: {
          id: palette.id,
          name: palette.name,
          colors: palette.colors.map((entry, index) => ({
            index,
            hex: rgbaToHex(entryChannels(entry)),
            ...(entry.name === undefined ? {} : { name: entry.name }),
          })),
        },
      });
    },
    true,
  );
  register(
    "set_palette",
    "Replace existing palette entries. Indexed entry zero must remain transparent; automatic remap rejects color loss. Optional complete remap explicitly permits index changes.",
    {
      ...projectFields,
      palette_id: id,
      colors: z.array(hex).min(1).max(256),
      name: name.optional(),
      remap: z.array(z.number().int().min(0).max(255)).min(1).max(256).optional(),
    },
    async (args) =>
      edit(args.project_id, "Set palette", () => ({
        command: validated({
          type: "SetPalette",
          params: {
            paletteId: args.palette_id,
            colors: args.colors.map(hexToRgba),
            ...(args.name === undefined ? {} : { name: args.name }),
            ...(args.remap === undefined ? {} : { remap: args.remap }),
          },
        }),
      })),
  );
  register(
    "add_color",
    "Append an exact hex color to an existing palette, up to 256 entries.",
    { ...projectFields, palette_id: id, color: hex },
    async (args) =>
      edit(args.project_id, "Add color", () => ({
        command: validated({
          type: "EditPalette",
          params: {
            paletteId: args.palette_id,
            operation: { type: "add", color: hexToRgba(args.color) },
          },
        }),
      })),
  );
  register(
    "replace_color",
    "Replace exact matching color in one image cel. Shared/locked cel protection applies.",
    { ...targetFields, from: color, to: color },
    async (args) =>
      edit(args.project_id, "Replace color", (project) => {
        const sprite = spriteIn(project, args.sprite_id);
        return {
          command: validated({
            type: "ReplaceColor",
            params: {
              target: target(args),
              from: pixelColor(project, sprite, args.from),
              to: pixelColor(project, sprite, args.to),
            },
          }),
        };
      }),
  );
  for (const operation of ["undo", "redo"] as const)
    register(
      operation,
      `${operation} one shared daemon history entry, including user entries. End any open batch first.`,
      projectFields,
      async (args) => {
        if (batch) throw new Error("End the batch before changing shared history");
        const output = mutationSchema.parse(
          await client.json(`${projectPath(args.project_id)}/${operation}`, {
            origin,
            expectedAiEpoch: callAiEpoch,
          }),
        );
        return result({
          project_id: args.project_id,
          revision: output.revision,
          changed: output.resync === true || output.patch !== null,
          history: output.history,
        });
      },
    );
  register(
    "begin_batch",
    "Stage multiple subsequent editing calls in this MCP process. No daemon mutation occurs until end_batch. Reads show staged state; other clients continue editing.",
    { ...projectFields, label: name },
    async (args) => {
      if (batch) throw new Error("A batch is already open; nested batches are not allowed");
      const current = await view(args.project_id);
      current.pending = true;
      batch = {
        projectId: args.project_id,
        revision: current.revision,
        label: args.label,
        commands: [],
        view: current,
        history: new History(current.project, { maxEntries: 1 }),
        raw: false,
      };
      return result({
        project_id: args.project_id,
        revision: current.revision,
        pending: true,
        changed: false,
      });
    },
  );
  register(
    "end_batch",
    "Commit staged commands as ONE undo step. Empty/stale batches reject and are discarded. End always discards staging before a network attempt; inspect before retrying failures.",
    projectFields,
    async (args) => {
      if (!batch || batch.projectId !== args.project_id)
        throw new Error("No batch is open for this project");
      const pending = batch;
      batch = undefined;
      if (!pending.commands.length)
        throw new Error("Empty batch discarded; begin a new batch and queue edits first");
      const current = await view(args.project_id);
      if (current.revision !== pending.revision)
        throw new Error(
          "Project revision changed during batch; staging discarded. Inspect current state and rebuild the batch",
        );
      const command = stagedBatchCommand(pending.commands, pending.raw);
      const body = commandBody(
        command,
        pending.label,
        pending.revision,
        callWatch ?? pending.watch,
        pending.view.aiEpoch,
      );
      checkCommandBytes(body);
      const summary = pending.raw
        ? previewRawChange(current.project, command, body.label)
        : undefined;
      const output = await post(args.project_id, body);
      return result({
        project_id: args.project_id,
        revision: output.revision,
        ...summary,
        changed: output.resync === true || output.patch !== null,
        history: output.history,
      });
    },
  );
  const commandTypes = Object.keys(registry).filter(
    (type) => type !== "Batch" && !reviewOnlyCommands.some((internal) => internal === type),
  ) as [string, ...string[]];
  register(
    "get_pins",
    "Read canvas review pins in sprite coordinates.",
    { ...spriteFields, include_resolved: z.boolean().default(false) },
    async ({ project_id, sprite_id, include_resolved }) => {
      const current = await view(project_id);
      const sprite = spriteIn(current.project, sprite_id);
      const pins = sprite.layers
        .flatMap((layer) => layer.pins ?? [])
        .filter(({ resolved }) => include_resolved || !resolved);
      return result({
        project_id,
        sprite_id,
        revision: current.revision,
        pending: current.pending,
        changed: false,
        pins,
      });
    },
    true,
  );
  register(
    "resolve_pin",
    "Resolve an explicit sprite pin and optionally leave a short resolution note.",
    { ...spriteFields, pin_id: id, note: z.string().trim().max(256).optional() },
    ({ project_id, sprite_id, pin_id, note }) =>
      edit(project_id, "Resolve canvas pin", () => ({
        command: {
          type: "ResolveCanvasPin",
          params: { spriteId: sprite_id, pinId: pin_id, ...(note === undefined ? {} : { note }) },
        },
      })),
  );
  register(
    "clear_pins",
    "Clear pins on one sprite through shared Undo.",
    spriteFields,
    ({ project_id, sprite_id }) =>
      edit(project_id, "Clear canvas pins", () => ({
        command: { type: "ClearCanvasPins", params: { spriteId: sprite_id } },
      })),
  );
  register(
    "propose_change",
    "Submit detached artwork changes for browser approval; this does not edit committed artwork.",
    {
      ...spriteFields,
      frame: index.default(0),
      label: z.string().trim().min(1).max(128),
      operations: z
        .array(
          z.strictObject({ type: z.enum(commandTypes), params: z.record(z.string(), z.unknown()) }),
        )
        .min(1)
        .max(512),
    },
    async ({ project_id, sprite_id, frame, label, operations }) => {
      if (batch) throw new Error("Finish staging before proposing a change");
      const proposal = canvasProposalSchema.parse(
        await client.json(`${projectPath(project_id)}/proposals`, {
          type: "propose",
          spriteId: sprite_id,
          frame,
          label,
          operations,
          expectedAiEpoch: callAiEpoch,
        }),
      );
      return result({
        project_id,
        proposal_id: proposal.id,
        revision: proposal.baseRevision,
        decision: proposal.decision,
        changed: false,
      });
    },
  );
  register(
    "get_proposal_result",
    "Read the outcome of an explicit change proposal.",
    { ...projectFields, proposal_id: id },
    async ({ project_id, proposal_id }) => {
      const proposal = canvasProposalSchema.parse(
        await client.json(
          `${projectPath(project_id)}/proposals?id=${encodeURIComponent(proposal_id)}`,
        ),
      );
      return result({
        project_id,
        proposal_id: proposal.id,
        base_revision: proposal.baseRevision,
        decision: proposal.decision,
        changed: proposal.decision === "accepted",
      });
    },
    true,
  );

  register(
    "apply_operations",
    "Apply up to 10,000 public core leaf command descriptors in one Undo, within the 1 MiB command limit. Use core camelCase params; nested Batch is excluded. dry_run: true returns the predicted change without queuing or committing it.",
    {
      ...projectFields,
      label: name.default("AI operations"),
      expected_revision: index.optional(),
      dry_run: z.literal(true).optional(),
      operations: z
        .array(
          z.strictObject({ type: z.enum(commandTypes), params: z.record(z.string(), z.unknown()) }),
        )
        .min(1)
        .max(MAX_BULK_COMMANDS),
    },
    async (args) => {
      if (Buffer.byteLength(JSON.stringify(args.operations)) > MAX_COMMAND_BYTES)
        throw new Error("Command exceeds 1 MiB; send fewer operations/pixels");
      return edit(
        args.project_id,
        args.label,
        () => ({
          command: validated({
            type: "Batch",
            params: {
              commands: args.operations,
              ...(args.operations.length >= MAX_COMMANDS ? { bulk: true } : {}),
            },
          }),
        }),
        args,
      );
    },
  );
  const rawFields = { ...targetFields, region: rawPixelRegionSchema };
  register(
    "get_pixels_raw",
    `Read native bytes from an existing image cel. Row-major runs [count, value] use #rrggbbaa or indexed bytes and may cross rows. Up to ${MAX_RAW_PIXELS} pixels and ${MAX_RAW_RUNS} runs; use smaller regions when needed.`,
    rawFields,
    async (args) => {
      const current = await view(args.project_id);
      const sprite = spriteIn(current.project, args.sprite_id);
      const cel = sprite.cels.find(
        (cel) => cel.layerId === args.layer && cel.frameIndex === args.frame,
      );
      if (!cel) throw new Error("Target image cel does not exist");
      return result({
        ...args,
        revision: current.revision,
        pending: current.pending,
        changed: false,
        color_mode: cel.buffer.colorMode,
        runs: encodePixelRuns(cel.buffer, args.region),
      });
    },
    true,
  );
  register(
    "set_pixels_raw",
    `Replace an exact region of an existing image cel in one Undo. Row-major runs [count, value] must fill the region, using #rrggbbaa or existing index bytes. Up to ${MAX_RAW_PIXELS} pixels and ${MAX_RAW_RUNS} runs.`,
    {
      ...rawFields,
      color_mode: colorModeSchema,
      runs: rawPixelRunsSchema,
      expected_revision: index.optional(),
    },
    async (args) =>
      edit(
        args.project_id,
        "Set raw pixels",
        () => ({
          command: {
            type: "SetPixelsRaw",
            params: {
              target: target(args),
              region: args.region,
              colorMode: args.color_mode,
              runs: args.runs,
            },
          },
        }),
        args,
      ),
  );
  const readFields = { ...spriteFields, layer: id.optional(), frame: index.default(0) };
  const regionFields = { ...readFields, region: visionRegion.optional() };
  const readResult = async (args: z.infer<z.ZodObject<typeof regionFields>>) => {
    const current = await view(args.project_id);
    return { current, buffer: visionBuffer(current.project, args) };
  };
  const readMeta = (args: { project_id: string }, current: View) => ({
    project_id: args.project_id,
    revision: current.revision,
    pending: current.pending,
    changed: false,
  });
  register(
    "get_region_text",
    "Read an exact region as rows and a reversible legend. Explicit image layers use raw cel-local bytes; omitted layer uses sprite-space composite. At most 4096 pixels.",
    { ...readFields, ...visionRegion.shape },
    async (args) => {
      const current = await view(args.project_id);
      const region = { x: args.x, y: args.y, width: args.width, height: args.height };
      if (region.width * region.height > 4096)
        throw new Error("Text region exceeds 4096 pixels; request a smaller region");
      const buffer = visionBuffer(current.project, { ...args, region });
      const text = regionText(buffer, { x: 0, y: 0, width: buffer.width, height: buffer.height });
      return result({
        ...readMeta(args, current),
        ...text,
        legend: Object.fromEntries(
          Object.entries(text.legend).map(([symbol, color]) => [symbol, wireColor(color)]),
        ),
        color_mode: buffer.colorMode,
        region,
      });
    },
    true,
  );
  register(
    "draw_from_text",
    "Write a rectangular text block exactly, including transparent clearing, as one undo step. Legend keys are single Unicode code points. At most 4096 pixels.",
    {
      ...targetFields,
      x: coordinate,
      y: coordinate,
      rows: z.array(z.string().min(1).max(8192)).min(1).max(2048),
      legend: z.record(z.string(), color),
    },
    async (args) =>
      edit(args.project_id, "Draw from text", (project) =>
        drawing(project, args, (sprite) => {
          if (Object.keys(args.legend).length > 257)
            throw new Error("Text legend exceeds 257 entries");
          const legend = Object.fromEntries(
            Object.entries(args.legend).map(([symbol, value]) => [
              symbol,
              pixelColor(project, sprite, value),
            ]),
          );
          const buffer = textBuffer(args.rows, legend, sprite.colorMode);
          const pixels = [];
          for (let y = 0; y < buffer.height; y++)
            for (let x = 0; x < buffer.width; x++) {
              const color = getPixel(buffer, x, y);
              if (color === undefined) throw new Error("Text pixel is missing");
              pixels.push({ x: args.x + x, y: args.y + y, color });
            }
          return { type: "SetPixels", params: { target: target(args), pixels } };
        }),
      ),
  );
  register(
    "render_preview",
    "Return an integer-scaled PNG with optional grid gutters and numeric coordinate labels. Both sides cap at 1024 pixels; scale reduces to fit, never fractional sampling.",
    {
      ...regionFields,
      scale: z.number().int().min(1).max(2048).optional(),
      grid: z.boolean().default(false),
      labels: z.boolean().default(false),
      label_every: z.number().int().min(1).max(2048).default(8),
    },
    async (args) => {
      const { current, buffer } = await readResult(args);
      const sprite = spriteIn(current.project, args.sprite_id);
      const output = renderPreview(toRgba(buffer, paletteIn(current.project, sprite.paletteId)), {
        ...(args.scale === undefined ? {} : { scale: args.scale }),
        grid: args.grid,
        labels: args.labels,
        labelEvery: args.label_every,
        originX: args.region?.x ?? 0,
        originY: args.region?.y ?? 0,
      });
      const bytes = encodePng(output.image);
      if (bytes.length > MAX_EXPORT_BYTES)
        throw new Error("Preview exceeds 256 KiB; use a smaller region or scale");
      return result(
        {
          ...readMeta(args, current),
          width: output.image.width,
          height: output.image.height,
          scale: output.scale,
          content_rect: output.contentRect,
        },
        [{ type: "image", mimeType: "image/png", data: Buffer.from(bytes).toString("base64") }],
      );
    },
    true,
  );
  register(
    "get_bounding_box",
    "Return positive-alpha/nonzero-index bounds, or null for an empty canvas.",
    regionFields,
    async (args) => {
      const { current, buffer } = await readResult(args);
      return result({ ...readMeta(args, current), bounds: boundingBox(buffer) });
    },
    true,
  );
  register(
    "count_colors",
    "Count exact stored colors/indices, including transparent values; at most 4096 distinct colors.",
    regionFields,
    async (args) => {
      const { current, buffer } = await readResult(args);
      return result({
        ...readMeta(args, current),
        colors: colorCounts(buffer).map((entry) => ({ ...entry, color: wireColor(entry.color) })),
      });
    },
    true,
  );
  const limit = z.number().int().min(1).max(4096).default(4096);
  register(
    "find_color",
    "Count exact matching pixels and list up to limit coordinates, relative to the requested region.",
    { ...regionFields, color, limit },
    async (args) => {
      const { current, buffer } = await readResult(args);
      const sprite = spriteIn(current.project, args.sprite_id);
      const converted = pixelColor(
        current.project,
        { ...sprite, colorMode: buffer.colorMode },
        args.color,
      );
      return result({ ...readMeta(args, current), ...findColor(buffer, converted, args.limit) });
    },
    true,
  );
  register(
    "check_symmetry",
    "Count pixels differing from their reflected partners; x reflects x, y reflects y. Both sides count; locations are relative to the requested region.",
    { ...regionFields, axis: z.enum(["x", "y"]), limit },
    async (args) => {
      const { current, buffer } = await readResult(args);
      return result({
        ...readMeta(args, current),
        ...symmetryMismatches(buffer, args.axis, args.limit),
      });
    },
    true,
  );
  const comparison = z.strictObject({
    layer: id.optional(),
    frame: index.default(0),
    region: visionRegion.optional(),
  });
  register(
    "diff_regions",
    "Compare exact bytes in two current frame/layer regions. Modes and dimensions must match; locations are relative to the compared regions.",
    { ...spriteFields, before: comparison, after: comparison, limit },
    async (args) => {
      const current = await view(args.project_id);
      const before = visionBuffer(current.project, { ...args.before, sprite_id: args.sprite_id });
      const after = visionBuffer(current.project, { ...args.after, sprite_id: args.sprite_id });
      return result({ ...readMeta(args, current), ...diffBuffers(before, after, args.limit) });
    },
    true,
  );
  register(
    "get_changes_since",
    "Read committed user/AI/Undo/Redo revision summaries from the newest 128 revisions. Expired/future revisions require resync. Structural changes require full inspection; staged edits are excluded.",
    { ...projectFields, revision: index },
    async (args) => {
      const output = await client.json(`${projectPath(args.project_id)}/changes`, {
        revision: args.revision,
      });
      const parsed = z
        .object({
          projectId: id,
          fromRevision: index,
          revision: index,
          changes: z.array(z.unknown()).max(128),
        })
        .parse(output);
      return result({
        project_id: args.project_id,
        from_revision: parsed.fromRevision,
        revision: parsed.revision,
        changes: parsed.changes,
        changed: false,
        pending: false,
      });
    },
    true,
  );
  register(
    "render_filmstrip",
    "Return one labeled PNG filmstrip at integer scale, up to 32 frames. Optionally add onion ghosts, track a cel-local anchor across frames, or inspect the final-to-first loop seam.",
    {
      ...spriteFields,
      frames: z.array(index).min(1).max(32),
      scale: z.number().int().min(1).max(2048).optional(),
      onion: z.boolean().optional(),
      motion_path: z
        .strictObject({ layer: id, x: visionRegion.shape.x, y: visionRegion.shape.y })
        .optional(),
      loop_seam: z.boolean().optional(),
    },
    async (args) => {
      const current = await view(args.project_id);
      const output = renderAnimationInspection(current.project, args.sprite_id, args.frames, {
        ...(args.scale === undefined ? {} : { scale: args.scale }),
        ...(args.onion === undefined ? {} : { onion: args.onion }),
        ...(args.motion_path === undefined ? {} : { motionPath: args.motion_path }),
        ...(args.loop_seam === undefined ? {} : { loopSeam: args.loop_seam }),
      });
      return result(
        {
          ...readMeta(args, current),
          width: output.image.width,
          height: output.image.height,
          scale: output.scale,
          frames: output.frames,
          ...(output.motionPath === undefined ? {} : { motion_path: output.motionPath }),
          ...(output.loopSeam === undefined ? {} : { loop_seam: output.loopSeam }),
        },
        perceptionPng(output.image),
      );
    },
    true,
  );
  registerArtDirection({ register, view, edit, result });
  registerAiReviewTools({
    register,
    client,
    result,
    epoch: () => callAiEpoch,
    requireNoBatch() {
      if (batch) throw new Error("Finish the current batch before changing review history");
    },
  });
  registerQualityTools({ register, view, edit, result });
  registerPerceptionTools({ register, client, view, readBuffer: visionBuffer, result });
  registerHelperTools({ register, view, edit, result, pixelColor });
  registerEditorEdits({ register, view, edit, result, client });
  registerEditorViews({ register, client, view, result, toolNames: () => [...toolNames].sort() });
  registerEditorWorkflows({
    register,
    client,
    view,
    edit,
    result,
    requireNoBatch() {
      if (batch) throw new Error("Call end_batch for the open project before using this tool");
    },
  });
  registerPrompts(server, view);
  registerReferenceTools(server, {
    client,
    origin,
    register,
    view,
    edit,
    result,
    requireNoBatch() {
      if (batch)
        throw new Error("Call end_batch before adding a reference or adopting an inbox item");
    },
  });
  registerReferenceWorkflows({ register, view, edit, result });
  const exportFields = {
    scale: z.number().int().min(1).max(2048).optional(),
    frames: z.array(index).min(1).max(512).optional(),
    layerIds: z.array(id).max(4096).optional(),
    tag: name.optional(),
    trim: z.boolean().optional(),
    padding: z.number().int().min(0).max(4096).optional(),
    extrusion: z.number().int().min(0).max(4096).optional(),
  };
  const exportOptions = z.strictObject(exportFields);
  const sheetOptions = z.strictObject({
    ...exportFields,
    layout: z.enum(["horizontal", "vertical", "grid", "packed", "by-tag"]).optional(),
    columns: z.number().int().min(1).max(16384).optional(),
    spacing: z.number().int().min(0).max(16384).optional(),
    metadata: z.enum(["array", "hash"]).optional(),
  });
  const gifOptions = z.strictObject({
    ...exportFields,
    repeat: index.optional(),
    alphaThreshold: z.number().int().min(0).max(255).optional(),
  });
  for (const [toolName, format, schema] of [
    ["export_png", "png", exportOptions],
    ["export_spritesheet", "sheet", sheetOptions],
    ["export_gif", "gif", gifOptions],
  ] as const)
    register(
      toolName,
      `Export committed ${format} bytes read-only as bounded MCP image/resource content. PNG requires one selected frame. Maximum binary export 256 KiB; end batches before export.`,
      { ...spriteFields, options: schema.optional() },
      async (args) => {
        if (batch) throw new Error("End the batch before exporting committed pixels");
        const before = await view(args.project_id);
        const bytes = await client.request(
          `${projectPath(args.project_id)}/export`,
          {
            format,
            spriteId: args.sprite_id,
            ...(args.options === undefined ? {} : { options: args.options }),
          },
          format === "sheet" ? MAX_EXPORT_BYTES * 2 : MAX_EXPORT_BYTES,
        );
        const after = await view(args.project_id);
        if (after.revision !== before.revision)
          throw new Error(
            "Project changed during export; export again to obtain a revision-matched result",
          );
        let encoded = Buffer.from(bytes).toString("base64");
        let metadata: unknown;
        if (format === "sheet") {
          const sheet = z
            .strictObject({ image: z.string(), metadata: z.unknown() })
            .parse(JSON.parse(Buffer.from(bytes).toString("utf8")));
          encoded = sheet.image;
          metadata = sheet.metadata;
        }
        const binary = Buffer.from(encoded, "base64");
        if (binary.byteLength > MAX_EXPORT_BYTES)
          throw new Error("Export exceeds 256 KiB; reduce frames or scale");
        const mimeType = format === "gif" ? "image/gif" : "image/png";
        const content: CallToolResult["content"] =
          format === "gif"
            ? [
                {
                  type: "resource",
                  resource: {
                    uri: `dottery://exports/${encodeURIComponent(args.project_id)}/${encodeURIComponent(args.sprite_id)}/${before.revision}.gif`,
                    mimeType,
                    blob: encoded,
                  },
                },
              ]
            : [{ type: "image", mimeType, data: encoded }];
        return result(
          {
            project_id: args.project_id,
            revision: before.revision,
            changed: false,
            format,
            mime_type: mimeType,
            bytes: binary.byteLength,
            ...(metadata === undefined ? {} : { metadata }),
          },
          content,
        );
      },
      true,
    );
}
