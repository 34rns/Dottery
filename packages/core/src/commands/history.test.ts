/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the referenced model records. */
import { describe, expect, test } from "vitest";
import {
  createCel,
  createIndexedBuffer,
  createLayer,
  createPalette,
  createProject,
  createSprite,
} from "../model/factories.js";
import { serializeProject } from "../model/serialization.js";
import { History, type Patch } from "./index.js";

const target = { spriteId: "sprite", layerId: "layer", frameIndex: 0 };
const instant = "2026-12-06T12:00:00.000Z";
const set = (x: number, color = 1) => ({
  type: "SetPixels",
  params: { target, pixels: [{ x, y: 0, color }] },
});
function sample() {
  return createProject({
    id: "project",
    createdAt: instant,
    palettes: [
      createPalette({
        id: "palette",
        colors: [
          { r: 0, g: 0, b: 0, a: 0 },
          { r: 255, g: 0, b: 0, a: 255 },
        ],
      }),
    ],
    sprites: [
      createSprite({
        id: "sprite",
        width: 4,
        height: 1,
        colorMode: "indexed",
        paletteId: "palette",
        layers: [createLayer({ id: "layer" })],
        cels: [createCel({ layerId: "layer", frameIndex: 0, buffer: createIndexedBuffer(4, 1) })],
      }),
    ],
  });
}

function afterPixel(patch: Patch, color: number) {
  const change = patch.changes[0];
  if (change?.kind !== "pixels") throw new Error("Expected pixel fixture");
  change.pixels[0]!.after = color;
}

describe("history", () => {
  test("undo and redo restore exact snapshots while retaining caller identities", () => {
    const project = sample();
    const buffer = project.sprites[0]!.cels[0]!.buffer;
    const data = buffer.data;
    const before = serializeProject(project);
    const history = new History(project);
    history.execute(set(0), { label: "One pixel" });
    const after = serializeProject(project);
    expect([history.undoCount, history.redoCount, history.undoLabel, history.redoLabel]).toEqual([
      1,
      0,
      "One pixel",
      undefined,
    ]);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    expect([history.undoCount, history.redoCount, history.undoLabel, history.redoLabel]).toEqual([
      0,
      1,
      undefined,
      "One pixel",
    ]);
    history.redo();
    expect(serializeProject(project)).toBe(after);
    expect(project.sprites[0]!.cels[0]!.buffer).toBe(buffer);
    expect(buffer.data).toBe(data);
  });

  test("branching clears redo, while empty commands preserve it", () => {
    const project = sample();
    const history = new History(project);
    history.execute(set(0));
    history.undo();
    const memory = history.memoryUsageBytes;
    expect(history.execute(set(0, 0)).changes).toEqual([]);
    expect([history.undoCount, history.redoCount, history.memoryUsageBytes]).toEqual([
      0,
      1,
      memory,
    ]);
    history.execute(set(1));
    expect([history.undoCount, history.redoCount]).toEqual([1, 0]);
    expect(history.redo()).toBeUndefined();
    history.undo();
    expect(Array.from(project.sprites[0]!.cels[0]!.buffer.data)).toEqual([0, 0, 0, 0]);
    expect(history.undo()).toBeUndefined();
  });

  test("a nested Batch is a single history step with net pixels", () => {
    const project = sample();
    const history = new History(project);
    history.execute({
      type: "Batch",
      params: { commands: [set(0), { type: "Batch", params: { commands: [set(1), set(0, 0)] } }] },
    });
    expect(history.undoCount).toBe(1);
    history.undo();
    expect(Array.from(project.sprites[0]!.cels[0]!.buffer.data)).toEqual([0, 0, 0, 0]);
    history.redo();
    expect(Array.from(project.sprites[0]!.cels[0]!.buffer.data)).toEqual([0, 1, 0, 0]);
  });

  test("only explicit matching stroke keys merge and preserve earliest old values", () => {
    const project = sample();
    const history = new History(project);
    history.execute(set(0), { mergeKey: "pointer-1", label: "Stroke" });
    history.execute(
      { type: "DrawLine", params: { target, from: { x: 1, y: 0 }, to: { x: 2, y: 0 }, color: 1 } },
      { mergeKey: "pointer-1" },
    );
    history.execute(set(0, 0), { mergeKey: "pointer-1" });
    expect([history.undoCount, history.undoLabel]).toEqual([1, "Stroke"]);
    history.undo();
    expect(Array.from(project.sprites[0]!.cels[0]!.buffer.data)).toEqual([0, 0, 0, 0]);
    history.redo();
    expect(Array.from(project.sprites[0]!.cels[0]!.buffer.data)).toEqual([0, 1, 1, 0]);
    history.execute(set(3), { mergeKey: "pointer-1" });
    expect(history.undoCount).toBe(2);
  });

  test("unkeyed and different-key strokes never merge", () => {
    const history = new History(sample());
    history.execute(set(0));
    history.execute(set(1));
    history.execute(set(2), { mergeKey: "a" });
    history.execute(set(3), { mergeKey: "b" });
    expect(history.undoCount).toBe(4);
  });

  test("a no-op stroke with another merge key ends the prior sequence", () => {
    const history = new History(sample());
    history.execute(set(0), { mergeKey: "a" });
    history.execute(set(3, 0), { mergeKey: "b" });
    history.execute(set(1), { mergeKey: "a" });
    expect(history.undoCount).toBe(2);
  });

  test("stroke merging requires the same canonical owner, including no-op boundaries", () => {
    const project = sample();
    const sprite = project.sprites[0]!;
    sprite.layers.push(createLayer({ id: "other" }));
    sprite.cels.push(
      createCel({ layerId: "other", frameIndex: 0, buffer: createIndexedBuffer(4, 1) }),
    );
    const history = new History(project);
    history.execute(set(0), { mergeKey: "a" });
    history.execute(
      { ...set(0, 0), params: { ...set(0, 0).params, target: { ...target, layerId: "other" } } },
      { mergeKey: "a" },
    );
    history.execute(set(1), { mergeKey: "a" });
    history.execute(
      { ...set(2), params: { ...set(2).params, target: { ...target, layerId: "other" } } },
      { mergeKey: "a" },
    );
    expect(history.undoCount).toBe(3);
    history.undo();
    expect(Array.from(sprite.cels[0]!.buffer.data)).toEqual([1, 1, 0, 0]);
    expect(Array.from(sprite.cels[1]!.buffer.data)).toEqual([0, 0, 0, 0]);
  });

  test("commit and rollback conflicts preserve the pending transaction for recovery", () => {
    const project = sample();
    const history = new History(project);
    history.begin("Pending");
    history.execute(set(0));
    const data = project.sprites[0]!.cels[0]!.buffer.data;
    data[0] = 0;
    const before = serializeProject(project);
    expect(() => history.commit()).toThrow();
    expect(() => history.rollback()).toThrow();
    expect(serializeProject(project)).toBe(before);
    expect([history.undoCount, history.redoCount, history.transactionLabel]).toEqual([
      0,
      0,
      "Pending",
    ]);
    data[0] = 1;
    history.rollback();
    expect(history.transactionLabel).toBeUndefined();
    expect(data[0]).toBe(0);
  });

  test("a non-stroke no-op and undo/redo end a merge sequence", () => {
    const history = new History(sample());
    history.execute(set(0), { mergeKey: "a" });
    history.execute({
      type: "ClearRegion",
      params: { target, rect: { x: 9, y: 0, width: 1, height: 1 } },
    });
    history.execute(set(1), { mergeKey: "a" });
    expect(history.undoCount).toBe(2);
    history.undo();
    history.redo();
    history.execute(set(2), { mergeKey: "a" });
    expect(history.undoCount).toBe(3);
  });

  test("a fully restored merged stroke consumes no retained entry", () => {
    const history = new History(sample());
    history.execute(set(3));
    history.execute(set(0), { mergeKey: "a" });
    history.execute(set(0, 0), { mergeKey: "a" });
    expect(history.undoCount).toBe(1);
    history.execute(set(1), { mergeKey: "a" });
    expect(history.undoCount).toBe(2);
  });

  test("transactions group net changes under a label and exclude pending memory", () => {
    const project = sample();
    const history = new History(project);
    history.begin("AI: draw tree");
    expect(history.transactionLabel).toBe("AI: draw tree");
    history.execute(set(0));
    history.execute(set(1));
    history.execute(set(0, 0));
    expect([history.undoCount, history.memoryUsageBytes]).toEqual([0, 0]);
    const patch = history.commit();
    expect(patch.changes).toMatchObject([{ pixels: [{ index: 1, before: 0, after: 1 }] }]);
    expect([history.undoCount, history.undoLabel, history.transactionLabel]).toEqual([
      1,
      "AI: draw tree",
      undefined,
    ]);
    history.undo();
    expect(Array.from(project.sprites[0]!.cels[0]!.buffer.data)).toEqual([0, 0, 0, 0]);
    history.redo();
    expect(Array.from(project.sprites[0]!.cels[0]!.buffer.data)).toEqual([0, 1, 0, 0]);
  });

  test("rollback restores the document and preserves existing undo and redo", () => {
    const project = sample();
    const history = new History(project);
    history.execute(set(3));
    history.execute(set(2));
    history.undo();
    const before = serializeProject(project);
    const memory = history.memoryUsageBytes;
    history.begin("Discard");
    history.execute(set(0));
    history.execute(set(1));
    expect([history.undoCount, history.redoCount]).toEqual([1, 1]);
    history.rollback();
    expect(serializeProject(project)).toBe(before);
    expect([history.undoCount, history.redoCount, history.memoryUsageBytes]).toEqual([
      1,
      1,
      memory,
    ]);
    history.redo();
    expect(Array.from(project.sprites[0]!.cels[0]!.buffer.data)).toEqual([0, 0, 1, 1]);
  });

  test("empty and net-empty transactions preserve redo but break merging", () => {
    const history = new History(sample());
    history.execute(set(3));
    history.undo();
    history.begin("Empty");
    history.commit();
    history.begin("Restore");
    history.execute(set(0));
    history.execute(set(0, 0));
    expect(history.commit().changes).toEqual([]);
    expect([history.undoCount, history.redoCount]).toEqual([0, 1]);
    history.redo();
    history.execute(set(0), { mergeKey: "a" });
    history.begin("Boundary");
    history.rollback();
    history.execute(set(1), { mergeKey: "a" });
    expect(history.undoCount).toBe(3);
  });

  test("rejects nesting, undo/redo while pending, and unmatched boundaries", () => {
    const history = new History(sample());
    expect(() => history.commit()).toThrow();
    expect(() => history.rollback()).toThrow();
    history.begin("Outer");
    history.execute(set(0));
    expect(() => history.begin("Inner")).toThrow();
    expect(() => history.undo()).toThrow();
    expect(() => history.redo()).toThrow();
    expect(history.transactionLabel).toBe("Outer");
    history.rollback();
    expect(history.undoCount).toBe(0);
  });

  test("invalid late commands leave project, stacks, memory and pending edits unchanged", () => {
    const project = sample();
    const history = new History(project);
    history.execute(set(3));
    history.undo();
    history.begin("Pending");
    history.execute(set(0));
    const before = serializeProject(project);
    const memory = history.memoryUsageBytes;
    expect(() =>
      history.execute({ type: "Batch", params: { commands: [set(1), set(2, 2)] } }),
    ).toThrow();
    expect(serializeProject(project)).toBe(before);
    expect([
      history.undoCount,
      history.redoCount,
      history.memoryUsageBytes,
      history.transactionLabel,
    ]).toEqual([0, 1, memory, "Pending"]);
    history.commit();
    expect([history.undoCount, history.redoCount]).toEqual([1, 0]);
  });

  test("patch conflicts leave undo and redo entries intact", () => {
    const project = sample();
    const history = new History(project);
    history.execute(set(0));
    const data = project.sprites[0]!.cels[0]!.buffer.data;
    data[0] = 0;
    const before = serializeProject(project);
    const memory = history.memoryUsageBytes;
    expect(() => history.undo()).toThrow();
    expect(serializeProject(project)).toBe(before);
    expect([history.undoCount, history.redoCount, history.memoryUsageBytes]).toEqual([
      1,
      0,
      memory,
    ]);
    data[0] = 1;
    history.undo();
    data[0] = 1;
    expect(() => history.redo()).toThrow();
    expect([history.undoCount, history.redoCount]).toEqual([0, 1]);
  });

  test("caller mutation of execute/undo/redo/commit results cannot corrupt history", () => {
    const project = sample();
    const history = new History(project);
    afterPixel(history.execute(set(0)), 0);
    afterPixel(history.undo()!, 1);
    afterPixel(history.redo()!, 0);
    history.undo();
    expect(project.sprites[0]!.cels[0]!.buffer.data[0]).toBe(0);
    history.begin("Group");
    history.execute(set(1));
    afterPixel(history.commit(), 0);
    history.undo();
    history.redo();
    expect(project.sprites[0]!.cels[0]!.buffer.data[1]).toBe(1);
  });

  test("evicts oldest entries by count, including default 100-entry capacity", () => {
    const project = sample();
    const history = new History(project, { maxEntries: 2 });
    history.execute(set(0));
    history.execute(set(1));
    history.execute(set(2));
    expect(history.undoCount).toBe(2);
    history.undo();
    history.undo();
    expect(Array.from(project.sprites[0]!.cels[0]!.buffer.data)).toEqual([1, 0, 0, 0]);
    const defaults = new History(sample());
    for (let i = 0; i < 101; i++) defaults.execute(set(0, i % 2 === 0 ? 1 : 0));
    expect(defaults.undoCount).toBe(100);
  });

  test("memory counts UTF-8 metadata and compact bytes across both stacks and evicts oldest", () => {
    const probe = new History(sample());
    probe.execute(set(0), { label: "🌲é" });
    const bytes = probe.memoryUsageBytes;
    const ascii = new History(sample());
    ascii.execute(set(0), { label: "abc" });
    // Six UTF-8 label bytes versus three, with otherwise identical retained data.
    expect(bytes - ascii.memoryUsageBytes).toBe(3);
    const history = new History(sample(), { memoryBudgetBytes: bytes });
    history.execute(set(0), { label: "🌲é" });
    history.undo();
    expect(history.memoryUsageBytes).toBe(bytes);
    history.redo();
    history.execute(set(1), { label: "🌲é" });
    expect(history.undoCount).toBe(1);
    history.undo();
    expect(history.redoCount).toBe(1);
  });

  test.each([{ maxEntries: 0 }, { memoryBudgetBytes: 0 }, { memoryBudgetBytes: 1 }])(
    "zero or tiny retention still applies edits %j",
    (options) => {
      const project = sample();
      const history = new History(project, options);
      history.execute(set(0));
      expect(project.sprites[0]!.cels[0]!.buffer.data[0]).toBe(1);
      expect([history.undoCount, history.redoCount, history.memoryUsageBytes]).toEqual([0, 0, 0]);
      history.begin("Oversized");
      history.execute(set(1));
      history.commit();
      expect(history.undoCount).toBe(0);
      expect(project.sprites[0]!.cels[0]!.buffer.data[1]).toBe(1);
    },
  );

  test("an oversized new entry clears all retained history", () => {
    const probe = new History(sample());
    probe.execute(set(0));
    const project = sample();
    const history = new History(project, { memoryBudgetBytes: probe.memoryUsageBytes });
    history.execute(set(0));
    history.execute({
      type: "DrawLine",
      params: { target, from: { x: 1, y: 0 }, to: { x: 3, y: 0 }, color: 1 },
    });
    expect([history.undoCount, history.redoCount, history.memoryUsageBytes]).toEqual([0, 0, 0]);
    expect(Array.from(project.sprites[0]!.cels[0]!.buffer.data)).toEqual([1, 1, 1, 1]);
  });

  test.each([
    { maxEntries: -1 },
    { maxEntries: 1.5 },
    { memoryBudgetBytes: Number.POSITIVE_INFINITY },
    { memoryBudgetBytes: Number.MAX_SAFE_INTEGER + 1 },
    { extra: 1 },
  ])("rejects invalid retention options %j", (options) => {
    expect(() => new History(sample(), options)).toThrow();
  });

  test("invalid labels/options are rejected before applying the command", () => {
    const project = sample();
    const history = new History(project);
    const before = serializeProject(project);
    for (const options of [{ label: "" }, { mergeKey: "" }, { label: "ok", extra: undefined }])
      expect(() => history.execute(set(0), options)).toThrow();
    expect(() => history.begin("")).toThrow();
    expect(serializeProject(project)).toBe(before);
  });
});
