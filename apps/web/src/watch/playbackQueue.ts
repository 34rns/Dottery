import type { RasterImage } from "@dottery/core/formats";
import type { Origin, WatchHint, WatchMode } from "@dottery/daemon/protocol";
import { changedPixelOrder } from "./pixelOrder.js";

export type WatchSpeed = "instant" | "fast" | "normal" | "cinematic";

export type WatchCursor = {
  x: number;
  y: number;
  label: string;
  agent: string;
  revision: number;
  trail: { x: number; y: number; opacity: number }[];
};

export type WatchActivity = { revision: number; origin: Origin; hint: WatchHint };

export type WatchPlaybackInput = {
  spriteId: string | undefined;
  frameIndex: number;
  revision: number;
  image: RasterImage | null;
  ready: boolean;
  origin: Origin | null;
  hint: WatchHint | undefined;
  speed: WatchSpeed;
  pixelsPerSecond: number | null;
};

type PlaybackView = {
  image: RasterImage | null;
  cursor: WatchCursor | null;
  active: boolean;
  paused: boolean;
  activity: readonly WatchActivity[];
};

type Job = { before: RasterImage; after: RasterImage; order: number[]; activity: WatchActivity };
type Moment = { revision: number; spriteId: string; frameIndex: number; image: RasterImage };

const MAX_RASTER_PIXELS = 512 * 512;
const MAX_ACTIVITY = 24;
const MAX_MOMENTS = 6;
const MAX_JOBS = 4;
const MAX_QUEUED_MS = 8_000;
const MAX_TICK_MS = 500;
const TRAIL_MS = 180;
const TRAIL_PIXELS = 8;
export const watchRates = { fast: 600, normal: 150, cinematic: 30 } as const;

function playbackRate(mode: WatchMode, input: WatchPlaybackInput, reducedMotion: boolean): number {
  if (mode === false || reducedMotion) return 0;
  if (input.speed === "instant") return mode === true ? watchRates.normal : 0;
  const custom = input.pixelsPerSecond;
  return custom !== null && Number.isFinite(custom) && custom > 0
    ? Math.min(4096, Math.max(1, custom))
    : watchRates[input.speed];
}

function boundedRaster(image: RasterImage | null): image is RasterImage {
  return (
    !!image &&
    Number.isInteger(image.width) &&
    Number.isInteger(image.height) &&
    image.width > 0 &&
    image.height > 0 &&
    image.width * image.height <= MAX_RASTER_PIXELS &&
    image.data.length === image.width * image.height * 4
  );
}

function matchesTarget(hint: WatchHint, input: WatchPlaybackInput): boolean {
  return (
    (hint.spriteId === undefined || hint.spriteId === input.spriteId) &&
    (hint.frameIndex === undefined || hint.frameIndex === input.frameIndex)
  );
}

/** The queue borrows immutable committed composites and owns every intermediate buffer. */
export class PlaybackQueue {
  private observed: WatchPlaybackInput | undefined;
  private reducedMotion = false;
  private readonly jobs: Job[] = [];
  private readonly moments: Moment[] = [];
  private reviewing = false;
  private position = 0;
  private credit = 0;
  private trail: { pixel: number; age: number }[] = [];
  private view: PlaybackView = {
    image: null,
    cursor: null,
    paused: false,
    active: false,
    activity: [],
  };

  getSnapshot(): PlaybackView {
    return this.view;
  }

  update(input: WatchPlaybackInput, reducedMotion = false): PlaybackView {
    const previous = this.observed;
    this.observed = input;
    this.reducedMotion = reducedMotion;
    if (!previous) return this.view;

    const delta = input.revision - previous.revision;
    const sameTarget =
      input.spriteId === previous.spriteId && input.frameIndex === previous.frameIndex;
    const { image: before } = previous;
    const { image: after, origin, hint } = input;
    const sameSize = before?.width === after?.width && before?.height === after?.height;
    const replaced = delta === 0 && sameTarget && before !== after;
    if (delta < 0 || replaced) this.view = { ...this.view, activity: [] };
    if (!input.ready || delta < 0 || replaced) this.moments.length = 0;

    const entry =
      delta > 0 && input.ready && hint && origin && origin !== "user"
        ? { revision: input.revision, origin, hint }
        : null;
    if (entry) {
      this.view = { ...this.view, activity: [entry, ...this.view.activity].slice(0, MAX_ACTIVITY) };
      if (
        input.spriteId !== undefined &&
        matchesTarget(entry.hint, input) &&
        boundedRaster(after)
      ) {
        this.moments.push({
          revision: entry.revision,
          spriteId: input.spriteId,
          frameIndex: input.frameIndex,
          image: after,
        });
        if (this.moments.length > MAX_MOMENTS) this.moments.shift();
      }
    }

    if (
      !input.ready ||
      !previous.ready ||
      !sameTarget ||
      !sameSize ||
      replaced ||
      input.spriteId === undefined ||
      delta < 0 ||
      delta > 1
    )
      return this.skip();

    if (delta === 0) return this.overBudget(input) ? this.skip() : this.view;

    if (
      !entry ||
      !matchesTarget(entry.hint, input) ||
      !boundedRaster(before) ||
      !boundedRaster(after) ||
      playbackRate(entry.hint.mode, input, reducedMotion) === 0
    )
      return this.skip();
    if (this.reviewing) return this.view;
    const order = changedPixelOrder(before, after, entry.hint);
    if (!order) return this.skip();
    if (!order.length) return this.view;
    this.jobs.push({ before, after, order, activity: entry });
    if (this.overBudget(input)) return this.skip();
    if (this.jobs.length === 1) this.beginJob();
    return this.view;
  }

  togglePause(): PlaybackView {
    if (this.reviewing) return this.skip();
    if (this.jobs.length) this.view = { ...this.view, paused: !this.view.paused };
    return this.view;
  }

  step(): PlaybackView {
    const job = this.jobs[0];
    if (!job) return this.view;
    this.credit = 0;
    if (!this.view.paused) this.view = { ...this.view, paused: true };
    this.reveal(job, 1);
    return this.view;
  }

  skip(): PlaybackView {
    this.jobs.length = 0;
    this.reviewing = false;
    this.trail = [];
    if (this.view.active) {
      this.view = { ...this.view, image: null, cursor: null, active: false, paused: false };
    }
    return this.view;
  }

  moment(revision: number): Moment | undefined {
    return this.moments.find((entry) => entry.revision === revision);
  }

  jump(revision: number): PlaybackView {
    const moment = this.moment(revision);
    const current = this.observed;
    if (
      !moment ||
      !current?.ready ||
      moment.spriteId !== current.spriteId ||
      moment.frameIndex !== current.frameIndex ||
      moment.image.width !== current.image?.width ||
      moment.image.height !== current.image?.height
    )
      return this.view;
    this.skip();
    this.reviewing = true;
    this.view = { ...this.view, image: moment.image, active: true, paused: true };
    return this.view;
  }

  advance(elapsedMs: number): PlaybackView {
    const job = this.jobs[0];
    if (!job || !this.observed || this.view.paused || elapsedMs <= 0) return this.view;
    if (!Number.isFinite(elapsedMs) || elapsedMs > MAX_TICK_MS) return this.skip();
    const hadTrail = this.trail.length > 0;
    for (const point of this.trail) point.age += elapsedMs;
    this.trail = this.trail.filter((point) => point.age < TRAIL_MS);
    this.credit +=
      (elapsedMs * playbackRate(job.activity.hint.mode, this.observed, this.reducedMotion)) / 1000;
    const count = Math.floor(this.credit);
    if (count > 0) {
      this.credit -= count;
      this.reveal(job, count);
    } else if (hadTrail) {
      this.view = { ...this.view, cursor: this.cursorFor(job) };
    }
    return this.view;
  }

  private overBudget(input: WatchPlaybackInput): boolean {
    if (this.jobs.length > MAX_JOBS) return true;
    return (
      this.jobs.reduce((duration, job, index) => {
        const remaining = job.order.length - (index === 0 ? this.position : 0);
        const rate = playbackRate(job.activity.hint.mode, input, this.reducedMotion);
        return duration + (remaining * 1000) / rate;
      }, 0) > MAX_QUEUED_MS
    );
  }

  private beginJob(): void {
    this.position = 0;
    this.credit = 0;
    this.trail = [];
    const job = this.jobs[0];
    if (job) {
      this.view = { ...this.view, image: job.before, cursor: this.cursorFor(job), active: true };
    } else {
      this.skip();
    }
  }

  private cursorFor(job: Job): WatchCursor | null {
    const next = job.order[this.position];
    if (next === undefined) return null;
    const coords = (pixel: number) => ({
      x: pixel % job.after.width,
      y: Math.floor(pixel / job.after.width),
    });
    return {
      ...coords(next),
      label: job.activity.hint.label,
      agent: job.activity.origin.slice(3),
      revision: job.activity.revision,
      trail: this.trail.map(({ pixel, age }) => ({
        ...coords(pixel),
        opacity: 1 - age / TRAIL_MS,
      })),
    };
  }

  private reveal(job: Job, count: number): void {
    const end = this.position + count;
    if (end >= job.order.length) {
      this.jobs.shift();
      this.beginJob();
      return;
    }
    const { width, height, data: final } = job.after;
    const data = new Uint8ClampedArray((this.view.image ?? job.before).data);
    const pixels = job.order.slice(this.position, end);
    for (const pixel of pixels) {
      const offset = pixel * 4;
      data.set(final.subarray(offset, offset + 4), offset);
    }
    for (const pixel of pixels.slice(-TRAIL_PIXELS)) this.trail.push({ pixel, age: 0 });
    this.trail = this.trail.slice(-TRAIL_PIXELS);
    this.position = end;
    this.view = { ...this.view, image: { width, height, data }, cursor: this.cursorFor(job) };
  }
}
