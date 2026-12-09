/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the referenced model records. */
import { describe, expect, test } from "vitest";
import { serializeRasterImage } from "../formats/slice.js";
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
  createTag,
} from "../model/factories.js";
import { deserializeProject, serializeProject } from "../model/serialization.js";
import { toAscii } from "../raster/ascii.js";
import {
  applyPatch,
  createCommand,
  deserializeCommand,
  History,
  invertPatch,
  registry,
  serializeBuffer,
  serializeCommand,
} from "./index.js";

const target = { spriteId: "sprite", layerId: "owner", frameIndex: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const zero = { r: 0, g: 0, b: 0, a: 0 };
const instant = "2026-12-06T12:00:00.000Z";

function sample(mode: "rgba" | "indexed" = "indexed", celSide = 4) {
  const buffer =
    mode === "rgba" ? createRgbaBuffer(celSide, celSide) : createIndexedBuffer(celSide, celSide);
  const owner = createCel({ layerId: "owner", frameIndex: 0, x: -19, y: 20, buffer });
  return createProject({
    id: "project",
    createdAt: instant,
    palettes: [createPalette({ id: "palette", colors: [zero, red] })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 4,
        height: 4,
        colorMode: mode,
        paletteId: "palette",
        layers: [
          createLayer({ id: "group", type: "group" }),
          createLayer({ id: "owner", parentId: "group" }),
          createLayer({ id: "link" }),
        ],
        frames: [createFrame(), createFrame({ index: 1 })],
        cels: [owner, createLinkedCel(owner, { layerId: "link", frameIndex: 1 })],
      }),
    ],
  });
}

const pixels = (color = 1, x = 0, y = 0) => ({
  type: "SetPixels",
  params: { target, pixels: [{ x, y, color }] },
});

describe("commands and deterministic sparse patches", () => {
  test.each([
    ["SetPixels", { pixels: [{ x: 1, y: 1, color: 1 }] }, "....\n.#..\n....\n...."],
    ["DrawLine", { from: { x: -1, y: 0 }, to: { x: 3, y: 0 }, color: 1 }, "####\n....\n....\n...."],
    ["DrawRect", { rect: { x: 0, y: 0, width: 3, height: 3 }, color: 1 }, "###.\n#.#.\n###.\n...."],
    [
      "DrawEllipse",
      { rect: { x: 0, y: 0, width: 3, height: 3 }, color: 1 },
      ".#..\n#.#.\n.#..\n....",
    ],
    ["FloodFill", { seed: { x: 0, y: 0 }, color: 1 }, "####\n####\n####\n####"],
  ])("%s uses cel-local P3 raster geometry", (type, params, expected) => {
    const project = sample();
    const before = serializeProject(project);
    const command = createCommand({ type, params: { target, ...(params as object) } });
    const patch = command.apply(project);
    expect(toAscii(project.sprites[0]!.cels[0]!.buffer, { ".": 0, "#": 1 })).toBe(expected);
    expect(project.updatedAt).toBe(instant);
    expect(patch.projectId).toBe("project");
    const replay = deserializeProject(before);
    applyPatch(replay, JSON.parse(JSON.stringify(patch)));
    expect(serializeProject(replay)).toBe(serializeProject(project));
    applyPatch(project, invertPatch(JSON.parse(JSON.stringify(patch))));
    expect(serializeProject(project)).toBe(before);
  });

  test("clear removes hidden RGB and paste uses encoded source-over buffers", () => {
    const project = sample("rgba");
    const source = createRgbaBuffer(1, 1, new Uint8ClampedArray([255, 0, 0, 255]));
    const encoded = serializeBuffer(source);
    source.data.fill(0);
    createCommand({ type: "PasteBuffer", params: { target, buffer: encoded, x: 1, y: 1 } }).apply(
      project,
    );
    const buffer = project.sprites[0]!.cels[0]!.buffer;
    expect(Array.from(buffer.data.slice(20, 24))).toEqual([255, 0, 0, 255]);
    buffer.data.set([9, 8, 7, 0], 0);
    const before = serializeProject(project);
    const patch = createCommand({
      type: "ClearRegion",
      params: { target, rect: { x: 0, y: 0, width: 2, height: 2 } },
    }).apply(project);
    expect(Array.from(buffer.data)).toEqual(Array(64).fill(0));
    applyPatch(project, invertPatch(patch));
    expect(serializeProject(project)).toBe(before);
  });

  test("all registry factories produce JSON-replayable commands", () => {
    const inputs = [
      { type: "SetArtBrief", params: { brief: { subject: "River courier" } } },
      {
        type: "SetStyleBible",
        params: {
          bible: { id: "river", name: "River", palette: [{ r: 1, g: 4, b: 7, a: 255 }] },
          spriteIds: ["sprite"],
        },
      },
      pixels(),
      {
        type: "SetPixelsRaw",
        params: {
          target,
          region: { x: 1, y: 1, width: 2, height: 2 },
          colorMode: "indexed",
          runs: [[4, 1]],
        },
      },
      {
        type: "SetTilemap",
        params: {
          spriteId: "sprite",
          map: {
            layerId: "tiles",
            tileWidth: 1,
            tileHeight: 1,
            columns: 1,
            rows: 1,
            tiles: [serializeBuffer(createIndexedBuffer(1, 1, new Uint8Array([1])))],
            cells: [{ tileIndex: 0, flipX: false, flipY: false, rotate90: false }],
          },
        },
      },
      {
        type: "StampTiles",
        params: {
          spriteId: "sprite",
          layerId: "tiles",
          cells: [
            { x: 0, y: 0, ref: { tileIndex: 0, flipX: false, flipY: false, rotate90: false } },
          ],
        },
      },
      {
        type: "SetTile",
        params: {
          spriteId: "sprite",
          layerId: "tiles",
          tileIndex: 0,
          buffer: serializeBuffer(createIndexedBuffer(1, 1, new Uint8Array([1]))),
        },
      },
      {
        type: "DrawLine",
        params: {
          target,
          from: { x: 0, y: 0 },
          to: { x: 2, y: 2 },
          color: 1,
          options: { brush: { kind: "square", size: 1 } },
        },
      },
      {
        type: "DrawRect",
        params: {
          target,
          rect: { x: 3, y: 3, width: -2, height: -2 },
          color: 1,
          options: { filled: true },
        },
      },
      {
        type: "DrawEllipse",
        params: {
          target,
          rect: { x: 0, y: 0, width: 2, height: 2 },
          color: 1,
          options: { filled: true },
        },
      },
      {
        type: "FloodFill",
        params: {
          target,
          seed: { x: 0, y: 0 },
          color: 1,
          options: { contiguous: false, tolerance: 0 },
        },
      },
      { type: "ClearRegion", params: { target, rect: { x: 0, y: 0, width: 4, height: 4 } } },
      {
        type: "PasteBuffer",
        params: {
          target,
          x: -1,
          y: 0,
          buffer: serializeBuffer(createIndexedBuffer(2, 1, new Uint8Array([0, 1]))),
          options: { mode: "normal", opacity: 255 },
        },
      },
      { type: "Transform", params: { target, operation: { type: "flip", axis: "horizontal" } } },
      {
        type: "EditPalette",
        params: {
          paletteId: "palette",
          operation: { type: "set", index: 1, color: { ...red, b: 255 } },
        },
      },
      { type: "SetPalette", params: { paletteId: "palette", colors: [zero, { ...red, g: 255 }] } },
      { type: "ConvertColorMode", params: { spriteId: "sprite", colorMode: "rgba" } },
      { type: "RemapPalette", params: { spriteId: "sprite", paletteId: "palette", map: [0, 0] } },
      { type: "ReplaceColor", params: { target, from: 0, to: 1 } },
      {
        type: "AdjustColors",
        params: {
          target,
          operation: { type: "outline", placement: "outer", neighbors: 4, color: red },
        },
      },
      { type: "Batch", params: { commands: [pixels(), pixels(1, 2, 2)] } },
      { type: "AddLayer", params: { spriteId: "sprite", layer: createLayer({ id: "new" }) } },
      {
        type: "AddSprite",
        params: {
          sprite: {
            ...JSON.parse(serializeProject(sample())).sprites[0],
            id: "added-sprite",
            layers: [createLayer({ id: "added-ink" })],
            cels: [],
          },
        },
      },
      { type: "RemoveLayer", params: { spriteId: "sprite", layerId: "owner" } },
      {
        type: "DuplicateLayer",
        params: { spriteId: "sprite", layerId: "owner", ids: [{ sourceId: "owner", id: "copy" }] },
      },
      { type: "RenameLayer", params: { spriteId: "sprite", layerId: "owner", name: "Ink" } },
      {
        type: "SetSpriteProperties",
        params: { spriteId: "sprite", name: "Metadata", pixelAspect: { x: 2, y: 1 } },
      },
      {
        type: "ReorderLayer",
        params: { spriteId: "sprite", layerId: "owner", index: 0, parentId: null },
      },
      {
        type: "SetLayerProperties",
        params: { spriteId: "sprite", layerId: "owner", opacity: 128 },
      },
      { type: "AddFrame", params: { spriteId: "sprite", index: 1 } },
      { type: "RemoveFrame", params: { spriteId: "sprite", frameIndex: 0 } },
      { type: "DuplicateFrame", params: { spriteId: "sprite", frameIndex: 0 } },
      { type: "MoveFrame", params: { spriteId: "sprite", from: 0, to: 1 } },
      { type: "SetFrameDuration", params: { spriteId: "sprite", frameIndex: 0, durationMs: 75 } },
      {
        type: "CreateTag",
        params: { spriteId: "sprite", tag: createTag({ name: "run", from: 0, to: 1 }) },
      },
      {
        type: "EditTag",
        params: {
          spriteId: "sprite",
          name: "run",
          tag: createTag({ name: "walk", from: 1, to: 1, direction: "reverse", repeat: 2 }),
        },
      },
      { type: "DeleteTag", params: { spriteId: "sprite", name: "run" } },
      {
        type: "SetCel",
        params: { target, buffer: serializeBuffer(createIndexedBuffer(1, 1, new Uint8Array([1]))) },
      },
      { type: "DeleteCel", params: { target } },
      {
        type: "LinkCel",
        params: {
          target: { ...target, frameIndex: 1 },
          source: { layerId: "owner", frameIndex: 0 },
        },
      },
      { type: "UnlinkCel", params: { target: { ...target, layerId: "link", frameIndex: 1 } } },
      { type: "MoveCel", params: { target, x: 0, y: 0 } },
      { type: "MergeDown", params: { spriteId: "sprite", layerId: "link" } },
      { type: "Flatten", params: { spriteId: "sprite", layerId: "flat" } },
      { type: "TrimSprite", params: { spriteId: "sprite" } },
      {
        type: "ResizeCanvas",
        params: { spriteId: "sprite", width: 5, height: 6, anchor: "center" },
      },
      { type: "ScaleSprite", params: { spriteId: "sprite", factor: 2 } },
      {
        type: "ImportSpriteSheet",
        params: {
          spriteId: "sprite",
          layerId: "owner",
          image: serializeRasterImage({
            width: 1,
            height: 1,
            data: new Uint8ClampedArray([255, 0, 0, 255]),
          }),
          slicing: { mode: "grid", cellWidth: 1, cellHeight: 1 },
        },
      },
    ];
    expect(Object.keys(registry).sort()).toEqual(
      [
        ...inputs.map((input) => input.type),
        // The reference command fixtures live in reference.test.ts.
        "AddReference",
        "RemoveReference",
        "SetReferenceTransform",
        "SetReferenceOpacity",
        "SetReferenceVisibility",
        "LockReference",
        "ReorderReferences",
        "ReplaceReferenceAsset",
        // Canvas pin commands have their own fixtures in canvas-pins.test.ts.
        "AddCanvasPin",
        "ResolveCanvasPin",
        "ClearCanvasPins",
        // Project replacement commands have their own fixtures in ai-variants.test.ts.
        "RestoreProject",
        "PromoteVariant",
      ].sort(),
    );
    for (const input of inputs) {
      const command = registry[input.type as keyof typeof registry](input.params);
      const serialized = serializeCommand(command);
      expect(JSON.parse(serialized)).toEqual(input);
      const a = sample();
      const b = sample();
      for (const project of [a, b]) {
        if (["SetTilemap", "StampTiles", "SetTile"].includes(input.type)) {
          project.sprites[0]!.layers.push(createLayer({ id: "tiles", type: "tilemap" }));
          if (input.type !== "SetTilemap")
            createCommand({
              type: "SetTilemap",
              params: {
                spriteId: "sprite",
                map: {
                  layerId: "tiles",
                  tileWidth: 1,
                  tileHeight: 1,
                  columns: 1,
                  rows: 1,
                  tiles: [serializeBuffer(createIndexedBuffer(1, 1))],
                  cells: [null],
                },
              },
            }).apply(project);
        }
        if (input.type === "EditTag" || input.type === "DeleteTag")
          project.sprites[0]!.tags = [createTag({ name: "run", from: 0, to: 1 })];
        if (input.type === "MergeDown")
          project.sprites[0]!.layers.splice(2, 0, createLayer({ id: "lower" }));
      }
      if (["RemapPalette", "ClearRegion", "Transform", "AdjustColors"].includes(input.type)) {
        a.sprites[0]!.cels[0]!.buffer.data[5] = 1;
        b.sprites[0]!.cels[0]!.buffer.data[5] = 1;
      }
      const patch = command.apply(a);
      expect(patch.changes.length).toBeGreaterThan(0);
      expect(patch).toEqual(deserializeCommand(serialized).apply(b));
      expect(serializeProject(a)).toBe(serializeProject(b));
    }
  });

  test("custom brushes decode buffers and keep indexed zero transparent", () => {
    const project = sample();
    createCommand({
      type: "DrawLine",
      params: {
        target,
        from: { x: 1, y: 1 },
        to: { x: 1, y: 1 },
        color: 1,
        options: {
          brush: {
            kind: "custom",
            buffer: serializeBuffer(createIndexedBuffer(2, 1, new Uint8Array([0, 1]))),
          },
        },
      },
    }).apply(project);
    expect(toAscii(project.sprites[0]!.cels[0]!.buffer, { ".": 0, "#": 1 })).toBe(
      "....\n.#..\n....\n....",
    );
  });

  test("clear and clipped indexed paste have exact ASCII results", () => {
    const project = sample();
    const buffer = project.sprites[0]!.cels[0]!.buffer;
    buffer.data.fill(1);
    createCommand({
      type: "ClearRegion",
      params: { target, rect: { x: 1, y: 1, width: 2, height: 2 } },
    }).apply(project);
    expect(toAscii(buffer, { ".": 0, "#": 1 })).toBe("####\n#..#\n#..#\n####");
    buffer.data.fill(0);
    createCommand({
      type: "PasteBuffer",
      params: {
        target,
        x: -1,
        y: 1,
        buffer: serializeBuffer(createIndexedBuffer(3, 2, new Uint8Array([1, 0, 1, 0, 1, 0]))),
      },
    }).apply(project);
    expect(toAscii(buffer, { ".": 0, "#": 1 })).toBe("....\n.#..\n#...\n....");
  });

  test("empty and clipped geometry are no-ops without replacing buffers", () => {
    const project = sample();
    const buffer = project.sprites[0]!.cels[0]!.buffer;
    for (const input of [
      { type: "DrawRect", params: { target, rect: { x: 0, y: 0, width: 0, height: 4 }, color: 1 } },
      {
        type: "DrawEllipse",
        params: { target, rect: { x: 0, y: 0, width: 3, height: 0 }, color: 1 },
      },
      {
        type: "DrawLine",
        params: {
          target,
          from: { x: 0, y: 0 },
          to: { x: 3, y: 0 },
          color: 1,
          options: { brush: { kind: "circle", size: 0 } },
        },
      },
      { type: "FloodFill", params: { target, seed: { x: -1, y: 0 }, color: 1 } },
      pixels(1, 50, 50),
    ])
      expect(createCommand(input).apply(project).changes).toEqual([]);
    expect(project.sprites[0]!.cels[0]!.buffer).toBe(buffer);
    expect(toAscii(buffer, { ".": 0, "#": 1 })).toBe("....\n....\n....\n....");
  });

  test("duplicate writes and nested overlapping batches emit sorted net differences", () => {
    const project = sample();
    const command = createCommand({
      type: "Batch",
      params: {
        commands: [
          pixels(1, 3, 3),
          { type: "Batch", params: { commands: [pixels(), pixels(0), pixels(1, 2, 0)] } },
        ],
      },
    });
    const patch = command.apply(project);
    expect(patch.changes).toEqual([
      {
        kind: "pixels",
        target,
        colorMode: "indexed",
        width: 4,
        height: 4,
        pixels: [
          { index: 2, before: 0, after: 1 },
          { index: 15, before: 0, after: 1 },
        ],
      },
    ]);
    const noOp = createCommand({
      type: "SetPixels",
      params: {
        target,
        pixels: [
          { x: 1, y: 0, color: 1 },
          { x: 1, y: 0, color: 0 },
        ],
      },
    }).apply(project);
    expect(noOp.changes).toEqual([]);
  });

  test("only a flat, explicitly opted-in top batch exceeds the legacy command count", () => {
    const commands = Array.from({ length: 1024 }, () => pixels());
    const bulk = { type: "Batch", params: { bulk: true, commands } };
    expect(() =>
      createCommand({ type: "Batch", params: { commands: commands.slice(1) } }),
    ).not.toThrow();
    expect(() => createCommand({ type: "Batch", params: { commands } })).toThrow(/work limit/);
    expect(() => createCommand(bulk)).not.toThrow();
    expect(() => createCommand({ type: "Batch", params: { commands: [bulk] } })).toThrow(/bulk/);
    expect(() => createCommand({ ...bulk, params: { ...bulk.params, commands: [bulk] } })).toThrow(
      /only leaf/,
    );
  });

  const clippedFill = { type: "FloodFill", params: { target, seed: { x: -1, y: 0 }, color: 0 } };

  test("10,000 no-op fills fit a tiny cel but exceed cumulative work on a larger cel", () => {
    // An outside seed keeps the reproduction fast even if the budget is missing.
    const commands = Array.from({ length: 10_000 }, () => clippedFill);
    const bulk = createCommand({ type: "Batch", params: { bulk: true, commands } });
    expect(bulk.apply(sample()).changes).toEqual([]);
    expect(() => bulk.apply(sample("indexed", 48))).toThrow(/raster sample visits/);

    const legacy = createCommand({ type: "Batch", params: { commands: commands.slice(0, 500) } });
    expect(legacy.apply(sample("indexed", 256)).changes).toEqual([]);
  });

  const ink = { x: 0, y: 0 };
  const singlePixel = { ...ink, width: 1, height: 1 };
  test.each([
    pixels(),
    { type: "DrawLine", params: { target, from: ink, to: ink, color: 1 } },
    { type: "DrawRect", params: { target, rect: singlePixel, color: 1 } },
    { type: "DrawEllipse", params: { target, rect: singlePixel, color: 1 } },
    { type: "ClearRegion", params: { target, rect: singlePixel } },
    { type: "ReplaceColor", params: { target, from: 0, to: 0 } },
    { type: "Transform", params: { target, operation: { type: "scale", factor: 1 } } },
    {
      type: "PasteBuffer",
      params: { target, ...ink, buffer: serializeBuffer(createIndexedBuffer(1, 1)) },
    },
  ])("$type shares the bulk raster budget with fills", (leaf) => {
    const commands = Array.from({ length: 1024 }, () => clippedFill);
    const command = createCommand({
      type: "Batch",
      params: { bulk: true, commands: [...commands, leaf] },
    });
    expect(() => command.apply(sample("indexed", 128))).toThrow(/raster sample visits/);
  });

  test("editing a link canonicalizes its owner and preserves all live identities", () => {
    const project = sample();
    const sprite = project.sprites[0]!;
    const owner = sprite.cels[0]!;
    const buffer = owner.buffer;
    const data = buffer.data;
    const patch = createCommand({
      ...pixels(),
      params: {
        ...pixels().params,
        target: { spriteId: "sprite", layerId: "link", frameIndex: 1 },
      },
    }).apply(project);
    expect(patch.changes[0]).toMatchObject({ target });
    expect(project.sprites[0]).toBe(sprite);
    expect(sprite.cels[0]).toBe(owner);
    expect(owner.buffer).toBe(buffer);
    expect(owner.buffer.data).toBe(data);
    expect(sprite.cels[1]!.buffer).toBe(buffer);
    applyPatch(project, invertPatch(patch));
    expect(data[0]).toBe(0);
    expect(sprite.cels[1]!.buffer).toBe(buffer);
  });

  test.each(["owner", "group", "link"])(
    "locks on %s reject edits through a link atomically",
    (layerId) => {
      const project = sample();
      project.sprites[0]!.layers.find((layer) => layer.id === layerId)!.locked = true;
      const before = serializeProject(project);
      expect(() =>
        createCommand({
          type: "SetPixels",
          params: {
            target: { ...target, layerId: "link", frameIndex: 1 },
            pixels: [{ x: 0, y: 0, color: 1 }],
          },
        }).apply(project),
      ).toThrow();
      expect(serializeProject(project)).toBe(before);
    },
  );

  test.each(
    (["indexed", "rgba"] as const).flatMap((mode) =>
      (["link", "link-group"] as const).flatMap((lock) =>
        (["owner", "sibling"] as const).map((selected) => [mode, lock, selected] as const),
      ),
    ),
  )("%s locked %s protects shared pixels addressed through %s", (mode, lock, selected) => {
    const project = sample(mode);
    const sprite = project.sprites[0]!;
    sprite.layers.push(
      createLayer({ id: "sibling" }),
      createLayer({ id: "link-group", type: "group" }),
    );
    sprite.cels.push(createLinkedCel(sprite.cels[0]!, { layerId: "sibling", frameIndex: 1 }));
    const color = mode === "indexed" ? 1 : red;
    const history = new History(project);
    const draw = (x: number) => ({
      type: "SetPixels",
      params: { target, pixels: [{ x, y: 3, color }] },
    });
    history.execute(draw(3));
    history.execute(draw(2));
    history.undo();
    const command = createCommand({
      type: "SetPixels",
      params: {
        target: { ...target, layerId: selected, frameIndex: selected === "owner" ? 0 : 1 },
        pixels: [{ x: 0, y: 0, color }],
      },
    });
    const patch = command.apply(cloneProject(project));
    const linkedLayer = sprite.layers.find((layer) => layer.id === "link")!;
    if (lock === "link") linkedLayer.locked = true;
    else {
      linkedLayer.parentId = "link-group";
      sprite.layers.find((layer) => layer.id === "link-group")!.locked = true;
    }
    const buffer = sprite.cels[0]!.buffer;
    const data = buffer.data;
    const before = serializeProject(project);
    const memory = history.memoryUsageBytes;
    for (const action of [
      () => command.apply(project),
      () => applyPatch(project, patch),
      () => history.execute(command),
      () => history.undo(),
      () => history.redo(),
    ]) {
      expect(action).toThrow(/locked/);
      expect(serializeProject(project)).toBe(before);
      expect(project.sprites[0]).toBe(sprite);
      for (const cel of sprite.cels) expect(cel.buffer).toBe(buffer);
      expect(buffer.data).toBe(data);
      expect([history.undoCount, history.redoCount, history.memoryUsageBytes]).toEqual([
        1,
        1,
        memory,
      ]);
    }
  });

  test.each([
    { ...target, spriteId: "missing" },
    { ...target, layerId: "group" },
    { ...target, frameIndex: 1 },
    { ...target, frameIndex: 90 },
  ])("requires an existing image cel %j", (invalidTarget) => {
    const project = sample();
    const before = serializeProject(project);
    expect(() =>
      createCommand({
        type: "Batch",
        params: {
          commands: [
            pixels(),
            { ...pixels(), params: { ...pixels().params, target: invalidTarget } },
          ],
        },
      }).apply(project),
    ).toThrow();
    expect(serializeProject(project)).toBe(before);
  });

  test("late palette, mode, and raster errors leave batches unchanged", () => {
    const invalid = [
      pixels(2),
      { type: "SetPixels", params: { target, pixels: [{ x: 0, y: 0, color: red }] } },
      {
        type: "PasteBuffer",
        params: {
          target,
          x: 0,
          y: 0,
          buffer: serializeBuffer(createIndexedBuffer(1, 1, new Uint8Array([2]))),
        },
      },
      {
        type: "PasteBuffer",
        params: { target, x: 0, y: 0, buffer: serializeBuffer(createRgbaBuffer(1, 1)) },
      },
      {
        type: "PasteBuffer",
        params: {
          target,
          x: 0,
          y: 0,
          buffer: serializeBuffer(createIndexedBuffer(1, 1)),
          options: { opacity: 20 },
        },
      },
    ];
    for (const bad of invalid) {
      const project = sample();
      const before = serializeProject(project);
      expect(() =>
        createCommand({ type: "Batch", params: { commands: [pixels(), bad] } }).apply(project),
      ).toThrow();
      expect(serializeProject(project)).toBe(before);
    }
  });

  test("command inputs and returned data cannot change an existing command", () => {
    const input = pixels();
    const command = createCommand(input);
    input.params.pixels[0]!.color = 0;
    expect(() => {
      (command.params as typeof input.params).pixels[0]!.color = 0;
    }).toThrow();
    const project = sample();
    command.apply(project);
    expect(project.sprites[0]!.cels[0]!.buffer.data[0]).toBe(1);
  });
});

describe("strict command inputs", () => {
  test("deserialization requires a string without coercing caller objects", () => {
    let coerced = false;
    const object = {
      toString() {
        coerced = true;
        return JSON.stringify(pixels());
      },
    };
    expect(() => deserializeCommand(object as unknown as string)).toThrow();
    expect(coerced).toBe(false);
  });

  test.each([
    null,
    [],
    { type: "constructor", params: {} },
    { ...pixels(), extra: true },
    { type: "SetPixels", params: { ...pixels().params, pixels: [{ x: 0.5, y: 0, color: 1 }] } },
    {
      type: "DrawEllipse",
      params: { target, rect: { x: 0, y: 0, width: 8193, height: 2 }, color: 1 },
    },
    {
      type: "DrawLine",
      params: { target, from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, color: 1, options: null },
    },
    { type: "SetPixels", params: { ...pixels().params, ignored: undefined } },
    { type: "SetPixels", params: { ...pixels().params, pixels: new Uint8Array([1]) } },
    { type: "Batch", params: { commands: Array(2) } },
    {
      type: "PasteBuffer",
      params: {
        target,
        x: 0,
        y: 0,
        buffer: { colorMode: "indexed", width: 1, height: 1, encoding: "base64", data: "AB==" },
      },
    },
  ])("rejects malformed or lossy input %j", (input) => {
    expect(() => createCommand(input)).toThrow();
  });

  test("rejects non-JSON own properties, accessors, cycles and custom prototypes", () => {
    const accessor = Object.defineProperty(pixels(), "extra", {
      enumerable: true,
      get() {
        throw new Error("must not evaluate");
      },
    });
    const symbol = Object.assign(pixels(), { [Symbol("extra")]: 1 });
    const nonenumerable = Object.defineProperty(pixels(), "extra", { value: 1 });
    const cycle: unknown[] = [];
    cycle.push(cycle);
    const array = [pixels()];
    Object.assign(array, { extra: 1 });
    for (const input of [
      accessor,
      symbol,
      nonenumerable,
      cycle,
      { type: "Batch", params: { commands: array } },
      Object.create(pixels()),
      { ...pixels(), params: { ...pixels().params, extra: Number.NaN } },
      { ...pixels(), params: { ...pixels().params, extra() {} } },
    ])
      expect(() => createCommand(input)).toThrow();
  });

  test("bounds nested batch depth and total commands", () => {
    let input: unknown = pixels();
    for (let i = 0; i < 17; i++) input = { type: "Batch", params: { commands: [input] } };
    expect(() => createCommand(input)).toThrow();
    expect(() =>
      createCommand({
        type: "Batch",
        params: { commands: Array.from({ length: 1025 }, () => pixels()) },
      }),
    ).toThrow();
  });
});

describe("patch validation and structural values", () => {
  test("structural endpoint locks are symmetric so accepted patches stay invertible", () => {
    const project = sample();
    const before = serializeProject(project);
    const snapshot = JSON.parse(before);
    const after = JSON.parse(before);
    after.sprites[0].layers[0].locked = true;
    after.sprites[0].cels[0].buffer.data = "AQAAAAAAAAAAAAAAAAAAAA==";
    expect(() =>
      applyPatch(project, {
        version: 1,
        projectId: "project",
        changes: [{ kind: "value", path: [], before: snapshot, after }],
      }),
    ).toThrow();
    expect(serializeProject(project)).toBe(before);
    const lock = {
      version: 1,
      projectId: "project",
      changes: [
        { kind: "value", path: ["sprites", 0, "layers", 0, "locked"], before: false, after: true },
      ],
    };
    applyPatch(project, lock);
    expect(project.sprites[0]!.layers[0]!.locked).toBe(true);
    applyPatch(project, invertPatch(lock));
    expect(serializeProject(project)).toBe(before);
  });

  test("a nonwritable root member cannot cause a partly committed structural patch", () => {
    const project = sample();
    const before = serializeProject(project);
    Object.defineProperty(project, "sprites", { writable: false });
    expect(() =>
      applyPatch(project, {
        version: 1,
        projectId: "project",
        changes: [
          { kind: "value", path: ["name"], before: "Untitled Project", after: "Must not leak" },
        ],
      }),
    ).toThrow();
    expect(serializeProject(project)).toBe(before);
  });

  test("mixed structural/pixel patches replay and invert in order without input aliases", () => {
    const project = sample();
    const before = serializeProject(project);
    const pixelPatch = createCommand(pixels()).apply(sample());
    const patch = {
      ...pixelPatch,
      changes: [
        { kind: "value", path: ["name"], before: "Untitled Project", after: "Tree" },
        ...pixelPatch.changes,
        {
          kind: "value",
          path: ["sprites", 0, "layers", 1, "name"],
          before: "Layer",
          after: "Leaves",
        },
      ],
    };
    applyPatch(project, patch);
    expect(project.name).toBe("Tree");
    expect(project.sprites[0]!.cels[0]!.buffer.data[0]).toBe(1);
    expect(project.sprites[0]!.layers[1]!.name).toBe("Leaves");
    const inverse = invertPatch(patch);
    (patch.changes[0] as { after: string }).after = "Caller mutation";
    expect(project.name).toBe("Tree");
    applyPatch(project, inverse);
    expect(serializeProject(project)).toBe(before);
  });

  test("structural patches cannot unlock and paint an initially locked cel in one patch", () => {
    const project = sample();
    project.sprites[0]!.layers[0]!.locked = true;
    const before = serializeProject(project);
    const snapshot = JSON.parse(before);
    const after = JSON.parse(before);
    after.sprites[0].layers[0].locked = false;
    after.sprites[0].cels[0].buffer.data = "AQAAAAAAAAAAAAAAAAAAAA==";
    expect(() =>
      applyPatch(project, {
        version: 1,
        projectId: "project",
        changes: [{ kind: "value", path: [], before: snapshot, after }],
      }),
    ).toThrow();
    expect(serializeProject(project)).toBe(before);
  });

  test("value changes require both JSON values, including when inverted", () => {
    for (const change of [
      { kind: "value", path: ["name"], before: "Untitled Project" },
      { kind: "value", path: ["name"], after: "New" },
    ])
      expect(() => invertPatch({ version: 1, projectId: "project", changes: [change] })).toThrow();
  });

  test("existing P3 dither masks survive command JSON and retain flood connectivity", () => {
    const project = sample();
    const mask = {
      pattern: { width: 2, height: 2, values: [0, 1, 1, 0], levels: 2 },
      coverage: 0.5,
    };
    const command = createCommand({
      type: "FloodFill",
      params: { target, seed: { x: 0, y: 0 }, color: 1, options: { mask } },
    });
    deserializeCommand(serializeCommand(command)).apply(project);
    expect(toAscii(project.sprites[0]!.cels[0]!.buffer, { ".": 0, "#": 1 })).toBe(
      "#.#.\n.#.#\n#.#.\n.#.#",
    );
    createCommand({
      type: "DrawLine",
      params: { target, from: { x: 0, y: 0 }, to: { x: 3, y: 0 }, color: 0, options: { mask } },
    }).apply(project);
    expect(toAscii(project.sprites[0]!.cels[0]!.buffer, { ".": 0, "#": 1 })).toBe(
      "....\n.#.#\n#.#.\n.#.#",
    );
  });

  test("checks every old value before committing any pixel", () => {
    const source = sample();
    const patch = createCommand({
      type: "Batch",
      params: { commands: [pixels(), pixels(1, 1, 0)] },
    }).apply(source);
    const destination = sample();
    destination.sprites[0]!.cels[0]!.buffer.data[1] = 1;
    const before = serializeProject(destination);
    expect(() => applyPatch(destination, patch)).toThrow();
    expect(serializeProject(destination)).toBe(before);
    expect(() => applyPatch(sample(), { ...patch, projectId: "other" })).toThrow();
  });

  test("ordered pixel changes may overlap and invert in reverse order", () => {
    const project = sample();
    const a = createCommand(pixels()).apply(project);
    const b = createCommand(pixels(0)).apply(project);
    const patch = { ...a, changes: [...a.changes, ...b.changes] };
    const before = serializeProject(project);
    applyPatch(project, patch);
    applyPatch(project, invertPatch(patch));
    expect(serializeProject(project)).toBe(before);
  });

  test("JSON structural patches replace values, preserve the root and restore linked sharing", () => {
    const project = sample();
    const root = project;
    const before = serializeProject(project);
    const snapshot = JSON.parse(before);
    const after = JSON.parse(before);
    after.name = "Renamed";
    after.sprites[0].cels[0].buffer.data = "AQAAAAAAAAAAAAAAAAAAAA==";
    const patch = {
      version: 1,
      projectId: "project",
      changes: [{ kind: "value", path: [], before: snapshot, after }],
    };
    applyPatch(project, JSON.parse(JSON.stringify(patch)));
    expect(project).toBe(root);
    expect(project.name).toBe("Renamed");
    expect(project.sprites[0]!.cels[0]!.buffer.data[0]).toBe(1);
    expect(project.sprites[0]!.cels[1]!.buffer).toBe(project.sprites[0]!.cels[0]!.buffer);
    applyPatch(project, invertPatch(patch));
    expect(serializeProject(project)).toBe(before);
  });

  test("structural field patches check exact JSON values and reject invalid final graphs", () => {
    const project = sample();
    const patch = {
      version: 1,
      projectId: "project",
      changes: [{ kind: "value", path: ["name"], before: "Untitled Project", after: "Tree" }],
    };
    applyPatch(project, patch);
    expect(project.name).toBe("Tree");
    expect(() => applyPatch(project, patch)).toThrow();
    const before = serializeProject(project);
    for (const change of [
      { kind: "value", path: ["id"], before: "project", after: "different" },
      { kind: "value", path: ["sprites", 0, "paletteId"], before: "palette", after: "missing" },
      { kind: "value", path: ["palettes", 0, "colors"], before: [zero, red], after: [zero] },
      { kind: "value", path: ["__proto__", "polluted"], before: null, after: true },
      {
        kind: "value",
        path: ["sprites", "0", "name"],
        before: "Sprite",
        after: "Wrong index type",
      },
      { kind: "value", path: ["missing"], before: null, after: 1 },
    ]) {
      const destination = cloneProject(project);
      destination.sprites[0]!.cels[0]!.buffer.data[0] = 1;
      const untouched = serializeProject(destination);
      expect(() =>
        applyPatch(destination, { version: 1, projectId: "project", changes: [change] }),
      ).toThrow();
      expect(serializeProject(destination)).toBe(untouched);
    }
    expect(serializeProject(project)).toBe(before);
  });

  test("patches reject duplicates, unsorted indices, wrong modes/dimensions and link targets", () => {
    const source = sample();
    const patch = createCommand(pixels()).apply(source);
    const change = patch.changes[0]!;
    const invalid = [
      { ...change, width: 3 },
      { ...change, colorMode: "rgba" },
      { ...change, target: { ...target, layerId: "link", frameIndex: 1 } },
      { ...change, pixels: [{ index: 0, before: 0, after: 2 }] },
      { ...change, pixels: [{ index: 16, before: 0, after: 1 }] },
      {
        ...change,
        pixels: [
          { index: 0, before: 0, after: 1 },
          { index: 0, before: 0, after: 1 },
        ],
      },
      {
        ...change,
        pixels: [
          { index: 2, before: 0, after: 1 },
          { index: 1, before: 0, after: 1 },
        ],
      },
    ];
    for (const bad of invalid) {
      const project = sample();
      const before = serializeProject(project);
      expect(() => applyPatch(project, { ...patch, changes: [change, bad] })).toThrow();
      expect(serializeProject(project)).toBe(before);
    }
  });
});
