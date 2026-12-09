import { Buffer } from "node:buffer";
import {
  aiReviewStateSchema,
  createCel,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  deserializeProject,
  type Project,
  type RGBA,
  serializeProject,
} from "@dottery/core";
import { History } from "@dottery/core/commands";
import { decodePng } from "@dottery/core/formats";
import { expect, test } from "vitest";
import { AiReview } from "./ai-review-state.js";

const red: RGBA = { r: 220, g: 10, b: 30, a: 255 };
const blue: RGBA = { r: 20, g: 30, b: 240, a: 255 };

function fixture(width = 2, height = 2, buffers = [createRgbaBuffer(width, height)]) {
  return createProject({
    id: "review-project",
    createdAt: "2026-12-09T00:00:00.000Z",
    palettes: [createPalette({ id: "palette" })],
    sprites: [
      createSprite({
        id: "sprite",
        width,
        height,
        paletteId: "palette",
        layers: buffers.map((_, index) => createLayer({ id: `ink-${index}` })),
        cels: buffers.map((buffer, index) =>
          createCel({ layerId: `ink-${index}`, frameIndex: 0, buffer }),
        ),
      }),
    ],
  });
}

function draw(history: History, color: RGBA, x = 0, y = 0) {
  history.execute({
    type: "SetPixels",
    params: {
      target: { spriteId: "sprite", layerId: "ink-0", frameIndex: 0 },
      pixels: [{ x, y, color }],
    },
  });
}

function readPng(uri: string | null) {
  if (!uri?.startsWith("data:image/png;base64,")) throw new Error("Expected a PNG data URI");
  return decodePng(Buffer.from(uri.slice("data:image/png;base64,".length), "base64"));
}

function unexpectedRestore() {
  throw new Error("Unexpected restore");
}

test("reports detached status, plan, layer notes and scope through the shared schema", () => {
  const review = new AiReview();
  const project = fixture(2, 2, [createRgbaBuffer(2, 2), createRgbaBuffer(2, 2)]);
  const step = { id: "outline", title: "Outline", state: "pending" as const };
  review.configure(project, { type: "status", text: "Drawing", reason: "Refine the silhouette" });
  review.configure(project, { type: "plan", steps: [step] });
  review.configure(project, { type: "step", id: "outline", state: "active" });
  review.configure(project, { type: "note", layerId: "ink-0", note: "Outline only" });
  const scope = {
    readOnly: false,
    protectedLayers: ["ink-1"],
    allowedLayers: ["ink-0"],
    region: { spriteId: "sprite", x: 0, y: 0, width: 2, height: 2 },
  };
  review.configure(project, { type: "configure", scope });
  step.title = "Caller changed title";
  scope.protectedLayers.length = 0;
  const detached = review.state;
  const [detachedNote] = detached.layerNotes;
  if (!detachedNote || !detached.scope.region) throw new Error("Review state is incomplete");
  detachedNote.note = "Reader changed note";
  detached.scope.region.width = 1;

  expect(aiReviewStateSchema.parse(review.state)).toMatchObject({
    mode: "autopilot",
    status: { text: "Drawing", reason: "Refine the silhouette" },
    plan: [{ id: "outline", title: "Outline", state: "active" }],
    layerNotes: [{ layerId: "ink-0", note: "Outline only" }],
    scope: { protectedLayers: ["ink-1"], region: { width: 2 } },
  });
  expect(() => review.configure(project, { type: "step", id: "missing", state: "done" })).toThrow(
    /plan step/i,
  );
});

test("STOP advances the epoch even when already stopped, while reads and manual review state stay available", () => {
  const review = new AiReview();
  const project = fixture();
  const saved = review.saveSnapshot(project, 0, "Original");
  expect(review.active).toBe(false);
  expect(() => review.assertWrite()).not.toThrow();

  review.stop();
  review.stop();
  expect(review.epoch).toBe(2);
  expect(review.active).toBe(true);
  expect(review.state.stopped).toBe(true);
  expect(() => review.assertWrite()).toThrow(/stopped/i);
  expect(review.snapshot(saved.id)).toBe(serializeProject(project));

  review.configure(project, {
    type: "configure",
    scope: { ...review.state.scope, readOnly: true },
  });
  review.configure(project, { type: "resume" });
  expect(review.state).toMatchObject({ stopped: false, epoch: 2 });
  expect(review.active).toBe(true);
  expect(() => review.assertWrite()).toThrow(/read.only/i);
});

test("autopilot records a skipped checkpoint without blocking the next write", () => {
  const review = new AiReview();
  const project = fixture();
  const history = new History(project);
  review.beforeAi(project);
  draw(history, red);
  review.afterAi(project, 1, "Draw");
  expect(review.state.checkpoint).toBeNull();

  const result = review.submit(project, 1, "Silhouette", "First draft");
  expect(result).toMatchObject({ decision: "skipped", canRevert: false });
  expect(Array.from(readPng(result.before).data.slice(0, 4))).toEqual([0, 0, 0, 0]);
  expect(Array.from(readPng(result.after).data.slice(0, 4))).toEqual([220, 10, 30, 255]);
  expect(() => review.assertWrite()).not.toThrow();
  review.submit(project, 1, "Final", "Reviewed");
  expect(review.decision(result.id)).toEqual(result);
});

test("checkpoint review retains the baseline across edits and only resolves after a successful restore", () => {
  const review = new AiReview();
  const project = fixture();
  const history = new History(project);
  const initial = serializeProject(project);
  review.configure(project, { type: "configure", mode: "checkpoints" });
  expect(review.active).toBe(true);
  review.beforeAi(project);
  draw(history, red);
  review.afterAi(project, 1, "Draw");
  review.beforeAi(project);
  draw(history, blue, 1);
  review.afterAi(project, 2, "Shade");
  expect(() => review.assertWrite()).not.toThrow();
  const checkpoint = review.submit(project, 2, "Base colors", "Red and blue placed");

  expect(checkpoint).toMatchObject({ decision: "pending", canRevert: true });
  expect(Array.from(readPng(checkpoint.before).data.slice(0, 8))).toEqual(Array(8).fill(0));
  expect(Array.from(readPng(checkpoint.after).data.slice(0, 8))).toEqual([
    220, 10, 30, 255, 20, 30, 240, 255,
  ]);
  expect(() => review.assertWrite()).toThrow(/checkpoint/i);
  expect(() => review.decide(project, 1, checkpoint.id, "reverted", unexpectedRestore)).toThrow(
    /revision/i,
  );
  expect(() =>
    review.decide(project, 2, checkpoint.id, "reverted", () => {
      throw new Error("Restore could not commit");
    }),
  ).toThrow("Restore could not commit");
  expect(review.decision(checkpoint.id).decision).toBe("pending");
  expect(review.state.checkpoint?.canRevert).toBe(true);

  let restored: Project | undefined;
  review.decide(project, 2, checkpoint.id, "reverted", (snapshot) => {
    restored = deserializeProject(snapshot);
  });
  if (!restored) throw new Error("Checkpoint restore did not run");
  expect(serializeProject(restored)).toBe(initial);
  expect(review.decision(checkpoint.id).decision).toBe("reverted");
  expect(review.state.checkpoint?.canRevert).toBe(false);
  expect(() => review.assertWrite()).not.toThrow();
});

test("a manual edit invalidates reversion while an open stage is still collecting AI edits", () => {
  const review = new AiReview();
  const project = fixture();
  const history = new History(project);
  review.configure(project, { type: "configure", mode: "checkpoints" });
  review.beforeAi(project);
  draw(history, red);
  review.afterAi(project, 1, "Draw");
  draw(history, blue, 1);
  review.afterUser();
  review.beforeAi(project);
  draw(history, red, 0, 1);
  review.afterAi(project, 3, "More drawing");

  const checkpoint = review.submit(project, 3, "Colors", "First draft");
  expect(checkpoint.canRevert).toBe(false);
  expect(() => review.decide(project, 3, checkpoint.id, "reverted", unexpectedRestore)).toThrow(
    /revert/i,
  );
  review.decide(project, 3, checkpoint.id, "approved", unexpectedRestore);
  expect(review.decision(checkpoint.id).decision).toBe("approved");
});

test("step-by-step pauses each changed commit and submit labels the existing checkpoint", () => {
  const review = new AiReview();
  const project = fixture();
  const history = new History(project);
  review.configure(project, { type: "configure", mode: "step-by-step" });
  review.beforeAi(project);
  draw(history, red);
  review.afterAi(project, 1, "SetPixels");
  const pending = review.state.checkpoint;
  if (!pending) throw new Error("Step-by-step did not create a checkpoint");
  expect(pending).toMatchObject({ stage: "SetPixels", decision: "pending", canRevert: true });
  expect(() => review.assertWrite()).toThrow(/checkpoint/i);

  expect(review.submit(project, 1, "Ink pass", "Outline complete")).toEqual({
    ...pending,
    stage: "Ink pass",
    summary: "Outline complete",
  });
  draw(history, blue, 1);
  review.afterUser();
  expect(review.state.checkpoint?.canRevert).toBe(false);
  expect(() => review.decide(project, 2, pending.id, "reverted", unexpectedRestore)).toThrow(
    /revert/i,
  );
  review.decide(project, 2, pending.id, "needs-changes", unexpectedRestore);
  expect(() => review.assertWrite()).not.toThrow();

  review.beforeAi(project);
  draw(history, red, 1, 1);
  review.afterAi(project, 3, "SetPixels");
  expect(review.state.checkpoint).toMatchObject({ decision: "pending", canRevert: true });
  expect(review.state.checkpoint?.id).not.toBe(pending.id);
  expect(review.decision(pending.id).decision).toBe("needs-changes");
});

test("selecting autopilot releases the existing checkpoint and discards its revert payload", () => {
  const review = new AiReview();
  const project = fixture();
  review.configure(project, { type: "configure", mode: "checkpoints" });
  const pending = review.submit(project, 0, "Review", "Confirm stage");
  review.configure(project, { type: "configure", mode: "autopilot" });

  expect(review.decision(pending.id).decision).toBe("skipped");
  expect(review.active).toBe(false);
  expect(() => review.assertWrite()).not.toThrow();
});

test("starting step-by-step after prior autopilot work can revert only the new step", () => {
  const review = new AiReview();
  const project = fixture();
  const history = new History(project);
  review.beforeAi(project);
  draw(history, red);
  review.afterAi(project, 1, "Earlier edit");
  const beforeModeSwitch = serializeProject(project);
  review.configure(project, { type: "configure", mode: "step-by-step" });
  review.beforeAi(project);
  draw(history, blue, 1);
  review.afterAi(project, 2, "New step");
  const checkpoint = review.state.checkpoint;
  if (!checkpoint) throw new Error("Step-by-step did not create a checkpoint");

  expect(checkpoint.canRevert).toBe(true);
  let beforeStep: string | undefined;
  review.decide(project, 2, checkpoint.id, "reverted", (snapshot) => {
    beforeStep = snapshot;
  });
  expect(beforeStep).toBe(beforeModeSwitch);
});

test("only the last eight named snapshots are retained with independently restorable bytes", () => {
  const review = new AiReview();
  const project = fixture();
  const history = new History(project);
  const oldest = review.saveSnapshot(project, 0, "Draft 0");
  draw(history, red);
  const saved = serializeProject(project);
  const expected = review.saveSnapshot(project, 1, "Draft 1");
  draw(history, blue);
  for (let revision = 2; revision <= 8; revision++)
    review.saveSnapshot(project, revision, `Draft ${revision}`);

  expect(review.state.snapshots.map(({ revision }) => revision)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(() => review.snapshot(oldest.id)).toThrow(/snapshot.*evicted/i);
  expect(review.snapshot(expected.id)).toBe(saved);
  expect(Array.from(readPng(expected.thumbnail).data.slice(0, 4))).toEqual([220, 10, 30, 255]);
});

test("the total snapshot byte budget evicts older entries before the count limit", () => {
  const review = new AiReview();
  const project = fixture(2, 2, [createRgbaBuffer(2048, 2048)]);
  const first = review.saveSnapshot(project, 0, "Large draft");
  const next = review.saveSnapshot(project, 1, "Large revision");

  expect(review.state.snapshots.map(({ id }) => id)).toEqual([next.id]);
  expect(() => review.snapshot(first.id)).toThrow(/snapshot.*evicted/i);
  expect(review.snapshot(next.id)).toMatch(/review-project/);
});

test("a snapshot larger than the entire byte budget preserves the prior retained entries", () => {
  const review = new AiReview();
  const saved = review.saveSnapshot(fixture(), 0, "Retain me");
  const tooLarge = fixture(2, 2, [createRgbaBuffer(2048, 2048), createRgbaBuffer(1536, 1536)]);

  expect(() => review.saveSnapshot(tooLarge, 1, "Too large")).toThrow(/snapshot.*budget/i);
  expect(review.state.snapshots).toEqual([saved]);
});

test("thumbnails use nearest pixel samples and omit oversized renders without losing the snapshot", () => {
  const review = new AiReview();
  const project = fixture(128, 64);
  draw(new History(project), red, 3, 5);
  const saved = review.saveSnapshot(project, 0, "Wide art");
  const image = readPng(saved.thumbnail);
  expect(image).toMatchObject({ width: 64, height: 32 });
  expect(Array.from(image.data.slice((2 * 64 + 1) * 4, (2 * 64 + 2) * 4))).toEqual([
    220, 10, 30, 255,
  ]);
  expect(saved.thumbnail?.length).toBeLessThanOrEqual(16 * 1024);

  const large = fixture(2048, 2048, [createRgbaBuffer(1, 1)]);
  const withoutThumbnail = review.saveSnapshot(large, 1, "Oversized canvas");
  expect(withoutThumbnail.thumbnail).toBeNull();
  expect(review.snapshot(withoutThumbnail.id)).toBe(serializeProject(large));
});

test("a small scoped crop can produce an exact thumbnail from a large sprite", () => {
  const review = new AiReview();
  const project = fixture(2048, 2048, [createRgbaBuffer(4, 4)]);
  draw(new History(project), red, 3, 1);
  review.configure(project, {
    type: "configure",
    scope: {
      ...review.state.scope,
      region: { spriteId: "sprite", x: 2, y: 1, width: 2, height: 1 },
    },
  });
  const image = readPng(review.saveSnapshot(project, 1, "Scoped art").thumbnail);
  expect(image).toMatchObject({ width: 2, height: 1 });
  expect(Array.from(image.data)).toEqual([0, 0, 0, 0, 220, 10, 30, 255]);
});

test("variant metadata can be read by sprite ID without changing the document", () => {
  const review = new AiReview();
  const project = fixture();
  const original = serializeProject(project);
  const metadata = review.addVariant({ id: "idea-b", sourceId: "sprite", name: "B: Bold outline" });
  metadata.name = "Caller changed label";
  expect(review.state.variants).toEqual([
    { id: "idea-b", sourceId: "sprite", name: "B: Bold outline" },
  ]);
  expect(serializeProject(project)).toBe(original);
});
