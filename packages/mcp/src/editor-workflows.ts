import { createProject, type Project, serializeProject } from "@dottery/core";
import {
  encodePng,
  exportApng,
  exportImageSequence,
  prepareSheetMaker,
} from "@dottery/core/formats";
import { exportPalette, starterPalettes } from "@dottery/core/palette";
import { exportTilemap, renderTileset } from "@dottery/core/tilemap";
import { buildAnimationQuickStart } from "@dottery/core/timeline";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { DaemonClient } from "./daemon-client.js";
import type { Edit, RegisterTool, View } from "./tools.js";

type Context = {
  register: RegisterTool;
  client: DaemonClient;
  view: (projectId: string) => Promise<View>;
  edit: (
    projectId: string,
    label: string,
    build: (project: Project) => Edit | Promise<Edit>,
  ) => Promise<CallToolResult>;
  result: (data: Record<string, unknown>, content?: CallToolResult["content"]) => CallToolResult;
  requireNoBatch: () => void;
};

const id = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value.trim() !== "");
const target = { project_id: id, sprite_id: id };
const preset = z.enum(["idle", "blink", "walk", "run", "jump", "attack", "bounce", "spin", "fade"]);
const format = z.enum(["png", "godot", "unity", "phaser", "gamemaker"]);
const animationOptions = z
  .strictObject({
    frames: z.array(z.number().int().nonnegative()).min(1).max(512).optional(),
    tag: z.string().min(1).max(256).optional(),
    scale: z.number().int().min(1).max(2048).optional(),
    padding: z.number().int().min(0).max(4096).optional(),
    trim: z.boolean().optional(),
    extrusion: z.number().int().min(0).max(4096).optional(),
    layerIds: z.array(id).max(4096).optional(),
  })
  .optional();
type Asset = { filename: string; mime: string; data: Uint8Array };
const text = new TextEncoder();

export function registerEditorWorkflows({
  register,
  client,
  view,
  edit,
  result,
  requireNoBatch,
}: Context): void {
  function assetResult(projectId: string, current: View, files: Asset[], details = {}) {
    if (files.reduce((size, { data }) => size + data.byteLength, 0) > 256 * 1024)
      throw new Error("Export files exceed 256 KiB; reduce frames or scale.");
    return result(
      {
        project_id: projectId,
        revision: current.revision,
        pending: current.pending,
        changed: false,
        ...details,
        files: files.map(({ filename, mime, data }) => ({
          filename,
          mime,
          bytes: data.byteLength,
        })),
      },
      files.map(({ filename, mime, data }) => ({
        type: "resource",
        resource: {
          uri: `dottery://exports/${encodeURIComponent(projectId)}/${current.revision}/${encodeURIComponent(filename)}`,
          mimeType: mime,
          blob: Buffer.from(data).toString("base64"),
        },
      })),
    );
  }

  register(
    "create_project",
    "Create an empty shared Dottery project with built-in palettes, ready for create_sprite.",
    {
      project_id: id.optional(),
      name: z.string().trim().min(1).max(256).default("Untitled Project"),
    },
    async ({ project_id, name }) => {
      requireNoBatch();
      const project = createProject({
        name,
        palettes: starterPalettes(),
        ...(project_id === undefined ? {} : { id: project_id }),
      });
      const response = z
        .object({ projectId: id, revision: z.literal(0) })
        .parse(await client.json("/api/projects", { snapshot: serializeProject(project) }));
      if (response.projectId !== project.id)
        throw new Error("Daemon opened a different project ID.");
      return result({
        project_id: project.id,
        revision: 0,
        changed: true,
        palettes: project.palettes.map(({ id, name }) => ({ id, name })),
      });
    },
  );

  register(
    "animation_quick_start",
    "Apply an editable animation preset to an explicit image layer of a one-frame sprite. One Undo restores the original.",
    {
      ...target,
      layer: id,
      preset,
      walk_frames: z.union([z.literal(4), z.literal(6)]).optional(),
    },
    async (args) =>
      edit(args.project_id, "Apply animation preset", (project) => {
        const quick = buildAnimationQuickStart(
          project,
          { spriteId: args.sprite_id, layerId: args.layer, frameIndex: 0 },
          args.preset,
          args.walk_frames,
        );
        return {
          command: quick.command,
          details: {
            sprite_id: args.sprite_id,
            layer: args.layer,
            tag: quick.tag,
            frames: quick.frameCount,
          },
        };
      }),
  );

  register(
    "export_sheet_maker",
    "Export current artwork through the same Sprite Sheet Maker layouts and engine metadata as the web editor. Guide layers and references are excluded.",
    {
      ...target,
      format,
      layout: z.enum(["row", "grid", "packed"]).default("row"),
      columns: z.number().int().min(1).max(16384).optional(),
      padding: z.number().int().min(0).max(4096).optional(),
      scale: z.number().int().min(1).max(2048).optional(),
      per_tag: z.boolean().optional(),
    },
    async ({ project_id, sprite_id, per_tag, ...opts }) => {
      const current = await view(project_id);
      const options = {
        format: opts.format,
        layout: opts.layout,
        ...(opts.columns === undefined ? {} : { columns: opts.columns }),
        ...(opts.padding === undefined ? {} : { padding: opts.padding }),
        ...(opts.scale === undefined ? {} : { scale: opts.scale }),
        ...(per_tag === undefined ? {} : { perTag: per_tag }),
      };
      const { sheets } = prepareSheetMaker(current.project, sprite_id, options);
      return assetResult(
        project_id,
        current,
        sheets.flatMap(({ files }) => files),
        {
          sprite_id,
          sheets: sheets.map(({ name, image, frames }) => ({
            name,
            width: image.width,
            height: image.height,
            frames: frames.length,
          })),
        },
      );
    },
    true,
  );

  register(
    "export_apng",
    "Export an animation as an APNG using the same integer renderer and options as the editor.",
    { ...target, options: animationOptions },
    async ({ project_id, sprite_id, options }) => {
      const current = await view(project_id);
      return assetResult(
        project_id,
        current,
        [
          {
            filename: "animation.png",
            mime: "image/apng",
            data: exportApng(current.project, sprite_id, options),
          },
        ],
        { sprite_id },
      );
    },
    true,
  );
  register(
    "export_image_sequence",
    "Export ordered PNG frame files for the addressed sprite; guide layers and references are excluded.",
    { ...target, options: animationOptions },
    async ({ project_id, sprite_id, options }) => {
      const current = await view(project_id);
      return assetResult(
        project_id,
        current,
        exportImageSequence(current.project, sprite_id, options).map(({ filename, data }) => ({
          filename,
          mime: "image/png",
          data,
        })),
        { sprite_id },
      );
    },
    true,
  );

  register(
    "export_palette",
    "Export a palette as HEX, GPL, JASC PAL, PNG strip, or JSON without changing any project colors.",
    {
      project_id: id,
      palette_id: id,
      format: z.enum(["hex", "gpl", "pal", "png", "json"]),
    },
    async ({ project_id, palette_id, format }) => {
      const current = await view(project_id);
      const palette = current.project.palettes.find(({ id }) => id === palette_id);
      if (!palette) throw new Error("Palette does not exist in this project.");
      const data = exportPalette(palette, format);
      const mime =
        format === "png" ? "image/png" : format === "json" ? "application/json" : "text/plain";
      return assetResult(
        project_id,
        current,
        [
          {
            filename: `palette.${format}`,
            mime,
            data: typeof data === "string" ? text.encode(data) : data,
          },
        ],
        { palette_id },
      );
    },
    true,
  );
  register(
    "export_tilemap",
    "Export an explicit tilemap layer as a tileset PNG, grid JSON, CSV, or Tiled JSON with its companion tileset.",
    {
      ...target,
      layer: id,
      format: z.enum(["png", "json", "csv", "tiled"]),
    },
    async ({ project_id, sprite_id, layer, format }) => {
      const current = await view(project_id);
      const sprite = current.project.sprites.find(({ id }) => id === sprite_id);
      const map = sprite?.tilemaps?.find(({ layerId }) => layerId === layer);
      if (!sprite || !map)
        throw new Error("Choose an existing tilemap layer in the addressed sprite.");
      const files: Asset[] = [];
      if (format !== "png")
        files.push({
          filename: format === "csv" ? "tilemap.csv" : "tilemap.json",
          mime: format === "csv" ? "text/csv" : "application/json",
          data: text.encode(exportTilemap(map, format)),
        });
      if (format === "png" || (format === "tiled" && map.tiles.length)) {
        const palette = current.project.palettes.find(({ id }) => id === sprite.paletteId);
        const { width, height, data } = renderTileset(map, palette);
        files.push({
          filename: "tileset.png",
          mime: "image/png",
          data: encodePng({ width, height, data }),
        });
      }
      return assetResult(project_id, current, files, { sprite_id, layer });
    },
    true,
  );
}
