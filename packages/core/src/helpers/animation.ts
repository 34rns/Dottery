import { z } from "zod";
import {
  type CelTarget,
  type CommandData,
  createCommand,
  MAX_COMMANDS,
  serializeBuffer,
} from "../commands/index.js";
import {
  MAX_BUFFER_BYTES,
  MAX_DIMENSION,
  type PixelBuffer,
  type Project,
} from "../model/schemas.js";
import { type HelperEdit, resolveHelperTarget } from "./internal.js";

const coordinate = z.number().int().min(-1_000_000).max(1_000_000);
const index = z.number().int().min(0);
const durationMs = z.number().int().min(1);
const preset = {
  frames: z.number().int().min(2).max(32).default(4),
  durationMs: durationMs.default(100),
};
const amplitude = z.number().int().min(0).max(64);

export const animationSchemas = {
  duplicate_and_shift: z.strictObject({
    type: z.literal("duplicate_and_shift"),
    frames: z
      .array(index)
      .min(1)
      .max(64)
      .refine((frames) => new Set(frames).size === frames.length, "Source frames must be unique"),
    dx: coordinate,
    dy: coordinate,
    durationMs: durationMs.optional(),
  }),
  tween_positions: z
    .strictObject({
      type: z.literal("tween_positions"),
      from: index,
      to: index,
    })
    .refine(({ from, to }) => to > from, "Tween end must follow its start"),
  walk_cycle_scaffold: z.strictObject({
    type: z.literal("walk_cycle_scaffold"),
    ...preset,
    stepX: coordinate.default(1),
    stepY: coordinate.default(1),
  }),
  generate_idle_bob: z.strictObject({
    type: z.literal("generate_idle_bob"),
    ...preset,
    amplitude: amplitude.default(1),
  }),
  bounce_squash_stretch: z.strictObject({
    type: z.literal("bounce_squash_stretch"),
    ...preset,
    amplitude: amplitude.default(2),
    strength: amplitude.default(1),
  }),
};

export type AnimationOperation = z.input<(typeof animationSchemas)[keyof typeof animationSchemas]>;
const operationSchema = z.discriminatedUnion("type", [
  animationSchemas.duplicate_and_shift,
  animationSchemas.tween_positions,
  animationSchemas.walk_cycle_scaffold,
  animationSchemas.generate_idle_bob,
  animationSchemas.bounce_squash_stretch,
]);

function reserve(nodes: number, bytes: number): void {
  if (nodes + 1 > MAX_COMMANDS) throw new RangeError("Animation helper exceeds 1024 command nodes");
  if (bytes > MAX_BUFFER_BYTES)
    throw new RangeError("Animation helper copied buffers exceed 16 MiB");
}

/** Exact top-left nearest sampling: source cell floor(destination * sourceSize / outputSize). */
function nearest(buffer: PixelBuffer, width: number, height: number): PixelBuffer {
  const result: PixelBuffer =
    buffer.colorMode === "rgba"
      ? { colorMode: "rgba", width, height, data: new Uint8ClampedArray(width * height * 4) }
      : { colorMode: "indexed", width, height, data: new Uint8Array(width * height) };
  const channels = buffer.colorMode === "rgba" ? 4 : 1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const from =
        (Math.floor((y * buffer.height) / height) * buffer.width +
          Math.floor((x * buffer.width) / width)) *
        channels;
      const to = (y * width + x) * channels;
      for (let channel = 0; channel < channels; channel++)
        result.data[to + channel] = buffer.data[from + channel] as number;
    }
  return result;
}

/** Four triangle phases 0,+1,0,-1; final integer ties round toward positive infinity. */
function wave(frame: number, count: number): number {
  if (count === 2) return frame;
  const phase = frame * 4;
  return (
    (phase <= count ? phase : phase <= 3 * count ? 2 * count - phase : phase - 4 * count) / count
  );
}

export function buildAnimationHelper(
  project: Project,
  target: CelTarget,
  operation: unknown,
): HelperEdit {
  const parsed = operationSchema.parse(operation);
  const { sprite, cel: source, buffer } = resolveHelperTarget(project, target);
  if (!source) throw new RangeError("Animation source cel does not exist");
  const commands: CommandData[] = [];
  const frames: number[] = [];
  let bytes = 0;
  if (parsed.type === "duplicate_and_shift") {
    for (const frameIndex of parsed.frames) {
      const frame = sprite.frames[frameIndex];
      const source = sprite.cels.find(
        (cel) => cel.layerId === target.layerId && cel.frameIndex === frameIndex,
      );
      if (!frame || !source) throw new RangeError("Every source frame requires a target image cel");
      const x = coordinate.parse(source.x + parsed.dx);
      const y = coordinate.parse(source.y + parsed.dy);
      const index = sprite.frames.length + frames.length;
      const copiedTarget = { ...target, frameIndex: index };
      const selected = sprite.cels.filter((cel) => cel.frameIndex === frameIndex);
      for (const cel of selected)
        if (!cel.linkedTo || cel.linkedTo.frameIndex !== frameIndex)
          bytes += cel.buffer.data.byteLength;
      commands.push({ type: "DuplicateFrame", params: { spriteId: sprite.id, frameIndex, index } });
      if (source.linkedTo?.frameIndex === frameIndex) {
        bytes += source.buffer.data.byteLength;
        commands.push({ type: "UnlinkCel", params: { target: copiedTarget } });
      }
      if (parsed.dx !== 0 || parsed.dy !== 0)
        commands.push({ type: "MoveCel", params: { target: copiedTarget, x, y } });
      if (parsed.durationMs !== undefined && parsed.durationMs !== frame.durationMs)
        commands.push({
          type: "SetFrameDuration",
          params: { spriteId: sprite.id, frameIndex: index, durationMs: parsed.durationMs },
        });
      frames.push(index);
      reserve(commands.length, bytes);
    }
  } else if (parsed.type === "tween_positions") {
    const first = sprite.cels.find(
      (cel) => cel.layerId === target.layerId && cel.frameIndex === parsed.from,
    );
    const last = sprite.cels.find(
      (cel) => cel.layerId === target.layerId && cel.frameIndex === parsed.to,
    );
    if (!first || !last || !sprite.frames[parsed.to])
      throw new RangeError("Tween endpoints require existing target image cels");
    coordinate.parse(first.x);
    coordinate.parse(first.y);
    coordinate.parse(last.x);
    coordinate.parse(last.y);
    const existing = new Map(
      sprite.cels
        .filter((cel) => cel.layerId === target.layerId)
        .map((cel) => [cel.frameIndex, cel]),
    );
    const plan = [];
    for (let frame = parsed.from + 1; frame < parsed.to; frame++) {
      const step = frame - parsed.from;
      const count = parsed.to - parsed.from;
      // Integer weighted numerators keep exact half ties from drifting below the boundary.
      const x = coordinate.parse(
        Math.floor((first.x * (count - step) + last.x * step) / count + 0.5),
      );
      const y = coordinate.parse(
        Math.floor((first.y * (count - step) + last.y * step) / count + 0.5),
      );
      const cel = existing.get(frame);
      if (cel?.x === x && cel.y === y) continue;
      if (!cel) bytes += first.buffer.data.byteLength;
      plan.push({ frame, x, y, missing: !cel });
      reserve(plan.length, bytes);
    }
    const serialized = plan.some((entry) => entry.missing)
      ? serializeBuffer(first.buffer)
      : undefined;
    for (const { frame, x, y, missing } of plan) {
      const destination = { ...target, frameIndex: frame };
      commands.push(
        missing && serialized
          ? { type: "SetCel", params: { target: destination, buffer: serialized, x, y } }
          : { type: "MoveCel", params: { target: destination, x, y } },
      );
      frames.push(frame);
    }
  } else {
    const plan = [];
    const channels = buffer.colorMode === "rgba" ? 4 : 1;
    for (let frame = 0; frame < parsed.frames; frame++) {
      const phase = wave(frame, parsed.frames);
      const shape =
        parsed.type === "bounce_squash_stretch" ? Math.floor(parsed.strength * phase + 0.5) : 0;
      const width = Math.max(1, buffer.width - shape);
      const height = Math.max(1, buffer.height + shape);
      if (width > MAX_DIMENSION || height > MAX_DIMENSION)
        throw new RangeError("Animation output dimensions exceed 2048");
      const walk = parsed.type === "walk_cycle_scaffold";
      const dx = walk
        ? Math.floor(parsed.stepX * phase + 0.5)
        : Math.floor((buffer.width - width) / 2 + 0.5);
      const dy = Math.floor(-(walk ? parsed.stepY : parsed.amplitude) * phase + 0.5);
      const x = coordinate.parse(source.x + dx);
      const y = coordinate.parse(source.y + buffer.height - height + dy);
      const index = sprite.frames.length + frame;
      bytes += width * height * channels;
      plan.push({ index, x, y, width, height });
      reserve(plan.length * 2, bytes);
    }
    for (const { index, x, y, width, height } of plan) {
      commands.push(
        { type: "AddFrame", params: { spriteId: sprite.id, index, durationMs: parsed.durationMs } },
        {
          type: "SetCel",
          params: {
            target: { ...target, frameIndex: index },
            x,
            y,
            buffer: serializeBuffer(
              width === buffer.width && height === buffer.height
                ? buffer
                : nearest(buffer, width, height),
            ),
          },
        },
      );
      frames.push(index);
    }
  }
  const command = createCommand({ type: "Batch", params: { commands } });
  return {
    command: { type: command.type, params: command.params } as CommandData,
    summary: {
      helper: parsed.type,
      spriteId: sprite.id,
      layerId: target.layerId,
      frames,
      changedTargets: frames.length,
      copiedBytes: bytes,
    },
  };
}
