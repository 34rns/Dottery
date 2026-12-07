import { describe, expect, it } from "vitest";
import {
  createCel,
  createFrame,
  createIndexedBuffer,
  createLayer,
  createLinkedCel,
  createRgbaBuffer,
} from "../model/factories.js";
import { serializeProject } from "../model/serialization.js";
import {
  applyStructureCommand,
  type StructureCommandData,
  structureParamSchemas,
} from "./index.js";
import { cel, fixture, serialized, sprite, stage } from "./test-utils.js";

const target = { spriteId: "sprite", layerId: "a", frameIndex: 0 };
const layer = { spriteId: "sprite", layerId: "a" };
const tag = { name: "New", from: 0, to: 1, direction: "forward" as const, repeat: 0 };
const commands: StructureCommandData[] = [
  { type: "AddLayer", params: { spriteId: "sprite", layer: createLayer({ id: "new" }) } },
  { type: "RemoveLayer", params: layer },
  { type: "DuplicateLayer", params: { ...layer, ids: [{ sourceId: "a", id: "new" }] } },
  { type: "RenameLayer", params: { ...layer, name: "New" } },
  { type: "ReorderLayer", params: { ...layer, index: 1 } },
  { type: "SetLayerProperties", params: { ...layer, opacity: 8 } },
  { type: "AddFrame", params: { spriteId: "sprite" } },
  { type: "RemoveFrame", params: { spriteId: "sprite", frameIndex: 0 } },
  { type: "DuplicateFrame", params: { spriteId: "sprite", frameIndex: 0 } },
  { type: "MoveFrame", params: { spriteId: "sprite", from: 0, to: 1 } },
  { type: "SetFrameDuration", params: { spriteId: "sprite", frameIndex: 0, durationMs: 1 } },
  { type: "CreateTag", params: { spriteId: "sprite", tag } },
  { type: "EditTag", params: { spriteId: "sprite", name: "Walk", tag } },
  { type: "DeleteTag", params: { spriteId: "sprite", name: "Walk" } },
  { type: "SetCel", params: { target, buffer: serialized(createRgbaBuffer(1, 1)) } },
  { type: "DeleteCel", params: { target } },
  { type: "LinkCel", params: { target, source: { layerId: "b", frameIndex: 2 } } },
  { type: "UnlinkCel", params: { target } },
  { type: "MoveCel", params: { target, x: 0, y: 1 } },
  { type: "MergeDown", params: { spriteId: "sprite", layerId: "b" } },
  { type: "Flatten", params: { spriteId: "sprite", layerId: "new" } },
  { type: "TrimSprite", params: { spriteId: "sprite" } },
  { type: "ResizeCanvas", params: { spriteId: "sprite", width: 1, height: 1, anchor: "center" } },
  { type: "ScaleSprite", params: { spriteId: "sprite", factor: 1 } },
];

describe("strict structural boundaries", () => {
  it.each(commands)("accepts $type JSON params and rejects extra keys", (command) => {
    const parsed = structureParamSchemas[command.type].safeParse(
      JSON.parse(JSON.stringify(command.params)),
    );
    expect(parsed.success).toBe(true);
    expect(
      structureParamSchemas[command.type].safeParse({ ...command.params, surprise: true }).success,
    ).toBe(false);
    const extraEnvelope = { ...command, surprise: true };
    expect(() => applyStructureCommand(fixture(), extraEnvelope)).toThrow();
  });

  it.each([
    { type: "AddFrame", params: { spriteId: "sprite", index: 4 } },
    { type: "MoveFrame", params: { spriteId: "sprite", from: 0, to: 3 } },
    { type: "SetFrameDuration", params: { spriteId: "sprite", frameIndex: 0, durationMs: 0 } },
    { type: "SetFrameDuration", params: { spriteId: "sprite", frameIndex: 3, durationMs: 1 } },
    { type: "DeleteTag", params: { spriteId: "sprite", name: "Missing" } },
    { type: "EditTag", params: { spriteId: "sprite", name: "Missing", tag } },
    { type: "MoveCel", params: { target, x: 0.5, y: 0 } },
    { type: "MoveCel", params: { target: { ...target, frameIndex: -1 }, x: 0, y: 0 } },
    { type: "MoveCel", params: { target: { ...target, spriteId: "missing" }, x: 0, y: 0 } },
    { type: "ScaleSprite", params: { spriteId: "sprite", factor: 0 } },
    { type: "ScaleSprite", params: { spriteId: "sprite", factor: 1.5 } },
    {
      type: "ResizeCanvas",
      params: { spriteId: "sprite", width: 2049, height: 1, anchor: "center" },
    },
    { type: "ResizeCanvas", params: { spriteId: "sprite", width: 1, height: 1, anchor: "middle" } },
    {
      type: "SetCel",
      params: {
        target,
        buffer: { colorMode: "rgba", width: 1, height: 1, encoding: "base64", data: "AA==" },
      },
    },
    { type: "SetCel", params: { target, buffer: serialized(createIndexedBuffer(1, 1)) } },
    {
      type: "AddLayer",
      params: { spriteId: "sprite", index: 3, layer: createLayer({ id: "new" }) },
    },
    { type: "RenameLayer", params: { ...layer, name: " " } },
    { type: "SetLayerProperties", params: { ...layer, opacity: 256 } },
    { type: "RenameLayer", params: { spriteId: "sprite", layerId: "missing", name: "Name" } },
    { type: "Unknown", params: { spriteId: "sprite" } },
  ])("rejects invalid $type before the working clone could be committed", (command) => {
    const original = fixture();
    const before = serializeProject(original);
    expect(() => stage(original, command as StructureCommandData)).toThrow();
    expect(serializeProject(original)).toBe(before);
  });

  it("rejects indexed bytes outside the palette and cels on nonimage layers", () => {
    const original = fixture();
    const s = sprite(original);
    s.colorMode = "indexed";
    s.cels = [];
    expect(() =>
      stage(original, {
        type: "SetCel",
        params: { target, buffer: serialized(createIndexedBuffer(1, 1, Uint8Array.from([1]))) },
      }),
    ).toThrow();
    s.layers.push(createLayer({ id: "group", type: "group" }));
    expect(() =>
      stage(original, {
        type: "SetCel",
        params: {
          target: { ...target, layerId: "group" },
          buffer: serialized(createIndexedBuffer(1, 1)),
        },
      }),
    ).toThrow();
  });

  it("defaults frame creation/duplication to append/after-source and keeps copied internal sharing", () => {
    const original = fixture();
    const owner = cel(original, "a", 0);
    sprite(original).cels.push(createLinkedCel(owner, { layerId: "b", frameIndex: 0, x: 7 }));
    const copied = stage(original, {
      type: "DuplicateFrame",
      params: { spriteId: "sprite", frameIndex: 0 },
    });
    expect(cel(copied, "b", 1).linkedTo).toEqual({ layerId: "a", frameIndex: 1 });
    expect(cel(copied, "b", 1).buffer).toBe(cel(copied, "a", 1).buffer);
    expect(cel(copied, "a", 1).buffer.data).not.toBe(cel(copied, "a", 0).buffer.data);
    expect(cel(copied, "b", 1).x).toBe(7);
    const added = stage(copied, { type: "AddFrame", params: { spriteId: "sprite" } });
    expect(sprite(added).frames[4]).toEqual({ index: 4, durationMs: 100 });
  });

  it("materializes each externally linked duplicate independently", () => {
    const original = fixture();
    const owner = cel(original, "a", 0);
    sprite(original).cels.push(createLinkedCel(owner, { layerId: "b", frameIndex: 1 }));
    const copied = stage(original, {
      type: "DuplicateLayer",
      params: { spriteId: "sprite", layerId: "b", ids: [{ sourceId: "b", id: "copy" }] },
    });
    expect(cel(copied, "copy", 1).linkedTo).toBeUndefined();
    expect(cel(copied, "copy", 2).linkedTo).toBeUndefined();
    expect(cel(copied, "copy", 1).buffer.data).not.toBe(cel(copied, "copy", 2).buffer.data);
  });

  it("trims indexed content using rendered alpha rather than nonzero indices", () => {
    const original = fixture();
    const s = sprite(original);
    s.colorMode = "indexed";
    original.palettes[0]?.colors.push(
      { r: 200, g: 100, b: 50, a: 0 },
      { r: 8, g: 9, b: 10, a: 255 },
    );
    s.cels = [
      createCel({
        layerId: "a",
        frameIndex: 0,
        x: 1,
        y: 1,
        buffer: createIndexedBuffer(2, 1, Uint8Array.from([1, 2])),
      }),
    ];
    const trimmed = stage(original, { type: "TrimSprite", params: { spriteId: "sprite" } });
    expect([sprite(trimmed).width, sprite(trimmed).height]).toEqual([1, 1]);
    expect([cel(trimmed, "a", 0).x, cel(trimmed, "a", 0).y]).toEqual([-1, 0]);
    expect([...cel(trimmed, "a", 0).buffer.data]).toEqual([1, 2]);
  });

  it("preserves hidden RGB exactly while nearest scaling", () => {
    const original = fixture();
    sprite(original).cels = [
      createCel({
        layerId: "a",
        frameIndex: 0,
        buffer: createRgbaBuffer(1, 1, Uint8ClampedArray.from([12, 34, 56, 0])),
      }),
    ];
    const scaled = stage(original, {
      type: "ScaleSprite",
      params: { spriteId: "sprite", factor: 2 },
    });
    expect([...cel(scaled, "a", 0).buffer.data]).toEqual([
      12, 34, 56, 0, 12, 34, 56, 0, 12, 34, 56, 0, 12, 34, 56, 0,
    ]);
  });

  it("preflights aggregate bake output before allocating every frame", () => {
    const original = fixture();
    const s = sprite(original);
    s.width = 2048;
    s.height = 2048;
    s.cels = [];
    s.frames = Array.from({ length: 5 }, (_, index) => createFrame({ index }));
    expect(() =>
      stage(original, { type: "Flatten", params: { spriteId: "sprite", layerId: "flat" } }),
    ).toThrow(/work limit/);
    expect(() => stage(original, { type: "TrimSprite", params: { spriteId: "sprite" } })).toThrow(
      /work limit/,
    );
  });
});
