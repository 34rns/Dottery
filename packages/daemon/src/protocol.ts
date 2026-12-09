import type { EditorControlEvent } from "@dottery/core";
import type { CommandData, Patch } from "@dottery/core/commands";
import { z } from "zod";

export const WATCH_SUBPROTOCOL = "dottery-watch-v1";
export const EDITOR_SUBPROTOCOL = "dottery-editor-v1";

export interface EditorControlState {
  sequence: number;
  actions: EditorControlEvent[];
}

export type Origin = "user" | `ai:${string}`;

export type WatchMode = "auto" | boolean;

export type WatchHint = {
  mode: WatchMode;
  kind: "line" | "fill" | "pixels" | "layer" | "edit";
  label: string;
  spriteId?: string;
  frameIndex?: number;
  layerId?: string;
  // Sprite-space integer points, in the command's input order.
  points?: { x: number; y: number }[];
};

export interface HistoryState {
  undoCount: number;
  redoCount: number;
  undoLabel?: string;
  redoLabel?: string;
}

export interface SnapshotMessage {
  type: "snapshot";
  projectId: string;
  revision: number;
  snapshot: string;
  history: HistoryState;
  aiPaused?: boolean;
}

export interface PatchMessage {
  type: "patch";
  projectId: string;
  revision: number;
  patch: Patch;
  origin: Origin;
  history: HistoryState;
  watch?: WatchHint;
}

export interface ResyncMessage {
  type: "resync";
  projectId: string;
  revision: number;
  origin: Origin;
  history: HistoryState;
  watch?: WatchHint;
}

export interface WatchStateMessage {
  type: "watch-state";
  projectId: string;
  paused: boolean;
}

export interface AckMessage {
  type: "ack";
  requestId: string;
  revision: number;
}

export interface ErrorMessage {
  type: "error";
  requestId?: string;
  error: string;
}

export type ServerMessage =
  | { type: "ai-review-changed"; projectId: string }
  | SnapshotMessage
  | PatchMessage
  | ResyncMessage
  | WatchStateMessage
  | EditorControlEvent
  | AckMessage
  | ErrorMessage;
export type ClientMessage =
  | {
      type: "command";
      requestId: string;
      origin: Origin;
      command: CommandData;
      label?: string;
      expectedRevision?: number;
    }
  | { type: "undo"; requestId: string; origin: Origin }
  | { type: "redo"; requestId: string; origin: Origin }
  | { type: "watch-control"; requestId: string; paused: boolean }
  | { type: "resync" };

const id = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value.trim().length > 0);
const origin = z.union([z.literal("user"), z.string().regex(/^ai:[A-Za-z0-9._-]{1,96}$/)]);
const history = z.strictObject({
  undoCount: z.number().int().min(0),
  redoCount: z.number().int().min(0),
  undoLabel: z.string().min(1).max(256).optional(),
  redoLabel: z.string().min(1).max(256).optional(),
});

export const originSchema = origin;
export const historyStateSchema = history;
export const watchModeSchema = z.union([z.literal("auto"), z.boolean()]);

const command = z.strictObject({
  type: z.string().min(1),
  params: z.unknown(),
});
const commandEnvelope = z.strictObject({
  type: z.literal("command"),
  requestId: id,
  origin,
  command,
  expectedRevision: z.number().int().nonnegative().optional(),
  label: z
    .string()
    .min(1)
    .max(256)
    .refine((value) => value.trim().length > 0)
    .optional(),
});
const historyEnvelope = z.strictObject({
  type: z.enum(["undo", "redo"]),
  requestId: id,
  origin,
});
const watchControlEnvelope = z.strictObject({
  type: z.literal("watch-control"),
  requestId: id,
  paused: z.boolean(),
});
const resyncEnvelope = z.strictObject({ type: z.literal("resync") });

export function parseClientMessage(input: unknown): ClientMessage {
  const value = input as { type?: unknown };
  if (value?.type === "command") {
    const parsed = commandEnvelope.parse(input);
    return {
      type: "command",
      requestId: parsed.requestId,
      origin: parsed.origin as Origin,
      command: parsed.command as CommandData,
      ...(parsed.label === undefined ? {} : { label: parsed.label }),
      ...(parsed.expectedRevision === undefined
        ? {}
        : { expectedRevision: parsed.expectedRevision }),
    };
  }
  if (value?.type === "undo" || value?.type === "redo") {
    const parsed = historyEnvelope.parse(input);
    return { type: parsed.type, requestId: parsed.requestId, origin: parsed.origin as Origin };
  }
  if (value?.type === "watch-control") return watchControlEnvelope.parse(input);
  return resyncEnvelope.parse(input);
}

export function parseOrigin(input: unknown): Origin {
  return origin.parse(input) as Origin;
}

export function parseRequestId(input: unknown): string | undefined {
  const parsed = id.safeParse(input);
  return parsed.success ? parsed.data : undefined;
}
