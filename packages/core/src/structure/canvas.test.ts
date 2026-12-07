import { describe, expect, it } from "vitest";
import { composite } from "../compositor/index.js";
import {
  createCel,
  createIndexedBuffer,
  createLayer,
  createLinkedCel,
  createRgbaBuffer,
} from "../model/factories.js";
import type { BlendMode } from "../model/schemas.js";
import { cel, fixture, sprite, stage } from "./test-utils.js";

function visibleFixture() {
  const project = fixture();
  const s = sprite(project);
  s.width = 3;
  s.height = 2;
  s.cels = [
    createCel({
      layerId: "a",
      frameIndex: 0,
      buffer: createRgbaBuffer(2, 1, Uint8ClampedArray.from([255, 0, 0, 255, 0, 255, 0, 128])),
    }),
    createCel({
      layerId: "b",
      frameIndex: 0,
      x: 1,
      buffer: createRgbaBuffer(1, 1, Uint8ClampedArray.from([0, 0, 255, 255])),
    }),
  ];
  return project;
}

describe("canvas staging", () => {
  it.each([
    ["top-left", 0, 0],
    ["top", 1, 0],
    ["top-right", 3, 0],
    ["left", 0, -1],
    ["center", 1, -1],
    ["right", 3, -1],
    ["bottom-left", 0, -2],
    ["bottom", 1, -2],
    ["bottom-right", 3, -2],
  ] as const)(
    "resizes with %s anchor, including odd deltas and preserved source data",
    (anchor, dx, dy) => {
      const original = fixture();
      const result = stage(original, {
        type: "ResizeCanvas",
        params: { spriteId: "sprite", width: 7, height: 1, anchor },
      });
      expect([sprite(result).width, sprite(result).height]).toEqual([7, 1]);
      expect(sprite(result).cels.map(({ x, y }) => [x, y])).toEqual([
        [-2 + dx, 1 + dy],
        [3 + dx, -1 + dy],
        [1 + dx, 2 + dy],
      ]);
      expect([...cel(result, "a", 0).buffer.data]).toEqual([255, 0, 0, 255, 0, 0, 0, 0]);
      expect(cel(result, "a", 1).buffer).toBe(cel(result, "a", 0).buffer);
    },
  );

  it("scales exact RGBA bytes once per owner and each linked cel's own offsets", () => {
    const result = stage(fixture(), {
      type: "ScaleSprite",
      params: { spriteId: "sprite", factor: 2 },
    });
    expect([sprite(result).width, sprite(result).height]).toEqual([8, 6]);
    expect(sprite(result).cels.map(({ x, y }) => [x, y])).toEqual([
      [-4, 2],
      [6, -2],
      [2, 4],
    ]);
    expect(cel(result, "a", 1).buffer).toBe(cel(result, "a", 0).buffer);
    expect(cel(result, "a", 0).buffer).toMatchObject({ width: 4, height: 2 });
    expect([...cel(result, "a", 0).buffer.data]).toEqual([
      255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 0, 0,
      0, 0, 0, 0, 0, 0,
    ]);
  });

  it("scales indexed indices exactly and rejects owner dimensions outside the model", () => {
    const original = fixture();
    const s = sprite(original);
    s.colorMode = "indexed";
    original.palettes[0]?.colors.push({ r: 5, g: 6, b: 7, a: 128 });
    const owner = createCel({
      layerId: "a",
      frameIndex: 0,
      buffer: createIndexedBuffer(2, 1, Uint8Array.from([1, 0])),
    });
    s.cels = [owner, createLinkedCel(owner, { layerId: "b", frameIndex: 1, x: -3, y: 2 })];
    const result = stage(original, {
      type: "ScaleSprite",
      params: { spriteId: "sprite", factor: 2 },
    });
    expect([...cel(result, "a", 0).buffer.data]).toEqual([1, 1, 0, 0, 1, 1, 0, 0]);
    expect([cel(result, "b", 1).x, cel(result, "b", 1).y]).toEqual([-6, 4]);
    expect(() =>
      stage(original, { type: "ScaleSprite", params: { spriteId: "sprite", factor: 2048 } }),
    ).toThrow();
    s.width = 1;
    s.height = 1;
    expect(() =>
      stage(original, { type: "ScaleSprite", params: { spriteId: "sprite", factor: 2048 } }),
    ).toThrow();
  });

  it("trims to the union of rendered positive alpha across frames, ignoring hidden/erased pixels", () => {
    const original = visibleFixture();
    const s = sprite(original);
    s.cels.push(
      createCel({
        layerId: "a",
        frameIndex: 1,
        x: 2,
        y: 1,
        buffer: createRgbaBuffer(1, 1, Uint8ClampedArray.from([3, 4, 5, 1])),
      }),
    );
    const result = stage(original, { type: "TrimSprite", params: { spriteId: "sprite" } });
    expect([sprite(result).width, sprite(result).height]).toEqual([3, 2]);
    s.layers[0] = { ...(s.layers[0] as ReturnType<typeof createLayer>), visible: false };
    const cropped = stage(original, { type: "TrimSprite", params: { spriteId: "sprite" } });
    expect([sprite(cropped).width, sprite(cropped).height]).toEqual([1, 1]);
    expect([cel(cropped, "b", 0).x, cel(cropped, "b", 0).y]).toEqual([0, 0]);
    expect([cel(cropped, "a", 0).x, cel(cropped, "a", 0).y]).toEqual([-1, 0]);
    s.layers[1] = { ...(s.layers[1] as ReturnType<typeof createLayer>), blendMode: "erase" };
    const empty = stage(original, { type: "TrimSprite", params: { spriteId: "sprite" } });
    expect([sprite(empty).width, sprite(empty).height]).toEqual([1, 1]);
    expect([cel(empty, "b", 0).x, cel(empty, "b", 0).y]).toEqual([1, 0]);
  });

  it("flatten renders every frame, replaces all layers, and owns each output", () => {
    const original = visibleFixture();
    const result = stage(original, {
      type: "Flatten",
      params: { spriteId: "sprite", layerId: "flat", name: "Flattened" },
    });
    expect(sprite(result).layers).toEqual([
      {
        id: "flat",
        name: "Flattened",
        type: "image",
        visible: true,
        locked: false,
        opacity: 255,
        blendMode: "normal",
      },
    ]);
    expect(sprite(result).cels.map(({ x, y, linkedTo }) => [x, y, linkedTo])).toEqual([
      [0, 0, undefined],
      [0, 0, undefined],
      [0, 0, undefined],
    ]);
    expect([...cel(result, "flat", 0).buffer.data]).toEqual([
      255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect([...cel(result, "flat", 1).buffer.data]).toEqual(Array(24).fill(0));
    expect(cel(result, "flat", 1).buffer.data).not.toBe(cel(result, "flat", 2).buffer.data);
    expect(() =>
      stage(original, { type: "Flatten", params: { spriteId: "sprite", layerId: "a" } }),
    ).toThrow();
  });

  it("merge down preserves lower metadata identity, bakes its pair, and preserves outside linked bytes", () => {
    const original = visibleFixture();
    const s = sprite(original);
    s.layers.push(createLayer({ id: "outside" }));
    const owner = s.cels[0];
    if (!owner) throw new Error("Missing owner");
    s.cels.push(createLinkedCel(owner, { layerId: "outside", frameIndex: 2, x: -3, y: 9 }));
    const result = stage(original, {
      type: "MergeDown",
      params: { spriteId: "sprite", layerId: "b" },
    });
    expect(sprite(result).layers.map(({ id }) => id)).toEqual(["a", "outside"]);
    expect(sprite(result).layers[0]).toMatchObject({
      name: "A",
      visible: true,
      opacity: 255,
      blendMode: "normal",
    });
    expect([...cel(result, "a", 0).buffer.data]).toEqual([
      255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(cel(result, "outside", 2).linkedTo).toBeUndefined();
    expect([...cel(result, "outside", 2).buffer.data]).toEqual([255, 0, 0, 255, 0, 255, 0, 128]);
    expect([cel(result, "outside", 2).x, cel(result, "outside", 2).y]).toEqual([-3, 9]);
  });

  it.each(["normal", "multiply", "screen", "overlay", "add", "subtract", "erase"] as BlendMode[])(
    "bakes %s pair in isolation from outside ancestors",
    (blendMode) => {
      const original = visibleFixture();
      const s = sprite(original);
      s.layers.push(createLayer({ id: "group", type: "group", visible: false, opacity: 8 }));
      for (const item of s.layers) if (item.id !== "group") item.parentId = "group";
      const upper = s.layers[1];
      if (upper) upper.blendMode = blendMode;
      const isolated = visibleFixture();
      const isolatedUpper = sprite(isolated).layers[1];
      if (isolatedUpper) isolatedUpper.blendMode = blendMode;
      const expected = composite(sprite(isolated), 0);
      const result = stage(original, {
        type: "MergeDown",
        params: { spriteId: "sprite", layerId: "b" },
      });
      expect(cel(result, "a", 0).buffer.data).toEqual(expected.data);
      expect(sprite(result).layers[0]?.parentId).toBe("group");
    },
  );

  it("indexed flatten and merge remap through the current palette", () => {
    const original = visibleFixture();
    const s = sprite(original);
    s.width = 2;
    s.height = 1;
    s.colorMode = "indexed";
    original.palettes[0]?.colors.push(
      { r: 255, g: 0, b: 0, a: 255 },
      { r: 0, g: 0, b: 255, a: 255 },
    );
    s.cels = [
      createCel({
        layerId: "a",
        frameIndex: 0,
        buffer: createIndexedBuffer(2, 1, Uint8Array.from([1, 1])),
      }),
      createCel({
        layerId: "b",
        frameIndex: 0,
        x: 1,
        buffer: createIndexedBuffer(1, 1, Uint8Array.from([2])),
      }),
    ];
    const merged = stage(original, {
      type: "MergeDown",
      params: { spriteId: "sprite", layerId: "b" },
    });
    expect([...cel(merged, "a", 0).buffer.data]).toEqual([1, 2]);
    const flat = stage(original, {
      type: "Flatten",
      params: { spriteId: "sprite", layerId: "flat" },
    });
    expect([...cel(flat, "flat", 0).buffer.data]).toEqual([1, 2]);
  });

  it("rejects merge when the immediately lower sibling is absent or is a group", () => {
    const original = visibleFixture();
    expect(() =>
      stage(original, { type: "MergeDown", params: { spriteId: "sprite", layerId: "a" } }),
    ).toThrow();
    sprite(original).layers.splice(1, 0, createLayer({ id: "group", type: "group" }));
    expect(() =>
      stage(original, { type: "MergeDown", params: { spriteId: "sprite", layerId: "b" } }),
    ).toThrow();
  });
});
