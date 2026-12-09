import { describe, expect, it } from "vitest";
import {
  createCel,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "./model/factories.js";
import { critiqueSprite } from "./quality.js";
import { inspectRaster } from "./quality-raster.js";
import type { QualityCategory, QualityFinding, QualityRubric } from "./quality-types.js";
import { fromAscii } from "./raster/ascii.js";

const gray = (value: number, a = 255) => ({ r: value, g: value, b: value, a });
const legend = {
  ".": gray(0, 0),
  "~": gray(240, 0),
  "#": gray(20),
  d: gray(55),
  n: gray(110),
  m: gray(120),
  W: gray(240),
  s: { r: 0, g: 90, b: 220, a: 255 },
  a: gray(20, 63),
  A: gray(20, 144),
};

function inspect(rows: string[], rules: QualityRubric) {
  const image = fromAscii(rows.join("\n"), legend, "rgba");
  if (image.colorMode !== "rgba") throw new TypeError("Expected RGBA fixture");
  const before = image.data.slice();
  const findings: QualityFinding[] = [];
  const frame = { frame: 7, image, offset: { x: -11, y: 23 }, durationMs: 100 };
  inspectRaster(frame, rules, (finding) => findings.push(finding));
  expect(image.data).toEqual(before);
  return findings;
}

type Fixture = [QualityCategory, string, number, number, string[]];
const flawed: Fixture[] = [
  ["readability", "silhouette_fragmented", 5, 0, ["##...##", "##...##"]],
  ["readability", "low_value_contrast", 1, 0, ["nnmm", "nnmm", "nnmm", "nnmm"]],
  ["readability", "fragile_small_detail", 2, 1, ["##.##", "#####", "##.##"]],
  ["line", "jagged_steps", 4, 2, ["########", ".#######", "....####", ".....###"]],
  ["line", "doubled_diagonal_pixel", 2, 1, ["#....", ".##..", "..#..", "...#.", "....#"]],
  ["line", "uneven_line_thickness", 2, 1, [".......", "..###..", "#######", "......."]],
  ["line", "broken_line", 3, 1, [".......", "###.###", "......."]],
  ["shading", "shading_banding", 0, 1, ["######", "dddddd", "nnnnnn", "nnnnnn"]],
  ["shading", "pillow_shading", 2, 2, ["#####", "#ddd#", "#dWd#", "#ddd#", "#####"]],
  ["shading", "flat_shading_area", 0, 0, Array<string>(8).fill("########")],
  ["clusters", "stray_cluster_pixel", 2, 1, ["#####", "##W##", "#####"]],
  ["clusters", "cluster_clutter", 0, 0, ["#dn", "Wms", "nd#"]],
  ["clusters", "over_detail", 0, 0, ["#dnWm", "Wm#dn", "#dnWm", "Wm#dn", "#dnWm"]],
  ["anti_aliasing", "accidental_alpha_fringe", 2, 0, ["..aA#.."]],
  ["anti_aliasing", "missing_curve_aa", 2, 2, [".#######", ".#######", "..######", "....####"]],
];

describe("raster quality rules", () => {
  it.each(flawed)("%s reports %s at (%i,%i)", (category, code, x, y, rows) => {
    expect(inspect(rows, { categories: [category] })).toContainEqual(
      expect.objectContaining({ category, code, frame: 7, x, y }),
    );
  });

  it.each<[QualityCategory, string[]]>([
    ["readability", [".##.", "####", "##WW", ".WW."]],
    ["line", ["##......", "..##....", "....##..", "......##"]],
    ["shading", ["WWWWWW", "WWWWWW", "nnnnnn", "nnnnnn", "dddddd", "dddddd"]],
    ["clusters", ["##WW", "##WW", "##WW", "##WW"]],
    ["anti_aliasing", [".#######", ".#######", "..A#####", "....####"]],
  ])("%s accepts its clean control", (category, rows) => {
    expect(inspect(rows, { categories: [category] })).toEqual([]);
  });

  it("finds a one-pixel reversal in a long straight contour", () => {
    expect(
      inspect(["######", "######", ".#####", "######", "######"], { categories: ["line"] }),
    ).toContainEqual(expect.objectContaining({ code: "jagged_steps", x: 0, y: 2 }));
  });

  it("does not combine separate strokes into one irregular or curved outline", () => {
    const categories: QualityCategory[] = ["line", "anti_aliasing"];
    expect(inspect(["##.....", ".##....", "....##.", ".....##"], { categories })).toEqual([]);
    expect(inspect(["##......", ".##.....", "...##...", "......##"], { categories })).toEqual([]);
  });

  it("does not confuse a geometric corner with a doubled diagonal pixel", () => {
    expect(inspect(["#...", "#...", "####"], { categories: ["line"] })).toEqual([]);
  });

  it("detects a break in an aligned diagonal with support on both ends", () => {
    expect(
      inspect(["#....", ".#...", ".....", "...#.", "....#"], { categories: ["line"] }),
    ).toContainEqual(expect.objectContaining({ code: "broken_line", x: 2, y: 2 }));
  });

  it("compares interior shades only along the requested light direction", () => {
    const rows = ["WWWW", "WWWW", "nnnn", "nnnn", "dddd", "dddd"];
    expect(inspect(rows, { categories: ["shading"] })).toEqual([]);
    expect(inspect(rows, { categories: ["shading"], lightDirection: "top" })).toEqual([]);
    expect(inspect(rows, { categories: ["shading"], lightDirection: "bottom" })).toContainEqual(
      expect.objectContaining({
        category: "shading",
        code: "reversed_light_direction",
        x: 0,
        y: 1,
      }),
    );
    expect(
      inspect(["####", "#WW#", "#WW#", "####"], { categories: ["shading"], lightDirection: "top" }),
    ).toEqual([]);
  });

  it("distinguishes the flat region from a smaller uniform patch", () => {
    expect(
      inspect(Array<string>(8).fill(".########."), { categories: ["shading"] }),
    ).toContainEqual(
      expect.objectContaining({ code: "flat_shading_area", x: 1, y: 0, width: 8, height: 8 }),
    );
    expect(inspect(Array<string>(7).fill("########"), { categories: ["shading"] })).toEqual([]);
  });

  it("accepts one visible pixel and different colors touching diagonally", () => {
    expect(inspect([".W.", ".~."], { categories: ["clusters"] })).toEqual([]);
    expect(inspect(["#.", ".W"], { categories: ["clusters"] })).toEqual([]);
  });

  it("locates the entire clutter window and allows two-color dithering", () => {
    expect(
      inspect([".....", ".#dn.", ".Wms.", ".nd#.", "....."], { categories: ["clusters"] }),
    ).toContainEqual(
      expect.objectContaining({ code: "cluster_clutter", x: 1, y: 1, width: 3, height: 3 }),
    );
    expect(inspect(["#W#W", "W#W#", "#W#W", "W#W#"], { categories: ["clusters"] })).toEqual([]);
  });

  it("does not confuse an entirely translucent sprite with alpha feathering", () => {
    expect(
      inspect([".....", ".AAA.", ".AAA.", "....."], { categories: ["anti_aliasing"] }),
    ).toEqual([]);
  });

  it("reports a partial-alpha break along an otherwise opaque straight contour", () => {
    expect(
      inspect([".....", ".#A#.", ".###.", "....."], { categories: ["anti_aliasing"] }),
    ).toContainEqual(expect.objectContaining({ code: "accidental_alpha_fringe", x: 2, y: 1 }));
  });
});

it.each([
  { name: "composite", scope: { sprite_id: "sprite" }, x: 6, y: 4 },
  { name: "raw locked cel", scope: { sprite_id: "sprite", layer: "art" }, x: 5, y: 2 },
])("$name reports a detached pixel without automatic repair", ({ scope, x, y }) => {
  const image = fromAscii(".##...\n.##...\n....~W", legend, "rgba");
  if (image.colorMode !== "rgba") throw new TypeError("Expected RGBA fixture");
  const palette = createPalette({ id: "palette" });
  const sprite = createSprite({
    id: "sprite",
    width: 8,
    height: 6,
    paletteId: palette.id,
    layers: [createLayer({ id: "art", locked: true })],
    cels: [createCel({ layerId: "art", frameIndex: 0, buffer: image, x: 1, y: 2 })],
  });
  const report = critiqueSprite(createProject({ sprites: [sprite], palettes: [palette] }), scope, {
    categories: ["clusters"],
  });
  expect(report.findings).toEqual([
    expect.objectContaining({
      category: "clusters",
      code: "detached_single_pixel",
      frame: 0,
      x,
      y,
    }),
  ]);
  expect(report.scores.clusters).toBeLessThan(100);
  expect(report.repairs).toEqual([]);
});

describe("configured source-local geometry", () => {
  it("skips mirror, seam and proportion checks when unconfigured, even on asymmetric art", () => {
    expect(inspect(["###.", "####", "d###"], { categories: ["geometry"] })).toEqual([]);
    expect(
      inspect(["###.", "####", "d###"], { categories: ["animation"], tileable: "both" }),
    ).toEqual([]);
  });

  it("uses visible bounds for symmetry and aspect ratio and source edges for tiling", () => {
    const art = ["...~...", "..####.", "..#dd#.", "..#dd#.", "..####.", "......."];
    expect(
      inspect(art, {
        categories: ["geometry"],
        symmetry: "both",
        tileable: "both",
        expectedProportions: { width: 2, height: 2 },
      }),
    ).toEqual([]);
  });

  it("reports the first mismatch for each requested mirror axis", () => {
    const art = ["#d#", "#d#", "#dn"];
    expect(inspect(art, { categories: ["geometry"], symmetry: "both" })).toEqual([
      expect.objectContaining({ category: "geometry", code: "asymmetry_horizontal", x: 0, y: 2 }),
      expect.objectContaining({ category: "geometry", code: "asymmetry_vertical", x: 2, y: 0 }),
    ]);
    expect(inspect(art, { categories: ["geometry"], symmetry: "vertical" })).toEqual([
      expect.objectContaining({ code: "asymmetry_vertical" }),
    ]);
  });

  it("reports exact visible bounds for a disproportionate image", () => {
    expect(
      inspect([".....", ".###.", ".###.", "....."], {
        categories: ["geometry"],
        expectedProportions: { width: 1, height: 1 },
      }),
    ).toEqual([
      expect.objectContaining({
        category: "geometry",
        code: "proportion_mismatch",
        x: 1,
        y: 1,
        width: 3,
        height: 2,
      }),
    ]);
  });

  it("reports opposite edges only on the requested tile axes", () => {
    const art = ["###.", "####", "d###"];
    expect(inspect(art, { categories: ["geometry"], tileable: "x" })).toEqual([
      expect.objectContaining({ category: "geometry", code: "tile_seam_x", x: 0, y: 0 }),
    ]);
    expect(inspect(art, { categories: ["geometry"], tileable: "both" })).toEqual([
      expect.objectContaining({ code: "tile_seam_x", x: 0, y: 0 }),
      expect.objectContaining({ code: "tile_seam_y", x: 3, y: 0, severity: "high" }),
    ]);
    expect(inspect(["d##d", "d##n"], { categories: ["geometry"], tileable: "y" })).toEqual([
      expect.objectContaining({ code: "tile_seam_y", x: 3, y: 0, severity: "medium" }),
    ]);
  });

  it("handles transparent and one-pixel frames without out-of-bounds findings", () => {
    const rules = { symmetry: "both", tileable: "both" } as const;
    expect(inspect(["~.", ".~"], rules)).toEqual([]);
    expect(inspect(["#"], rules)).toEqual([]);
  });
});

it("accepts an intact small sprite under all six raster categories", () => {
  const art = [
    "........",
    "..####..",
    ".######.",
    ".##WW##.",
    ".##WW##.",
    ".######.",
    "..####..",
    "........",
  ];
  expect(
    inspect(art, {
      symmetry: "both",
      tileable: "both",
      expectedProportions: { width: 1, height: 1 },
    }),
  ).toEqual([]);
});

it("emits a bounded, repeatable set of findings even on dense noise", () => {
  const image = createRgbaBuffer(128, 128);
  for (let i = 0; i < image.width * image.height; i++) {
    image.data.set([i % 247, Math.floor(i / 97) % 248, i % 17, 255], i * 4);
  }
  const frame = { frame: 3, image, offset: { x: 0, y: 0 }, durationMs: 100 };
  const collect = () => {
    const findings: QualityFinding[] = [];
    inspectRaster(frame, {}, (finding) => findings.push(finding));
    return findings;
  };
  const findings = collect();
  expect(findings.length).toBeGreaterThan(0);
  expect(new Set(findings.map(({ code }) => code)).size).toBe(findings.length);
  expect(collect()).toEqual(findings);
});
