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
} from "./model/factories.js";
import type { Project, RGBA, Sprite, StyleBible } from "./model/schemas.js";
import { serializeProject } from "./model/serialization.js";
import { checkStyle } from "./style.js";

const gray = (value: number): RGBA => ({ r: value, g: value, b: value, a: 255 });
const black = gray(0);
const dark = gray(40);
const mid = gray(104);
const light = gray(200);
const plum = { r: 32, g: 12, b: 52, a: 255 };
const faintDark = { ...dark, a: 128 };
const transparent = { r: 251, g: 17, b: 43, a: 0 };
const swatches: Record<string, RGBA> = {
  ".": transparent,
  B: black,
  D: dark,
  M: mid,
  L: light,
  P: plum,
  d: faintDark,
  b: { ...black, a: 128 },
  X: { ...dark, r: 41 },
};

function pixels(rows: readonly string[]) {
  const data = rows.flatMap((row) =>
    [...row].flatMap((symbol) => {
      const color = swatches[symbol];
      if (!color) throw new Error(`Unknown fixture pixel ${symbol}`);
      return [color.r, color.g, color.b, color.a];
    }),
  );
  return createRgbaBuffer(rows[0]?.length ?? 0, rows.length, Uint8ClampedArray.from(data));
}

function fixture(drawings: readonly (readonly string[])[], options: Partial<Sprite> = {}): Project {
  return createProject({
    id: "project",
    palettes: [createPalette({ id: "palette", colors: [transparent, dark, light] })],
    sprites: [
      createSprite({
        id: "sprite",
        paletteId: "palette",
        width: drawings[0]?.[0]?.length ?? 1,
        height: drawings[0]?.length ?? 1,
        layers: [createLayer({ id: "ink" })],
        frames: drawings.map((_rows, index) => createFrame({ index })),
        cels: drawings.map((rows, frameIndex) =>
          createCel({ layerId: "ink", frameIndex, buffer: pixels(rows) }),
        ),
        ...options,
      }),
    ],
  });
}

function bible(rules: Partial<StyleBible> = {}): StyleBible {
  return { id: "bible", name: "Test style", palette: [black, dark, mid, light, plum], ...rules };
}

describe("style analysis", () => {
  test("clean artwork passes all configured checks without mutating the project", () => {
    const project = fixture([["BBBB", "BLLB", "BDDB", "BBBB"]]);
    const before = serializeProject(project);
    const report = checkStyle(
      project,
      "sprite",
      bible({
        outlineRule: "black",
        lightDirection: "top",
        ramps: [[dark, mid, light]],
        shadingLevels: 2,
        clusterRules: { minPixels: 2 },
        maxClustersPer100Pixels: 25,
      }),
    );
    expect(report).toMatchObject({
      violations: [],
      totalViolations: 0,
      truncated: false,
      framesInspected: [0],
      unevaluated: {},
    });
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
    expect(serializeProject(project)).toBe(before);
  });

  test("palette membership compares exact visible RGBA, including alpha", () => {
    const report = checkStyle(fixture([[".DXd"]]), "sprite", bible());
    expect(report.violations).toMatchObject([
      { rule: "palette", frame: 0, x: 2, y: 0 },
      { rule: "palette", frame: 0, x: 3, y: 0 },
    ]);
    expect(report.counts.palette).toBe(2);
  });

  test("uses exact blended and clipped sprite-space pixels and excludes hidden and guide layers", () => {
    const project = fixture([["."]], {
      width: 4,
      height: 3,
      layers: [
        createLayer({ id: "ink", opacity: 128 }),
        createLayer({ id: "guide", isGuide: true }),
        createLayer({ id: "guide-group", type: "group", isGuide: true }),
        createLayer({ id: "guide-child", parentId: "guide-group" }),
        createLayer({ id: "hidden", visible: false }),
      ],
      cels: [
        createCel({ layerId: "ink", frameIndex: 0, x: -1, y: 1, buffer: pixels(["XD.X"]) }),
        createCel({ layerId: "guide", frameIndex: 0, x: 1, buffer: pixels(["X"]) }),
        createCel({ layerId: "guide-child", frameIndex: 0, x: 2, buffer: pixels(["X"]) }),
        createCel({ layerId: "hidden", frameIndex: 0, x: 3, buffer: pixels(["X"]) }),
      ],
    });
    const report = checkStyle(project, "sprite", bible({ palette: [faintDark] }));
    expect(report.violations).toMatchObject([{ rule: "palette", frame: 0, x: 2, y: 1 }]);
  });

  test("resolves indexed links from excluded owners and includes tilemap artwork", () => {
    const guideCel = createCel({
      layerId: "guide",
      frameIndex: 0,
      buffer: createIndexedBuffer(1, 1, Uint8Array.of(1)),
    });
    const project = fixture([["."]], {
      width: 3,
      colorMode: "indexed",
      layers: [
        createLayer({ id: "guide", isGuide: true }),
        createLayer({ id: "ink" }),
        createLayer({ id: "tiles", type: "tilemap" }),
      ],
      cels: [guideCel, createLinkedCel(guideCel, { layerId: "ink", frameIndex: 0, x: 1 })],
      tilemaps: [
        {
          layerId: "tiles",
          tileWidth: 1,
          tileHeight: 1,
          columns: 3,
          rows: 1,
          tiles: [createIndexedBuffer(1, 1, Uint8Array.of(2))],
          cells: [null, null, { tileIndex: 0, flipX: false, flipY: false, rotate90: false }],
        },
      ],
    });
    const report = checkStyle(project, "sprite", bible({ palette: [light] }));
    expect(report.violations).toMatchObject([{ rule: "palette", frame: 0, x: 1, y: 0 }]);
    expect(checkStyle(project, "sprite", bible({ palette: [dark] })).violations).toMatchObject([
      { rule: "palette", frame: 0, x: 2, y: 0 },
    ]);
  });

  test("black outlines cover the canvas edge and cardinal neighbors of transparent holes", () => {
    const project = fixture([["BbBBB", "BDDBB", "BD.DB", "BBDDB", "BBBBB"]]);
    const report = checkStyle(
      project,
      "sprite",
      bible({ outlineRule: "black", palette: [black, dark, { ...black, a: 128 }] }),
    );
    expect(report.violations).toMatchObject([
      { rule: "outline", x: 1, y: 0 },
      { rule: "outline", x: 2, y: 1 },
      { rule: "outline", x: 1, y: 2 },
      { rule: "outline", x: 3, y: 2 },
      { rule: "outline", x: 2, y: 3 },
    ]);
  });

  test("colored outlines accept only the declared boundary swatches", () => {
    const project = fixture([["PBP", "PDP", "PPP"]]);
    const report = checkStyle(
      project,
      "sprite",
      bible({ outlineRule: "colored", outlineColors: [plum] }),
    );
    expect(report.violations).toMatchObject([{ rule: "outline", x: 1, y: 0 }]);
  });

  test("none only flags a declared boundary color and does not guess from black or interior usage", () => {
    const project = fixture([["BDP", "DPD", "DDD"]]);
    expect(checkStyle(project, "sprite", bible({ outlineRule: "none" }))).toMatchObject({
      violations: [],
      unevaluated: { outline: expect.stringMatching(/outline colors/i) },
    });
    expect(
      checkStyle(project, "sprite", bible({ outlineRule: "none", outlineColors: [plum] }))
        .violations,
    ).toMatchObject([{ rule: "outline", x: 2, y: 0 }]);
  });

  test("selective outlines permit gaps and a one-pixel retreat from the silhouette", () => {
    const project = fixture([["PDDDD", "DPDDD", "DDPDD", "DDDDD", "DDDDD"]]);
    const report = checkStyle(
      project,
      "sprite",
      bible({ outlineRule: "selective", outlineColors: [plum] }),
    );
    expect(report.violations).toMatchObject([{ rule: "outline", x: 2, y: 2 }]);
    expect(report.rationale.outline).toContain("one pixel");
  });

  test.each([
    ["top", 1, 0],
    ["top-right", 2, 0],
    ["right", 2, 1],
    ["bottom-right", 2, 2],
    ["bottom", 1, 2],
    ["bottom-left", 0, 2],
    ["left", 0, 1],
    ["top-left", 0, 0],
  ] as const)("flags a darker same-ramp pixel on the %s light-facing side", (direction, x, y) => {
    const rows = ["...", ".L.", "..."].map((row, rowIndex) =>
      rowIndex === y ? `${row.slice(0, x)}D${row.slice(x + 1)}` : row,
    );
    const report = checkStyle(
      fixture([rows]),
      "sprite",
      bible({ lightDirection: direction, ramps: [[dark, light]] }),
    );
    expect(report.violations).toMatchObject([{ rule: "lightDirection", x, y }]);
  });

  test("lighting does not wrap at rows or compare colors from different ramps", () => {
    const project = fixture([["MDD", "L.D"]]);
    expect(
      checkStyle(
        project,
        "sprite",
        bible({
          lightDirection: "right",
          ramps: [
            [black, dark],
            [mid, light],
          ],
        }),
      ).violations,
    ).toEqual([]);
    expect(
      checkStyle(
        fixture([["..L", "D.."]]),
        "sprite",
        bible({ lightDirection: "right", ramps: [[dark, light]] }),
      ).violations,
    ).toEqual([]);
  });

  test("shading counts distinct visible shades separately by ramp and frame", () => {
    const project = fixture([["BBDD"], ["LMLM"], ["DDML"], ["LLML"]]);
    const report = checkStyle(
      project,
      "sprite",
      bible({ ramps: [[black, dark, mid, light]], shadingLevels: 2 }),
    );
    expect(report.violations).toMatchObject([{ rule: "shadingLevels", frame: 2, x: 3, y: 0 }]);
    expect(
      checkStyle(
        fixture([["BDML"]]),
        "sprite",
        bible({
          ramps: [
            [black, dark],
            [mid, light],
          ],
          shadingLevels: 2,
        }),
      ).violations,
    ).toEqual([]);
  });

  test("distinguishes missing ramp samples from passing lighting and shading", () => {
    const rules = bible({ lightDirection: "right", shadingLevels: 2, ramps: [[dark, light]] });
    const project = fixture([["PP"], ["DD"], ["DL"]]);
    expect(checkStyle(project, "sprite", rules, 0).unevaluated).toEqual({
      lightDirection: expect.stringMatching(/adjacent.*same ramp/i),
      shadingLevels: expect.stringMatching(/visible.*ramp/i),
    });
    expect(checkStyle(project, "sprite", rules, 1).unevaluated).toEqual({
      lightDirection: expect.stringMatching(/different shades/i),
    });
    expect(checkStyle(project, "sprite", rules).unevaluated).toEqual({});
  });

  test("reports every configured rule with no sample when all inspected pixels are transparent", () => {
    const report = checkStyle(
      fixture([[".."]]),
      "sprite",
      bible({ outlineRule: "black", clusterRules: { minPixels: 2 }, maxClustersPer100Pixels: 50 }),
    );
    expect(report.violations).toEqual([]);
    expect(report.unevaluated).toEqual({
      palette: expect.stringMatching(/visible/i),
      outline: expect.stringMatching(/visible/i),
      clusterSize: expect.stringMatching(/visible/i),
      detailDensity: expect.stringMatching(/visible/i),
    });
  });

  test("default four-connectivity reports diagonal clusters and density at occupied pixels", () => {
    const project = fixture([
      ["....", ".D..", "..D.", "...."],
      ["....", "....", "....", "...."],
    ]);
    const rules = { minPixels: 2 };
    const report = checkStyle(
      project,
      "sprite",
      bible({ clusterRules: rules, maxClustersPer100Pixels: 50 }),
    );
    expect(report.violations).toMatchObject([
      { rule: "clusterSize", frame: 0, x: 1, y: 1 },
      { rule: "clusterSize", frame: 0, x: 2, y: 2 },
      { rule: "detailDensity", frame: 0, x: 1, y: 1 },
    ]);
    expect(
      checkStyle(
        project,
        "sprite",
        bible({ clusterRules: { ...rules, connectivity: 8 }, maxClustersPer100Pixels: 50 }),
      ).violations,
    ).toEqual([]);
  });

  test("same-color components distinguish visible pixels with different alpha", () => {
    const report = checkStyle(
      fixture([["Dd"]]),
      "sprite",
      bible({ palette: [dark, faintDark], clusterRules: { minPixels: 2 } }),
    );
    expect(report.violations).toMatchObject([
      { rule: "clusterSize", x: 0, y: 0 },
      { rule: "clusterSize", x: 1, y: 0 },
    ]);
  });

  test("caps detail without using the cap as the total and keeps deterministic frame and scan order", () => {
    const rows = Array.from({ length: 12 }, () => "XXXXXXXXXXXX");
    const project = fixture([rows, rows]);
    const report = checkStyle(project, "sprite", bible());
    expect(report).toMatchObject({
      counts: { palette: 288 },
      totalViolations: 288,
      truncated: true,
      framesInspected: [0, 1],
    });
    expect(report.violations).toHaveLength(128);
    expect(report.violations.slice(11, 13)).toMatchObject([
      { frame: 0, x: 11, y: 0 },
      { frame: 0, x: 0, y: 1 },
    ]);
    expect(checkStyle(project, "sprite", bible())).toEqual(report);
  });

  test("filtering recovers later-rule locations hidden by unrelated violations", () => {
    const rows = Array.from({ length: 12 }, () => "XXXXXXXXXXXX");
    const project = fixture([rows, ["DDDDD", "DDDDD", "DDPDD", "DDDDD", "DDDDD"]]);
    const rules = bible({ outlineRule: "selective", outlineColors: [plum] });
    const unfiltered = checkStyle(project, "sprite", rules);
    expect(unfiltered.counts.outline).toBe(1);
    expect(unfiltered.violations.every(({ rule }) => rule === "palette")).toBe(true);

    const filtered = checkStyle(project, "sprite", rules, undefined, "outline");
    expect(filtered.counts).toEqual({ outline: 1 });
    expect(Object.keys(filtered.rationale)).toEqual(["outline"]);
    expect(filtered).toMatchObject({
      totalViolations: 1,
      truncated: false,
      framesInspected: [0, 1],
      violations: [{ rule: "outline", frame: 1, x: 2, y: 2 }],
      unevaluated: {},
    });
    expect(checkStyle(project, "sprite", rules, 0, "palette")).toMatchObject({
      counts: { palette: 144 },
      totalViolations: 144,
      truncated: true,
      framesInspected: [0],
    });
  });

  test("filtered reports distinguish a missing sample from an unconfigured rule", () => {
    const project = fixture([["DD"]]);
    const rules = bible({ outlineRule: "none", lightDirection: "right", ramps: [[dark, light]] });
    expect(checkStyle(project, "sprite", rules, 0, "lightDirection").unevaluated).toEqual({
      lightDirection: expect.stringMatching(/different shades/i),
    });
    expect(checkStyle(project, "sprite", rules, 0, "clusterSize").unevaluated).toEqual({
      clusterSize: expect.stringMatching(/not configured/i),
    });
    expect(() => checkStyle(project, "sprite", rules, 0, "unknown" as never)).toThrow(/rule/i);
  });

  test("single-frame inspections preserve original frame coordinates and skip other frames", () => {
    const project = fixture([["X."], ["D."], [".X"]]);
    const report = checkStyle(project, "sprite", bible(), 2);
    expect(report.framesInspected).toEqual([2]);
    expect(report.violations).toMatchObject([{ rule: "palette", frame: 2, x: 1, y: 0 }]);
    expect(() => checkStyle(project, "missing", bible())).toThrow(/sprite/i);
    for (const frame of [-1, 1.5, Number.NaN, 3])
      expect(() => checkStyle(project, "sprite", bible(), frame)).toThrow(/frame/i);
  });

  test("rejects excessive frame counts but permits explicitly inspecting a later frame", () => {
    const project = fixture([["."]], {
      frames: Array.from({ length: 257 }, (_, index) => createFrame({ index })),
      cels: [createCel({ layerId: "ink", frameIndex: 256, buffer: pixels(["X"]) })],
    });
    expect(() => checkStyle(project, "sprite", bible())).toThrow(/256 frames/);
    const report = checkStyle(project, "sprite", bible(), 256);
    expect(report.framesInspected).toEqual([256]);
    expect(report.violations).toMatchObject([{ rule: "palette", frame: 256, x: 0, y: 0 }]);
  });

  test("preflights aggregate canvas pixels and invalid sides before export validation", () => {
    const project = fixture([["."], ["."]], { width: 2048, height: 1025 });
    const sprite = project.sprites[0] as Sprite;
    sprite.paletteId = "missing-palette";
    expect(() => checkStyle(project, "sprite", bible())).toThrow(/4,194,304/);
    sprite.width = 2049;
    expect(() => checkStyle(project, "sprite", bible(), 0)).toThrow(/2048/);
  });

  test("accepts one maximum-sized frame even when inspecting all frames would exceed the budget", () => {
    const project = fixture([["."], ["."]], {
      width: 2048,
      height: 2048,
      layers: [
        createLayer({ id: "ink" }),
        createLayer({ id: "empty-image" }),
        createLayer({ id: "hidden-group", type: "group", visible: false }),
        createLayer({ id: "hidden-child", type: "group", parentId: "hidden-group" }),
        createLayer({ id: "guide-group", type: "group", isGuide: true }),
        createLayer({ id: "guide-child", type: "group", parentId: "guide-group" }),
      ],
      cels: [createCel({ layerId: "ink", frameIndex: 1, x: 2047, y: 2047, buffer: pixels(["X"]) })],
    });
    expect(() => checkStyle(project, "sprite", bible())).toThrow(/4,194,304/);
    const report = checkStyle(project, "sprite", bible(), 1);
    expect(report.framesInspected).toEqual([1]);
    expect(report.violations).toMatchObject([{ rule: "palette", frame: 1, x: 2047, y: 2047 }]);
  });

  test("preflights indexed cels and tiles for every compositor pass and the project parse", () => {
    const data = new Uint8Array(512 * 512);
    data[0] = 1;
    const owner = createCel({
      layerId: "guide",
      frameIndex: 0,
      buffer: createIndexedBuffer(512, 512, data),
    });
    const project = fixture([["."]], {
      colorMode: "indexed",
      layers: [
        createLayer({ id: "ink" }),
        createLayer({ id: "guide", isGuide: true }),
        createLayer({ id: "tiles", type: "tilemap", visible: false }),
      ],
      frames: Array.from({ length: 32 }, (_, index) => createFrame({ index })),
      cels: [
        owner,
        ...Array.from({ length: 31 }, (_, index) =>
          createLinkedCel(owner, { layerId: "ink", frameIndex: index + 1 }),
        ),
      ],
      tilemaps: [
        {
          layerId: "tiles",
          tileWidth: 512,
          tileHeight: 512,
          columns: 1,
          rows: 1,
          cells: [null],
          tiles: [createIndexedBuffer(512, 512)],
        },
      ],
    });

    // Each of 32 compositor passes fits, but the project parse is a 33rd pass. Links share storage.
    expect(() => checkStyle(project, "sprite", bible())).toThrow(/indexed.*work/i);
    expect(checkStyle(project, "sprite", bible({ palette: [light] }), 31)).toMatchObject({
      framesInspected: [31],
      violations: [{ rule: "palette", frame: 31, x: 0, y: 0 }],
    });

    const target = project.sprites[0] as Sprite;
    // Now the target alone fits exactly; the whole-project parse also scans this separate sprite.
    target.frames.pop();
    target.cels.pop();
    expect(checkStyle(project, "sprite", bible()).framesInspected).toHaveLength(31);
    project.sprites.push(
      createSprite({
        id: "other",
        width: 1,
        height: 1,
        paletteId: "palette",
        colorMode: "indexed",
        layers: [createLayer({ id: "other-ink" })],
        cels: [
          createCel({
            layerId: "other-ink",
            frameIndex: 0,
            buffer: createIndexedBuffer(1, 1),
          }),
        ],
      }),
    );
    expect(() => checkStyle(project, "sprite", bible())).toThrow(/indexed.*work/i);
  });

  test("preflights repeated active-layer raster work even below the source pixel cap", () => {
    const project = fixture([["."]], {
      width: 512,
      height: 512,
      layers: Array.from({ length: 4 }, (_, index) =>
        createLayer({ id: `group-${index}`, type: "group" }),
      ),
      frames: Array.from({ length: 16 }, (_, index) => createFrame({ index })),
      cels: [],
    });
    expect(() => checkStyle(project, "sprite", bible())).toThrow(/composite.*work/i);
    expect(checkStyle(project, "sprite", bible(), 15).framesInspected).toEqual([15]);
  });

  test("bounds repeated validation of tilemap cells before export validation", () => {
    const project = fixture([["."]], {
      layers: [createLayer({ id: "tiles", type: "tilemap", visible: false })],
      frames: Array.from({ length: 64 }, (_, index) => createFrame({ index })),
      cels: [],
      tilemaps: [
        {
          layerId: "tiles",
          tileWidth: 1,
          tileHeight: 1,
          columns: 256,
          rows: 256,
          cells: new Array(256 * 256).fill(null),
          tiles: [],
        },
      ],
    });
    const sprite = project.sprites[0] as Sprite;
    sprite.paletteId = "missing-palette";
    expect(() => checkStyle(project, "sprite", bible())).toThrow(/repeated.*validation/i);
  });

  test("bounds repeated ownership comparisons for disjoint views of one backing buffer", () => {
    const layers = Array.from({ length: 8 }, (_, index) => createLayer({ id: `layer-${index}` }));
    const frames = Array.from({ length: 64 }, (_, index) => createFrame({ index }));
    const project = fixture([["."]], {
      layers,
      frames,
      cels: frames.flatMap(({ index }) =>
        layers.map(({ id }) =>
          createCel({ layerId: id, frameIndex: index, buffer: pixels(["D"]) }),
        ),
      ),
    });
    const sprite = project.sprites[0] as Sprite;
    const data = new Uint8ClampedArray(sprite.cels.length * 4);
    for (const [index, cel] of sprite.cels.entries()) {
      const view = data.subarray(index * 4, index * 4 + 4);
      view.set(cel.buffer.data);
      cel.buffer.data = view;
    }
    expect(() => checkStyle(project, "sprite", bible())).toThrow(/repeated.*validation/i);
    expect(checkStyle(project, "sprite", bible(), 63).framesInspected).toEqual([63]);
  });
});
