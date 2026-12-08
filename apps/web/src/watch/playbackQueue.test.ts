import type { RasterImage } from "@dottery/core/formats";
import type { WatchHint } from "@dottery/daemon/protocol";
import { expect, test } from "vitest";
import { PlaybackQueue, type WatchPlaybackInput } from "./playbackQueue.js";

const colors: Record<string, readonly number[]> = {
  ".": [0, 0, 0, 0],
  R: [221, 5, 34, 255],
  G: [7, 187, 44, 128],
  H: [13, 29, 71, 0],
};

function rgba(pixel: string): readonly number[] {
  const color = colors[pixel];
  if (!color) throw new Error(`Unknown fixture color: ${pixel}`);
  return color;
}

function raster(...rows: string[]): RasterImage {
  return {
    width: rows[0]?.length ?? 0,
    height: rows.length,
    data: Uint8ClampedArray.from(rows.flatMap((row) => [...row].flatMap(rgba))),
  };
}

function frame(revision: number, image: RasterImage, hint?: WatchHint): WatchPlaybackInput {
  return {
    spriteId: "sprite",
    frameIndex: 0,
    revision,
    image,
    ready: true,
    origin: hint ? "ai:brush" : "user",
    hint,
    speed: "normal",
    pixelsPerSecond: null,
  };
}

const edit = { mode: "auto", kind: "edit", label: "Draw shape" } satisfies WatchHint;

test("reveals a reverse line in stroke order and never rewrites input or a prior view", () => {
  const queue = new PlaybackQueue();
  const before = raster("...", "...");
  const after = raster(".GH", "R..");
  queue.update(frame(0, before));
  const start = queue.update(
    frame(1, after, {
      mode: "auto",
      kind: "line",
      label: "Draw line",
      points: [
        { x: 2, y: 0 },
        { x: 0, y: 1 },
      ],
    }),
  );
  expect(start).toMatchObject({
    active: true,
    cursor: { x: 2, y: 0, agent: "brush", label: "Draw line", revision: 1, trail: [] },
  });
  expect(start.image).toEqual(before);
  const first = queue.step();
  expect(first.image).toEqual(raster("..H", "..."));
  const second = queue.step();
  expect(second.image).toEqual(raster(".GH", "..."));
  expect(second.cursor?.trail.map(({ x, y }) => [x, y])).toEqual([
    [2, 0],
    [1, 0],
  ]);
  expect(queue.step()).toMatchObject({ image: null, active: false, paused: false, cursor: null });
  expect(queue.jump(1).image).toEqual(raster(".GH", "R.."));
  expect(before).toEqual(raster("...", "..."));
  expect(after).toEqual(raster(".GH", "R.."));
  expect(first.image).toEqual(raster("..H", "..."));
});

test("flood wave walks around an unchanged pixel before revealing the far side", () => {
  const queue = new PlaybackQueue();
  queue.update(frame(0, raster("...", "...")));
  queue.update(
    frame(1, raster("R.R", "RRR"), {
      mode: "auto",
      kind: "fill",
      label: "Fill",
      points: [{ x: 0, y: 0 }],
    }),
  );
  expect(queue.step().image).toEqual(raster("R..", "..."));
  expect(queue.step().image).toEqual(raster("R..", "R.."));
  expect(queue.step().image).toEqual(raster("R..", "RR."));
  expect(queue.step().image).toEqual(raster("R..", "RRR"));
  expect(queue.step().image).toBeNull();
});

test("set pixels uses the submitted order once per changed cell and ignores invalid coordinates", () => {
  const queue = new PlaybackQueue();
  queue.update(frame(4, raster("...", "...")));
  queue.update(
    frame(5, raster("R.G", ".H."), {
      mode: true,
      kind: "pixels",
      label: "Set pixels",
      points: [
        { x: 3, y: 0 },
        { x: 1, y: 1 },
        { x: 1, y: 1 },
        { x: 2, y: 0 },
      ],
    }),
  );
  expect(queue.step().image).toEqual(raster("...", ".H."));
  expect(queue.step().image).toEqual(raster("..G", ".H."));
  expect(queue.step().image).toBeNull();
});

test("pausing and stepping hold a presentation; the next job starts at its committed baseline", () => {
  const queue = new PlaybackQueue();
  queue.update(frame(0, raster("...")));
  queue.update({ ...frame(1, raster("RR."), edit), pixelsPerSecond: 10 });
  expect(queue.advance(99).image).toEqual(raster("..."));
  expect(queue.advance(1).image).toEqual(raster("R.."));
  const paused = queue.togglePause();
  expect(paused.paused).toBe(true);
  expect(queue.advance(300)).toBe(paused);
  queue.update({ ...frame(2, raster("RGR"), edit), pixelsPerSecond: 10 });
  expect(queue.step()).toMatchObject({
    active: true,
    paused: true,
    image: raster("RR."),
    cursor: { revision: 2 },
  });
  queue.togglePause();
  expect(queue.advance(100).image).toEqual(raster("RG."));
  expect(queue.advance(100).image).toBeNull();
});

test("an elapsed trail fades even when a slow reveal has no new pixels", () => {
  const queue = new PlaybackQueue();
  queue.update(frame(0, raster("...")));
  queue.update({ ...frame(1, raster("RRR"), edit), pixelsPerSecond: 2 });
  const first = queue.advance(500);
  const fading = queue.advance(100);
  expect(fading.image).toBe(first.image);
  expect(fading.cursor?.trail[0]?.opacity).toBeLessThan(first.cursor?.trail[0]?.opacity ?? 0);
  expect(queue.advance(200).cursor?.trail).toEqual([]);
});

test("a stalled animation clock returns to the latest commit instead of playing catch-up", () => {
  const queue = new PlaybackQueue();
  const after = raster("RGH");
  queue.update(frame(0, raster("...")));
  queue.update({ ...frame(1, after, edit), pixelsPerSecond: 2 });
  expect(queue.advance(501)).toMatchObject({ image: null, active: false, cursor: null });
  expect(queue.jump(1).image).toBe(after);
});

test.each([
  ["manual", frame(2, raster("G.."))],
  ["revision gap", frame(3, raster("G.."), edit)],
  ["ready loss", { ...frame(1, raster("RRR"), edit), ready: false }],
  ["sprite change", { ...frame(1, raster("...")), spriteId: "another" }],
  ["frame change", { ...frame(1, raster("...")), frameIndex: 1 }],
  ["instant hint", frame(2, raster("G.."), { ...edit, mode: false })],
  ["unrelated target hint", frame(2, raster("RRR"), { ...edit, frameIndex: 1 })],
  ["canvas resize", frame(2, raster("G..."), edit)],
])("%s drops pending presentation without replaying its old pixels", (_kind, input) => {
  const queue = new PlaybackQueue();
  queue.update(frame(0, raster("...")));
  queue.update(frame(1, raster("RRR"), edit));
  queue.step();
  const live = queue.update(input);
  expect(live).toMatchObject({ image: null, active: false, paused: false, cursor: null });
  expect(queue.advance(100)).toBe(live);
});

test("watch mode and system reduced motion gate edits independently of custom speed", () => {
  const queue = new PlaybackQueue();
  queue.update(frame(0, raster("...")));
  expect(queue.update({ ...frame(1, raster("RRR"), edit), speed: "instant" }).active).toBe(false);
  const forced = { ...edit, mode: true } as const;
  const input = {
    ...frame(2, raster("GGG"), forced),
    speed: "instant",
    pixelsPerSecond: 1,
  } as const;
  expect(queue.update(input).active).toBe(true);
  expect(queue.advance(100).image).toBeNull();
  const third = { ...input, revision: 3, image: raster("HHH") };
  expect(queue.update(third).active).toBe(true);
  expect(queue.update(third, true).active).toBe(false);
  const fourth = { ...third, revision: 4, image: raster("RRR") };
  expect(queue.update(fourth, true).active).toBe(false);
  expect(queue.update(fourth, false).active).toBe(false);
});

test("jumps are still previews and skip or a manual revision returns to live", () => {
  const queue = new PlaybackQueue();
  const first = raster("RR.");
  const latest = raster("RRR");
  queue.update(frame(0, raster("...")));
  queue.update(frame(1, first, edit));
  queue.update(frame(2, latest, edit));
  expect(queue.jump(1)).toMatchObject({ active: true, paused: true, image: first, cursor: null });
  expect(queue.advance(500).image).toBe(first);
  expect(queue.skip().image).toBeNull();
  expect(queue.jump(1).image).toBe(first);
  const manual = raster("RRG");
  expect(queue.update(frame(3, manual)).image).toBeNull();
  expect(latest).toEqual(raster("RRR"));
  expect(manual).toEqual(raster("RRG"));
});

test("recent moments survive target changes but never display on the wrong sprite or frame", () => {
  const queue = new PlaybackQueue();
  const still = raster("RR.");
  queue.update(frame(0, raster("...")));
  queue.update(frame(1, still, edit));
  queue.update({ ...frame(1, raster("GGG")), frameIndex: 1 });
  expect(queue.jump(1).image).toBeNull();
  queue.update(frame(1, still));
  expect(queue.jump(1).image).toBe(still);
});

test("a confirmed AI resync adds an activity and an exact still without replaying the gap", () => {
  const queue = new PlaybackQueue();
  const before = raster("...");
  queue.update(frame(4, before));
  queue.update({ ...frame(4, before), ready: false });
  const after = raster("RGH");
  const synced = queue.update(frame(5, after, edit));
  expect(synced).toMatchObject({ image: null, cursor: null, active: false });
  expect(synced.activity).toEqual([{ revision: 5, origin: "ai:brush", hint: edit }]);
  expect(queue.jump(5).image).toBe(after);
});

test("large edits snap and a paused backlog sheds old work and bounded visual history", () => {
  const queue = new PlaybackQueue();
  const width = 128;
  const empty = raster(...Array.from({ length: 64 }, () => ".".repeat(width)));
  const full = raster(...Array.from({ length: 64 }, () => "R".repeat(width)));
  queue.update(frame(0, empty));
  expect(queue.update(frame(1, full, edit)).active).toBe(false);
  let latest = queue.update(frame(2, raster("...")));
  for (let rev = 3; rev < 70; rev++) {
    latest = queue.update(frame(rev, rev % 2 ? raster("RRR") : raster("GGG"), edit));
    if (rev === 3) queue.togglePause();
    if (rev === 7) expect(latest.active).toBe(false);
  }
  expect(latest.activity[0]?.revision).toBe(69);
  expect(latest.activity.length).toBeLessThan(67);
  expect(queue.skip().image).toBeNull();
  expect(queue.jump(3).image).toBeNull();
  expect(queue.jump(68).image).toEqual(raster("GGG"));
});
