import {
  createFrame,
  createLayer,
  createProject,
  createSprite,
  createTag,
  fitReferenceToCanvas,
  frameSchema,
  type Project,
  type ProjectSnapshot,
  prepareReferenceSheet,
  refImageSchema,
  serializeProject,
} from "@dottery/core";
import type { CommandData } from "@dottery/core/commands";
import type { SliceOptions } from "@dottery/core/formats";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { MAX_COMMAND_BYTES } from "./daemon-client.js";
import { decoderFor, referenceIn, spriteIn } from "./reference-tools.js";
import type { Edit, RegisterTool, View } from "./tools.js";

const id = refImageSchema.shape.id;
const revision = z.number().int().nonnegative();
const side = z.number().int().min(1).max(1024);
const sourceSide = z.number().int().min(1).max(16384);
const gap = z.number().int().nonnegative().max(16384);
export const MAX_REFERENCE_DRAFT_PIXELS = 16_384;
const goal = z.enum(["sprite", "animation", "spritesheet"]);
const colors = z.number().int().min(1).max(256);
const frames = z.number().int().min(1).max(128);
const scope = { project_id: id, sprite_id: id, reference_id: id };
const read = {
  ...scope,
  origin: z.string(),
  revision,
  pending: z.boolean(),
  changed: z.literal(false),
};
const callSchema = z.strictObject({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()),
});
const stepSchema = z.strictObject({
  phase: z.enum(["analyze", "setup", "draft", "outline", "shade", "highlight", "verify", "export"]),
  instructions: z.string(),
  before: z.array(callSchema),
  after: z.array(callSchema),
});
type Step = z.infer<typeof stepSchema>;
type WireCall = z.infer<typeof callSchema>;
type Scope = z.infer<z.ZodObject<typeof scope>>;
type PlanInput = Scope & {
  goal: z.infer<typeof goal>;
  width: number;
  height: number;
  colors: number;
  frames?: number | undefined;
};
type Context = {
  register: RegisterTool;
  view(projectId: string): Promise<View>;
  edit(
    projectId: string,
    label: string,
    build: (project: Project) => Promise<Edit>,
  ): Promise<CallToolResult>;
  result(data: Record<string, unknown>): CallToolResult;
};

const call = (name: string, args: Record<string, unknown>): WireCall => ({
  name: `dottery_${name}`,
  arguments: args,
});

const phases = [
  ["outline", "Outline", "Draw a readable silhouette with deliberate pixel clusters on Outline."],
  ["shade", "Shading", "Block in base colors and shade on Shading using one light direction."],
  ["highlight", "Highlights", "Add selective highlights on Highlights; avoid noisy single pixels."],
] as const;

function prospectiveSpriteId(project: Project): string {
  const used = new Set(project.sprites.map(({ id }) => id));
  let candidate = "reference-study";
  for (let suffix = 2; used.has(candidate); suffix++) candidate = `reference-study-${suffix}`;
  return candidate;
}

function makePlan(project: Project, args: PlanInput) {
  const source = spriteIn(project, args.sprite_id);
  const reference = referenceIn(source, args.reference_id);
  const { project_id, width, height } = args;
  // A fully opaque draft must fit the SetPixels, blank cel and shared command envelope.
  if (width * height > MAX_REFERENCE_DRAFT_PIXELS)
    throw new RangeError(
      "The draft must fit 16,384 pixels; choose a smaller canvas, such as 128 × 128",
    );
  const count = args.frames ?? (args.goal === "sprite" ? 1 : 4);
  if (args.goal === "sprite" && count !== 1)
    throw new Error(
      "A single-sprite plan uses one frame; choose animation or spritesheet for more frames",
    );
  const palette = project.palettes.find(({ id }) => id === source.paletteId);
  if (!palette) throw new Error("Source sprite palette is missing; call get_sprite_info");
  const spriteId = prospectiveSpriteId(project);
  const sprite = createSprite({
    id: spriteId,
    name: "Reference study",
    width,
    height,
    paletteId: palette.id,
    layers: [
      createLayer({ id: "draft", name: "Reference draft", isGuide: true }),
      ...phases.map(([id, name]) => createLayer({ id, name })),
    ],
    frames: Array.from({ length: count }, (_, index) => createFrame({ index })),
    tags: count > 1 ? [createTag({ name: "Study", from: 0, to: count - 1 })] : [],
  });
  const encoded = JSON.parse(
    serializeProject(
      createProject({
        id: project.id,
        createdAt: project.createdAt,
        palettes: [palette],
        sprites: [sprite],
      }),
    ),
  ) as ProjectSnapshot;
  const snapshotSprite = encoded.sprites[0];
  if (!snapshotSprite) throw new Error("Could not prepare the reference study sprite");

  const sourceScope = { project_id, sprite_id: args.sprite_id, reference_id: args.reference_id };
  const target = { project_id, sprite_id: spriteId };
  const referenceId = "study-source";
  const study = { ...target, reference_id: referenceId };
  const rotated = reference.rotation === 90 || reference.rotation === 270;
  const sourceSize = reference.sourceInfo;
  const position = fitReferenceToCanvas(
    rotated ? { width: sourceSize.height, height: sourceSize.width } : sourceSize,
    sprite,
    "contain",
  );
  const operations: CommandData[] = [
    { type: "AddSprite", params: { sprite: snapshotSprite } },
    {
      type: "AddReference",
      params: {
        spriteId,
        reference: {
          ...reference,
          ...position,
          id: referenceId,
          placement: "side",
          visible: true,
          locked: false,
        },
      },
    },
  ];
  const compare = (frame: number) =>
    call("render_reference_compare", { ...study, frame, layout: "overlay", scale: 1 });
  const keyFrames = count === 1 ? [0] : [0, count - 1];
  const visualChecks = keyFrames.map(compare);
  const distanceChecks = keyFrames.map((frame) =>
    call("compare_to_reference", { ...study, frame }),
  );
  const steps: Step[] = [
    {
      phase: "analyze",
      instructions:
        "Inspect the original reference and use the returned palette swatches to limit drawn colors. Transparent zero counts toward the limit.",
      before: [
        call("get_reference_info", sourceScope),
        call("reference_palette", { ...sourceScope, max_colors: args.colors }),
      ],
      after: [],
    },
    {
      phase: "setup",
      instructions: `Create a separate ${width} × ${height} study with ${count} frame(s), editable layers, and the same original reference.`,
      before: [
        call("apply_operations", { project_id, label: "Set up reference study", operations }),
      ],
      after: [],
    },
    {
      phase: "draft",
      instructions:
        "Use the pixelated result as a guide. Draw on the named artwork layers. Use a direct conversion only if the user explicitly requests one.",
      before: [
        compare(0),
        call("reference_pixelate", {
          ...study,
          width,
          height,
          colors: args.colors,
          method: "box",
          target: { layer: "draft", frame: 0 },
        }),
      ],
      after: [compare(0)],
    },
    ...phases.map(([phase, _name, instructions]) => ({
      phase,
      instructions: `${instructions} Use layer ${phase} and explicit frame indices 0–${count - 1}. The calls inspect the first and last frame; compare any other changed frame before and after painting it.`,
      before: visualChecks,
      after: [...visualChecks, ...distanceChecks],
    })),
    {
      phase: "verify",
      instructions:
        "Use the worst-region coordinates to refine visible artwork. Stop when the list is clean or after three review passes. Report what you approximated.",
      before: [...visualChecks, ...distanceChecks],
      after: [],
    },
    {
      phase: "export",
      instructions:
        "Export the artwork after committing any open batch. The guide and reference are excluded. If a sheet exceeds the 256 KiB PNG cap, export smaller explicit frame ranges.",
      before: [
        call("export_png", { ...target, options: { frames: [0] } }),
        call("export_spritesheet", {
          ...target,
          options: { layout: "grid", columns: Math.ceil(Math.sqrt(count)) },
        }),
        ...(args.goal === "animation" ? [call("export_gif", target)] : []),
      ],
      after: [],
    },
  ];
  return { output_sprite_id: spriteId, width, height, colors: args.colors, frames: count, steps };
}

export function registerReferenceWorkflows({ register, view, edit, result }: Context): void {
  register(
    "plan_from_reference",
    "Return a reference study plan with exact tool arguments and artwork targets. No edits occur unless the caller follows the steps. Target sides up to 1024 and at most 16,384 pixels total keep fully opaque draft edits within limits.",
    { ...scope, goal, width: side, height: side, colors, frames: frames.optional() },
    async (args) => {
      const current = await view(args.project_id);
      const { project_id, sprite_id, reference_id } = args;
      return result({
        project_id,
        sprite_id,
        reference_id,
        revision: current.revision,
        pending: current.pending,
        changed: false,
        goal: args.goal,
        ...makePlan(current.project, args),
      });
    },
    true,
    z.strictObject({
      ...read,
      goal,
      output_sprite_id: id,
      width: side,
      height: side,
      colors,
      frames,
      steps: z.array(stepSchema),
    }),
  );

  const grid = z.strictObject({
    cell_width: sourceSide,
    cell_height: sourceSide,
    spacing: gap.optional(),
    margin: gap.optional(),
  });
  const target = z.strictObject({
    layer: id,
    duration_ms: frameSchema.shape.durationMs.optional(),
  });
  const sliceRect = z.strictObject({
    x: revision,
    y: revision,
    width: sourceSide,
    height: sourceSide,
  });
  register(
    "slice_reference_sheet",
    "Slice the original reference source by a fixed grid or auto-detected transparent separation. Omit target to inspect bounds; supply an image layer to append the pose frames in one Undo step.",
    {
      ...scope,
      grid: grid.optional(),
      auto: z.literal(true).optional(),
      target: target.optional(),
    },
    async (args) => {
      if (!!args.grid === !!args.auto) throw new Error("Supply exactly one grid or auto:true");
      const choice: SliceOptions = args.grid
        ? {
            mode: "grid",
            cellWidth: args.grid.cell_width,
            cellHeight: args.grid.cell_height,
            ...(args.grid.spacing === undefined ? {} : { spacing: args.grid.spacing }),
            ...(args.grid.margin === undefined ? {} : { margin: args.grid.margin }),
          }
        : { mode: "auto" };
      const destination = args.target;
      async function prepare(project: Project) {
        const decodeImage = await decoderFor(project, args);
        if (destination && 4 * Math.ceil(decodeImage().data.byteLength / 3) >= MAX_COMMAND_BYTES)
          throw new RangeError(
            "The reference sheet exceeds the 1 MiB edit limit; import a smaller sheet",
          );
        const prepared = prepareReferenceSheet(project, args.sprite_id, args.reference_id, {
          slice: choice,
          decodeImage,
          ...(destination
            ? {
                target: {
                  layerId: destination.layer,
                  ...(destination.duration_ms === undefined
                    ? {}
                    : { durationMs: destination.duration_ms }),
                },
              }
            : {}),
        });
        const { source, slices } = prepared;
        return {
          command: prepared.command,
          details: { sprite_id: args.sprite_id, reference_id: args.reference_id, source, slices },
        };
      }
      if (destination)
        return edit(args.project_id, "Append reference sheet frames", async (project) => {
          const { command, details } = await prepare(project);
          if (!command) throw new Error("Reference sheet did not produce an import command");
          return { command, details };
        });
      const current = await view(args.project_id);
      const { details } = await prepare(current.project);
      return result({
        project_id: args.project_id,
        revision: current.revision,
        pending: current.pending,
        changed: false,
        ...details,
      });
    },
    false,
    z.strictObject({
      ...read,
      pending: z.boolean().optional(),
      changed: z.boolean(),
      queued: revision.optional(),
      history: z
        .strictObject({
          undoCount: revision,
          redoCount: revision,
          undoLabel: z.string().optional(),
          redoLabel: z.string().optional(),
        })
        .optional(),
      source: z.strictObject({ width: sourceSide, height: sourceSide }),
      slices: z.array(sliceRect).min(1).max(128),
    }),
  );
}
