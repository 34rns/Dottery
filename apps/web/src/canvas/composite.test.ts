import {
  createCel,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "@dottery/core";
import { createCommand, History } from "@dottery/core/commands";
import { Compositor } from "@dottery/core/compositor";
import { expect, test, vi } from "vitest";
import { EditorCompositor } from "./composite.js";

test("updates every linked placement, preserves old owned images, and ignores repeated patches", () => {
  const palette = createPalette();
  const owner = createCel({ layerId: "a", frameIndex: 0, buffer: createRgbaBuffer(2, 1) });
  const sprite = createSprite({
    id: "s",
    width: 6,
    height: 1,
    paletteId: palette.id,
    layers: [createLayer({ id: "a" }), createLayer({ id: "b" })],
    cels: [owner, createLinkedCel(owner, { layerId: "b", frameIndex: 0, x: 4 })],
  });
  const project = createProject({ palettes: [palette], sprites: [sprite] });
  const compositor = new EditorCompositor();
  const full = compositor.render(project, "s", 0);
  expect(full.dirty).toBeNull();
  const history = new History(project);
  const patch = history.execute({
    type: "SetPixels",
    params: {
      target: { spriteId: "s", layerId: "a", frameIndex: 0 },
      pixels: [{ x: 1, y: 0, color: { r: 255, g: 0, b: 0, a: 255 } }],
    },
  });
  const spy = vi.spyOn(Compositor.prototype, "compositeRegion");
  try {
    const updated = compositor.render(project, "s", 0, patch);
    expect(updated.dirty).toEqual({ x: 1, y: 0, width: 5, height: 1 });
    expect([...updated.image.data]).toEqual([
      0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 255,
    ]);
    expect(full.image.data.every((byte) => byte === 0)).toBe(true);
    const calls = spy.mock.calls.length;
    expect(compositor.render(project, "s", 0, patch)).toBe(updated);
    expect(spy).toHaveBeenCalledTimes(calls);
    const undo = history.undo();
    const undone = compositor.render(project, "s", 0, undo);
    expect(undone.image.data.every((byte) => byte === 0)).toBe(true);
    expect(updated.image.data[7]).toBe(255);
    compositor.clear();
    expect(compositor.render(project, "s", 0, undo).dirty).toBeNull();
  } finally {
    spy.mockRestore();
  }
});

test("missing target rejects and structural/absent patch performs a full render", () => {
  const palette = createPalette();
  const sprite = createSprite({ id: "s", width: 2, height: 2, paletteId: palette.id });
  const project = createProject({ palettes: [palette], sprites: [sprite] });
  const compositor = new EditorCompositor();
  expect(() => compositor.render(project, "missing", 0)).toThrow();
  const initial = compositor.render(project, "s", 0);
  expect(compositor.render(project, "s", 0).dirty).toBeNull();
  const patch = createCommand({
    type: "SetSpriteProperties",
    params: { spriteId: "s", name: "Renamed" },
  }).apply(project);
  expect(compositor.render(project, "s", 0, patch).dirty).toBeNull();
  expect(initial.image.data.every((byte) => byte === 0)).toBe(true);
  expect(() => compositor.render({ ...project, palettes: [] }, "s", 0)).toThrow();
});
