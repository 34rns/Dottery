import { describe, expect, it } from "vitest";
import { createLinkedCel, createRgbaBuffer } from "../model/factories.js";
import type { BlendMode, Cel, Layer, Palette, RGBA, Sprite } from "../model/schemas.js";
import { fromAscii, toAscii } from "../raster/ascii.js";
import { type CompositeOptions, composite, compositeLayers } from "./index.js";

const clear: RGBA = { r: 0, g: 0, b: 0, a: 0 };
const red: RGBA = { r: 255, g: 0, b: 0, a: 255 };
const blue: RGBA = { r: 0, g: 0, b: 255, a: 255 };
const legend = { ".": clear, R: red, B: blue };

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

function cel(layerId: string, text: string, changes: Partial<Cel> = {}): Cel {
  return {
    layerId,
    frameIndex: 0,
    x: 0,
    y: 0,
    buffer: fromAscii(text, legend, "rgba"),
    ...changes,
  };
}

function sprite(layers: Layer[], cels: Cel[] = [], changes: Partial<Sprite> = {}): Sprite {
  return {
    id: "sprite",
    name: "Sprite",
    width: 3,
    height: 2,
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

function pixel(layerId: string, color: RGBA, changes: Partial<Cel> = {}): Cel {
  return cel(layerId, ".", {
    buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([color.r, color.g, color.b, color.a])),
    ...changes,
  });
}

const onePixel = { width: 1, height: 1 };
const frames = Array.from({ length: 5 }, (_, index) => ({ index, durationMs: 100 }));
const onion = {
  previous: 1,
  next: 1,
  opacity: 128,
  previousTint: red,
  nextTint: blue,
};

describe("compositor literal goldens", () => {
  it("composites bottom-to-top and clips integer offsets to the sprite canvas", () => {
    const input = sprite(
      [layer("bottom"), layer("top")],
      [cel("bottom", "RRR\nRRR"), cel("top", "RB\nBR", { x: -1, y: 1 })],
    );
    const output = composite(input, 0);
    expect([output.colorMode, output.width, output.height]).toEqual(["rgba", 3, 2]);
    expect(toAscii(output, legend)).toBe("RRR\nBRR");
  });

  it("leaves missing cels and tilemap metadata transparent and skips hidden roots", () => {
    const input = sprite(
      [layer("missing"), layer("tiles", { type: "tilemap" }), layer("hidden", { visible: false })],
      [cel("hidden", "RRR\nRRR")],
      { frames: frames.slice(0, 2) },
    );
    expect(toAscii(composite(input, 0), legend)).toBe("...\n...");
    expect(toAscii(composite(input, 1), legend)).toBe("...\n...");
  });

  it.each<[BlendMode, number[]]>([
    ["normal", [0xa7, 0x51, 0x8a, 0xae]],
    ["multiply", [0x7d, 0x49, 0x82, 0xae]],
    ["screen", [0xaa, 0x6b, 0xa6, 0xae]],
    ["overlay", [0x8b, 0x52, 0x9d, 0xae]],
    ["add", [0xb4, 0x74, 0xaf, 0xae]],
    ["subtract", [0x6f, 0x52, 0x7f, 0xae]],
    ["erase", [0x40, 0x80, 0xc0, 0x31]],
  ])("uses exact P3 straight-alpha %s with partial source and layer opacity", (mode, want) => {
    const input = sprite(
      [layer("back"), layer("front", { blendMode: mode, opacity: 197 })],
      [
        pixel("back", { r: 64, g: 128, b: 192, a: 96 }),
        pixel("front", { r: 208, g: 63, b: 117, a: 161 }),
      ],
      onePixel,
    );
    expect(Array.from(composite(input, 0).data)).toEqual(want);
  });

  it("does not quantize source alpha before applying layer opacity", () => {
    const input = sprite(
      [layer("leaf", { opacity: 128 })],
      [pixel("leaf", { r: 17, g: 39, b: 91, a: 1 })],
      onePixel,
    );
    expect(Array.from(composite(input, 0).data)).toEqual([17, 39, 91, 1]);
  });

  it("isolates noncontiguous nested descendants and applies each group's opacity once", () => {
    const input = sprite(
      [
        layer("back"),
        layer("outer", { type: "group", opacity: 128 }),
        layer("blue", { parentId: "inner" }),
        layer("red", { parentId: "inner" }),
        layer("inner", { parentId: "outer", type: "group", opacity: 128 }),
      ],
      [pixel("back", blue), pixel("red", red), pixel("blue", blue)],
      onePixel,
    );
    expect(Array.from(composite(input, 0).data)).toEqual([64, 0, 191, 255]);
  });

  it("skips all descendants of hidden or zero-opacity groups", () => {
    const input = sprite(
      [
        layer("back"),
        layer("hidden", { type: "group", visible: false }),
        layer("child", { parentId: "hidden" }),
        layer("zero", { type: "group", opacity: 0 }),
        layer("other", { parentId: "zero" }),
      ],
      [cel("back", "BBB\nBBB"), cel("child", "RRR\nRRR"), cel("other", "RRR\nRRR")],
    );
    expect(toAscii(composite(input, 0), legend)).toBe("BBB\nBBB");
  });

  it("renders selected sibling roots in array order while ignoring their external ancestors", () => {
    const input = sprite(
      [
        layer("parent", { type: "group", visible: false, opacity: 0 }),
        layer("lower", { parentId: "parent" }),
        layer("upper", { parentId: "parent" }),
        layer("outside"),
      ],
      [cel("lower", "RRR\nRRR"), cel("upper", "B", { x: 1 }), cel("outside", "BBB\nBBB")],
    );
    expect(toAscii(compositeLayers(input, 0, ["upper", "lower"]), legend)).toBe("RBR\nRRR");
    expect(toAscii(compositeLayers(input, 0, []), legend)).toBe("...\n...");
  });

  it("renders linked cels at their own offsets without mutating shared bytes", () => {
    const owner = cel("owner", "R");
    const link = createLinkedCel(owner, { layerId: "link", frameIndex: 0, x: 2, y: 1 });
    const input = sprite([layer("owner"), layer("link")], [owner, link]);
    expect(toAscii(composite(input, 0), legend)).toBe("R..\n..R");
    expect(link.buffer).toBe(owner.buffer);
    expect(Array.from(owner.buffer.data)).toEqual([255, 0, 0, 255]);
  });

  it("resolves index zero to transparent black and preserves palette alpha before opacity", () => {
    const palette: Palette = {
      id: "palette",
      name: "Palette",
      colors: [
        { r: 99, g: 88, b: 77, a: 0 },
        { r: 210, g: 50, b: 90, a: 127 },
      ],
    };
    const input = sprite(
      [layer("leaf", { opacity: 128 })],
      [
        cel("leaf", ".", {
          buffer: { colorMode: "indexed", width: 2, height: 1, data: new Uint8Array([0, 1]) },
        }),
      ],
      { width: 2, height: 1, colorMode: "indexed" },
    );
    expect(Array.from(composite(input, 0, { palette }).data)).toEqual([
      0, 0, 0, 0, 210, 50, 90, 64,
    ]);
    expect(Array.from(compositeLayers(input, 0, ["leaf"], { palette }).data)).toEqual([
      0, 0, 0, 0, 210, 50, 90, 64,
    ]);
  });

  it("places tinted previous then next ghosts behind the untinted current frame", () => {
    const input = sprite(
      [layer("leaf")],
      [
        cel("leaf", "RRR", { frameIndex: 0 }),
        cel("leaf", "R", { frameIndex: 1, x: 1 }),
        cel("leaf", "RRR", { frameIndex: 2 }),
      ],
      { height: 1, frames: frames.slice(0, 3) },
    );
    expect(Array.from(composite(input, 1, { onionSkin: onion }).data)).toEqual([
      85, 0, 170, 192, 255, 0, 0, 255, 85, 0, 170, 192,
    ]);
  });

  it("draws ghosts far-to-near, previous before next at equal distance", () => {
    const input = sprite(
      [layer("leaf")],
      [
        pixel("leaf", red, { frameIndex: 0 }),
        pixel("leaf", red, { frameIndex: 1 }),
        pixel("leaf", blue, { frameIndex: 4 }),
      ],
      { ...onePixel, frames },
    );
    expect(
      Array.from(composite(input, 2, { onionSkin: { ...onion, previous: 2, next: 2 } }).data),
    ).toEqual([182, 0, 73, 224]);
  });

  it("does not wrap ghosts beyond frame endpoints", () => {
    const input = sprite([layer("leaf")], [pixel("leaf", red, { frameIndex: 4 })], {
      ...onePixel,
      frames,
    });
    expect(
      Array.from(composite(input, 0, { onionSkin: { ...onion, previous: 32, next: 0 } }).data),
    ).toEqual([0, 0, 0, 0]);
  });

  it("multiplies ghost alpha, tint alpha and opacity in one half-up division", () => {
    const input = sprite([layer("leaf")], [pixel("leaf", { r: 1, g: 2, b: 3, a: 127 })], {
      ...onePixel,
      frames: frames.slice(0, 2),
    });
    expect(
      Array.from(
        composite(input, 1, {
          onionSkin: {
            ...onion,
            next: 0,
            opacity: 128,
            previousTint: { r: 17, g: 39, b: 91, a: 127 },
          },
        }).data,
      ),
    ).toEqual([17, 39, 91, 32]);
  });

  it("preserves current-frame bytes when no ghost frame is in range", () => {
    const input = sprite(
      [layer("leaf", { opacity: 1 })],
      [pixel("leaf", { r: 17, g: 39, b: 91, a: 1 })],
      onePixel,
    );
    expect(Array.from(composite(input, 0, { onionSkin: onion }).data)).toEqual([17, 39, 91, 0]);
  });
});

describe("compositor validates before rendering", () => {
  const empty = () => sprite([layer("leaf")], [], onePixel);
  it.each([-1, 1, 0.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid frame %s",
    (frame) => {
      expect(() => composite(empty(), frame)).toThrow();
    },
  );

  it.each([
    null,
    [],
    3,
    new Date(0),
    { unknown: 1 },
    { onionSkin: null },
    { onionSkin: { ...onion, previous: 33 } },
    { onionSkin: { ...onion, next: -1 } },
    { onionSkin: { ...onion, previous: 0.5 } },
    { onionSkin: { ...onion, opacity: 256 } },
    { onionSkin: { ...onion, previousTint: { ...red, a: -1 } } },
    { onionSkin: { ...onion, nextTint: { ...blue, extra: true } } },
  ])("rejects malformed options %#", (options) => {
    expect(() => composite(empty(), 0, options as CompositeOptions)).toThrow();
  });

  it("rejects malformed roots, duplicates, ancestors and unrelated siblings", () => {
    const input = sprite([
      layer("parent", { type: "group" }),
      layer("child", { parentId: "parent" }),
      layer("other"),
    ]);
    for (const ids of [["absent"], ["other", "other"], ["parent", "child"], ["child", "other"]]) {
      expect(() => compositeLayers(input, 0, ids)).toThrow();
    }
    expect(() => compositeLayers(input, 0, "other" as unknown as string[])).toThrow();
    expect(() => compositeLayers(input, 0, undefined as unknown as string[])).toThrow();
    expect(() =>
      compositeLayers(input, 0, [], { onionSkin: onion } as { palette?: Palette }),
    ).toThrow();
  });

  it("rejects invalid model graphs and hidden invalid cel data", () => {
    expect(() => composite(sprite([layer("leaf", { parentId: "absent" })]), 0)).toThrow();
    expect(() => composite(sprite([layer("leaf")], [cel("leaf", "R", { x: 0.5 })]), 0)).toThrow();
    expect(() =>
      composite(
        sprite(
          [layer("leaf", { visible: false })],
          [
            cel("leaf", ".", {
              buffer: { colorMode: "rgba", width: 1, height: 1, data: new Uint8ClampedArray(3) },
            }),
          ],
        ),
        0,
      ),
    ).toThrow();
  });

  it("requires matching valid indexed palettes and checks indices even in hidden frames", () => {
    const input = sprite(
      [layer("leaf", { visible: false })],
      [
        cel("leaf", ".", {
          buffer: { colorMode: "indexed", width: 1, height: 1, data: new Uint8Array([1]) },
        }),
      ],
      { ...onePixel, colorMode: "indexed" },
    );
    const palette: Palette = { id: "palette", name: "Palette", colors: [clear] };
    expect(() => composite(input, 0)).toThrow();
    expect(() => composite(input, 0, { palette: { ...palette, id: "wrong" } })).toThrow();
    expect(() => composite(input, 0, { palette: { ...palette, colors: [red] } })).toThrow();
    expect(() => composite(input, 0, { palette })).toThrow();
  });

  it("bounds layers and parent depth before allocating render images", () => {
    expect(() =>
      composite(sprite(Array.from({ length: 4097 }, (_, i) => layer(`l${i}`))), 0),
    ).toThrow(/4096/);
    const layers = Array.from({ length: 129 }, (_, i) =>
      layer(`l${i}`, {
        type: "group",
        ...(i === 0 ? {} : { parentId: `l${i - 1}` }),
      }),
    );
    expect(() => composite(sprite(layers), 0)).toThrow(/128/);
    expect(Array.from(composite(sprite(layers.slice(0, 128), [], onePixel), 0).data)).toEqual([
      0, 0, 0, 0,
    ]);
  });

  it("rejects conservative pixel work and scratch beyond the published limits", () => {
    const input = sprite(
      [layer("a"), layer("b"), layer("c")],
      [cel("a", "R"), cel("b", "B"), cel("c", "R")],
      { width: 2048, height: 2048 },
    );
    expect(() => composite(input, 0, { onionSkin: onion })).toThrow(/16,777,216/);
    const deep = sprite(
      [layer("outer", { type: "group" }), layer("inner", { type: "group", parentId: "outer" })],
      [],
      { width: 2048, height: 2048 },
    );
    expect(() => composite(deep, 0)).toThrow(/64 MiB/);
  });
});
