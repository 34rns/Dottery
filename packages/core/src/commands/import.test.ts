/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the referenced records. */
import { describe, expect, test } from "vitest";
import { encodePng } from "../formats/png.js";
import { serializeRasterImage } from "../formats/slice.js";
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
import { createReferenceAsset, type RefImage } from "../model/reference.js";
import { deserializeProject, serializeProject } from "../model/serialization.js";
import {
  applyPatch,
  createCommand,
  deserializeCommand,
  History,
  invertPatch,
  serializeCommand,
} from "./index.js";

const zero = { r: 0, g: 0, b: 0, a: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 255 };
const bytes = Uint8ClampedArray.from([255, 0, 0, 255, 0, 0, 255, 255]);
function fixture(indexed = false) {
  const owner = createCel({
    layerId: "ink",
    frameIndex: 0,
    x: -1,
    y: 2,
    buffer: indexed
      ? createIndexedBuffer(1, 1, new Uint8Array([1]))
      : createRgbaBuffer(1, 1, bytes.slice(0, 4)),
  });
  return createProject({
    id: "p",
    createdAt: "2026-12-07T00:00:00.000Z",
    palettes: [createPalette({ id: "palette", colors: [zero, red, blue] })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 1,
        height: 1,
        colorMode: indexed ? "indexed" : "rgba",
        paletteId: "palette",
        layers: [
          createLayer({ id: "g", type: "group" }),
          createLayer({ id: "ink", parentId: "g" }),
          createLayer({ id: "other" }),
        ],
        frames: [createFrame({ durationMs: 11 }), createFrame({ index: 1, durationMs: 22 })],
        cels: [owner, createLinkedCel(owner, { layerId: "other", frameIndex: 1, x: 3, y: 4 })],
        tags: [{ name: "old", from: 0, to: 1, direction: "reverse", repeat: 2 }],
      }),
    ],
  });
}
function command(mode: "append" | "replace" = "append") {
  return {
    type: "ImportSpriteSheet",
    params: {
      spriteId: "sprite",
      layerId: "ink",
      image: serializeRasterImage({ width: 2, height: 1, data: bytes }),
      slicing: { mode: "grid", cellWidth: 1, cellHeight: 1 },
      mode,
      durationMs: 77,
    },
  };
}
describe("command-backed sprite sheet import", () => {
  test.each([false, true])(
    "append preserves old timeline, cels, links and exact pixels (indexed=%s)",
    (indexed) => {
      const p = fixture(indexed);
      const before = serializeProject(p);
      const cmd = createCommand(command());
      const encoded = serializeCommand(cmd);
      const patch = deserializeCommand(encoded).apply(p);
      const s = p.sprites[0]!;
      expect(s.frames.map((f) => f.durationMs)).toEqual([11, 22, 77, 77]);
      expect(s.tags).toEqual([{ name: "old", from: 0, to: 1, direction: "reverse", repeat: 2 }]);
      expect(s.cels.slice(0, 2).map((c) => [c.x, c.y])).toEqual([
        [-1, 2],
        [3, 4],
      ]);
      expect(s.cels[0]!.buffer).toBe(s.cels[1]!.buffer);
      expect(s.cels.slice(2).map((c) => [c.frameIndex, c.x, c.y, [...c.buffer.data]])).toEqual(
        indexed
          ? [
              [2, 0, 0, [1]],
              [3, 0, 0, [2]],
            ]
          : [
              [2, 0, 0, [255, 0, 0, 255]],
              [3, 0, 0, [0, 0, 255, 255]],
            ],
      );
      expect(p.updatedAt).toBe("2026-12-07T00:00:00.000Z");
      const replay = deserializeProject(before);
      applyPatch(replay, JSON.parse(JSON.stringify(patch)));
      expect(serializeProject(replay)).toBe(serializeProject(p));
      applyPatch(p, invertPatch(patch));
      expect(serializeProject(p)).toBe(before);
      expect(p.sprites[0]!.cels[0]!.buffer).toBe(p.sprites[0]!.cels[1]!.buffer);
    },
  );
  test("replace clears every stale cel/tag but retains other layers and sizes canvas to slices", () => {
    const p = fixture();
    const input = command("replace");
    input.params.slicing.cellWidth = 2;
    createCommand(input).apply(p);
    const s = p.sprites[0]!;
    expect([s.width, s.height]).toEqual([2, 1]);
    expect(s.layers.map((l) => l.id)).toEqual(["g", "ink", "other"]);
    expect(s.tags).toEqual([]);
    expect(s.frames).toEqual([{ index: 0, durationMs: 77 }]);
    expect(s.cels.map((c) => [c.layerId, c.frameIndex, [...c.buffer.data]])).toEqual([
      ["ink", 0, [...bytes]],
    ]);
  });
  test("append only expands canvas at top-left and defaults duration to100ms", () => {
    const p = fixture();
    const input = command();
    input.params.slicing.cellWidth = 2;
    const { durationMs: _, mode: __, ...params } = input.params;
    createCommand({ type: input.type, params }).apply(p);
    expect([p.sprites[0]!.width, p.sprites[0]!.height]).toEqual([2, 1]);
    expect(p.sprites[0]!.cels[0]).toMatchObject({ x: -1, y: 2 });
    expect(p.sprites[0]!.frames[2]!.durationMs).toBe(100);
  });
  test("one history step restores exact snapshots and sharing through undo/redo", () => {
    const p = fixture();
    const before = serializeProject(p);
    const h = new History(p);
    h.execute(command());
    const after = serializeProject(p);
    expect(h.undoCount).toBe(1);
    h.undo();
    expect(serializeProject(p)).toBe(before);
    h.redo();
    expect(serializeProject(p)).toBe(after);
  });
  test.each(["append", "replace"] as const)(
    "%s imports source slices in the specified order with individual durations",
    (mode) => {
      const project = fixture();
      const before = serializeProject(project);
      const history = new History(project);
      const input = command(mode);
      input.params.image = serializeRasterImage({
        width: 3,
        height: 1,
        data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255, 0, 255, 0, 255]),
      });
      const ordered = createCommand({
        ...input,
        params: {
          ...input.params,
          frames: [
            { sliceIndex: 2, durationMs: 205 },
            { sliceIndex: 0 },
            { sliceIndex: 1, durationMs: 40 },
          ],
        },
      });
      history.execute(deserializeCommand(serializeCommand(ordered)));
      const first = mode === "append" ? 2 : 0;
      const sprite = project.sprites[0]!;
      expect(sprite.frames.map((frame) => frame.durationMs)).toEqual(
        mode === "append" ? [11, 22, 205, 77, 40] : [205, 77, 40],
      );
      expect(
        sprite.cels.slice(first).map((cel) => [cel.frameIndex - first, [...cel.buffer.data]]),
      ).toEqual([
        [0, [0, 255, 0, 255]],
        [1, [255, 0, 0, 255]],
        [2, [0, 0, 255, 255]],
      ]);
      const after = serializeProject(project);
      expect(history.undoCount).toBe(1);
      history.undo();
      expect(serializeProject(project)).toBe(before);
      history.redo();
      expect(serializeProject(project)).toBe(after);
    },
  );
  test("import patches and history replay enforce locks at either endpoint", () => {
    const original = fixture();
    const before = serializeProject(original);
    const patch = createCommand(command()).apply(original);
    const locked = deserializeProject(before);
    locked.sprites[0]!.layers[0]!.locked = true;
    const unchanged = serializeProject(locked);
    const lockedPatch = JSON.parse(JSON.stringify(patch));
    lockedPatch.changes[0].before.sprites[0].layers[0].locked = true;
    lockedPatch.changes[0].after.sprites[0].layers[0].locked = true;
    expect(() => applyPatch(locked, lockedPatch)).toThrow(/locked/);
    expect(serializeProject(locked)).toBe(unchanged);
    const p = fixture();
    const h = new History(p);
    h.execute(command());
    p.sprites[0]!.layers[0]!.locked = true;
    const after = serializeProject(p);
    const usage = h.memoryUsageBytes;
    expect(() => h.undo()).toThrow();
    expect(serializeProject(p)).toBe(after);
    expect([h.undoCount, h.redoCount, h.memoryUsageBytes]).toEqual([1, 0, usage]);
  });
  test("import then drawing is one net structural batch and replays exact new pixels", () => {
    const p = fixture();
    const before = serializeProject(p);
    const patch = createCommand({
      type: "Batch",
      params: {
        commands: [
          command(),
          {
            type: "SetPixels",
            params: {
              target: { spriteId: "sprite", layerId: "ink", frameIndex: 2 },
              pixels: [{ x: 0, y: 0, color: blue }],
            },
          },
        ],
      },
    }).apply(p);
    expect([...p.sprites[0]!.cels[2]!.buffer.data]).toEqual([0, 0, 255, 255]);
    const replay = deserializeProject(before);
    applyPatch(replay, patch);
    expect(serializeProject(replay)).toBe(serializeProject(p));
    applyPatch(p, invertPatch(patch));
    expect(serializeProject(p)).toBe(before);
  });
  test("unrelated locked linked content survives append and undo", () => {
    const p = fixture();
    p.sprites[0]!.layers[2]!.locked = true;
    const before = serializeProject(p);
    const h = new History(p);
    h.execute(command());
    expect(p.sprites[0]!.cels[0]!.buffer).toBe(p.sprites[0]!.cels[1]!.buffer);
    h.undo();
    expect(serializeProject(p)).toBe(before);
  });
  test("RGBA hidden RGB/partial alpha survive insertion while indexed transparent maps to zero", () => {
    const raw = Uint8ClampedArray.from([19, 27, 38, 0, 255, 0, 0, 1]);
    for (const indexed of [false, true]) {
      const p = fixture(indexed);
      const input = command("replace");
      input.params.image = serializeRasterImage({ width: 2, height: 1, data: raw });
      input.params.slicing.cellWidth = 2;
      createCommand(input).apply(p);
      expect([...p.sprites[0]!.cels[0]!.buffer.data]).toEqual(indexed ? [0, 1] : [...raw]);
    }
  });
  test("rejects valid oversized document slices and frame overflow", () => {
    const p = fixture();
    const before = serializeProject(p);
    const image = serializeRasterImage({
      width: 2049,
      height: 1,
      data: new Uint8ClampedArray(2049 * 4),
    });
    expect(() =>
      createCommand({
        type: "ImportSpriteSheet",
        params: {
          spriteId: "sprite",
          layerId: "ink",
          image,
          slicing: { mode: "rows-cols", rows: 1, columns: 1 },
        },
      }).apply(p),
    ).toThrow(/2048/);
    expect(serializeProject(p)).toBe(before);
    p.sprites[0]!.frames = Array.from({ length: 4096 }, (_, index) => ({ index, durationMs: 1 }));
    const full = serializeProject(p);
    expect(() => createCommand(command()).apply(p)).toThrow(/4096/);
    expect(serializeProject(p)).toBe(full);
  });
  test.each(["ink", "g", "other"])("replace honors both-endpoint %s locks atomically", (id) => {
    const p = fixture();
    p.sprites[0]!.layers.find((l) => l.id === id)!.locked = true;
    const before = serializeProject(p);
    const sprite = p.sprites[0];
    expect(() => createCommand(command("replace")).apply(p)).toThrow(/locked/);
    expect(serializeProject(p)).toBe(before);
    expect(p.sprites[0]).toBe(sprite);
  });
  test("locked target rejects append even without an old cel at new frames", () => {
    const p = fixture();
    p.sprites[0]!.layers[0]!.locked = true;
    const before = serializeProject(p);
    expect(() => createCommand(command()).apply(p)).toThrow(/locked/);
    expect(serializeProject(p)).toBe(before);
  });
  test("late batch error after import leaves document identities and history unchanged", () => {
    const p = fixture();
    const h = new History(p);
    const before = serializeProject(p);
    const sprite = p.sprites[0];
    expect(() =>
      h.execute({
        type: "Batch",
        params: {
          commands: [
            command(),
            {
              type: "SetPixels",
              params: {
                target: { spriteId: "sprite", layerId: "missing", frameIndex: 2 },
                pixels: [{ x: 0, y: 0, color: red }],
              },
            },
          ],
        },
      }),
    ).toThrow();
    expect(serializeProject(p)).toBe(before);
    expect(p.sprites[0]).toBe(sprite);
    expect([h.undoCount, h.redoCount, h.memoryUsageBytes]).toEqual([0, 0, 0]);
  });
  test("nested Batch Undo policy survives the wire and rejects an edit that cannot be retained", () => {
    const project = fixture();
    const before = serializeProject(project);
    const history = new History(project, { memoryBudgetBytes: 0 });
    const wire = {
      type: "Batch",
      params: {
        commands: [{ type: "Batch", params: { requireUndo: true, commands: [command()] } }],
      },
    };
    const decoded = deserializeCommand(JSON.stringify(wire));
    expect(JSON.parse(serializeCommand(decoded))).toEqual(wire);
    expect(() => history.execute(decoded)).toThrow(/Undo history limit/);
    expect(serializeProject(project)).toBe(before);
    for (const invalid of [false, "true", 1, null])
      expect(() =>
        createCommand({
          type: "Batch",
          params: { commands: [{ type: "Batch", params: { requireUndo: invalid, commands: [] } }] },
        }),
      ).toThrow();
  });

  test("the sheet descriptor requires exactly one source", () => {
    const {
      type,
      params: { image, ...options },
    } = command();
    expect(() => createCommand({ type, params: options })).toThrow();
    expect(() =>
      createCommand({ type, params: { ...options, image, referenceId: "sheet" } }),
    ).toThrow();
    expect(() => createCommand({ type, params: { ...options, referenceId: "" } })).toThrow();
    expect(createCommand({ type, params: { ...options, referenceId: "sheet" } }).params).toEqual({
      ...options,
      referenceId: "sheet",
    });
  });

  test.each([
    ["another sprite", /reference.+specified sprite/i],
    ["non-PNG MIME", /stored PNG reference/i],
    ["mismatched dimensions", /dimensions.+metadata/i],
  ] as const)("rejects a stored reference with %s before editing", (reason, error) => {
    const project = fixture();
    const mime = reason === "non-PNG MIME" ? "image/webp" : "image/png";
    const { assetId, asset } = createReferenceAsset(
      encodePng({ width: 2, height: 1, data: bytes }),
      mime,
    );
    const reference: RefImage = {
      id: "sheet",
      name: "Sheet",
      assetId,
      x: 0,
      y: 0,
      scale: 1,
      rotation: 0,
      flipH: false,
      flipV: false,
      opacity: 100,
      placement: "below",
      locked: false,
      visible: true,
      sourceInfo: {
        width: 2,
        height: reason === "mismatched dimensions" ? 2 : 1,
        mime,
        hash: assetId,
      },
    };
    project.assets = { [assetId]: asset };
    if (reason === "another sprite")
      project.sprites.push(
        createSprite({
          id: "other-sprite",
          width: 1,
          height: 1,
          paletteId: "palette",
          references: [reference],
        }),
      );
    else project.sprites[0]!.references = [reference];
    const before = serializeProject(project);
    const {
      type,
      params: { image: _image, ...options },
    } = command();
    const stored = createCommand({ type, params: { ...options, referenceId: "sheet" } });
    const history = new History(project);
    expect(() => history.execute(stored)).toThrow(error);
    expect(serializeProject(project)).toBe(before);
    expect(history.undoCount).toBe(0);
  });
  test("large transport sides can slice into bounded document cels", () => {
    const p = fixture();
    const data = new Uint8ClampedArray(4096 * 4);
    data.set(bytes);
    createCommand({
      type: "ImportSpriteSheet",
      params: {
        spriteId: "sprite",
        layerId: "ink",
        mode: "replace",
        image: serializeRasterImage({ width: 4096, height: 1, data }),
        slicing: { mode: "rows-cols", rows: 1, columns: 2 },
      },
    }).apply(p);
    expect(p.sprites[0]!.width).toBe(2048);
    expect(p.sprites[0]!.frames).toHaveLength(2);
    expect([...p.sprites[0]!.cels[0]!.buffer.data.slice(0, 8)]).toEqual([...bytes]);
  });
  test.each([
    { layerId: "g" },
    { spriteId: "missing" },
    { durationMs: 0 },
    { frames: [] },
    { frames: [{ sliceIndex: 1 }] },
    { frames: [{ sliceIndex: 1 }, { sliceIndex: 1 }] },
    { frames: [{ sliceIndex: 0 }, { sliceIndex: 2 }] },
    { frames: [{ sliceIndex: -1 }, { sliceIndex: 1 }] },
    { frames: [{ sliceIndex: 0 }, { sliceIndex: 1, durationMs: 0 }] },
    { frames: [{ sliceIndex: 0 }, { sliceIndex: 1, durationMs: 2.5 }] },
    { mode: "wat" },
    { image: { width: 1, height: 1, encoding: "base64", data: "AB==" } },
    { image: { width: 2, height: 1, encoding: "base64", data: "AAAA" } },
    { image: { width: 1, height: 1, encoding: "base64", data: "AAAAAA==", colorMode: "rgba" } },
    { slicing: { mode: "auto", connectivity: 5 } },
    {
      image: { width: 1, height: 1, encoding: "base64", data: "AAAAAA==" },
      slicing: { mode: "auto" },
    },
    {
      image: { width: 4096, height: 1, encoding: "base64", data: "AAAA" },
      slicing: { mode: "grid", cellWidth: 4096, cellHeight: 1 },
    },
  ])("invalid/empty imports reject without edits %j", (override) => {
    const p = fixture();
    const before = serializeProject(p);
    const input = command();
    expect(() =>
      createCommand({ type: input.type, params: { ...input.params, ...override } }).apply(p),
    ).toThrow();
    expect(serializeProject(p)).toBe(before);
  });
});
