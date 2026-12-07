import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { AnimationPreview, previewGeometry } from "./AnimationPreview.js";

test.each([1, 1.25, 1.5, 1.75, 2, 1.1])(
  "preview uses uniform integer cells and aligned CSS/device edges at DPR %s",
  (dpr) => {
    for (const zoom of [1, 2, 4] as const) {
      const rect = { left: 19.3, top: 29.7, right: 321.8, bottom: 240.1 };
      const geometry = previewGeometry(2048, 2048, zoom, dpr, rect, 17.5, 9.25);
      if (!geometry) throw new Error("Expected positive viewport");
      expect(geometry.scale).toBe(Math.max(1, Math.round(zoom * dpr)));
      for (const origin of [rect.left + geometry.offsetX, rect.top + geometry.offsetY]) {
        expect(origin).toBeCloseTo(Math.round(origin), 8);
        expect(origin * dpr).toBeCloseTo(Math.round(origin * dpr), 5);
      }
      expect(geometry.width * geometry.height).toBeLessThanOrEqual(16_777_216);
      expect(Number.isInteger(geometry.panX)).toBe(true);
      expect(Number.isInteger(geometry.panY)).toBe(true);
      expect(geometry.contentWidth).toBeGreaterThanOrEqual((2048 * geometry.scale) / dpr);
    }
  },
);

test("preview defers empty viewports and rejects invalid scale, zoom and image geometry", () => {
  const rect = { left: 0, top: 0, right: 300, bottom: 200 };
  expect(previewGeometry(1, 1, 1, 1, { ...rect, right: 0 }, 0, 0)).toBeNull();
  for (const zoom of [0, 3, 0.5])
    expect(() => previewGeometry(1, 1, zoom, 1, rect, 0, 0)).toThrow();
  expect(() => previewGeometry(1, 1, 1, 0, rect, 0, 0)).toThrow();
  expect(() => previewGeometry(0, 1, 1, 1, rect, 0, 0)).toThrow();
});

test("preview begins closed with an accessible open control", () => {
  const html = renderToStaticMarkup(createElement(AnimationPreview, { image: null }));
  expect(html).toContain("Animation preview");
  expect(html).toContain('aria-expanded="false"');
  expect(html).not.toContain("<canvas");
});
