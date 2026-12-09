import type { CanvasPin } from "@dottery/core";
import { runAction } from "../actions/registry.js";
import type { Tool } from "../tools/types.js";
import type { DirtyRect } from "./composite.js";
import type { Point } from "./view.js";

export const pinLabels = {
  "too-big": "Too big",
  "too-small": "Too small",
  "wrong-color": "Wrong color",
  "fix-shape": "Fix shape",
  "add-detail": "Add detail",
  remove: "Remove",
  "looks-good": "Looks good",
  "animate-this": "Animate this",
} satisfies Record<CanvasPin["label"], string>;

export function createPinTool(
  width: number,
  height: number,
  onPin: (region: DirtyRect) => void,
): Tool & { readonly region: DirtyRect | null } {
  let start: Point | null = null;
  let region: DirtyRect | null = null;

  function update(point: Point) {
    if (!start) return;
    const x = Math.max(0, Math.min(point.x, width - 1));
    const y = Math.max(0, Math.min(point.y, height - 1));
    const next = {
      x: Math.min(start.x, x),
      y: Math.min(start.y, y),
      width: Math.abs(start.x - x) + 1,
      height: Math.abs(start.y - y) + 1,
    };
    if (
      region?.x !== next.x ||
      region.y !== next.y ||
      region.width !== next.width ||
      region.height !== next.height
    )
      region = next;
  }

  return {
    active: true,
    get drawing() {
      return start !== null;
    },
    get region() {
      return region;
    },
    onPointerDown(sample) {
      const { x, y, button, altKey, ctrlKey } = sample;
      if (button !== 0 || altKey || ctrlKey || x < 0 || x >= width || y < 0 || y >= height)
        return false;
      start = { x, y };
      update(start);
      return true;
    },
    onPointerMove: update,
    onPointerUp(sample) {
      update(sample);
      const picked = region;
      this.cancel();
      if (picked) runAction("canvasPinView", () => onPin(picked));
    },
    onKey: () => false,
    drawOverlay: () => null,
    cancel() {
      start = null;
      region = null;
    },
  };
}
