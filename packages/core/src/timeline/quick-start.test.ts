import { expect, test } from "vitest";
import { History, serializeCommand } from "../commands/index.js";
import { renderFrames } from "../formats/export.js";
import {
  createCel,
  createIndexedBuffer,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import type { PixelBuffer, Sprite } from "../model/schemas.js";
import { serializeProject } from "../model/serialization.js";
import { fromAscii, getPixel, toAscii } from "../raster/index.js";
import { cel as findCel, sprite as firstSprite } from "../structure/test-utils.js";
import { type AnimationPreset, animationQuickStarts, buildAnimationQuickStart } from "./index.js";

const target = { spriteId: "sprite", layerId: "art", frameIndex: 0 };
const address = { layerId: target.layerId, frameIndex: target.frameIndex };
const transparent = { r: 0, g: 0, b: 0, a: 0 };
const palette = createPalette({
  id: "palette",
  colors: [transparent, { r: 40, g: 52, b: 91, a: 255 }, { r: 255, g: 183, b: 72, a: 255 }],
});
const ink = createLayer({ id: "art" });
const indices = { ".": 0, A: 1, B: 2 };
const mark = "A.B\n.B.\nB.A";

function fixture(buffer: PixelBuffer, extra: Partial<Sprite> = {}) {
  const source = createCel({ ...address, x: 3, y: 4, buffer });
  const sprite = createSprite({
    id: target.spriteId,
    paletteId: palette.id,
    colorMode: buffer.colorMode,
    width: 16,
    height: 12,
    layers: [ink],
    cels: [source],
    ...extra,
  });
  return createProject({ id: "project", palettes: [palette], sprites: [sprite] });
}

function canvasGolden(sprite: Sprite, mark: string, x: number, y: number): string {
  const rows = Array.from({ length: sprite.height }, () => ".".repeat(sprite.width));
  for (const [row, pixels] of mark.split("\n").entries())
    rows[y + row] = ".".repeat(x) + pixels + ".".repeat(sprite.width - x - pixels.length);
  return rows.join("\n");
}

function expectFullCanvasCels(sprite: Sprite) {
  const cels = sprite.cels.filter(({ layerId }) => layerId === target.layerId);
  expect(cels).toHaveLength(sprite.frames.length);
  for (const [frame, cel] of cels.entries()) {
    expect(cel).toMatchObject({
      frameIndex: frame,
      x: 0,
      y: 0,
      buffer: {
        width: sprite.width,
        height: sprite.height,
        colorMode: sprite.colorMode,
      },
    });
    expect(cel.linkedTo).toBeUndefined();
  }
  expect(new Set(cels.map(({ buffer }) => buffer.data)).size).toBe(cels.length);
}

const motionGoldens = [
  {
    preset: "idle",
    tag: "Idle",
    durations: [220, 110, 160, 130],
    positions: [
      [3, 4],
      [3, 3],
      [3, 2],
      [3, 3],
    ],
    sample: [2, mark],
  },
  {
    preset: "blink",
    tag: "Blink",
    durations: [480, 65, 85, 65],
    positions: [
      [3, 4],
      [3, 4],
      [3, 5],
      [3, 4],
    ],
    sample: [2, ".B."],
  },
  {
    preset: "walk",
    tag: "Walk",
    durations: [120, 100, 120, 100],
    positions: [
      [3, 4],
      [4, 4],
      [3, 3],
      [2, 4],
    ],
    sample: [1, mark],
  },
  {
    preset: "run",
    tag: "Run",
    durations: [90, 60, 75, 60, 85],
    positions: [
      [3, 4],
      [5, 2],
      [4, 3],
      [2, 2],
      [1, 4],
    ],
    sample: [1, mark],
  },
  {
    preset: "jump",
    tag: "Jump",
    durations: [140, 85, 95, 145, 90, 120],
    positions: [
      [3, 4],
      [3, 5],
      [3, 2],
      [3, 1],
      [3, 2],
      [3, 5],
    ],
    sample: [5, "A.B\nB.A"],
  },
  {
    preset: "attack",
    tag: "Attack swing",
    durations: [140, 110, 65, 120, 150],
    positions: [
      [3, 4],
      [1, 3],
      [4, 3],
      [4, 4],
      [3, 4],
    ],
    sample: [3, "B.A\n.B.\nA.B"],
  },
  {
    preset: "bounce",
    tag: "Loop-bounce",
    durations: [115, 90, 130, 80, 95],
    positions: [
      [3, 4],
      [3, 1],
      [3, 1],
      [3, 2],
      [3, 5],
    ],
    sample: [1, "A.B\n.B.\n.B.\nB.A"],
  },
] as const satisfies readonly {
  preset: AnimationPreset;
  tag: string;
  durations: readonly number[];
  positions: readonly (readonly [number, number])[];
  sample: readonly [number, string];
}[];

test.each(motionGoldens)(
  "$preset samples the explicit source into timed integer poses",
  (golden) => {
    const project = fixture(fromAscii(mark, indices));
    const before = serializeProject(project);
    const { command, tag, frameCount } = buildAnimationQuickStart(project, target, golden.preset);
    expect(command.type).toBe("Batch");
    expect(serializeCommand(command)).toBe(
      serializeCommand(buildAnimationQuickStart(project, target, golden.preset).command),
    );
    expect(serializeProject(project)).toBe(before);

    const history = new History(project);
    history.execute(JSON.parse(serializeCommand(command)));
    const sprite = firstSprite(project);
    const [frame, pixels] = golden.sample;
    const samplePosition = golden.positions[frame];
    if (!samplePosition) throw new Error("Missing golden frame placement");
    expectFullCanvasCels(sprite);
    expect(toAscii(findCel(project, target.layerId, 0).buffer, indices)).toBe(
      canvasGolden(sprite, mark, 3, 4),
    );
    expect(toAscii(findCel(project, target.layerId, frame).buffer, indices)).toBe(
      canvasGolden(sprite, pixels, samplePosition[0], samplePosition[1]),
    );
    expect(sprite.frames.map(({ durationMs }) => durationMs)).toEqual(golden.durations);
    expect(tag).toBe(golden.tag);
    expect(sprite.tags).toEqual([
      { name: tag, from: 0, to: frameCount - 1, direction: "forward", repeat: 0 },
    ]);
    expect(history.undoCount).toBe(1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  },
);

test("the six-frame Walk scaffold keeps both passing poses", () => {
  const project = fixture(fromAscii(mark, indices));
  const { command, tag, frameCount } = buildAnimationQuickStart(project, target, "walk", 6);
  new History(project).execute(command);
  expect(frameCount).toBe(6);
  expect(tag).toBe("Walk");
  const sprite = firstSprite(project);
  expectFullCanvasCels(sprite);
  expect(sprite.cels.map(({ buffer }) => toAscii(buffer, indices))).toEqual(
    (
      [
        [3, 4],
        [4, 4],
        [4, 3],
        [3, 4],
        [2, 4],
        [2, 3],
      ] as const
    ).map(([x, y]) => canvasGolden(sprite, mark, x, y)),
  );
  expect(sprite.frames.map(({ durationMs }) => durationMs)).toEqual([110, 85, 95, 110, 85, 95]);
});

test("Spin stores the Rotsprite diagonal and following quarter turn as editable pixels", () => {
  const project = fixture(fromAscii("A.\n.A", indices));
  const { command, tag, frameCount } = buildAnimationQuickStart(project, target, "spin");
  new History(project).execute(command);
  const sprite = firstSprite(project);
  expect({ tag, frameCount }).toEqual({ tag: "Spin", frameCount: 8 });
  expect(sprite.frames.map(({ durationMs }) => durationMs)).toEqual([
    80, 80, 80, 80, 80, 80, 80, 80,
  ]);
  expectFullCanvasCels(sprite);
  expect(sprite.cels.slice(0, 3).map(({ buffer }) => toAscii(buffer, indices))).toEqual([
    canvasGolden(sprite, "A.\n.A", 3, 4),
    canvasGolden(sprite, ".A.\n.A.\n.A.", 2, 3),
    canvasGolden(sprite, ".A\nA.", 3, 4),
  ]);
});

test("Fade scales straight RGBA alpha down and up without changing RGB or the palette", () => {
  const project = fixture(
    createRgbaBuffer(2, 1, new Uint8ClampedArray([9, 23, 40, 191, 5, 6, 7, 0])),
  );
  const { command, tag, frameCount } = buildAnimationQuickStart(project, target, "fade");
  new History(project).execute(command);
  expect({ tag, frameCount }).toEqual({ tag: "Fade in/out", frameCount: 6 });
  const sprite = firstSprite(project);
  expectFullCanvasCels(sprite);
  expect(sprite.cels.map(({ buffer }) => buffer.data)).toEqual(
    [191, 127, 64, 0, 64, 127].map((opacity) => {
      const expected = new Uint8ClampedArray(sprite.width * sprite.height * 4);
      expected.set([9, 23, 40, opacity, 5, 6, 7, 0], (4 * sprite.width + 3) * 4);
      return expected;
    }),
  );
  expect(project.palettes).toEqual([palette]);
  expect(() => buildAnimationQuickStart(fixture(fromAscii(mark, indices)), target, "fade")).toThrow(
    /RGBA/,
  );
});

test("a blank starter seeds palette pixels, keeps guides out of exports, and undoes in one step", () => {
  const guide = createLayer({ id: "guide", isGuide: true });
  const project = fixture(createIndexedBuffer(16, 12), {
    layers: [ink, guide],
    cels: [
      createCel({ ...address, buffer: createIndexedBuffer(16, 12) }),
      createCel({ layerId: guide.id, frameIndex: 0, buffer: fromAscii("A", indices) }),
    ],
  });
  const before = serializeProject(project);
  const { command, tag, frameCount } = buildAnimationQuickStart(project, target, "idle");
  const history = new History(project);
  history.execute(command);
  const sprite = firstSprite(project);
  const starter = findCel(project, target.layerId, 0);
  expectFullCanvasCels(sprite);
  expect(toAscii(starter.buffer, indices)).toBe(
    canvasGolden(sprite, ".BBB.\nBBABB\nBBBBB\n.BBBB\n.B.B.", 5, 3),
  );
  expect(
    sprite.cels.filter(({ layerId }) => layerId === guide.id).map(({ frameIndex }) => frameIndex),
  ).toEqual([0, 1, 2, 3]);
  const exports = renderFrames(project, sprite.id, { tag });
  expect(exports).toHaveLength(frameCount);
  expect(exports.map(({ image }) => [...image.data.subarray(0, 4)])).toEqual(
    Array.from({ length: frameCount }, () => [0, 0, 0, 0]),
  );
  const after = serializeProject(project);
  expect(history.undoCount).toBe(1);
  history.undo();
  expect(serializeProject(project)).toBe(before);
  history.redo();
  expect(serializeProject(project)).toBe(after);
});

test("seeding a linked blank owner leaves the other layer blank", () => {
  const source = createCel({ ...address, buffer: createIndexedBuffer(16, 12) });
  const other = createLayer({ id: "other" });
  const project = fixture(source.buffer, {
    layers: [ink, other],
    cels: [source, createLinkedCel(source, { layerId: other.id, frameIndex: 0 })],
  });
  new History(project).execute(buildAnimationQuickStart(project, target, "idle").command);
  const originalOther = findCel(project, other.id, 0);
  expect(originalOther.buffer.data.every((pixel) => pixel === 0)).toBe(true);
});

test("seeding a blank cel linked to a locked owner fails before building a command", () => {
  const owner = createLayer({ id: "owner", locked: true });
  const source = createCel({ layerId: owner.id, frameIndex: 0, buffer: createIndexedBuffer(3, 3) });
  const project = fixture(source.buffer, {
    layers: [ink, owner],
    cels: [source, createLinkedCel(source, address)],
  });
  expect(() => buildAnimationQuickStart(project, target, "idle")).toThrow(/locked/i);
});

test("the preset tag does not displace an existing same-name tag", () => {
  const oldTag = { name: "Idle", from: 0, to: 0, direction: "forward", repeat: 0 } as const;
  const project = fixture(fromAscii(mark, indices), { tags: [oldTag] });
  const { command, tag } = buildAnimationQuickStart(project, target, "idle");
  new History(project).execute(command);
  expect(tag).toBe("Idle 2");
  expect(firstSprite(project).tags).toEqual([oldTag, { ...oldTag, to: 3, name: tag }]);
});

test("quick starts reject missing, locked, guide, and multi-frame targets", () => {
  const source = fromAscii(mark, indices);
  const project = fixture(source);
  for (const missing of [
    { ...target, spriteId: "missing" },
    { ...target, layerId: "missing" },
    { ...target, frameIndex: 1 },
  ]) {
    expect(() => buildAnimationQuickStart(project, missing, "idle")).toThrow(/target/i);
  }
  expect(() => buildAnimationQuickStart(fixture(source, { cels: [] }), target, "idle")).toThrow(
    /cel/i,
  );
  const group = createLayer({ type: "group", id: "group", locked: true });
  const child = { ...ink, parentId: group.id };
  expect(() =>
    buildAnimationQuickStart(fixture(source, { layers: [group, child] }), target, "idle"),
  ).toThrow(/locked/i);
  const guideGroup = { ...group, locked: false, isGuide: true };
  expect(() =>
    buildAnimationQuickStart(fixture(source, { layers: [guideGroup, child] }), target, "idle"),
  ).toThrow(/guide/i);
  const frames = [
    { index: 0, durationMs: 100 },
    { index: 1, durationMs: 100 },
  ];
  expect(() => buildAnimationQuickStart(fixture(source, { frames }), target, "idle")).toThrow(
    /single.frame/i,
  );
});

test("only supported presets and four- or six-frame Walk values reach the command builder", () => {
  expect(animationQuickStarts.map(({ id }) => id)).toEqual([
    "idle",
    "blink",
    "walk",
    "run",
    "jump",
    "attack",
    "bounce",
    "spin",
    "fade",
  ]);
  const project = fixture(fromAscii(mark, indices));
  expect(() => buildAnimationQuickStart(project, target, "missing" as AnimationPreset)).toThrow(
    /preset/i,
  );
  expect(() => buildAnimationQuickStart(project, target, "walk", 5 as 4)).toThrow(/four or six/i);
});

test.each(["rgba", "indexed"] as const)(
  "pencil reaches the opposite corner of a 32 × 32 %s starter",
  (mode) => {
    const buffer = mode === "rgba" ? createRgbaBuffer(32, 32) : createIndexedBuffer(32, 32);
    const project = fixture(buffer, { width: 32, height: 32 });
    const history = new History(project);
    const before = serializeProject(project);
    history.execute(buildAnimationQuickStart(project, target, "walk", 6).command);
    const starter = serializeProject(project);
    const color = mode === "rgba" ? { r: 73, g: 10, b: 158, a: 255 } : 2;
    const point = { x: 31, y: 31 };
    history.execute({
      type: "SetPixels",
      params: { target: { ...target, frameIndex: 1 }, pixels: [{ ...point, color }] },
    });
    expect(getPixel(findCel(project, target.layerId, 1).buffer, point.x, point.y)).toEqual(color);
    expect(getPixel(findCel(project, target.layerId, 0).buffer, point.x, point.y)).toEqual(
      mode === "rgba" ? transparent : 0,
    );
    expectFullCanvasCels(firstSprite(project));
    history.undo();
    expect(serializeProject(project)).toBe(starter);
    expect(history.undoCount).toBe(1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  },
);

test("normalization preserves in-bounds art exactly even with off-canvas zero padding", () => {
  const buffer = fromAscii(".A", indices);
  const project = fixture(buffer, { cels: [createCel({ ...address, x: -1, y: 4, buffer })] });
  new History(project).execute(buildAnimationQuickStart(project, target, "idle").command);
  const sprite = firstSprite(project);
  expectFullCanvasCels(sprite);
  expect(toAscii(findCel(project, target.layerId, 0).buffer, indices)).toBe(
    canvasGolden(sprite, "A", 0, 4),
  );
});

test("authored art and hidden RGB can never be silently clipped while baking a preset", () => {
  const indexed = fromAscii("A", indices);
  const movesPastEdge = fixture(indexed, {
    cels: [createCel({ ...address, x: 3, y: 0, buffer: indexed })],
  });
  const rgba = createRgbaBuffer(2, 1, new Uint8ClampedArray([5, 6, 7, 0, 9, 23, 40, 191]));
  const originalOutside = fixture(rgba, {
    cels: [createCel({ ...address, x: -1, y: 4, buffer: rgba })],
  });
  for (const project of [movesPastEdge, originalOutside]) {
    const before = serializeProject(project);
    expect(() => buildAnimationQuickStart(project, target, "idle")).toThrow(
      /stored pixels.*outside/i,
    );
    expect(serializeProject(project)).toBe(before);
  }
});

test("full canvas output and oversized authored source work are bounded", () => {
  const blank = fixture(createRgbaBuffer(1024, 1024), { width: 1024, height: 1024 });
  // Four RGBA frames fit in 16 MiB raw, but their base64 payload does not.
  expect(() => buildAnimationQuickStart(blank, target, "idle")).toThrow(
    /serialized pixel work limit/i,
  );

  const oversized = createRgbaBuffer(1300, 1100);
  oversized.data[3] = 255;
  expect(() => buildAnimationQuickStart(fixture(oversized), target, "idle")).toThrow(/work limit/i);
  const oversizedRotation = createIndexedBuffer(512, 512);
  oversizedRotation.data[0] = 1;
  expect(() => buildAnimationQuickStart(fixture(oversizedRotation), target, "spin")).toThrow(
    /Rotsprite scratch/i,
  );
});
