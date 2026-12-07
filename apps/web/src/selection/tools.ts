import type { Project } from "@dottery/core";
import type { CelTarget } from "@dottery/core/commands";
import { renderFrames } from "@dottery/core/formats";
import { MAX_COORDINATE, type Point } from "@dottery/core/raster";
import {
  cloneSelection,
  combineSelections,
  createSelection,
  ellipseSelection,
  polygonSelection,
  rectangleSelection,
  type SelectionMask,
  wandSelection,
} from "@dottery/core/selection";
import type { Tool, ToolSample } from "../tools/types.js";
import type { SelectionEditor, SelectionToolSettings } from "./types.js";

type Context = { settings: SelectionToolSettings; target: CelTarget };
type Gesture = Context & {
  width: number;
  height: number;
  initial: SelectionMask | null;
  start: ToolSample;
  last: ToolSample;
  points: Point[];
  base: Point;
  wand: SelectionMask | null;
};

function coordinate(value: number): void {
  if (!Number.isSafeInteger(value) || Math.abs(value) > MAX_COORDINATE)
    throw new RangeError("Selection coordinates must be integers within ±1000000");
}

function validateSample(sample: ToolSample): void {
  coordinate(sample.x);
  coordinate(sample.y);
  if (!Number.isInteger(sample.button) || sample.button < -1 || sample.button > 2)
    throw new RangeError("Invalid selection button");
  if (!Number.isFinite(sample.pressure) || sample.pressure < 0 || sample.pressure > 1)
    throw new RangeError("Selection pressure must be in [0, 1]");
  for (const flag of [sample.shiftKey, sample.ctrlKey, sample.altKey])
    if (typeof flag !== "boolean") throw new TypeError("Selection modifiers must be boolean");
}

function captureSettings(settings: SelectionToolSettings): SelectionToolSettings {
  if (!["select-rect", "select-ellipse", "lasso", "wand", "move"].includes(settings.name))
    throw new TypeError("Unknown selection tool");
  if (!Number.isInteger(settings.tolerance) || settings.tolerance < 0 || settings.tolerance > 255)
    throw new RangeError("Selection tolerance must be an integer in [0, 255]");
  if (typeof settings.contiguous !== "boolean")
    throw new TypeError("Wand contiguous setting must be boolean");
  return { ...settings };
}

export function createSelectionTool(options: {
  editor: SelectionEditor;
  project: Project;
  getTarget: () => CelTarget;
  getSettings: () => SelectionToolSettings;
  error: (message: string) => void;
}): Tool {
  const { editor } = options;
  let gesture: Gesture | null = null;
  let pending: Context | null = null;
  let delta: Point = { x: 0, y: 0 };
  const cancel = () => {
    const previous = gesture;
    gesture = null;
    pending = null;
    delta = { x: 0, y: 0 };
    if (previous && previous.settings.name !== "move") editor.select(previous.initial, true);
    if (previous?.settings.name === "move" || editor.floating) editor.cancel();
  };
  const fail = (error: unknown) => {
    cancel();
    options.error(error instanceof Error ? error.message : "Selection failed");
  };
  const current = () => {
    const context = gesture ?? pending;
    if (context) {
      const settings = options.getSettings();
      const target = options.getTarget();
      if (
        context.settings.name !== settings.name ||
        context.settings.tolerance !== settings.tolerance ||
        context.settings.contiguous !== settings.contiguous ||
        context.target.spriteId !== target.spriteId ||
        context.target.layerId !== target.layerId ||
        context.target.frameIndex !== target.frameIndex
      )
        cancel();
    }
    if (!gesture && !editor.floating) {
      pending = null;
      delta = { x: 0, y: 0 };
    }
    return gesture;
  };
  const capture = () => {
    const settings = captureSettings(options.getSettings());
    const target = { ...options.getTarget() };
    const sprite = options.project.sprites.find((sprite) => sprite.id === target.spriteId);
    if (!sprite) throw new Error("Selection sprite does not exist");
    if (!Number.isSafeInteger(target.frameIndex) || !sprite.frames[target.frameIndex])
      throw new Error("Selection frame does not exist");
    return { settings, target, sprite };
  };
  const append = (active: Gesture, sample: ToolSample, release = false) => {
    validateSample(sample);
    if (active.settings.name === "lasso") {
      const previous = active.points.at(-1);
      const closes = release && sample.x === active.start.x && sample.y === active.start.y;
      if (!closes && (sample.x !== previous?.x || sample.y !== previous?.y)) {
        if (active.points.length >= 4096)
          throw new RangeError("Lasso requires at most 4096 vertices");
        active.points.push({ x: sample.x, y: sample.y });
      }
    }
    active.last = { ...sample };
  };
  const selected = (active: Gesture): SelectionMask => {
    const { width, height, start, last, settings } = active;
    const area = {
      x: Math.min(start.x, last.x),
      y: Math.min(start.y, last.y),
      width: Math.abs(last.x - start.x) + 1,
      height: Math.abs(last.y - start.y) + 1,
    };
    const mask =
      settings.name === "wand"
        ? (active.wand as SelectionMask)
        : settings.name === "lasso"
          ? polygonSelection(width, height, active.points)
          : settings.name === "select-ellipse"
            ? ellipseSelection(width, height, area)
            : rectangleSelection(width, height, area);
    if (!last.shiftKey && !last.ctrlKey) return mask;
    // With no explicit mask, Shift starts a selection; Ctrl subtracts from unrestricted pixels.
    const initial = active.initial ?? createSelection(width, height, last.ctrlKey);
    return combineSelections(
      initial,
      mask,
      last.shiftKey ? (last.ctrlKey ? "intersect" : "add") : "subtract",
    );
  };
  const move = (active: Gesture, commit = false) => {
    const dx = active.base.x + active.last.x - active.start.x;
    const dy = active.base.y + active.last.y - active.start.y;
    coordinate(dx);
    coordinate(dy);
    editor.move(dx, dy, commit);
    delta = commit ? { x: 0, y: 0 } : { x: dx, y: dy };
  };
  const preview = (active: Gesture, commit = false) => {
    if (active.settings.name === "move") move(active, commit);
    else editor.select(selected(active), commit);
  };
  return {
    active: true,
    get drawing() {
      try {
        return current() !== null || editor.floating;
      } catch (error) {
        fail(error);
        return false;
      }
    },
    onPointerDown(sample) {
      if (gesture) return false;
      try {
        current();
        validateSample(sample);
        if (sample.altKey || sample.button !== 0) return false;
        const { settings, target, sprite } = capture();
        const initial = editor.selection === null ? null : cloneSelection(editor.selection);
        if (initial && (initial.width !== sprite.width || initial.height !== sprite.height))
          throw new RangeError("Selection dimensions differ from the sprite");
        let wand: SelectionMask | null = null;
        if (settings.name === "wand") {
          const image = renderFrames(options.project, sprite.id, { frames: [target.frameIndex] })[0]
            ?.image;
          if (!image) throw new Error("Selection composite does not exist");
          wand = wandSelection({ ...image, colorMode: "rgba" }, sample, {
            contiguous: settings.contiguous,
            tolerance: settings.tolerance,
          });
        }
        gesture = {
          settings,
          target,
          initial,
          wand,
          width: sprite.width,
          height: sprite.height,
          start: { ...sample },
          last: { ...sample },
          points: [{ x: sample.x, y: sample.y }],
          base: { ...delta },
        };
        preview(gesture);
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    },
    onPointerMove(sample) {
      try {
        const active = current();
        if (!active) return;
        append(active, sample);
        preview(active);
      } catch (error) {
        fail(error);
      }
    },
    onPointerUp(sample) {
      try {
        const active = current();
        if (!active) return;
        validateSample(sample);
        if (sample.button !== 0) return;
        append(active, sample, true);
        preview(active, true);
        gesture = null;
        pending = null;
        delta = { x: 0, y: 0 };
      } catch (error) {
        fail(error);
      }
    },
    onKey(key) {
      try {
        const active = current();
        if (key === "Escape") {
          if (!active && !editor.floating) return false;
          cancel();
          return true;
        }
        if (key === "Enter") {
          if (!active && !editor.floating) return false;
          if (active && active.settings.name !== "move") editor.select(selected(active), true);
          else editor.commit();
          gesture = null;
          pending = null;
          delta = { x: 0, y: 0 };
          return true;
        }
        const step =
          key === "ArrowLeft"
            ? { x: -1, y: 0 }
            : key === "ArrowRight"
              ? { x: 1, y: 0 }
              : key === "ArrowUp"
                ? { x: 0, y: -1 }
                : key === "ArrowDown"
                  ? { x: 0, y: 1 }
                  : null;
        if (!step || options.getSettings().name !== "move") return false;
        const context = capture();
        const dx = delta.x + step.x;
        const dy = delta.y + step.y;
        coordinate(dx);
        coordinate(dy);
        editor.move(dx, dy, false);
        delta = { x: dx, y: dy };
        pending = { settings: context.settings, target: context.target };
        if (active) {
          active.base.x += step.x;
          active.base.y += step.y;
        }
        return true;
      } catch (error) {
        fail(error);
        return true;
      }
    },
    drawOverlay() {
      try {
        current();
        return editor.preview;
      } catch (error) {
        fail(error);
        return null;
      }
    },
    cancel,
  };
}
