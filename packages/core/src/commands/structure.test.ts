/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the referenced records. */
import { describe, expect, test } from "vitest";
import { Compositor } from "../compositor/index.js";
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
import { type Project, projectSchema } from "../model/schemas.js";
import { deserializeProject, serializeProject } from "../model/serialization.js";
import { toAscii } from "../raster/ascii.js";
import {
  applyPatch,
  createCommand,
  deserializeCommand,
  History,
  invertPatch,
  serializeBuffer,
  serializeCommand,
} from "./index.js";

const red = { r: 255, g: 0, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 255 };
const zero = { r: 0, g: 0, b: 0, a: 0 };
const target = { spriteId: "sprite", layerId: "owner", frameIndex: 0 };
const linkTarget = { ...target, layerId: "link", frameIndex: 1 };
const instant = "2026-12-07T00:00:00.000Z";
const rgba = (color: typeof red) =>
  createRgbaBuffer(1, 1, new Uint8ClampedArray([color.r, color.g, color.b, color.a]));

function fixture(mode: "rgba" | "indexed" = "rgba") {
  const owner = createCel({
    layerId: "owner",
    frameIndex: 0,
    x: 1,
    y: 1,
    buffer: mode === "rgba" ? rgba(red) : createIndexedBuffer(1, 1, new Uint8Array([1])),
  });
  return createProject({
    id: "project",
    createdAt: instant,
    palettes: [createPalette({ id: "palette", colors: [zero, red, blue] })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 4,
        height: 3,
        colorMode: mode,
        paletteId: "palette",
        layers: [
          createLayer({ id: "group", type: "group" }),
          createLayer({ id: "lower", parentId: "group" }),
          createLayer({ id: "owner", parentId: "group" }),
          createLayer({ id: "link" }),
        ],
        frames: [
          createFrame(),
          createFrame({ index: 1, durationMs: 200 }),
          createFrame({ index: 2, durationMs: 300 }),
        ],
        tags: [createTag({ name: "run", from: 0, to: 1 })],
        cels: [
          createCel({
            layerId: "lower",
            frameIndex: 0,
            x: 1,
            y: 1,
            buffer: mode === "rgba" ? rgba(blue) : createIndexedBuffer(1, 1, new Uint8Array([2])),
          }),
          owner,
          createLinkedCel(owner, { layerId: "link", frameIndex: 1, x: 2, y: 1 }),
        ],
      }),
    ],
  });
}
const cel = (project: Project, layerId: string, frameIndex = 0) =>
  project.sprites[0]!.cels.find(
    (entry) => entry.layerId === layerId && entry.frameIndex === frameIndex,
  )!;
const layer = (project: Project, id: string) =>
  project.sprites[0]!.layers.find((entry) => entry.id === id)!;
const draw = (color: number | typeof red = blue) => ({
  type: "SetPixels",
  params: { target, pixels: [{ x: 0, y: 0, color }] },
});
type Case = { type: string; params: object; verify: (project: Project) => void };
const cases: Case[] = [
  {
    type: "AddLayer",
    params: { spriteId: "sprite", layer: createLayer({ id: "new" }), index: 1 },
    verify: (p) =>
      expect(p.sprites[0]!.layers.map((l) => l.id)).toEqual([
        "group",
        "new",
        "lower",
        "owner",
        "link",
      ]),
  },
  {
    type: "RemoveLayer",
    params: { spriteId: "sprite", layerId: "owner" },
    verify: (p) => {
      expect(layer(p, "owner")).toBeUndefined();
      expect(cel(p, "link", 1).linkedTo).toBeUndefined();
      expect([...cel(p, "link", 1).buffer.data]).toEqual([255, 0, 0, 255]);
    },
  },
  {
    type: "DuplicateLayer",
    params: {
      spriteId: "sprite",
      layerId: "group",
      ids: [
        { sourceId: "group", id: "copy-group" },
        { sourceId: "lower", id: "copy-lower" },
        { sourceId: "owner", id: "copy-owner" },
      ],
      name: "Copy",
    },
    verify: (p) => {
      expect(layer(p, "copy-group").name).toBe("Copy");
      expect(layer(p, "copy-owner").parentId).toBe("copy-group");
      expect(cel(p, "copy-owner").buffer.data).not.toBe(cel(p, "owner").buffer.data);
      expect([...cel(p, "copy-owner").buffer.data]).toEqual([255, 0, 0, 255]);
    },
  },
  {
    type: "RenameLayer",
    params: { spriteId: "sprite", layerId: "owner", name: "Ink" },
    verify: (p) => expect(layer(p, "owner").name).toBe("Ink"),
  },
  {
    type: "ReorderLayer",
    params: { spriteId: "sprite", layerId: "owner", index: 0, parentId: null },
    verify: (p) => {
      expect(p.sprites[0]!.layers[0]!.id).toBe("owner");
      expect(layer(p, "owner").parentId).toBeUndefined();
    },
  },
  {
    type: "SetLayerProperties",
    params: {
      spriteId: "sprite",
      layerId: "group",
      visible: false,
      locked: true,
      opacity: 128,
      blendMode: "multiply",
    },
    verify: (p) =>
      expect(layer(p, "group")).toMatchObject({
        visible: false,
        locked: true,
        opacity: 128,
        blendMode: "multiply",
      }),
  },
  {
    type: "AddFrame",
    params: { spriteId: "sprite", index: 1, durationMs: 50 },
    verify: (p) => {
      expect(p.sprites[0]!.frames.map((f) => f.durationMs)).toEqual([100, 50, 200, 300]);
      expect(p.sprites[0]!.tags[0]).toMatchObject({ from: 0, to: 2 });
      expect(cel(p, "link", 2).linkedTo).toEqual({ layerId: "owner", frameIndex: 0 });
    },
  },
  {
    type: "RemoveFrame",
    params: { spriteId: "sprite", frameIndex: 0 },
    verify: (p) => {
      expect(p.sprites[0]!.frames.map((f) => f.durationMs)).toEqual([200, 300]);
      expect(cel(p, "link").linkedTo).toBeUndefined();
      expect(p.sprites[0]!.tags[0]).toMatchObject({ from: 0, to: 0 });
    },
  },
  {
    type: "DuplicateFrame",
    params: { spriteId: "sprite", frameIndex: 0, index: 2 },
    verify: (p) => {
      expect(p.sprites[0]!.frames.map((f) => f.durationMs)).toEqual([100, 200, 100, 300]);
      expect([...cel(p, "owner", 2).buffer.data]).toEqual([255, 0, 0, 255]);
      expect(cel(p, "owner", 2).buffer.data).not.toBe(cel(p, "owner").buffer.data);
    },
  },
  {
    type: "MoveFrame",
    params: { spriteId: "sprite", from: 0, to: 2 },
    verify: (p) => {
      expect(p.sprites[0]!.frames.map((f) => f.durationMs)).toEqual([200, 300, 100]);
      expect(cel(p, "link").linkedTo).toEqual({ layerId: "owner", frameIndex: 2 });
      expect(p.sprites[0]!.tags[0]).toMatchObject({ from: 0, to: 2 });
    },
  },
  {
    type: "SetFrameDuration",
    params: { spriteId: "sprite", frameIndex: 1, durationMs: 75 },
    verify: (p) => expect(p.sprites[0]!.frames[1]!.durationMs).toBe(75),
  },
  {
    type: "CreateTag",
    params: {
      spriteId: "sprite",
      tag: createTag({ name: "idle", from: 2, to: 2, direction: "reverse", repeat: 3 }),
    },
    verify: (p) =>
      expect(p.sprites[0]!.tags[1]).toEqual({
        name: "idle",
        from: 2,
        to: 2,
        direction: "reverse",
        repeat: 3,
      }),
  },
  {
    type: "EditTag",
    params: {
      spriteId: "sprite",
      name: "run",
      tag: createTag({ name: "walk", from: 1, to: 2, direction: "pingpong", repeat: 2 }),
    },
    verify: (p) =>
      expect(p.sprites[0]!.tags).toEqual([
        { name: "walk", from: 1, to: 2, direction: "pingpong", repeat: 2 },
      ]),
  },
  {
    type: "DeleteTag",
    params: { spriteId: "sprite", name: "run" },
    verify: (p) => expect(p.sprites[0]!.tags).toEqual([]),
  },
  {
    type: "SetCel",
    params: { target, buffer: serializeBuffer(rgba(blue)), x: 0, y: 2 },
    verify: (p) => {
      expect(cel(p, "owner")).toMatchObject({ x: 0, y: 2 });
      expect(cel(p, "link", 1)).toMatchObject({ x: 2, y: 1 });
      expect(cel(p, "link", 1).buffer).toBe(cel(p, "owner").buffer);
      expect([...cel(p, "owner").buffer.data]).toEqual([0, 0, 255, 255]);
    },
  },
  {
    type: "DeleteCel",
    params: { target },
    verify: (p) => {
      expect(cel(p, "owner")).toBeUndefined();
      expect(cel(p, "link", 1).linkedTo).toBeUndefined();
      expect(cel(p, "link", 1)).toMatchObject({ x: 2, y: 1 });
    },
  },
  {
    type: "LinkCel",
    params: {
      target: { ...target, layerId: "lower", frameIndex: 1 },
      source: { layerId: "link", frameIndex: 1 },
      x: 3,
      y: 0,
    },
    verify: (p) => {
      expect(cel(p, "lower", 1)).toMatchObject({
        x: 3,
        y: 0,
        linkedTo: { layerId: "owner", frameIndex: 0 },
      });
      expect(cel(p, "lower", 1).buffer).toBe(cel(p, "owner").buffer);
    },
  },
  {
    type: "UnlinkCel",
    params: { target: linkTarget },
    verify: (p) => {
      expect(cel(p, "link", 1).linkedTo).toBeUndefined();
      expect(cel(p, "link", 1).buffer.data).not.toBe(cel(p, "owner").buffer.data);
      expect([...cel(p, "link", 1).buffer.data]).toEqual([255, 0, 0, 255]);
    },
  },
  {
    type: "MoveCel",
    params: { target: linkTarget, x: -3, y: 4 },
    verify: (p) => {
      expect(cel(p, "link", 1)).toMatchObject({ x: -3, y: 4 });
      expect(cel(p, "owner")).toMatchObject({ x: 1, y: 1 });
    },
  },
  {
    type: "MergeDown",
    params: { spriteId: "sprite", layerId: "owner" },
    verify: (p) => {
      expect(layer(p, "owner")).toBeUndefined();
      expect(layer(p, "lower")).toMatchObject({
        parentId: "group",
        opacity: 255,
        blendMode: "normal",
      });
      expect(cel(p, "link", 1).linkedTo).toBeUndefined();
      expect(toAscii(cel(p, "lower").buffer, { ".": zero, R: red })).toBe("....\n.R..\n....");
    },
  },
  {
    type: "Flatten",
    params: { spriteId: "sprite", layerId: "flat", name: "Flat" },
    verify: (p) => {
      expect(p.sprites[0]!.layers).toEqual([createLayer({ id: "flat", name: "Flat" })]);
      expect(toAscii(cel(p, "flat").buffer, { ".": zero, R: red })).toBe("....\n.R..\n....");
      expect(toAscii(cel(p, "flat", 1).buffer, { ".": zero, R: red })).toBe("....\n..R.\n....");
    },
  },
  {
    type: "TrimSprite",
    params: { spriteId: "sprite" },
    verify: (p) => {
      expect(p.sprites[0]).toMatchObject({ width: 2, height: 1 });
      expect(cel(p, "owner")).toMatchObject({ x: 0, y: 0 });
      expect(cel(p, "link", 1)).toMatchObject({ x: 1, y: 0 });
    },
  },
  {
    type: "ResizeCanvas",
    params: { spriteId: "sprite", width: 7, height: 2, anchor: "center" },
    verify: (p) => {
      expect(p.sprites[0]).toMatchObject({ width: 7, height: 2 });
      expect(cel(p, "owner")).toMatchObject({ x: 2, y: 0 });
      expect(cel(p, "link", 1)).toMatchObject({ x: 3, y: 0 });
    },
  },
  {
    type: "ScaleSprite",
    params: { spriteId: "sprite", factor: 2 },
    verify: (p) => {
      expect(p.sprites[0]).toMatchObject({ width: 8, height: 6 });
      expect(cel(p, "owner")).toMatchObject({ x: 2, y: 2 });
      expect(cel(p, "link", 1)).toMatchObject({ x: 4, y: 2 });
      expect(cel(p, "link", 1).buffer).toBe(cel(p, "owner").buffer);
      expect(toAscii(cel(p, "owner").buffer, { R: red })).toBe("RR\nRR");
    },
  },
];

describe("P7 commands are atomic, replayable structural history", () => {
  test.each(cases)(
    "$type has exact behavior, JSON replay, inversion and undo/redo",
    ({ type, params, verify }) => {
      const project = fixture();
      const before = serializeProject(project);
      const command = createCommand({ type, params });
      const history = new History(project);
      const patch = history.execute(deserializeCommand(serializeCommand(command)));
      expect(patch.changes).toHaveLength(1);
      expect(patch.changes[0]).toMatchObject({ kind: "value", path: [] });
      verify(project);
      projectSchema.parse(project);
      expect([project.id, project.createdAt, project.updatedAt]).toEqual([
        "project",
        instant,
        instant,
      ]);
      expect(project.sprites[0]!.frames.map((f) => f.index)).toEqual(
        project.sprites[0]!.frames.map((_, i) => i),
      );
      const after = serializeProject(project);
      const replay = deserializeProject(before);
      applyPatch(replay, JSON.parse(JSON.stringify(patch)));
      expect(serializeProject(replay)).toBe(after);
      expect(createCommand({ type, params }).apply(deserializeProject(before))).toEqual(patch);
      applyPatch(replay, invertPatch(patch));
      expect(serializeProject(replay)).toBe(before);
      history.undo();
      expect(serializeProject(project)).toBe(before);
      history.redo();
      expect(serializeProject(project)).toBe(after);
    },
  );

  test("all structural schemas reject extra params before touching the live graph", () => {
    for (const { type, params } of cases)
      expect(() => createCommand({ type, params: { ...params, ignored: true } })).toThrow();
  });

  test.each(["unlock-first", "lock-last"])(
    "%s Batch cannot combine lock changes with shared pixel edits",
    (order) => {
      const project = fixture("indexed");
      if (order === "unlock-first") layer(project, "group").locked = true;
      const before = serializeProject(project);
      const lock = {
        type: "SetLayerProperties",
        params: { spriteId: "sprite", layerId: "group", locked: order === "lock-last" },
      };
      const commands = order === "unlock-first" ? [lock, draw(2)] : [draw(2), lock];
      expect(() => createCommand({ type: "Batch", params: { commands } }).apply(project)).toThrow(
        /locked/,
      );
      expect(serializeProject(project)).toBe(before);
    },
  );

  test("metadata edits behind locks retain raw byte protection and undoability", () => {
    const project = fixture("indexed");
    layer(project, "group").locked = true;
    const history = new History(project);
    const before = serializeProject(project);
    history.execute({
      type: "Batch",
      params: {
        commands: [
          { type: "RenameLayer", params: { spriteId: "sprite", layerId: "owner", name: "Ink" } },
          {
            type: "SetFrameDuration",
            params: { spriteId: "sprite", frameIndex: 0, durationMs: 80 },
          },
          {
            type: "SetLayerProperties",
            params: { spriteId: "sprite", layerId: "group", visible: false, opacity: 128 },
          },
        ],
      },
    });
    expect(layer(project, "owner").name).toBe("Ink");
    expect([...cel(project, "owner").buffer.data]).toEqual([1]);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  test("isolated structural commands cannot delete the final frame or layer", () => {
    for (const type of ["RemoveFrame", "RemoveLayer"]) {
      const project = fixture();
      project.sprites[0]!.frames = [createFrame()];
      project.sprites[0]!.tags = [];
      project.sprites[0]!.layers = [createLayer({ id: "owner" })];
      project.sprites[0]!.cels = [cel(project, "owner")];
      const before = serializeProject(project);
      const params =
        type === "RemoveFrame"
          ? { spriteId: "sprite", frameIndex: 0 }
          : { spriteId: "sprite", layerId: "owner" };
      expect(() => createCommand({ type, params }).apply(project)).toThrow();
      expect(serializeProject(project)).toBe(before);
    }
  });

  test("palette-only edits update warmed indexed renders through undo/redo", () => {
    const project = fixture("indexed");
    const history = new History(project);
    const cache = new Compositor();
    const render = () =>
      toAscii(cache.composite(project.sprites[0]!, 1, { palette: project.palettes[0]! }), {
        ".": zero,
        R: red,
        B: blue,
      });
    expect(render()).toBe("....\n..R.\n....");
    history.execute({
      type: "EditPalette",
      params: { paletteId: "palette", operation: { type: "set", index: 1, color: blue } },
    });
    expect(render()).toBe("....\n..B.\n....");
    history.undo();
    expect(render()).toBe("....\n..R.\n....");
    history.redo();
    expect(render()).toBe("....\n..B.\n....");
  });

  test.each([
    { type: "AddLayer", params: { spriteId: "sprite", layer: createLayer({ id: "palette" }) } },
    {
      type: "DuplicateLayer",
      params: { spriteId: "sprite", layerId: "group", ids: [{ sourceId: "group", id: "copy" }] },
    },
    {
      type: "ReorderLayer",
      params: { spriteId: "sprite", layerId: "group", index: 1, parentId: "group" },
    },
    {
      type: "ReorderLayer",
      params: { spriteId: "sprite", layerId: "owner", index: 0, parentId: "lower" },
    },
    { type: "AddFrame", params: { spriteId: "sprite", index: 4 } },
    { type: "RemoveFrame", params: { spriteId: "sprite", frameIndex: 3 } },
    { type: "MoveFrame", params: { spriteId: "sprite", from: 0, to: 3 } },
    {
      type: "CreateTag",
      params: { spriteId: "sprite", tag: createTag({ name: "run", from: 0, to: 1 }) },
    },
    {
      type: "CreateTag",
      params: { spriteId: "sprite", tag: createTag({ name: "bad", from: 0, to: 3 }) },
    },
    {
      type: "SetCel",
      params: { target: { ...target, layerId: "group" }, buffer: serializeBuffer(rgba(red)) },
    },
    { type: "SetCel", params: { target, buffer: serializeBuffer(createIndexedBuffer(1, 1)) } },
    { type: "LinkCel", params: { target, source: { layerId: "missing", frameIndex: 0 } } },
    { type: "Flatten", params: { spriteId: "sprite", layerId: "owner" } },
    { type: "ScaleSprite", params: { spriteId: "sprite", factor: 1024 } },
  ])("late invalid structure leaves pending pixels, identities and redo intact: $type", (bad) => {
    const project = fixture();
    const history = new History(project);
    history.execute(draw());
    history.undo();
    history.begin("Pending");
    history.execute(draw(zero));
    const before = serializeProject(project);
    const sprite = project.sprites[0]!;
    const buffer = cel(project, "owner").buffer;
    const memory = history.memoryUsageBytes;
    expect(() =>
      history.execute({
        type: "Batch",
        params: {
          commands: [
            {
              type: "RenameLayer",
              params: { spriteId: "sprite", layerId: "owner", name: "Temporary" },
            },
            draw(),
            bad,
          ],
        },
      }),
    ).toThrow();
    expect(serializeProject(project)).toBe(before);
    expect(project.sprites[0]).toBe(sprite);
    expect(cel(project, "owner").buffer).toBe(buffer);
    expect([
      history.undoCount,
      history.redoCount,
      history.memoryUsageBytes,
      history.transactionLabel,
    ]).toEqual([0, 1, memory, "Pending"]);
    history.rollback();
    history.redo();
    expect([...cel(project, "owner").buffer.data]).toEqual([0, 0, 255, 255]);
  });

  test.each(["owner", "group", "link"])(
    "hidden %s lock protects structural bytes, offsets, links and frame indices",
    (id) => {
      const project = fixture("indexed");
      layer(project, "group").visible = false;
      layer(project, "link").visible = false;
      layer(project, id).locked = true;
      const before = serializeProject(project);
      const invalid = [
        { type: "RemoveLayer", params: { spriteId: "sprite", layerId: "owner" } },
        { type: "DeleteCel", params: { target } },
        {
          type: "SetCel",
          params: {
            target,
            buffer: serializeBuffer(createIndexedBuffer(1, 1, new Uint8Array([2]))),
          },
        },
        { type: "MoveCel", params: { target: linkTarget, x: 5, y: 6 } },
        { type: "UnlinkCel", params: { target: linkTarget } },
        { type: "MoveFrame", params: { spriteId: "sprite", from: 0, to: 2 } },
        { type: "AddFrame", params: { spriteId: "sprite", index: 0 } },
        { type: "ScaleSprite", params: { spriteId: "sprite", factor: 2 } },
        {
          type: "ResizeCanvas",
          params: { spriteId: "sprite", width: 5, height: 5, anchor: "bottom-right" },
        },
        { type: "Flatten", params: { spriteId: "sprite", layerId: "flat" } },
      ];
      for (const command of invalid) {
        expect(() => createCommand(command).apply(project)).toThrow(/locked/);
        expect(serializeProject(project)).toBe(before);
      }
    },
  );

  test.each(["before", "after"])(
    "raw %s endpoint locks forbid structural link changes and indexed recoloring",
    (endpoint) => {
      const project = fixture("indexed");
      const original = serializeProject(project);
      const snapshot = JSON.parse(original);
      const modified = JSON.parse(original);
      modified.sprites[0].cels[2].x = 8;
      modified.palettes[0].colors[1] = blue;
      const locked = endpoint === "before" ? snapshot : modified;
      locked.sprites[0].layers[0].locked = true;
      const source = deserializeProject(JSON.stringify(snapshot));
      const before = serializeProject(source);
      expect(() =>
        applyPatch(source, {
          version: 1,
          projectId: "project",
          changes: [{ kind: "value", path: [], before: snapshot, after: modified }],
        }),
      ).toThrow(/locked/);
      expect(serializeProject(source)).toBe(before);
    },
  );

  test("nested pixel/structure/palette batches emit one root with exact cached pixels", () => {
    const project = fixture("indexed");
    const before = serializeProject(project);
    const cache = new Compositor();
    const render = (frame = 0) =>
      toAscii(cache.composite(project.sprites[0]!, frame, { palette: project.palettes[0]! }), {
        ".": zero,
        R: red,
        B: blue,
      });
    expect(render()).toBe("....\n.R..\n....");
    expect(render(1)).toBe("....\n..R.\n....");
    const patch = createCommand({
      type: "Batch",
      params: {
        commands: [
          draw(2),
          {
            type: "Batch",
            params: {
              commands: [
                { type: "MoveCel", params: { target: linkTarget, x: 0, y: 0 } },
                { type: "SetPalette", params: { paletteId: "palette", colors: [zero, blue, red] } },
              ],
            },
          },
        ],
      },
    }).apply(project);
    expect(patch.changes).toMatchObject([{ kind: "value", path: [] }]);
    expect(render()).toBe("....\n.R..\n....");
    expect(render(1)).toBe("R...\n....\n....");
    const replay = deserializeProject(before);
    applyPatch(replay, JSON.parse(JSON.stringify(patch)));
    expect(serializeProject(replay)).toBe(serializeProject(project));
    applyPatch(project, invertPatch(patch));
    expect(serializeProject(project)).toBe(before);
    expect(render(1)).toBe("....\n..R.\n....");
    applyPatch(project, patch);
    expect(render(1)).toBe("R...\n....\n....");
  });

  test.each(["pixels-first", "structure-first"])(
    "%s transactions undo, redo and rollback cache-visible output",
    (order) => {
      const project = fixture();
      const before = serializeProject(project);
      const cache = new Compositor();
      const render = () =>
        toAscii(cache.composite(project.sprites[0]!, 1), { ".": zero, R: red, B: blue });
      const history = new History(project);
      expect(render()).toBe("....\n..R.\n....");
      const mixed = () => {
        if (order === "pixels-first") history.execute(draw());
        history.execute({ type: "MoveCel", params: { target: linkTarget, x: 0, y: 0 } });
        history.execute(draw());
      };
      history.begin("Mixed");
      mixed();
      expect(render()).toBe("B...\n....\n....");
      expect(history.commit().changes).toMatchObject([{ kind: "value", path: [] }]);
      const after = serializeProject(project);
      history.undo();
      expect(serializeProject(project)).toBe(before);
      expect(render()).toBe("....\n..R.\n....");
      history.redo();
      expect(serializeProject(project)).toBe(after);
      expect(render()).toBe("B...\n....\n....");
      history.undo();
      const memory = history.memoryUsageBytes;
      history.begin("Cancel");
      mixed();
      history.rollback();
      expect(serializeProject(project)).toBe(before);
      expect(render()).toBe("....\n..R.\n....");
      expect([history.undoCount, history.redoCount, history.memoryUsageBytes]).toEqual([
        0,
        1,
        memory,
      ]);
      history.redo();
      expect(render()).toBe("B...\n....\n....");
    },
  );

  test("root undo/redo and pending rollback conflicts retain entries for recovery", () => {
    const project = fixture();
    const history = new History(project);
    const move = { type: "MoveCel", params: { target: linkTarget, x: 0, y: 0 } };
    history.execute(move);
    history.undo();
    project.name = "External";
    const before = serializeProject(project);
    const memory = history.memoryUsageBytes;
    expect(() => history.redo()).toThrow(/conflict/);
    expect(serializeProject(project)).toBe(before);
    expect([history.undoCount, history.redoCount, history.memoryUsageBytes]).toEqual([
      0,
      1,
      memory,
    ]);
    project.name = "Untitled Project";
    history.redo();
    layer(project, "group").locked = true;
    const locked = serializeProject(project);
    expect(() => history.undo()).toThrow();
    expect(serializeProject(project)).toBe(locked);
    expect(history.undoCount).toBe(1);
    layer(project, "group").locked = false;
    history.undo();
    history.begin("Conflict");
    history.execute(draw());
    history.execute(move);
    project.name = "External";
    const pending = serializeProject(project);
    for (const action of [
      () => history.execute(draw(red)),
      () => history.commit(),
      () => history.rollback(),
    ]) {
      expect(action).toThrow(/conflict/);
      expect(serializeProject(project)).toBe(pending);
      expect(history.transactionLabel).toBe("Conflict");
    }
    project.name = "Untitled Project";
    history.rollback();
    expect([...cel(project, "owner").buffer.data]).toEqual([255, 0, 0, 255]);
  });
});
