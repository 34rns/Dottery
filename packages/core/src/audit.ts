import { strToU8 } from "fflate";
import { z } from "zod";
import { rgbaToHex } from "./color/index.js";
import { utf8Length } from "./commands/json.js";
import { applyPatch, copyPatch, invertPatch, type Patch } from "./commands/patch.js";
import { encodeGifFrames } from "./formats/animation.js";
import { renderFrames } from "./formats/export.js";
import { encodePng, type RasterImage } from "./formats/png.js";
import { MAX_RASTER_BYTES } from "./formats/slice-schemas.js";
import {
  type AuditEntry,
  auditEntrySchema,
  MAX_AUDIT_BYTES,
  MAX_AUDIT_ENTRIES,
  projectAuditSchema,
  type SavedAuditEntry,
} from "./model/audit.js";
import { cloneProject } from "./model/clone.js";
import { idSchema } from "./model/identity.js";
import type { Project, Sprite } from "./model/schemas.js";
import { auditBaselineHash } from "./model/serialization.js";

const replayProjects = Symbol("replayProjects");
const MAX_REPLAY_FRAMES = 24;
// Version, baseline revision and SHA-256, truncation flag and array delimiters.
const AUDIT_ENVELOPE_BYTES = 192;

type RetainedEntry = {
  meta: AuditEntry;
  metadataBytes: number;
  patch?: string;
  patchBytes: number;
};

function retainEntry(meta: AuditEntry, patch?: string): RetainedEntry {
  return {
    meta,
    // Include an array separator conservatively for each record.
    metadataBytes: utf8Length(JSON.stringify(meta)) + 1,
    patch,
    patchBytes: patch === undefined ? 0 : ',"patch":'.length + utf8Length(JSON.stringify(patch)),
  };
}

function boundedPatchJSON(patch: Patch, budget: number): string | undefined {
  const overflow = Symbol();
  // Count a lower bound while walking the values so a huge fill or root patch is never stringified.
  let remaining = budget;
  try {
    const text = JSON.stringify(patch, (key, value: unknown) => {
      remaining -= key.length + (typeof value === "string" ? value.length : 1);
      if (remaining < 0) throw overflow;
      return value;
    });
    return text.length <= budget ? JSON.stringify(copyPatch(patch)) : undefined;
  } catch (error) {
    if (error === overflow) return undefined;
    throw error;
  }
}

/** Replay history is detached from the editable project and its Undo stack. */
export class AuditTrail {
  #base: Project;
  #baseRevision = 0;
  #baseHash?: string;
  #entries: RetainedEntry[] = [];

  constructor(project: Project) {
    const { audit, ...working } = project;
    this.#base = cloneProject(working);
    if (audit === undefined) return;
    const saved = projectAuditSchema.parse(audit);
    try {
      const patches = saved.entries.flatMap(({ patch }) =>
        patch === undefined ? [] : [copyPatch(JSON.parse(patch))],
      );
      // Reuse the saved artwork as the latest endpoint. Reversing its exact deltas avoids
      // storing another copy of the artwork or reference assets in the native manifest.
      for (const patch of [...patches].reverse()) {
        if (patch.changes.length === 0) throw new Error("Empty audit patch");
        applyPatch(this.#base, invertPatch(patch), { allowStageRevert: true });
      }
      if (auditBaselineHash(this.#base) !== saved.baseHash)
        throw new Error("Baseline hash mismatch");
      // Inverse replacement can normalize serialized metadata. The original patches must
      // still apply forward without conflicts and reproduce the complete saved document.
      if (patches.length) {
        const replayed = cloneProject(this.#base);
        for (const patch of patches) applyPatch(replayed, patch, { allowStageRevert: true });
        if (auditBaselineHash(replayed) !== auditBaselineHash(working))
          throw new Error("Forward replay does not match the saved document");
      }
    } catch (cause) {
      throw new Error("Saved audit does not match the working project", { cause });
    }
    this.#baseRevision = saved.baseRevision;
    this.#baseHash = saved.baseHash;
    this.#entries = saved.entries.map(({ patch, ...meta }) => retainEntry(meta, patch));
  }

  get baseRevision(): number {
    return this.#baseRevision;
  }

  get lastRevision(): number {
    return this.#entries.at(-1)?.meta.revision ?? this.#baseRevision;
  }

  get entries(): AuditEntry[] {
    return this.#entries.map(({ meta }) => ({ ...meta }));
  }

  get truncated(): boolean {
    return this.#baseRevision > 0;
  }

  get data(): Project["audit"] {
    if (this.#entries.length === 0) return undefined;
    this.#baseHash ??= auditBaselineHash(this.#base);
    return {
      version: 1,
      baseRevision: this.#baseRevision,
      baseHash: this.#baseHash,
      truncated: this.truncated,
      entries: this.#entries.map(
        ({ meta, patch }): SavedAuditEntry =>
          patch === undefined ? { ...meta } : { ...meta, patch },
      ),
    };
  }

  /** Call only with the actual Patch1 and document from a successful History commit. */
  append(after: Project, patch: Patch, meta: AuditEntry): void {
    const entry = auditEntrySchema.parse(meta);
    if (entry.revision !== this.lastRevision + 1)
      throw new RangeError("Audit revision must follow the last committed revision");
    if (after.id !== this.#base.id || patch.projectId !== after.id || patch.changes.length === 0)
      throw new Error("Audit requires a committed patch for this project");
    const patchJSON = boundedPatchJSON(patch, MAX_AUDIT_BYTES - AUDIT_ENVELOPE_BYTES);
    this.#retain(
      [...this.#entries.slice(1 - MAX_AUDIT_ENTRIES), retainEntry(entry, patchJSON)],
      after,
    );
  }

  /** Attach review text without changing the revision or its original operation label. */
  annotateStage(label: string, summary?: string): void {
    const latest = this.#entries.at(-1);
    if (!latest) return;
    const { summary: _, ...previous } = latest.meta;
    const meta = auditEntrySchema.parse({
      ...previous,
      stage: label,
      ...(summary ? { summary } : {}),
    });
    this.#retain([...this.#entries.slice(0, -1), retainEntry(meta, latest.patch)]);
  }

  #retain(entries: RetainedEntry[], after?: Project): void {
    let remaining = MAX_AUDIT_BYTES - AUDIT_ENVELOPE_BYTES;
    for (const entry of entries) remaining -= entry.metadataBytes;
    while (remaining < 0) {
      const oldest = entries.shift();
      if (!oldest) throw new RangeError("Audit metadata exceeds its byte limit");
      remaining += oldest.metadataBytes;
    }

    // Metadata rolls independently; only a contiguous suffix of exact patches can be replayed.
    const latest = entries.at(-1) as RetainedEntry;
    let baseRevision = latest.meta.revision;
    for (const entry of [...entries].reverse()) {
      if (entry.patch === undefined || entry.patchBytes > remaining) break;
      remaining -= entry.patchBytes;
      baseRevision = entry.meta.revision - 1;
    }
    if (baseRevision > this.#baseRevision) {
      const { audit: _, ...working } = after ?? this.#base;
      this.#base =
        after && baseRevision === latest.meta.revision
          ? cloneProject(working)
          : this.projectAt(baseRevision);
      this.#baseRevision = baseRevision;
      this.#baseHash = undefined;
    }
    this.#entries = entries.map((entry) =>
      entry.patch !== undefined && entry.meta.revision <= baseRevision
        ? { ...entry, patch: undefined, patchBytes: 0 }
        : entry,
    );
  }

  projectAt(revision: number): Project {
    if (
      !Number.isSafeInteger(revision) ||
      revision < this.#baseRevision ||
      revision > this.lastRevision
    )
      throw new RangeError("Revision is outside the retained audit trail");
    return this[replayProjects]([revision]).next().value as Project;
  }

  /** Internal streaming cursor; callers render immediately since the next step mutates it. */
  *[replayProjects](revisions: readonly number[]): Generator<Project, void> {
    if (!revisions.length) return;
    const project = cloneProject(this.#base);
    let index = 0;
    for (const revision of revisions) {
      while (index < this.#entries.length) {
        const entry = this.#entries[index] as RetainedEntry;
        if (entry.meta.revision > revision) break;
        if (entry.patch !== undefined)
          applyPatch(project, JSON.parse(entry.patch), { allowStageRevert: true });
        index++;
      }
      yield project;
    }
  }
}

export type AuditArtifact = { filename: string; mime: string; data: Uint8Array };

const replayOptions = z.strictObject({
  spriteId: idSchema,
  frame: z.number().int().nonnegative().optional(),
  format: z.enum(["gif", "sequence"]),
  speed: z.number().positive().optional(),
});
export type AuditReplayOptions = z.infer<typeof replayOptions>;

function sample<T>(items: readonly T[], limit: number): T[] {
  if (items.length <= limit) return [...items];
  return Array.from(
    { length: limit },
    (_, index) => items[Math.round((index * (items.length - 1)) / (limit - 1))] as T,
  );
}

function artFrame(project: Project, sprite: Sprite, frame: number): RasterImage {
  return renderFrames(project, sprite.id, { frames: [frame] })[0]?.image as RasterImage;
}

function png(filename: string, image: RasterImage): AuditArtifact {
  return { filename, mime: "image/png", data: encodePng(image) };
}

function gifCanvas(image: RasterImage, width: number, height: number): RasterImage {
  if (image.width === width && image.height === height) return image;
  const data = new Uint8ClampedArray(width * height * 4);
  const rowBytes = Math.min(image.width, width) * 4;
  // GIF has one canvas size. Preserve the sprite origin and copy whole pixels without scaling.
  for (let row = 0; row < Math.min(image.height, height); row++) {
    const offset = row * image.width * 4;
    data.set(image.data.subarray(offset, offset + rowBytes), row * width * 4);
  }
  return { width, height, data };
}

export function exportAuditReplay(trail: AuditTrail, options: AuditReplayOptions): AuditArtifact[] {
  const { spriteId, frame = 0, format, speed = 1 } = replayOptions.parse(options);
  const last = trail.lastRevision;
  const final = trail.projectAt(last);
  const finalSprite = final.sprites.find(({ id }) => id === spriteId);
  if (!finalSprite?.frames[frame]) throw new RangeError("Replay sprite or frame does not exist");
  const finalImage = artFrame(final, finalSprite, frame);
  const { width, height } = finalImage;
  const revisions = sample(
    Array.from({ length: last - trail.baseRevision + 1 }, (_, index) => trail.baseRevision + index),
    Math.min(MAX_REPLAY_FRAMES, Math.floor(MAX_RASTER_BYTES / finalImage.data.byteLength)),
  );
  revisions.pop();
  let remaining = MAX_RASTER_BYTES - finalImage.data.byteLength;
  const files: AuditArtifact[] = [];
  const frames = [];
  const durationMs = Math.min(20_000, Math.max(10, Math.round(250 / speed)));
  const filename = (revision: number) =>
    `replay-${String(revision).padStart(Math.max(4, String(last).length), "0")}.png`;
  let index = 0;
  for (const project of trail[replayProjects](revisions)) {
    const revision = revisions[index++] as number;
    const sprite = project.sprites.find(({ id }) => id === spriteId);
    const present = sprite?.frames[frame] !== undefined;
    const bytes = present ? sprite.width * sprite.height * 4 : finalImage.data.byteLength;
    const retained = format === "gif" ? finalImage.data.byteLength : bytes;
    if (retained > remaining) continue;
    remaining -= retained;
    const image = present
      ? artFrame(project, sprite, frame)
      : { width, height, data: new Uint8ClampedArray(bytes) };
    if (format === "sequence") files.push(png(filename(revision), image));
    else frames.push({ image: gifCanvas(image, width, height), durationMs });
  }
  if (format === "sequence") return [...files, png(filename(last), finalImage)];
  frames.push({ image: finalImage, durationMs: durationMs * 3 });
  return [{ filename: "replay.gif", mime: "image/gif", data: encodeGifFrames(frames) }];
}

function markdownText(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/[\\`*_{}[\]#!~]/g, "\\$&");
}

export function exportMakingOf(project: Project): AuditArtifact[] {
  const { audit, ...working } = project;
  const trail = audit === undefined ? undefined : new AuditTrail(project);
  const files: AuditArtifact[] = [];
  const lines = [`# Making of ${markdownText(project.name)}`, "", "## Art brief", ""];
  const { canvasSize, ...brief } = project.artBrief ?? {};
  if (canvasSize) lines.push(`- Canvas size: ${canvasSize.width} × ${canvasSize.height}`);
  for (const [key, value] of Object.entries(brief)) {
    if (value === undefined) continue;
    const field = `${key.charAt(0).toUpperCase()}${key.slice(1)}`.replace(
      /[A-Z]/g,
      (char, index) => (index === 0 ? char : ` ${char.toLowerCase()}`),
    );
    const text = typeof value === "boolean" ? (value ? "Yes" : "No") : markdownText(String(value));
    lines.push(`- ${field}: ${text}`);
  }
  if (lines.at(-1) === "") lines.push("No art brief was saved.");

  lines.push("", "## Palette", "");
  for (const palette of project.palettes) {
    const colors = palette.colors.map(
      ({ r, g, b, a, name }) =>
        `\`${rgbaToHex({ r, g, b, a })}\`${name === undefined ? "" : ` (${markdownText(name)})`}`,
    );
    lines.push(`- ${markdownText(palette.name)}: ${colors.join(", ")}`);
  }
  if (!project.palettes.length) lines.push("No palette was saved.");

  const entries = trail?.entries ?? [];
  const decisions = entries.filter(({ rationale, summary }) => rationale !== undefined || summary);
  lines.push("", "## Key decisions", "");
  for (const { revision, timestamp, origin, label, rationale, stage, summary } of decisions) {
    const heading = `Revision ${revision} (${timestamp}, ${origin})`;
    if (rationale !== undefined)
      lines.push(`- ${heading}, ${markdownText(label)}: ${markdownText(rationale)}`);
    if (summary)
      lines.push(`- ${heading}, ${markdownText(stage ?? label)}: ${markdownText(summary)}`);
  }
  if (!decisions.length) lines.push("No rationales were recorded.");

  let remaining = MAX_RASTER_BYTES;
  lines.push("", "## Final art", "");
  for (const [index, sprite] of project.sprites.entries()) {
    remaining -= sprite.width * sprite.height * 4;
    if (remaining < 0) throw new RangeError("Making-of final images exceed aggregate 64 MiB");
    const file = png(
      `final-${String(index + 1).padStart(4, "0")}.png`,
      artFrame(working, sprite, 0),
    );
    lines.push(`![${markdownText(sprite.name)}](${file.filename})`, "");
    files.push(file);
  }
  if (!project.sprites.length) lines.push("This project has no sprites.");

  lines.push("", "## Stage snapshots", "");
  if (trail?.truncated)
    lines.push(
      `Earlier revisions were trimmed. The retained baseline is revision ${trail.baseRevision}.`,
      "",
    );
  const finalCount = files.length;
  if (trail) {
    const seekable = entries.filter(({ revision }) => revision >= trail.baseRevision);
    const explicit = seekable.filter(({ stage }) => stage !== undefined);
    const reasoned = seekable.filter(({ rationale }) => rationale !== undefined);
    const stages = sample(explicit.length ? explicit : reasoned.length ? reasoned : seekable, 6);
    const primaryId = project.sprites[0]?.id;
    let index = 0;
    for (const snapshot of trail[replayProjects](stages.map(({ revision }) => revision))) {
      const { revision, label, stage, spriteId, frame = 0 } = stages[index++] as AuditEntry;
      const target = snapshot.sprites.find(({ id }) => id === spriteId);
      const sprite =
        target ?? snapshot.sprites.find(({ id }) => id === primaryId) ?? snapshot.sprites[0];
      if (!sprite || sprite.width * sprite.height * 4 > remaining) continue;
      remaining -= sprite.width * sprite.height * 4;
      const frameIndex = (target || spriteId === undefined) && sprite.frames[frame] ? frame : 0;
      const file = png(`stage-${revision}.png`, artFrame(snapshot, sprite, frameIndex));
      lines.push(`![Revision ${revision}: ${markdownText(stage ?? label)}](${file.filename})`, "");
      files.push(file);
    }
  }
  if (files.length === finalCount) lines.push("No stage snapshots are available.");

  return [
    {
      filename: "making-of.md",
      mime: "text/markdown; charset=utf-8",
      data: strToU8(`${lines.join("\n").trimEnd()}\n`),
    },
    ...files,
  ];
}
