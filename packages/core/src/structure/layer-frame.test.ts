import { describe, expect, it } from "vitest";
import { createLayer, createSprite } from "../model/factories.js";
import { cel, fixture, sprite, stage } from "./test-utils.js";

describe("layer staging", () => {
  it("adds, renames, sets properties and reparents using absolute final indices", () => {
    let result = stage(fixture(), {
      type: "AddLayer",
      params: { spriteId: "sprite", layer: createLayer({ id: "g", type: "group" }), index: 1 },
    });
    result = stage(result, {
      type: "RenameLayer",
      params: { spriteId: "sprite", layerId: "g", name: "Group" },
    });
    result = stage(result, {
      type: "SetLayerProperties",
      params: {
        spriteId: "sprite",
        layerId: "g",
        visible: false,
        locked: true,
        opacity: 128,
        blendMode: "multiply",
      },
    });
    result = stage(result, {
      type: "ReorderLayer",
      params: { spriteId: "sprite", layerId: "a", index: 2, parentId: "g" },
    });
    expect(sprite(result).layers.map(({ id }) => id)).toEqual(["g", "b", "a"]);
    expect(sprite(result).layers[0]).toMatchObject({
      name: "Group",
      visible: false,
      locked: true,
      opacity: 128,
      blendMode: "multiply",
    });
    expect(sprite(result).layers[2]?.parentId).toBe("g");
    result = stage(result, {
      type: "ReorderLayer",
      params: { spriteId: "sprite", layerId: "a", index: 0, parentId: null },
    });
    expect(sprite(result).layers[0]?.parentId).toBeUndefined();
  });

  it("removes a noncontiguous subtree and promotes its outside link", () => {
    const original = fixture();
    sprite(original).layers.push(createLayer({ id: "g", type: "group" }));
    const a = sprite(original).layers[0];
    if (a) a.parentId = "g";
    const result = stage(original, {
      type: "RemoveLayer",
      params: { spriteId: "sprite", layerId: "g" },
    });
    expect(sprite(result).layers.map(({ id }) => id)).toEqual(["b"]);
    expect(cel(result, "b", 2).linkedTo).toBeUndefined();
    expect([...cel(result, "b", 2).buffer.data]).toEqual([255, 0, 0, 255, 0, 0, 0, 0]);
  });

  it("duplicates a subtree with internal links remapped and outside owners materialized", () => {
    const original = fixture();
    sprite(original).layers.push(createLayer({ id: "g", name: "G", type: "group" }));
    for (const item of sprite(original).layers)
      if (item.id === "a" || item.id === "b") item.parentId = "g";
    const result = stage(original, {
      type: "DuplicateLayer",
      params: {
        spriteId: "sprite",
        layerId: "g",
        ids: [
          { sourceId: "a", id: "a2" },
          { sourceId: "b", id: "b2" },
          { sourceId: "g", id: "g2" },
        ],
        name: "Copy",
      },
    });
    expect(
      sprite(result)
        .layers.filter(({ id }) => id.endsWith("2"))
        .map(({ id, parentId, name }) => [id, parentId, name]),
    ).toEqual([
      ["a2", "g2", "A"],
      ["b2", "g2", "B"],
      ["g2", undefined, "Copy"],
    ]);
    expect(cel(result, "b2", 2).linkedTo).toEqual({ layerId: "a2", frameIndex: 0 });
    expect(cel(result, "a2", 0).buffer.data).not.toBe(cel(result, "a", 0).buffer.data);
    const external = stage(fixture(), {
      type: "DuplicateLayer",
      params: { spriteId: "sprite", layerId: "b", ids: [{ sourceId: "b", id: "copy" }] },
    });
    expect(cel(external, "copy", 2).linkedTo).toBeUndefined();
    expect(cel(external, "copy", 2).buffer.data).not.toBe(cel(external, "a", 0).buffer.data);
  });

  it("rejects global ID collisions, incomplete ID maps, missing/invalid parents and cycles", () => {
    const original = fixture();
    original.sprites.push(
      createSprite({
        id: "other",
        width: 1,
        height: 1,
        paletteId: "palette",
        layers: [createLayer({ id: "foreign" })],
      }),
    );
    for (const id of ["project", "palette", "sprite", "foreign"])
      expect(() =>
        stage(original, {
          type: "AddLayer",
          params: { spriteId: "sprite", layer: createLayer({ id }) },
        }),
      ).toThrow();
    expect(() =>
      stage(original, {
        type: "DuplicateLayer",
        params: { spriteId: "sprite", layerId: "a", ids: [] },
      }),
    ).toThrow();
    expect(() =>
      stage(original, {
        type: "ReorderLayer",
        params: { spriteId: "sprite", layerId: "a", index: 0, parentId: "b" },
      }),
    ).toThrow();
    expect(() =>
      stage(original, {
        type: "AddLayer",
        params: {
          spriteId: "sprite",
          layer: createLayer({ id: "g", type: "group", parentId: "g" }),
        },
      }),
    ).toThrow();
    let one = stage(original, {
      type: "RemoveLayer",
      params: { spriteId: "sprite", layerId: "a" },
    });
    expect(() =>
      stage(one, { type: "RemoveLayer", params: { spriteId: "sprite", layerId: "b" } }),
    ).toThrow();
    one = stage(one, {
      type: "AddLayer",
      params: { spriteId: "sprite", layer: createLayer({ id: "g", type: "group" }) },
    });
    one = stage(one, {
      type: "AddLayer",
      params: {
        spriteId: "sprite",
        layer: createLayer({ id: "child", type: "group", parentId: "g" }),
      },
    });
    expect(() =>
      stage(one, {
        type: "ReorderLayer",
        params: { spriteId: "sprite", layerId: "g", index: 0, parentId: "child" },
      }),
    ).toThrow();
  });
});

describe("frame and tag staging", () => {
  it("inserts dense frames, remaps links, and includes insertion at tag start/inside only", () => {
    const result = stage(fixture(), { type: "AddFrame", params: { spriteId: "sprite", index: 1 } });
    expect(sprite(result).frames).toEqual([
      { index: 0, durationMs: 10 },
      { index: 1, durationMs: 100 },
      { index: 2, durationMs: 20 },
      { index: 3, durationMs: 30 },
    ]);
    expect(sprite(result).tags.map(({ from, to }) => [from, to])).toEqual([
      [0, 2],
      [3, 3],
    ]);
    expect(cel(result, "a", 2).linkedTo).toEqual({ layerId: "a", frameIndex: 0 });
    const atStart = stage(fixture(), {
      type: "AddFrame",
      params: { spriteId: "sprite", index: 0, durationMs: 50 },
    });
    expect(sprite(atStart).tags[0]).toMatchObject({ from: 0, to: 2 });
    expect(cel(atStart, "a", 2).linkedTo).toEqual({ layerId: "a", frameIndex: 1 });
    const after = stage(fixture(), { type: "AddFrame", params: { spriteId: "sprite", index: 2 } });
    expect(sprite(after).tags.map(({ from, to }) => [from, to])).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });

  it("removes frames, promotes owners before reindexing, and deletes empty tags", () => {
    const result = stage(fixture(), {
      type: "RemoveFrame",
      params: { spriteId: "sprite", frameIndex: 0 },
    });
    expect(sprite(result).frames.map(({ index, durationMs }) => [index, durationMs])).toEqual([
      [0, 20],
      [1, 30],
    ]);
    expect(cel(result, "a", 0).linkedTo).toBeUndefined();
    expect(cel(result, "b", 1).linkedTo).toEqual({ layerId: "a", frameIndex: 0 });
    const last = stage(result, {
      type: "RemoveFrame",
      params: { spriteId: "sprite", frameIndex: 1 },
    });
    expect(sprite(last).tags.map(({ name, from, to }) => [name, from, to])).toEqual([
      ["Walk", 0, 0],
    ]);
    expect(() =>
      stage(last, { type: "RemoveFrame", params: { spriteId: "sprite", frameIndex: 0 } }),
    ).toThrow();
  });

  it("duplicates linked source data into an owner at the requested final index", () => {
    const result = stage(fixture(), {
      type: "DuplicateFrame",
      params: { spriteId: "sprite", frameIndex: 1, index: 0 },
    });
    expect(sprite(result).frames.map(({ durationMs }) => durationMs)).toEqual([20, 10, 20, 30]);
    expect(cel(result, "a", 0).linkedTo).toBeUndefined();
    expect(cel(result, "a", 0).buffer.data).not.toBe(cel(result, "a", 1).buffer.data);
    expect([cel(result, "a", 0).x, cel(result, "a", 0).y]).toEqual([3, -1]);
    expect(cel(result, "a", 2).linkedTo).toEqual({ layerId: "a", frameIndex: 1 });
  });

  it("moves dense frames and maps tag membership through discontinuities", () => {
    const result = stage(fixture(), {
      type: "MoveFrame",
      params: { spriteId: "sprite", from: 0, to: 2 },
    });
    expect(sprite(result).frames.map(({ durationMs }) => durationMs)).toEqual([20, 30, 10]);
    expect(sprite(result).tags.map(({ name, from, to }) => [name, from, to])).toEqual([
      ["Walk", 0, 2],
      ["Last", 1, 1],
    ]);
    expect(cel(result, "a", 0).linkedTo).toEqual({ layerId: "a", frameIndex: 2 });
    expect(cel(result, "b", 1).linkedTo).toEqual({ layerId: "a", frameIndex: 2 });
  });

  it("sets duration and creates, renames, edits and deletes unique in-range tags", () => {
    let result = stage(fixture(), {
      type: "SetFrameDuration",
      params: { spriteId: "sprite", frameIndex: 1, durationMs: 999 },
    });
    result = stage(result, {
      type: "CreateTag",
      params: {
        spriteId: "sprite",
        tag: { name: "New", from: 0, to: 2, direction: "forward", repeat: 3 },
      },
    });
    result = stage(result, {
      type: "EditTag",
      params: {
        spriteId: "sprite",
        name: "New",
        tag: { name: "Renamed", from: 1, to: 1, direction: "reverse", repeat: 1 },
      },
    });
    expect(sprite(result).frames[1]?.durationMs).toBe(999);
    expect(sprite(result).tags[2]).toEqual({
      name: "Renamed",
      from: 1,
      to: 1,
      direction: "reverse",
      repeat: 1,
    });
    expect(() =>
      stage(result, {
        type: "EditTag",
        params: {
          spriteId: "sprite",
          name: "Renamed",
          tag: { name: "Walk", from: 0, to: 0, direction: "forward", repeat: 0 },
        },
      }),
    ).toThrow();
    expect(() =>
      stage(result, {
        type: "CreateTag",
        params: {
          spriteId: "sprite",
          tag: { name: "Bad", from: 0, to: 3, direction: "forward", repeat: 0 },
        },
      }),
    ).toThrow();
    result = stage(result, { type: "DeleteTag", params: { spriteId: "sprite", name: "Renamed" } });
    expect(sprite(result).tags.map(({ name }) => name)).toEqual(["Walk", "Last"]);
  });
});
