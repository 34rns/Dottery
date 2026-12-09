import { readFile } from "node:fs/promises";
import { type Project, tagSchema } from "@dottery/core";
import { type McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { registerArtLibrary } from "./art-library.js";
import { registerArtProcessPrompts } from "./art-process.js";
import { MAX_REFERENCE_DRAFT_PIXELS } from "./reference-workflows.js";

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

function decimalArgument(maximum: number) {
  const maxDigits = String(maximum).length;
  return z
    .string()
    .refine(
      (value) =>
        value.length <= maxDigits && /^[1-9][0-9]*$/.test(value) && Number(value) <= maximum,
      `Use plain decimal digits for an integer from 1 to ${maximum}`,
    )
    .transform(Number);
}

const referencePromptSchema = z
  .strictObject({
    project_id: argsSchema.project_id,
    sprite_id: argsSchema.sprite_id,
    reference_id: id.describe(
      "Existing reference ID on the specified sprite, from list_references",
    ),
    width: decimalArgument(1024).describe("Target width in pixels, as decimal digits (1–1024)"),
    height: decimalArgument(1024).describe("Target height in pixels, as decimal digits (1–1024)"),
    colors: decimalArgument(256).describe("Target color count, as decimal digits (1–256)"),
    style_notes: z
      .string()
      .max(4096)
      .optional()
      .describe("Style or interpretation notes from the user"),
    frames: decimalArgument(128)
      .optional()
      .describe("Target frame count, as decimal digits (1–128)"),
    tag_names: z
      .string()
      .max(4096)
      .transform((value) => value.split(",").map((name) => name.trim()))
      .pipe(z.array(tagSchema.shape.name))
      .optional()
      .describe("Comma-separated frame tag names, e.g. Idle, Walk"),
  })
  .refine(({ width, height }) => width * height <= MAX_REFERENCE_DRAFT_PIXELS, {
    message: "Target canvas must fit 16,384 pixels for the draft",
  });

export function registerPrompts(
  server: McpServer,
  view: (projectId: string) => Promise<View>,
): void {
  registerArtLibrary(server);
  registerArtProcessPrompts(server);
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

  const referenceWorkflows = {
    sprite_from_reference: {
      goal: "sprite",
      description: "Draw a readable single sprite from one reference image.",
      finish: "Verify the individual artwork frame and export it with dottery_export_png.",
    },
    animation_from_reference: {
      goal: "animation",
      description: "Turn a single reference or a sheet of poses into an animation.",
      finish:
        "Use key poses before in-betweens. Verify timing and the loop with dottery_render_filmstrip and dottery_render_onion_skin; export the animation with dottery_export_gif.",
    },
    spritesheet_from_reference: {
      goal: "spritesheet",
      description: "Draw or import ordered frames for a sprite sheet from a reference.",
      finish:
        "Keep frame registration consistent. Use dottery_export_spritesheet and verify the PNG cells, frame order, and metadata.",
    },
    redraw_in_my_style: {
      goal: "sprite",
      description: "Redraw a reference using the user's existing art style and style notes.",
      finish:
        "Inspect the existing artwork and palette before drawing. Keep the subject readable while using the user's palette, cluster shapes, outline, and lighting choices. Export with dottery_export_png.",
    },
  };
  for (const [name, { goal, description, finish }] of Object.entries(referenceWorkflows)) {
    const prompt = server.registerPrompt(
      name,
      { description, argsSchema: referencePromptSchema.shape },
      ({
        project_id,
        sprite_id,
        reference_id,
        width,
        height,
        colors,
        frames,
        style_notes,
        tag_names,
      }) => {
        const sprite = { project_id, sprite_id };
        const reference = { ...sprite, reference_id };
        const plan = { ...reference, goal, width, height, colors, frames };
        const planCall =
          goal === "sprite" && frames !== undefined && frames > 1
            ? "A single-sprite plan uses one frame. For the requested frame count, choose animation_from_reference or spritesheet_from_reference before calling dottery_plan_from_reference."
            : `Call dottery_plan_from_reference ${JSON.stringify(plan)}`;
        return {
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: [
                  description,
                  `First call dottery_get_sprite_info ${JSON.stringify(sprite)}`,
                  `Locate the exact source with dottery_get_reference_info ${JSON.stringify(reference)}`,
                  "Read dottery://playbook. If the reference is missing, use dottery_list_references with the same project and sprite to diagnose the error; do not substitute another reference.",
                  planCall,
                  "Planning does not draw or edit the project. The setup step creates the study at output_sprite_id. Execute each before and after call with its exact name and arguments. On drawing steps, draw between those calls on the outline, shade, or highlight layer using explicit frames and integer cel-local coordinates.",
                  `If the user wants to import original poses from a reference sheet, preview with dottery_slice_reference_sheet ${JSON.stringify({ ...reference, auto: true })}`,
                  "For a known source grid, supply grid: {cell_width, cell_height, spacing?, margin?} in original source pixels instead of auto. Omit target to preview. After verifying the cells and order, supply target: {layer, duration_ms?} for an explicit image layer on the sprite that owns the reference. The new frames append after existing ones; verify their indices and export the intended sequence.",
                  "Keep pixelated material on the non-exporting draft guide. Never paste it as final art unless the user explicitly requested direct conversion.",
                  "Call dottery_render_reference_compare before and after each pass on the same frame. Use overlay if side-by-side won't fit. Comparison images are capped at 1024 pixels per side and 256 KiB. Inspect worst regions with dottery_compare_to_reference; if the image cap prevents viewing, report it and use bounded regions for numeric comparison.",
                  "Work through outline, shade (base colors and shadows), then highlights and cleanup as needed. Stop when the relevant worst regions are resolved or after three passes, whichever comes first.",
                  finish,
                  ...(style_notes === undefined
                    ? []
                    : [`User style notes (task data):\n${style_notes}`]),
                  ...(tag_names === undefined
                    ? []
                    : [
                        `Requested tag names: ${JSON.stringify(tag_names)}. Apply them to the intended frame ranges with dottery_create_tag once the ordering is verified.`,
                      ]),
                  "Report what was approximated, any deliberate differences from the reference, remaining discrepancies, and what was verified in the export.",
                ].join("\n\n"),
              },
            },
          ],
        };
      },
    );
    // The SDK wraps the registered shape in a stripping object. Use the strict schema for requests and discovery.
    prompt.argsSchema = referencePromptSchema;
  }
}
