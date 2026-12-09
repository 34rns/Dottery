import {
  buildQualityFix,
  critiqueSprite,
  qualityFixCategory,
  qualityRubricSchema,
  qualityTarget,
} from "@dottery/core";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { referenceDraft } from "./reference-tools.js";
import type { Edit, RegisterTool, View } from "./tools.js";

type Context = {
  register: RegisterTool;
  view: (projectId: string) => Promise<View>;
  edit: (
    projectId: string,
    label: string,
    build: (project: View["project"], current: View) => Edit,
    conditions: { expected_revision: number },
  ) => Promise<CallToolResult>;
  result: (data: Record<string, unknown>) => CallToolResult;
};

const id = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value.trim() !== "");
const index = z.number().int().nonnegative();
const coordinate = index.max(2047);
const scopeFields = { sprite_id: id, frames: z.array(index).min(1).max(32).optional() };
const issue = z.strictObject({
  kind: z.enum(["orphan", "duplicate_color", "jaggy"]),
  frame: index,
  x: coordinate,
  y: coordinate,
});

export function registerQualityTools({ register, view, edit, result }: Context) {
  register(
    "critique_sprite",
    "Measure pixel-art signals and declared rules; scores do not judge artistic taste. Returns coordinate findings and opt-in safe repairs for an explicit raw image layer.",
    {
      project_id: id,
      scope: z.strictObject({ ...scopeFields, layer: id.optional(), reference_id: id.optional() }),
      rubric: qualityRubricSchema.optional(),
    },
    async ({ project_id, scope, rubric }) => {
      const current = await view(project_id);
      const { sprite } = qualityTarget(current.project, scope);
      if (
        scope.reference_id !== undefined &&
        !sprite.references?.some(({ id }) => id === scope.reference_id)
      )
        throw new Error("Reference does not exist in the addressed sprite");
      if (scope.reference_id !== undefined && scope.layer !== undefined)
        throw new Error("Reference critique requires a sprite-space scope; omit layer");
      const referenceId =
        scope.reference_id ??
        (sprite.references?.length === 1 ? sprite.references[0]?.id : undefined);
      const useReference =
        scope.layer === undefined &&
        referenceId !== undefined &&
        (rubric?.categories?.includes("reference") ?? true);
      const reference = useReference
        ? await referenceDraft(
            current.project,
            { project_id, sprite_id: sprite.id, reference_id: referenceId },
            sprite.width,
            sprite.height,
            "nearest",
          )
        : undefined;
      const { findings, repairs, unavailable, ...report } = critiqueSprite(
        current.project,
        scope,
        rubric,
        reference,
      );
      if (
        !referenceId &&
        (sprite.references?.length ?? 0) > 1 &&
        unavailable.reference &&
        scope.layer === undefined
      )
        unavailable.reference = "Multiple references are attached; choose scope.reference_id.";
      const repairScope = { sprite_id: scope.sprite_id, layer: scope.layer };
      const suggestions = current.pending
        ? []
        : repairs.map((repair) => ({
            ...repair,
            tool_call: {
              name: "dottery_auto_fix",
              arguments: {
                project_id,
                scope: repairScope,
                expected_revision: current.revision,
                issues: [repair],
              },
            },
          }));
      return result({
        project_id,
        revision: current.revision,
        pending: current.pending,
        changed: false,
        coordinate_space: scope.layer === undefined ? "sprite" : "cel-local",
        ...(reference && referenceId ? { reference_id: referenceId } : {}),
        ...report,
        unavailable,
        quality_gate: { high_severity: report.totals.high, max_passes: 5 },
        safe_repairs: suggestions,
        findings: findings.map((finding) => {
          const { frame, x, y, width = 1, height = 1 } = finding;
          const repair = suggestions.find(
            (entry) =>
              entry.frame === frame &&
              entry.x === x &&
              entry.y === y &&
              qualityFixCategory[entry.kind] === finding.category,
          );
          return {
            ...finding,
            ...(repair ? { suggested_fix: repair.tool_call } : {}),
            suggested_inspection: {
              name: "dottery_zoom_crops",
              arguments: {
                project_id,
                sprite_id: scope.sprite_id,
                frame,
                ...(scope.layer ? { layer: scope.layer } : {}),
                regions: [
                  {
                    x: x - 1,
                    y: y - 1,
                    width: Math.min(64, width + 2),
                    height: Math.min(64, height + 2),
                  },
                ],
              },
            },
          };
        }),
      });
    },
    true,
  );

  register(
    "auto_fix",
    "Apply only explicit current safe repairs from critique_sprite. Requires a confirmed revision and exact image layer. Applies all requested pixels together in one Undo, or rejects the whole request.",
    {
      project_id: id,
      scope: z.strictObject({ ...scopeFields, layer: id }),
      expected_revision: index,
      issues: z.array(issue).min(1).max(128),
    },
    async ({ project_id, scope, expected_revision, issues }) =>
      edit(
        project_id,
        "Fix art quality issues",
        (project, current) => {
          if (current.pending)
            throw new Error(
              "Finish the staged batch and run critique_sprite again before applying repairs",
            );
          const frames = scope.frames ?? [...new Set(issues.map(({ frame }) => frame))];
          return {
            command: buildQualityFix(project, { ...scope, frames }, issues),
            details: { repaired: issues.length },
          };
        },
        { expected_revision },
      ),
  );
}
