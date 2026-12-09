import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import {
  type AiReviewAction,
  type AiReviewState,
  type Project,
  serializeProject,
} from "@dottery/core";
import { type CompositeRect, Compositor } from "@dottery/core/compositor";
import { encodePng, type RasterImage } from "@dottery/core/formats";

const MAX_SNAPSHOTS = 8;
const SNAPSHOT_BYTE_BUDGET = 32 * 1024 * 1024;
const MAX_CHECKPOINTS = 32;
const MAX_THUMBNAIL_SIDE = 64;
const MAX_THUMBNAIL_URI_BYTES = 16 * 1024;
const MAX_THUMBNAIL_SOURCE_PIXELS = 512 * 512;
const MAX_THUMBNAIL_LAYER_PIXELS = 4 * 1024 * 1024;

type ConfigureAction = Extract<
  AiReviewAction,
  { type: "configure" | "resume" | "status" | "plan" | "step" | "note" }
>;
type Checkpoint = NonNullable<AiReviewState["checkpoint"]>;
type Choice = Extract<AiReviewAction, { type: "decide" }>["choice"];
type Snapshot = AiReviewState["snapshots"][number];
type Variant = AiReviewState["variants"][number];
type Scope = AiReviewState["scope"];
type PreviewTarget = { spriteId: string; frameIndex: number; region?: CompositeRect };
type Baseline = {
  projectId: string;
  target: PreviewTarget | undefined;
  thumbnail: string | null;
  snapshot: string | null;
};
type CapturedSnapshot = { snapshot: string; bytes: number };

export class AiReview {
  readonly #state: Omit<AiReviewState, "snapshots"> = {
    mode: "autopilot",
    stopped: false,
    epoch: 0,
    scope: { readOnly: false, protectedLayers: [], allowedLayers: null, region: null },
    status: null,
    plan: [],
    layerNotes: [],
    checkpoint: null,
    variants: [],
  };
  readonly #decisions = new Map<string, Checkpoint>();
  readonly #snapshots = new Map<string, CapturedSnapshot & { metadata: Snapshot }>();
  #snapshotBytes = 0;
  #baseline: Baseline | undefined;
  #pendingRevert: { projectId: string; revision: number; snapshot: string } | undefined;

  get state(): AiReviewState {
    return structuredClone({
      ...this.#state,
      snapshots: Array.from(this.#snapshots.values(), ({ metadata }) => metadata),
    });
  }

  get epoch(): number {
    return this.#state.epoch;
  }

  get active(): boolean {
    const { mode, stopped, scope } = this.#state;
    return (
      mode !== "autopilot" ||
      stopped ||
      scope.readOnly ||
      scope.protectedLayers.length > 0 ||
      scope.allowedLayers !== null ||
      scope.region !== null
    );
  }

  stop(): void {
    this.#state.stopped = true;
    this.#state.epoch++;
  }

  configure(project: Project, action: ConfigureAction): void {
    switch (action.type) {
      case "configure": {
        if (action.scope !== undefined) {
          validateScope(project, action.scope);
          this.#state.scope = structuredClone(action.scope);
        }
        if (action.mode === undefined || action.mode === this.#state.mode) return;
        this.#state.mode = action.mode;
        this.#baseline = undefined;
        if (action.mode === "autopilot") {
          const checkpoint = this.#state.checkpoint;
          if (checkpoint?.decision === "pending") this.#resolve(checkpoint, "skipped");
        }
        return;
      }
      case "resume":
        this.#state.stopped = false;
        return;
      case "status":
        this.#state.status = { text: action.text, reason: action.reason };
        return;
      case "plan":
        this.#state.plan = structuredClone(action.steps);
        return;
      case "step": {
        const step = this.#state.plan.find(({ id }) => id === action.id);
        if (!step) throw reviewError("AI plan step does not exist", 404);
        step.state = action.state;
        return;
      }
      case "note": {
        const { layerId, note } = action;
        const notes = this.#state.layerNotes;
        const existing = notes.find((entry) => entry.layerId === layerId);
        if (note === "") {
          this.#state.layerNotes = notes.filter((entry) => entry.layerId !== layerId);
          return;
        }
        if (!project.sprites.some((sprite) => sprite.layers.some((layer) => layer.id === layerId)))
          throw reviewError("AI note layer does not exist", 404);
        if (existing) {
          existing.note = note;
          return;
        }
        if (notes.length >= 128) throw reviewError("AI layer notes limit reached", 409);
        notes.push({ layerId, note });
      }
    }
  }

  assertWrite(): void {
    if (this.#state.stopped) throw reviewError("AI edits are stopped; resume AI to continue", 409);
    if (this.#state.checkpoint?.decision === "pending")
      throw reviewError("AI edits are waiting for a checkpoint decision", 409);
    if (this.#state.scope.readOnly) throw reviewError("AI is read-only", 409);
  }

  beforeAi(project: Project, painted?: { spriteId: string; frameIndex: number }): void {
    if (this.#baseline) return;
    const target = this.#previewTarget(project, painted);
    this.#baseline = {
      projectId: project.id,
      target,
      thumbnail: thumbnail(project, target),
      snapshot:
        this.#state.mode === "autopilot" ? null : (captureSnapshot(project)?.snapshot ?? null),
    };
  }

  afterAi(project: Project, revision: number, label: string): void {
    if (this.#state.mode === "step-by-step")
      this.submit(project, revision, label.trim().slice(0, 128).trimEnd() || "AI edit", "");
  }

  afterUser(): void {
    if (this.#baseline) this.#baseline.snapshot = null;
    if (this.#state.checkpoint?.decision === "pending") this.#state.checkpoint.canRevert = false;
    this.#pendingRevert = undefined;
  }

  submit(project: Project, revision: number, stage: string, summary: string): Checkpoint {
    const current = this.#state.checkpoint;
    if (current?.decision === "pending") {
      if (this.#state.mode !== "step-by-step")
        throw reviewError("An AI checkpoint is already waiting for a decision", 409);
      current.stage = stage;
      current.summary = summary;
      return structuredClone(current);
    }

    const baseline = this.#baseline;
    const after = thumbnail(project, baseline?.target ?? this.#previewTarget(project));
    const decision = this.#state.mode === "autopilot" ? "skipped" : "pending";
    this.#pendingRevert =
      decision === "pending" && baseline?.snapshot != null && baseline.projectId === project.id
        ? { projectId: project.id, revision, snapshot: baseline.snapshot }
        : undefined;
    const checkpoint: Checkpoint = {
      id: randomUUID(),
      stage,
      summary,
      decision,
      before: baseline ? baseline.thumbnail : after,
      after,
      canRevert: this.#pendingRevert !== undefined,
    };
    this.#baseline = undefined;
    this.#state.checkpoint = checkpoint;
    this.#decisions.set(checkpoint.id, checkpoint);
    if (this.#decisions.size > MAX_CHECKPOINTS) {
      const oldest = this.#decisions.keys().next().value;
      if (oldest !== undefined) this.#decisions.delete(oldest);
    }
    return structuredClone(checkpoint);
  }

  decision(id: string): Checkpoint {
    const checkpoint = this.#decisions.get(id);
    if (!checkpoint) throw reviewError("AI checkpoint does not exist or was evicted", 404);
    return structuredClone(checkpoint);
  }

  decide(
    project: Project,
    revision: number,
    id: string,
    choice: Choice,
    restore: (snapshot: string) => void,
  ): Checkpoint {
    const checkpoint = this.#decisions.get(id);
    if (!checkpoint) throw reviewError("AI checkpoint does not exist or was evicted", 404);
    if (checkpoint.decision !== "pending") throw reviewError("AI checkpoint already decided", 409);
    if (choice === "reverted") {
      const before = this.#pendingRevert;
      if (!before) throw reviewError("This AI checkpoint can no longer be reverted", 409);
      if (before.projectId !== project.id || before.revision !== revision)
        throw reviewError("Project revision changed; this AI checkpoint cannot be reverted", 409);
      restore(before.snapshot);
    }
    this.#resolve(checkpoint, choice);
    return structuredClone(checkpoint);
  }

  saveSnapshot(project: Project, revision: number, name: string): Snapshot {
    const capture = captureSnapshot(project);
    if (!capture) throw reviewError("Named snapshot exceeds the 32 MiB snapshot budget", 413);
    const metadata = {
      id: randomUUID(),
      name,
      revision,
      thumbnail: thumbnail(project, this.#previewTarget(project)),
    };
    const bytes = capture.bytes + Buffer.byteLength(JSON.stringify(metadata));
    if (bytes > SNAPSHOT_BYTE_BUDGET)
      throw reviewError("Named snapshot exceeds the 32 MiB snapshot budget", 413);
    for (const [id, entry] of this.#snapshots) {
      if (
        this.#snapshots.size < MAX_SNAPSHOTS &&
        this.#snapshotBytes + bytes <= SNAPSHOT_BYTE_BUDGET
      )
        break;
      this.#snapshots.delete(id);
      this.#snapshotBytes -= entry.bytes;
    }
    this.#snapshots.set(metadata.id, { snapshot: capture.snapshot, bytes, metadata });
    this.#snapshotBytes += bytes;
    return structuredClone(metadata);
  }

  snapshot(id: string): string {
    const entry = this.#snapshots.get(id);
    if (!entry) throw reviewError("Named snapshot does not exist or was evicted", 404);
    return entry.snapshot;
  }

  addVariant(variant: Variant): Variant {
    if (this.#state.variants.length >= 64) throw reviewError("AI variants limit reached", 409);
    this.#state.variants.push({ ...variant });
    return { ...variant };
  }

  #resolve(checkpoint: Checkpoint, decision: Choice | "skipped"): void {
    checkpoint.decision = decision;
    checkpoint.canRevert = false;
    this.#pendingRevert = undefined;
  }

  #previewTarget(
    project: Project,
    painted?: { spriteId: string; frameIndex: number },
  ): PreviewTarget | undefined {
    const region = this.#state.scope.region;
    if (region !== null) {
      const { spriteId, ...crop } = region;
      return {
        spriteId,
        region: crop,
        frameIndex: painted?.spriteId === spriteId ? painted.frameIndex : 0,
      };
    }
    if (painted) return { spriteId: painted.spriteId, frameIndex: painted.frameIndex };
    const sprite = project.sprites[0];
    return sprite ? { spriteId: sprite.id, frameIndex: 0 } : undefined;
  }
}

function reviewError(message: string, statusCode: number): Error {
  return Object.assign(new Error(message), { statusCode });
}

function validateScope(project: Project, scope: Scope): void {
  const unchecked = new Set([...scope.protectedLayers, ...(scope.allowedLayers ?? [])]);
  for (const sprite of project.sprites) {
    if (unchecked.size === 0) break;
    for (const layer of sprite.layers) unchecked.delete(layer.id);
  }
  if (unchecked.size > 0) throw reviewError("AI scope layer does not exist", 404);
  const { region } = scope;
  if (region === null) return;
  const sprite = project.sprites.find(({ id }) => id === region.spriteId);
  if (!sprite) throw reviewError("AI scope sprite does not exist", 404);
  if (region.x + region.width > sprite.width || region.y + region.height > sprite.height)
    throw reviewError("AI scope region must lie within the sprite", 400);
}

function captureSnapshot(project: Project): CapturedSnapshot | null {
  // Base64 expands these bytes by at least 4/3. Avoid serializing known-oversized projects.
  const rawLimit = (SNAPSHOT_BYTE_BUDGET * 3) / 4;
  let rawBytes = Object.values(project.assets ?? {}).reduce(
    (sum, { bytes }) => sum + bytes.length,
    0,
  );
  if (rawBytes > rawLimit) return null;
  for (const sprite of project.sprites) {
    for (const cel of sprite.cels) if (!cel.linkedTo) rawBytes += cel.buffer.data.byteLength;
    for (const map of sprite.tilemaps ?? [])
      for (const tile of map.tiles) rawBytes += tile.data.byteLength;
    if (rawBytes > rawLimit) return null;
  }
  const snapshot = serializeProject(project);
  const bytes = Buffer.byteLength(snapshot);
  return bytes <= SNAPSHOT_BYTE_BUDGET ? { snapshot, bytes } : null;
}

function thumbnail(project: Project, target: PreviewTarget | undefined): string | null {
  if (!target) return null;
  const sprite = project.sprites.find(({ id }) => id === target.spriteId);
  if (!sprite) return null;
  const { width, height } = target.region ?? sprite;
  const pixels = width * height;
  if (
    pixels > MAX_THUMBNAIL_SOURCE_PIXELS ||
    pixels * Math.max(1, sprite.layers.length) > MAX_THUMBNAIL_LAYER_PIXELS
  )
    return null;
  try {
    const art = {
      ...sprite,
      layers: sprite.layers.map((layer) =>
        layer.isGuide && layer.visible ? { ...layer, visible: false } : layer,
      ),
    };
    const compositor = new Compositor();
    const palette = project.palettes.find(({ id }) => id === sprite.paletteId);
    const options = { palette };
    const image = target.region
      ? compositor.compositeRegion(art, target.frameIndex, target.region, options)
      : compositor.composite(art, target.frameIndex, options);
    const encoded = Buffer.from(encodePng(thumbnailSize(image))).toString("base64");
    const uri = `data:image/png;base64,${encoded}`;
    return uri.length <= MAX_THUMBNAIL_URI_BYTES ? uri : null;
  } catch {
    // A removed target or a render work-limit failure cannot veto an otherwise valid edit.
    return null;
  }
}

function thumbnailSize(source: RasterImage): RasterImage {
  const longest = Math.max(source.width, source.height);
  if (longest <= MAX_THUMBNAIL_SIDE)
    return { width: source.width, height: source.height, data: source.data };
  const width = Math.max(1, Math.floor((source.width * MAX_THUMBNAIL_SIDE) / longest));
  const height = Math.max(1, Math.floor((source.height * MAX_THUMBNAIL_SIDE) / longest));
  const data = new Uint8ClampedArray(width * height * 4);
  // Choose the source cell at each output pixel's center, without blending adjacent colors.
  for (let y = 0; y < height; y++) {
    const sourceY = Math.floor(((2 * y + 1) * source.height) / (2 * height));
    for (let x = 0; x < width; x++) {
      const sourceX = Math.floor(((2 * x + 1) * source.width) / (2 * width));
      const offset = (sourceY * source.width + sourceX) * 4;
      data.set(source.data.subarray(offset, offset + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}
