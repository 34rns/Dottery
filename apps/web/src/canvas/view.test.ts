import { describe, expect, test } from "vitest";
import {
  fitView,
  nearestZoom,
  panView,
  pixelScale,
  pixelToScreen,
  RULER_SIZE,
  resizeView,
  screenToPixel,
  stepZoom,
  type View,
  ZOOM_LEVELS,
  zoomAt,
} from "./view.js";

const dprs = [1, 1.25, 1.5, 2, 3];
const camera: View = { zoom: 6, panX: -13, panY: 27, devicePixelRatio: 1.25 };

describe("device-pixel camera coordinates", () => {
  test.each(dprs)("maps every zoom stop exactly at DPR %s", (devicePixelRatio) => {
    for (const zoom of ZOOM_LEVELS) {
      const view = { zoom, panX: -13, panY: 27, devicePixelRatio };
      const scale = Math.max(1, Math.round(zoom * devicePixelRatio));
      expect(pixelScale(view)).toBe(scale);
      for (const [x, y] of [
        [-71, -3],
        [-1, 0],
        [0, 0],
        [1, 4],
        [16383, 16383],
      ]) {
        const screen = pixelToScreen(x ?? 0, y ?? 0, view);
        expect(screen).toEqual({
          x: (-13 + (x ?? 0) * scale) / devicePixelRatio,
          y: (27 + (y ?? 0) * scale) / devicePixelRatio,
        });
        expect(screenToPixel(screen.x, screen.y, view)).toEqual({ x, y });
        expect(
          screenToPixel(
            screen.x + (scale * 0.99) / devicePixelRatio,
            screen.y + (scale * 0.99) / devicePixelRatio,
            view,
          ),
        ).toEqual({ x, y });
      }
    }
  });

  test("uses floor on either side of negative and exact pixel edges", () => {
    const view = { zoom: 3, panX: -5, panY: -5, devicePixelRatio: 1 };
    expect(screenToPixel(-5.001, -2.001, view)).toEqual({ x: -1, y: 0 });
    expect(screenToPixel(-5, -2, view)).toEqual({ x: 0, y: 1 });
    expect(screenToPixel(-2, 1, view)).toEqual({ x: 1, y: 2 });
    expect(Object.is(screenToPixel(-5, -5, view).x, -0)).toBe(false);
  });

  test("reconstructs the exact DPR 1.75 edge instead of selecting its preceding pixel", () => {
    const view = { zoom: 16, panX: 31, panY: 31, devicePixelRatio: 1.75 };
    const edge = pixelToScreen(3, 3, view);
    expect(edge.x * 1.75).toBe(114.99999999999999);
    expect(screenToPixel(edge.x, edge.y, view)).toEqual({ x: 3, y: 3 });
    expect(screenToPixel(edge.x - 1e-9, edge.y - 1e-9, view)).toEqual({ x: 2, y: 2 });
  });

  test.each([1.1, 1.2, 1.75, 2.2])(
    "stabilizes inverse boundaries without rounding nearby input at DPR %s",
    (dpr) => {
      for (const zoom of [1, 6, 16, 1024]) {
        const view = { zoom, panX: 31, panY: -31, devicePixelRatio: dpr };
        for (const pixel of [-16384, -3, 0, 3, 16384]) {
          const edge = pixelToScreen(pixel, pixel, view);
          expect(screenToPixel(edge.x, edge.y, view)).toEqual({ x: pixel, y: pixel });
          expect(screenToPixel(edge.x - 1e-6 / dpr, edge.y - 1e-6 / dpr, view)).toEqual({
            x: pixel - 1,
            y: pixel - 1,
          });
        }
      }
    },
  );

  test("pan quantizes the final device origin with ties toward positive infinity", () => {
    const view = { zoom: 1, panX: -1, panY: 0, devicePixelRatio: 1.25 };
    expect(panView(view, 0.4, -0.4)).toEqual({ ...view, panX: 0, panY: 0 });
    expect(panView(view, -0.4, 0.4)).toEqual({ ...view, panX: -1, panY: 1 });
    expect(Object.is(panView(view, 0.4, -0.4).panX, -0)).toBe(false);
    expect(view.panX).toBe(-1);
  });
});

describe("integer zoom", () => {
  test("wheel steps visit every stop and step strictly from arbitrary fitted integers", () => {
    const expected = [
      1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024,
    ];
    expect(ZOOM_LEVELS).toEqual(expected);
    for (let i = 0; i < expected.length; i++) {
      const zoom = expected[i] ?? 1;
      expect(stepZoom(zoom, 1)).toBe(expected[Math.min(i + 1, expected.length - 1)]);
      expect(stepZoom(zoom, -1)).toBe(expected[Math.max(i - 1, 0)]);
    }
    expect(stepZoom(7, 1)).toBe(8);
    expect(stepZoom(7, -1)).toBe(6);
    expect(stepZoom(1023, 1)).toBe(1024);
  });

  test.each([
    [7, 7],
    [7.49, 7],
    [7.5, 8],
    [5.5, 6],
    [-0.5, 1],
    [0, 1],
    [-1000, 1],
    [1024.5, 1024],
    [1e300, 1024],
  ])("pinch rounds %s to the nearest clamped integer %s, not a preset", (input, expected) => {
    expect(nearestZoom(input)).toBe(expected);
  });

  test.each(dprs)("cursor anchor moves at most half a device pixel at DPR %s", (dpr) => {
    const view = { ...camera, devicePixelRatio: dpr };
    for (const zoom of ZOOM_LEVELS) {
      for (const point of [
        { x: -100.5, y: 0 },
        { x: 73.25, y: 51.75 },
      ]) {
        const beforeX = (point.x * dpr - view.panX) / pixelScale(view);
        const beforeY = (point.y * dpr - view.panY) / pixelScale(view);
        const next = zoomAt(view, zoom, point.x, point.y);
        expect(Number.isInteger(next.panX) && Number.isInteger(next.panY)).toBe(true);
        expect(
          Math.abs(next.panX + beforeX * pixelScale(next) - point.x * dpr),
        ).toBeLessThanOrEqual(0.500000001);
        expect(
          Math.abs(next.panY + beforeY * pixelScale(next) - point.y * dpr),
        ).toBeLessThanOrEqual(0.500000001);
      }
    }
  });

  test("normalizes a negative-zero anchored origin", () => {
    const result = zoomAt({ zoom: 1, panX: 0, panY: 0, devicePixelRatio: 1 }, 2, 0.5, 0.5);
    expect(result).toEqual({ zoom: 2, panX: 0, panY: 0, devicePixelRatio: 1 });
    expect(Object.is(result.panX, -0)).toBe(false);
  });
});

describe("fit and resize inside the always-on ruler inset", () => {
  test("fits an arbitrary integer instead of rounding down to a wheel stop", () => {
    expect(RULER_SIZE).toBe(20);
    expect(fitView(10, 10, 91, 93, 1)).toEqual({
      zoom: 7,
      panX: 21,
      panY: 22,
      devicePixelRatio: 1,
    });
    expect(fitView(8, 8, 28, 28, 1)).toEqual({
      zoom: 1,
      panX: 20,
      panY: 20,
      devicePixelRatio: 1,
    });
  });

  test("accounts for physical scale rounding when finding the largest fitting integer", () => {
    expect(fitView(10, 10, 68, 68, 1.25)).toEqual({
      zoom: 5,
      panX: 25,
      panY: 25,
      devicePixelRatio: 1.25,
    });
  });

  test.each(dprs)("maximizes fit with odd viewport dimensions at DPR %s", (dpr) => {
    for (const [width, height] of [
      [101, 83],
      [657, 431],
      [31, 27],
    ]) {
      const w = width ?? 1;
      const h = height ?? 1;
      const view = fitView(13, 9, w, h, dpr);
      const inset = Math.round(20 * dpr);
      const availableX = Math.max(0, Math.round(w * dpr) - inset);
      const availableY = Math.max(0, Math.round(h * dpr) - inset);
      const scale = pixelScale(view);
      if (view.zoom > 1) {
        expect(13 * scale <= availableX && 9 * scale <= availableY).toBe(true);
      }
      if (view.zoom < 1024) {
        const nextScale = Math.max(1, Math.round((view.zoom + 1) * dpr));
        expect(13 * nextScale > availableX || 9 * nextScale > availableY).toBe(true);
      }
      expect(view.panX).toBe(Math.round(inset + (availableX - 13 * scale) / 2));
      expect(view.panY).toBe(Math.round(inset + (availableY - 9 * scale) / 2));
    }
  });

  test("clips at minimum zoom and caps an enormous fit without zoom-proportional loops", () => {
    expect(fitView(16384, 1024, 1, 1, 3).zoom).toBe(1);
    expect(fitView(1, 1, 1_000_000, 1_000_000, 1).zoom).toBe(1024);
  });

  test.each(dprs)("preserves the content center across resize and DPR change to %s", (dpr) => {
    const view = { zoom: 7, panX: -21, panY: 33, devicePixelRatio: 1.25 };
    const next = resizeView(view, 101, 83, 301, 167, dpr);
    // Old backing 126x104, inset 25: its content center is (75.5, 64.5).
    const pixelX = (75.5 + 21) / 9;
    const pixelY = (64.5 - 33) / 9;
    const inset = Math.round(20 * dpr);
    const centerX = (Math.round(301 * dpr) + inset) / 2;
    const centerY = (Math.round(167 * dpr) + inset) / 2;
    expect(next.zoom).toBe(7);
    expect(Math.abs(next.panX + pixelX * pixelScale(next) - centerX)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(next.panY + pixelY * pixelScale(next) - centerY)).toBeLessThanOrEqual(0.5);
  });
});

describe("camera validation", () => {
  test.each([NaN, Infinity, -Infinity, 0, -1, 1.5, 1025])(
    "rejects invalid view zoom %s",
    (zoom) => {
      expect(() => pixelScale({ ...camera, zoom })).toThrow();
      expect(() => zoomAt(camera, zoom, 0, 0)).toThrow();
      expect(() => stepZoom(zoom, 1)).toThrow();
    },
  );
  test.each([NaN, Infinity, -Infinity, 0, -1])("rejects invalid DPR %s", (dpr) => {
    expect(() => fitView(4, 4, 100, 100, dpr)).toThrow();
    expect(() => pixelScale({ ...camera, devicePixelRatio: dpr })).toThrow();
  });
  test.each([NaN, Infinity, -Infinity, 0, -1, 1e300])(
    "rejects invalid viewport width %s",
    (width) => {
      expect(() => fitView(4, 4, width, 100, 1)).toThrow();
      expect(() => resizeView(camera, 100, 100, width, 100, 1)).toThrow();
    },
  );
  test.each([NaN, Infinity, -Infinity, 0, -1, 1.25, Number.MAX_SAFE_INTEGER])(
    "rejects invalid image dimensions %s",
    (width) => {
      expect(() => fitView(width, 4, 100, 100, 1)).toThrow();
    },
  );
  test("rejects unsafe pans, coordinates, and arithmetic before returning a corrupted camera", () => {
    for (const panX of [0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => screenToPixel(0, 0, { ...camera, panX })).toThrow();
    }
    expect(() => panView(camera, Infinity, 0)).toThrow();
    expect(() => pixelToScreen(Number.MAX_VALUE, 0, camera)).toThrow();
    expect(() => zoomAt(camera, 8, NaN, 0)).toThrow();
    expect(() => nearestZoom(NaN)).toThrow();
    expect(() => stepZoom(4, 0 as 1)).toThrow();
    expect(() => pixelScale({ ...camera, devicePixelRatio: Number.MAX_VALUE })).toThrow();
  });

  test("rejects unsafe intermediate geometry even if cancellation would hide it in the result", () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    const zoomed = { zoom: 1024, panX: -maximum, panY: 0, devicePixelRatio: 1 };
    expect.soft(() => pixelToScreen(2 ** 43, 0, zoomed)).toThrow();
    expect
      .soft(() =>
        screenToPixel(maximum, 0, {
          zoom: 1,
          panX: maximum,
          panY: 0,
          devicePixelRatio: 2,
        }),
      )
      .toThrow();
    expect.soft(() => zoomAt(zoomed, 1, maximum, 0)).toThrow();
    expect.soft(() => panView({ ...zoomed, devicePixelRatio: 2 }, maximum, 0)).toThrow();
    expect.soft(() => resizeView(zoomed, 100, 100, 100, 100, 0.001)).toThrow();
  });
});
