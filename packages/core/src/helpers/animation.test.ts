/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the referenced records. */
import { describe, expect, test } from "vitest";
import { History, serializeCommand } from "../commands/index.js";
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
  createTag,
} from "../model/factories.js";
import type { PixelBuffer, Project } from "../model/schemas.js";
import { serializeProject } from "../model/serialization.js";
import { fromAscii, toAscii } from "../raster/ascii.js";
import { animationSchemas, buildAnimationHelper } from "./animation.js";

const target = { spriteId: "sprite", layerId: "ink", frameIndex: 0 };
const source = { layerId: "ink", frameIndex: 0 };
const transparent = { r: 0, g: 0, b: 0, a: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const hidden = { r: 17, g: 23, b: 91, a: 0 };
const rgbaLegend = { A: red, h: hidden };
const indexedLegend = { ".": 0, A: 1, B: 2, C: 3 };

function fixture(buffer: PixelBuffer = fromAscii("Ah", rgbaLegend, "rgba"), count = 3): Project {
  return createProject({
    id: "project",
    createdAt: "2026-12-08T00:00:00.000Z",
    palettes: [createPalette({ id: "palette", colors: [transparent, red, red, hidden] })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 8,
        height: 8,
        colorMode: buffer.colorMode,
        paletteId: "palette",
        layers: [createLayer({ id: "ink" }), createLayer({ id: "other" })],
        frames: Array.from({ length: count }, (_, index) =>
          createFrame({ index, durationMs: 70 + index * 10 }),
        ),
        cels: [createCel({ ...source, x: -2, y: 3, buffer })],
        tags: [createTag({ name: "source", from: 0, to: count - 1 })],
      }),
    ],
  });
}

const sprite = (project: Project) => project.sprites[0]!;
const cel = (project: Project, frameIndex: number, layerId = "ink") =>
  sprite(project).cels.find(
    (entry) => entry.layerId === layerId && entry.frameIndex === frameIndex,
  )!;

describe("animation helpers", () => {
  test.each(["walk_cycle_scaffold", "generate_idle_bob", "bounce_squash_stretch"] as const)(
    "two-frame %s has observable motion and exact one-step Undo",
    (type) => {
      const project = fixture();
      const before = serializeProject(project);
      const history = new History(project);
      history.execute(buildAnimationHelper(project, target, { type, frames: 2 }).command);
      const a = cel(project, 3),
        b = cel(project, 4);
      expect([a.x, a.y, a.buffer.width, a.buffer.height]).not.toEqual([
        b.x,
        b.y,
        b.buffer.width,
        b.buffer.height,
      ]);
      expect(history.undoCount).toBe(1);
      history.undo();
      expect(serializeProject(project)).toBe(before);
    },
  );

  test("duplicates whole selected frames in order and shifts only their target cels", () => {
    const project = fixture();
    sprite(project).cels.push(
      createCel({
        ...source,
        frameIndex: 2,
        x: 4,
        y: -5,
        buffer: fromAscii("hA", rgbaLegend, "rgba"),
      }),
      createCel({
        ...source,
        layerId: "other",
        x: 6,
        y: 7,
        buffer: fromAscii("h", rgbaLegend, "rgba"),
      }),
    );
    const before = serializeProject(project);
    const operation = { type: "duplicate_and_shift", frames: [2, 0], dx: -3, dy: 2 };
    const edit = buildAnimationHelper(project, target, operation);
    expect(serializeProject(project)).toBe(before);
    expect(serializeCommand(edit.command)).toBe(
      serializeCommand(buildAnimationHelper(project, target, operation).command),
    );
    const history = new History(project);
    history.execute(edit.command);
    expect(sprite(project).frames.map((frame) => frame.durationMs)).toEqual([70, 80, 90, 90, 70]);
    expect(cel(project, 3)).toMatchObject({ x: 1, y: -3 });
    expect(cel(project, 4)).toMatchObject({ x: -5, y: 5 });
    expect(toAscii(cel(project, 3).buffer, rgbaLegend)).toBe("hA");
    expect(toAscii(cel(project, 4).buffer, rgbaLegend)).toBe("Ah");
    expect(cel(project, 3, "other")).toBeUndefined();
    expect(cel(project, 4, "other")).toMatchObject({ x: 6, y: 7 });
    expect(toAscii(cel(project, 4, "other").buffer, rgbaLegend)).toBe("h");
    expect(cel(project, 4).buffer.data).not.toBe(cel(project, 0).buffer.data);
    expect(sprite(project).tags).toEqual([
      { name: "source", from: 0, to: 2, direction: "forward", repeat: 0 },
    ]);
    expect(history.undoCount).toBe(1);
    const after = serializeProject(project);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    expect(history.undoCount).toBe(0);
    history.redo();
    expect(serializeProject(project)).toBe(after);
  });

  test("duration overrides preserve every original frame", () => {
    const project = fixture();
    new History(project).execute(
      buildAnimationHelper(project, target, {
        type: "duplicate_and_shift",
        frames: [0],
        dx: 0,
        dy: 0,
        durationMs: 1,
      }).command,
    );
    expect(sprite(project).frames.map((frame) => frame.durationMs)).toEqual([70, 80, 90, 1]);
  });

  test("linked indexed sources materialize independent exact bytes in copied frames", () => {
    const project = fixture(fromAscii("AB.C", indexedLegend));
    sprite(project).cels.push(
      createLinkedCel(cel(project, 0), { layerId: "ink", frameIndex: 1, x: 4, y: -3 }),
    );
    const before = serializeProject(project);
    new History(project).execute(
      buildAnimationHelper(
        project,
        { ...target, frameIndex: 1 },
        {
          type: "duplicate_and_shift",
          frames: [1, 0],
          dx: -1,
          dy: 2,
        },
      ).command,
    );
    expect(toAscii(cel(project, 3).buffer, indexedLegend)).toBe("AB.C");
    expect(cel(project, 3)).toMatchObject({ x: 3, y: -1 });
    expect(cel(project, 3).linkedTo).toBeUndefined();
    expect(cel(project, 3).buffer.data).not.toBe(cel(project, 0).buffer.data);
    expect(cel(project, 3).buffer.data).not.toBe(cel(project, 4).buffer.data);
    expect(cel(project, 1).buffer).toBe(cel(project, 0).buffer);
    expect(before).toContain("indexed");
  });

  test("materializes a target link whose owner is duplicated in the same frame", () => {
    const project = fixture();
    const owner = createCel({
      layerId: "other",
      frameIndex: 0,
      buffer: fromAscii("hA", rgbaLegend, "rgba"),
    });
    sprite(project).cels = [owner, createLinkedCel(owner, source)];
    new History(project).execute(
      buildAnimationHelper(project, target, {
        type: "duplicate_and_shift",
        frames: [0],
        dx: 1,
        dy: 0,
      }).command,
    );
    expect(cel(project, 3).linkedTo).toBeUndefined();
    expect(cel(project, 3).buffer.data).not.toBe(cel(project, 3, "other").buffer.data);
    expect(toAscii(cel(project, 3).buffer, rgbaLegend)).toBe("hA");
    expect(cel(project, 0).buffer).toBe(cel(project, 0, "other").buffer);
  });

  test("tweens negative ties upward, preserves interior art and endpoints, and fills missing cels", () => {
    const project = fixture(undefined, 5);
    sprite(project).cels.push(
      createCel({
        ...source,
        frameIndex: 2,
        x: 9,
        y: 8,
        buffer: fromAscii("hA", rgbaLegend, "rgba"),
      }),
      createCel({
        ...source,
        frameIndex: 4,
        x: 0,
        y: -3,
        buffer: fromAscii("h", rgbaLegend, "rgba"),
      }),
    );
    const before = serializeProject(project);
    const edit = buildAnimationHelper(project, target, { type: "tween_positions", from: 0, to: 4 });
    expect(serializeProject(project)).toBe(before);
    const history = new History(project);
    history.execute(edit.command);
    expect([0, 1, 2, 3, 4].map((frame) => [cel(project, frame).x, cel(project, frame).y])).toEqual([
      [-2, 3],
      [-1, 2],
      [-1, 0],
      [0, -1],
      [0, -3],
    ]);
    expect([0, 1, 2, 3, 4].map((frame) => toAscii(cel(project, frame).buffer, rgbaLegend))).toEqual(
      ["Ah", "Ah", "hA", "Ah", "h"],
    );
    expect(cel(project, 1).buffer.data).not.toBe(cel(project, 0).buffer.data);
    expect(cel(project, 1).buffer.data).not.toBe(cel(project, 3).buffer.data);
    expect(history.undoCount).toBe(1);
    const after = serializeProject(project);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    history.redo();
    expect(serializeProject(project)).toBe(after);
  });

  test("tween moves an existing link without changing its shared pixels", () => {
    const project = fixture(undefined, 3);
    sprite(project).cels.push(
      createLinkedCel(cel(project, 0), { layerId: "ink", frameIndex: 1, x: 20, y: 30 }),
      createCel({ ...source, frameIndex: 2, x: 2, y: 5, buffer: cel(project, 0).buffer }),
    );
    new History(project).execute(
      buildAnimationHelper(project, target, { type: "tween_positions", from: 0, to: 2 }).command,
    );
    expect(cel(project, 1)).toMatchObject({ x: 0, y: 4, linkedTo: source });
    expect(cel(project, 1).buffer).toBe(cel(project, 0).buffer);
  });

  test("tween does not round an exact positive half down after fractional ratio drift", () => {
    const project = fixture(undefined, 11);
    cel(project, 0).x = -30;
    sprite(project).cels.push(
      createCel({ ...source, frameIndex: 10, x: 15, y: 3, buffer: cel(project, 0).buffer }),
    );
    new History(project).execute(
      buildAnimationHelper(project, target, { type: "tween_positions", from: 0, to: 10 }).command,
    );
    expect(cel(project, 7).x).toBe(2);
    expect([1, 3, 5, 9].map((frame) => cel(project, frame).x)).toEqual([-25, -16, -7, 11]);
  });

  test("adjacent or already aligned tween is a no-op that preserves redo and identities", () => {
    const project = fixture(undefined, 3);
    sprite(project).cels.push(
      createCel({ ...source, frameIndex: 1, x: -2, y: 3, buffer: cel(project, 0).buffer }),
      createCel({ ...source, frameIndex: 2, x: -2, y: 3, buffer: cel(project, 0).buffer }),
    );
    const history = new History(project);
    history.execute({ type: "MoveCel", params: { target, x: -1, y: 3 } });
    history.undo();
    const before = serializeProject(project);
    const original = cel(project, 0).buffer.data;
    for (const to of [1, 2])
      history.execute(
        buildAnimationHelper(project, target, { type: "tween_positions", from: 0, to }).command,
      );
    expect(serializeProject(project)).toBe(before);
    expect(cel(project, 0).buffer.data).toBe(original);
    expect(history.undoCount).toBe(0);
    expect(history.redoCount).toBe(1);
  });

  test.each([
    {
      type: "walk_cycle_scaffold",
      positions: [
        [-2, 3],
        [-1, 2],
        [-2, 3],
        [-3, 4],
      ],
    },
    {
      type: "generate_idle_bob",
      positions: [
        [-2, 3],
        [-2, 2],
        [-2, 3],
        [-2, 4],
      ],
    },
  ])("$type appends four default exact copies in one undo step", ({ type, positions }) => {
    const project = fixture(fromAscii("AB.C", indexedLegend));
    const before = serializeProject(project);
    const edit = buildAnimationHelper(project, target, { type });
    expect(serializeProject(project)).toBe(before);
    expect(edit.summary).toMatchObject({ helper: type, frames: [3, 4, 5, 6], changedTargets: 4 });
    expect(serializeCommand(edit.command)).toBe(
      serializeCommand(buildAnimationHelper(project, target, { type }).command),
    );
    const history = new History(project);
    history.execute(edit.command);
    expect([3, 4, 5, 6].map((frame) => [cel(project, frame).x, cel(project, frame).y])).toEqual(
      positions,
    );
    expect(sprite(project).frames.map((frame) => frame.durationMs)).toEqual([
      70, 80, 90, 100, 100, 100, 100,
    ]);
    expect([3, 4, 5, 6].map((frame) => toAscii(cel(project, frame).buffer, indexedLegend))).toEqual(
      ["AB.C", "AB.C", "AB.C", "AB.C"],
    );
    expect(new Set([0, 3, 4, 5, 6].map((frame) => cel(project, frame).buffer.data)).size).toBe(5);
    expect(history.undoCount).toBe(1);
    const after = serializeProject(project);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    history.redo();
    expect(serializeProject(project)).toBe(after);
  });

  test("walk uses deterministic triangle phases and upward rounding for arbitrary frame counts", () => {
    const project = fixture();
    new History(project).execute(
      buildAnimationHelper(project, target, {
        type: "walk_cycle_scaffold",
        frames: 8,
        stepX: -3,
        stepY: 1,
        durationMs: 17,
      }).command,
    );
    expect(
      [3, 4, 5, 6, 7, 8, 9, 10].map((frame) => [cel(project, frame).x, cel(project, frame).y]),
    ).toEqual([
      [-2, 3],
      [-3, 3],
      [-5, 2],
      [-3, 3],
      [-2, 3],
      [0, 4],
      [1, 4],
      [0, 4],
    ]);
    expect(
      sprite(project)
        .frames.slice(3)
        .map((frame) => frame.durationMs),
    ).toEqual([17, 17, 17, 17, 17, 17, 17, 17]);
    expect(toAscii(cel(project, 4).buffer, rgbaLegend)).toBe("Ah");
  });

  test("idle zero amplitude still appends independent frames", () => {
    const project = fixture();
    new History(project).execute(
      buildAnimationHelper(project, target, { type: "generate_idle_bob", frames: 2, amplitude: 0 })
        .command,
    );
    expect([3, 4].map((frame) => [cel(project, frame).x, cel(project, frame).y])).toEqual([
      [-2, 3],
      [-2, 3],
    ]);
    expect(cel(project, 3).buffer.data).not.toBe(cel(project, 4).buffer.data);
  });

  test("bounce samples exact nearest bytes, centers shapes and preserves their bottom anchor plus bob", () => {
    const project = fixture(fromAscii("AB\n.C", indexedLegend));
    const before = serializeProject(project);
    const history = new History(project);
    history.execute(
      buildAnimationHelper(project, target, { type: "bounce_squash_stretch" }).command,
    );
    expect(
      [3, 4, 5, 6].map((frame) => {
        const entry = cel(project, frame);
        return [
          entry.x,
          entry.y,
          entry.buffer.width,
          entry.buffer.height,
          entry.y + entry.buffer.height,
        ];
      }),
    ).toEqual([
      [-2, 3, 2, 2, 5],
      [-1, 0, 1, 3, 3],
      [-2, 3, 2, 2, 5],
      [-2, 6, 3, 1, 7],
    ]);
    expect([3, 4, 5, 6].map((frame) => toAscii(cel(project, frame).buffer, indexedLegend))).toEqual(
      ["AB\n.C", "A\nA\n.", "AB\n.C", "AAB"],
    );
    expect(history.undoCount).toBe(1);
    const after = serializeProject(project);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    history.redo();
    expect(serializeProject(project)).toBe(after);
  });

  test("bounce copies hidden transparent RGBA bytes without alpha blending", () => {
    const project = fixture(fromAscii("Ah\nhA", rgbaLegend, "rgba"));
    new History(project).execute(
      buildAnimationHelper(project, target, { type: "bounce_squash_stretch", amplitude: 0 })
        .command,
    );
    expect(toAscii(cel(project, 4).buffer, rgbaLegend)).toBe("A\nA\nh");
    expect(toAscii(cel(project, 6).buffer, rgbaLegend)).toBe("AAh");
    expect(cel(project, 4).buffer.data).not.toBe(cel(project, 0).buffer.data);
  });

  test.each(["walk_cycle_scaffold", "generate_idle_bob", "bounce_squash_stretch"])(
    "%s copies a linked source without retaining its link",
    (type) => {
      const project = fixture();
      sprite(project).cels.push(
        createLinkedCel(cel(project, 0), { layerId: "ink", frameIndex: 1, x: 4, y: -3 }),
      );
      new History(project).execute(
        buildAnimationHelper(project, { ...target, frameIndex: 1 }, { type }).command,
      );
      expect(cel(project, 3)).toMatchObject({ x: 4, y: -3 });
      expect(cel(project, 3).linkedTo).toBeUndefined();
      expect(cel(project, 3).buffer.data).not.toBe(cel(project, 0).buffer.data);
      expect(cel(project, 1).buffer).toBe(cel(project, 0).buffer);
    },
  );

  test.each([
    null,
    {},
    { type: "unknown" },
    { type: "duplicate_and_shift", frames: [], dx: 0, dy: 0 },
    { type: "duplicate_and_shift", frames: [0, 0], dx: 0, dy: 0 },
    { type: "duplicate_and_shift", frames: [0], dx: 0.5, dy: 0 },
    { type: "duplicate_and_shift", frames: [0], dx: 1_000_001, dy: 0 },
    { type: "duplicate_and_shift", frames: Array.from({ length: 65 }, (_, i) => i), dx: 0, dy: 0 },
    { type: "tween_positions", from: 2, to: 2 },
    { type: "tween_positions", from: 2, to: 0 },
    { type: "tween_positions", from: -1, to: 2 },
    { type: "tween_positions", from: 0, to: 1.5 },
    { type: "walk_cycle_scaffold", frames: 1 },
    { type: "walk_cycle_scaffold", frames: 33 },
    { type: "walk_cycle_scaffold", stepX: -1_000_001 },
    { type: "walk_cycle_scaffold", durationMs: 0 },
    { type: "generate_idle_bob", amplitude: 65 },
    { type: "generate_idle_bob", amplitude: -1 },
    { type: "bounce_squash_stretch", strength: 0.5 },
    { type: "bounce_squash_stretch", strength: 65 },
  ])("rejects malformed operations before changing the project: %j", (operation) => {
    const project = fixture();
    const before = serializeProject(project);
    expect(() => buildAnimationHelper(project, target, operation)).toThrow();
    expect(serializeProject(project)).toBe(before);
  });

  test("every operation schema rejects unknown fields and a mismatched discriminator", () => {
    const examples = [
      { type: "duplicate_and_shift", frames: [0], dx: 0, dy: 0 },
      { type: "tween_positions", from: 0, to: 1 },
      { type: "walk_cycle_scaffold" },
      { type: "generate_idle_bob" },
      { type: "bounce_squash_stretch" },
    ];
    for (const operation of examples) {
      const schema = animationSchemas[operation.type as keyof typeof animationSchemas];
      expect(schema.safeParse(operation).success).toBe(true);
      expect(schema.safeParse({ ...operation, typo: true }).success).toBe(false);
      expect(schema.safeParse({ ...operation, type: "wrong" }).success).toBe(false);
    }
  });

  test.each([
    { type: "duplicate_and_shift", frames: [0, 1], dx: 0, dy: 0 },
    { type: "duplicate_and_shift", frames: [0, 3], dx: 0, dy: 0 },
    { type: "tween_positions", from: 0, to: 2 },
    { type: "tween_positions", from: 0, to: 3 },
  ])("validates all source frames before returning any edit: %j", (operation) => {
    const project = fixture();
    const before = serializeProject(project);
    const original = cel(project, 0).buffer.data;
    expect(() => buildAnimationHelper(project, target, operation)).toThrow();
    expect(serializeProject(project)).toBe(before);
    expect(cel(project, 0).buffer.data).toBe(original);
  });

  test.each([
    { ...target, spriteId: "missing" },
    { ...target, layerId: "missing" },
    { ...target, frameIndex: 1 },
    { ...target, frameIndex: 3 },
    { ...target, frameIndex: 0.5 },
    { ...target, extra: true },
  ])("rejects a missing or invalid explicit source target: %j", (badTarget) => {
    const project = fixture();
    const before = serializeProject(project);
    expect(() => buildAnimationHelper(project, badTarget, { type: "generate_idle_bob" })).toThrow();
    expect(serializeProject(project)).toBe(before);
  });

  test("rejects a group target instead of falling back to image artwork", () => {
    const project = fixture();
    sprite(project).layers.push(createLayer({ id: "group", type: "group" }));
    expect(() =>
      buildAnimationHelper(project, { ...target, layerId: "group" }, { type: "generate_idle_bob" }),
    ).toThrow();
  });

  test.each(["target", "ancestor", "other copied layer"])(
    "History atomically rejects locked %s content",
    (locked) => {
      const project = fixture();
      if (locked === "ancestor") {
        sprite(project).layers.push(createLayer({ id: "group", type: "group", locked: true }));
        sprite(project).layers[0]!.parentId = "group";
      } else sprite(project).layers[locked === "target" ? 0 : 1]!.locked = true;
      sprite(project).cels.push(
        createCel({ layerId: "other", frameIndex: 0, buffer: cel(project, 0).buffer }),
      );
      const before = serializeProject(project);
      const original = cel(project, 0).buffer.data;
      const edit = buildAnimationHelper(project, target, {
        type: "duplicate_and_shift",
        frames: [0],
        dx: 1,
        dy: 1,
      });
      const history = new History(project);
      expect(() => history.execute(edit.command)).toThrow(/lock/i);
      expect(serializeProject(project)).toBe(before);
      expect(cel(project, 0).buffer.data).toBe(original);
      expect(history.undoCount).toBe(0);
    },
  );

  test("locked interior linked cel rejects tween without changing its owner or history", () => {
    const project = fixture();
    sprite(project).cels.push(
      createLinkedCel(cel(project, 0), { layerId: "ink", frameIndex: 1, x: 20, y: 30 }),
      createCel({ ...source, frameIndex: 2, x: 2, y: 5, buffer: cel(project, 0).buffer }),
    );
    const edit = buildAnimationHelper(project, target, { type: "tween_positions", from: 0, to: 2 });
    sprite(project).layers[0]!.locked = true;
    const before = serializeProject(project);
    const history = new History(project);
    expect(() => history.execute(edit.command)).toThrow(/lock/i);
    expect(serializeProject(project)).toBe(before);
    expect(history.undoCount).toBe(0);
  });

  test("preflights command count before serializing hundreds of missing tween cels", () => {
    const project = fixture(undefined, 1026);
    sprite(project).cels.push(
      createCel({ ...source, frameIndex: 1025, buffer: cel(project, 0).buffer }),
    );
    const before = serializeProject(project);
    expect(() =>
      buildAnimationHelper(project, target, { type: "tween_positions", from: 0, to: 1025 }),
    ).toThrow(/1024|command|node/i);
    expect(serializeProject(project)).toBe(before);
  });

  test.each(["walk_cycle_scaffold", "generate_idle_bob", "bounce_squash_stretch"])(
    "%s preflights aggregate copied bytes",
    (type) => {
      const project = fixture(createIndexedBuffer(2048, 512));
      expect(() =>
        buildAnimationHelper(project, target, {
          type,
          frames: 17,
          ...(type === "bounce_squash_stretch" ? { strength: 0 } : {}),
        }),
      ).toThrow(/16 MiB|bytes|buffer/i);
      expect(sprite(project).frames).toHaveLength(3);
    },
  );

  test("full-frame duplicate counts copied buffers from other layers", () => {
    const project = fixture(createRgbaBuffer(2048, 1024));
    sprite(project).cels.push(
      createCel({ layerId: "other", frameIndex: 0, buffer: createRgbaBuffer(2048, 1025) }),
    );
    expect(() =>
      buildAnimationHelper(project, target, {
        type: "duplicate_and_shift",
        frames: [0],
        dx: 0,
        dy: 0,
      }),
    ).toThrow(/16 MiB|bytes|buffer/i);
    expect(sprite(project).frames).toHaveLength(3);
  });

  test("preflights all shape dimensions and resulting offsets before generating buffers", () => {
    const project = fixture(createIndexedBuffer(2048, 1));
    expect(() => buildAnimationHelper(project, target, { type: "bounce_squash_stretch" })).toThrow(
      /2048|dimension/i,
    );
    cel(project, 0).x = -1_000_000;
    expect(() =>
      buildAnimationHelper(project, target, {
        type: "duplicate_and_shift",
        frames: [0],
        dx: -1,
        dy: 0,
      }),
    ).toThrow();
    expect(() => buildAnimationHelper(project, target, { type: "walk_cycle_scaffold" })).toThrow();
    cel(project, 0).y = 1_000_000;
    expect(() => buildAnimationHelper(project, target, { type: "generate_idle_bob" })).toThrow();
    expect(sprite(project).frames).toHaveLength(3);
  });
});
