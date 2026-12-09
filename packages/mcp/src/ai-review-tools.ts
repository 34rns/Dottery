import { setTimeout as delay } from "node:timers/promises";
import { type AiReviewAction, aiReviewStateSchema } from "@dottery/core";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { DaemonClient } from "./daemon-client.js";
import type { RegisterTool } from "./tools.js";

const id = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value.trim() !== "");
const label = z.string().trim().min(1).max(128);
const paragraph = z.string().trim().max(512);
const state = z.enum(["pending", "active", "done"]);
const project = { project_id: id };
const responseSchema = z.looseObject({
  projectId: id,
  revision: z.number().int().nonnegative(),
  checkpoint: z.unknown().optional(),
  png: z.string().optional(),
});
const endpoint = (value: string) => `/api/projects/${encodeURIComponent(value)}/ai`;
type Context = {
  register: RegisterTool;
  client: DaemonClient;
  result: (data: Record<string, unknown>, content?: CallToolResult["content"]) => CallToolResult;
  requireNoBatch: () => void;
  epoch: () => number | undefined;
};

export function registerAiReviewTools({
  register,
  client,
  result,
  requireNoBatch,
  epoch,
}: Context): void {
  async function reply(projectId: string, input?: AiReviewAction, query = "") {
    const { projectId: acknowledged, ...data } = responseSchema.parse(
      await client.json(`${endpoint(projectId)}${query}`, input, 1024 * 1024),
    );
    if (acknowledged !== projectId)
      throw new Error("Daemon acknowledged a different review project");
    return { project_id: projectId, ...data };
  }
  const send = async (id: string, action: AiReviewAction) => result(await reply(id, action));
  const checkDecision = (id: string, checkpoint: string) =>
    reply(id, undefined, `?checkpoint=${encodeURIComponent(checkpoint)}`);

  register(
    "set_status",
    "Set the read-only AI status line and reason in connected editors.",
    { ...project, text: label, reason: paragraph.default("") },
    ({ project_id, text, reason }) => send(project_id, { type: "status", text, reason }),
  );
  register(
    "set_plan",
    "Replace the visible checklist with up to 32 explicit steps.",
    { ...project, steps: z.array(z.strictObject({ id, title: label, state })).max(32) },
    ({ project_id, steps }) => send(project_id, { type: "plan", steps }),
  );
  register(
    "update_plan_step",
    "Update a checklist step by its existing ID.",
    { ...project, step_id: id, state },
    ({ project_id, step_id, state }) => send(project_id, { type: "step", id: step_id, state }),
  );
  register(
    "note_layer",
    "Set a short read-only note for an explicit existing layer; an empty note removes it.",
    { ...project, layer: id, note: paragraph },
    ({ project_id, layer, note }) => send(project_id, { type: "note", layerId: layer, note }),
  );
  register(
    "submit_checkpoint",
    "Submit finished artwork for approval. Step-by-step mode annotates the last committed step.",
    { ...project, stage: label, summary: paragraph },
    async ({ project_id, stage, summary }) => {
      requireNoBatch();
      return send(project_id, { type: "submit", stage, summary });
    },
  );
  register(
    "get_checkpoint_decision",
    "Read the editor decision for a checkpoint ID.",
    { ...project, checkpoint_id: id },
    async ({ project_id, checkpoint_id }) => result(await checkDecision(project_id, checkpoint_id)),
    true,
  );
  register(
    "wait_for_checkpoint",
    "Wait up to ten seconds for the editor decision; timed_out means it remains pending.",
    {
      ...project,
      checkpoint_id: id,
      timeout_ms: z.number().int().min(0).max(10_000).default(5_000),
    },
    async ({ project_id, checkpoint_id, timeout_ms }) => {
      const deadline = performance.now() + timeout_ms;
      for (;;) {
        const data = await checkDecision(project_id, checkpoint_id);
        const checkpoint = z.object({ decision: z.string() }).parse(data.checkpoint);
        if (checkpoint.decision !== "pending") return result({ ...data, timed_out: false });
        const remaining = deadline - performance.now();
        if (remaining <= 0) return result({ ...data, timed_out: true });
        await delay(Math.min(200, remaining));
      }
    },
    true,
  );
  register(
    "save_snapshot",
    "Remember committed artwork under a name in the bounded daemon review history.",
    { ...project, name: label },
    async ({ project_id, name }) => {
      requireNoBatch();
      return send(project_id, { type: "save", name });
    },
  );
  register(
    "list_snapshots",
    "List named artwork snapshots and variant associations in this review session.",
    project,
    async ({ project_id }) => {
      const current = aiReviewStateSchema.parse(await client.json(endpoint(project_id)));
      return result({
        project_id,
        snapshots: current.snapshots.map(({ thumbnail: _thumbnail, ...entry }) => entry),
        variants: current.variants,
      });
    },
    true,
  );
  register(
    "restore_snapshot",
    "Restore a named snapshot through a single shared Undo; editor controls and scope still apply.",
    { ...project, snapshot_id: id },
    async ({ project_id, snapshot_id }) => {
      requireNoBatch();
      return send(project_id, { type: "restore", id: snapshot_id, expectedAiEpoch: epoch() });
    },
  );
  register(
    "create_variant",
    "Duplicate a sprite as an independent named variant in one shared Undo.",
    { ...project, sprite_id: id, name: label },
    async ({ project_id, sprite_id, name }) => {
      requireNoBatch();
      return send(project_id, {
        type: "variant",
        spriteId: sprite_id,
        name,
        expectedAiEpoch: epoch(),
      });
    },
  );
  register(
    "compare_variants",
    "Render two or three explicit variants in one common-scale PNG.",
    {
      ...project,
      variant_ids: z.array(id).min(2).max(3),
      frame: z.number().int().nonnegative().default(0),
    },
    async ({ project_id, variant_ids, frame }) => {
      const { png, ...data } = await reply(project_id, {
        type: "compare",
        ids: variant_ids,
        frame,
      });
      if (typeof png !== "string" || png.length > Math.ceil((256 * 1024) / 3) * 4)
        throw new RangeError("Variant comparison exceeds the PNG limit");
      const bytes = Buffer.from(png, "base64");
      if (!bytes.length || bytes.byteLength > 256 * 1024 || bytes.toString("base64") !== png)
        throw new Error("Daemon returned invalid comparison image bytes");
      return result(data, [{ type: "image", mimeType: "image/png", data: png }]);
    },
    true,
  );
  register(
    "promote_variant",
    "Copy a variant's artwork into its source sprite in one shared Undo.",
    { ...project, variant_id: id },
    async ({ project_id, variant_id }) => {
      requireNoBatch();
      return send(project_id, { type: "promote", id: variant_id, expectedAiEpoch: epoch() });
    },
  );
}
