import { z } from "zod";
import { type Frame, frameSchema, type Tag, tagSchema } from "../model/schemas.js";

export {
  type AnimationPreset,
  animationQuickStarts,
  buildAnimationQuickStart,
} from "./quick-start.js";

export interface PlaybackState {
  frameIndex: number;
  finished: boolean;
  /** Zero-based cycle; a completed finite animation holds its final cycle. */
  cycle: number;
}

function timing(frames: readonly Frame[], tag?: Tag) {
  const checked = z.array(frameSchema).min(1).parse(frames);
  if (checked.some((frame, index) => frame.index !== index))
    throw new RangeError("Playback frames must have dense zero-based indices");
  const selected =
    tag === undefined
      ? { name: "All", from: 0, to: checked.length - 1, direction: "forward" as const, repeat: 0 }
      : tagSchema.parse(tag);
  if (selected.to >= checked.length) throw new RangeError("Playback tag exceeds available frames");
  const order = Array.from(
    { length: selected.to - selected.from + 1 },
    (_, index) => selected.from + index,
  );
  if (selected.direction === "reverse") order.reverse();
  else if (selected.direction === "pingpong")
    for (let index = selected.to - 1; index > selected.from; index--) order.push(index);
  const duration = order.reduce((sum, index) => sum + (checked[index] as Frame).durationMs, 0);
  const total = selected.repeat === 0 ? Infinity : duration * selected.repeat;
  if (!Number.isSafeInteger(duration) || (total !== Infinity && !Number.isSafeInteger(total)))
    throw new RangeError("Playback duration exceeds safe integer milliseconds");
  return { frames: checked, order, duration, total, repeat: selected.repeat };
}

/** Total playback time in milliseconds; repeat zero means unbounded playback. */
export function playbackDuration(frames: readonly Frame[], tag?: Tag): number {
  return timing(frames, tag).total;
}

/** Pure elapsed-time lookup; a boundary belongs to the next frame/cycle. */
export function playbackState(frames: readonly Frame[], timeMs: number, tag?: Tag): PlaybackState {
  z.number().min(0).parse(timeMs);
  const spec = timing(frames, tag);
  if (timeMs >= spec.total)
    return {
      frameIndex: spec.order[spec.order.length - 1] as number,
      finished: true,
      cycle: spec.repeat - 1,
    };
  // Integer division avoids rounded quotients at large elapsed-time boundaries.
  const wholeMs = BigInt(Math.floor(timeMs));
  const durationMs = BigInt(spec.duration);
  const cycle = Number(wholeMs / durationMs);
  if (!Number.isSafeInteger(cycle)) throw new RangeError("Playback cycle exceeds safe integer");
  let offset = Number(wholeMs % durationMs) + (timeMs - Math.floor(timeMs));
  for (const frameIndex of spec.order) {
    const duration = (spec.frames[frameIndex] as Frame).durationMs;
    if (offset < duration) return { frameIndex, finished: false, cycle };
    offset -= duration;
  }
  throw new RangeError("Playback time could not be resolved");
}

export function frameAtTime(frames: readonly Frame[], timeMs: number, tag?: Tag): number {
  return playbackState(frames, timeMs, tag).frameIndex;
}
