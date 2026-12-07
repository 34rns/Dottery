import { describe, expect, test } from "vitest";
import type { Frame, Tag } from "../model/schemas.js";
import { frameAtTime, playbackDuration, playbackState } from "./index.js";

const frames: Frame[] = [
  { index: 0, durationMs: 100 },
  { index: 1, durationMs: 200 },
  { index: 2, durationMs: 300 },
];
const tag = (direction: Tag["direction"], repeat = 0, from = 0, to = 2): Tag => ({
  name: "Action",
  from,
  to,
  direction,
  repeat,
});

describe("pure playback timeline", () => {
  test.each([
    [0, 0],
    [99.5, 0],
    [100, 1],
    [299.5, 1],
    [300, 2],
    [599.5, 2],
    [600, 0],
    [700, 1],
  ])("forward uses the visited frame duration at %s ms", (time, expected) => {
    expect(frameAtTime(frames, time)).toBe(expected);
  });
  test.each([
    [0, 2],
    [299.5, 2],
    [300, 1],
    [499.5, 1],
    [500, 0],
    [600, 2],
  ])("reverse uses the visited frame duration at %s ms", (time, expected) => {
    expect(frameAtTime(frames, time, tag("reverse"))).toBe(expected);
  });
  test.each([
    [0, 0],
    [100, 1],
    [300, 2],
    [600, 1],
    [799.5, 1],
    [800, 0],
    [900, 1],
  ])("pingpong omits repeated turning endpoints at %s ms", (time, expected) => {
    expect(frameAtTime(frames, time, tag("pingpong"))).toBe(expected);
  });
  test.each([
    ["forward", 1200, 2],
    ["reverse", 1200, 0],
    ["pingpong", 1600, 1],
  ] as const)("finite %s repeats hold the last visited frame", (direction, duration, last) => {
    const selected = tag(direction, 2);
    expect(playbackDuration(frames, selected)).toBe(duration);
    expect(playbackState(frames, duration - 0.5, selected)).toEqual({
      frameIndex: last,
      cycle: 1,
      finished: false,
    });
    expect(playbackState(frames, duration, selected)).toEqual({
      frameIndex: last,
      cycle: 1,
      finished: true,
    });
    expect(playbackState(frames, Number.MAX_SAFE_INTEGER, selected)).toEqual({
      frameIndex: last,
      cycle: 1,
      finished: true,
    });
  });
  test("tag subranges and singleton/two-frame pingpong remain within their inclusive range", () => {
    expect(frameAtTime(frames, 200, tag("forward", 0, 1, 2))).toBe(2);
    expect(frameAtTime(frames, 500, tag("forward", 0, 1, 2))).toBe(1);
    expect(frameAtTime(frames, 999999, tag("pingpong", 0, 1, 1))).toBe(1);
    expect(frameAtTime(frames, 199, tag("pingpong", 0, 0, 1))).toBe(1);
    expect(frameAtTime(frames, 300, tag("pingpong", 0, 0, 1))).toBe(0);
    expect(playbackDuration(frames, tag("pingpong", 3, 1, 1))).toBe(600);
    expect(playbackDuration(frames, tag("pingpong", 3, 0, 1))).toBe(900);
    expect(playbackDuration(frames)).toBe(Infinity);
  });
  test("large elapsed times do not expand repeats and inputs stay unchanged", () => {
    const input = frames.map((frame) => Object.freeze({ ...frame }));
    const selected = Object.freeze(tag("pingpong"));
    const before = JSON.stringify([input, selected]);
    expect(playbackState(input, 800_000_000_100, selected)).toEqual({
      frameIndex: 1,
      finished: false,
      cycle: 1_000_000_000,
    });
    expect(JSON.stringify([input, selected])).toBe(before);
  });
  test("large finite times resolve completed playback and safe infinite cycles", () => {
    expect(playbackState(frames, 1e20, tag("forward", 1))).toEqual({
      frameIndex: 2,
      finished: true,
      cycle: 0,
    });
    expect(playbackState([{ index: 0, durationMs: 1000 }], 1e16)).toEqual({
      frameIndex: 0,
      finished: false,
      cycle: 10_000_000_000_000,
    });
    expect(playbackState([{ index: 0, durationMs: 1000 }], 1e16 + 128)).toEqual({
      frameIndex: 0,
      finished: false,
      cycle: 10_000_000_000_000,
    });
    expect(playbackState(frames.slice(0, 2), 1e16 + 256)).toEqual({
      frameIndex: 0,
      finished: false,
      cycle: 33_333_333_333_334,
    });
    expect(() => playbackState([{ index: 0, durationMs: 1 }], 1e16)).toThrow();
  });
  test("playback accepts dense frame arrays beyond the compositor layer limit", () => {
    const many = Array.from({ length: 4097 }, (_, index) => ({ index, durationMs: 1 }));
    expect(playbackState(many, 4096)).toEqual({
      frameIndex: 4096,
      finished: false,
      cycle: 0,
    });
  });
  test.each([-1, NaN, Infinity])("rejects invalid time %s", (time) => {
    expect(() => frameAtTime(frames, time)).toThrow();
  });
  test("rejects invalid frames, unsafe total duration and tag ranges", () => {
    for (const invalid of [
      [],
      [{ index: 1, durationMs: 1 }],
      [{ index: 0, durationMs: 0 }],
      [{ index: 0, durationMs: 1.5 }],
    ])
      expect(() => frameAtTime(invalid, 0)).toThrow();
    expect(() => frameAtTime(frames, 0, tag("forward", 1, 0, 3))).toThrow();
    expect(() => playbackDuration(frames, tag("forward", Number.MAX_SAFE_INTEGER))).toThrow();
    expect(() =>
      playbackDuration([
        { index: 0, durationMs: Number.MAX_SAFE_INTEGER },
        { index: 1, durationMs: 1 },
      ]),
    ).toThrow();
  });
});
