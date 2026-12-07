import {
  createCel,
  createFrame,
  createIndexedBuffer,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createSprite,
  serializeProject,
} from "@dottery/core";
import { History } from "@dottery/core/commands";
import { composite } from "@dottery/core/compositor";
import { fromAscii, toAscii } from "@dottery/core/raster";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { OnionControls } from "./OnionControls.js";
import { renderOnion } from "./onion.js";
import type { OnionSettings } from "./types.js";

const red = { r: 255, g: 0, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 255 };
const green = { r: 0, g: 255, b: 0, a: 255 };
const zero = { r: 0, g: 0, b: 0, a: 0 };
const legend = { ".": zero, R: red, B: blue, G: green };
const settings: OnionSettings = {
  enabled: true,
  previous: 1,
  next: 1,
  opacity: 255,
  previousTint: "#ff0000",
  nextTint: "#0000ff",
  position: "under",
  excludedLayers: [],
};

function fixture() {
  const palette = createPalette({ id: "palette", colors: [zero, green] });
  const source = createSprite({
    id: "sprite",
    width: 3,
    height: 1,
    paletteId: palette.id,
    layers: [createLayer({ id: "ink" })],
    frames: [0, 1, 2].map((index) => createFrame({ index })),
    cels: ["G..", ".G.", "..G"].map((art, frameIndex) =>
      createCel({
        layerId: "ink",
        frameIndex,
        buffer: fromAscii(art, legend, "rgba"),
      }),
    ),
  });
  return { source, palette };
}

function ascii(image: ReturnType<typeof renderOnion>) {
  return toAscii({ ...image, colorMode: "rgba" }, legend);
}

describe("transient onion display", () => {
  test("previous/current/next exact ASCII golden; returns only the three raster fields", () => {
    const { source, palette } = fixture();
    const image = renderOnion(source, palette, 1, settings);
    expect(ascii(image)).toBe("RGB");
    expect(Object.keys(image).sort()).toEqual(["data", "height", "width"]);
    expect(ascii(renderOnion(source, palette, 0, settings))).toBe("GB.");
    expect(ascii(renderOnion(source, palette, 2, settings))).toBe(".RG");
  });

  test("under and over use exact core alpha/tint math and order", () => {
    const { source, palette } = fixture();
    source.cels = [0, 1, 2].map((frameIndex) =>
      createCel({
        layerId: "ink",
        frameIndex,
        buffer: fromAscii(".G.", legend, "rgba"),
      }),
    );
    expect(ascii(renderOnion(source, palette, 1, settings))).toBe(".G.");
    expect(ascii(renderOnion(source, palette, 1, { ...settings, position: "over" }))).toBe(".B.");
    const translucent = { ...settings, opacity: 127, previousTint: "#f008", nextTint: "#00f8" };
    source.cels = source.cels.filter((cel) => cel.frameIndex !== 1);
    const expected = composite(source, 1, {
      palette,
      onionSkin: {
        previous: 1,
        next: 1,
        opacity: 127,
        previousTint: { ...red, a: 136 },
        nextTint: { ...blue, a: 136 },
      },
    });
    expect(renderOnion(source, palette, 1, translucent).data).toEqual(expected.data);
    expect([...expected.data.slice(4, 8)]).toEqual([108, 0, 147, 118]);
  });

  test("counts retain far-to-near previous-then-next order without wrapping", () => {
    const { source, palette } = fixture();
    const distant = { ...settings, previous: 2, next: 0 };
    expect(ascii(renderOnion(source, palette, 2, distant))).toBe("RRG");
    expect(ascii(renderOnion(source, palette, 1, { ...settings, previous: 0 }))).toBe(".GB");
    expect(ascii(renderOnion(source, palette, 1, { ...settings, next: 0 }))).toBe("RG.");
  });

  test("per-layer exclusions affect ghosts only, including group subtrees", () => {
    const { source, palette } = fixture();
    source.layers = [
      createLayer({ id: "group", type: "group" }),
      createLayer({ id: "ink", parentId: "group" }),
    ];
    for (const excludedLayers of [["ink"], ["group"]]) {
      expect(ascii(renderOnion(source, palette, 1, { ...settings, excludedLayers }))).toBe(".G.");
    }
  });

  test("linked cels and indexed colors remain valid with excluded owners", () => {
    const { palette } = fixture();
    const owner = createCel({
      layerId: "owner",
      frameIndex: 0,
      buffer: createIndexedBuffer(1, 1, new Uint8Array([1])),
    });
    const source = createSprite({
      width: 3,
      height: 1,
      paletteId: palette.id,
      colorMode: "indexed",
      layers: [createLayer({ id: "owner" }), createLayer({ id: "link" })],
      frames: [0, 1].map((index) => createFrame({ index })),
      cels: [owner, createLinkedCel(owner, { layerId: "link", frameIndex: 0, x: 2 })],
    });
    const project = createProject({ sprites: [source], palettes: [palette] });
    const history = new History(project);
    const spriteId = project.sprites[0]?.id;
    if (!spriteId) throw new Error("Expected project sprite");
    history.execute({
      type: "SetFrameDuration",
      params: { spriteId, frameIndex: 0, durationMs: 75 },
    });
    history.undo();
    const live = project.sprites[0];
    if (!live) throw new Error("Expected live sprite after structural undo");
    const before = serializeProject(project);
    const display = renderOnion(live, palette, 1, { ...settings, excludedLayers: ["owner"] });
    expect(ascii(display)).toBe("..R");
    display.data.fill(99);
    expect(serializeProject(project)).toBe(before);
    expect(history.undoCount).toBe(0);
    expect(history.redoCount).toBe(1);
    expect(live.cels[0]?.buffer.data).toBe(live.cels[1]?.buffer.data);
  });

  test("disabled, zero counts and zero opacity return independent committed pixels", () => {
    const { source, palette } = fixture();
    for (const overrides of [{ enabled: false }, { previous: 0, next: 0 }, { opacity: 0 }]) {
      const image = renderOnion(source, palette, 1, { ...settings, ...overrides });
      expect(ascii(image)).toBe(".G.");
      image.data.fill(0);
      expect(ascii(renderOnion(source, palette, 1, settings))).toBe("RGB");
    }
  });

  test("rejects invalid settings, frames and oversized ghost allocation before rendering", () => {
    const { source, palette } = fixture();
    for (const overrides of [
      { previous: 0.5 },
      { next: 33 },
      { opacity: -1 },
      { previousTint: "oops" },
    ]) {
      expect(() => renderOnion(source, palette, 1, { ...settings, ...overrides })).toThrow();
    }
    expect(() => renderOnion(source, palette, 0.5, settings)).toThrow();
    const large = createSprite({
      width: 2048,
      height: 2048,
      paletteId: palette.id,
      frames: source.frames,
      cels: [],
      layers: source.layers,
    });
    expect(() => renderOnion(large, palette, 1, settings)).toThrow(/bound|MiB/i);
  });

  test("native onion controls expose transient settings and layer switches without editing the source", () => {
    const { source, palette } = fixture();
    const project = createProject({ sprites: [source], palettes: [palette] });
    const before = serializeProject(project);
    const html = renderToStaticMarkup(
      createElement(OnionControls, { sprite: source, settings, onChange: () => {} }),
    );
    for (const label of [
      "Previous frames",
      "Next frames",
      "Previous tint",
      "Next tint",
      "Ghost opacity",
      "Ghost position",
      "Include layers in ghosts",
    ])
      expect(html).toContain(label);
    expect(html).toContain('type="checkbox"');
    expect(serializeProject(project)).toBe(before);
  });
});
