import { describe, expect, test } from "vitest";
import { alignViewport, localPoint, NavigationDeltas, PointerNavigation } from "./navigation.js";
import { pixelScale, type View } from "./view.js";

const view: View = { zoom: 7, panX: 31, panY: -19, devicePixelRatio: 1.25 };
const wheel = { deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, shiftKey: false };

describe("physical viewport and input geometry", () => {
  test("snaps both inner edges to a shared whole CSS/device pixel period", () => {
    expect(alignViewport({ left: 10.1, top: 20.3, right: 111.7, bottom: 93.8 }, 1.25)).toEqual({
      width: 120,
      height: 85,
      cssWidth: 96,
      cssHeight: 68,
      offsetX: 1.9000000000000004,
      offsetY: 3.6999999999999993,
    });
    expect(alignViewport({ left: -10.1, top: -20.3, right: 0, bottom: 0 }, 2)).toMatchObject({
      width: 20,
      height: 40,
    });
  });

  test.each([
    [1, 1],
    [1.25, 4],
    [1.5, 2],
    [1.75, 4],
    [2, 1],
    [3, 1],
    [4 / 3, 3],
    [Math.fround(4 / 3), 3],
    [Math.fround(1.1), 10],
    [1.2, 5],
    [2.2, 5],
  ])("whole CSS placement and extents stay physically aligned at DPR %s", (dpr, period) => {
    const rect = { left: 48.375, top: 72.375, right: 845.375, bottom: 663.375 };
    const layout = alignViewport(rect, dpr);
    expect(layout).not.toBeNull();
    if (!layout) return;
    const left = rect.left + layout.offsetX;
    const top = rect.top + layout.offsetY;
    expect(left % period).toBe(0);
    expect(top % period).toBe(0);
    expect(layout.cssWidth % period).toBe(0);
    expect(layout.cssHeight % period).toBe(0);
    expect(Math.abs(left * dpr - Math.round(left * dpr))).toBeLessThan(0.001);
    expect(Math.abs(layout.cssWidth * dpr - layout.width)).toBeLessThan(0.001);
    expect(left).toBeGreaterThanOrEqual(rect.left);
    expect(top).toBeGreaterThanOrEqual(rect.top);
    expect(left + layout.cssWidth).toBeLessThanOrEqual(rect.right);
    expect(top + layout.cssHeight).toBeLessThanOrEqual(rect.bottom);
  });

  test("unknown ratios and nonempty viewports too small for their period reject recoverably", () => {
    const rect = { left: 0.1, top: 0.1, right: 3.9, bottom: 3.9 };
    expect(() => alignViewport(rect, 1.25)).toThrow(/too small/i);
    expect(() => alignViewport({ ...rect, right: 100, bottom: 100 }, Math.SQRT2)).toThrow(
      /display scaling/i,
    );
  });

  test("defers empty mounting and rejects huge or invalid geometry before allocating", () => {
    expect(alignViewport({ left: 0, top: 0, right: 0, bottom: 100 }, 1)).toBeNull();
    expect(() => alignViewport({ left: 0.1, top: 0, right: 0.2, bottom: 100 }, 1)).toThrow(
      /too small/i,
    );
    for (const size of [Infinity, NaN, -1, 16385]) {
      expect(() => alignViewport({ left: 0, top: 0, right: size, bottom: 1 }, 1)).toThrow();
    }
    expect(() => alignViewport({ left: 0, top: 0, right: 8192, bottom: 8192 }, 1)).toThrow();
    expect(() => alignViewport({ left: 0, top: 0, right: 10, bottom: 10 }, 0)).toThrow();
  });

  test("converts actual browser extents through backing pixels, including negative positions", () => {
    const rect = { left: 5.2, top: 9.6, width: 100.0125, height: 80.00625 };
    const point = localPoint(55.20625, 49.603125, rect, 125, 100, 1.25);
    expect(point.x).toBeCloseTo(50, 12);
    expect(point.y).toBeCloseTo(40, 12);
    expect(localPoint(4.2, 8.6, rect, 125, 100, 1.25).x).toBeLessThan(0);
    expect(() => localPoint(NaN, 0, rect, 125, 100, 1.25)).toThrow();
  });
});

describe("pointer gesture continuity", () => {
  test("accumulates sub-device-pixel drag samples against the original anchor", () => {
    const gesture = new PointerNavigation();
    gesture.start(1, { x: 100, y: 80 }, view);
    let next = view;
    for (let i = 1; i <= 10; i++) {
      next = gesture.move(1, { x: 100 + i / 10, y: 80 - i / 10 }) ?? next;
    }
    expect(next).toEqual({ ...view, panX: 32, panY: -20 });
    expect(view.panX).toBe(31);
  });

  test("pinch preserves an arbitrary fitted integer, then zooms and pans around its centroid", () => {
    const gesture = new PointerNavigation();
    gesture.start(1, { x: 40, y: 60 }, view);
    gesture.start(2, { x: 80, y: 60 }, view);
    expect(gesture.move(2, { x: 80, y: 60 })).toEqual(view);
    gesture.move(1, { x: 40, y: 70 });
    const next = gesture.move(2, { x: 120, y: 70 });
    expect(next?.zoom).toBe(14);
    expect(next?.panX).toBe(12);
    expect(next?.panY).toBe(-100);
    expect(pixelScale(next as View)).toBe(18);
  });

  test("rebases when adding/removing pointers or receiving an external view change", () => {
    const gesture = new PointerNavigation();
    gesture.start(1, { x: 40, y: 60 }, view);
    gesture.start(2, { x: 80, y: 60 }, view);
    let next = gesture.move(2, { x: 120, y: 60 }) as View;
    gesture.start(3, { x: 400, y: 400 }, next);
    expect(gesture.move(3, { x: 450, y: 450 })).toEqual(next);
    gesture.end(2, next);
    expect(gesture.move(1, { x: 40, y: 60 })).toEqual(next);
    gesture.end(3, next);
    next = gesture.move(1, { x: 40.4, y: 60.4 }) as View;
    gesture.rebase({ ...next, zoom: 16 });
    expect(gesture.move(1, { x: 40.4, y: 60.4 })?.zoom).toBe(16);
    gesture.end(1, next);
    expect(gesture.size).toBe(0);
    expect(gesture.move(1, { x: 999, y: 999 })).toBeNull();
  });

  test("coincident touches defer pinch scaling and reanchor when they separate", () => {
    const gesture = new PointerNavigation();
    gesture.start(1, { x: 40, y: 60 }, view);
    gesture.start(2, { x: 40, y: 60 }, view);
    const separated = gesture.move(2, { x: 80, y: 60 }) as View;
    expect(separated.zoom).toBe(7);
    expect(gesture.move(2, { x: 80, y: 60 })).toEqual(separated);
    expect(gesture.move(2, { x: 120, y: 60 })?.zoom).toBe(14);
    gesture.clear();
    expect(gesture.size).toBe(0);
  });
});

describe("wheel and transient fractional deltas", () => {
  test("small pixel-mode and horizontal wheels pan, retaining signed fractional totals", () => {
    const deltas = new NavigationDeltas();
    let next = view;
    for (let i = 0; i < 10; i++) {
      next = deltas.wheel(next, { ...wheel, deltaX: 0.1, deltaY: -0.1 }, 400, { x: 50, y: 60 });
    }
    expect(next).toEqual({ ...view, panX: 30, panY: -18 });
    next = deltas.wheel(next, { ...wheel, deltaY: 5, shiftKey: true }, 400, { x: 50, y: 60 });
    expect(next.panX).toBe(24);
    expect(next.zoom).toBe(7);
  });

  test("normal wheel uses preset stops and ctrl-pinch accumulates small zoom deltas", () => {
    const deltas = new NavigationDeltas();
    let next = deltas.wheel(view, { ...wheel, deltaY: -100 }, 400, { x: 50, y: 60 });
    expect(next.zoom).toBe(8);
    for (let i = 0; i < 9; i++) {
      next = deltas.wheel(next, { ...wheel, deltaY: -4, ctrlKey: true }, 400, { x: 50, y: 60 });
    }
    expect(next.zoom).toBe(8);
    next = deltas.wheel(next, { ...wheel, deltaY: -4, ctrlKey: true }, 400, { x: 50, y: 60 });
    expect(next.zoom).toBe(12);
    const ratio = pixelScale(next) / pixelScale(view);
    expect(Math.abs(50 * 1.25 - next.panX - (50 * 1.25 - view.panX) * ratio)).toBeLessThanOrEqual(
      1,
    );
  });

  test("normalizes line/page pan, resets leftovers, and does not build a zoom-limit dead zone", () => {
    const deltas = new NavigationDeltas();
    expect(
      deltas.wheel(view, { ...wheel, deltaY: 1, deltaMode: 1, shiftKey: true }, 400, { x: 0, y: 0 })
        .panX,
    ).toBe(11);
    expect(
      deltas.wheel(view, { ...wheel, deltaX: 1, deltaMode: 2 }, 400, { x: 0, y: 0 }).panX,
    ).toBe(-469);
    deltas.pan(view, 0.2, 0.2);
    deltas.reset();
    expect(deltas.pan(view, 0.2, 0.2)).toEqual(view);
    const maximum = { ...view, zoom: 1024 };
    for (let i = 0; i < 10; i++) {
      expect(
        deltas.wheel(maximum, { ...wheel, deltaY: -100, ctrlKey: true }, 400, { x: 0, y: 0 }).zoom,
      ).toBe(1024);
    }
    expect(
      deltas.wheel(maximum, { ...wheel, deltaY: 40, ctrlKey: true }, 400, { x: 0, y: 0 }).zoom,
    ).toBe(768);
    expect(() => deltas.pan(view, Infinity, 0)).toThrow();
  });
});
