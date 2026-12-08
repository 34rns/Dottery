/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the referenced records. */
import { describe, expect, it } from "vitest";
import { History } from "../commands/index.js";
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
import type { PixelBuffer, Project } from "../model/schemas.js";
import { serializeProject } from "../model/serialization.js";
import { fromAscii, toAscii } from "../raster/ascii.js";
import { createSelection, rectangleSelection, serializeSelection } from "../selection/index.js";
import { buildPaintHelper, checkJaggies, type PaintOperation, paintSchemas } from "./paint.js";

const clear = { r: 0, g: 0, b: 0, a: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 255 };
const dark = { r: 0, g: 0, b: 0, a: 255 };
const middle = { r: 128, g: 128, b: 128, a: 255 };
const light = { r: 255, g: 255, b: 255, a: 255 };
const legend = { ".": clear, R: red, B: blue, D: dark, M: middle, L: light };
const indices = { ".": 0, R: 1, B: 2, D: 3, M: 4, L: 5, X: 6 };
const target = { spriteId: "sprite", layerId: "image", frameIndex: 0 };

function fixture(buffer: PixelBuffer): Project {
  return createProject({
    id: "project",
    createdAt: "2026-12-08T00:00:00.000Z",
    palettes: [
      createPalette({
        id: "palette",
        colors: [clear, { ...red, name: "Red" }, blue, dark, middle, light, red],
      }),
    ],
    sprites: [
      createSprite({
        id: "sprite",
        width: buffer.width,
        height: buffer.height,
        paletteId: "palette",
        colorMode: buffer.colorMode,
        layers: [createLayer({ id: "image" })],
        cels: [createCel({ layerId: "image", frameIndex: 0, x: -4, y: 3, buffer })],
      }),
    ],
  });
}
function sample(text: string, mode: "rgba" | "indexed" = "rgba"): Project {
  return fixture(fromAscii(text, mode === "rgba" ? legend : indices, mode));
}
const bufferOf = (project: Project) => project.sprites[0]!.cels[0]!.buffer;
const ascii = (project: Project) =>
  toAscii(bufferOf(project), bufferOf(project).colorMode === "rgba" ? legend : indices);

function roundtrip(project: Project, operation: PaintOperation, expected: string): void {
  const before = serializeProject(project);
  const edit = buildPaintHelper(project, target, operation);
  expect(serializeProject(project)).toBe(before);
  expect(buildPaintHelper(project, target, operation)).toEqual(edit);
  const history = new History(project);
  history.execute(edit.command);
  expect(ascii(project)).toBe(expected);
  expect(history.undoCount).toBe(1);
  const after = serializeProject(project);
  history.undo();
  expect(serializeProject(project)).toBe(before);
  history.redo();
  expect(serializeProject(project)).toBe(after);
}

describe("paint helper literal goldens and one-step History", () => {
  it.each([
    ["inner", 4, ".....\n.BBB.\n.BRB.\n.BBB.\n....."],
    ["outer", 4, ".BBB.\nBRRRB\nBRRRB\nBRRRB\n.BBB."],
    ["both", 8, "BBBBB\nBBBBB\nBBRBB\nBBBBB\nBBBBB"],
  ] as const)("outlines %s with %i neighbors", (mode, neighbors, expected) => {
    roundtrip(
      sample(".....\n.RRR.\n.RRR.\n.RRR.\n....."),
      {
        type: "outline",
        mode,
        neighbors,
        color: blue,
      },
      expected,
    );
  });

  it("keeps duplicate palette indices during indexed outlining", () => {
    roundtrip(
      sample("...\n.X.\n...", "indexed"),
      {
        type: "outline",
        color: 2,
      },
      ".B.\nBXB\n.B.",
    );
  });

  it.each([
    ["top", "LLL\nMMM\nDDD"],
    ["top-left", "LLM\nLMM\nMMD"],
    ["left", "LMD\nLMD\nLMD"],
    ["bottom", "DDD\nMMM\nLLL"],
    ["bottom-right", "DMM\nMML\nMLL"],
    ["right", "DML\nDML\nDML"],
    ["top-right", "MLL\nMML\nDMM"],
    ["bottom-left", "MMD\nLMM\nLLM"],
  ] as const)("shades from %s with exact ramp endpoints", (direction, expected) => {
    roundtrip(
      sample("RRR\nRRR\nRRR"),
      {
        type: "shade_from_light",
        direction,
        ramp: [dark, middle, light],
      },
      expected,
    );
  });

  it("uses region-normalized projection and writes only selected cel-local pixels", () => {
    const project = sample("RRRRR\nRRRRR\nRRRRR");
    roundtrip(
      project,
      {
        type: "shade_from_light",
        direction: "right",
        ramp: [dark, middle, light],
        region: { x: 1, y: 0, width: 3, height: 3 },
        selection: serializeSelection(
          rectangleSelection(5, 3, { x: 0, y: 1, width: 5, height: 1 }),
        ),
      },
      "RRRRR\nRDMLR\nRRRRR",
    );
  });

  it.each(["rgba", "indexed"] as const)("maps %s luminance to the ordered ramp", (mode) => {
    roundtrip(
      sample("DML.RB", mode),
      {
        type: "apply_ramp",
        rampColors: mode === "rgba" ? [blue, red, light] : [2, 6, 5],
      },
      mode === "rgba" ? "BRL.RB" : "BXL.XB",
    );
  });

  it("preserves hidden RGB and transparent source in both shading operations", () => {
    for (const operation of [
      { type: "shade_from_light", direction: "right", ramp: [blue, light] },
      { type: "apply_ramp", rampColors: [blue, light] },
    ] as const) {
      const project = fixture(
        createRgbaBuffer(2, 1, new Uint8ClampedArray([7, 8, 9, 0, 255, 255, 255, 1])),
      );
      const before = serializeProject(project);
      const edit = buildPaintHelper(project, target, operation);
      expect(serializeProject(project)).toBe(before);
      const history = new History(project);
      history.execute(edit.command);
      expect([...bufferOf(project).data]).toEqual([7, 8, 9, 0, 255, 255, 255, 255]);
      history.undo();
      expect(serializeProject(project)).toBe(before);
    }
  });

  it.each([
    ["checker", "BRBR\nRBRB\nBRBR\nRBRB"],
    ["bayer2", "BRBR\nRBRB\nBRBR\nRBRB"],
    ["bayer4", "BRBR\nRBRB\nBRBR\nRBRB"],
    ["bayer8", "BRBR\nRBRB\nBRBR\nRBRB"],
  ] as const)("fills transparent pixels with the %s raster pattern", (pattern, expected) => {
    roundtrip(
      sample("....\n....\n....\n...."),
      {
        type: "dither_region",
        pattern,
        colors: [red, blue],
      },
      expected,
    );
  });

  it("anchors dither to cel coordinates with colors[0] base and colors[1] coverage", () => {
    roundtrip(
      sample(".....\n.....", "indexed"),
      {
        type: "dither_region",
        pattern: "checker",
        colors: [1, 2],
        region: { x: 1, y: 0, width: 3, height: 2 },
      },
      ".RBR.\n.BRB.",
    );
    roundtrip(
      sample("...", "indexed"),
      {
        type: "dither_region",
        pattern: "bayer8",
        colors: [1, 2],
        coverage: 0,
      },
      "RRR",
    );
    roundtrip(
      sample("...", "indexed"),
      {
        type: "dither_region",
        pattern: "bayer8",
        colors: [1, 2],
        coverage: 1,
      },
      "BBB",
    );
  });

  it.each([
    ["bayer2", "RRRRRRRR\nRRRRRRRR\nRRRRRRRR\nRRRRRRRR\nRRRRRRRR\nRRRRRRRR\nRRRRRRRR\nRRRRRRRR"],
    ["bayer4", "BRRRBRRR\nRRRRRRRR\nRRRRRRRR\nRRRRRRRR\nBRRRBRRR\nRRRRRRRR\nRRRRRRRR\nRRRRRRRR"],
    ["bayer8", "BRRRRRRR\nRRRRRRRR\nRRRRRRRR\nRRRRRRRR\nRRRRBRRR\nRRRRRRRR\nRRRRRRRR\nRRRRRRRR"],
  ] as const)("distinguishes %s ranks at exact coverage thresholds", (pattern, expected) => {
    roundtrip(
      sample(
        "........\n........\n........\n........\n........\n........\n........\n........",
        "indexed",
      ),
      {
        type: "dither_region",
        pattern,
        colors: [1, 2],
        coverage: 1 / 32,
      },
      expected,
    );
  });

  it.each([
    ["x", "R.B\nLMD"],
    ["y", "DML\nB.R"],
  ] as const)("mirrors region along %s from an owned source", (axis, expected) => {
    roundtrip(sample("B.R\nDML"), { type: "mirror_region", axis }, expected);
  });

  it("protects unselected mirror destinations without masking reads", () => {
    roundtrip(
      sample("RBDML", "indexed"),
      {
        type: "mirror_region",
        axis: "x",
        region: { x: 1, y: 0, width: 3, height: 1 },
        selection: serializeSelection(
          rectangleSelection(5, 1, { x: 1, y: 0, width: 1, height: 1 }),
        ),
      },
      "RMDML",
    );
  });

  it("recolors exact hidden RGBA bytes without conflating transparent colors", () => {
    const project = fixture(
      createRgbaBuffer(3, 1, new Uint8ClampedArray([7, 8, 9, 0, 0, 0, 0, 0, 7, 8, 9, 1])),
    );
    const before = serializeProject(project);
    const edit = buildPaintHelper(project, target, {
      type: "recolor",
      from: { r: 7, g: 8, b: 9, a: 0 },
      to: blue,
    });
    expect(serializeProject(project)).toBe(before);
    const history = new History(project);
    history.execute(edit.command);
    expect([...bufferOf(project).data]).toEqual([0, 0, 255, 255, 0, 0, 0, 0, 7, 8, 9, 1]);
    expect(history.undoCount).toBe(1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  it("recolors exact indices without changing equal-color entries", () => {
    roundtrip(sample("RXR", "indexed"), { type: "recolor", from: 1, to: 2 }, "BXB");
  });

  it.each([
    [4, "....\n.R..\n.RR."],
    [8, "R...\n.R..\n.RR."],
  ] as const)("cleans only source orphans with %i neighbors", (neighbors, expected) => {
    roundtrip(
      sample("R..R\n.R..\n.RR.", "indexed"),
      { type: "clean_orphans", neighbors },
      expected,
    );
  });

  it("reads neighbors outside the region and selection to avoid false edges/orphans", () => {
    for (const operation of [
      { type: "outline", color: blue, mode: "inner" },
      { type: "clean_orphans" },
    ] as const) {
      const project = sample("RRR\nRRR\nRRR");
      const before = serializeProject(project);
      const history = new History(project);
      history.execute(
        buildPaintHelper(project, target, {
          ...operation,
          region: { x: 1, y: 1, width: 1, height: 1 },
          selection: serializeSelection(
            rectangleSelection(3, 3, { x: 1, y: 1, width: 1, height: 1 }),
          ),
        }).command,
      );
      expect(serializeProject(project)).toBe(before);
      expect(history.undoCount).toBe(0);
    }
  });

  it("leaves empty selections and zero-area regions as no-ops", () => {
    for (const restriction of [
      { selection: serializeSelection(createSelection(3, 1)) },
      { region: { x: 3, y: 1, width: 0, height: 0 } },
    ]) {
      const project = sample("RRR");
      const before = serializeProject(project);
      const history = new History(project);
      history.execute(
        buildPaintHelper(project, target, { type: "recolor", from: red, to: blue, ...restriction })
          .command,
      );
      expect(serializeProject(project)).toBe(before);
      expect(history.undoCount).toBe(0);
    }
  });

  it("treats an empty selection on a large cel as a no-op within the work budget", () => {
    const project = fixture(createIndexedBuffer(2048, 2048));
    const history = new History(project);
    history.execute(
      buildPaintHelper(project, target, {
        type: "outline",
        color: 1,
        neighbors: 8,
        selection: serializeSelection(createSelection(2048, 2048)),
      }).command,
    );
    expect(history.undoCount).toBe(0);
    expect(bufferOf(project).data.every((value) => value === 0)).toBe(true);
  });

  it("copies exact indexed shade ramp entries with duplicate palette colors", () => {
    roundtrip(
      sample("RR.RR", "indexed"),
      {
        type: "shade_from_light",
        direction: "right",
        ramp: [2, 6, 5],
      },
      "BX.LL",
    );
  });

  it("clears only orphan bytes and preserves all other RGBA alpha and hidden RGB", () => {
    const project = fixture(
      createRgbaBuffer(
        5,
        1,
        new Uint8ClampedArray([
          8, 9, 10, 1, 77, 66, 55, 0, 0, 0, 255, 1, 0, 0, 255, 2, 33, 22, 11, 0,
        ]),
      ),
    );
    const before = serializeProject(project);
    const history = new History(project);
    history.execute(buildPaintHelper(project, target, { type: "clean_orphans" }).command);
    expect([...bufferOf(project).data]).toEqual([
      0, 0, 0, 0, 77, 66, 55, 0, 0, 0, 255, 1, 0, 0, 255, 2, 33, 22, 11, 0,
    ]);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  it("creates a missing cel through one command-backed undo step", () => {
    const project = sample("...");
    project.sprites[0]!.cels = [];
    const before = serializeProject(project);
    const edit = buildPaintHelper(project, target, {
      type: "dither_region",
      pattern: "checker",
      colors: [red, blue],
    });
    expect(serializeProject(project)).toBe(before);
    const history = new History(project);
    history.execute(edit.command);
    expect(ascii(project)).toBe("BRB");
    expect(history.undoCount).toBe(1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  it("edits shared linked ownership and lets History enforce locks", () => {
    const project = sample("RX", "indexed");
    const sprite = project.sprites[0]!;
    sprite.frames.push(createFrame({ index: 1 }));
    sprite.layers.push(createLayer({ id: "link" }));
    sprite.cels.push(
      createLinkedCel(sprite.cels[0]!, { layerId: "link", frameIndex: 1, x: 20, y: -2 }),
    );
    const linkedTarget = { ...target, layerId: "link", frameIndex: 1 };
    const before = serializeProject(project);
    const edit = buildPaintHelper(project, linkedTarget, { type: "recolor", from: 1, to: 2 });
    const history = new History(project);
    history.execute(edit.command);
    expect([...sprite.cels[0]!.buffer.data]).toEqual([2, 6]);
    expect(sprite.cels[1]!.buffer.data).toBe(sprite.cels[0]!.buffer.data);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    sprite.layers[1]!.locked = true;
    const locked = serializeProject(project);
    expect(() =>
      history.execute(
        buildPaintHelper(project, target, { type: "recolor", from: 1, to: 2 }).command,
      ),
    ).toThrow(/locked/i);
    expect(serializeProject(project)).toBe(locked);
  });
});

describe("paint input and resource boundaries", () => {
  it.each([
    null,
    [],
    true,
    "recolor",
    { type: "nope" },
    { type: "mirror_region", axis: "z" },
    { type: "clean_orphans", neighbors: 6 },
    { type: "outline", color: red, extra: true },
    { type: "outline", color: { ...red, name: "Red" } },
    { type: "outline", color: { ...red, a: 256 } },
    { type: "outline", color: 1 },
    { type: "shade_from_light", direction: "top", ramp: [red] },
    { type: "shade_from_light", direction: "top", ramp: Array.from({ length: 33 }, () => red) },
    { type: "shade_from_light", direction: "up", ramp: [red, blue] },
    { type: "apply_ramp", rampColors: [red, 1] },
    { type: "dither_region", pattern: "noise", colors: [red, blue] },
    { type: "dither_region", pattern: "checker", colors: [red, blue, red] },
    { type: "dither_region", pattern: "checker", colors: [red, blue], coverage: 1.1 },
    { type: "dither_region", pattern: "checker", colors: [red, blue], coverage: Number.NaN },
    { type: "recolor", from: red, to: blue, region: { x: -1, y: 0, width: 1, height: 1 } },
    { type: "recolor", from: red, to: blue, region: { x: 0.5, y: 0, width: 1, height: 1 } },
    { type: "recolor", from: red, to: blue, region: { x: 0, y: 0, width: 4, height: 1 } },
    { type: "recolor", from: red, to: blue, region: { x: 0, y: 0, width: -1, height: 1 } },
    {
      type: "recolor",
      from: red,
      to: blue,
      selection: { width: 3, height: 1, encoding: "base64", data: "/w==" },
    },
    { type: "recolor", from: red, to: blue, selection: serializeSelection(createSelection(2, 1)) },
  ])("rejects malformed operation %# without writing source", (operation) => {
    const project = sample("RRR");
    const before = serializeProject(project);
    expect(() => buildPaintHelper(project, target, operation)).toThrow();
    expect(serializeProject(project)).toBe(before);
  });

  it("rejects inherited values, symbols and accessors without invoking getters", () => {
    const project = sample("R");
    let reads = 0;
    const operation = {
      type: "recolor",
      from: red,
      get to() {
        reads++;
        return blue;
      },
    };
    expect(() => buildPaintHelper(project, target, operation)).toThrow();
    expect(reads).toBe(0);
    expect(() =>
      buildPaintHelper(project, target, Object.create({ type: "clean_orphans" })),
    ).toThrow();
    expect(() =>
      buildPaintHelper(project, target, { type: "clean_orphans", [Symbol("extra")]: true }),
    ).toThrow();
  });

  it("exports strict per-operation schemas for parent MCP composition", () => {
    expect(paintSchemas.outline.shape.type.parse("outline")).toBe("outline");
    expect(
      paintSchemas.clean_orphans.safeParse({ type: "clean_orphans", extra: true }).success,
    ).toBe(false);
  });

  it("rejects nonexisting indexed colors even when the selection is empty", () => {
    const project = sample("R", "indexed");
    for (const color of [red, -1, 7, 256, 1.5]) {
      expect(() =>
        buildPaintHelper(project, target, {
          type: "outline",
          color,
          selection: serializeSelection(createSelection(1, 1)),
        }),
      ).toThrow();
    }
  });

  it("rejects stale layer/frame/sprite and extra target fields", () => {
    const project = sample("R");
    for (const invalid of [
      { ...target, spriteId: "gone" },
      { ...target, layerId: "gone" },
      { ...target, frameIndex: 1 },
      { ...target, frameIndex: 0.5 },
      { ...target, extra: 1 },
    ])
      expect(() => buildPaintHelper(project, invalid, { type: "clean_orphans" })).toThrow();
  });

  it("rejects more than 65536 net output pixels before any live writes", () => {
    const project = fixture(createIndexedBuffer(257, 256));
    const before = serializeProject(project);
    expect(() =>
      buildPaintHelper(project, target, {
        type: "dither_region",
        pattern: "checker",
        colors: [1, 2],
      }),
    ).toThrow(/65536|65,536/);
    expect(serializeProject(project)).toBe(before);
  });

  it("rejects excessive neighborhood work before scanning a huge image", () => {
    const project = fixture(createIndexedBuffer(2048, 2048));
    expect(() =>
      buildPaintHelper(project, target, { type: "outline", color: 1, neighbors: 8 }),
    ).toThrow(/16777216|16,777,216/);
  });
});

describe("read-only jaggies heuristic", () => {
  it("reports inconsistent successive thin stair runs in row-major order", () => {
    const project = sample("RRR....\n...R...\n....RRR");
    const before = serializeProject(project);
    expect(checkJaggies(project, target)).toEqual({
      count: 2,
      points: [
        { x: 3, y: 1 },
        { x: 4, y: 2 },
      ],
      truncated: false,
    });
    expect(checkJaggies(project, target, 1)).toEqual({
      count: 2,
      points: [{ x: 3, y: 1 }],
      truncated: true,
    });
    expect(checkJaggies(project, target, 0)).toEqual({ count: 2, points: [], truncated: true });
    expect(serializeProject(project)).toBe(before);
  });

  it.each([
    "RR....\n..RR..\n....RR",
    "RRRRR\nRRRRR\nRRRRR\nRRRRR\nRRRRR",
    "RRRRR\nR...R\nR...R\nR...R\nRRRRR",
    "....\n....\n....",
  ])("does not flag regular stairs or rectangle interiors: %s", (text) => {
    expect(checkJaggies(sample(text), target)).toEqual({ count: 0, points: [], truncated: false });
  });

  it("supports indexed outlines and vertical runs", () => {
    expect(checkJaggies(sample("R..\nR..\nR..\n.R.\n..R\n..R\n..R", "indexed"), target)).toEqual({
      count: 2,
      points: [
        { x: 1, y: 3 },
        { x: 2, y: 4 },
      ],
      truncated: false,
    });
  });

  it("can inspect locked artwork but rejects invalid limits and missing cels", () => {
    const project = sample("R");
    project.sprites[0]!.layers[0]!.locked = true;
    expect(checkJaggies(project, target).count).toBe(0);
    for (const limit of [-1, 0.5, 4097, Number.NaN])
      expect(() => checkJaggies(project, target, limit)).toThrow();
    project.sprites[0]!.cels = [];
    expect(() => checkJaggies(project, target)).toThrow();
  });

  it("caps default report output at 4096 points while counting every defect", () => {
    const rows = ["RRR.....", "...R....", "....RRR.", "........"].map((row) => row.repeat(32));
    const project = sample(Array.from({ length: 65 }, () => rows.join("\n")).join("\n"), "indexed");
    const report = checkJaggies(project, target);
    expect(report.count).toBe(4160);
    expect(report.points).toHaveLength(4096);
    expect(report.points[0]).toEqual({ x: 3, y: 1 });
    expect(report.points.at(-1)).toEqual({ x: 252, y: 254 });
    expect(report.truncated).toBe(true);
  });
});
