import type { RefImage, RGBA } from "@dottery/core";
import type { RasterImage } from "@dottery/core/formats";
import { type Point, pixelScale, type View } from "./view.js";

export type CanvasReference = { reference: RefImage; raster: RasterImage };
export type ReferenceTransform = Partial<Pick<RefImage, "x" | "y" | "scale">>;
export type ReferenceHandle = "move" | "scale";
type Size = Pick<RasterImage, "width" | "height">;
type Bounds = { left: number; top: number; right: number; bottom: number };
const TURNS = {
  0: [1, 0, 0, 1],
  90: [0, 1, -1, 0],
  180: [-1, 0, 0, -1],
  270: [0, -1, 1, 0],
} as const;

export function isVisibleReference({ reference }: CanvasReference): boolean {
  return reference.visible && reference.opacity > 0;
}

export function isCanvasReference(entry: CanvasReference): boolean {
  return isVisibleReference(entry) && entry.reference.placement !== "side";
}

export function sameReferenceDisplay(next: CanvasReference, previous: CanvasReference): boolean {
  const a = next.reference;
  const b = previous.reference;
  return (
    next.raster === previous.raster &&
    a.x === b.x &&
    a.y === b.y &&
    a.scale === b.scale &&
    a.rotation === b.rotation &&
    a.flipH === b.flipH &&
    a.flipV === b.flipV &&
    a.opacity === b.opacity &&
    a.placement === b.placement &&
    (a.tintMode ?? "none") === (b.tintMode ?? "none")
  );
}

function orientedSize({ reference, raster }: CanvasReference): Size {
  return reference.rotation === 90 || reference.rotation === 270
    ? { width: raster.height, height: raster.width }
    : raster;
}

export function referenceBounds(entry: CanvasReference, view: View, pixels: number): Bounds {
  const { width, height } = orientedSize(entry);
  const { x, y, scale } = entry.reference;
  const left = view.panX + x * pixels;
  const top = view.panY + y * pixels;
  // Round only the reference's fractional extent, in backing pixels. Sprite cells stay exact.
  return {
    left,
    top,
    right: left + Math.max(1, Math.round(width * scale * pixels)),
    bottom: top + Math.max(1, Math.round(height * scale * pixels)),
  };
}

export function referenceMatrix(reference: RefImage, bounds: Bounds) {
  const [a, b, c, d] = TURNS[reference.rotation];
  const horizontal = reference.flipH ? -1 : 1;
  const vertical = reference.flipV ? -1 : 1;
  // As in core resampling, flips act in display axes after the clockwise quarter turn.
  return [
    a * horizontal,
    b * vertical,
    c * horizontal,
    d * vertical,
    (a + c) * horizontal < 0 ? bounds.right : bounds.left,
    (b + d) * vertical < 0 ? bounds.bottom : bounds.top,
  ] as const;
}

export function referenceCompareEdge(
  compare: number | null | undefined,
  left: number,
  width: number,
): number | null {
  return compare == null || !Number.isFinite(compare)
    ? null
    : left + Math.round((width * Math.min(100, Math.max(0, compare))) / 100);
}

export function tintReference(
  tint: RefImage["tintMode"],
  r: number,
  g: number,
  b: number,
): [number, number, number] {
  if (tint === "grayscale") {
    const gray = Math.round((2126 * r + 7152 * g + 722 * b) / 10000);
    return [gray, gray, gray];
  }
  // Four evenly spaced levels per channel, with the original alpha preserved.
  if (tint === "posterize")
    return [Math.round(r / 85) * 85, Math.round(g / 85) * 85, Math.round(b / 85) * 85];
  return [r, g, b];
}

export function pickReference(
  entries: readonly CanvasReference[],
  view: View,
  size: Size,
  point: Point,
  compare: number | null | undefined,
): RGBA | null {
  const pixels = pixelScale(view);
  // Sample at the displayed device pixel's center, using the same bounds as drawImage.
  const x = Math.floor(point.x * view.devicePixelRatio) + 0.5;
  const y = Math.floor(point.y * view.devicePixelRatio) + 0.5;
  const edge = referenceCompareEdge(compare, view.panX, size.width * pixels);
  if (
    x < (edge ?? view.panX) ||
    x >= view.panX + size.width * pixels ||
    y < view.panY ||
    y >= view.panY + size.height * pixels
  )
    return null;
  const placements = edge === null ? ["above", "below"] : ["side", "above", "below"];
  for (const placement of placements) {
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      if (!entry || entry.reference.placement !== placement || !isVisibleReference(entry)) continue;
      const { reference, raster } = entry;
      const bounds = referenceBounds(entry, view, pixels);
      if (x < bounds.left || x >= bounds.right || y < bounds.top || y >= bounds.bottom) continue;
      const [a, b, c, d, originX, originY] = referenceMatrix(reference, bounds);
      const width = bounds.right - bounds.left;
      const height = bounds.bottom - bounds.top;
      const u = Math.floor(
        (((x - originX) * a + (y - originY) * b) * raster.width) / (a ? width : height),
      );
      const v = Math.floor(
        (((x - originX) * c + (y - originY) * d) * raster.height) / (d ? height : width),
      );
      const offset = (v * raster.width + u) * 4;
      const alpha = raster.data[offset + 3];
      if (!alpha) continue;
      const [r, g, bColor] = tintReference(
        reference.tintMode,
        raster.data[offset] ?? 0,
        raster.data[offset + 1] ?? 0,
        raster.data[offset + 2] ?? 0,
      );
      // Reference opacity is a view setting. Pick the source alpha without checker or art.
      return { r, g, b: bColor, a: alpha };
    }
  }
  return null;
}

function snap(value: number, targets: number[], distance: number): number {
  let nearest = value;
  for (const target of targets) {
    const difference = Math.abs(value - target);
    if (difference > distance) continue;
    nearest = target;
    distance = difference;
  }
  return nearest;
}

function movedOffset(
  start: number,
  delta: number,
  canvas: number,
  length: number,
  distance: number,
) {
  if (delta === 0) return start;
  const space = canvas - length;
  const offset = Math.round(
    snap(start + delta, [0, Math.round(space / 2), Math.round(space)], distance),
  );
  const limit = Number.MAX_SAFE_INTEGER;
  return Math.max(-limit, Math.min(limit, offset)) || 0;
}

export function transformReference(
  entry: CanvasReference,
  handle: ReferenceHandle,
  canvas: Size,
  delta: Point,
  snapDistance: number,
): ReferenceTransform | null {
  const { width, height } = orientedSize(entry);
  const { reference } = entry;
  if (handle === "move") {
    const x = movedOffset(
      reference.x,
      delta.x,
      canvas.width,
      width * reference.scale,
      snapDistance,
    );
    const y = movedOffset(
      reference.y,
      delta.y,
      canvas.height,
      height * reference.scale,
      snapDistance,
    );
    if (x === reference.x && y === reference.y) return null;
    return { ...(x !== reference.x ? { x } : {}), ...(y !== reference.y ? { y } : {}) };
  }
  const step = (delta.x * width + delta.y * height) / (width * width + height * height);
  if (step === 0) return null;
  const longSide = Math.max(width, height);
  const min = Math.min(reference.scale, 1 / longSide);
  const max = 2048;
  const raw = Math.min(max, Math.max(min, reference.scale + step));
  const edges = [
    ...[0, canvas.width / 2, canvas.width].map((edge) => (edge - reference.x) / width),
    ...[0, canvas.height / 2, canvas.height].map((edge) => (edge - reference.y) / height),
  ].filter((scale) => scale >= min && scale <= max);
  const scale = snap(raw, edges, snapDistance / longSide);
  return scale === reference.scale ? null : { scale };
}

export function nudgeReference(
  entry: CanvasReference,
  handle: ReferenceHandle,
  canvas: Size,
  direction: Point,
): ReferenceTransform | null {
  if (handle === "move") return transformReference(entry, handle, canvas, direction, 0);
  const { width, height } = orientedSize(entry);
  const amount = (direction.x - direction.y) / Math.max(width, height);
  return transformReference(entry, handle, canvas, { x: width * amount, y: height * amount }, 0);
}
