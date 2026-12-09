import {
  AuditTrail,
  assertAiScope,
  cloneProject,
  deserializeProject,
  type EditorAction,
  type EditorControlEvent,
  type PixelBuffer,
  type Project,
  reviewOnlyCommands,
  serializeProject,
} from "@dottery/core";
import {
  type CelTarget,
  type CommandData,
  createCommand,
  History,
  type Patch,
} from "@dottery/core/commands";
import { encodeNative } from "@dottery/core/formats";
import { AiReview } from "./ai-review-state.js";
import { MAX_OUTGOING_PATCH_BYTES, MAX_SNAPSHOT_BYTES } from "./config.js";
import { ProposalController } from "./proposals.js";
import type {
  EditorControlState,
  HistoryState,
  Origin,
  PatchMessage,
  ResyncMessage,
  SnapshotMessage,
  WatchHint,
  WatchMode,
  WatchStateMessage,
} from "./protocol.js";

export type SessionResult = {
  revision: number;
  history: HistoryState;
  patch: Patch | null;
  resync: boolean;
  message: PatchMessage | ResyncMessage | null;
};

type ChangeTarget = CelTarget & {
  bounds: { x: number; y: number; width: number; height: number };
};

type ChangeSummary = {
  revision: number;
  origin: Origin;
  structural: boolean;
  targets: ChangeTarget[];
  truncated: boolean;
};

type ApplyOptions = {
  label?: string;
  requireUndo?: boolean;
  expectedRevision?: number;
  expectedAiEpoch?: number;
  trustedReview?: true;
  watch?: WatchMode;
};

type WatchDrawing = Extract<CommandData, { type: "SetPixels" | "DrawLine" | "FloodFill" }>;
type WatchAction = {
  command: WatchDrawing | Extract<CommandData, { type: "AddLayer" }>;
  initializesCel?: true;
};

const MAX_WATCH_POINTS = 1024;
const MAX_EDITOR_NAVIGATION = 32;
const MISSING_TIMELINE_TAG = "Editor timeline tag does not exist";

function hasReviewCommand(command: CommandData): boolean {
  return command.type === "Batch"
    ? command.params.commands.some(hasReviewCommand)
    : reviewOnlyCommands.some((type) => command.type === type);
}

export class ProjectSession {
  readonly audit: AuditTrail;
  readonly projectId: string;
  #path?: string;
  readonly history: History;
  readonly aiReview = new AiReview();
  readonly proposals = new ProposalController();
  #project: Project;
  #revision = 0;
  #changes: ChangeSummary[] = [];
  #aiPaused = false;
  #editorSequence = 0;
  #editorSelection?: EditorControlEvent;
  readonly #editorSettings = new Map<string, EditorControlEvent>();
  readonly #editorNavigation: EditorControlEvent[] = [];

  constructor(project: Project, path?: string) {
    this.audit = new AuditTrail(project);
    this.#revision = this.audit.lastRevision;
    const { audit: _audit, ...working } = project;
    this.#project = working;
    this.projectId = project.id;
    this.#path = path;
    this.history = new History(working);
  }

  get project(): Project {
    return this.#project;
  }
  get name(): string {
    return this.#project.name;
  }
  get revision(): number {
    return this.#revision;
  }
  get path(): string | undefined {
    return this.#path;
  }
  set path(value: string | undefined) {
    this.#path = value;
  }

  historyState(): HistoryState {
    const state: HistoryState = {
      undoCount: this.history.undoCount,
      redoCount: this.history.redoCount,
    };
    if (this.history.undoLabel !== undefined) state.undoLabel = this.history.undoLabel;
    if (this.history.redoLabel !== undefined) state.redoLabel = this.history.redoLabel;
    return state;
  }

  snapshot(includeWatch = false): SnapshotMessage {
    return createSnapshotMessage(
      this.#project,
      this.projectId,
      this.#revision,
      this.history,
      includeWatch && this.#aiPaused,
    );
  }

  nativeBytes(): Uint8Array {
    return encodeNative(this.persistedProject());
  }

  persistedProject(): Project {
    const audit = this.audit.data;
    return audit ? { ...this.#project, audit } : this.#project;
  }

  changesSince(revision: number) {
    if (!Number.isSafeInteger(revision) || revision < 0)
      throw new Error("Revision must be a nonnegative safe integer");
    const oldest = this.#changes[0]?.revision ?? this.#revision + 1;
    if (revision > this.#revision || revision < oldest - 1)
      throw Object.assign(
        new Error(
          "Revision is outside the retained change journal; resync with a fresh project snapshot",
        ),
        { statusCode: 409 },
      );
    return {
      projectId: this.projectId,
      fromRevision: revision,
      revision: this.#revision,
      changes: structuredClone(this.#changes.filter((change) => change.revision > revision)),
    };
  }

  setAiPaused(paused: boolean): WatchStateMessage {
    this.#aiPaused = paused;
    return { type: "watch-state", projectId: this.projectId, paused };
  }

  editorState(): EditorControlState {
    const retained = new Set([...this.#editorSettings.values(), ...this.#editorNavigation]);
    if (this.#editorSelection) retained.add(this.#editorSelection);
    return {
      sequence: this.#editorSequence,
      actions: [...retained]
        .flatMap((event) => {
          const { action } = event;
          const error = editorTargetError(this.#project, action);
          if (!error) return [event];
          // Keep playback preferences and return to All frames if their tag was deleted.
          if (error === MISSING_TIMELINE_TAG && action.type === "timeline_options")
            return [{ ...event, action: { ...action, tagName: "" } }];
          return [];
        })
        .sort((a, b) => a.sequence - b.sequence),
    };
  }

  setEditorAction(action: EditorAction, expectedRevision?: number): EditorControlEvent {
    // These controls originate from the Bearer-only AI endpoint.
    this.checkEdit("ai:editor", expectedRevision);
    const error = editorTargetError(this.#project, action);
    if (error) throw new Error(error);
    const event: EditorControlEvent = {
      type: "editor-control",
      projectId: this.projectId,
      sequence: ++this.#editorSequence,
      action,
      ...(action.type === "selection" ? { documentRevision: this.#revision } : {}),
    };
    if (action.type === "selection") {
      this.#editorSelection = event;
    } else if (action.type === "pan" || action.type === "fit" || action.type === "timeline") {
      this.#editorNavigation.push(event);
      if (this.#editorNavigation.length > MAX_EDITOR_NAVIGATION) this.#editorNavigation.shift();
    } else {
      // Retain each field's last writer so unrelated partial updates survive reconnects.
      const fields = action.type === "tool_options" ? action.options : action;
      for (const [key, value] of Object.entries(fields)) {
        if (key !== "type" && key !== "spriteId" && value !== undefined)
          this.#editorSettings.set(`${action.type}:${key}`, event);
      }
    }
    return event;
  }

  checkEdit(origin: Origin, expectedRevision?: number, expectedAiEpoch?: number): void {
    if (origin !== "user") {
      if (expectedAiEpoch !== undefined && expectedAiEpoch !== this.aiReview.epoch)
        throw Object.assign(
          new Error("AI was stopped; discard the old edit and inspect the current project"),
          { statusCode: 409 },
        );
      this.aiReview.assertWrite();
    }
    if (this.#aiPaused && origin !== "user")
      throw Object.assign(new Error("AI edits are paused; resume AI in Watch mode to continue"), {
        statusCode: 409,
      });
    if (expectedRevision !== undefined && expectedRevision !== this.#revision)
      throw Object.assign(
        new Error("Project revision changed; inspect current state and rebuild the edit"),
        { statusCode: 409 },
      );
  }

  checkAiScope(patch: Patch, stagedProject: Project): void {
    try {
      assertAiScope(this.#project, patch, this.aiReview.state.scope, stagedProject);
    } catch (cause) {
      throw Object.assign(
        new Error(cause instanceof Error ? cause.message : "Edit is outside the AI scope"),
        { statusCode: 409 },
      );
    }
  }

  apply(input: unknown, origin: Origin, options: ApplyOptions = {}): SessionResult {
    const {
      label,
      requireUndo,
      expectedRevision,
      expectedAiEpoch,
      trustedReview,
      watch = "auto",
    } = options;
    this.checkEdit(origin, expectedRevision, expectedAiEpoch);
    const command = createCommand(input);
    if (!trustedReview && hasReviewCommand(command))
      throw Object.assign(
        new Error("Use the named review actions for snapshot restore or variant promotion"),
        { statusCode: 403 },
      );
    const stagedProject = cloneProject(this.#project);
    const stagedHistory = new History(stagedProject);
    const stagedPatch = stagedHistory.execute(command, {
      ...(label === undefined ? {} : { label }),
    });
    let watchAction: WatchAction | undefined;
    if (stagedPatch.changes.length > 0) {
      if (origin !== "user") this.checkAiScope(stagedPatch, stagedProject);
      if (requireUndo && stagedHistory.undoCount === 0)
        throw new RangeError(
          "This import exceeds the Undo history limit. Use a smaller image or project.",
        );
      createSnapshotMessage(stagedProject, this.projectId, this.#revision + 1, stagedHistory);
      if (origin !== "user") watchAction = identifyWatchAction(this.#project, command);
      if (origin !== "user") {
        const painted = stagedPatch.changes.find((change) => change.kind === "pixels");
        this.aiReview.beforeAi(this.#project, painted?.target);
      }
    }
    const patch = this.history.execute(command, { ...(label === undefined ? {} : { label }) });
    return this.finish(patch, origin, watch, label ?? command.type, watchAction);
  }

  undo(origin: Origin, epoch?: number): SessionResult {
    this.checkEdit(origin, undefined, epoch);
    if (this.history.undoCount) this.beforeHistory(origin);
    return this.finish(this.history.undo(), origin, "auto", "Undo");
  }

  redo(origin: Origin, epoch?: number): SessionResult {
    this.checkEdit(origin, undefined, epoch);
    if (this.history.redoCount) this.beforeHistory(origin);
    return this.finish(this.history.redo(), origin, "auto", "Redo");
  }

  private beforeHistory(origin: Origin): void {
    if (origin === "user") return;
    const scope = this.aiReview.state.scope;
    if (
      scope.readOnly ||
      scope.protectedLayers.length ||
      scope.allowedLayers !== null ||
      scope.region
    )
      throw Object.assign(
        new Error("AI history edits are unavailable while a scope is restricted"),
        { statusCode: 409 },
      );
    this.aiReview.beforeAi(this.#project);
  }

  private finish(
    patch: Patch | undefined,
    origin: Origin,
    mode: WatchMode,
    label: string,
    watchAction?: WatchAction,
  ): SessionResult {
    const actual = patch ?? null;
    if (!actual || actual.changes.length === 0) {
      return {
        revision: this.#revision,
        history: this.historyState(),
        patch: null,
        resync: false,
        message: null,
      };
    }
    this.#revision++;
    const rationale = origin === "user" ? undefined : this.aiReview.state.status?.reason;
    const painted = actual.changes.find((change) => change.kind === "pixels")?.target;
    this.audit.append(this.#project, actual, {
      revision: this.#revision,
      timestamp: new Date().toISOString(),
      origin,
      label,
      ...(painted ? { spriteId: painted.spriteId, frame: painted.frameIndex } : {}),
      ...(rationale ? { rationale } : {}),
    });
    if (origin === "user") this.aiReview.afterUser();
    else this.aiReview.afterAi(this.#project, this.#revision, label);
    const change = summarizePatch(this.#project, actual, this.#revision, origin);
    // A structural patch can replace a cel while leaving its address and dimensions intact.
    if (change.structural) this.#editorSelection = undefined;
    this.#changes.push(change);
    if (this.#changes.length > 128) this.#changes.shift();
    const history = this.historyState();
    const details = { projectId: this.projectId, revision: this.#revision, origin, history };
    const fallback: WatchHint | undefined =
      origin === "user" ? undefined : { mode, kind: "edit", label };
    const envelope = {
      type: "patch" as const,
      ...details,
      ...(fallback
        ? {
            watch: watchAction
              ? describeWatch(this.#project, actual, fallback, watchAction)
              : fallback,
          }
        : {}),
    };
    // Review-authorized lock reversal is never sent as a raw patch to browser replay clients.
    const resync =
      actual.changes.some((change) => change.kind === "value" && change.stageRevert) ||
      !fitsPatchMessage(actual, envelope);
    return {
      revision: this.#revision,
      history,
      patch: resync ? null : actual,
      resync,
      message: resync
        ? { type: "resync", ...details, ...(fallback ? { watch: fallback } : {}) }
        : { ...envelope, patch: actual },
    };
  }

  static fromSnapshot(snapshot: string, path?: string): ProjectSession {
    return new ProjectSession(deserializeProject(snapshot), path);
  }
}

function editorTargetError(project: Project, action: EditorAction): string | undefined {
  if (
    action.type !== "selection" &&
    action.type !== "active_target" &&
    action.type !== "timeline" &&
    action.type !== "timeline_options"
  )
    return undefined;
  const target = "target" in action ? action.target : action;
  const sprite = project.sprites.find((candidate) => candidate.id === target.spriteId);
  if (!sprite) return "Editor target sprite does not exist";
  if (action.type === "timeline_options") {
    if (action.tagName && !sprite.tags.some(({ name }) => name === action.tagName))
      return MISSING_TIMELINE_TAG;
    return undefined;
  }
  const frameIndex = action.type === "timeline" ? action.frameIndex : action.target.frameIndex;
  if (frameIndex !== undefined && !sprite.frames[frameIndex])
    return "Editor target frame does not exist";
  if (action.type === "timeline") return undefined;
  const layer = sprite.layers.find((candidate) => candidate.id === action.target.layerId);
  if (action.type === "active_target")
    return layer ? undefined : "Editor target layer does not exist";
  if (layer?.type !== "image") return "Selection target must be an existing image layer";
  const { mask } = action;
  if (mask && (mask.width !== sprite.width || mask.height !== sprite.height))
    return "Selection mask dimensions must match the target sprite";
  return undefined;
}

function findCel(project: Project, target: CelTarget) {
  const sprite = project.sprites.find((sprite) => sprite.id === target.spriteId);
  return sprite?.cels.find(
    (cel) => cel.layerId === target.layerId && cel.frameIndex === target.frameIndex,
  );
}

function isWatchDrawing(command: CommandData | undefined): command is WatchDrawing {
  return (
    command?.type === "SetPixels" || command?.type === "DrawLine" || command?.type === "FloodFill"
  );
}

function identifyWatchAction(
  project: Project,
  command: CommandData | undefined,
): WatchAction | undefined {
  while (command?.type === "Batch" && command.params.commands.length === 1)
    command = command.params.commands[0];
  if (command?.type === "AddLayer" || isWatchDrawing(command)) return { command };
  if (command?.type !== "Batch" || command.params.commands.length !== 2) return undefined;
  const [initialize, drawing] = command.params.commands;
  if (initialize?.type !== "SetCel" || !isWatchDrawing(drawing)) return undefined;
  const initial = initialize.params.target;
  const target = drawing.params.target;
  if (
    target.spriteId !== initial.spriteId ||
    target.layerId !== initial.layerId ||
    target.frameIndex !== initial.frameIndex ||
    findCel(project, target)
  )
    return undefined;
  // Core validated canonical base64; a blank buffer contains only A and padding.
  if (/[^A=]/u.test(initialize.params.buffer.data)) return undefined;
  return { command: drawing, initializesCel: true };
}

function hasBoundedNewCelPixels({ colorMode, data }: PixelBuffer): boolean {
  const channels = colorMode === "rgba" ? 4 : 1;
  let changed = 0;
  for (let offset = 0; offset < data.length; offset += channels) {
    if (
      data[offset] ||
      (channels === 4 && (data[offset + 1] || data[offset + 2] || data[offset + 3]))
    ) {
      if (++changed > MAX_WATCH_POINTS) return false;
    }
  }
  return changed > 0;
}

function describeWatch(
  project: Project,
  patch: Patch,
  fallback: WatchHint,
  { command, initializesCel }: WatchAction,
): WatchHint {
  if (command.type === "AddLayer") {
    const { spriteId, layer } = command.params;
    return { ...fallback, kind: "layer", spriteId, layerId: layer.id };
  }
  const change = patch.changes[0];
  if (!change || patch.changes.length !== 1 || command.params.context !== undefined)
    return fallback;
  if (!initializesCel && (change.kind !== "pixels" || change.pixels.length > MAX_WATCH_POINTS))
    return fallback;

  const target = command.params.target;
  // The patch may target a linked cel's owner, but the command points address this placement.
  const cel = findCel(project, target);
  if (!cel) return fallback;
  if (initializesCel && (change.kind !== "value" || !hasBoundedNewCelPixels(cel.buffer)))
    return fallback;

  let kind: WatchHint["kind"];
  let local: NonNullable<WatchHint["points"]>;
  switch (command.type) {
    case "SetPixels":
      if (command.params.pixels.length > MAX_WATCH_POINTS) return fallback;
      kind = "pixels";
      local = command.params.pixels;
      break;
    case "DrawLine": {
      const { from, to } = command.params;
      if (Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) >= MAX_WATCH_POINTS)
        return fallback;
      kind = "line";
      local = [from, to];
      break;
    }
    case "FloodFill":
      kind = "fill";
      local = [command.params.seed];
      break;
  }
  const points = local.map(({ x, y }) => ({ x: x + cel.x, y: y + cel.y }));
  if (points.some(({ x, y }) => !Number.isSafeInteger(x) || !Number.isSafeInteger(y)))
    return fallback;
  return { ...fallback, ...target, kind, points };
}

function summarizePatch(
  project: Project,
  patch: Patch,
  revision: number,
  origin: Origin,
): ChangeSummary {
  const summary: ChangeSummary = {
    revision,
    origin,
    structural: patch.changes.some((change) => change.kind === "value"),
    targets: [],
    truncated: false,
  };
  // Value patches can affect the whole document; they require a fresh inspection.
  if (summary.structural) return summary;
  for (const change of patch.changes) {
    if (change.kind !== "pixels") continue;
    const sprite = project.sprites.find((candidate) => candidate.id === change.target.spriteId);
    const owner = sprite?.cels.find(
      (cel) => cel.layerId === change.target.layerId && cel.frameIndex === change.target.frameIndex,
    );
    if (!sprite || !owner) {
      summary.structural = true;
      continue;
    }
    let left = change.width;
    let top = change.height;
    let right = -1;
    let bottom = -1;
    for (const pixel of change.pixels) {
      const x = pixel.index % change.width;
      const y = Math.floor(pixel.index / change.width);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
    // Bounds stay cel-local, including placements that share the owner's exact bytes.
    for (const cel of sprite.cels) {
      if (cel.buffer.data !== owner.buffer.data) continue;
      // Core command/history patches contain one net change per canonical owner.
      if (summary.targets.length === 64) {
        summary.truncated = true;
        return summary;
      }
      summary.targets.push({
        spriteId: sprite.id,
        layerId: cel.layerId,
        frameIndex: cel.frameIndex,
        bounds: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 },
      });
    }
  }
  return summary;
}

function createSnapshotMessage(
  project: Project,
  projectId: string,
  revision: number,
  history: History,
  aiPaused = false,
): SnapshotMessage {
  const message: SnapshotMessage = {
    type: "snapshot",
    projectId,
    revision,
    snapshot: serializeProject(project),
    ...(aiPaused ? { aiPaused: true } : {}),
    history: {
      undoCount: history.undoCount,
      redoCount: history.redoCount,
      ...(history.undoLabel === undefined ? {} : { undoLabel: history.undoLabel }),
      ...(history.redoLabel === undefined ? {} : { redoLabel: history.redoLabel }),
    },
  };
  const sizeCheck: SnapshotMessage = {
    ...message,
    // Toggling the pause must leave every admitted document resynchronizable.
    aiPaused: true,
    revision: Number.MAX_SAFE_INTEGER,
    history: {
      undoCount: 100,
      redoCount: 100,
      undoLabel: "𐀀".repeat(256),
      redoLabel: "𐀀".repeat(256),
    },
  };
  if (Buffer.byteLength(JSON.stringify(sizeCheck)) > MAX_SNAPSHOT_BYTES)
    throw new Error("Snapshot transport exceeds 128 MiB");
  return message;
}

function fitsPatchMessage(patch: Patch, envelope: Omit<PatchMessage, "patch">): boolean {
  // Count the envelope, including Watch metadata, before walking a potentially large Patch1.
  let size = Buffer.byteLength(JSON.stringify(envelope)) + ',"patch":'.length;
  const visit = (value: unknown): boolean => {
    if (typeof value === "string") {
      if (value.length > MAX_OUTGOING_PATCH_BYTES - size) return false;
      size += Buffer.byteLength(JSON.stringify(value));
    } else if (Array.isArray(value)) {
      size += value.length + 2;
      if (size > MAX_OUTGOING_PATCH_BYTES) return false;
      for (const item of value) if (!visit(item)) return false;
    } else if (value && typeof value === "object") {
      size += 2;
      for (const key of Object.keys(value)) {
        size += Buffer.byteLength(JSON.stringify(key)) + 2;
        if (size > MAX_OUTGOING_PATCH_BYTES || !visit((value as Record<string, unknown>)[key]))
          return false;
      }
    } else size += 25; // Bounds the longest JSON spelling of a finite number.
    return size <= MAX_OUTGOING_PATCH_BYTES;
  };
  return visit(patch);
}
