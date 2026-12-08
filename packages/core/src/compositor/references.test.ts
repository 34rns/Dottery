import { expect, test } from "vitest";
import {
  decodePng,
  encodePng,
  exportApng,
  exportGif,
  exportPng,
  exportSpriteSheet,
} from "../formats/index.js";
import {
  composeWithReferences,
  createCel,
  createLayer,
  createPalette,
  createProject,
  createReferenceAsset,
  createSprite,
  type RefImage,
} from "../index.js";
import { fromAscii, toAscii } from "../raster/ascii.js";

const red = { r: 255, g: 0, b: 0, a: 255 };
const green = { r: 0, g: 255, b: 0, a: 255 };
const clear = { r: 0, g: 0, b: 0, a: 0 };
const legend = { R: red, G: green, g: { ...green, a: 128 }, ".": clear };

function fixture() {
  const palette = createPalette({ id: "palette", colors: [clear, red, green] });
  const layer = createLayer({ id: "ink" });
  const png = encodePng({
    width: 2,
    height: 1,
    data: new Uint8ClampedArray([0, 255, 0, 255, 0, 255, 0, 255]),
  });
  const { assetId, asset } = createReferenceAsset(png, "image/png");
  const reference = (id: string, placement: RefImage["placement"], visible = true): RefImage => ({
    id,
    name: id,
    placement,
    visible,
    assetId,
    x: 0,
    y: 0,
    scale: 1,
    rotation: 0,
    flipH: false,
    flipV: false,
    opacity: 100,
    locked: false,
    sourceInfo: { width: 2, height: 1, mime: "image/png", hash: assetId },
  });
  const references = [
    reference("below-first", "below"),
    { ...reference("above", "above"), opacity: 42, tintMode: "posterize" },
    reference("below-hidden", "below", false),
    reference("side", "side"),
    reference("below-last", "below"),
    reference("above-opaque", "above"),
  ] satisfies RefImage[];
  const sprite = createSprite({
    id: "sprite",
    width: 2,
    height: 1,
    paletteId: palette.id,
    colorMode: "indexed",
    layers: [layer],
    frames: [
      { index: 0, durationMs: 100 },
      { index: 1, durationMs: 100 },
    ],
    cels: [
      createCel({ layerId: layer.id, frameIndex: 0, buffer: fromAscii(".G", { ".": 0, G: 2 }) }),
      createCel({ layerId: layer.id, frameIndex: 1, buffer: fromAscii("R.", { ".": 0, R: 1 }) }),
    ],
    references,
  });
  return { palette, sprite, asset, assetId, references };
}

test("only collects opt-in references and keeps the indexed onion composite exact", () => {
  const { palette, sprite, references } = fixture();
  const options = {
    palette,
    onionSkin: { previous: 1, next: 0, opacity: 128, previousTint: green, nextTint: red },
  };
  const defaultResult = composeWithReferences(sprite, 1, options);
  expect(toAscii(defaultResult.art, legend)).toBe("Rg");
  expect(defaultResult.references).toEqual({ below: [], above: [], side: [] });
  expect(composeWithReferences(sprite, 1, { ...options, includeReferences: false })).toEqual(
    defaultResult,
  );
  const preview = composeWithReferences(sprite, 1, { ...options, includeReferences: true });
  expect(preview.art).toEqual(defaultResult.art);
  expect(preview.references).toEqual({
    below: [references[0], references[2], references[4]],
    above: [references[1], references[5]],
    side: [references[3]],
  });
});

test("returns independent artwork, reference arrays, and nested render metadata", () => {
  const { palette, sprite, references } = fixture();
  const options = { palette, includeReferences: true };
  const preview = composeWithReferences(sprite, 1, options);
  const below = preview.references.below[0];
  if (!below) throw new Error("Missing fixture reference");
  below.sourceInfo.width = 1;
  below.visible = false;
  preview.references.below.reverse();
  preview.art.data.fill(0);
  expect(sprite.references).toEqual(references);
  expect(toAscii(composeWithReferences(sprite, 1, options).art, legend)).toBe("R.");
});

test("preview instructions do not leak into PNG, sheet, GIF, or APNG bytes", () => {
  const { palette, sprite, asset, assetId } = fixture();
  const project = createProject({
    palettes: [palette],
    sprites: [sprite],
    assets: { [assetId]: asset },
  });
  const { references: _, ...plainSprite } = sprite;
  const plainProject = createProject({ palettes: [palette], sprites: [plainSprite] });
  const preview = composeWithReferences(sprite, 1, { palette, includeReferences: true });
  expect(preview.references.above.at(-1)?.id).toBe("above-opaque");
  const options = { frames: [1] };
  const png = exportPng(project, sprite.id, options);
  expect([...decodePng(png).data]).toEqual([255, 0, 0, 255, 0, 0, 0, 0]);
  expect(png).toEqual(exportPng(plainProject, sprite.id, options));
  for (const exportArtwork of [exportSpriteSheet, exportGif, exportApng])
    expect(exportArtwork(project, sprite.id)).toEqual(exportArtwork(plainProject, sprite.id));
});
