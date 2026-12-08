import { History } from "@dottery/core/commands";
import { composite } from "@dottery/core/compositor";
import { renderFrames } from "@dottery/core/formats";
import { expect, test } from "vitest";
import { createStarterProject, type WizardOptions } from "./starter.js";

const options: WizardOptions = {
  kind: "image",
  template: "character-16",
  name: "  First sprite  ",
  width: 16,
  height: 16,
  paletteId: "dottery-tide",
  guides: false,
};

test("the starter is a separate named project with the selected palette and a blank cel", () => {
  const project = createStarterProject(options);
  const [sprite] = project.sprites;
  expect(project.id).not.toBe(createStarterProject(options).id);
  expect(project.name).toBe("First sprite");
  expect(sprite).toMatchObject({
    name: "First sprite",
    width: 16,
    height: 16,
    paletteId: "dottery-tide",
    layers: [{ name: "Artwork", locked: false }],
  });
  expect(project.palettes).toHaveLength(1);
  expect(project.palettes[0]?.name).toBe("Quiet Tide");
  expect(project.palettes[0]?.colors[3]).toEqual({ r: 49, g: 142, b: 153, a: 255 });
  expect(sprite?.cels[0]?.buffer.data).toEqual(new Uint8ClampedArray(16 * 16 * 4));
});

test("a rectangular animation starts with one editable frame and a guide that stays out of exports", () => {
  const project = createStarterProject({
    ...options,
    kind: "animation",
    template: "ui-button",
    width: 32,
    height: 16,
    guides: true,
  });
  const [sprite] = project.sprites;
  if (!sprite) throw new Error("Expected one editable sprite");
  const [artwork, guide] = sprite.layers;
  if (!artwork || !guide) throw new Error("Expected an artwork layer and a guide");
  expect(guide).toMatchObject({ isGuide: true, visible: true });
  expect(sprite.frames).toEqual([{ index: 0, durationMs: 100 }]);
  expect(sprite.tags).toEqual([]);
  expect(composite(sprite, 0).data.some((value) => value !== 0)).toBe(true);
  expect(renderFrames(project, sprite.id)[0]?.image.data).toEqual(
    new Uint8ClampedArray(32 * 16 * 4),
  );

  new History(project).execute({
    type: "SetPixels",
    params: {
      target: { spriteId: sprite.id, layerId: artwork.id, frameIndex: 0 },
      pixels: [{ x: 0, y: 0, color: { r: 255, g: 128, b: 32, a: 255 } }],
    },
  });
  expect(renderFrames(project, sprite.id)[0]?.image.data.slice(0, 4)).toEqual(
    new Uint8ClampedArray([255, 128, 32, 255]),
  );
});

test("custom canvases accept rectangular whole pixel sizes at the model bounds", () => {
  const project = createStarterProject({ ...options, template: "empty", width: 2048, height: 1 });
  expect(project.sprites[0]).toMatchObject({ width: 2048, height: 1 });
});

test.each([
  { name: " " },
  { width: 0 },
  { height: 1.5 },
  { width: 2049 },
  { paletteId: "unknown" },
])("rejects invalid custom starter input %j", (invalid) => {
  expect(() => createStarterProject({ ...options, template: "empty", ...invalid })).toThrow();
});
