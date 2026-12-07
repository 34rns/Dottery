export type Point = { x: number; y: number };
// Pointer/screen coordinates and pan deltas are CSS-local; panX/panY are device pixels.
export type View = { zoom: number; panX: number; panY: number; devicePixelRatio: number };
export type GuideGrid = {
  enabled: boolean;
  spacingX: number;
  spacingY: number;
  offsetX: number;
  offsetY: number;
};

export const ZOOM_LEVELS: readonly number[] = Object.freeze([
  1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024,
]);
export const RULER_SIZE = 20;

function finite(value: number): number {
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) {
    throw new RangeError("Camera geometry must be finite and safely representable");
  }
  return value === 0 ? 0 : value;
}

// All camera quantization uses Math.round (ties toward +infinity), without -0.
function round(value: number): number {
  return finite(Math.round(finite(value)));
}

function checkZoom(zoom: number): void {
  if (!Number.isInteger(zoom) || zoom < 1 || zoom > 1024) {
    throw new RangeError("Zoom must be an integer from 1 to 1024");
  }
}

function checkDpr(dpr: number): void {
  if (finite(dpr) <= 0) throw new RangeError("Device pixel ratio must be positive");
}

export function pixelScale(view: View): number {
  checkZoom(view.zoom);
  checkDpr(view.devicePixelRatio);
  if (!Number.isSafeInteger(view.panX) || !Number.isSafeInteger(view.panY)) {
    throw new RangeError("Camera origin must use safe integer device pixels");
  }
  return Math.max(1, round(view.zoom * view.devicePixelRatio));
}

export function screenToPixel(screenX: number, screenY: number, view: View): Point {
  const scale = pixelScale(view);
  const x = finite(finite(screenX) * view.devicePixelRatio);
  const y = finite(finite(screenY) * view.devicePixelRatio);
  function coordinate(device: number, origin: number): number {
    const value = finite(device - origin) / scale;
    const boundary = Math.round(value);
    // Allow four relative epsilon units for inverse reconstruction, capped at 1e-7 device pixels.
    const tolerance = Math.min(
      1e-7,
      4 * Number.EPSILON * Math.max(1, Math.abs(device), Math.abs(origin)),
    );
    return finite(Math.floor(Math.abs(value - boundary) * scale <= tolerance ? boundary : value));
  }
  return {
    x: coordinate(x, view.panX),
    y: coordinate(y, view.panY),
  };
}

export function pixelToScreen(pixelX: number, pixelY: number, view: View): Point {
  const scale = pixelScale(view);
  const x = finite(finite(pixelX) * scale);
  const y = finite(finite(pixelY) * scale);
  return {
    x: finite(finite(view.panX + x) / view.devicePixelRatio),
    y: finite(finite(view.panY + y) / view.devicePixelRatio),
  };
}

export function zoomAt(view: View, zoom: number, screenX: number, screenY: number): View {
  const oldScale = pixelScale(view);
  const next = { ...view, zoom };
  const scale = pixelScale(next);
  const x = finite(finite(screenX) * view.devicePixelRatio);
  const y = finite(finite(screenY) * view.devicePixelRatio);
  const pixelX = finite(x - view.panX) / oldScale;
  const pixelY = finite(y - view.panY) / oldScale;
  return {
    ...next,
    panX: round(x - finite(pixelX * scale)),
    panY: round(y - finite(pixelY * scale)),
  };
}

export function panView(view: View, deltaX: number, deltaY: number): View {
  pixelScale(view);
  return {
    ...view,
    panX: round(view.panX + finite(finite(deltaX) * view.devicePixelRatio)),
    panY: round(view.panY + finite(finite(deltaY) * view.devicePixelRatio)),
  };
}

function viewport(width: number, height: number, dpr: number) {
  checkDpr(dpr);
  if (finite(width) <= 0 || finite(height) <= 0) {
    throw new RangeError("Defer camera layout until the viewport has positive dimensions");
  }
  const inset = round(RULER_SIZE * dpr);
  return {
    inset,
    width: Math.max(0, round(width * dpr) - inset),
    height: Math.max(0, round(height * dpr) - inset),
  };
}

export function fitView(
  imageWidth: number,
  imageHeight: number,
  width: number,
  height: number,
  dpr: number,
): View {
  if (
    !Number.isInteger(imageWidth) ||
    !Number.isInteger(imageHeight) ||
    imageWidth < 1 ||
    imageHeight < 1 ||
    imageWidth > 16384 ||
    imageHeight > 16384 ||
    imageWidth * imageHeight > 16_777_216
  )
    throw new RangeError("Expected bounded positive integer raster dimensions");
  const content = viewport(width, height, dpr);
  let low = 1;
  let high = 1024;
  // Rounded physical scale is monotone, so at most ten probes find the true fit.
  while (low < high) {
    const zoom = Math.ceil((low + high) / 2);
    const scale = Math.max(1, round(zoom * dpr));
    if (
      finite(imageWidth * scale) <= content.width &&
      finite(imageHeight * scale) <= content.height
    ) {
      low = zoom;
    } else high = zoom - 1;
  }
  const scale = Math.max(1, round(low * dpr));
  return {
    zoom: low,
    panX: round(content.inset + (content.width - finite(imageWidth * scale)) / 2),
    panY: round(content.inset + (content.height - finite(imageHeight * scale)) / 2),
    devicePixelRatio: dpr,
  };
}

export function resizeView(
  view: View,
  oldWidth: number,
  oldHeight: number,
  width: number,
  height: number,
  dpr: number,
): View {
  const oldScale = pixelScale(view);
  const old = viewport(oldWidth, oldHeight, view.devicePixelRatio);
  const next = viewport(width, height, dpr);
  const scale = pixelScale({ ...view, devicePixelRatio: dpr });
  const x = finite(old.inset + old.width / 2 - view.panX) / oldScale;
  const y = finite(old.inset + old.height / 2 - view.panY) / oldScale;
  return {
    zoom: view.zoom,
    panX: round(next.inset + next.width / 2 - finite(x * scale)),
    panY: round(next.inset + next.height / 2 - finite(y * scale)),
    devicePixelRatio: dpr,
  };
}

export function stepZoom(zoom: number, direction: -1 | 1): number {
  checkZoom(zoom);
  if (direction === 1) return ZOOM_LEVELS.find((level) => level > zoom) ?? 1024;
  if (direction === -1) {
    for (let i = ZOOM_LEVELS.length - 1; i >= 0; i--) {
      const level = ZOOM_LEVELS[i];
      if (level !== undefined && level < zoom) return level;
    }
    return 1;
  }
  throw new RangeError("Zoom direction must be -1 or 1");
}

export function nearestZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) throw new RangeError("Desired zoom must be finite");
  return Math.round(Math.max(1, Math.min(1024, zoom)));
}
