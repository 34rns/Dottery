import { expect, test } from "vitest";
import { History } from "../commands/index.js";
import {
  createCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../index.js";
import { finishPixels, resolveHelperTarget } from "./internal.js";

test("net helper pixels preserve caller bytes and roundtrip through one history entry", () => {
  const palette = createPalette({ id: "pal" });
  const sprite = createSprite({ id: "s", width: 2, height: 1, paletteId: palette.id });
  const layer = sprite.layers[0];
  if (!layer) throw new Error("Missing fixture layer");
  sprite.cels = [createCel({ layerId: layer.id, frameIndex: 0, buffer: createRgbaBuffer(2, 1) })];
  const project = createProject({ palettes: [palette], sprites: [sprite] });
  const target = { spriteId: "s", layerId: layer.id, frameIndex: 0 };
  const { buffer } = resolveHelperTarget(project, target);
  const after = createRgbaBuffer(2, 1, new Uint8ClampedArray([12, 34, 56, 0, 255, 0, 0, 255]));
  const edit = finishPixels(project, target, buffer, after, { helper: "fixture" });
  expect(Array.from(buffer.data)).toEqual(Array(8).fill(0));
  const history = new History(project);
  history.execute(edit.command);
  expect(Array.from(resolveHelperTarget(project, target).buffer.data)).toEqual(
    Array.from(after.data),
  );
  expect(history.undoCount).toBe(1);
  history.undo();
  expect(Array.from(resolveHelperTarget(project, target).buffer.data)).toEqual(Array(8).fill(0));
  expect(() => resolveHelperTarget(project, { ...target, layerId: "missing" })).toThrow();
  expect(() => finishPixels(project, target, buffer, createRgbaBuffer(1, 1))).toThrow();
});
