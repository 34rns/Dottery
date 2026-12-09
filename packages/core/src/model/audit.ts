import { z } from "zod";
import { utf8Length } from "../commands/json.js";
import { idSchema } from "./identity.js";

// Keep the native manifest's other document metadata under its existing 4 MiB limit.
export const MAX_AUDIT_BYTES = 1024 * 1024;
export const MAX_AUDIT_ENTRIES = 128;

type AuditOrigin = "user" | `ai:${string}`;
const revision = z.number().int().nonnegative();
const entryFields = {
  revision,
  timestamp: z.iso.datetime(),
  origin: z.custom<AuditOrigin>(
    (value) =>
      value === "user" || (typeof value === "string" && /^ai:[A-Za-z0-9._-]{1,96}$/.test(value)),
    "Invalid audit origin",
  ),
  label: z
    .string()
    .min(1)
    .max(256)
    .refine((value) => value.trim().length > 0),
  rationale: z.string().min(1).max(2048).optional(),
  spriteId: idSchema.optional(),
  frame: revision.optional(),
  stage: z.string().trim().min(1).max(128).optional(),
  summary: z.string().trim().max(512).optional(),
};

export const auditEntrySchema = z.strictObject(entryFields);
export type AuditEntry = z.infer<typeof auditEntrySchema>;

const savedEntrySchema = z.strictObject({
  ...entryFields,
  // The Patch1 payload stays opaque here; AuditTrail validates it during replay.
  patch: z.string().min(1).max(MAX_AUDIT_BYTES).optional(),
});
export type SavedAuditEntry = z.infer<typeof savedEntrySchema>;

export const projectAuditSchema = z
  .strictObject({
    version: z.literal(1),
    baseRevision: revision,
    baseHash: z.string().regex(/^[0-9a-f]{64}$/),
    truncated: z.boolean(),
    entries: z.array(savedEntrySchema).min(1).max(MAX_AUDIT_ENTRIES),
  })
  .refine(({ baseRevision, truncated, entries }) => {
    const first = entries[0]?.revision;
    const last = entries.at(-1)?.revision;
    if (
      first === undefined ||
      last === undefined ||
      first < 1 ||
      first - 1 > baseRevision ||
      last < baseRevision ||
      truncated !== baseRevision > 0
    )
      return false;
    return entries.every(
      (entry, index) =>
        entry.revision === first + index &&
        (entry.patch !== undefined) === entry.revision > baseRevision,
    );
  }, "Audit revisions must follow the retained baseline consecutively")
  .refine(
    (audit) => utf8Length(JSON.stringify(audit)) <= MAX_AUDIT_BYTES,
    "Audit exceeds its 1 MiB byte limit",
  );
