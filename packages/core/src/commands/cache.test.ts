/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the referenced records. */
import { describe, expect, test } from "vitest";
import { Compositor } from "../compositor/index.js";
import { getLayerVersion } from "../compositor/versions.js";
import {
  createCel,
  createFrame,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import { serializeProject } from "../model/serialization.js";
import { applyPatch, createCommand, History, invertPatch } from "./index.js";

const red = { r: 255, g: 0, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 255 };
const target = { spriteId: "sprite", layerId: "owner", frameIndex: 0 };

function fixture() {
  const owner = createCel({
    layerId: "owner",
    frameIndex: 0,
    buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([255, 0, 0, 255])),
  });
  return createProject({
    id: "project",
    createdAt: "2026-12-07T00:00:00.000Z",
    palettes: [createPalette({ id: "palette" })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 1,
        height: 1,
        paletteId: "palette",
        layers: [
          createLayer({ id: "group", type: "group" }),
          createLayer({ id: "owner", parentId: "group" }),
          createLayer({ id: "link", parentId: "group" }),
        ],
        frames: [createFrame(), createFrame({ index: 1 }), createFrame({ index: 2 })],
        cels: [
          owner,
          createLinkedCel(owner, { layerId: "link", frameIndex: 1 }),
          createLinkedCel(owner, { layerId: "link", frameIndex: 2 }),
        ],
      }),
    ],
  });
}
const draw = (color = blue) => ({
  type: "SetPixels",
  params: { target, pixels: [{ x: 0, y: 0, color }] },
});

describe("pixel commits invalidate compositor caches", () => {
  test.each(["command", "history", "raw"])(
    "%s edits refresh owner, shared layers and their cached parent across undo/redo",
    (path) => {
      const project = fixture();
      const sprite = project.sprites[0]!;
      const owner = sprite.cels[0]!;
      const buffer = owner.buffer;
      const cache = new Compositor();
      const render = () =>
        sprite.frames.map((frame) => [...cache.composite(sprite, frame.index).data]);
      expect(render()).toEqual(Array.from({ length: 3 }, () => [255, 0, 0, 255]));
      const history = new History(project);
      const patch =
        path === "history"
          ? history.execute(draw())
          : path === "raw"
            ? createCommand(draw()).apply(fixture())
            : createCommand(draw()).apply(project);
      if (path === "raw") applyPatch(project, JSON.parse(JSON.stringify(patch)));
      expect(render()).toEqual(Array.from({ length: 3 }, () => [0, 0, 255, 255]));
      expect([getLayerVersion(sprite, "owner"), getLayerVersion(sprite, "link")]).toEqual([1, 1]);
      if (path === "history") history.undo();
      else applyPatch(project, invertPatch(patch));
      expect(render()).toEqual(Array.from({ length: 3 }, () => [255, 0, 0, 255]));
      if (path === "history") history.redo();
      else applyPatch(project, patch);
      expect(render()).toEqual(Array.from({ length: 3 }, () => [0, 0, 255, 255]));
      expect([getLayerVersion(sprite, "owner"), getLayerVersion(sprite, "link")]).toEqual([3, 3]);
      expect(project.sprites[0]).toBe(sprite);
      expect(sprite.cels[0]).toBe(owner);
      for (const cel of sprite.cels) expect(cel.buffer).toBe(buffer);
    },
  );

  test("late patch conflicts leave bytes, revisions and warmed output unchanged", () => {
    const project = fixture();
    const sprite = project.sprites[0]!;
    const cache = new Compositor();
    expect([...cache.composite(sprite, 1).data]).toEqual([255, 0, 0, 255]);
    const patch = createCommand(draw()).apply(fixture());
    const change = patch.changes[0]!;
    if (change.kind !== "pixels") throw new Error("Expected pixel patch");
    const bad = { ...change, pixels: [{ index: 0, before: red, after: blue }] };
    const before = serializeProject(project);
    expect(() => applyPatch(project, { ...patch, changes: [change, bad] })).toThrow(/conflict/);
    expect(serializeProject(project)).toBe(before);
    expect([getLayerVersion(sprite, "owner"), getLayerVersion(sprite, "link")]).toEqual([0, 0]);
    expect([...cache.composite(sprite, 1).data]).toEqual([255, 0, 0, 255]);
    expect(createCommand(draw(red)).apply(project).changes).toEqual([]);
    expect(getLayerVersion(sprite, "owner")).toBe(0);
  });
});
