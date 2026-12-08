import { expect, test } from "vitest";
import { applyPatch, History, invertPatch } from "./commands/index.js";
import { rootPatch } from "./commands/patch.js";
import { composeWithReferences } from "./compositor/index.js";
import {
  encodePng,
  exportApng,
  exportGif,
  exportPng,
  exportSpriteSheet,
  renderFrames,
} from "./formats/index.js";
import {
  createCel,
  createLayer,
  createPalette,
  createProject,
  createReferenceAsset,
  createRgbaBuffer,
  createSprite,
  serializeProject,
} from "./index.js";
import { encodeBase64 } from "./model/base64.js";

test("a reference survives command staging but leaves the actual pixels of every artwork export unchanged", () => {
  const palette = createPalette({ id: "palette" });
  const sprite = createSprite({
    id: "sprite",
    width: 1,
    height: 1,
    paletteId: palette.id,
    layers: [createLayer({ id: "ink" })],
    cels: [
      createCel({
        layerId: "ink",
        frameIndex: 0,
        buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([9, 7, 4, 255])),
      }),
    ],
  });
  const original = createProject({ id: "p", palettes: [palette], sprites: [sprite] });
  const png = encodePng({ width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 255, 255]) });
  const { assetId, asset } = createReferenceAsset(png, "image/png");
  const project = createProject({
    ...original,
    assets: { [assetId]: asset },
    sprites: [
      {
        ...sprite,
        references: [
          {
            id: "ref",
            name: "Visible overlay",
            assetId,
            x: 0,
            y: 0,
            scale: 1,
            rotation: 0,
            flipH: false,
            flipV: false,
            opacity: 100,
            visible: true,
            locked: false,
            placement: "above",
            sourceInfo: { width: 1, height: 1, mime: "image/png", hash: assetId },
          },
        ],
      },
    ],
  });
  const history = new History(project);
  history.execute({
    type: "SetFrameDuration",
    params: { spriteId: sprite.id, frameIndex: 0, durationMs: 223 },
  });
  history.undo();
  expect(project.sprites[0]?.references?.[0]?.assetId).toBe(assetId);
  expect(project.assets?.[assetId]?.bytes).toEqual(png);
  expect(renderFrames(project, sprite.id)).toEqual(renderFrames(original, sprite.id));
  for (const exporter of [exportPng, exportSpriteSheet, exportGif, exportApng])
    expect(exporter(project, sprite.id)).toEqual(exporter(original, sprite.id));
});

test("ordinary structural edits do not retain unchanged reference bytes in Undo", () => {
  const palette = createPalette({ id: "palette" });
  const sprite = createSprite({ id: "sprite", width: 1, height: 1, paletteId: palette.id });
  const { assetId, asset } = createReferenceAsset(new Uint8Array(32768), "image/png");
  const project = createProject({
    palettes: [palette],
    sprites: [sprite],
    assets: { [assetId]: asset },
  });
  const before = serializeProject(project);
  const history = new History(project, { memoryBudgetBytes: 4096 });
  history.execute({
    type: "SetFrameDuration",
    params: { spriteId: sprite.id, frameIndex: 0, durationMs: 225 },
  });
  expect(history.undoCount).toBe(1);
  history.undo();
  expect(serializeProject(project)).toBe(before);
});

test("a whole-project patch atomically adds and removes the optional asset store", () => {
  const project = createProject({ id: "project" });
  const original = serializeProject(project);
  const { assetId, asset } = createReferenceAsset(new Uint8Array([4]), "image/png");
  const updated = createProject({ ...project, assets: { [assetId]: asset } });
  const patch = rootPatch(project, updated);
  applyPatch(project, patch);
  expect(serializeProject(project)).toBe(serializeProject(updated));
  applyPatch(project, invertPatch(patch));
  expect(serializeProject(project)).toBe(original);
  expect(Object.hasOwn(project, "assets")).toBe(false);
});

test("snapshot writer rejects reference bytes that no longer match their address", () => {
  const { assetId, asset } = createReferenceAsset(new Uint8Array([4]), "image/png");
  const project = createProject({ assets: { [assetId]: asset } });
  const stored = project.assets?.[assetId];
  if (!stored) throw new Error("Missing fixture asset");
  stored.bytes[0] = 5;
  expect(() => serializeProject(project)).toThrow(/hash mismatch/i);
});

test("command-backed references are visible only through explicit compose instructions", () => {
  const palette = createPalette({ id: "palette" });
  const sprite = createSprite({ id: "sprite", width: 1, height: 1, paletteId: palette.id });
  const project = createProject({ palettes: [palette], sprites: [sprite] });
  const png = encodePng({ width: 1, height: 1, data: new Uint8ClampedArray([220, 30, 110, 255]) });
  const { assetId } = createReferenceAsset(png, "image/png");
  const history = new History(project);
  const unadorned = serializeProject(project);
  history.execute({
    type: "AddReference",
    params: {
      spriteId: sprite.id,
      reference: {
        id: "overlay",
        name: "Overlay",
        assetId,
        x: -2,
        y: 4,
        scale: 0.5,
        rotation: 90,
        flipH: false,
        flipV: true,
        opacity: 50,
        placement: "above",
        visible: true,
        locked: false,
        sourceInfo: { width: 1, height: 1, mime: "image/png", hash: assetId },
      },
      asset: { mime: "image/png", encoding: "base64", data: encodeBase64(png) },
    },
  });
  const active = project.sprites[0];
  if (!active) throw new Error("Missing fixture sprite");
  expect(composeWithReferences(active, 0).references).toEqual({ below: [], above: [], side: [] });
  const result = composeWithReferences(active, 0, { includeReferences: true });
  expect(result.references.above).toMatchObject([
    { id: "overlay", x: -2, y: 4, scale: 0.5, rotation: 90 },
  ]);
  expect(result.art.data).toEqual(new Uint8ClampedArray(4));
  expect(exportPng(project, sprite.id)).toEqual(
    encodePng({ width: 1, height: 1, data: new Uint8ClampedArray(4) }),
  );
  history.undo();
  expect(serializeProject(project)).toBe(unadorned);
  history.redo();
  expect(project.sprites[0]?.references?.map((reference) => reference.id)).toEqual(["overlay"]);
});
