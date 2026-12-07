import { describe, expect, it } from "vitest";
import { createLinkedCel } from "../model/factories.js";
import type { Cel, Layer, Palette, RGBA, Sprite } from "../model/schemas.js";
import { Compositor } from "./index.js";
import { getLayerVersion, touchLayer } from "./versions.js";

const red: RGBA = { r: 255, g: 0, b: 0, a: 255 };
const blue: RGBA = { r: 0, g: 0, b: 255, a: 255 };
const clear: RGBA = { r: 0, g: 0, b: 0, a: 0 };

function layer(id: string, changes: Partial<Layer> = {}): Layer {
  return {
    id,
    name: id,
    type: "image",
    visible: true,
    locked: false,
    opacity: 255,
    blendMode: "normal",
    ...changes,
  };
}

function pixel(layerId: string, color: RGBA = red, frameIndex = 0): Cel {
  return {
    layerId,
    frameIndex,
    x: 0,
    y: 0,
    buffer: {
      colorMode: "rgba",
      width: 1,
      height: 1,
      data: new Uint8ClampedArray([color.r, color.g, color.b, color.a]),
    },
  };
}

function sprite(
  layers: Layer[] = [layer("leaf")],
  cels: Cel[] = [pixel("leaf")],
  changes: Partial<Sprite> = {},
): Sprite {
  return {
    id: "sprite",
    name: "Sprite",
    width: 1,
    height: 1,
    colorMode: "rgba",
    paletteId: "palette",
    layers,
    cels,
    frames: [{ index: 0, durationMs: 100 }],
    tags: [],
    pixelAspect: { x: 1, y: 1 },
    gridSettings: { w: 1, h: 1, offsetX: 0, offsetY: 0 },
    ...changes,
  };
}

describe("intrinsic compositor cache and runtime revisions", () => {
  it("actually reuses completed renders and accounts for the final retained RGBA bytes", () => {
    const engine = new Compositor();
    const input = sprite();
    expect(Array.from(engine.composite(input, 0).data)).toEqual([255, 0, 0, 255]);
    expect(engine.cacheBytes).toBe(8); // One intrinsic leaf and one completed frame.
    const misses = engine.cacheMisses;
    const hits = engine.cacheHits;
    expect(misses).toBeGreaterThan(0);
    expect(Array.from(engine.composite(input, 0).data)).toEqual([255, 0, 0, 255]);
    expect(engine.cacheHits).toBeGreaterThan(hits);
    expect(engine.cacheMisses).toBe(misses);
  });

  it("owns returned bytes independently of cels, cached frames and previous outputs", () => {
    const engine = new Compositor();
    const input = sprite();
    const first = engine.composite(input, 0);
    first.data.fill(17);
    first.width = 2;
    const second = engine.composite(input, 0);
    expect(second.width).toBe(1);
    expect(Array.from(second.data)).toEqual([255, 0, 0, 255]);
    expect(Array.from(input.cels[0]?.buffer.data ?? [])).toEqual([255, 0, 0, 255]);
    expect(second.data.buffer).not.toBe(first.data.buffer);
  });

  it("invalidates touched bytes through all group descendants", () => {
    const engine = new Compositor();
    const child = pixel("leaf");
    const input = sprite(
      [layer("group", { type: "group", opacity: 128 }), layer("leaf", { parentId: "group" })],
      [child],
    );
    expect(Array.from(engine.composite(input, 0).data)).toEqual([255, 0, 0, 128]);
    child.buffer.data.set([0, 0, 255, 255]);
    touchLayer(input, "leaf");
    expect(Array.from(engine.composite(input, 0).data)).toEqual([0, 0, 255, 128]);
  });

  it("reuses the same leaf intrinsic image against a changed backdrop", () => {
    const engine = new Compositor();
    const bottom = pixel("bottom");
    const input = sprite(
      [layer("bottom"), layer("top", { blendMode: "multiply" })],
      [bottom, pixel("top", blue)],
    );
    expect(Array.from(engine.composite(input, 0).data)).toEqual([0, 0, 0, 255]);
    bottom.buffer.data.set([255, 255, 255, 255]);
    touchLayer(input, "bottom");
    const hits = engine.cacheHits;
    expect(Array.from(engine.composite(input, 0).data)).toEqual([0, 0, 255, 255]);
    expect(engine.cacheHits).toBeGreaterThan(hits);
  });

  it("reuses an isolated group's intrinsic image against a changed backdrop", () => {
    const engine = new Compositor();
    const bottom = pixel("bottom");
    const input = sprite(
      [
        layer("bottom"),
        layer("group", { type: "group", blendMode: "multiply", opacity: 128 }),
        layer("top", { parentId: "group" }),
      ],
      [bottom, pixel("top", blue)],
    );
    expect(Array.from(engine.composite(input, 0).data)).toEqual([127, 0, 0, 255]);
    bottom.buffer.data.set([255, 255, 255, 255]);
    touchLayer(input, "bottom");
    const hits = engine.cacheHits;
    expect(Array.from(engine.composite(input, 0).data)).toEqual([127, 127, 255, 255]);
    expect(engine.cacheHits).toBeGreaterThan(hits);
  });

  it("invalidates linked cels in distinct layers and frames sharing edited bytes", () => {
    const engine = new Compositor();
    const owner = pixel("owner");
    const link = createLinkedCel(owner, { layerId: "link", frameIndex: 1 });
    const input = sprite([layer("owner"), layer("link")], [owner, link], {
      frames: [
        { index: 0, durationMs: 100 },
        { index: 1, durationMs: 100 },
      ],
    });
    engine.composite(input, 0);
    expect(Array.from(engine.composite(input, 1).data)).toEqual([255, 0, 0, 255]);
    owner.buffer.data.set([0, 0, 255, 255]);
    touchLayer(input, "owner");
    touchLayer(input, "link");
    expect(Array.from(engine.composite(input, 0).data)).toEqual([0, 0, 255, 255]);
    expect(Array.from(engine.composite(input, 1).data)).toEqual([0, 0, 255, 255]);
  });

  it("keys dimensions, offsets, visibility, opacity, blend and buffer replacement by current values", () => {
    const engine = new Compositor();
    const source = pixel("leaf");
    const leaf = layer("leaf");
    const input = sprite([leaf], [source]);
    engine.composite(input, 0);
    leaf.opacity = 128;
    expect(Array.from(engine.composite(input, 0).data)).toEqual([255, 0, 0, 128]);
    leaf.visible = false;
    expect(Array.from(engine.composite(input, 0).data)).toEqual([0, 0, 0, 0]);
    leaf.visible = true;
    leaf.blendMode = "erase";
    expect(Array.from(engine.composite(input, 0).data)).toEqual([0, 0, 0, 0]);
    leaf.blendMode = "normal";
    source.x = 1;
    expect(Array.from(engine.composite(input, 0).data)).toEqual([0, 0, 0, 0]);
    input.width = 2;
    expect(Array.from(engine.composite(input, 0).data)).toEqual([0, 0, 0, 0, 255, 0, 0, 128]);
    source.buffer = pixel("leaf", blue).buffer;
    expect(Array.from(engine.composite(input, 0).data)).toEqual([0, 0, 0, 0, 0, 0, 255, 128]);
  });

  it("keys current sibling order and group parentage", () => {
    const engine = new Compositor();
    const bottom = layer("bottom");
    const top = layer("top");
    const group = layer("group", { type: "group", visible: false });
    const input = sprite([bottom, top, group], [pixel("bottom"), pixel("top", blue)]);
    expect(Array.from(engine.composite(input, 0).data)).toEqual([0, 0, 255, 255]);
    input.layers = [top, bottom, group];
    expect(Array.from(engine.composite(input, 0).data)).toEqual([255, 0, 0, 255]);
    bottom.parentId = "group";
    expect(Array.from(engine.composite(input, 0).data)).toEqual([0, 0, 255, 255]);
  });

  it("keys palette channel edits in place, even when the sprite revision is unchanged", () => {
    const engine = new Compositor();
    const input = sprite(
      [layer("leaf")],
      [
        {
          ...pixel("leaf"),
          buffer: { colorMode: "indexed", width: 1, height: 1, data: new Uint8Array([1]) },
        },
      ],
      { colorMode: "indexed" },
    );
    const palette: Palette = { id: "palette", name: "Palette", colors: [clear, { ...red }] };
    expect(Array.from(engine.composite(input, 0, { palette }).data)).toEqual([255, 0, 0, 255]);
    palette.colors[1] = { ...blue, a: 127 };
    expect(Array.from(engine.composite(input, 0, { palette }).data)).toEqual([0, 0, 255, 127]);
  });

  it("keys onion options and ghost frame revisions and owns cached onion output", () => {
    const engine = new Compositor();
    const ghost = pixel("leaf");
    const input = sprite([layer("leaf")], [ghost], {
      frames: [
        { index: 0, durationMs: 100 },
        { index: 1, durationMs: 100 },
      ],
    });
    const onionSkin = { previous: 1, next: 0, opacity: 128, previousTint: blue, nextTint: red };
    const first = engine.composite(input, 1, { onionSkin });
    expect(Array.from(first.data)).toEqual([0, 0, 255, 128]);
    first.data.fill(0);
    const hits = engine.cacheHits;
    expect(Array.from(engine.composite(input, 1, { onionSkin }).data)).toEqual([0, 0, 255, 128]);
    expect(engine.cacheHits).toBeGreaterThan(hits);
    onionSkin.opacity = 255;
    expect(Array.from(engine.composite(input, 1, { onionSkin }).data)).toEqual([0, 0, 255, 255]);
    ghost.buffer.data[3] = 127;
    touchLayer(input, "leaf");
    expect(Array.from(engine.composite(input, 1, { onionSkin }).data)).toEqual([0, 0, 255, 127]);
  });

  it("never reuses cache entries across structural sprite identity replacement", () => {
    const engine = new Compositor();
    const input = sprite();
    engine.composite(input, 0);
    const replacement = sprite();
    const misses = engine.cacheMisses;
    expect(Array.from(engine.composite(replacement, 0).data)).toEqual([255, 0, 0, 255]);
    expect(engine.cacheMisses).toBeGreaterThan(misses);
  });

  it("evicts least-recently-used output at 64 MiB, includes final frames, and clear releases bytes", () => {
    const engine = new Compositor();
    const input = sprite([layer("leaf")], [], {
      width: 2048,
      height: 2048,
      frames: Array.from({ length: 5 }, (_, index) => ({ index, durationMs: 100 })),
    });
    for (let index = 0; index < 4; index++) engine.composite(input, index);
    expect(engine.cacheBytes).toBe(64 * 1024 * 1024);
    engine.composite(input, 0); // Keep zero; evict one when the fifth full-sized frame arrives.
    engine.composite(input, 4);
    expect(engine.cacheBytes).toBe(64 * 1024 * 1024);
    const misses = engine.cacheMisses;
    engine.composite(input, 0);
    expect(engine.cacheMisses).toBe(misses);
    engine.composite(input, 1);
    expect(engine.cacheMisses).toBeGreaterThan(misses);
    engine.clear();
    expect(engine.cacheBytes).toBe(0);
    const afterClear = engine.cacheMisses;
    engine.composite(input, 1);
    expect(engine.cacheMisses).toBeGreaterThan(afterClear);
  });

  it("still validates malformed calls before using otherwise valid cached bytes", () => {
    const engine = new Compositor();
    const source = pixel("leaf");
    const input = sprite([layer("leaf")], [source]);
    engine.composite(input, 0);
    source.buffer.width = 2;
    expect(() => engine.composite(input, 0)).toThrow();
  });

  it("keeps revisions transient, per-sprite, and layer-specific", () => {
    const input = sprite([layer("leaf"), layer("other")]);
    const before = Object.keys(input).sort();
    expect(getLayerVersion(input, "leaf")).toBe(0);
    touchLayer(input, "leaf");
    touchLayer(input, "leaf");
    expect(getLayerVersion(input, "leaf")).toBe(2);
    expect(getLayerVersion(input, "other")).toBe(0);
    expect(getLayerVersion(sprite(), "leaf")).toBe(0);
    expect(Object.keys(input).sort()).toEqual(before);
    expect(() => touchLayer(input, "absent")).toThrow();
    expect(() => getLayerVersion(input, " ")).toThrow();
  });
});
