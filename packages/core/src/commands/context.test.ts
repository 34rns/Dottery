/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the referenced records. */
import { describe, expect, test } from "vitest";
import { encodeBase64 } from "../model/base64.js";
import { cloneProject } from "../model/clone.js";
import {
  createCel,
  createFrame,
  createIndexedBuffer,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import { serializeProject } from "../model/serialization.js";
import { toAscii } from "../raster/ascii.js";
import { getPixel } from "../raster/buffer.js";
import {
  applyPatch,
  createCommand,
  deserializeCommand,
  History,
  invertPatch,
  serializeBuffer,
  serializeCommand,
} from "./index.js";

const target = { spriteId: "sprite", layerId: "owner", frameIndex: 0 };
const linkTarget = { ...target, layerId: "link", frameIndex: 1 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const zero = { r: 0, g: 0, b: 0, a: 0 };
function sample(mode: "indexed" | "rgba" = "indexed", width = 4, height = 4) {
  const owner = createCel({
    layerId: "owner",
    frameIndex: 0,
    buffer:
      mode === "indexed" ? createIndexedBuffer(width, height) : createRgbaBuffer(width, height),
  });
  return createProject({
    id: "project",
    createdAt: "2026-12-07T00:00:00.000Z",
    palettes: [createPalette({ id: "palette", colors: [zero, red, { ...red, g: 255 }] })],
    sprites: [
      createSprite({
        id: "sprite",
        width,
        height,
        colorMode: mode,
        paletteId: "palette",
        layers: [createLayer({ id: "owner" }), createLayer({ id: "link" })],
        frames: [createFrame(), createFrame({ index: 1 })],
        cels: [owner, createLinkedCel(owner, { layerId: "link", frameIndex: 1 })],
      }),
    ],
  });
}
function selection(indices: number[], width = 4, height = 4) {
  const data = new Uint8Array(Math.ceil((width * height) / 8));
  for (const index of indices) data[index >> 3] = data[index >> 3]! | (1 << (index & 7));
  return { width, height, encoding: "base64", data: encodeBase64(data) };
}
function rotationSample(mode: "indexed" | "rgba", rows: string[], background: 0 | 9) {
  const project = sample(mode, 6, 6);
  const colors = [
    zero,
    red,
    { r: 0, g: 255, b: 0, a: 255 },
    { r: 0, g: 0, b: 255, a: 255 },
    { r: 17, g: 33, b: 250, a: 0 },
  ];
  const backdrop = { r: 9, g: 8, b: 7, a: 255 };
  project.palettes[0]!.colors = [...colors, red, red, red, red, backdrop];
  const buffer = project.sprites[0]!.cels[0]!.buffer;
  const indices: number[] = [];
  const legend: Record<string, number | typeof zero> = {};
  for (const [symbol, index] of [
    [".", 0],
    ["1", 1],
    ["2", 2],
    ["3", 3],
    ["4", 4],
    ["9", 9],
  ] as const)
    legend[symbol] = mode === "indexed" ? index : project.palettes[0]!.colors[index]!;
  for (let y = 0; y < 6; y++)
    for (let x = 0; x < 6; x++) {
      const symbol = rows[y]?.[x] ?? ".";
      const selected = symbol !== ".";
      const index = y * 6 + x;
      if (selected) indices.push(index);
      const value = selected ? Number(symbol) : background;
      if (mode === "indexed") buffer.data[index] = value;
      else {
        const color = project.palettes[0]!.colors[value]!;
        buffer.data.set([color.r, color.g, color.b, color.a], index * 4);
      }
    }
  return { project, buffer, indices, legend };
}
const ascii = (project: ReturnType<typeof sample>) =>
  toAscii(project.sprites[0]!.cels[0]!.buffer, { ".": 0, "#": 1, x: 2 });
const drawing = [
  [
    "SetPixels",
    {
      pixels: [
        { x: 1, y: 1, color: 1 },
        { x: 2, y: 1, color: 1 },
      ],
    },
  ],
  ["DrawLine", { from: { x: 0, y: 1 }, to: { x: 3, y: 1 }, color: 1 }],
  ["DrawRect", { rect: { x: 0, y: 0, width: 4, height: 4 }, color: 1, options: { filled: true } }],
  [
    "DrawEllipse",
    { rect: { x: 0, y: 0, width: 4, height: 4 }, color: 1, options: { filled: true } },
  ],
  ["FloodFill", { seed: { x: 0, y: 0 }, color: 1 }],
  ["ClearRegion", { rect: { x: 0, y: 0, width: 4, height: 4 } }],
  [
    "PasteBuffer",
    { x: 0, y: 0, buffer: serializeBuffer(createIndexedBuffer(4, 4, new Uint8Array(16).fill(1))) },
  ],
] as const;

describe("transient drawing context", () => {
  test.each(drawing)("%s distinguishes absent, empty, and sparse selection", (type, params) => {
    const project = sample();
    if (type === "ClearRegion") project.sprites[0]!.cels[0]!.buffer.data.fill(1);
    const before = serializeProject(project);
    const empty = createCommand({
      type,
      params: { target, ...params, context: { selection: selection([]) } },
    });
    expect(empty.apply(project).changes).toEqual([]);
    expect(serializeProject(project)).toBe(before);
    createCommand({
      type,
      params: { target, ...params, context: { selection: selection([5]) } },
    }).apply(project);
    expect(ascii(project)).toBe(
      type === "ClearRegion" ? "####\n#.##\n####\n####" : "....\n.#..\n....\n....",
    );
    const a = sample();
    const b = sample();
    createCommand({ type, params: { target, ...params } }).apply(a);
    createCommand({ type, params: { target, ...params, context: {} } }).apply(b);
    expect(serializeProject(a)).toBe(serializeProject(b));
  });

  test("selection uses addressed linked offsets while patches retain owner identity", () => {
    const project = sample();
    const sprite = project.sprites[0]!;
    sprite.cels[0]!.x = -1;
    sprite.cels[1]!.x = 2;
    const buffer = sprite.cels[0]!.buffer;
    const command = createCommand({
      type: "SetPixels",
      params: {
        target: linkTarget,
        pixels: [{ x: 0, y: 1, color: 1 }],
        context: { selection: selection([6]) },
      },
    });
    const before = serializeProject(project);
    const patch = deserializeCommand(serializeCommand(command)).apply(project);
    expect(ascii(project)).toBe("....\n#...\n....\n....");
    expect(patch.changes[0]).toMatchObject({ target });
    expect(sprite.cels[1]!.buffer).toBe(buffer);
    applyPatch(project, invertPatch(patch));
    expect(serializeProject(project)).toBe(before);
    createCommand({
      type: "SetPixels",
      params: {
        target,
        pixels: [{ x: 0, y: 1, color: 1 }],
        context: { selection: selection([6]) },
      },
    }).apply(project);
    expect(ascii(project)).toBe("....\n....\n....\n....");
  });

  test.each([
    [{ mode: "horizontal", axisX2: 3 }, "#..#\n....\n....\n...."],
    [{ mode: "vertical", axisY2: 3 }, "#...\n....\n....\n#..."],
    [{ mode: "both", axisX2: 3, axisY2: 3 }, "#..#\n....\n....\n#..#"],
    [{ mode: "radial", centerX2: 3, centerY2: 3, count: 4 }, "#..#\n....\n....\n#..#"],
  ])("maps %j in sprite space", (symmetry, expected) => {
    const project = sample();
    createCommand({
      type: "SetPixels",
      params: {
        target,
        pixels: [{ x: 0, y: 0, color: 1 }],
        context: { symmetry },
      },
    }).apply(project);
    expect(ascii(project)).toBe(expected);
  });

  test.each([
    ["x", { x: -1, y: 0 }, "...#\n....\n....\n...."],
    ["y", { x: 0, y: -1 }, "....\n....\n....\n#..."],
    ["both", { x: -1, y: -1 }, "....\n....\n....\n...#"],
  ])("wraps outside source pixels on %s", (tile, point, expected) => {
    const project = sample();
    createCommand({
      type: "SetPixels",
      params: { target, pixels: [{ ...point, color: 1 }], context: { tile } },
    }).apply(project);
    expect(ascii(project)).toBe(expected);
  });

  test("selection applies after symmetry and wrapping", () => {
    const project = sample();
    createCommand({
      type: "SetPixels",
      params: {
        target,
        pixels: [{ x: -1, y: 1, color: 1 }],
        context: {
          symmetry: { mode: "horizontal", axisX2: 3 },
          tile: "x",
          selection: selection([4]),
        },
      },
    }).apply(project);
    expect(ascii(project)).toBe("....\n#...\n....\n....");
  });

  test.each([
    [
      "DrawLine",
      { from: { x: -2, y: 0 }, to: { x: -1, y: 0 }, color: 1 },
      "..##\n....\n....\n....",
    ],
    [
      "DrawRect",
      { rect: { x: -2, y: -1, width: 2, height: 2 }, color: 1, options: { filled: true } },
      "..##\n....\n....\n..##",
    ],
    [
      "DrawEllipse",
      { rect: { x: -3, y: -3, width: 3, height: 3 }, color: 1 },
      "....\n..#.\n.#.#\n..#.",
    ],
    [
      "DrawLine",
      {
        from: { x: 0, y: 0 },
        to: { x: 0, y: 0 },
        color: 1,
        options: { brush: { kind: "square", size: 2 } },
      },
      "#..#\n....\n....\n#..#",
    ],
    [
      "PasteBuffer",
      {
        x: -1,
        y: -1,
        buffer: serializeBuffer(createIndexedBuffer(2, 2, new Uint8Array([1, 1, 1, 1]))),
      },
      "#..#\n....\n....\n#..#",
    ],
  ])("%s maps complete uncut geometry", (type, params, expected) => {
    const project = sample();
    createCommand({ type, params: { target, ...params, context: { tile: "both" } } }).apply(
      project,
    );
    expect(ascii(project)).toBe(expected);
  });

  test("custom alpha stamps wrap and symmetry axes do not double-composite", () => {
    const project = sample("rgba");
    const source = serializeBuffer(createRgbaBuffer(1, 1, new Uint8ClampedArray([255, 0, 0, 128])));
    createCommand({
      type: "DrawLine",
      params: {
        target,
        from: { x: -1, y: 0 },
        to: { x: -1, y: 0 },
        color: red,
        options: { brush: { kind: "custom", buffer: source } },
        context: { tile: "x", symmetry: { mode: "horizontal", axisX2: -2 } },
      },
    }).apply(project);
    expect(Array.from(project.sprites[0]!.cels[0]!.buffer.data.slice(12, 16))).toEqual([
      255, 0, 0, 128,
    ]);
  });

  test("mirrors outside samples before clipping even without tiling", () => {
    const project = sample();
    createCommand({
      type: "DrawLine",
      params: {
        target,
        from: { x: -1, y: 0 },
        to: { x: -1, y: 0 },
        color: 1,
        context: { symmetry: { mode: "horizontal", axisX2: 2 } },
      },
    }).apply(project);
    expect(ascii(project)).toBe("...#\n....\n....\n....");
  });

  test("two-pixel custom stamps retain outside source alpha and indexed transparency", () => {
    const project = sample("rgba");
    createCommand({
      type: "DrawLine",
      params: {
        target,
        from: { x: 0, y: 0 },
        to: { x: 0, y: 0 },
        color: red,
        options: {
          brush: {
            kind: "custom",
            buffer: serializeBuffer(
              createRgbaBuffer(2, 1, new Uint8ClampedArray([255, 0, 0, 128, 0, 0, 255, 64])),
            ),
          },
        },
        context: { tile: "x" },
      },
    }).apply(project);
    expect(Array.from(project.sprites[0]!.cels[0]!.buffer.data.slice(0, 16))).toEqual([
      0, 0, 255, 64, 0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 128,
    ]);
    const indexed = sample();
    indexed.sprites[0]!.cels[0]!.buffer.data.fill(2);
    createCommand({
      type: "PasteBuffer",
      params: {
        target,
        x: -1,
        y: 0,
        buffer: serializeBuffer(createIndexedBuffer(2, 1, new Uint8Array([0, 1]))),
        context: { tile: "x" },
      },
    }).apply(indexed);
    expect(ascii(indexed)).toBe("#xxx\nxxxx\nxxxx\nxxxx");
  });

  test("RGBA paste keeps blend/opacity math and deduplicates radial centers", () => {
    const project = sample("rgba");
    const buffer = project.sprites[0]!.cels[0]!.buffer;
    buffer.data.set([100, 50, 200, 255], 20);
    createCommand({
      type: "PasteBuffer",
      params: {
        target,
        x: 1,
        y: 1,
        buffer: serializeBuffer(createRgbaBuffer(1, 1, new Uint8ClampedArray([200, 100, 50, 255]))),
        options: { mode: "multiply", opacity: 128 },
        context: { symmetry: { mode: "radial", centerX2: 2, centerY2: 2, count: 64 } },
      },
    }).apply(project);
    expect(Array.from(buffer.data.slice(20, 24))).toEqual([89, 35, 119, 255]);
    expect(
      buffer.data.filter((_, index) => index % 4 === 3 && index !== 23).every((a) => a === 0),
    ).toBe(true);
  });

  test("empty contexts preserve off-sprite P4 geometry", () => {
    for (const [type, params] of drawing) {
      const a = sample();
      a.sprites[0]!.cels[0]!.x = -19;
      a.sprites[0]!.cels[0]!.y = 20;
      const b = cloneProject(a);
      createCommand({ type, params: { target, ...params } }).apply(a);
      createCommand({ type, params: { target, ...params, context: {} } }).apply(b);
      expect(serializeProject(a)).toBe(serializeProject(b));
    }
  });

  test("flood fill traverses unselected pixels and toroidal neighbors", () => {
    const project = sample("indexed", 4, 1);
    project.sprites[0]!.cels[0]!.buffer.data.set([0, 2, 0, 0]);
    createCommand({
      type: "FloodFill",
      params: {
        target,
        seed: { x: 0, y: 0 },
        color: 1,
        context: { tile: "x", selection: selection([2], 4, 1) },
      },
    }).apply(project);
    expect(ascii(project)).toBe(".x#.");
  });

  test("vertical tile flood crosses the seam from an outside seed", () => {
    const project = sample("indexed", 1, 4);
    project.sprites[0]!.cels[0]!.buffer.data.set([0, 2, 0, 0]);
    createCommand({
      type: "FloodFill",
      params: {
        target,
        seed: { x: 0, y: -1 },
        color: 1,
        context: { tile: "y" },
      },
    }).apply(project);
    expect(ascii(project)).toBe("#\nx\n#\n#");
  });

  test("tiled flood maps addressed offsets and global tolerance without selection barriers", () => {
    const project = sample("indexed", 4, 1);
    project.sprites[0]!.cels[1]!.x = -1;
    project.sprites[0]!.cels[0]!.buffer.data.set([2, 0, 1, 2]);
    createCommand({
      type: "FloodFill",
      params: {
        target: linkTarget,
        seed: { x: 1, y: 0 },
        color: 2,
        options: { contiguous: false, tolerance: 1 },
        context: { tile: "x", selection: selection([1], 4, 1) },
      },
    }).apply(project);
    expect(ascii(project)).toBe("x.xx");
  });

  test("mapped budget includes all Batch children before committing any live writes", () => {
    const project = sample();
    const before = serializeProject(project);
    expect(() =>
      createCommand({
        type: "Batch",
        params: {
          commands: [
            {
              type: "DrawRect",
              params: {
                target,
                rect: { x: 0, y: 0, width: 2048, height: 2048 },
                color: 1,
                context: { symmetry: { mode: "both", axisX2: 3, axisY2: 3 } },
              },
            },
            {
              type: "SetPixels",
              params: { target, pixels: [{ x: 0, y: 0, color: 1 }], context: { tile: "x" } },
            },
          ],
        },
      }).apply(project),
    ).toThrow(/16777216/);
    expect(serializeProject(project)).toBe(before);
  });

  test.each([
    null,
    [],
    { ignored: true },
    { tile: "xy" },
    { selection: { width: 4, height: 4, encoding: "base64", data: "AB==" } },
    { selection: { width: 3, height: 3, encoding: "base64", data: "AP8=" } },
    { symmetry: { mode: "horizontal", axisX2: 1.5 } },
    { symmetry: { mode: "radial", centerX2: 0, centerY2: 0, count: 65 } },
  ])("rejects malformed serialized context %j", (context) => {
    expect(() =>
      createCommand({
        type: "SetPixels",
        params: {
          target,
          pixels: [{ x: 0, y: 0, color: 1 }],
          context,
        },
      }),
    ).toThrow();
  });

  test("symmetrical flood output cannot alter original traversal connectivity", () => {
    const project = sample("indexed", 1, 4);
    createCommand({
      type: "FloodFill",
      params: {
        target,
        seed: { x: 0, y: 0 },
        color: 1,
        context: { symmetry: { mode: "vertical", axisY2: 1 } },
      },
    }).apply(project);
    expect(ascii(project)).toBe("#\n#\n#\n#");
  });

  test("dither remains anchored to original local samples before mapping", () => {
    const project = sample();
    createCommand({
      type: "DrawLine",
      params: {
        target,
        from: { x: -1, y: 0 },
        to: { x: 2, y: 0 },
        color: 1,
        options: {
          mask: { pattern: { width: 2, height: 1, values: [0, 1], levels: 2 }, coverage: 0.5 },
        },
        context: { tile: "x" },
      },
    }).apply(project);
    expect(ascii(project)).toBe("#.#.\n....\n....\n....");
  });

  test("invalid context, oversized geometry, and locked siblings reject atomically", () => {
    for (const bad of [
      {
        type: "SetPixels",
        params: {
          target,
          pixels: [{ x: 0, y: 0, color: 1 }],
          context: { selection: selection([], 3, 4) },
        },
      },
      {
        type: "DrawRect",
        params: {
          target,
          rect: { x: 0, y: 0, width: 1000000, height: 1000000 },
          color: 1,
          options: { filled: true },
          context: { tile: "both" },
        },
      },
      {
        type: "DrawLine",
        params: {
          target,
          from: { x: -1000000, y: 0 },
          to: { x: 1000000, y: 0 },
          color: 1,
          options: { brush: { kind: "square", size: 2048 } },
          context: { tile: "x" },
        },
      },
    ]) {
      const project = sample();
      const before = serializeProject(project);
      expect(() =>
        createCommand({
          type: "Batch",
          params: {
            commands: [
              { type: "SetPixels", params: { target, pixels: [{ x: 3, y: 3, color: 1 }] } },
              bad,
            ],
          },
        }).apply(project),
      ).toThrow();
      expect(serializeProject(project)).toBe(before);
    }
    const project = sample();
    project.sprites[0]!.layers[1]!.locked = true;
    expect(() =>
      createCommand({
        type: "SetPixels",
        params: { target, pixels: [{ x: 0, y: 0, color: 1 }], context: { tile: "both" } },
      }).apply(project),
    ).toThrow(/locked/);
  });
});

describe("Transform commands and context history", () => {
  test("non-square layer rotations zero-fill exposed fixed-cel rows", () => {
    const project = sample("indexed", 2, 3);
    project.sprites[0]!.cels[0]!.buffer.data.set([1, 2, 0, 1, 2, 0]);
    createCommand({
      type: "Transform",
      params: { target, operation: { type: "rotate", degrees: 90 } },
    }).apply(project);
    expect(ascii(project)).toBe("x.\n.#\n..");
  });

  test.each([
    [{ type: "flip", axis: "horizontal" }, "..x#\n....\n....\n...."],
    [{ type: "flip", axis: "vertical" }, "....\n....\n....\n#x.."],
    [{ type: "rotate", degrees: 90 }, "...#\n...x\n....\n...."],
    [{ type: "rotate", degrees: 180 }, "....\n....\n....\n..x#"],
    [{ type: "rotate", degrees: 270 }, "....\n....\nx...\n#..."],
    [{ type: "scale", factor: 2 }, "##xx\n##xx\n....\n...."],
    [{ type: "shift", dx: -1, dy: 0, wrapX: true }, "x..#\n....\n....\n...."],
    [{ type: "rotsprite", degrees: 90 }, "...#\n...x\n....\n...."],
  ])("layer transform %j clips to fixed cel and undoes exactly", (operation, expected) => {
    const project = sample();
    project.sprites[0]!.cels[0]!.buffer.data.set([1, 2]);
    const history = new History(project);
    const before = serializeProject(project);
    const command = createCommand({ type: "Transform", params: { target, operation } });
    history.execute(deserializeCommand(serializeCommand(command)));
    expect(ascii(project)).toBe(expected);
    const after = serializeProject(project);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    history.redo();
    expect(serializeProject(project)).toBe(after);
  });

  test("selection content shift moves outside original mask and preserves unselected pixels", () => {
    const project = sample();
    project.sprites[0]!.cels[0]!.buffer.data.set([1, 2, 1, 2]);
    createCommand({
      type: "Transform",
      params: {
        target,
        operation: { type: "shift", dx: 1, dy: 1 },
        scope: "selection",
        selection: selection([0, 2]),
      },
    }).apply(project);
    expect(ascii(project)).toBe(".x.x\n.#.#\n....\n....");
  });

  test("transformed transparent membership replaces destination without changing holes", () => {
    const project = sample("rgba");
    const buffer = project.sprites[0]!.cels[0]!.buffer;
    buffer.data.set([9, 8, 7, 0], 0);
    buffer.data.set([255, 0, 0, 255], 8);
    buffer.data.set([0, 200, 0, 255], 16);
    buffer.data.set([0, 0, 200, 255], 20);
    createCommand({
      type: "Transform",
      params: {
        target,
        scope: "selection",
        selection: selection([0, 2]),
        operation: { type: "shift", dx: 0, dy: 1 },
      },
    }).apply(project);
    expect(Array.from(buffer.data.slice(16, 24))).toEqual([9, 8, 7, 0, 0, 0, 200, 255]);
    expect(Array.from(buffer.data.slice(24, 28))).toEqual([255, 0, 0, 255]);
  });

  test("selection transforms use linked offsets and rotate sparse non-square bounds", () => {
    const project = sample();
    project.sprites[0]!.cels[1]!.x = 1;
    project.sprites[0]!.cels[1]!.y = 1;
    project.sprites[0]!.cels[0]!.buffer.data.set([1, 2]);
    createCommand({
      type: "Transform",
      params: {
        target: linkTarget,
        scope: "selection",
        selection: selection([5, 6]),
        operation: { type: "rotate", degrees: 90 },
      },
    }).apply(project);
    expect(ascii(project)).toBe("#...\nx...\n....\n....");
  });

  test("selection shift wraps across existing cel dimensions", () => {
    const project = sample();
    project.sprites[0]!.cels[0]!.buffer.data.set([1, 2, 1]);
    createCommand({
      type: "Transform",
      params: {
        target,
        scope: "selection",
        selection: selection([0, 1, 2]),
        operation: { type: "shift", dx: -1, dy: 0, wrapX: true },
      },
    }).apply(project);
    expect(ascii(project)).toBe("x#.#\n....\n....\n....");
  });

  test("selection flip moves transparent membership and preserves sparse holes", () => {
    const project = sample();
    project.sprites[0]!.cels[0]!.buffer.data.set([1, 2, 0, 2]);
    createCommand({
      type: "Transform",
      params: {
        target,
        scope: "selection",
        selection: selection([0, 2]),
        operation: { type: "flip", axis: "horizontal" },
      },
    }).apply(project);
    expect(ascii(project)).toBe(".x#x\n....\n....\n....");
  });

  test("selection scale only pastes scaled selected members", () => {
    const project = sample();
    project.sprites[0]!.cels[0]!.buffer.data.set([1, 2, 0, 2]);
    createCommand({
      type: "Transform",
      params: {
        target,
        scope: "selection",
        selection: selection([0, 2]),
        operation: { type: "scale", factor: 2 },
      },
    }).apply(project);
    expect(ascii(project)).toBe("##.x\n##..\n....\n....");
  });

  test("selection arbitrary Rotsprite rotation transforms content and membership", () => {
    const project = sample();
    project.sprites[0]!.cels[0]!.buffer.data.set([1, 1, 0, 0, 1, 1]);
    const before = serializeProject(project);
    const patch = createCommand({
      type: "Transform",
      params: {
        target,
        scope: "selection",
        selection: selection([0, 1, 4, 5]),
        operation: { type: "rotsprite", degrees: 45 },
      },
    }).apply(project);
    expect(ascii(project)).toBe(".#..\n###.\n.#..\n....");
    applyPatch(project, invertPatch(patch));
    expect(serializeProject(project)).toBe(before);
  });

  test.each(["indexed", "rgba"] as const)(
    "sparse multicolor %s Rotsprite does not clear unselected destinations",
    (mode) => {
      const { project, buffer, indices, legend } = rotationSample(
        mode,
        [".21.", "1..2", ".3.2", ".2.."],
        9,
      );
      createCommand({
        type: "Transform",
        params: {
          target,
          scope: "selection",
          selection: selection(indices, 6, 6),
          operation: { type: "rotsprite", degrees: 37 },
        },
      }).apply(project);
      expect(getPixel(buffer, 2, 1)).toEqual(legend["9"]);
      expect(toAscii(buffer, legend)).toBe("9..999\n.99299\n9.9.99\n923929\n999999\n999999");
      for (let i = 0; i < 36; i++)
        if (!indices.includes(i))
          expect(getPixel(buffer, i % 6, Math.floor(i / 6))).not.toEqual(
            mode === "indexed" ? 0 : zero,
          );
    },
  );

  test.each(["indexed", "rgba"] as const)(
    "sparse multicolor %s Rotsprite retains color geometry through replay and undo",
    (mode) => {
      const { project, buffer, indices, legend } = rotationSample(
        mode,
        ["1231", "11.1", "..22", ".213"],
        0,
      );
      const before = serializeProject(project);
      const replay = cloneProject(project);
      const history = new History(project);
      const command = createCommand({
        type: "Transform",
        params: {
          target,
          scope: "selection",
          selection: selection(indices, 6, 6),
          operation: { type: "rotsprite", degrees: 37 },
        },
      });
      const patch = history.execute(deserializeCommand(serializeCommand(command)));
      expect(getPixel(buffer, 2, 3)).toEqual(legend["2"]);
      expect(toAscii(buffer, legend)).toBe("..1...\n..12..\n....31\n..2.1.\n..12..\n...3..");
      const after = serializeProject(project);
      applyPatch(replay, JSON.parse(JSON.stringify(patch)));
      expect(serializeProject(replay)).toBe(after);
      applyPatch(replay, invertPatch(patch));
      expect(serializeProject(replay)).toBe(before);
      history.undo();
      expect(serializeProject(project)).toBe(before);
      history.redo();
      expect(serializeProject(project)).toBe(after);
    },
  );

  test.each(["indexed", "rgba"] as const)(
    "%s Rotsprite replaces selected transparent destinations and keeps unselected holes",
    (mode) => {
      const { project, buffer, indices, legend } = rotationSample(mode, ["0.0", "0..", ".40"], 9);
      const before = serializeProject(project);
      const history = new History(project);
      history.execute({
        type: "Transform",
        params: {
          target,
          scope: "selection",
          selection: selection(indices, 6, 6),
          operation: { type: "rotsprite", degrees: 37 },
        },
      });
      expect(toAscii(buffer, legend)).toBe(".9.999\n...999\n9..999\n94.999\n999999\n999999");
      expect(getPixel(buffer, 1, 3)).toEqual(legend["4"]);
      const after = serializeProject(project);
      history.undo();
      expect(serializeProject(project)).toBe(before);
      history.redo();
      expect(serializeProject(project)).toBe(after);
    },
  );

  test("coupled Rotsprite budget rejection leaves selection and earlier Batch pixels untouched", () => {
    const project = sample("indexed", 230, 230);
    const before = serializeProject(project);
    expect(() =>
      createCommand({
        type: "Batch",
        params: {
          commands: [
            { type: "SetPixels", params: { target, pixels: [{ x: 1, y: 1, color: 1 }] } },
            {
              type: "Transform",
              params: {
                target,
                scope: "selection",
                selection: selection([0, 230 * 230 - 1], 230, 230),
                operation: { type: "rotsprite", degrees: 45 },
              },
            },
          ],
        },
      }).apply(project),
    ).toThrow(/scratch\/output exceeds 64 MiB/);
    expect(serializeProject(project)).toBe(before);
  });

  test("selection wrap and normal translation operate independently on axes", () => {
    const project = sample();
    project.sprites[0]!.cels[0]!.buffer.data[0] = 1;
    createCommand({
      type: "Transform",
      params: {
        target,
        scope: "selection",
        selection: selection([0]),
        operation: { type: "shift", dx: -1, dy: 1, wrapX: true },
      },
    }).apply(project);
    expect(ascii(project)).toBe("....\n...#\n....\n....");
  });

  test("Transform obeys linked sibling locks and rejects drawing context", () => {
    const project = sample();
    project.sprites[0]!.layers[1]!.locked = true;
    const command = {
      type: "Transform",
      params: { target, operation: { type: "flip", axis: "horizontal" } },
    };
    expect(() => createCommand(command).apply(project)).toThrow(/locked/);
    expect(() =>
      createCommand({ ...command, params: { ...command.params, context: {} } }),
    ).toThrow();
  });

  test("a single selected pixel moves outside its original 1x1 bounds", () => {
    const project = sample();
    project.sprites[0]!.cels[0]!.buffer.data[0] = 1;
    createCommand({
      type: "Transform",
      params: {
        target,
        scope: "selection",
        selection: selection([0]),
        operation: { type: "shift", dx: 1, dy: 0 },
      },
    }).apply(project);
    expect(ascii(project)).toBe(".#..\n....\n....\n....");
  });

  test("overlapping content moves read the original source", () => {
    const project = sample();
    project.sprites[0]!.cels[0]!.buffer.data.set([1, 2, 1]);
    createCommand({
      type: "Transform",
      params: {
        target,
        scope: "selection",
        selection: selection([0, 1]),
        operation: { type: "shift", dx: 1, dy: 0 },
      },
    }).apply(project);
    expect(ascii(project)).toBe(".#x.\n....\n....\n....");
  });

  test("empty selection is a no-op and invalid transforms/masks reject atomically", () => {
    const project = sample();
    const before = serializeProject(project);
    expect(
      createCommand({
        type: "Transform",
        params: {
          target,
          scope: "selection",
          selection: selection([]),
          operation: { type: "flip", axis: "horizontal" },
        },
      }).apply(project).changes,
    ).toEqual([]);
    for (const params of [
      { target, scope: "selection", operation: { type: "flip", axis: "horizontal" } },
      {
        target,
        scope: "selection",
        selection: selection([], 3, 4),
        operation: { type: "flip", axis: "horizontal" },
      },
      { target, operation: { type: "scale", factor: 2048 } },
      { target, operation: { type: "rotate", degrees: 45 } },
    ]) {
      expect(() => createCommand({ type: "Transform", params }).apply(project)).toThrow();
      expect(serializeProject(project)).toBe(before);
    }
  });

  test("stroke merges require equal serialized context", () => {
    const project = sample();
    const history = new History(project);
    const draw = (x: number, context: object, selected = target) => ({
      type: "SetPixels",
      params: { target: selected, pixels: [{ x, y: 0, color: 1 }], context },
    });
    history.execute(draw(0, { selection: selection([0, 1]) }), { mergeKey: "pen" });
    history.execute(draw(1, { selection: selection([0, 1]) }), { mergeKey: "pen" });
    expect(history.undoCount).toBe(1);
    history.execute(draw(2, { selection: selection([2, 3]) }), { mergeKey: "pen" });
    expect(history.undoCount).toBe(2);
    history.execute(draw(3, { selection: selection([2, 3]), tile: "x" }), { mergeKey: "pen" });
    expect(history.undoCount).toBe(3);
  });

  test("different addressed offsets break merging even with the same context and owner", () => {
    const project = sample();
    const history = new History(project);
    const draw = (selected: typeof target, x: number) => ({
      type: "SetPixels",
      params: { target: selected, pixels: [{ x, y: 0, color: 1 }], context: { tile: "x" } },
    });
    history.execute(draw(target, 0), { mergeKey: "pen" });
    project.sprites[0]!.cels[1]!.x = 1;
    history.execute(draw(linkTarget, 1), { mergeKey: "pen" });
    expect(history.undoCount).toBe(2);
  });

  test("Transform closes stroke merges and preserves snapshot/patch replay", () => {
    const project = sample();
    const history = new History(project);
    const before = cloneProject(project);
    const commands = [
      { type: "SetPixels", params: { target, pixels: [{ x: 0, y: 0, color: 1 }] } },
      { type: "Transform", params: { target, operation: { type: "flip", axis: "horizontal" } } },
      { type: "SetPixels", params: { target, pixels: [{ x: 1, y: 0, color: 2 }] } },
    ];
    for (const command of commands)
      applyPatch(before, history.execute(command, { mergeKey: "pen" }));
    expect(history.undoCount).toBe(3);
    expect(serializeProject(before)).toBe(serializeProject(project));
  });
});
