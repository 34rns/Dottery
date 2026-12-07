/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the referenced records. */
import { describe, expect, test } from "vitest";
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
import { projectSchema } from "../model/schemas.js";
import { deserializeProject, serializeProject } from "../model/serialization.js";
import { toAscii } from "../raster/ascii.js";
import { rectangleSelection, serializeSelection } from "../selection/index.js";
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
const cyan = { r: 0, g: 255, b: 255, a: 255 };
const target = { spriteId: "sprite", layerId: "owner", frameIndex: 0 };
const linkTarget = { ...target, layerId: "link", frameIndex: 1 };
const instant = "2026-12-07T00:00:00.000Z";

function sample(mode: "indexed" | "rgba" = "indexed") {
  const owner = createCel({
    layerId: "owner",
    frameIndex: 0,
    x: -1,
    y: 0,
    buffer:
      mode === "indexed"
        ? createIndexedBuffer(4, 2, new Uint8Array([1, 2, 0, 1, 0, 1, 2, 0]))
        : createRgbaBuffer(
            4,
            2,
            new Uint8ClampedArray([
              255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0,
              255, 0, 0, 255, 255, 0, 0, 0, 0,
            ]),
          ),
  });
  return createProject({
    id: "project",
    createdAt: instant,
    palettes: [
      createPalette({ id: "palette", colors: [zero, { ...red, name: "Red" }, blue, cyan] }),
      createPalette({ id: "alternate", colors: [zero, blue, red] }),
    ],
    sprites: [
      createSprite({
        id: "sprite",
        width: 4,
        height: 2,
        colorMode: mode,
        paletteId: "palette",
        layers: [
          createLayer({ id: "group", type: "group" }),
          createLayer({ id: "owner" }),
          createLayer({ id: "link", parentId: "group", visible: false }),
        ],
        frames: [createFrame(), createFrame({ index: 1 })],
        cels: [owner, createLinkedCel(owner, { layerId: "link", frameIndex: 1, x: 1, y: 0 })],
      }),
    ],
  });
}
function addSharedSprite(project: ReturnType<typeof sample>) {
  project.sprites.push(
    createSprite({
      id: "second",
      width: 2,
      height: 1,
      colorMode: "indexed",
      paletteId: "palette",
      layers: [createLayer({ id: "second-layer", visible: false })],
      cels: [
        createCel({
          layerId: "second-layer",
          frameIndex: 0,
          buffer: createIndexedBuffer(2, 1, new Uint8Array([2, 1])),
        }),
      ],
    }),
  );
}
const indexedAscii = (project: ReturnType<typeof sample>) =>
  toAscii(project.sprites[0]!.cels[0]!.buffer, { ".": 0, R: 1, B: 2, C: 3 });
// FNV-1a over UTF-16 code units keeps snapshot hashes ES-only, like the core test configuration.
function digest(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index++)
    hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(index))) * 0x100000001b3n);
  return hash.toString(16).padStart(16, "0");
}
const set = (x: number, color: number | typeof red = 1) => ({
  type: "SetPixels",
  params: { target, pixels: [{ x, y: 0, color }] },
});
const edit = (color = blue) => ({
  type: "EditPalette",
  params: { paletteId: "palette", operation: { type: "set", index: 1, color } },
});
const convert = (colorMode: "indexed" | "rgba") => ({
  type: "ConvertColorMode",
  params: { spriteId: "sprite", colorMode },
});

describe("palette-resolved structural locks", () => {
  test.each(["EditPalette", "SetPalette", "RemapPalette"] as const)(
    "%s allows transparent-zero hidden RGB changes behind shared group locks",
    (type) => {
      const project = sample();
      addSharedSprite(project);
      project.sprites[0]!.layers[0]!.locked = true;
      project.sprites[1]!.layers[0]!.locked = true;
      project.sprites[1]!.cels[0]!.buffer.data[0] = 0;
      const hiddenZero = { r: 255, g: 255, b: 255, a: 0 };
      const colors = project.palettes[0]!.colors.map((color, index) => ({
        ...(index === 0 ? hiddenZero : color),
      }));
      project.palettes[1]!.colors = colors.map((color) => ({ ...color }));
      const before = serializeProject(project);
      const bytes = project.sprites.map((sprite) => sprite.cels.map((cel) => [...cel.buffer.data]));
      const command =
        type === "EditPalette"
          ? {
              type,
              params: {
                paletteId: "palette",
                operation: { type: "set", index: 0, color: hiddenZero },
              },
            }
          : type === "SetPalette"
            ? { type, params: { paletteId: "palette", colors } }
            : { type, params: { spriteId: "sprite", paletteId: "alternate" } };
      const history = new History(project);
      history.execute(command);
      expect(
        project.palettes.find((palette) => palette.id === project.sprites[0]!.paletteId)!.colors[0],
      ).toEqual(hiddenZero);
      expect(
        project.sprites.map((sprite) => sprite.cels.map((cel) => [...cel.buffer.data])),
      ).toEqual(bytes);
      const after = serializeProject(project);
      history.undo();
      expect(serializeProject(project)).toBe(before);
      history.redo();
      expect(serializeProject(project)).toBe(after);
    },
  );

  test.each(["root", "field"] as const)(
    "%s replay permits transparent-zero hidden RGB changes and exact inversion behind locks",
    (kind) => {
      const project = sample();
      project.sprites[0]!.layers[0]!.locked = true;
      const before = serializeProject(project);
      const after = JSON.parse(before);
      const hiddenZero = { r: 11, g: 22, b: 33, a: 0 };
      after.palettes[0].colors[0] = hiddenZero;
      const patch = {
        version: 1,
        projectId: project.id,
        changes: [
          {
            kind: "value",
            path: kind === "root" ? [] : ["palettes", 0, "colors", 0],
            before: kind === "root" ? JSON.parse(before) : zero,
            after: kind === "root" ? after : hiddenZero,
          },
        ],
      };
      applyPatch(project, patch);
      expect(serializeProject(project)).toBe(JSON.stringify(after));
      applyPatch(project, invertPatch(patch));
      expect(serializeProject(project)).toBe(before);
    },
  );

  test("palette field replay and inversion enforce locks without relying on root old-value conflicts", () => {
    const project = sample();
    const color = { ...red, name: "Red" };
    const patch = {
      version: 1,
      projectId: "project",
      changes: [
        {
          kind: "value",
          path: ["palettes", 0, "colors", 1],
          before: color,
          after: blue,
        },
      ],
    };
    project.sprites[0]!.layers[0]!.locked = true;
    const before = serializeProject(project);
    expect(() => applyPatch(project, patch)).toThrow(/locked/);
    expect(serializeProject(project)).toBe(before);
    project.palettes[0]!.colors[1] = { ...blue };
    const after = serializeProject(project);
    expect(() => applyPatch(project, invertPatch(patch))).toThrow(/locked/);
    expect(serializeProject(project)).toBe(after);
  });

  test.each(["owner", "group", "link", "second-layer"])(
    "raw root replay rejects palette recoloring behind %s, even with unchanged indices",
    (lock) => {
      const project = sample();
      addSharedSprite(project);
      const layer = project.sprites
        .flatMap((sprite) => sprite.layers)
        .find((layer) => layer.id === lock)!;
      layer.locked = true;
      const before = serializeProject(project);
      const after = JSON.parse(before);
      after.palettes[0].colors[1] = blue;
      const identity = project.sprites[0];
      expect(() =>
        applyPatch(project, {
          version: 1,
          projectId: project.id,
          changes: [{ kind: "value", path: [], before: JSON.parse(before), after }],
        }),
      ).toThrow(/locked/);
      expect(serializeProject(project)).toBe(before);
      expect(project.sprites[0]).toBe(identity);
    },
  );

  test("new endpoint locks also reject recoloring, but labels and unused colors remain editable", () => {
    const project = sample();
    const before = serializeProject(project);
    const after = JSON.parse(before);
    after.sprites[0].layers[0].locked = true;
    after.palettes[0].colors[1] = blue;
    expect(() =>
      applyPatch(project, {
        version: 1,
        projectId: project.id,
        changes: [{ kind: "value", path: [], before: JSON.parse(before), after }],
      }),
    ).toThrow(/locked/);
    project.sprites[0]!.layers[0]!.locked = true;
    const locked = serializeProject(project);
    const named = JSON.parse(locked);
    named.palettes[0].colors[1].name = "Scarlet";
    named.palettes[0].colors[3] = red;
    const patch = {
      version: 1,
      projectId: project.id,
      changes: [{ kind: "value", path: [], before: JSON.parse(locked), after: named }],
    };
    applyPatch(project, patch);
    expect(project.palettes[0]!.colors[1]!.name).toBe("Scarlet");
    applyPatch(project, invertPatch(patch));
    expect(serializeProject(project)).toBe(locked);
  });
});

describe("P6 document color commands", () => {
  test("reorder remaps every indexed palette user exactly once and keeps links/offsets", () => {
    const project = sample();
    addSharedSprite(project);
    const before = serializeProject(project);
    const command = createCommand({
      type: "EditPalette",
      params: {
        paletteId: "palette",
        operation: { type: "reorder", order: [0, 2, 1, 3] },
      },
    });
    const patch = command.apply(project);
    expect(indexedAscii(project)).toBe("BR.B\n.BR.");
    expect([...project.sprites[1]!.cels[0]!.buffer.data]).toEqual([1, 2]);
    expect(project.palettes[0]!.colors).toEqual([zero, blue, { ...red, name: "Red" }, cyan]);
    expect(project.sprites[0]!.cels.map(({ x, y }) => [x, y])).toEqual([
      [-1, 0],
      [1, 0],
    ]);
    expect(project.sprites[0]!.cels[1]!.buffer).toBe(project.sprites[0]!.cels[0]!.buffer);
    expect([project.id, project.createdAt, project.updatedAt]).toEqual([
      "project",
      instant,
      instant,
    ]);
    expect(patch.changes).toHaveLength(1);
    expect(patch.changes[0]).toMatchObject({ kind: "value", path: [] });
    const after = serializeProject(project);
    const replay = deserializeProject(before);
    applyPatch(replay, JSON.parse(JSON.stringify(patch)));
    expect(digest(serializeProject(replay))).toBe(digest(after));
    expect(deserializeCommand(serializeCommand(command)).apply(deserializeProject(before))).toEqual(
      patch,
    );
    applyPatch(project, invertPatch(patch));
    expect(digest(serializeProject(project))).toBe(digest(before));
  });

  test("palette set recolors every user, while naming alone is allowed behind locks", () => {
    const project = sample();
    addSharedSprite(project);
    createCommand(edit()).apply(project);
    expect(indexedAscii(project)).toBe("RB.R\n.RB.");
    expect(project.palettes[0]!.colors[1]).toMatchObject(blue);
    project.sprites[0]!.layers[0]!.locked = true;
    const before = serializeProject(project);
    expect(() => createCommand(edit(red)).apply(project)).toThrow(/locked/);
    expect(serializeProject(project)).toBe(before);
    const patch = createCommand({
      type: "EditPalette",
      params: {
        paletteId: "palette",
        operation: { type: "rename", index: 1, name: "Ocean" },
      },
    }).apply(project);
    expect(project.palettes[0]!.colors[1]!.name).toBe("Ocean");
    expect(patch.changes).toHaveLength(1);
    expect(indexedAscii(project)).toBe("RB.R\n.RB.");
  });

  test("automatic remove/remap never erases positive alpha, including near-transparent black", () => {
    const project = sample();
    project.palettes[0]!.colors = [zero, { r: 0, g: 0, b: 0, a: 1 }, red];
    project.palettes[1]!.colors = [zero, red];
    createCommand({
      type: "RemapPalette",
      params: { spriteId: "sprite", paletteId: "alternate" },
    }).apply(project);
    expect([...project.sprites[0]!.cels[0]!.buffer.data]).toEqual([1, 1, 0, 1, 0, 1, 1, 0]);
    const removal = sample();
    removal.palettes[0]!.colors = [zero, { r: 0, g: 0, b: 0, a: 1 }, red];
    createCommand({
      type: "EditPalette",
      params: {
        paletteId: "palette",
        operation: { type: "remove", index: 1 },
      },
    }).apply(removal);
    expect([...removal.sprites[0]!.cels[0]!.buffer.data]).toEqual([1, 1, 0, 1, 0, 1, 1, 0]);
    const noVisible = sample();
    noVisible.palettes[1]!.colors = [zero];
    const before = serializeProject(noVisible);
    expect(() =>
      createCommand({
        type: "RemapPalette",
        params: {
          spriteId: "sprite",
          paletteId: "alternate",
        },
      }).apply(noVisible),
    ).toThrow();
    expect(serializeProject(noVisible)).toBe(before);
    noVisible.sprites = [];
    noVisible.palettes[0]!.colors = [zero, red];
    createCommand({
      type: "EditPalette",
      params: {
        paletteId: "palette",
        operation: { type: "remove", index: 1 },
      },
    }).apply(noVisible);
    expect(noVisible.palettes[0]!.colors).toEqual([zero]);
  });

  test("SetPalette preserves indices by default and explicit complete remaps can erase", () => {
    const project = sample();
    addSharedSprite(project);
    createCommand({
      type: "SetPalette",
      params: {
        paletteId: "palette",
        colors: [zero, blue, red, cyan],
        name: "Imported",
      },
    }).apply(project);
    expect(indexedAscii(project)).toBe("RB.R\n.RB.");
    expect(project.palettes[0]!.name).toBe("Imported");
    createCommand({
      type: "SetPalette",
      params: {
        paletteId: "palette",
        colors: [zero, red],
        remap: [0, 0, 1, 1],
      },
    }).apply(project);
    expect(indexedAscii(project)).toBe(".R..\n..R.");
    expect([...project.sprites[1]!.cels[0]!.buffer.data]).toEqual([1, 0]);
    expect(project.sprites[0]!.cels[1]!.buffer).toBe(project.sprites[0]!.cels[0]!.buffer);
  });

  test("add, merge and stable hue sort retain labels and exact resolved colors through history", () => {
    const project = sample();
    const history = new History(project);
    const before = serializeProject(project);
    history.execute({
      type: "EditPalette",
      params: {
        paletteId: "palette",
        operation: { type: "add", color: { ...red, name: "Duplicate" } },
      },
    });
    history.execute(set(0, 4));
    history.execute({
      type: "EditPalette",
      params: {
        paletteId: "palette",
        operation: { type: "merge" },
      },
    });
    expect(indexedAscii(project)).toBe("RB.R\n.RB.");
    expect(project.palettes[0]!.colors[1]!.name).toBe("Red");
    history.execute({
      type: "EditPalette",
      params: {
        paletteId: "palette",
        operation: { type: "sort", by: "hue" },
      },
    });
    expect(project.palettes[0]!.colors).toEqual([zero, { ...red, name: "Red" }, cyan, blue]);
    expect(indexedAscii(project)).toBe("RC.R\n.RC.");
    for (let i = 0; i < 4; i++) history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  test("palette commands own imported arrays, remaps and operation colors before freezing", () => {
    const project = sample();
    const colors = [zero, { ...blue }, { ...red }];
    const remap = [0, 2, 1, 1];
    const command = createCommand({
      type: "SetPalette",
      params: { paletteId: "palette", colors, remap },
    });
    colors[1]!.r = 99;
    remap[1] = 0;
    command.apply(project);
    expect(indexedAscii(project)).toBe("BR.B\n.BR.");
    expect(project.palettes[0]!.colors).toEqual([zero, blue, red]);
    const color = { ...cyan };
    const replacement = createCommand({
      type: "EditPalette",
      params: {
        paletteId: "palette",
        operation: { type: "set", index: 1, color },
      },
    });
    color.r = 88;
    replacement.apply(project);
    expect(project.palettes[0]!.colors[1]).toEqual(cyan);
  });

  test("empty indexed content can use a transparent-only palette while used visible content cannot", () => {
    const project = sample();
    project.sprites[0]!.cels[0]!.buffer.data.fill(0);
    const patch = createCommand({
      type: "SetPalette",
      params: { paletteId: "palette", colors: [zero] },
    }).apply(project);
    expect(project.palettes[0]!.colors).toEqual([zero]);
    expect(indexedAscii(project)).toBe("....\n....");
    applyPatch(project, invertPatch(patch));
    project.palettes[0]!.colors = [zero, red];
    project.sprites[0]!.cels[0]!.buffer.data[0] = 1;
    const before = serializeProject(project);
    expect(() =>
      createCommand({
        type: "EditPalette",
        params: {
          paletteId: "palette",
          operation: { type: "remove", index: 1 },
        },
      }).apply(project),
    ).toThrow(/visible/);
    expect(serializeProject(project)).toBe(before);
  });

  test.each([
    { type: "SetPalette", params: { paletteId: "palette", colors: [zero], remap: [0, 0, 0] } },
    { type: "SetPalette", params: { paletteId: "palette", colors: [red, blue] } },
    { type: "SetPalette", params: { paletteId: "palette", colors: [zero] } },
    { type: "RemapPalette", params: { spriteId: "sprite", paletteId: "alternate", map: [0, 1] } },
    {
      type: "RemapPalette",
      params: { spriteId: "sprite", paletteId: "alternate", map: [1, 1, 2, 1] },
    },
    {
      type: "RemapPalette",
      params: { spriteId: "sprite", paletteId: "alternate", map: [0, 1, 3, 1] },
    },
    {
      type: "EditPalette",
      params: { paletteId: "palette", operation: { type: "set", index: 0, color: red } },
    },
  ])("rejects incomplete/transparency/graph-invalid palette changes atomically: %j", (input) => {
    const project = sample();
    const before = serializeProject(project);
    const buffer = project.sprites[0]!.cels[0]!.buffer;
    expect(() => createCommand(input).apply(project)).toThrow();
    expect(serializeProject(project)).toBe(before);
    expect(project.sprites[0]!.cels[0]!.buffer).toBe(buffer);
  });

  test("conversion processes owners once, restores links, honors requested palette and expands with current", () => {
    const project = sample("rgba");
    const history = new History(project);
    const before = serializeProject(project);
    history.execute({
      type: "ConvertColorMode",
      params: {
        spriteId: "sprite",
        colorMode: "indexed",
        paletteId: "alternate",
        dither: false,
      },
    });
    expect(indexedAscii(project)).toBe("BR.B\n.BR.");
    expect(project.sprites[0]!.paletteId).toBe("alternate");
    expect(project.sprites[0]!.cels[1]!.buffer).toBe(project.sprites[0]!.cels[0]!.buffer);
    history.execute(convert("rgba"));
    expect([...project.sprites[0]!.cels[0]!.buffer.data]).toEqual([
      255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0, 255, 0, 0,
      255, 255, 0, 0, 0, 0,
    ]);
    history.undo();
    history.undo();
    expect(serializeProject(project)).toBe(before);
    history.redo();
    history.redo();
    expect(serializeProject(project)).toBe(
      before.replace('"paletteId":"palette"', '"paletteId":"alternate"'),
    );
    projectSchema.parse(project);
  });

  test.each(["owner", "group", "link"])(
    "mode conversion and owner effects respect %s locks",
    (lock) => {
      const project = sample();
      project.sprites[0]!.layers.find((layer) => layer.id === lock)!.locked = true;
      const before = serializeProject(project);
      for (const input of [
        convert("rgba"),
        { type: "RemapPalette", params: { spriteId: "sprite", paletteId: "alternate" } },
        { type: "SetPalette", params: { paletteId: "palette", colors: [zero, blue, red, cyan] } },
        {
          type: "EditPalette",
          params: { paletteId: "palette", operation: { type: "reorder", order: [0, 2, 1, 3] } },
        },
        { type: "ReplaceColor", params: { target, from: 1, to: 2 } },
        { type: "AdjustColors", params: { target, operation: { type: "invert" } } },
      ]) {
        expect(() => createCommand(input).apply(project)).toThrow(/locked/);
        expect(serializeProject(project)).toBe(before);
      }
    },
  );

  test("ReplaceColor masks use addressed link offsets, preserve pixel identities and include exact hidden RGB", () => {
    const project = sample();
    const buffer = project.sprites[0]!.cels[0]!.buffer;
    const selection = serializeSelection(
      rectangleSelection(4, 2, { x: 1, y: 0, width: 1, height: 1 }),
    );
    const command = createCommand({
      type: "ReplaceColor",
      params: { target: linkTarget, from: 1, to: 2, selection },
    });
    const before = serializeProject(project);
    const patch = deserializeCommand(serializeCommand(command)).apply(project);
    expect(indexedAscii(project)).toBe("BB.R\n.RB.");
    expect(project.sprites[0]!.cels[0]!.buffer).toBe(buffer);
    expect(patch.changes).toMatchObject([
      { kind: "pixels", target, pixels: [{ index: 0, before: 1, after: 2 }] },
    ]);
    applyPatch(project, invertPatch(patch));
    expect(serializeProject(project)).toBe(before);
    const rgba = sample("rgba");
    rgba.sprites[0]!.cels[0]!.buffer.data.set([9, 8, 7, 0], 8);
    createCommand({ type: "ReplaceColor", params: { target, from: zero, to: cyan } }).apply(rgba);
    expect([...rgba.sprites[0]!.cels[0]!.buffer.data.slice(8, 12)]).toEqual([9, 8, 7, 0]);
    expect([...rgba.sprites[0]!.cels[0]!.buffer.data.slice(16, 20)]).toEqual([0, 255, 255, 255]);
  });

  test("empty selections do nothing; absent selection replaces the entire local cel", () => {
    const project = sample();
    const before = serializeProject(project);
    const selection = serializeSelection(
      rectangleSelection(4, 2, { x: 0, y: 0, width: 0, height: 0 }),
    );
    for (const input of [
      { type: "ReplaceColor", params: { target, from: 1, to: 2, selection } },
      { type: "AdjustColors", params: { target, operation: { type: "invert" }, selection } },
    ])
      expect(createCommand(input).apply(project).changes).toEqual([]);
    expect(serializeProject(project)).toBe(before);
    createCommand({ type: "ReplaceColor", params: { target, from: 1, to: 2 } }).apply(project);
    expect(indexedAscii(project)).toBe("BB.B\n.BB.");
  });

  test("AdjustColors expands indexed colors, uses an immutable-source effect and masks destination writes", () => {
    const project = sample();
    const buffer = project.sprites[0]!.cels[0]!.buffer;
    const selection = serializeSelection(
      rectangleSelection(4, 2, { x: 1, y: 0, width: 1, height: 2 }),
    );
    createCommand({
      type: "AdjustColors",
      params: {
        target: linkTarget,
        operation: { type: "invert" },
        selection,
      },
    }).apply(project);
    expect(indexedAscii(project)).toBe("CB.R\n.RB.");
    expect(project.sprites[0]!.cels[0]!.buffer).toBe(buffer);
    const rgba = sample("rgba");
    rgba.sprites[0]!.cels[0]!.buffer.data.fill(0);
    rgba.sprites[0]!.cels[0]!.buffer.data.set([255, 0, 0, 255], 0);
    createCommand({
      type: "AdjustColors",
      params: {
        target,
        operation: {
          type: "outline",
          placement: "outer",
          neighbors: 4,
          color: blue,
        },
      },
    }).apply(rgba);
    expect(toAscii(rgba.sprites[0]!.cels[0]!.buffer, { ".": zero, R: red, B: blue })).toBe(
      "RB..\nB...",
    );
  });

  test.each([
    {
      type: "EditPalette",
      params: { paletteId: "palette", operation: { type: "merge", extra: true } },
    },
    { type: "SetPalette", params: { paletteId: "palette", colors: [], extra: true } },
    { type: "ConvertColorMode", params: { spriteId: "sprite", colorMode: "indexed", dither: 1 } },
    { type: "RemapPalette", params: { spriteId: "sprite", paletteId: "palette", map: [0, 1.5] } },
    { type: "ReplaceColor", params: { target, from: 1, to: 2, selection: null } },
    {
      type: "AdjustColors",
      params: { target, operation: { type: "hsb", hue: 361, saturation: 0, brightness: 0 } },
    },
  ])("strict schemas reject malformed P6 descriptors: %j", (input) => {
    expect(() => createCommand(input)).toThrow();
  });
});

describe("mixed structural batches and transactions", () => {
  test("nested draw/conversion/draw batches use one net root patch with exact replay/inversion", () => {
    const project = sample();
    const before = serializeProject(project);
    const patch = createCommand({
      type: "Batch",
      params: {
        commands: [
          set(0, 2),
          { type: "Batch", params: { commands: [convert("rgba"), set(2, cyan)] } },
        ],
      },
    }).apply(project);
    expect(patch.changes).toHaveLength(1);
    expect(patch.changes[0]).toMatchObject({ kind: "value", path: [] });
    expect([...project.sprites[0]!.cels[0]!.buffer.data.slice(0, 16)]).toEqual([
      0, 0, 255, 255, 0, 0, 255, 255, 0, 255, 255, 255, 255, 0, 0, 255,
    ]);
    const after = serializeProject(project);
    const replay = deserializeProject(before);
    applyPatch(replay, JSON.parse(JSON.stringify(patch)));
    expect(digest(serializeProject(replay))).toBe(digest(after));
    applyPatch(project, invertPatch(patch));
    expect(serializeProject(project)).toBe(before);
    expect(() => applyPatch(replay, patch)).toThrow(/conflict/);
    expect(serializeProject(replay)).toBe(after);
  });

  test.each(["schema", "lock", "mode", "map"])(
    "late %s Batch failure preserves project, identities, pending and redo",
    (failure) => {
      const project = sample();
      addSharedSprite(project);
      const history = new History(project);
      history.execute(set(2));
      history.undo();
      history.begin("Pending");
      history.execute(set(0, 2));
      if (failure === "lock") project.sprites[1]!.layers[0]!.locked = true;
      const before = serializeProject(project);
      const buffer = project.sprites[0]!.cels[0]!.buffer;
      const memory = history.memoryUsageBytes;
      const bad =
        failure === "schema"
          ? { ...edit(), extra: true }
          : failure === "lock"
            ? edit()
            : failure === "mode"
              ? set(3, 1)
              : {
                  type: "RemapPalette",
                  params: { spriteId: "sprite", paletteId: "alternate", map: [0] },
                };
      expect(() =>
        history.execute({
          type: "Batch",
          params: { commands: [convert("rgba"), set(2, cyan), bad] },
        }),
      ).toThrow();
      expect(serializeProject(project)).toBe(before);
      expect(project.sprites[0]!.cels[0]!.buffer).toBe(buffer);
      expect([
        history.undoCount,
        history.redoCount,
        history.transactionLabel,
        history.memoryUsageBytes,
      ]).toEqual([0, 1, "Pending", memory]);
    },
  );

  test.each(["pixels-first", "structure-first"])(
    "%s transaction promotes to net root and preserves exact undo/redo",
    (order) => {
      const project = sample();
      const before = serializeProject(project);
      const history = new History(project);
      history.begin("Mixed");
      if (order === "pixels-first") history.execute(set(2));
      history.execute(convert("rgba"));
      history.execute(set(0, cyan));
      const after = serializeProject(project);
      const patch = history.commit();
      expect(patch.changes).toHaveLength(1);
      expect(patch.changes[0]).toMatchObject({ kind: "value", path: [] });
      expect(history.undoLabel).toBe("Mixed");
      history.undo();
      expect(digest(serializeProject(project))).toBe(digest(before));
      history.redo();
      expect(digest(serializeProject(project))).toBe(digest(after));
      expect(project.sprites[0]!.cels[1]!.buffer).toBe(project.sprites[0]!.cels[0]!.buffer);
    },
  );

  test("mixed rollback and net-empty commit preserve redo, labels and retained bytes", () => {
    const project = sample();
    const history = new History(project);
    history.execute(set(2));
    history.undo();
    const before = serializeProject(project);
    const memory = history.memoryUsageBytes;
    history.begin("Rollback");
    history.execute(set(0, 2));
    history.execute(convert("rgba"));
    history.execute(set(1, cyan));
    history.rollback();
    expect(serializeProject(project)).toBe(before);
    expect([history.undoCount, history.redoCount, history.memoryUsageBytes]).toEqual([
      0,
      1,
      memory,
    ]);
    history.begin("Net empty");
    history.execute(convert("rgba"));
    history.execute(convert("indexed"));
    expect(history.commit().changes).toEqual([]);
    expect(serializeProject(project)).toBe(before);
    expect([history.undoCount, history.redoCount, history.memoryUsageBytes]).toEqual([
      0,
      1,
      memory,
    ]);
    history.redo();
    expect(indexedAscii(project)).toBe("RBRR\n.RB.");
  });

  test("a canceled structural prefix still commits later pixels as one root transaction", () => {
    const project = sample();
    const before = serializeProject(project);
    const history = new History(project);
    history.begin("Round trip plus pixels");
    history.execute(convert("rgba"));
    history.execute(convert("indexed"));
    history.execute(set(2));
    const patch = history.commit();
    expect(patch.changes).toMatchObject([{ kind: "value", path: [] }]);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    history.redo();
    expect(indexedAscii(project)).toBe("RBRR\n.RB.");
  });

  test("returned structural patches cannot corrupt retained history; oversized roots retain nothing", () => {
    const project = sample();
    const before = serializeProject(project);
    const history = new History(project);
    const patch = history.execute(convert("rgba"));
    const change = patch.changes[0]!;
    if (
      change.kind !== "value" ||
      change.after === null ||
      typeof change.after !== "object" ||
      Array.isArray(change.after)
    )
      throw new Error("Expected root snapshot");
    change.after.name = "Caller mutation";
    history.undo();
    expect(serializeProject(project)).toBe(before);
    history.redo();
    expect(project.name).toBe("Untitled Project");
    const tiny = new History(project, { memoryBudgetBytes: 1 });
    tiny.begin("Oversized structural group");
    tiny.execute(convert("indexed"));
    tiny.execute(set(2));
    tiny.commit();
    expect([tiny.undoCount, tiny.redoCount, tiny.memoryUsageBytes]).toEqual([0, 0, 0]);
    expect(indexedAscii(project)).toBe("RBRR\n.RB.");
  });

  test("pending structural old-value conflicts reject execute/commit/rollback without losing recovery", () => {
    const project = sample();
    const history = new History(project);
    history.begin("Conflict");
    history.execute(convert("rgba"));
    project.name = "External mutation";
    const before = serializeProject(project);
    for (const action of [
      () => history.execute(set(0, cyan)),
      () => history.commit(),
      () => history.rollback(),
    ]) {
      expect(action).toThrow(/conflict/);
      expect(serializeProject(project)).toBe(before);
      expect(history.transactionLabel).toBe("Conflict");
    }
    project.name = "Untitled Project";
    history.rollback();
    expect(indexedAscii(project)).toBe("RB.R\n.RB.");
  });

  test("raw root undo refuses a subsequently locked shared palette recolor", () => {
    const project = sample();
    const history = new History(project);
    history.execute(edit());
    project.sprites[0]!.layers[0]!.locked = true;
    const before = serializeProject(project);
    expect(() => history.undo()).toThrow();
    expect(serializeProject(project)).toBe(before);
    expect(history.undoCount).toBe(1);
  });
});
