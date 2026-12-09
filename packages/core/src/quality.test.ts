import { expect, test } from "vitest";
import {
  createCel,
  createFrame,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "./model/factories.js";
import { serializeProject } from "./model/serialization.js";
import { buildQualityFix, critiqueSprite } from "./quality.js";

test("an entirely blank sprite fails the readability gate without grading its absent line work", () => {
  const palette = createPalette({ id: "palette" });
  const sprite = createSprite({ id: "blank", width: 4, height: 4, paletteId: palette.id });
  const project = createProject({ sprites: [sprite], palettes: [palette] });
  const report = critiqueSprite(
    project,
    { sprite_id: sprite.id },
    { categories: ["readability", "line"] },
  );
  expect(report.scores).toEqual({ readability: 80, line: null });
  expect(report.totals.high).toBe(1);
  expect(report.findings[0]).toMatchObject({
    code: "empty_silhouette",
    x: 0,
    y: 0,
    frame: 0,
    severity: "high",
  });
});

const red = { r: 255, g: 0, b: 0, a: 255 };
const green = { r: 0, g: 255, b: 0, a: 255 };
const dot = ({ r, g, b, a }: typeof red) =>
  createRgbaBuffer(1, 1, new Uint8ClampedArray([r, g, b, a]));

test("selected composite frames apply attached style and aligned reference rules without editing the project", () => {
  const palette = createPalette({ id: "palette" });
  const sprite = createSprite({
    id: "sprite",
    width: 1,
    height: 1,
    paletteId: palette.id,
    styleBibleId: "house",
    frames: [createFrame(), createFrame({ index: 1 })],
    layers: [createLayer({ id: "art" }), createLayer({ id: "guide", isGuide: true })],
    cels: [
      createCel({ layerId: "art", frameIndex: 0, buffer: dot(red) }),
      createCel({ layerId: "art", frameIndex: 1, buffer: dot(green) }),
      createCel({ layerId: "guide", frameIndex: 0, buffer: dot(green) }),
    ],
  });
  const project = createProject({
    sprites: [sprite],
    palettes: [palette],
    styleBibles: [{ id: "house", name: "House style", palette: [red] }],
  });
  const before = serializeProject(project);
  const rubric = { categories: ["reference", "style"] as ("reference" | "style")[] };
  const matching = critiqueSprite(project, { sprite_id: sprite.id, frames: [0] }, rubric, dot(red));
  expect(matching.scores).toEqual({ reference: 100, style: 100 });
  expect(matching.findings).toEqual([]);
  const different = critiqueSprite(
    project,
    { sprite_id: sprite.id, frames: [1] },
    rubric,
    dot(red),
  );
  expect(different.findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ category: "reference", frame: 1, x: 0, y: 0, width: 1, height: 1 }),
      expect.objectContaining({ category: "style", frame: 1, x: 0, y: 0, severity: "high" }),
    ]),
  );
  expect(serializeProject(project)).toBe(before);
});

test("linked image cells can be reviewed but cannot be automatically edited", () => {
  const palette = createPalette({ id: "palette" });
  const pixels = new Uint8ClampedArray(32);
  pixels.set([255, 0, 0, 255], 0);
  pixels.set([255, 0, 0, 255], 28);
  const source = createCel({
    layerId: "art",
    frameIndex: 0,
    buffer: createRgbaBuffer(8, 1, pixels),
  });
  const sprite = createSprite({
    id: "sprite",
    width: 8,
    height: 1,
    paletteId: palette.id,
    layers: [createLayer({ id: "art" })],
    frames: [createFrame(), createFrame({ index: 1 })],
    cels: [source, createLinkedCel(source, { layerId: "art", frameIndex: 1 })],
  });
  const project = createProject({ sprites: [sprite], palettes: [palette] });
  const scope = { sprite_id: sprite.id, layer: "art", frames: [0] };
  expect(critiqueSprite(project, scope, { categories: ["clusters"] }).repairs).toEqual([]);
  expect(() => buildQualityFix(project, scope, [{ kind: "orphan", frame: 0, x: 0, y: 0 }])).toThrow(
    /linked cel/,
  );
});

test("automatic repairs cannot break a matching tile seam at placed cel coordinates", () => {
  const palette = createPalette({ id: "palette" });
  const pixels = new Uint8ClampedArray(9 * 8 * 4);
  for (const x of [1, 8]) pixels.set([255, 0, 0, 255], (2 * 9 + x) * 4);
  const sprite = createSprite({
    id: "tile",
    width: 8,
    height: 8,
    paletteId: palette.id,
    layers: [createLayer({ id: "art" })],
    cels: [
      createCel({ layerId: "art", frameIndex: 0, x: -1, buffer: createRgbaBuffer(9, 8, pixels) }),
    ],
  });
  const project = createProject({
    sprites: [sprite],
    palettes: [palette],
    artBrief: { purpose: "tile" },
  });
  const scope = { sprite_id: sprite.id, layer: "art", frames: [0] };
  const before = serializeProject(project);
  expect(critiqueSprite(project, scope, { categories: ["clusters"] }).repairs).toEqual([]);
  expect(() => buildQualityFix(project, scope, [{ kind: "orphan", frame: 0, x: 1, y: 2 }])).toThrow(
    /sprite border/i,
  );
  expect(serializeProject(project)).toBe(before);
});
