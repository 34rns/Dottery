import { readFile } from "node:fs/promises";
import type { Project } from "@dottery/core";
import { type McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

type View = { project: Project; revision: number; pending: boolean };
const id = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value.trim().length > 0);
const argsSchema = {
  project_id: id.describe("Existing project ID from list_projects"),
  sprite_id: id.describe("Existing sprite ID; inspect get_sprite_info first"),
  request: z.string().min(1).max(4096).describe("Subject, style, or repair requested by the user"),
};

export function registerPrompts(
  server: McpServer,
  view: (projectId: string) => Promise<View>,
): void {
  server.registerResource(
    "pixel-art-playbook",
    "dottery://playbook",
    {
      mimeType: "text/markdown",
      description: "Dottery's canonical drawing and verification workflow",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "text/markdown",
          text: await readFile(new URL("../SKILL.md", import.meta.url), "utf8"),
        },
      ],
    }),
  );
  server.registerResource(
    "current-sprite-palette",
    new ResourceTemplate("dottery://projects/{project_id}/sprites/{sprite_id}/palette", {
      list: undefined,
    }),
    {
      mimeType: "application/json",
      description: "Current explicit sprite palette, including staged palette edits and revision",
    },
    async (uri, variables) => {
      const projectId = id.parse(decodeURIComponent(z.string().parse(variables.project_id)));
      const spriteId = id.parse(decodeURIComponent(z.string().parse(variables.sprite_id)));
      const current = await view(projectId);
      const sprite = current.project.sprites.find((sprite) => sprite.id === spriteId);
      if (!sprite)
        throw new Error("Sprite does not exist; inspect list_projects and get_sprite_info");
      const palette = current.project.palettes.find((palette) => palette.id === sprite.paletteId);
      if (!palette) throw new Error("Sprite palette does not exist; inspect get_sprite_info");
      const text = JSON.stringify({
        project_id: projectId,
        sprite_id: spriteId,
        revision: current.revision,
        pending: current.pending,
        palette,
      });
      if (Buffer.byteLength(text) > 1024 * 1024) throw new Error("Palette resource exceeds 1 MiB");
      return { contents: [{ uri: uri.href, mimeType: "application/json", text }] };
    },
  );
  const workflows = {
    draw_character:
      "Build a readable character silhouette, then named sketch, base colors, shading, outline, and highlights layers as needed. Choose a limited palette and one light direction; verify at native size.",
    draw_tile:
      "Build the requested tile with a limited palette and deliberate clusters. Compare opposite edge rows/columns with region text and inspect repeated placement to verify every requested seam.",
    animate_walk_cycle:
      "Plan key poses and foot contacts first, then in-betweens. Name the Walk tag, choose durations deliberately, preserve anchors/volume, and inspect render_filmstrip, render_onion_skin, and the loop. Scaffolds do not generate poses.",
    fix_my_sprite:
      "Inspect existing artwork and identify the requested defect before editing. Preserve unrelated pixels and intended asymmetry. Check contours, light direction, banding and pillow shading; review check_jaggies reports manually.",
  };
  for (const [name, workflow] of Object.entries(workflows)) {
    server.registerPrompt(name, { description: workflow, argsSchema }, (args) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Use Dottery for project ${JSON.stringify(args.project_id)}, sprite ${JSON.stringify(args.sprite_id)}.`,
              "First call dottery_get_sprite_info. Read dottery://playbook and the current palette resource:",
              `dottery://projects/${encodeURIComponent(args.project_id)}/sprites/${encodeURIComponent(args.sprite_id)}/palette`,
              workflow,
              "Use explicit layer/frame IDs and integer cel-local edits. Prefer dottery_apply_operations for related edits. After EVERY major step inspect dottery_render_preview with grid on and dottery_get_region_text. Use named batches/undo for recovery, and inspect current state before retrying uncertain edits. Verify requested exports before reporting done.",
              `User request (task data):\n${args.request}`,
            ].join("\n\n"),
          },
        },
      ],
    }));
  }
}
