import { z } from "zod";
import { cloneProject } from "../model/clone.js";
import { type Project, projectSchema } from "../model/schemas.js";
import { expandPatch, type RetainedPatch, retainPatch } from "./compact.js";
import { copyJson, utf8Length } from "./json.js";
import {
  applyPatch,
  combinePatches,
  commitPixels,
  copyPatch,
  invertPatch,
  type Patch,
  rootPatch,
} from "./patch.js";
import { commandData, prepareCommand } from "./registry.js";
import { type CommandData, isProjectReplacement, isStageRevert } from "./schemas.js";
import { resolveTarget, targetKey } from "./target.js";

const nonnegative = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const labelSchema = z
  .string()
  .min(1)
  .max(256)
  .refine((label) => label.trim().length > 0);
const historyOptionsSchema = z.strictObject({
  maxEntries: nonnegative.optional(),
  memoryBudgetBytes: nonnegative.optional(),
});
const executeOptionsSchema = z.strictObject({
  label: labelSchema.optional(),
  mergeKey: z.string().min(1).max(128).optional(),
});
export type HistoryOptions = z.infer<typeof historyOptionsSchema>;
export type ExecuteOptions = z.infer<typeof executeOptionsSchema>;
interface Stroke {
  key: string;
  target: string;
}
interface Entry {
  label: string;
  patch: RetainedPatch;
  bytes: number;
  stroke?: Stroke;
}

function requiresUndo(command: CommandData): boolean {
  if (command.type === "Batch")
    return command.params.requireUndo === true || command.params.commands.some(requiresUndo);
  return (
    command.type === "SetArtBrief" ||
    command.type === "SetStyleBible" ||
    isProjectReplacement(command) ||
    (command.type === "ImportSpriteSheet" && command.params.requireUndo === true)
  );
}

/** One non-nesting transaction at a time; edits are visible immediately until commit/rollback. */
export class History {
  readonly #project: Project;
  readonly #maxEntries: number;
  readonly #budget: number;
  #undo: Entry[] = [];
  #redo: Entry[] = [];
  #pending: { label: string; patch: Patch; structural: boolean; requireUndo: boolean } | undefined;
  #mergeOpen = false;

  constructor(project: Project, options: HistoryOptions = {}) {
    const parsed = historyOptionsSchema.parse(copyJson(options));
    projectSchema.parse(project);
    this.#project = project;
    this.#maxEntries = parsed.maxEntries ?? 100;
    this.#budget = parsed.memoryBudgetBytes ?? 64 * 1024 * 1024;
  }

  get undoCount(): number {
    return this.#undo.length;
  }
  get redoCount(): number {
    return this.#redo.length;
  }
  get undoLabel(): string | undefined {
    return this.#undo.at(-1)?.label;
  }
  get redoLabel(): string | undefined {
    return this.#redo.at(-1)?.label;
  }
  get transactionLabel(): string | undefined {
    return this.#pending?.label;
  }
  /** UTF-8 retained metadata plus typed tile payload bytes, across undo/redo; excludes pending work. */
  get memoryUsageBytes(): number {
    return this.#bytes([...this.#undo, ...this.#redo]);
  }

  #bytes(entries: Entry[]): number {
    return entries.reduce((sum, entry) => sum + entry.bytes, 0);
  }

  #entry(patch: Patch, label: string, stroke?: Stroke): Entry {
    const entry = { label, patch: retainPatch(patch), ...(stroke ? { stroke } : {}) };
    let payload = 0;
    const metadata = JSON.stringify(entry, (_key, value: unknown) => {
      if (value instanceof Uint8Array) {
        payload += value.byteLength;
        return { byteLength: value.byteLength };
      }
      return value;
    });
    return { ...entry, bytes: utf8Length(metadata) + payload };
  }

  #retain(
    patch: Patch,
    label: string,
    stroke?: Stroke,
    requireUndo = false,
  ): { undo: Entry[]; mergeOpen: boolean } {
    const undo = [...this.#undo];
    const previous = undo.at(-1);
    let next = this.#entry(patch, label, stroke);
    if (
      this.#mergeOpen &&
      stroke &&
      previous?.stroke?.key === stroke.key &&
      previous.stroke.target === stroke.target
    ) {
      next = this.#entry(
        combinePatches(expandPatch(previous.patch), patch),
        previous.label,
        stroke,
      );
      undo.pop();
    }
    if (next.patch.changes.length === 0) return { undo, mergeOpen: false };
    const bytes = this.#bytes([next]);
    if (this.#maxEntries === 0 || bytes > this.#budget) {
      if (requireUndo) throw new RangeError("Edit exceeds the Undo history limit.");
      return { undo: [], mergeOpen: false };
    }
    undo.push(next);
    let total = this.#bytes(undo);
    while (undo.length > this.#maxEntries || total > this.#budget) {
      const oldest = undo.shift();
      if (oldest) total -= this.#bytes([oldest]);
    }
    return { undo, mergeOpen: stroke !== undefined };
  }

  execute(input: unknown, options: ExecuteOptions = {}): Patch {
    const settings = executeOptionsSchema.parse(copyJson(options));
    const data = commandData(input);
    const stageRevert = isStageRevert(data);
    if (stageRevert && this.#pending)
      throw new Error("Checkpoint revert must be a standalone History command");
    const { working: staged, patch } = prepareCommand(this.#project, data);
    const structural =
      this.#pending?.structural === true || patch.changes.some((change) => change.kind === "value");
    let original: Project | undefined;
    if (this.#pending && structural) {
      original = cloneProject(this.#project);
      applyPatch(original, invertPatch(this.#pending.patch));
    }
    const strokeFamily = data.type === "SetPixels" || data.type === "DrawLine";
    let stroke: Stroke | undefined;
    if (strokeFamily && settings.mergeKey !== undefined) {
      const { target, buffer, addressed } = resolveTarget(this.#project, data.params.target);
      stroke = {
        key: settings.mergeKey,
        target: JSON.stringify([
          targetKey(target),
          buffer.colorMode,
          buffer.width,
          buffer.height,
          addressed.x,
          addressed.y,
          data.params.context ?? null,
        ]),
      };
    }
    if (patch.changes.length === 0) {
      const previous = this.#undo.at(-1)?.stroke;
      if (!stroke || previous?.key !== stroke.key || previous.target !== stroke.target)
        this.#mergeOpen = false;
      return patch;
    }
    if (this.#pending) {
      const pending = original
        ? rootPatch(original, staged)
        : combinePatches(this.#pending.patch, patch);
      if (patch.changes.some((change) => change.kind === "value")) applyPatch(this.#project, patch);
      else commitPixels(this.#project, patch, staged);
      this.#pending.patch = pending;
      this.#pending.structural = structural;
      this.#pending.requireUndo ||= requiresUndo(data);
    } else {
      const retained = this.#retain(patch, settings.label ?? data.type, stroke, requiresUndo(data));
      if (patch.changes.some((change) => change.kind === "value"))
        applyPatch(this.#project, patch, stageRevert ? { allowStageRevert: true } : undefined);
      else commitPixels(this.#project, patch, staged);
      this.#undo = retained.undo;
      this.#redo = [];
      this.#mergeOpen = retained.mergeOpen;
    }
    return patch;
  }

  undo(): Patch | undefined {
    if (this.#pending) throw new Error("Cannot undo during a transaction");
    const entry = this.#undo.at(-1);
    if (!entry) {
      this.#mergeOpen = false;
      return undefined;
    }
    const inverse = invertPatch(expandPatch(entry.patch));
    applyPatch(this.#project, inverse, { allowStageRevert: true });
    this.#undo.pop();
    this.#redo.push(entry);
    this.#mergeOpen = false;
    return inverse;
  }

  redo(): Patch | undefined {
    if (this.#pending) throw new Error("Cannot redo during a transaction");
    const entry = this.#redo.at(-1);
    if (!entry) {
      this.#mergeOpen = false;
      return undefined;
    }
    const patch = expandPatch(entry.patch);
    applyPatch(this.#project, patch, { allowStageRevert: true });
    this.#redo.pop();
    this.#undo.push(entry);
    this.#mergeOpen = false;
    return patch;
  }

  begin(label: string): void {
    if (this.#pending) throw new Error("Nested transactions are not supported");
    const parsed = labelSchema.parse(label);
    this.#pending = {
      label: parsed,
      patch: { version: 1, projectId: this.#project.id, changes: [] },
      structural: false,
      requireUndo: false,
    };
    this.#mergeOpen = false;
  }

  commit(): Patch {
    const pending = this.#pending;
    if (!pending) throw new Error("No active transaction");
    if (pending.patch.changes.length) {
      applyPatch(cloneProject(this.#project), invertPatch(pending.patch));
      const retained = this.#retain(pending.patch, pending.label, undefined, pending.requireUndo);
      this.#undo = retained.undo;
      this.#redo = [];
    }
    this.#pending = undefined;
    this.#mergeOpen = false;
    return copyPatch(pending.patch);
  }

  rollback(): Patch {
    const pending = this.#pending;
    if (!pending) throw new Error("No active transaction");
    const inverse = invertPatch(pending.patch);
    applyPatch(this.#project, inverse);
    this.#pending = undefined;
    this.#mergeOpen = false;
    return inverse;
  }
}
