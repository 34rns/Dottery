import type { Tag } from "@dottery/core";
import { playbackDuration, playbackState } from "@dottery/core/timeline";
import type { PlaybackOptions } from "./types.js";

type ClockOptions = Pick<PlaybackOptions, "sprite" | "frameIndex" | "tagName" | "loop" | "speed">;

/** A detached clock: the core owns order, duration, repeat and final-frame behavior. */
export function createPlayback({ sprite, frameIndex, tagName, loop, speed }: ClockOptions) {
  if (!sprite) throw new Error("Choose a sprite before playing.");
  if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= sprite.frames.length)
    throw new RangeError("Playback frame no longer exists.");
  if (!Number.isFinite(speed) || speed <= 0)
    throw new RangeError("Playback speed must be positive and finite.");
  const authored = tagName === "" ? undefined : sprite.tags.find((tag) => tag.name === tagName);
  if (tagName !== "" && !authored) throw new Error("Playback tag no longer exists.");
  const tag: Tag = authored
    ? { ...authored, repeat: loop ? authored.repeat : 1 }
    : {
        name: "All frames",
        from: 0,
        to: sprite.frames.length - 1,
        direction: "forward",
        repeat: loop ? 0 : 1,
      };
  const frames = sprite.frames.map((frame) => ({ ...frame }));
  const duration = playbackDuration(frames, tag);
  const first = playbackState(frames, 0, tag).frameIndex;
  const selected = frameIndex >= tag.from && frameIndex <= tag.to ? frameIndex : first;
  // Seek to the first visit: pingpong's initial leg is forward. Subsequent order stays in core.
  const before =
    tag.direction === "reverse"
      ? frames.slice(selected + 1, tag.to + 1)
      : frames.slice(tag.from, selected);
  const offset = before.reduce((sum, frame) => sum + frame.durationMs, 0);
  return {
    frameIndex: selected,
    at(elapsedMs: number) {
      if (!Number.isFinite(elapsedMs) || elapsedMs < 0)
        throw new RangeError("Playback elapsed time must be finite and nonnegative.");
      const time = offset + elapsedMs * speed;
      // Saturate finite playback before multiplication can overflow; infinite clocks still validate.
      return playbackState(frames, Math.min(time, duration), tag);
    },
  };
}
