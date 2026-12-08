import {
  createCel,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  type RefImage,
} from "@dottery/core";
import { createCommand } from "@dottery/core/commands";
import type { RasterImage } from "@dottery/core/formats";
import { rectangleSelection } from "@dottery/core/selection";
import { describe, expect, test } from "vitest";
import { EditorCompositor } from "./composite.js";
import { createCanvasRenderer, type RenderOptions } from "./renderer.js";
import type { View } from "./view.js";

type Call = {
  kind: string;
  args: number[];
  style: unknown;
  smoothing: boolean;
  alpha: number;
  clip: number[] | null;
  source?: FakeCanvas;
  data?: Uint8ClampedArray;
};

// This records native draw geometry/state only; Chromium screenshots own pixel fidelity.
class FakeContext {
  calls: Call[] = [];
  fillStyle: unknown = "black";
  imageSmoothingEnabled = true;
  globalAlpha = 1;
  globalCompositeOperation = "source-over";
  font = "10px sans-serif";
  textBaseline = "alphabetic";
  private clipping: number[] | null = null;
  private pending: number[] | null = null;
  private states: { clip: number[] | null; fill: unknown; alpha: number }[] = [];

  private record(kind: string, args: number[]): Call {
    const call = {
      kind,
      args,
      style: this.fillStyle,
      smoothing: this.imageSmoothingEnabled,
      alpha: this.globalAlpha,
      clip: this.clipping,
    };
    this.calls.push(call);
    return call;
  }
  setTransform(...args: number[]) {
    this.record("transform", args);
  }
  save() {
    this.states.push({ clip: this.clipping, fill: this.fillStyle, alpha: this.globalAlpha });
  }
  restore() {
    const state = this.states.pop();
    if (!state) throw new Error("Unbalanced canvas restore");
    this.clipping = state.clip;
    this.fillStyle = state.fill;
    this.globalAlpha = state.alpha;
  }
  beginPath() {
    this.pending = null;
  }
  rect(...args: number[]) {
    this.pending = args;
  }
  clip() {
    this.clipping = this.pending;
  }
  fillRect(...args: number[]) {
    this.record("fill", args);
  }
  fillText(_text: string, ...args: number[]) {
    this.record("text", args);
  }
  translate(...args: number[]) {
    this.record("translate", args);
  }
  rotate(...args: number[]) {
    this.record("rotate", args);
  }
  drawImage(source: FakeCanvas, ...args: number[]) {
    this.record("image", args).source = source;
  }
  createImageData(width: number, height: number): ImageData {
    return {
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4),
      colorSpace: "srgb",
    } as ImageData;
  }
  putImageData(image: ImageData, x: number, y: number) {
    this.record("upload", [x, y, image.width, image.height]).data = image.data;
  }
  createPattern(source: FakeCanvas, repetition: string) {
    if (repetition !== "repeat") throw new Error("Expected repeating screen checker");
    return { source } as unknown as CanvasPattern;
  }
}

class FakeCanvas {
  context: FakeContext | null = new FakeContext();
  private w: number;
  private h: number;
  ownerDocument: { createElement(tag: string): FakeCanvas };
  constructor(width: number, height: number, factory: () => FakeCanvas) {
    this.w = width;
    this.h = height;
    this.ownerDocument = {
      createElement: (tag) => {
        if (tag !== "canvas") throw new Error("Only local native canvases are allowed");
        return factory();
      },
    };
  }
  get width() {
    return this.w;
  }
  set width(value: number) {
    this.w = value;
    if (this.context) this.context.imageSmoothingEnabled = true;
  }
  get height() {
    return this.h;
  }
  set height(value: number) {
    this.h = value;
    if (this.context) this.context.imageSmoothingEnabled = true;
  }
  getContext(kind: string) {
    if (kind !== "2d") throw new Error("Expected Canvas2D");
    return this.context;
  }
}

function setup(width = 100, height = 90) {
  const offscreens: FakeCanvas[] = [];
  const factory = (): FakeCanvas => {
    const offscreen = new FakeCanvas(0, 0, factory);
    offscreens.push(offscreen);
    return offscreen;
  };
  const canvas = new FakeCanvas(width, height, factory);
  const context = canvas.context as FakeContext;
  return {
    canvas,
    context,
    offscreens,
    renderer: createCanvasRenderer(canvas as unknown as HTMLCanvasElement),
  };
}

function image(width = 4, height = 4): RasterImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}
const view: View = { zoom: 6, panX: 20, panY: 20, devicePixelRatio: 1 };
const options: RenderOptions = {
  pixelGrid: false,
  hover: null,
  guide: { enabled: false, spacingX: 2, spacingY: 2, offsetX: 0, offsetY: 0 },
};
const pixelGridColor = "rgba(227, 230, 237, 0.18)";
const guideColor = "#d7a477";
const hoverColor = "#e3e6ed";

function fills(context: FakeContext, style: unknown) {
  return context.calls.filter((call) => call.kind === "fill" && call.style === style);
}

function referenceFixture(raster: RasterImage): RefImage {
  const assetId = "0".repeat(64);
  return {
    id: "below",
    name: "Below",
    assetId,
    sourceInfo: { width: raster.width, height: raster.height, mime: "image/png", hash: assetId },
    x: 0,
    y: 0,
    scale: 2,
    rotation: 0,
    flipH: false,
    flipV: false,
    opacity: 50,
    locked: false,
    visible: true,
    placement: "below",
  };
}

test("references reuse one native source through artwork dirty paints and reference transforms", () => {
  const { renderer, context, offscreens } = setup();
  renderer.setImage(image());
  const raster = image(2, 1);
  const reference = referenceFixture(raster);
  const references = [
    { reference, raster },
    { reference: { ...reference, id: "above", placement: "above" as const }, raster },
  ];
  renderer.paint(view, { ...options, references });
  const draws = () => context.calls.filter((call) => call.kind === "image");
  expect(draws().map((call) => call.alpha)).toEqual([0.5, 1, 0.5]);
  expect(draws()[0]?.source).toBe(draws()[2]?.source);
  expect(draws()[0]?.source).not.toBe(draws()[1]?.source);
  const referenceCanvas = draws()[0]?.source;
  context.calls.length = 0;

  renderer.setImage(image(), { x: 1, y: 1, width: 1, height: 1 });
  renderer.paint(view, { ...options, references });
  expect(draws().map((call) => call.clip)).toEqual(Array(3).fill([26, 26, 6, 6]));
  expect(fills(context, "#24272d")).toHaveLength(0);
  context.calls.length = 0;

  renderer.paint(view, { ...options, references: [{ reference: { ...reference, x: 1 }, raster }] });
  expect(draws()[0]?.source).toBe(referenceCanvas);
  expect(fills(context, "#24272d").length).toBeGreaterThan(0);
  expect(referenceCanvas?.context?.calls.filter((call) => call.kind === "upload")).toHaveLength(1);
  renderer.dispose();
  expect(offscreens.every((canvas) => canvas.width === 0)).toBe(true);
});

test("bounds retained native reference pixels across all tints of the same asset", () => {
  const { renderer, context, offscreens } = setup();
  renderer.setImage(image());
  const raster = image(4096, 1375);
  const reference = referenceFixture(raster);
  renderer.paint(view, {
    ...options,
    references: (["none", "grayscale", "posterize"] as const).map((tintMode) => ({
      reference: { ...reference, id: tintMode, tintMode },
      raster,
    })),
  });
  expect(context.calls.filter(({ kind }) => kind === "image")).toHaveLength(4);
  const references = offscreens.filter((canvas) => canvas.width === raster.width);
  expect(
    references.reduce((pixels, canvas) => pixels + canvas.width * canvas.height, 0),
  ).toBeLessThanOrEqual(16_777_216);
  renderer.dispose();
});

test("limits native canvas objects even when many tiny references fit the pixel budget", () => {
  const { renderer, context, offscreens } = setup();
  renderer.setImage(image());
  const references = Array.from({ length: 17 }, (_, index) => {
    const raster = image(1, 1);
    return { reference: { ...referenceFixture(raster), id: `ref-${index}` }, raster };
  });
  renderer.paint(view, { ...options, references });
  expect(context.calls.filter(({ kind }) => kind === "image")).toHaveLength(18);
  expect(offscreens.filter((canvas) => canvas.width === 1)).toHaveLength(16);
  renderer.dispose();
});

describe("native source ownership and lifecycle", () => {
  test("rejects malformed dirty rectangles before source or preview uploads", () => {
    const { renderer, offscreens } = setup();
    renderer.setImage(image());
    renderer.setPreview(image());
    for (const dirty of [
      { x: 0.5, y: 0, width: 1, height: 1 },
      { x: -1, y: 0, width: 1, height: 1 },
      { x: 0, y: 0, width: 0, height: 1 },
      { x: 3, y: 0, width: 2, height: 1 },
      { x: 0, y: 0, width: 1, height: Infinity },
    ]) {
      expect(() => renderer.setImage(image(), dirty)).toThrow();
      expect(() => renderer.setPreview(image(), dirty)).toThrow();
    }
    expect(offscreens).toHaveLength(2);
  });
  test("falls back to a full upload when React skipped an intermediate composite image", () => {
    const palette = createPalette();
    const sprite = createSprite({
      id: "s",
      width: 8,
      height: 8,
      paletteId: palette.id,
      layers: [createLayer({ id: "ink" })],
      cels: [createCel({ layerId: "ink", frameIndex: 0, buffer: createRgbaBuffer(8, 8) })],
    });
    const project = createProject({ palettes: [palette], sprites: [sprite] });
    const compositor = new EditorCompositor();
    const { renderer, offscreens } = setup();
    renderer.setImage(compositor.render(project, "s", 0).image);
    const edit = (x: number) =>
      createCommand({
        type: "SetPixels",
        params: {
          target: { spriteId: "s", layerId: "ink", frameIndex: 0 },
          pixels: [{ x, y: 1, color: { r: 255, g: 0, b: 0, a: 255 } }],
        },
      }).apply(project);
    compositor.render(project, "s", 0, edit(1));
    const latest = compositor.render(project, "s", 0, edit(2));
    renderer.setImage(latest.image, latest.dirty);
    const upload = offscreens
      .flatMap((canvas) => canvas.context?.calls ?? [])
      .filter((call) => call.kind === "upload")
      .at(-1);
    expect(upload?.args).toEqual([0, 0, 8, 8]);
    expect(upload?.data?.slice((1 * 8 + 1) * 4, (1 * 8 + 3) * 4)).toEqual(
      new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255]),
    );
  });
  test("uploads only changed owned rows and repaints their physical extent at fractional DPR", () => {
    const { renderer, context, offscreens } = setup(200, 180);
    const source = image(16, 16);
    renderer.setImage(source);
    const camera = { ...view, devicePixelRatio: 1.25, panX: 30, panY: 30 };
    renderer.paint(camera, options);
    context.calls.length = 0;
    const next = image(16, 16);
    next.data.set([19, 29, 39, 0], (3 * 16 + 2) * 4);
    renderer.setImage(next, { x: 2, y: 3, width: 1, height: 1 });
    renderer.paint(camera, options);
    const uploads = offscreens
      .flatMap((canvas) => canvas.context?.calls ?? [])
      .filter((call) => call.kind === "upload");
    expect(uploads.map((call) => call.args)).toEqual([
      [0, 0, 16, 16],
      [2, 3, 1, 1],
    ]);
    expect(uploads[1]?.data).toEqual(new Uint8ClampedArray([19, 29, 39, 0]));
    expect(context.calls.find((call) => call.kind === "image")?.args).toEqual([
      2, 3, 1, 1, 46, 54, 8, 8,
    ]);
    expect(fills(context, "#24272d")).toHaveLength(0);
    renderer.paint({ ...camera, panX: 31 }, options);
    expect(fills(context, "#24272d").length).toBeGreaterThan(0);
  });

  test("unions previous and next hover cells without repainting rulers", () => {
    const { renderer, context } = setup();
    renderer.setImage(image(8, 8));
    renderer.paint(view, { ...options, hover: { x: 1, y: 1 } });
    context.calls.length = 0;
    renderer.paint(view, { ...options, hover: { x: 2, y: 1 } });
    expect(context.calls.find((call) => call.kind === "image")?.args).toEqual([
      1, 1, 2, 1, 26, 26, 12, 6,
    ]);
    expect(fills(context, "#24272d")).toHaveLength(0);
    context.calls.length = 0;
    renderer.paint(view, { ...options, hover: null });
    expect(context.calls.find((call) => call.kind === "image")?.args.slice(0, 4)).toEqual([
      2, 1, 1, 1,
    ]);
  });

  test("replaces the displayed composite with an owned cached preview and keeps guides", () => {
    const { renderer, context, offscreens } = setup();
    const committed = image();
    const preview = image();
    preview.data.set([19, 29, 39, 0]);
    renderer.setImage(committed);
    renderer.setImage(committed);
    renderer.setPreview(preview);
    renderer.setPreview(preview);
    preview.data.fill(255);
    renderer.paint(view, {
      ...options,
      pixelGrid: true,
      guide: { ...options.guide, enabled: true },
      hover: { x: 1, y: 1 },
    });
    const uploads = offscreens.flatMap((canvas) =>
      (canvas.context?.calls ?? []).filter((call) => call.kind === "upload"),
    );
    expect(uploads).toHaveLength(2);
    expect(uploads[1]?.data?.slice(0, 4)).toEqual(new Uint8ClampedArray([19, 29, 39, 0]));
    const draws = context.calls.filter((call) => call.kind === "image");
    expect(draws).toHaveLength(1);
    expect(draws[0]?.source).toBe(offscreens[1]);
    expect(fills(context, pixelGridColor).length).toBeGreaterThan(0);
    expect(fills(context, guideColor).length).toBeGreaterThan(0);
    expect(fills(context, hoverColor).length).toBeGreaterThan(0);
    expect(fills(context, "#9aa3b2").length).toBeGreaterThan(0);
    expect(committed.data.every((byte) => byte === 0)).toBe(true);
    context.calls.length = 0;
    renderer.setPreview(null);
    renderer.paint(view, options);
    expect(offscreens[1]?.width).toBe(0);
    expect(context.calls.find((call) => call.kind === "image")?.source).toBe(offscreens[0]);
    renderer.dispose();
    expect(offscreens.every((canvas) => canvas.width === 0 && canvas.height === 0)).toBe(true);
    expect(() => renderer.setPreview(preview)).toThrow();
  });

  test("validates preview geometry atomically and clears it when committed pixels change", () => {
    const { renderer, context, offscreens } = setup();
    expect(() => renderer.setPreview(image())).toThrow();
    expect(offscreens).toHaveLength(0);
    renderer.setImage(image());
    renderer.setPreview(image());
    const preview = offscreens[1];
    expect(() => renderer.setPreview(image(2, 2))).toThrow();
    expect(() => renderer.setPreview({ ...image(), data: new Uint8ClampedArray(1) })).toThrow();
    expect(offscreens).toHaveLength(2);
    renderer.paint(view, options);
    expect(context.calls.find((call) => call.kind === "image")?.source).toBe(preview);
    renderer.setImage(image());
    expect(preview?.width).toBe(0);
    context.calls.length = 0;
    renderer.paint(view, options);
    expect(context.calls.find((call) => call.kind === "image")?.source).not.toBe(preview);
    renderer.setPreview(image());
    renderer.setImage(null);
    renderer.dispose();
    expect(offscreens.every((canvas) => canvas.width === 0 && canvas.height === 0)).toBe(true);
  });

  test("uploads exact owned RGBA once, then reuses a 1:1 native source for paints", () => {
    const { renderer, context, offscreens } = setup();
    const source = image(2, 1);
    source.data.set([11, 22, 33, 0, 44, 55, 66, 127]);
    renderer.setImage(source);
    source.data.fill(255);
    source.width = 1;
    renderer.paint(view, options);
    renderer.paint({ ...view, zoom: 12 }, options);
    const uploads = offscreens
      .flatMap((canvas) => canvas.context?.calls ?? [])
      .filter((call) => call.kind === "upload");
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.args).toEqual([0, 0, 2, 1]);
    expect(uploads[0]?.data).toEqual(new Uint8ClampedArray([11, 22, 33, 0, 44, 55, 66, 127]));
    expect(uploads[0]?.data?.buffer).not.toBe(source.data.buffer);
    const draws = context.calls.filter((call) => call.kind === "image");
    expect(draws).toHaveLength(2);
    expect(draws[0]?.source).toBe(draws[1]?.source);
    expect(draws[0]?.source?.width).toBe(2);
    expect(draws[0]?.args).toEqual([0, 0, 2, 1, 20, 20, 12, 6]);
  });

  test("rejects malformed/oversized/shared images before allocating or replacing a valid source", () => {
    const { renderer, context, offscreens } = setup();
    renderer.setImage(image());
    const count = offscreens.length;
    const invalid = [
      {},
      { ...image(), width: 0 },
      { ...image(), width: 1.5 },
      { ...image(), width: 16385 },
      { ...image(), height: Infinity },
      { ...image(), width: 16384, height: 16384 },
      { ...image(), data: new Uint8Array(64) },
      { ...image(), data: new Uint8ClampedArray(63) },
      { ...image(), data: new Uint8ClampedArray(new SharedArrayBuffer(64)) },
    ];
    for (const value of invalid) {
      expect(() => renderer.setImage(value as RasterImage)).toThrow();
    }
    expect(offscreens.length).toBe(count);
    renderer.paint(view, options);
    expect(context.calls.find((call) => call.kind === "image")?.args.slice(0, 4)).toEqual([
      0, 0, 4, 4,
    ]);
  });

  test("clears images, frees old native sources and disposes idempotently", () => {
    const { renderer, context, offscreens } = setup();
    renderer.setImage(image());
    const original = offscreens.find((canvas) =>
      canvas.context?.calls.some((call) => call.kind === "upload"),
    );
    renderer.setImage(image(2, 2));
    expect(original?.width).toBe(0);
    renderer.setImage(null);
    renderer.paint(view, options);
    expect(context.calls.some((call) => call.kind === "image")).toBe(false);
    expect(fills(context, "#24272d").length).toBeGreaterThanOrEqual(2);
    renderer.dispose();
    renderer.dispose();
    expect(offscreens.every((canvas) => canvas.width === 0 && canvas.height === 0)).toBe(true);
    expect(() => renderer.paint(view, options)).toThrow();
    expect(() => renderer.setImage(image())).toThrow();
  });

  test("rejects inherited or array-shaped raster payloads at the public image boundary", () => {
    const { renderer, offscreens } = setup();
    for (const invalid of [
      Object.create(image()),
      Object.assign([], image()),
      { ...image(), unexpected: true },
    ]) {
      expect(() => renderer.setImage(invalid as RasterImage)).toThrow();
    }
    expect(offscreens).toHaveLength(0);
  });

  test("copies only a typed byte view, without borrowing or modifying its surrounding storage", () => {
    const { renderer, offscreens } = setup();
    const buffer = new Uint8ClampedArray([91, 92, 1, 2, 3, 4, 93, 94]);
    const data = new Uint8ClampedArray(buffer.buffer, 2, 4);
    renderer.setImage({ width: 1, height: 1, data });
    const upload = offscreens
      .flatMap((canvas) => canvas.context?.calls ?? [])
      .find((call) => call.kind === "upload");
    expect(upload?.data).toEqual(new Uint8ClampedArray([1, 2, 3, 4]));
    expect(buffer).toEqual(new Uint8ClampedArray([91, 92, 1, 2, 3, 4, 93, 94]));
    expect(upload?.data?.buffer).not.toBe(data.buffer);
  });

  test("retains the last usable source when a replacement native allocation fails", () => {
    const { renderer, canvas, context, offscreens } = setup();
    renderer.setImage(image());
    renderer.paint(view, options);
    const original = context.calls.find((call) => call.kind === "image")?.source;
    const create = canvas.ownerDocument.createElement;
    canvas.ownerDocument.createElement = (tag) => {
      const failed = create(tag);
      failed.context = null;
      return failed;
    };
    expect(() => renderer.setImage(image(2, 2))).toThrow();
    expect(offscreens.at(-1)?.width).toBe(0);
    context.calls.length = 0;
    renderer.paint(view, options);
    expect(context.calls.find((call) => call.kind === "image")?.source).toBe(original);
    expect(original?.width).toBe(4);
  });

  test("reports unavailable native Canvas2D instead of pretending to paint", () => {
    const canvas = new FakeCanvas(80, 80, () => {
      throw new Error("unused");
    });
    canvas.context = null;
    expect(() => createCanvasRenderer(canvas as unknown as HTMLCanvasElement)).toThrow();
  });
});

describe("integer native drawing and content clipping", () => {
  test.each([1, 1.25, 1.5, 1.75, 2])(
    "selection ants and symmetry guides keep whole physical geometry at DPR %s",
    (dpr) => {
      const { renderer, context } = setup(180, 180);
      renderer.setImage(image(8, 8));
      renderer.paint(
        { ...view, zoom: 8, panX: 45, panY: 47, devicePixelRatio: dpr },
        {
          ...options,
          selection: rectangleSelection(8, 8, { x: 1, y: 1, width: 3, height: 3 }),
          symmetry: { mode: "both", axisX2: 7, axisY2: 7 },
          antsPhase: 3,
        },
      );
      const ants = context.calls.filter(
        (call) => call.kind === "fill" && (call.style === "#ffffff" || call.style === "#000000"),
      );
      expect(ants.length).toBeGreaterThan(4);
      for (const call of ants) {
        expect(call.args.every(Number.isSafeInteger)).toBe(true);
        expect(call.args[2] === 1 || call.args[3] === 1).toBe(true);
        expect(call.smoothing).toBe(false);
      }
      expect(() => renderer.paint(view, { ...options, antsPhase: Number.NaN })).toThrow();
    },
  );
  test.each([1, 1.25, 1.5, 2, 3])(
    "keeps native geometry integral and resets smoothing at DPR %s",
    (dpr) => {
      const { renderer, canvas, context } = setup(137, 119);
      renderer.setImage(image(16, 16));
      canvas.width = 137;
      renderer.paint(
        { ...view, devicePixelRatio: dpr, panX: -9, panY: 17 },
        {
          ...options,
          pixelGrid: true,
          guide: { ...options.guide, enabled: true },
          hover: { x: 3, y: 2 },
        },
      );
      const geometry = context.calls.filter((call) => ["image", "fill"].includes(call.kind));
      expect(geometry.length).toBeGreaterThan(5);
      for (const call of geometry) {
        expect(call.args.every(Number.isSafeInteger)).toBe(true);
        expect(call.smoothing).toBe(false);
      }
      expect(context.calls.find((call) => call.kind === "transform")?.args).toEqual([
        1, 0, 0, 1, 0, 0,
      ]);
      const inset = Math.round(20 * dpr);
      const draw = context.calls.find((call) => call.kind === "image");
      expect(draw?.clip?.[0]).toBeGreaterThanOrEqual(inset);
      expect(draw?.clip?.[1]).toBeGreaterThanOrEqual(inset);
    },
  );

  test("crops only visible whole source pixels while clipping partial destination cells", () => {
    const { renderer, context } = setup(80, 70);
    renderer.setImage(image(8, 8));
    renderer.paint({ zoom: 6, panX: -9, panY: 17, devicePixelRatio: 1.25 }, options);
    const draw = context.calls.find((call) => call.kind === "image");
    expect(draw?.args).toEqual([4, 1, 4, 6, 23, 25, 32, 48]);
    expect(draw?.clip).toEqual([25, 25, 30, 45]);
  });

  test("checker stays anchored to device origin with fixed 8-device-pixel cells at every zoom", () => {
    const { renderer, context } = setup();
    renderer.setImage(image());
    renderer.paint(view, options);
    renderer.paint({ ...view, zoom: 12, panX: 23, panY: 27, devicePixelRatio: 1.5 }, options);
    const checkerFills = context.calls.filter(
      (call) => call.kind === "fill" && typeof call.style === "object",
    );
    expect(checkerFills).toHaveLength(2);
    expect(checkerFills[0]?.style).toBe(checkerFills[1]?.style);
    const pattern = checkerFills[0]?.style as { source: FakeCanvas };
    expect([pattern.source.width, pattern.source.height]).toEqual([16, 16]);
    expect(
      pattern.source.context?.calls.filter((call) => call.kind === "fill").map((call) => call.args),
    ).toEqual([
      [0, 0, 16, 16],
      [0, 0, 8, 8],
      [8, 8, 8, 8],
    ]);
  });

  test("pixel grid starts at nominal zoom 6 and only covers the sprite/content intersection", () => {
    const { renderer, context } = setup();
    renderer.setImage(image());
    renderer.paint({ ...view, zoom: 5 }, { ...options, pixelGrid: true });
    expect(fills(context, pixelGridColor)).toHaveLength(0);
    context.calls.length = 0;
    renderer.paint(view, { ...options, pixelGrid: true });
    expect(fills(context, pixelGridColor).map((call) => call.args)).toEqual([
      [20, 20, 1, 24],
      [26, 20, 1, 24],
      [32, 20, 1, 24],
      [38, 20, 1, 24],
      [20, 20, 24, 1],
      [20, 26, 24, 1],
      [20, 32, 24, 1],
      [20, 38, 24, 1],
    ]);
  });

  test("preference colors repaint guides and rebuild only the checker while preserving its grid", () => {
    const { renderer, context, offscreens } = setup();
    const source = image();
    renderer.setImage(source);
    renderer.paint(view, options);
    const oldChecker = offscreens[1] as FakeCanvas;
    context.calls.length = 0;
    const colors = {
      pixelGridColor: "#112233",
      guideColor: "#445566",
      checkerLight: "#aabbcc",
      checkerDark: "#778899",
    };
    renderer.paint(view, {
      ...options,
      pixelGrid: true,
      guide: { ...options.guide, enabled: true },
      colors,
    });
    expect(fills(context, colors.pixelGridColor)).toHaveLength(8);
    expect(fills(context, colors.guideColor)).toHaveLength(4);
    expect([oldChecker.width, oldChecker.height]).toEqual([0, 0]);
    const pattern = context.calls.find(
      (call) => call.kind === "fill" && typeof call.style === "object",
    )?.style as { source: FakeCanvas };
    expect([pattern.source.width, pattern.source.height]).toEqual([16, 16]);
    expect(
      pattern.source.context?.calls
        .filter((call) => call.kind === "fill")
        .map((call) => [call.style, call.args]),
    ).toEqual([
      [colors.checkerDark, [0, 0, 16, 16]],
      [colors.checkerLight, [0, 0, 8, 8]],
      [colors.checkerLight, [8, 8, 8, 8]],
    ]);
    const allocated = offscreens.length;
    renderer.paint(view, { ...options, colors: { ...colors } });
    expect(offscreens).toHaveLength(allocated);
    expect(Array.from(source.data)).toEqual(Array(64).fill(0));
  });

  test("guides honor independent signed offsets and hover borders clip without a false viewport edge", () => {
    const { renderer, context } = setup(42, 42);
    renderer.setImage(image());
    renderer.paint(view, {
      ...options,
      hover: { x: 3, y: 3 },
      guide: { enabled: true, spacingX: 3, spacingY: 2, offsetX: -1, offsetY: -1 },
    });
    expect(fills(context, guideColor).map((call) => call.args)).toEqual([
      [32, 20, 1, 22],
      [20, 26, 22, 1],
      [20, 38, 22, 1],
    ]);
    expect(
      fills(context, hoverColor)
        .filter((call) => call.clip?.[0] === 20)
        .map((call) => call.args),
    ).toEqual([
      [38, 38, 4, 1],
      [38, 38, 1, 4],
    ]);
    context.calls.length = 0;
    renderer.paint(view, { ...options, hover: { x: -1, y: 0 } });
    expect(fills(context, hoverColor)).toHaveLength(0);
  });

  test("always reserves rounded 20-CSS-pixel ruler strips, even without an image", () => {
    const { renderer, context } = setup(103, 91);
    renderer.paint({ ...view, devicePixelRatio: 1.25 }, options);
    expect(fills(context, "#24272d").map((call) => call.args)).toContainEqual([0, 0, 103, 25]);
    expect(fills(context, "#24272d").map((call) => call.args)).toContainEqual([0, 25, 25, 66]);
    context.calls.length = 0;
    renderer.setImage(image());
    renderer.paint({ ...view, panX: 25, panY: 25, devicePixelRatio: 1.25 }, options);
    const ticks = fills(context, "#9aa3b2");
    expect(ticks.length).toBeGreaterThan(0);
    for (const call of ticks) {
      expect(call.args.every(Number.isInteger)).toBe(true);
      expect(call.clip).not.toBeNull();
    }
  });

  test("does bounded visible work for a far-panned, maximally zoomed wide raster", () => {
    const { renderer, context } = setup(100, 90);
    renderer.setImage(image(16384, 1));
    renderer.paint(
      { ...view, zoom: 1024, panX: -8_000_000 },
      {
        ...options,
        pixelGrid: true,
        guide: { ...options.guide, enabled: true, spacingX: 1, spacingY: 1 },
      },
    );
    expect(context.calls.length).toBeLessThan(100);
    expect(context.calls.find((call) => call.kind === "image")?.args[2]).toBeLessThanOrEqual(2);
    context.calls.length = 0;
    renderer.paint({ ...view, panX: -1_000_000_000, panY: -1_000_000_000 }, options);
    expect(context.calls.some((call) => call.kind === "image")).toBe(false);
    expect(context.calls.length).toBeLessThan(30);
  });

  test("defers zero backing sizes and rejects excessive allocations or invalid guides before drawing", () => {
    const { renderer, canvas, context } = setup(0, 0);
    renderer.setImage(image());
    renderer.paint(view, options);
    expect(context.calls).toHaveLength(0);
    canvas.width = 100;
    canvas.height = 90;
    for (const guide of [
      { ...options.guide, spacingX: 0 },
      { ...options.guide, spacingY: 2049 },
      { ...options.guide, offsetX: 0.5 },
      { ...options.guide, enabled: 1 },
    ]) {
      expect(() => renderer.paint(view, { ...options, guide } as RenderOptions)).toThrow();
    }
    expect(() => renderer.paint(view, { ...options, hover: { x: 0.5, y: 0 } })).toThrow();
    expect(() => renderer.paint({ ...view, panX: 0.5 }, options)).toThrow();
    expect(context.calls).toHaveLength(0);
    canvas.width = 1_000_000;
    expect(() => renderer.paint(view, options)).toThrow();
    canvas.width = 8192;
    canvas.height = 8192;
    expect(() => renderer.paint(view, options)).toThrow();
    expect(context.calls).toHaveLength(0);
  });

  test("rejects unsafe scaled extents even when the final panned edge happens to be safe", () => {
    const { renderer, context } = setup();
    renderer.setImage(image(16384, 1));
    expect(() =>
      renderer.paint(
        { zoom: 1024, panX: -Number.MAX_SAFE_INTEGER, panY: 0, devicePixelRatio: 1_000_000_000 },
        options,
      ),
    ).toThrow();
    expect(context.calls).toHaveLength(0);
  });
});
