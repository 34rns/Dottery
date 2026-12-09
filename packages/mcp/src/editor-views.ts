import {
  blendModeSchema,
  editorActionSchema,
  MAX_DIMENSION,
  reviewOnlyCommands,
  rgbaSchema,
} from "@dottery/core";
import { registry } from "@dottery/core/commands";
import { MAX_COORDINATE } from "@dottery/core/raster";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { type DaemonClient, MAX_COMMAND_BYTES } from "./daemon-client.js";
import type { RegisterTool, View } from "./tools.js";

type Context = {
  register: RegisterTool;
  client: DaemonClient;
  view: (id: string) => Promise<View>;
  result: (data: Record<string, unknown>) => CallToolResult;
  toolNames: () => readonly string[];
};

const id = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value.trim() !== "");
const projectScope = { project_id: id };
const spriteScope = { ...projectScope, sprite_id: id };
const index = z.number().int().nonnegative();
const flag = z.boolean().optional();
const byte = z.number().int().min(0).max(255);
const coord = z.number().int().min(-100_000).max(100_000);
const guideOffset = z.number().int().min(-MAX_COORDINATE).max(MAX_COORDINATE);
const tint = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i)
  .optional();
const theme = z.enum(["system", "dark", "light"]).optional();
const tool = z.enum([
  "pan",
  "pencil",
  "eraser",
  "line",
  "rectangle",
  "ellipse",
  "fill",
  "picker",
  "gradient",
  "select-rect",
  "select-ellipse",
  "lasso",
  "wand",
  "move",
  "zoom",
  "tile-stamp",
]);
const settings = {
  theme,
  reduced_motion: flag,
  text_scale: z.number().int().min(100).max(150).optional(),
};
const path = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/editor`;
const controlReply = z.strictObject({
  type: z.literal("editor-control"),
  projectId: id,
  sequence: index,
  documentRevision: index.optional(),
  action: editorActionSchema,
});
const stateReply = z.strictObject({ sequence: index, actions: z.array(controlReply).max(128) });
const defined = (input: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));

export function registerEditorViews({ register, client, view, result, toolNames }: Context): void {
  async function send(projectId: string, input: unknown) {
    const action = editorActionSchema.parse(input);
    const response = controlReply.parse(await client.json(path(projectId), { action }));
    if (response.projectId !== projectId || response.action.type !== action.type)
      throw new Error("Daemon returned an unexpected editor control acknowledgment.");
    return result({
      project_id: projectId,
      changed: false,
      editor_sequence: response.sequence,
      action: action.type,
    });
  }

  const state = async (projectId: string) => stateReply.parse(await client.json(path(projectId)));

  register(
    "set_active_tool",
    "Select the named tool in connected Dottery editors.",
    { ...projectScope, tool },
    async ({ project_id, tool }) => send(project_id, { type: "tool", tool }),
  );
  register(
    "set_tool_options",
    "Set safe brush, fill and paint options in the editor.",
    {
      ...projectScope,
      size: z.number().int().min(1).max(64).optional(),
      shape: z.enum(["square", "circle"]).optional(),
      pixel_perfect: flag,
      filled: flag,
      pressure: flag,
      primary: rgbaSchema.optional(),
      secondary: rgbaSchema.optional(),
      contiguous: flag,
      tolerance: byte.optional(),
      symmetry: z
        .strictObject({
          mode: z.enum(["none", "horizontal", "vertical", "both", "radial"]),
          x2: z.number().int().min(-2_000_000).max(2_000_000),
          y2: z.number().int().min(-2_000_000).max(2_000_000),
          count: z.number().int().min(2).max(32),
        })
        .optional(),
      tile_mode: z.enum(["none", "x", "y", "both"]).optional(),
    },
    async ({ project_id, pixel_perfect, tile_mode, ...options }) =>
      send(project_id, {
        type: "tool_options",
        options: defined({ ...options, pixelPerfect: pixel_perfect, tileMode: tile_mode }),
      }),
  );
  register(
    "set_zoom",
    "Set the integer pixel zoom in connected editors.",
    {
      ...projectScope,
      zoom: z.number().int().min(1).max(1024),
    },
    async ({ project_id, zoom }) => send(project_id, { type: "zoom", zoom }),
  );
  register(
    "fit_canvas",
    "Fit the active sprite to the available browser viewport using its integer camera.",
    projectScope,
    async ({ project_id }) => send(project_id, { type: "fit" }),
  );
  register(
    "set_active_target",
    "Select an explicit sprite, layer and zero-based frame in the editor without drawing.",
    { ...spriteScope, layer: id, frame: index },
    async ({ project_id, sprite_id, layer, frame }) =>
      send(project_id, {
        type: "active_target",
        target: { spriteId: sprite_id, layerId: layer, frameIndex: frame },
      }),
  );
  register(
    "pan_view",
    "Pan the editor by integer CSS-pixel deltas.",
    { ...projectScope, dx: coord, dy: coord },
    async ({ project_id, dx, dy }) => send(project_id, { type: "pan", dx, dy }),
  );
  register(
    "set_grid",
    "Show or hide the pixel grid, and optionally replace the guide grid via integer spacing and offsets.",
    {
      ...projectScope,
      visible: flag,
      guide: z
        .strictObject({
          enabled: z.boolean(),
          spacing_x: z.number().int().min(1).max(MAX_DIMENSION),
          spacing_y: z.number().int().min(1).max(MAX_DIMENSION),
          offset_x: guideOffset,
          offset_y: guideOffset,
        })
        .optional(),
    },
    async ({ project_id, visible, guide }) =>
      send(
        project_id,
        defined({
          type: "grid",
          visible,
          guide: guide && {
            enabled: guide.enabled,
            spacingX: guide.spacing_x,
            spacingY: guide.spacing_y,
            offsetX: guide.offset_x,
            offsetY: guide.offset_y,
          },
        }),
      ),
  );
  register(
    "show_references",
    "Show or hide all source references in the editor view without editing artwork or reference records.",
    { ...projectScope, visible: z.boolean() },
    async ({ project_id, visible }) => send(project_id, { type: "references", visible }),
  );
  register(
    "set_onion_skin",
    "Configure the non-exporting onion skin preview; opacity is a byte.",
    {
      ...projectScope,
      enabled: z.boolean(),
      previous: index.max(32).optional(),
      next: index.max(32).optional(),
      opacity: byte.optional(),
      previous_tint: tint,
      next_tint: tint,
      position: z.enum(["under", "over"]).optional(),
      excluded_layers: z.array(id).max(128).optional(),
    },
    async ({ project_id, previous_tint, next_tint, excluded_layers, ...values }) =>
      send(
        project_id,
        defined({
          type: "onion",
          ...values,
          previousTint: previous_tint,
          nextTint: next_tint,
          excludedLayerIds: excluded_layers,
        }),
      ),
  );

  register(
    "timeline_play",
    "Play the addressed sprite's animation in the browser.",
    spriteScope,
    async ({ project_id, sprite_id }) =>
      send(project_id, { type: "timeline", operation: "play", spriteId: sprite_id }),
  );
  register(
    "timeline_pause",
    "Pause playback of the addressed sprite in the editor.",
    spriteScope,
    async ({ project_id, sprite_id }) =>
      send(project_id, { type: "timeline", operation: "pause", spriteId: sprite_id }),
  );
  register(
    "timeline_scrub",
    "Pause and choose an explicit zero-based frame in the editor.",
    { ...spriteScope, frame: index },
    async ({ project_id, sprite_id, frame }) =>
      send(project_id, {
        type: "timeline",
        operation: "scrub",
        spriteId: sprite_id,
        frameIndex: frame,
      }),
  );

  register(
    "set_timeline_options",
    "Set loop, playback multiplier and the named tag for the addressed sprite. An empty tag uses all frames.",
    {
      ...spriteScope,
      loop: flag,
      speed: z
        .union([z.literal(0.25), z.literal(0.5), z.literal(1), z.literal(2), z.literal(4)])
        .optional(),
      tag: z.string().max(256).optional(),
    },
    async ({ project_id, sprite_id, loop, speed, tag }) =>
      send(
        project_id,
        defined({ type: "timeline_options", spriteId: sprite_id, loop, speed, tagName: tag }),
      ),
  );

  register(
    "get_editor_settings",
    "Read requested safe theme, text scale and reduced-motion settings from this live project. No credentials or filesystem settings are exposed.",
    projectScope,
    async ({ project_id }) => {
      const current = await state(project_id);
      const values: Record<string, unknown> = {};
      for (const { action } of current.actions) {
        if (action.type !== "settings") continue;
        Object.assign(
          values,
          defined({
            theme: action.theme,
            reduced_motion: action.reducedMotion,
            text_scale: action.textScale,
          }),
        );
      }
      return result({
        project_id,
        changed: false,
        editor_sequence: current.sequence,
        settings: values,
      });
    },
    true,
  );
  register(
    "set_editor_settings",
    "Set safe theme, reduced-motion or text-size options for connected editors.",
    { ...projectScope, ...settings },
    async ({ project_id, theme, reduced_motion, text_scale }) =>
      send(
        project_id,
        defined({ type: "settings", theme, reducedMotion: reduced_motion, textScale: text_scale }),
      ),
  );

  register(
    "get_capabilities",
    "Discover the complete installed tool inventory, supported command descriptors and exact limits. Supply project_id to inspect confirmed project and editor state.",
    {
      project_id: id.optional(),
      sprite_id: id.optional(),
    },
    async ({ project_id, sprite_id }) => {
      if (sprite_id !== undefined && project_id === undefined)
        throw new Error("sprite_id requires project_id.");
      let current: Record<string, unknown> | undefined;
      if (project_id !== undefined) {
        const [document, editor] = await Promise.all([view(project_id), state(project_id)]);
        const sprites = document.project.sprites.filter(
          ({ id }) => sprite_id === undefined || id === sprite_id,
        );
        if (sprite_id !== undefined && !sprites.length)
          throw new Error("Sprite does not exist in the addressed project.");
        current = {
          project_id,
          revision: document.revision,
          pending: document.pending,
          sprite_count: document.project.sprites.length,
          sprites: sprites.slice(0, 128).map((sprite) => ({
            sprite_id: sprite.id,
            name: sprite.name,
            width: sprite.width,
            height: sprite.height,
            color_mode: sprite.colorMode,
            frames: sprite.frames.length,
            layers: sprite.layers.length,
          })),
          editor_sequence: editor.sequence,
          editor_actions: editor.actions
            .slice(-32)
            .map(({ action, sequence }) => ({ type: action.type, sequence })),
        };
      }
      return result({
        changed: false,
        wire_version: 1,
        tools: toolNames().map((name) => ({ name, version: 1 })),
        core_commands: Object.keys(registry)
          .filter((type) => !reviewOnlyCommands.some((internal) => internal === type))
          .sort(),
        limits: {
          max_canvas_side: MAX_DIMENSION,
          max_batch_operations: 10000,
          max_command_bytes: MAX_COMMAND_BYTES,
          color_modes: ["rgba", "indexed"],
          blend_modes: blendModeSchema.options,
        },
        ...(current ? { state: current } : {}),
      });
    },
    true,
  );
}
