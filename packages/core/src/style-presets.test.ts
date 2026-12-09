import { expect, test } from "vitest";
import { History } from "./commands/index.js";
import { renderFrames } from "./formats/export.js";
import {
  createCel,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "./model/factories.js";
import { styleBibleSchema } from "./model/schemas.js";
import { serializeProject } from "./model/serialization.js";
import { getStylePreset, stylePresetIds } from "./style-presets.js";

const expectedIds = [
  "game-boy-4-color",
  "nes-style",
  "16-bit-console",
  "modern-high-detail",
  "minimalist-icon",
  "isometric-tile-set",
] as const;

test("the style preset catalog publishes the six stable resource IDs", () => {
  expect(stylePresetIds).toEqual(expectedIds);
});

test.each(expectedIds)("%s round-trips into SetStyleBible without changing the demo art", (id) => {
  const preset = getStylePreset(id);
  const wire = JSON.parse(JSON.stringify(preset));
  const bible = styleBibleSchema.parse(wire.bible);
  expect(bible).toEqual(preset.bible);
  expect(bible.id).toBe(id);
  expect(wire.guidance).toEqual(preset.guidance);
  expect(preset.guidance.length).toBeGreaterThan(0);

  const artwork = new Uint8ClampedArray([216, 94, 34, 255, 14, 31, 56, 255]);
  const layer = createLayer({ id: "demo-ink" });
  const palette = createPalette({ id: "demo-palette" });
  const sprite = createSprite({
    id: "demo-sprite",
    width: 2,
    height: 1,
    paletteId: palette.id,
    layers: [layer],
    cels: [
      createCel({ layerId: layer.id, frameIndex: 0, buffer: createRgbaBuffer(2, 1, artwork) }),
    ],
  });
  const project = createProject({ id: "demo-project", sprites: [sprite], palettes: [palette] });
  const before = serializeProject(project);
  const history = new History(project);
  history.execute({ type: "SetStyleBible", params: { bible, spriteIds: [sprite.id] } });

  expect(project.styleBibles).toEqual([preset.bible]);
  expect(project.sprites[0]).toMatchObject({ id: "demo-sprite", styleBibleId: id });
  expect(renderFrames(project, sprite.id).map(({ image }) => image.data)).toEqual([artwork]);
  history.undo();
  expect(serializeProject(project)).toBe(before);
});

test("Game Boy has four visible shades in one ramp", () => {
  const { bible } = getStylePreset("game-boy-4-color");
  expect(bible.palette).toHaveLength(4);
  expect(bible.palette.every(({ a }) => a === 255)).toBe(true);
  expect(bible.ramps).toEqual([bible.palette]);
});

test("NES shows four three-color subpalettes within a twelve-visible-color sprite style", () => {
  const { bible, guidance } = getStylePreset("nes-style");
  expect(bible.palette).toHaveLength(12);
  expect(bible.palette.every(({ a }) => a === 255)).toBe(true);
  expect(bible.ramps?.map((ramp) => ramp.length)).toEqual([3, 3, 3, 3]);
  expect(bible.ramps?.flat()).toEqual(bible.palette);
  expect(guidance.join(" ")).toMatch(/12 visible colors.*single subpalette.*transparent/i);
});

test("the 16-bit palette fits fifteen visible swatches on a 5-bit-per-channel grid", () => {
  const { bible } = getStylePreset("16-bit-console");
  const rgb555Channels = Array.from({ length: 32 }, (_, value) => (value << 3) | (value >> 2));
  expect(bible.palette).toHaveLength(15);
  for (const { r, g, b, a } of bible.palette) {
    expect(a).toBe(255);
    expect(rgb555Channels).toEqual(expect.arrayContaining([r, g, b]));
  }
});

test("editing nested preset colors or guidance cannot change later copies", () => {
  const preset = getStylePreset("game-boy-4-color");
  const original = JSON.stringify(preset);
  const swatch = preset.bible.palette[0];
  const rampShade = preset.bible.ramps?.[0]?.[0];
  if (!swatch || !rampShade) throw new Error("Expected a Game Boy swatch and ramp");
  swatch.r = 255;
  rampShade.b = 255;
  preset.guidance[0] = "A local edit.";

  expect(JSON.stringify(getStylePreset("game-boy-4-color"))).toBe(original);
});
