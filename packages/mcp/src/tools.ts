import {
  blendModeSchema,
  createCel,
  createIndexedBuffer,
  createLayer,
  createProject,
  createRgbaBuffer,
  createSprite,
  deserializeProject,
  type Project,
  type RGBA,
  type Sprite,
  serializeProject,
} from "@dottery/core";
import { hexToRgba, rgbaToHex } from "@dottery/core/color";
import {
  type CommandData,
  createCommand,
  History,
  registry,
  serializeBuffer,
} from "@dottery/core/commands";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { type DaemonClient, MAX_COMMAND_BYTES } from "./daemon-client.js";
import { compactToolError } from "./errors.js";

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
const projectPath = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}`;
type View = { project: Project; revision: number; pending: boolean };
type Edit = { command: CommandData; details?: Record<string, unknown> };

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

export function registerTools(
  server: McpServer,
  client: DaemonClient,
  origin: `ai:${string}`,
): void {
  let batch:
    | {
        projectId: string;
        revision: number;
        label: string;
        commands: CommandData[];
        view: View;
        history: History;
      }
    | undefined;
  let tail: Promise<unknown> = Promise.resolve();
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
      pending: false,
    };
  };
  const post = async (
    projectId: string,
    command: CommandData,
    label: string,
    expectedRevision: number,
  ) => {
    const body = { origin, command, label, expectedRevision };
    if (Buffer.byteLength(JSON.stringify(body)) > MAX_COMMAND_BYTES)
      throw new Error("Command exceeds 1 MiB; send fewer operations/pixels");
    return mutationSchema.parse(await client.json(`${projectPath(projectId)}/commands`, body));
  };
  const edit = async (
    projectId: string,
    label: string,
    build: (project: Project) => Edit,
  ): Promise<CallToolResult> => {
    if (batch && batch.projectId !== projectId)
      throw new Error("A batch is open for another project; end_batch for that project first");
    const current = await view(projectId);
    const { command: input, details } = build(current.project);
    const command = validated(input);
    if (batch) {
      const commands = [...batch.commands, command];
      const combined = validated({ type: "Batch", params: { commands } });
      if (
        Buffer.byteLength(
          JSON.stringify({
            origin,
            command: combined,
            label: batch.label,
            expectedRevision: batch.revision,
          }),
        ) > MAX_COMMAND_BYTES
      )
        throw new Error("Batch exceeds 1 MiB; end this batch before adding more operations");
      batch.history.execute(command);
      batch.commands = commands;
      return result({
        project_id: projectId,
        revision: batch.revision,
        pending: true,
        queued: commands.length,
        changed: false,
        ...details,
      });
    }
    const output = await post(projectId, command, label, current.revision);
    return result({
      project_id: projectId,
      revision: output.revision,
      changed: output.resync === true || output.patch !== null,
      history: output.history,
      ...details,
    });
  };
  const register = <S extends z.ZodRawShape>(
    toolName: string,
    description: string,
    shape: S,
    handler: (args: z.infer<z.ZodObject<S>>) => Promise<CallToolResult>,
    readOnly = false,
  ) => {
    const schema = z.strictObject(shape);
    server.registerTool<z.ZodRawShape, typeof schema>(
      `dottery_${toolName}`,
      {
        title: toolName.replaceAll("_", " "),
        description: `${description} Coordinates are integer cel-local pixels: top-left origin, x right, y down. Returns compact JSON with ai origin and committed revision; pending means no daemon edit yet.`,
        inputSchema: schema,
        annotations: {
          readOnlyHint: readOnly,
          destructiveHint: !readOnly,
          idempotentHint: readOnly,
          openWorldHint: false,
        },
      },
      async (args) => {
        const run = async (): Promise<CallToolResult> => {
          try {
            return await handler(schema.parse(args));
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
          }
        };
        const pending = tail.then(run);
        tail = pending.catch(() => undefined);
        return pending;
      },
    );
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
    "Open a local .dottery native file in the daemon; returns its explicit project ID. Existing loaded IDs reject.",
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
          await client.json(`${projectPath(args.project_id)}/${operation}`, { origin }),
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
        history: new History(current.project, { maxEntries: 0 }),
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
      const output = await post(
        args.project_id,
        validated({ type: "Batch", params: { commands: pending.commands } }),
        pending.label,
        pending.revision,
      );
      return result({
        project_id: args.project_id,
        revision: output.revision,
        changed: output.resync === true || output.patch !== null,
        history: output.history,
      });
    },
  );
  const commandTypes = Object.keys(registry).filter((type) => type !== "Batch") as [
    string,
    ...string[],
  ];
  register(
    "apply_operations",
    "Apply up to 512 public core leaf command descriptors atomically in ONE call/undo step. Use core camelCase params and RGBA objects/index bytes. Nested Batch is excluded; every descriptor is validated by core.",
    {
      ...projectFields,
      label: name.default("AI operations"),
      operations: z
        .array(
          z.strictObject({ type: z.enum(commandTypes), params: z.record(z.string(), z.unknown()) }),
        )
        .min(1)
        .max(512),
    },
    async (args) =>
      edit(args.project_id, args.label, () => ({
        command: validated({ type: "Batch", params: { commands: args.operations } }),
      })),
  );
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
