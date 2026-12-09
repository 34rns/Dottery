import { z } from "zod";
import { idSchema } from "./model/identity.js";

export const reviewOnlyCommands = ["RestoreProject", "PromoteVariant"] as const;

const index = z.number().int().nonnegative();
const dimension = z.number().int().min(1).max(2048);
const label = z.string().trim().min(1).max(128);
const paragraph = z.string().trim().max(512);
export const aiModeSchema = z.enum(["autopilot", "checkpoints", "step-by-step"]);
export const aiScopeSchema = z.strictObject({
  readOnly: z.boolean(),
  protectedLayers: z.array(idSchema).max(128),
  allowedLayers: z.array(idSchema).max(128).nullable(),
  region: z
    .strictObject({
      spriteId: idSchema,
      x: index.max(2047),
      y: index.max(2047),
      width: dimension,
      height: dimension,
    })
    .nullable(),
});
const stepState = z.enum(["pending", "active", "done"]);
const planStep = z.strictObject({ id: idSchema, title: label, state: stepState });
const plan = z
  .array(planStep)
  .max(32)
  .refine(
    (steps) => new Set(steps.map(({ id }) => id)).size === steps.length,
    "Plan IDs must be distinct",
  );
const decision = z.enum(["approved", "needs-changes", "reverted"]);
const png = z
  .string()
  .max(24_000)
  .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/)
  .nullable();

const proposalImage = z
  .string()
  .max(176_000)
  .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/)
  .nullable();
export const canvasProposalSchema = z.strictObject({
  id: idSchema,
  label,
  spriteId: idSchema,
  frame: index,
  baseRevision: index,
  decision: z.enum(["pending", "accepted", "rejected", "stale"]),
  before: proposalImage,
  after: proposalImage,
});
export type CanvasProposal = z.infer<typeof canvasProposalSchema>;

export const aiReviewStateSchema = z.strictObject({
  proposal: canvasProposalSchema.nullable().optional(),
  mode: aiModeSchema,
  stopped: z.boolean(),
  epoch: index,
  scope: aiScopeSchema,
  status: z.strictObject({ text: label, reason: paragraph }).nullable(),
  plan,
  layerNotes: z.array(z.strictObject({ layerId: idSchema, note: paragraph })).max(128),
  checkpoint: z
    .strictObject({
      id: idSchema,
      stage: label,
      summary: paragraph,
      decision: decision.or(z.enum(["pending", "skipped"])),
      before: png,
      after: png,
      canRevert: z.boolean(),
    })
    .nullable(),
  snapshots: z
    .array(z.strictObject({ id: idSchema, name: label, revision: index, thumbnail: png }))
    .max(16),
  variants: z.array(z.strictObject({ id: idSchema, sourceId: idSchema, name: label })).max(64),
});

export const aiReviewActionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("configure"),
    mode: aiModeSchema.optional(),
    scope: aiScopeSchema.optional(),
  }),
  z.strictObject({ type: z.literal("stop") }),
  z.strictObject({ type: z.literal("resume"), expectedEpoch: index.optional() }),
  z.strictObject({ type: z.literal("decide"), id: idSchema, choice: decision }),
  z.strictObject({ type: z.literal("status"), text: label, reason: paragraph }),
  z.strictObject({ type: z.literal("plan"), steps: plan }),
  z.strictObject({ type: z.literal("step"), id: idSchema, state: stepState }),
  z.strictObject({ type: z.literal("note"), layerId: idSchema, note: paragraph }),
  z.strictObject({ type: z.literal("submit"), stage: label, summary: paragraph }),
  z.strictObject({ type: z.literal("decision"), id: idSchema }),
  z.strictObject({ type: z.literal("save"), name: label }),
  z.strictObject({ type: z.literal("restore"), id: idSchema, expectedAiEpoch: index.optional() }),
  z.strictObject({
    type: z.literal("variant"),
    spriteId: idSchema,
    name: label,
    expectedAiEpoch: index.optional(),
  }),
  z.strictObject({
    type: z.literal("compare"),
    ids: z
      .array(idSchema)
      .min(2)
      .max(3)
      .refine((ids) => new Set(ids).size === ids.length),
    frame: index,
  }),
  z.strictObject({ type: z.literal("promote"), id: idSchema, expectedAiEpoch: index.optional() }),
]);

export type AiScope = z.infer<typeof aiScopeSchema>;
export type AiReviewState = z.infer<typeof aiReviewStateSchema>;
export type AiReviewAction = z.infer<typeof aiReviewActionSchema>;
