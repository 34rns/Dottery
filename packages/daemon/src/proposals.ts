import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import {
  type CanvasProposal,
  type Cel,
  canvasProposalSchema,
  cloneBuffer,
  cloneProject,
  type Palette,
  type PixelBuffer,
  type Sprite,
} from "@dottery/core";
import {
  type CommandData,
  createCommand,
  History,
  type Patch,
  type PixelChange,
} from "@dottery/core/commands";
import { Compositor } from "@dottery/core/compositor";
import { encodePng, type RasterImage } from "@dottery/core/formats";
import { z } from "zod";
import type { ProjectSession, SessionResult } from "./session.js";

const MAX_OPERATIONS = 512;
const MAX_SIDE = 256;
const MAX_PNG_BYTES = 128 * 1024;
const MAX_SOURCE_PIXELS = 1_048_576;
const MAX_PREVIEW_WORK = 16_777_216;
const MAX_RESULTS = 32;
const ORIGIN = "ai:proposal";

const { id, spriteId, frame, label, baseRevision } = canvasProposalSchema.shape;
const pixelOperation = z.strictObject({
  type: z.enum([
    "SetPixels",
    "SetPixelsRaw",
    "DrawLine",
    "DrawRect",
    "DrawEllipse",
    "FloodFill",
    "ClearRegion",
    "PasteBuffer",
    "Transform",
    "ReplaceColor",
    "AdjustColors",
  ]),
  params: z.unknown(),
});
export const proposalInputSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("propose"),
    spriteId,
    frame,
    label,
    operations: z.array(pixelOperation).min(1).max(MAX_OPERATIONS),
    expectedAiEpoch: baseRevision.optional(),
  }),
  z.strictObject({ type: z.literal("decide"), id, accept: z.boolean() }),
]);

type ProposeInput = Extract<z.infer<typeof proposalInputSchema>, { type: "propose" }>;
type Placement = { cel: Cel; change: PixelChange };

function proposalError(message: string, statusCode: number): Error {
  return Object.assign(new Error(message), { statusCode });
}

export class ProposalController {
  #latest: CanvasProposal | null = null;
  #pending: { epoch: number; command: CommandData } | null = null;
  readonly #results = new Map<string, CanvasProposal>();

  get current(): CanvasProposal | null {
    return this.#latest;
  }

  get(id?: string): CanvasProposal {
    const latest = this.#latest;
    const state = id === undefined || latest?.id === id ? latest : this.#results.get(id);
    if (!state) throw proposalError("Canvas proposal does not exist or was evicted", 404);
    return state;
  }

  invalidate(revision: number, epoch: number): boolean {
    if (
      !this.#pending ||
      (this.#latest?.baseRevision === revision && this.#pending.epoch === epoch)
    )
      return false;
    this.#settle("stale");
    return true;
  }

  propose(session: ProjectSession, input: ProposeInput, arrivalEpoch: number): CanvasProposal {
    session.checkEdit(ORIGIN, undefined, arrivalEpoch);
    if (input.expectedAiEpoch !== undefined)
      session.checkEdit(ORIGIN, undefined, input.expectedAiEpoch);
    if (this.#pending) throw proposalError("A canvas proposal is already awaiting a decision", 409);

    const { project, revision } = session;
    const sprite = project.sprites.find(({ id }) => id === input.spriteId);
    if (!sprite?.frames[input.frame])
      throw proposalError("Proposal sprite or frame does not exist", 404);
    if (sprite.width > MAX_SIDE || sprite.height > MAX_SIDE)
      throw proposalError(
        "Proposal previews require a sprite no larger than 256 pixels per side",
        413,
      );
    const frameCels = new Map(
      sprite.cels
        .filter(({ frameIndex }) => frameIndex === input.frame)
        .map((cel) => [cel.layerId, cel]),
    );
    const command = createCommand({
      type: "Batch",
      params: { commands: input.operations, bulk: true, requireUndo: true },
    });
    if (command.type !== "Batch") throw new Error("Expected a proposal batch");
    for (const { params } of command.params.commands) {
      if (!("target" in params))
        throw new Error("Proposal commands must address existing image cels");
      const { target } = params;
      if (target.spriteId !== sprite.id || target.frameIndex !== input.frame)
        throw new Error("Proposal commands must target the selected sprite and frame");
      if (!frameCels.has(target.layerId))
        throw new Error(
          "Proposals paint existing image cels; create an empty cel before proposing",
        );
    }

    let sourcePixels = 0;
    for (const { buffer } of frameCels.values()) sourcePixels += buffer.width * buffer.height;
    if (sourcePixels > MAX_SOURCE_PIXELS)
      throw proposalError("Proposal source cels exceed the preview pixel budget", 413);

    const staged = cloneProject(project);
    const patch = new History(staged).execute(command, { label: input.label });
    if (patch.changes.length === 0) throw new Error("Proposal makes no net pixel changes");
    session.checkAiScope(patch, staged);
    const placements = changedPlacements(sprite, frameCels, input.frame, patch);
    const stagedSprite = staged.sprites.find(({ id }) => id === sprite.id);
    if (!stagedSprite) throw new Error("Proposal changed the target sprite structure");
    const palette = project.palettes.find(({ id }) => id === sprite.paletteId);
    const preview = renderPreview(
      sprite,
      stagedSprite,
      input.frame,
      placements,
      sourcePixels,
      palette,
    );
    const state: CanvasProposal = {
      id: randomUUID(),
      label: input.label,
      spriteId: sprite.id,
      frame: input.frame,
      baseRevision: revision,
      decision: "pending",
      ...preview,
    };
    if (this.#latest) {
      // Keep older outcomes queryable without retaining their image payloads.
      this.#results.set(this.#latest.id, { ...this.#latest, before: null, after: null });
      const oldest = this.#results.keys().next().value;
      if (this.#results.size > MAX_RESULTS && oldest !== undefined) this.#results.delete(oldest);
    }
    this.#latest = state;
    this.#pending = {
      command: { type: command.type, params: command.params },
      epoch: arrivalEpoch,
    };
    return state;
  }

  decide(
    session: ProjectSession,
    id: string,
    accept: boolean,
  ): { state: CanvasProposal; output?: SessionResult } {
    this.invalidate(session.revision, session.aiReview.epoch);
    const state = this.get(id);
    const pending = this.#pending;
    if (!pending || state.decision !== "pending")
      throw proposalError("Canvas proposal is no longer pending", 409);
    if (!accept) return { state: this.#settle("rejected") };
    const output = session.apply(pending.command, ORIGIN, {
      label: state.label,
      requireUndo: true,
      expectedRevision: state.baseRevision,
      expectedAiEpoch: pending.epoch,
      watch: false,
    });
    return { state: this.#settle("accepted"), output };
  }

  #settle(decision: Exclude<CanvasProposal["decision"], "pending">): CanvasProposal {
    const state = this.get();
    this.#pending = null;
    this.#latest = { ...state, decision };
    return this.#latest;
  }
}

function changedPlacements(
  sprite: Sprite,
  frameCels: ReadonlyMap<string, Cel>,
  frame: number,
  patch: Patch,
): Placement[] {
  const edits = new Map<PixelBuffer["data"], PixelChange>();
  for (const change of patch.changes) {
    if (change.kind !== "pixels" || change.target.spriteId !== sprite.id)
      throw new Error("Proposals allow only net pixel changes on the selected sprite and frame");
    if (change.target.frameIndex !== frame)
      throw new Error("Proposal would affect a linked cel on another frame");
    const owner = frameCels.get(change.target.layerId);
    if (!owner || owner.linkedTo) throw new Error("Proposal pixel owner is missing");
    edits.set(owner.buffer.data, change);
  }
  const placements: Placement[] = [];
  for (const cel of sprite.cels) {
    const change = edits.get(cel.buffer.data);
    if (!change) continue;
    if (cel.frameIndex !== frame)
      throw new Error("Proposal would affect a linked cel on another frame");
    placements.push({ cel, change });
  }
  return placements;
}

function frameView(sprite: Sprite, frame: number): Sprite {
  const used = new Set<PixelBuffer["data"]>();
  // Independent buffers let the preview compare a linked placement without changing the others.
  const cels = sprite.cels
    .filter(({ frameIndex }) => frameIndex === frame)
    .map(({ linkedTo: _, ...cel }) => {
      if (used.has(cel.buffer.data)) return { ...cel, buffer: cloneBuffer(cel.buffer) };
      used.add(cel.buffer.data);
      return cel;
    });
  return {
    ...sprite,
    layers: sprite.layers.map((layer) => (layer.isGuide ? { ...layer, visible: false } : layer)),
    cels,
  };
}

function renderPreview(
  sprite: Sprite,
  stagedSprite: Sprite,
  frame: number,
  placements: readonly Placement[],
  sourcePixels: number,
  palette: Palette | undefined,
): Pick<CanvasProposal, "before" | "after"> {
  const { width, height } = sprite;
  const indexedPixels =
    sprite.colorMode === "indexed"
      ? sourcePixels +
        (sprite.tilemaps ?? []).reduce(
          (sum, map) => sum + map.tiles.length * map.tileWidth * map.tileHeight,
          0,
        )
      : 0;
  const renders = placements.length === 1 ? 2 : placements.length + 2;
  if (
    (width * height * (2 * sprite.layers.length + 1) + indexedPixels) * renders >
    MAX_PREVIEW_WORK
  )
    throw proposalError("Proposal exceeds the total frame preview work limit", 413);

  const compositor = new Compositor();
  const old = frameView(sprite, frame);
  const staged = frameView(stagedSprite, frame);
  const render = (view: Sprite) => compositor.composite(view, frame, { palette });
  const before = render(old);
  const after = render(staged);
  const oldCels = new Map(old.cels.map((cel) => [cel.layerId, cel]));
  for (const { cel, change } of placements) {
    const priorCel = oldCels.get(cel.layerId);
    if (!priorCel) throw new Error("Proposal pixel placement is missing");
    const withoutPlacement =
      placements.length === 1
        ? before
        : render({
            ...staged,
            cels: staged.cels.map((candidate) =>
              candidate.layerId === cel.layerId ? priorCel : candidate,
            ),
          });
    for (const { index } of change.pixels) {
      const x = cel.x + (index % change.width);
      const y = cel.y + Math.floor(index / change.width);
      if (x < 0 || x >= width || y < 0 || y >= height)
        throw new Error(
          "Proposal pixels must lie inside the selected canvas, including linked placements",
        );
      const offset = (y * width + x) * 4;
      if (
        !visibleDifference(before, after, offset) ||
        !visibleDifference(withoutPlacement, after, offset)
      )
        throw new Error("Every proposed pixel change must be visible in the before/after preview");
    }
  }
  return { before: pngUri(before), after: pngUri(after) };
}

function visibleDifference(before: RasterImage, after: RasterImage, offset: number): boolean {
  const a = after.data[offset + 3];
  return (
    before.data[offset + 3] !== a ||
    (a !== 0 &&
      (before.data[offset] !== after.data[offset] ||
        before.data[offset + 1] !== after.data[offset + 1] ||
        before.data[offset + 2] !== after.data[offset + 2]))
  );
}

function pngUri({ width, height, data }: RasterImage): string {
  const png = encodePng({ width, height, data });
  if (png.byteLength > MAX_PNG_BYTES)
    throw proposalError("Proposal preview PNG exceeds 128 KiB", 413);
  return `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
}
