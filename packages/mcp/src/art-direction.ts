import { artBriefSchema, checkStyle, styleBibleSchema, styleRuleIds } from "@dottery/core";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Edit, RegisterTool, View } from "./tools.js";

type Context = {
  register: RegisterTool;
  view: (projectId: string) => Promise<View>;
  edit: (
    projectId: string,
    label: string,
    build: (project: View["project"]) => Edit,
  ) => Promise<CallToolResult>;
  result: (data: Record<string, unknown>) => CallToolResult;
};

const id = styleBibleSchema.shape.id;
const projectFields = { project_id: id };
const styleFields = { style_id: id.optional() };

function findStyle(project: View["project"], styleId?: string, spriteId?: string) {
  const sprite =
    spriteId === undefined ? undefined : project.sprites.find(({ id }) => id === spriteId);
  if (spriteId !== undefined && !sprite) throw new Error("Sprite does not exist in this project.");
  const wanted = styleId ?? sprite?.styleBibleId;
  if (wanted === undefined) return null;
  const bible = project.styleBibles?.find(({ id }) => id === wanted);
  if (!bible) throw new Error("Style bible does not exist in this project.");
  return bible;
}

export function registerArtDirection({ register, view, edit, result }: Context): void {
  async function read(projectId: string) {
    const current = await view(projectId);
    return {
      project: current.project,
      meta: {
        project_id: projectId,
        revision: current.revision,
        pending: current.pending,
        changed: false,
      },
    };
  }

  register(
    "get_art_brief",
    "Read the project's saved art brief before drawing. Null means no brief was recorded.",
    projectFields,
    async ({ project_id }) => {
      const { project, meta } = await read(project_id);
      return result({ ...meta, brief: project.artBrief ?? null });
    },
    true,
  );

  register(
    "set_art_brief",
    "Replace the project art brief with the user's answers. Pass null to clear it. Pass expected_brief from get_art_brief to avoid overwriting another editor's changes.",
    {
      ...projectFields,
      brief: artBriefSchema.nullable(),
      expected_brief: artBriefSchema.nullable().optional(),
    },
    async ({ project_id, brief, expected_brief }) =>
      edit(project_id, "Save art brief", () => ({
        command: {
          type: "SetArtBrief",
          params: {
            brief,
            ...(expected_brief === undefined ? {} : { expectedBrief: expected_brief }),
          },
        },
      })),
  );

  register(
    "get_style_bible",
    "List style bibles or read one by style ID or attached sprite ID. A sprite without an attached style returns null.",
    { ...projectFields, ...styleFields, sprite_id: id.optional() },
    async ({ project_id, style_id, sprite_id }) => {
      if (style_id !== undefined && sprite_id !== undefined)
        throw new Error("Choose either style_id or sprite_id.");
      const { project, meta } = await read(project_id);
      if (style_id !== undefined || sprite_id !== undefined)
        return result({
          ...meta,
          ...(sprite_id === undefined ? {} : { sprite_id }),
          style_bible: findStyle(project, style_id, sprite_id),
        });
      const counts = new Map<string, number>();
      for (const { styleBibleId } of project.sprites)
        if (styleBibleId !== undefined)
          counts.set(styleBibleId, (counts.get(styleBibleId) ?? 0) + 1);
      return result({
        ...meta,
        style_bibles: (project.styleBibles ?? []).map(({ id, name }) => ({
          id,
          name,
          sprite_count: counts.get(id) ?? 0,
        })),
      });
    },
    true,
  );

  register(
    "set_style_bible",
    "Create or replace a named style bible and optionally attach it to explicit sprites in the same Undo step.",
    {
      ...projectFields,
      bible: styleBibleSchema,
      sprite_ids: z.array(id).min(1).max(4096).optional(),
    },
    async ({ project_id, bible, sprite_ids }) =>
      edit(project_id, "Save style bible", () => ({
        command: {
          type: "SetStyleBible",
          params: { bible, ...(sprite_ids === undefined ? {} : { spriteIds: sprite_ids }) },
        },
        details: { style_id: bible.id, assigned_sprites: sprite_ids?.length ?? 0 },
      })),
  );

  register(
    "check_style",
    "Check visible artwork against the attached or explicitly selected style bible. Returns sprite-space coordinates; nothing is changed. Choose a single frame for large animations.",
    {
      ...projectFields,
      ...styleFields,
      sprite_id: id,
      frame: z.number().int().nonnegative().optional(),
      rule: z.enum(styleRuleIds).optional(),
    },
    async ({ project_id, sprite_id, style_id, frame, rule }) => {
      const { project, meta } = await read(project_id);
      const bible = findStyle(project, style_id, sprite_id);
      if (!bible)
        throw new Error(
          "No style bible is attached; supply style_id or attach one with set_style_bible.",
        );
      return result({
        ...meta,
        sprite_id,
        style_id: bible.id,
        ...checkStyle(project, sprite_id, bible, frame, rule),
      });
    },
    true,
  );
}
