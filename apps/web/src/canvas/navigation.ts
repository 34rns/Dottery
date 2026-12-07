import {
  nearestZoom,
  type Point,
  panView,
  pixelScale,
  stepZoom,
  type View,
  zoomAt,
} from "./view.js";

export type CanvasLayout = {
  width: number;
  height: number;
  cssWidth: number;
  cssHeight: number;
  offsetX: number;
  offsetY: number;
};

function finite(...values: number[]): void {
  if (
    values.some((value) => !Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)
  ) {
    throw new RangeError("Canvas geometry must be finite and safely representable");
  }
}

export function alignViewport(
  rect: { left: number; top: number; right: number; bottom: number },
  dpr: number,
): CanvasLayout | null {
  finite(rect.left, rect.top, rect.right, rect.bottom, dpr);
  if (dpr <= 0 || rect.right < rect.left || rect.bottom < rect.top) {
    throw new RangeError(
      "Expected positive device pixel ratio and nonnegative viewport dimensions",
    );
  }
  if (rect.right === rect.left || rect.bottom === rect.top) return null;
  let cssPeriod = 0;
  let devicePeriod = 0;
  // Chromium pixelated placement needs integer CSS origins AND extents. Recover common
  // rational DPRs from browser float32 noise; never silently approximate an arbitrary scale.
  for (let denominator = 1; denominator <= 64; denominator++) {
    const numerator = Math.round(dpr * denominator);
    if (
      numerator > 0 &&
      Number.isSafeInteger(numerator) &&
      Math.abs(numerator / denominator - dpr) <= 1e-7 * Math.max(1, dpr)
    ) {
      cssPeriod = denominator;
      devicePeriod = numerator;
      break;
    }
  }
  if (cssPeriod === 0)
    throw new RangeError(
      "Exact canvas placement is unavailable at this display scaling; use a standard display scale",
    );
  const left = Math.ceil(rect.left / cssPeriod);
  const top = Math.ceil(rect.top / cssPeriod);
  const columns = Math.floor(rect.right / cssPeriod) - left;
  const rows = Math.floor(rect.bottom / cssPeriod) - top;
  if (columns <= 0 || rows <= 0)
    throw new RangeError(
      "Canvas viewport is too small for exact pixel alignment; enlarge it or change display scaling",
    );
  const width = columns * devicePeriod;
  const height = rows * devicePeriod;
  const cssWidth = columns * cssPeriod;
  const cssHeight = rows * cssPeriod;
  finite(left * cssPeriod, top * cssPeriod, width, height, cssWidth, cssHeight);
  if (width > 16384 || height > 16384 || width * height > 16_777_216) {
    throw new RangeError(
      "Canvas viewport exceeds safe allocation bounds; reduce its size or display scaling",
    );
  }
  return {
    width,
    height,
    cssWidth,
    cssHeight,
    offsetX: left * cssPeriod - rect.left,
    offsetY: top * cssPeriod - rect.top,
  };
}

export function localPoint(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  width: number,
  height: number,
  dpr: number,
): Point {
  finite(clientX, clientY, rect.left, rect.top, rect.width, rect.height, width, height, dpr);
  if (rect.width <= 0 || rect.height <= 0 || width <= 0 || height <= 0 || dpr <= 0) {
    throw new RangeError("Defer pointer mapping until the canvas has positive dimensions");
  }
  return {
    x: ((clientX - rect.left) * width) / rect.width / dpr,
    y: ((clientY - rect.top) * height) / rect.height / dpr,
  };
}

export class PointerNavigation {
  private pointers = new Map<number, Point>();
  private anchor: { view: View; center: Point; distance: number } | null = null;

  get size(): number {
    return this.pointers.size;
  }

  has(id: number): boolean {
    return this.pointers.has(id);
  }

  private geometry(): { center: Point; distance: number } | null {
    const [a, b] = this.pointers.values();
    if (!a) return null;
    return b
      ? {
          center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
          distance: Math.hypot(b.x - a.x, b.y - a.y),
        }
      : { center: a, distance: 0 };
  }

  rebase(view: View): void {
    pixelScale(view);
    const geometry = this.geometry();
    this.anchor = geometry ? { ...geometry, view } : null;
  }

  start(id: number, point: Point, view: View): void {
    finite(id, point.x, point.y);
    this.pointers.set(id, point);
    this.rebase(view);
  }

  move(id: number, point: Point): View | null {
    if (!this.pointers.has(id)) return null;
    finite(point.x, point.y);
    this.pointers.set(id, point);
    const geometry = this.geometry();
    const anchor = this.anchor;
    if (!geometry || !anchor) return null;
    const { center, distance } = geometry;
    const base = anchor.view;
    if (this.pointers.size === 1 || anchor.distance === 0) {
      const next = panView(base, center.x - anchor.center.x, center.y - anchor.center.y);
      if (this.pointers.size > 1 && distance > 0) this.rebase(next);
      return next;
    }
    const zoom = nearestZoom(base.zoom * (distance / anchor.distance));
    const ratio = pixelScale({ ...base, zoom }) / pixelScale(base);
    // Quantize only once: simultaneous centroid pan/zoom stays within half a device pixel.
    const panX = Math.round(
      center.x * base.devicePixelRatio -
        (anchor.center.x * base.devicePixelRatio - base.panX) * ratio,
    );
    const panY = Math.round(
      center.y * base.devicePixelRatio -
        (anchor.center.y * base.devicePixelRatio - base.panY) * ratio,
    );
    const next = { ...base, zoom, panX: panX === 0 ? 0 : panX, panY: panY === 0 ? 0 : panY };
    pixelScale(next);
    return next;
  }

  end(id: number, view: View): void {
    if (this.pointers.delete(id)) this.rebase(view);
  }

  clear(): void {
    this.pointers.clear();
    this.anchor = null;
  }
}

export class NavigationDeltas {
  private x = 0;
  private y = 0;
  private zoom = 0;

  reset(): void {
    this.x = this.y = this.zoom = 0;
  }

  pan(view: View, dx: number, dy: number): View {
    finite(dx, dy);
    const x = this.x + dx * view.devicePixelRatio;
    const y = this.y + dy * view.devicePixelRatio;
    const next = panView(
      view,
      Math.round(x) / view.devicePixelRatio,
      Math.round(y) / view.devicePixelRatio,
    );
    this.x = x - Math.round(x);
    this.y = y - Math.round(y);
    return next;
  }

  wheel(
    view: View,
    event: {
      deltaX: number;
      deltaY: number;
      deltaMode: number;
      ctrlKey: boolean;
      shiftKey: boolean;
    },
    pageHeight: number,
    anchor: Point,
  ): View {
    finite(event.deltaX, event.deltaY, pageHeight, anchor.x, anchor.y);
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pageHeight : 1;
    const dx = event.deltaX * unit;
    const dy = event.deltaY * unit;
    // This is a documented delta heuristic, not hardware detection.
    const pans =
      event.shiftKey ||
      event.deltaX !== 0 ||
      (event.deltaMode === 0 && Math.abs(event.deltaY) < 40);
    if (!event.ctrlKey && pans) {
      this.zoom = 0;
      return event.shiftKey ? this.pan(view, -(dx || dy), 0) : this.pan(view, -dx, -dy);
    }
    this.x = this.y = 0;
    if (dy === 0) return view;
    if (!event.ctrlKey) {
      this.zoom = 0;
      return zoomAt(view, stepZoom(view.zoom, dy < 0 ? 1 : -1), anchor.x, anchor.y);
    }
    this.zoom -= dy;
    const steps = Math.trunc(this.zoom / 40);
    this.zoom -= steps * 40;
    let zoom = view.zoom;
    for (let i = 0; i < Math.min(20, Math.abs(steps)); i++)
      zoom = stepZoom(zoom, steps > 0 ? 1 : -1);
    if ((zoom === 1024 && this.zoom > 0) || (zoom === 1 && this.zoom < 0)) this.zoom = 0;
    return zoom === view.zoom ? view : zoomAt(view, zoom, anchor.x, anchor.y);
  }
}
