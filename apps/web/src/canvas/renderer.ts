import type { CanvasPin, RefImage } from "@dottery/core";
import type { RasterImage } from "@dottery/core/formats";
import type { SelectionMask } from "@dottery/core/selection";
import { type Symmetry, validateSymmetry } from "@dottery/core/symmetry";
import { selectionOutline } from "../selection/outline.js";
import { type DirtyRect, imageDirty, imageFollows, unionRect } from "./composite.js";
import {
  type CanvasReference,
  isCanvasReference,
  isVisibleReference,
  referenceBounds,
  referenceCompareEdge,
  referenceMatrix,
  sameReferenceDisplay,
  tintReference,
} from "./reference.js";
import { type GuideGrid, type Point, pixelScale, RULER_SIZE, type View } from "./view.js";

export type CanvasOverlay = {
  selection?: SelectionMask | null;
  symmetry?: Symmetry;
  pins?: readonly CanvasPin[];
  pinDraft?: DirtyRect | null;
};
export type CanvasColors = {
  pixelGridColor: string;
  guideColor: string;
  checkerLight: string;
  checkerDark: string;
};
const DEFAULT_COLORS: CanvasColors = {
  pixelGridColor: "rgba(227, 230, 237, 0.18)",
  guideColor: "#d7a477",
  checkerLight: "#3c414a",
  checkerDark: "#30343c",
};
export type RenderOptions = CanvasOverlay & {
  pixelGrid: boolean;
  guide: GuideGrid;
  hover: Point | null;
  antsPhase?: number;
  colors?: CanvasColors;
  references?: readonly CanvasReference[];
  referenceCompare?: number | null;
  backingReset?: boolean;
};
type Box = { left: number; top: number; right: number; bottom: number };
type Source = { canvas: HTMLCanvasElement; width: number; height: number; image: RasterImage };
type Tint = NonNullable<RefImage["tintMode"]>;
type ReferenceSource = {
  raster: RasterImage;
  tint: Tint;
  canvas: HTMLCanvasElement;
  pixels: number;
};
const BACKGROUND = "#17191d";
const MAX_SIDE = 16384;
const MAX_PIXELS = 16_777_216;
const MAX_REFERENCE_SOURCES = 16;

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas2D is unavailable; try reopening the canvas");
  return context;
}

function release(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

function validateImage(image: RasterImage): void {
  if (
    !image ||
    Object.getPrototypeOf(image) !== Object.prototype ||
    Object.keys(image).length !== 3 ||
    !Object.hasOwn(image, "width") ||
    !Object.hasOwn(image, "height") ||
    !Object.hasOwn(image, "data") ||
    !Number.isInteger(image.width) ||
    !Number.isInteger(image.height) ||
    image.width < 1 ||
    image.height < 1 ||
    image.width > MAX_SIDE ||
    image.height > MAX_SIDE ||
    image.width * image.height > MAX_PIXELS ||
    !(image.data instanceof Uint8ClampedArray) ||
    !(image.data.buffer instanceof ArrayBuffer) ||
    image.data.length !== image.width * image.height * 4
  )
    throw new RangeError("Expected a bounded raster with exact non-shared RGBA bytes");
}

function validateOptions(options: RenderOptions): void {
  const guide = options?.guide;
  if (
    typeof options?.pixelGrid !== "boolean" ||
    (options.antsPhase !== undefined && !Number.isSafeInteger(options.antsPhase)) ||
    !guide ||
    typeof guide.enabled !== "boolean" ||
    !Number.isInteger(guide.spacingX) ||
    guide.spacingX < 1 ||
    guide.spacingX > 2048 ||
    !Number.isInteger(guide.spacingY) ||
    guide.spacingY < 1 ||
    guide.spacingY > 2048 ||
    !Number.isSafeInteger(guide.offsetX) ||
    !Number.isSafeInteger(guide.offsetY) ||
    (options.hover !== null &&
      (!options.hover ||
        !Number.isSafeInteger(options.hover.x) ||
        !Number.isSafeInteger(options.hover.y)))
  )
    throw new RangeError("Expected integer guide spacing/offsets and a pixel hover coordinate");
  if (
    options.colors &&
    Object.values(options.colors).some(
      (color) =>
        typeof color !== "string" ||
        (!/^#[\da-f]{6}(?:[\da-f]{2})?$/iu.test(color) && color !== DEFAULT_COLORS.pixelGridColor),
    )
  )
    throw new RangeError("Expected hexadecimal canvas colors");
}

function clip(context: CanvasRenderingContext2D, box: Box): void {
  context.beginPath();
  context.rect(box.left, box.top, box.right - box.left, box.bottom - box.top);
  context.clip();
}

function fillClipped(
  context: CanvasRenderingContext2D,
  box: Box,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const left = Math.max(box.left, x);
  const top = Math.max(box.top, y);
  const right = Math.min(box.right, x + width);
  const bottom = Math.min(box.bottom, y + height);
  if (right > left && bottom > top) context.fillRect(left, top, right - left, bottom - top);
}

function lines(
  context: CanvasRenderingContext2D,
  box: Box,
  origin: number,
  scale: number,
  length: number,
  spacing: number,
  offset: number,
  vertical: boolean,
): void {
  const start = Math.max(0, Math.ceil(((vertical ? box.left : box.top) - origin) / scale));
  const end = Math.min(
    length,
    Math.floor(((vertical ? box.right : box.bottom) - 1 - origin) / scale),
  );
  // Reduce the offset first: even extreme signed offsets cannot cause a long scan.
  const residue = ((offset % spacing) + spacing) % spacing;
  const first = start + ((((residue - start) % spacing) + spacing) % spacing);
  for (let coordinate = first; coordinate <= end; coordinate += spacing) {
    const position = origin + coordinate * scale;
    if (vertical) context.fillRect(position, box.top, 1, box.bottom - box.top);
    else context.fillRect(box.left, position, box.right - box.left, 1);
  }
}

function niceStep(minimum: number): number {
  if (minimum <= 1) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(minimum));
  const fraction = minimum / magnitude;
  return magnitude * (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10);
}

function rulerAxis(
  context: CanvasRenderingContext2D,
  source: Source,
  view: View,
  width: number,
  height: number,
  inset: number,
  scale: number,
  horizontal: boolean,
): void {
  const box = horizontal
    ? { left: inset, top: 0, right: width, bottom: Math.min(inset, height) }
    : { left: 0, top: inset, right: Math.min(inset, width), bottom: height };
  if (box.right <= box.left || box.bottom <= box.top) return;
  const dpr = view.devicePixelRatio;
  const origin = horizontal ? view.panX : view.panY;
  const length = horizontal ? source.width : source.height;
  const span = horizontal ? width : height;
  const start = Math.max(0, Math.ceil((inset - origin) / scale));
  const end = Math.min(length, Math.floor((span - 1 - origin) / scale));
  const major = niceStep((48 * dpr) / scale);
  const minor = major >= 5 ? major / 5 : 1;
  context.save();
  clip(context, box);
  context.font = `${Math.max(1, Math.round(10 * dpr))}px "Segoe UI", sans-serif`;
  context.textBaseline = "alphabetic";
  context.textAlign = "left";
  for (let coordinate = Math.ceil(start / minor) * minor; coordinate <= end; coordinate += minor) {
    const position = origin + coordinate * scale;
    const isMajor = coordinate % major === 0;
    const size = Math.min(inset, Math.max(1, Math.round((isMajor ? 8 : 4) * dpr)));
    context.fillStyle = "#9aa3b2";
    if (horizontal) context.fillRect(position, inset - size, 1, size);
    else context.fillRect(inset - size, position, size, 1);
    if (!isMajor) continue;
    context.fillStyle = "#e3e6ed";
    if (horizontal) {
      context.fillText(String(coordinate), position + Math.round(3 * dpr), Math.round(10 * dpr));
    } else {
      context.save();
      context.translate(Math.round(10 * dpr), position - Math.round(3 * dpr));
      context.rotate(-Math.PI / 2);
      context.fillText(String(coordinate), 0, 0);
      context.restore();
    }
  }
  context.restore();
}

export function createCanvasRenderer(canvas: HTMLCanvasElement): {
  setImage(image: RasterImage | null, dirty?: DirtyRect | null): void;
  setPreview(image: RasterImage | null, dirty?: DirtyRect | null): void;
  paint(view: View, options: RenderOptions): void;
  isReferenceUnavailable(id: string): boolean;
  dispose(): void;
} {
  const context = context2d(canvas);
  let source: Source | null = null;
  let preview: Source | null = null;
  let checkerCanvas: HTMLCanvasElement | null = null;
  let checker: CanvasPattern | null = null;
  let checkerColors = "";
  let disposed = false;
  let pending: DirtyRect | null = null;
  let previewExtent: DirtyRect | null = null;
  let paintKey = "";
  let lastSelection: SelectionMask | null | undefined;
  let lastPins: RenderOptions["pins"];
  let lastPinDraft: RenderOptions["pinDraft"];
  let lastHover: Point | null = null;
  let lastReferences: CanvasReference[] = [];
  const referenceSources: ReferenceSource[] = [];
  let referencePixels = 0;
  const unavailableReferences = new Map<string, CanvasReference>();
  const outlines = new WeakMap<SelectionMask, ReturnType<typeof selectionOutline>>();

  function invalidate(rect: DirtyRect | null): void {
    pending =
      pending === null || rect === null
        ? null
        : pending.width === 0
          ? rect
          : unionRect(pending, rect);
  }

  function validateDirty(image: RasterImage, dirty: DirtyRect): void {
    if (
      ![dirty.x, dirty.y, dirty.width, dirty.height].every(Number.isSafeInteger) ||
      dirty.x < 0 ||
      dirty.y < 0 ||
      dirty.width < 1 ||
      dirty.height < 1 ||
      dirty.x + dirty.width > image.width ||
      dirty.y + dirty.height > image.height
    )
      throw new RangeError("Dirty rectangle must lie within the raster");
  }

  function update(old: Source, image: RasterImage, dirty: DirtyRect): Source {
    const target = context2d(old.canvas);
    const pixels = target.createImageData(dirty.width, dirty.height);
    for (let y = 0; y < dirty.height; y++)
      pixels.data.set(
        image.data.subarray(
          ((dirty.y + y) * image.width + dirty.x) * 4,
          ((dirty.y + y) * image.width + dirty.x + dirty.width) * 4,
        ),
        y * dirty.width * 4,
      );
    target.imageSmoothingEnabled = false;
    target.putImageData(pixels, dirty.x, dirty.y);
    return { ...old, image };
  }

  function paintOverlay(view: View, options: RenderOptions, box: Box, scale: number): void {
    const symmetry = options.symmetry && validateSymmetry(options.symmetry);
    if (symmetry && symmetry.mode !== "none") {
      const x2 =
        symmetry.mode === "radial"
          ? symmetry.centerX2
          : "axisX2" in symmetry
            ? symmetry.axisX2
            : undefined;
      const y2 =
        symmetry.mode === "radial"
          ? symmetry.centerY2
          : "axisY2" in symmetry
            ? symmetry.axisY2
            : undefined;
      context.fillStyle = (options.colors ?? DEFAULT_COLORS).guideColor;
      // Core axes pass through pixel centers; convert to pixel-edge display units, then round once.
      if (x2 !== undefined)
        fillClipped(
          context,
          box,
          Math.floor(view.panX + ((x2 + 1) * scale) / 2 + 0.5),
          box.top,
          1,
          box.bottom - box.top,
        );
      if (y2 !== undefined)
        fillClipped(
          context,
          box,
          box.left,
          Math.floor(view.panY + ((y2 + 1) * scale) / 2 + 0.5),
          box.right - box.left,
          1,
        );
    }
    const mask = options.selection;
    if (!mask) return;
    let outline = outlines.get(mask);
    if (!outline) {
      outline = selectionOutline(mask);
      outlines.set(mask, outline);
    }
    if (mask.width !== source?.width || mask.height !== source.height) return;
    const phase = Math.floor(options.antsPhase ?? 0) % 8;
    const dash = (x: number, y: number, length: number, vertical: boolean) => {
      const start = Math.max(vertical ? box.top : box.left, vertical ? y : x);
      const end = Math.min(vertical ? box.bottom : box.right, (vertical ? y : x) + length);
      for (let at = start; at < end; ) {
        const position = (((at + phase) % 8) + 8) % 8;
        const count = Math.min(end - at, (position < 4 ? 4 : 8) - position);
        context.fillStyle = position < 4 ? "#ffffff" : "#000000";
        fillClipped(
          context,
          box,
          vertical ? x : at,
          vertical ? at : y,
          vertical ? 1 : count,
          vertical ? count : 1,
        );
        at += count;
      }
    };
    const left = Math.max(0, Math.floor((box.left - view.panX) / scale));
    const top = Math.max(0, Math.floor((box.top - view.panY) / scale));
    const right = Math.min(mask.width, Math.ceil((box.right - view.panX) / scale));
    const bottom = Math.min(mask.height, Math.ceil((box.bottom - view.panY) / scale));
    for (let y = top; y < bottom; y++)
      for (let x = left; x < right; x++) {
        const edges = outline.data[y * mask.width + x] as number;
        const dx = view.panX + x * scale,
          dy = view.panY + y * scale;
        if (edges & 1) dash(dx, dy, scale, false);
        if (edges & 2) dash(dx + scale - 1, dy, scale, true);
        if (edges & 4) dash(dx, dy + scale - 1, scale, false);
        if (edges & 8) dash(dx, dy, scale, true);
      }
  }

  function paintPins(view: View, options: RenderOptions, box: Box, scale: number): void {
    const mark = (region: DirtyRect, color: string, draft: boolean) => {
      const x = view.panX + region.x * scale;
      const y = view.panY + region.y * scale;
      const width = region.width * scale;
      const height = region.height * scale;
      const edge = Math.min(scale, Math.max(1, Math.round(view.devicePixelRatio)));
      if (draft) {
        context.fillStyle = "#efbf8240";
        fillClipped(context, box, x, y, width, height);
      }
      context.fillStyle = color;
      fillClipped(context, box, x, y, width, edge);
      fillClipped(context, box, x, y + height - edge, width, edge);
      fillClipped(context, box, x, y, edge, height);
      fillClipped(context, box, x + width - edge, y, edge, height);
      const notch = Math.min(scale, Math.round(5 * view.devicePixelRatio));
      fillClipped(context, box, x, y, notch, notch);
    };
    for (const pin of options.pins ?? []) mark(pin, pin.resolved ? "#a3b5af" : "#efbf82", false);
    if (options.pinDraft) mark(options.pinDraft, "#efbf82", true);
  }

  function assertActive(): void {
    if (disposed) throw new Error("Canvas renderer has been disposed");
  }

  function screenChecker(colors: CanvasColors): CanvasPattern {
    const key = `${colors.checkerDark}/${colors.checkerLight}`;
    if (checker && checkerColors === key) return checker;
    const tile = canvas.ownerDocument.createElement("canvas");
    try {
      tile.width = 16;
      tile.height = 16;
      const tileContext = context2d(tile);
      tileContext.imageSmoothingEnabled = false;
      tileContext.fillStyle = colors.checkerDark;
      tileContext.fillRect(0, 0, 16, 16);
      tileContext.fillStyle = colors.checkerLight;
      tileContext.fillRect(0, 0, 8, 8);
      tileContext.fillRect(8, 8, 8, 8);
      const pattern = context.createPattern(tile, "repeat");
      if (!pattern) throw new Error("Could not allocate canvas checker; try a smaller viewport");
      if (checkerCanvas) release(checkerCanvas);
      checkerCanvas = tile;
      checker = pattern;
      checkerColors = key;
      return pattern;
    } catch (error) {
      release(tile);
      throw error;
    }
  }

  function upload(image: RasterImage, tint: Tint = "none"): Source {
    const next = canvas.ownerDocument.createElement("canvas");
    try {
      next.width = image.width;
      next.height = image.height;
      const nextContext = context2d(next);
      nextContext.imageSmoothingEnabled = false;
      // createImageData owns the bytes, including hidden RGB and nonzero byte offsets.
      const pixels = nextContext.createImageData(image.width, image.height);
      pixels.data.set(image.data);
      if (tint !== "none") {
        const data = pixels.data;
        for (let offset = 0; offset < data.length; offset += 4) {
          const [r, g, b] = tintReference(
            tint,
            data[offset] as number,
            data[offset + 1] as number,
            data[offset + 2] as number,
          );
          data[offset] = r;
          data[offset + 1] = g;
          data[offset + 2] = b;
        }
      }
      nextContext.putImageData(pixels, 0, 0);
    } catch (error) {
      release(next);
      throw error;
    }
    return { canvas: next, width: image.width, height: image.height, image };
  }

  function referenceSource({ reference, raster }: CanvasReference): HTMLCanvasElement {
    const tint = reference.tintMode ?? "none";
    const index = referenceSources.findIndex(
      (source) => source.raster === raster && source.tint === tint,
    );
    if (index >= 0) {
      const [cached] = referenceSources.splice(index, 1);
      if (cached) {
        referenceSources.push(cached);
        return cached.canvas;
      }
    }
    validateImage(raster);
    const pixels = raster.width * raster.height;
    // Reserve room before allocation. All tint variants share one 64 MiB RGBA pixel budget.
    while (
      referenceSources.length >= MAX_REFERENCE_SOURCES ||
      referencePixels + pixels > MAX_PIXELS
    )
      releaseReferenceSource(0);
    const native = upload(raster, tint).canvas;
    referenceSources.push({ raster, tint, canvas: native, pixels });
    referencePixels += pixels;
    return native;
  }

  function releaseReferenceSource(index: number): void {
    const [cached] = referenceSources.splice(index, 1);
    if (!cached) return;
    referencePixels -= cached.pixels;
    release(cached.canvas);
  }

  function releaseUnusedReferenceSources(references: readonly CanvasReference[]): void {
    for (let index = referenceSources.length - 1; index >= 0; index--) {
      const cached = referenceSources[index];
      if (
        cached &&
        !references.some(
          (entry) =>
            entry.raster === cached.raster && (entry.reference.tintMode ?? "none") === cached.tint,
        )
      )
        releaseReferenceSource(index);
    }
  }

  function paintReferences(
    references: readonly CanvasReference[],
    placement: RefImage["placement"],
    box: Box,
    view: View,
    scale: number,
  ): void {
    if (references.length === 0 || box.right <= box.left || box.bottom <= box.top) return;
    context.save();
    try {
      clip(context, box);
      for (const entry of references) {
        if (
          entry.reference.placement !== placement ||
          unavailableReferences.has(entry.reference.id)
        )
          continue;
        const bounds = referenceBounds(entry, view, scale);
        if (
          bounds.right <= box.left ||
          bounds.left >= box.right ||
          bounds.bottom <= box.top ||
          bounds.top >= box.bottom
        )
          continue;
        try {
          const native = referenceSource(entry);
          const [a, b, c, d, x, y] = referenceMatrix(entry.reference, bounds);
          const width = bounds.right - bounds.left;
          const height = bounds.bottom - bounds.top;
          context.setTransform(a, b, c, d, x, y);
          context.globalAlpha = entry.reference.opacity / 100;
          // Keep the same image-to-device mapping through both full and dirty clips.
          context.drawImage(native, 0, 0, a ? width : height, d ? height : width);
        } catch {
          // A native failure for one reference must not retire the artwork viewport.
          unavailableReferences.set(entry.reference.id, entry);
        }
      }
    } finally {
      context.restore();
    }
  }

  function paintArt(target: Source, box: Box, view: View, scale: number, split: boolean): void {
    if (box.right <= box.left) return;
    const sx = Math.max(0, Math.floor((box.left - view.panX) / scale));
    const sy = Math.max(0, Math.floor((box.top - view.panY) / scale));
    const sw = Math.min(target.width, Math.ceil((box.right - view.panX) / scale)) - sx;
    const sh = Math.min(target.height, Math.ceil((box.bottom - view.panY) / scale)) - sy;
    if (split) context.save();
    try {
      if (split) clip(context, box);
      context.drawImage(
        target.canvas,
        sx,
        sy,
        sw,
        sh,
        view.panX + sx * scale,
        view.panY + sy * scale,
        sw * scale,
        sh * scale,
      );
    } finally {
      if (split) context.restore();
    }
  }

  function clearPreview(): void {
    if (preview) invalidate(previewExtent);
    if (preview) release(preview.canvas);
    preview = null;
    previewExtent = null;
  }

  const renderer: ReturnType<typeof createCanvasRenderer> = {
    setImage(image, dirty) {
      assertActive();
      if (image === source?.image) return;
      if (image === null) {
        if (source) release(source.canvas);
        source = null;
        clearPreview();
        pending = null;
        return;
      }
      validateImage(image);
      if (dirty) validateDirty(image, dirty);
      const partial =
        dirty &&
        source &&
        source.width === image.width &&
        source.height === image.height &&
        imageFollows(image, source.image);
      invalidate(partial ? dirty : null);
      const next = partial && source ? update(source, image, dirty) : upload(image);
      if (source && !partial) release(source.canvas);
      source = next;
      clearPreview();
      invalidate(partial ? dirty : null);
    },

    setPreview(image, dirty) {
      assertActive();
      if (image === preview?.image) return;
      if (image === null) {
        clearPreview();
        return;
      }
      validateImage(image);
      if (!source || image.width !== source.width || image.height !== source.height) {
        throw new RangeError("Preview must match the committed sprite dimensions");
      }
      const requested = dirty === undefined ? (imageDirty(image) ?? null) : dirty;
      if (requested) validateDirty(image, requested);
      const area = preview && !imageFollows(image, preview.image) ? null : requested;
      const next = area && preview ? update(preview, image, area) : upload(image);
      if (preview && !area) release(preview.canvas);
      previewExtent = preview
        ? previewExtent && area
          ? unionRect(previewExtent, area)
          : null
        : area;
      preview = next;
      invalidate(area);
    },

    paint(view, options) {
      assertActive();
      const scale = pixelScale(view);
      validateOptions(options);
      const colors = options.colors ?? DEFAULT_COLORS;
      const { width, height } = canvas;
      const inset = Math.round(RULER_SIZE * view.devicePixelRatio);
      if (
        !Number.isSafeInteger(width) ||
        !Number.isSafeInteger(height) ||
        width < 0 ||
        height < 0 ||
        width > MAX_SIDE ||
        height > MAX_SIDE ||
        width * height > MAX_PIXELS ||
        !Number.isSafeInteger(inset)
      ) {
        throw new RangeError("Canvas viewport exceeds safe allocation bounds; reduce its size");
      }
      if (width === 0 || height === 0) return;
      const compareEdge = source
        ? referenceCompareEdge(options.referenceCompare, view.panX, source.width * scale)
        : null;
      const references = source
        ? (options.references?.filter(
            compareEdge === null ? isCanvasReference : isVisibleReference,
          ) ?? [])
        : [];
      const referencesChanged =
        references.length !== lastReferences.length ||
        references.some((entry, index) => {
          const previous = lastReferences[index];
          return (
            !previous ||
            entry.reference.id !== previous.reference.id ||
            !sameReferenceDisplay(entry, previous)
          );
        });
      if (referencesChanged) {
        releaseUnusedReferenceSources(references);
        for (const [id, previous] of unavailableReferences) {
          if (
            !references.some(
              (entry) => entry.reference.id === id && sameReferenceDisplay(entry, previous),
            )
          )
            unavailableReferences.delete(id);
        }
        lastReferences = references;
      }
      const failures = unavailableReferences.size;
      const split = references.length > failures ? compareEdge : null;
      const key = JSON.stringify([
        width,
        height,
        view,
        options.pixelGrid,
        options.guide,
        colors,
        options.symmetry,
        options.selection ? (options.antsPhase ?? 0) : 0,
        split,
      ]);
      const full =
        pending === null ||
        options.backingReset ||
        key !== paintKey ||
        options.selection !== lastSelection ||
        options.pins !== lastPins ||
        options.pinDraft !== lastPinDraft ||
        referencesChanged;
      let area = pending;
      if (!full && (lastHover?.x !== options.hover?.x || lastHover?.y !== options.hover?.y)) {
        for (const point of [lastHover, options.hover])
          if (
            point &&
            source &&
            point.x >= 0 &&
            point.y >= 0 &&
            point.x < source.width &&
            point.y < source.height
          ) {
            const cell = { ...point, width: 1, height: 1 };
            area = area && area.width > 0 ? unionRect(area, cell) : cell;
          }
      }
      if (!full && (!area || area.width === 0 || area.height === 0)) return;
      const right = source ? view.panX + source.width * scale : 0;
      const bottom = source ? view.panY + source.height * scale : 0;
      if (
        !Number.isSafeInteger(right) ||
        !Number.isSafeInteger(bottom) ||
        (source &&
          (!Number.isSafeInteger(source.width * scale) ||
            !Number.isSafeInteger(source.height * scale)))
      ) {
        throw new RangeError("Scaled raster geometry exceeds safe integer bounds");
      }
      // The wrapper supplies one displayed device pixel per backing pixel; never CSS-scale here.
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.imageSmoothingEnabled = false;
      context.globalAlpha = 1;
      context.globalCompositeOperation = "source-over";
      if (full) {
        context.fillStyle = BACKGROUND;
        context.fillRect(0, 0, width, height);
      }
      const box = {
        left: Math.max(inset, view.panX, full || !area ? -Infinity : view.panX + area.x * scale),
        top: Math.max(inset, view.panY, full || !area ? -Infinity : view.panY + area.y * scale),
        right: Math.min(
          width,
          right,
          full || !area ? Infinity : view.panX + (area.x + area.width) * scale,
        ),
        bottom: Math.min(
          height,
          bottom,
          full || !area ? Infinity : view.panY + (area.y + area.height) * scale,
        ),
      };
      if (source && box.right > box.left && box.bottom > box.top) {
        context.save();
        try {
          clip(context, box);
          if (!full && (colors.checkerLight.length === 9 || colors.checkerDark.length === 9)) {
            context.fillStyle = BACKGROUND;
            context.fillRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
          }
          context.fillStyle = screenChecker(colors);
          context.fillRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
          if (split === null) {
            paintReferences(references, "below", box, view, scale);
            paintArt(preview ?? source, box, view, scale, false);
            paintReferences(references, "above", box, view, scale);
          } else {
            const art = { ...box, right: Math.min(box.right, split) };
            const reference = { ...box, left: Math.max(box.left, split) };
            paintArt(preview ?? source, art, view, scale, art.right < box.right);
            paintReferences(references, "below", reference, view, scale);
            paintReferences(references, "above", reference, view, scale);
            paintReferences(references, "side", reference, view, scale);
          }
          if (options.pixelGrid && view.zoom >= 6) {
            context.fillStyle = colors.pixelGridColor;
            lines(context, box, view.panX, scale, source.width, 1, 0, true);
            lines(context, box, view.panY, scale, source.height, 1, 0, false);
          }
          const guide = options.guide;
          if (guide.enabled) {
            context.fillStyle = colors.guideColor;
            lines(
              context,
              box,
              view.panX,
              scale,
              source.width,
              guide.spacingX,
              guide.offsetX,
              true,
            );
            lines(
              context,
              box,
              view.panY,
              scale,
              source.height,
              guide.spacingY,
              guide.offsetY,
              false,
            );
          }
          const hover = options.hover;
          paintOverlay(view, options, box, scale);
          paintPins(view, options, box, scale);
          if (
            hover &&
            hover.x >= 0 &&
            hover.y >= 0 &&
            hover.x < source.width &&
            hover.y < source.height
          ) {
            context.fillStyle = "#e3e6ed";
            const x = view.panX + hover.x * scale;
            const y = view.panY + hover.y * scale;
            fillClipped(context, box, x, y, scale, 1);
            fillClipped(context, box, x, y + scale - 1, scale, 1);
            fillClipped(context, box, x, y, 1, scale);
            fillClipped(context, box, x + scale - 1, y, 1, scale);
          }
        } finally {
          context.restore();
        }
      }
      if (
        unavailableReferences.size > failures &&
        (!full || (split !== null && references.length === unavailableReferences.size))
      ) {
        // Remove pixels left from earlier paints, or restore both artwork halves if all refs failed.
        invalidate(null);
        renderer.paint(view, options);
        return;
      }
      paintKey = key;
      lastSelection = options.selection;
      lastPins = options.pins;
      lastPinDraft = options.pinDraft;
      lastHover = options.hover ? { ...options.hover } : null;
      pending = { x: 0, y: 0, width: 0, height: 0 };
      if (!full) return;
      context.fillStyle = "#24272d";
      if (inset > 0) {
        context.fillRect(0, 0, width, Math.min(inset, height));
        if (height > inset) context.fillRect(0, inset, Math.min(inset, width), height - inset);
        context.fillStyle = "#3a3f49";
        if (inset <= height) context.fillRect(0, inset - 1, width, 1);
        if (inset <= width) context.fillRect(inset - 1, 0, 1, height);
      }
      if (source) {
        rulerAxis(context, source, view, width, height, inset, scale, true);
        rulerAxis(context, source, view, width, height, inset, scale, false);
      }
    },

    isReferenceUnavailable(id) {
      return unavailableReferences.has(id);
    },

    dispose() {
      if (disposed) return;
      if (source) release(source.canvas);
      clearPreview();
      releaseUnusedReferenceSources([]);
      unavailableReferences.clear();
      lastReferences = [];
      if (checkerCanvas) release(checkerCanvas);
      source = null;
      checkerCanvas = null;
      checker = null;
      disposed = true;
    },
  };
  return renderer;
}
