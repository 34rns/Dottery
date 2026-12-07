import {
  createFrame,
  createPalette,
  createProject,
  createSprite,
  createTag,
  type Sprite,
  serializeProject,
} from "@dottery/core";
import { History } from "@dottery/core/commands";
import { playbackState } from "@dottery/core/timeline";
import { describe, expect, test } from "vitest";
import { createPlayback } from "./playback.js";

function sprite(direction: "forward" | "reverse" | "pingpong" = "forward", repeat = 0) {
  return createSprite({
    width: 1,
    height: 1,
    paletteId: "palette",
    frames: [100, 200, 300, 400].map((durationMs, index) => createFrame({ index, durationMs })),
    tags: [createTag({ name: "Walk", from: 1, to: 3, direction, repeat })],
  });
}

function start(source: Sprite, options: Partial<Parameters<typeof createPlayback>[0]> = {}) {
  return createPlayback({
    sprite: source,
    frameIndex: 0,
    tagName: "",
    loop: true,
    speed: 1,
    ...options,
  });
}

describe("transient playback clock", () => {
  test("variable duration boundaries and delayed callbacks use real core lookup", () => {
    const source = sprite();
    const clock = start(source);
    for (const elapsed of [0, 99.5, 100, 299.5, 300, 600, 999, 1000, 10_000_300]) {
      expect(clock.at(elapsed)).toEqual(playbackState(source.frames, elapsed));
    }
  });

  test.each(["forward", "reverse", "pingpong"] as const)(
    "%s starts at the selected frame's first visit within the resolved tag",
    (direction) => {
      const source = sprite(direction);
      const clock = start(source, { frameIndex: 2, tagName: "Walk" });
      const offset = direction === "reverse" ? 400 : 200;
      expect(clock.frameIndex).toBe(2);
      for (const elapsed of [0, 299, 300, 700, 900, 1400]) {
        expect(clock.at(elapsed)).toEqual(
          playbackState(source.frames, offset + elapsed, source.tags[0]),
        );
      }
    },
  );

  test.each(["forward", "reverse", "pingpong"] as const)(
    "%s outside-tag selection starts at the tag's first visited frame",
    (direction) => {
      const clock = start(sprite(direction), { tagName: "Walk", frameIndex: 0 });
      expect(clock.frameIndex).toBe(direction === "reverse" ? 3 : 1);
    },
  );

  test("loop off plays the remaining single cycle and holds its final frame", () => {
    const source = sprite("pingpong", 8);
    const clock = start(source, { frameIndex: 2, tagName: "Walk", loop: false });
    expect(clock.at(999)).toMatchObject({ frameIndex: 2, finished: false });
    expect(clock.at(1000)).toMatchObject({ frameIndex: 2, finished: true });
    expect(clock.at(1e20)).toMatchObject({ frameIndex: 2, finished: true });
    expect(start(source, { loop: false }).at(1000)).toMatchObject({
      frameIndex: 3,
      finished: true,
    });
  });

  test("loop on honors finite repeat; repeat zero is unbounded", () => {
    expect(start(sprite("reverse", 2), { tagName: "Walk" }).at(1800)).toMatchObject({
      frameIndex: 1,
      finished: true,
    });
    expect(start(sprite("reverse"), { tagName: "Walk" }).at(1800)).toMatchObject({
      frameIndex: 3,
      finished: false,
      cycle: 2,
    });
  });

  test("speed scales elapsed time; a fresh start seeks without changing source frames or tags", () => {
    const source = sprite();
    const before = JSON.stringify(source);
    const clock = start(source, { frameIndex: 1, speed: 2 });
    expect(clock.at(99)).toMatchObject({ frameIndex: 1 });
    expect(clock.at(100)).toMatchObject({ frameIndex: 2 });
    expect(start(source, { frameIndex: 3, speed: 0.5 }).at(800)).toMatchObject({ frameIndex: 0 });
    expect(JSON.stringify(source)).toBe(before);
  });

  test.each([0, -1, NaN, Infinity])("rejects invalid speed %s", (speed) => {
    expect(() => start(sprite(), { speed })).toThrow();
  });

  test("rejects missing targets/tags, noninteger selection and invalid elapsed input", () => {
    expect(() => start(sprite(), { sprite: undefined })).toThrow(/sprite/i);
    expect(() => start(sprite(), { tagName: "Gone" })).toThrow(/tag/i);
    for (const frameIndex of [-1, 0.5, 4]) expect(() => start(sprite(), { frameIndex })).toThrow();
    const clock = start(sprite());
    for (const elapsed of [-1, NaN, Infinity]) expect(() => clock.at(elapsed)).toThrow();
  });

  test("clock never edits live documents or history", () => {
    const project = createProject({
      sprites: [sprite()],
      palettes: [createPalette({ id: "palette" })],
    });
    const history = new History(project);
    const before = serializeProject(project);
    const live = project.sprites[0];
    if (!live) throw new Error("Expected live sprite");
    const clock = start(live, { tagName: "Walk" });
    for (const elapsed of [0, 100, 200, 500, 1800]) clock.at(elapsed);
    expect(serializeProject(project)).toBe(before);
    expect([history.undoCount, history.redoCount]).toEqual([0, 0]);
  });

  test("clock snapshots timing until its revision is replaced", () => {
    const source = sprite();
    const clock = start(source, { tagName: "Walk" });
    const original = clock.at(200);
    source.frames[1] = createFrame({ index: 1, durationMs: 900 });
    source.tags[0] = createTag({ name: "Walk", from: 0, to: 0 });
    expect(clock.at(200)).toEqual(original);
  });

  test("finite clocks hold their final frame even when scaled elapsed arithmetic overflows", () => {
    expect(start(sprite(), { loop: false, speed: 1e308 }).at(1e308)).toMatchObject({
      frameIndex: 3,
      finished: true,
    });
    expect(() => start(sprite(), { speed: 1e308 }).at(1e308)).toThrow();
  });
});
