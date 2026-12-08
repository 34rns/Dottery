import { cloneProject, deserializeProject, type Project, serializeProject } from "@dottery/core";
import { type CommandData, History, type Patch } from "@dottery/core/commands";
import { encodeNative } from "@dottery/core/formats";
import { MAX_OUTGOING_PATCH_BYTES, MAX_SNAPSHOT_BYTES } from "./config.js";
import type {
  HistoryState,
  Origin,
  PatchMessage,
  ResyncMessage,
  SnapshotMessage,
} from "./protocol.js";

export type SessionResult = {
  revision: number;
  history: HistoryState;
  patch: Patch | null;
  resync: boolean;
  message: PatchMessage | ResyncMessage | null;
};

export class ProjectSession {
  readonly projectId: string;
  #path?: string;
  readonly history: History;
  #project: Project;
  #revision = 0;

  constructor(project: Project, path?: string) {
    this.#project = project;
    this.projectId = project.id;
    this.#path = path;
    this.history = new History(project);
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

  snapshot(): SnapshotMessage {
    return createSnapshotMessage(this.#project, this.projectId, this.#revision, this.history);
  }

  nativeBytes(): Uint8Array {
    return encodeNative(this.#project);
  }

  apply(command: CommandData, origin: Origin, label?: string): SessionResult {
    const stagedProject = cloneProject(this.#project);
    const stagedHistory = new History(stagedProject);
    const stagedPatch = stagedHistory.execute(command, {
      ...(label === undefined ? {} : { label }),
    });
    if (stagedPatch.changes.length > 0)
      createSnapshotMessage(stagedProject, this.projectId, this.#revision + 1, stagedHistory);
    const patch = this.history.execute(command, { ...(label === undefined ? {} : { label }) });
    return this.finish(patch, origin);
  }

  undo(origin: Origin): SessionResult {
    return this.finish(this.history.undo(), origin);
  }

  redo(origin: Origin): SessionResult {
    return this.finish(this.history.redo(), origin);
  }

  private finish(patch: Patch | undefined, origin: Origin): SessionResult {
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
    const resync = !fitsPatchMessage(actual);
    const message = resync
      ? {
          type: "resync" as const,
          projectId: this.projectId,
          revision: this.#revision,
          origin,
          history: this.historyState(),
        }
      : {
          type: "patch" as const,
          projectId: this.projectId,
          revision: this.#revision,
          patch: actual,
          origin,
          history: this.historyState(),
        };
    return {
      revision: this.#revision,
      history: this.historyState(),
      patch: resync ? null : actual,
      resync,
      message,
    };
  }

  static fromSnapshot(snapshot: string, path?: string): ProjectSession {
    return new ProjectSession(deserializeProject(snapshot), path);
  }
}

function createSnapshotMessage(
  project: Project,
  projectId: string,
  revision: number,
  history: History,
): SnapshotMessage {
  const message: SnapshotMessage = {
    type: "snapshot",
    projectId,
    revision,
    snapshot: serializeProject(project),
    history: {
      undoCount: history.undoCount,
      redoCount: history.redoCount,
      ...(history.undoLabel === undefined ? {} : { undoLabel: history.undoLabel }),
      ...(history.redoLabel === undefined ? {} : { redoLabel: history.redoLabel }),
    },
  };
  const sizeCheck: SnapshotMessage = {
    ...message,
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

function fitsPatchMessage(patch: Patch): boolean {
  // Stop before serializing an enormous expanded pixel or structural patch.
  let size = 1024;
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
    } else size += 24;
    return size <= MAX_OUTGOING_PATCH_BYTES;
  };
  return visit(patch);
}
