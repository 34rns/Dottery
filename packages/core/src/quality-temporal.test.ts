import { describe, expect, test } from "vitest";
import { hexToRgba } from "./color/index.js";
import { createRgbaBuffer } from "./model/factories.js";
import type { RGBA } from "./model/schemas.js";
import { inspectAnimation, inspectPalette } from "./quality-temporal.js";
import type { QualityFinding, QualityFrame, QualityRubric } from "./quality-types.js";
import { fromAscii } from "./raster/ascii.js";

const legend = {
  ".": hexToRgba("00000000"),
  "~": hexToRgba("73494f00"),
  "#": hexToRgba("305080"),
  "+": hexToRgba("315180"),
  "*": hexToRgba("c4a750"),
  "%": hexToRgba("30508080"),
};
const block = ".###.\n.###.\n.###.";

function pose(
  art: string,
  frame = 7,
  x = 0,
  durationMs = 100,
  colors: Record<string, RGBA> = legend,
): QualityFrame {
  const image = fromAscii(art, colors, "rgba");
  if (image.colorMode !== "rgba") throw new TypeError("Expected an RGBA fixture");
  return { frame, image, offset: { x, y: -7 }, durationMs };
}

function paletteFindings(frame: QualityFrame, rules: QualityRubric = {}, ramps?: RGBA[][]) {
  const findings: QualityFinding[] = [];
  inspectPalette(frame, rules, (finding) => findings.push(finding), ramps);
  return findings;
}

function animationFindings(frames: readonly QualityFrame[], rules: QualityRubric = {}) {
  const findings: QualityFinding[] = [];
  inspectAnimation(frames, rules, (finding) => findings.push(finding));
  return findings;
}

function translated(positions: number[], durations: number[] = []) {
  return positions.map((x, index) => pose(block, [19, 3, 42, 2, 8][index], x, durations[index]));
}

function rotations(frames: QualityFrame[]) {
  return frames.map((_, split) => [...frames.slice(split), ...frames.slice(0, split)]);
}

describe("palette rubric", () => {
  test("counts exact visible RGBA against the color limit and ignores hidden RGB", () => {
    const frame = pose(".~##%%**");
    expect(paletteFindings(frame, { colorLimit: 3 })).toEqual([]);
    expect(paletteFindings(frame, { colorLimit: 2 })).toEqual([
      expect.objectContaining({
        category: "palette",
        code: "palette_count",
        severity: "high",
        frame: 7,
        x: 2,
        y: 0,
      }),
    ]);
  });

  test("locates the less-used near duplicate in source-local coordinates", () => {
    const frame = pose("##.\n#+~", 11, -30);
    expect(paletteFindings(frame)).toEqual([
      expect.objectContaining({ code: "near_duplicate_color", frame: 11, x: 1, y: 1 }),
    ]);
    expect(paletteFindings(pose("##.\n#*~"))).toEqual([]);
  });

  test("finds a stationary hue in a three-shade chromatic ramp", () => {
    const [A, B, C] = [hexToRgba("1b3c5d"), hexToRgba("3f668f"), hexToRgba("6593c5")];
    const frame = pose("AABBCC", 8, 0, 100, { A, B, C });
    expect(paletteFindings(frame, {}, [[A, B, C]])).toEqual([
      expect.objectContaining({ code: "ramp_hue_shift", severity: "low", x: 2, y: 0 }),
    ]);
    expect(paletteFindings(frame).map(({ code }) => code)).toEqual(["ramp_hue_shift"]);
  });

  test("passes a hue-shifted ramp with balanced steps", () => {
    const [A, B, C] = [hexToRgba("243a5f"), hexToRgba("39688e"), hexToRgba("469cb5")];
    expect(paletteFindings(pose("AABBCC", 8, 0, 100, { A, B, C }), {}, [[A, B, C]])).toEqual([]);
  });

  test("spots uneven lightness spacing without treating grayscale as a hue defect", () => {
    const [A, B, C] = [hexToRgba("303030"), hexToRgba("373737"), hexToRgba("c8c8c8")];
    expect(paletteFindings(pose("AABBCC", 8, 0, 100, { A, B, C }))).toEqual([
      expect.objectContaining({ code: "ramp_spacing", x: 2, y: 0 }),
    ]);
    expect(paletteFindings(pose("AABBCC", 8, 0, 100, { A, B: hexToRgba("777777"), C }))).toEqual(
      [],
    );
  });

  test("does not treat a gap from an unused declared ramp stop as uneven spacing", () => {
    const [A, B, C, D] = [
      hexToRgba("303030"),
      hexToRgba("373737"),
      hexToRgba("777777"),
      hexToRgba("c8c8c8"),
    ];
    const frame = pose("AABBDD", 8, 0, 100, { A, B, D });
    expect(paletteFindings(frame, {}, [[A, B, C, D]])).toEqual([]);
  });

  test("flags a strong chromatic outlier but leaves a complementary accent alone", () => {
    const [A, B, C] = [hexToRgba("722423"), hexToRgba("a55347"), hexToRgba("d07b69")];
    const colors = { A, B, C, D: hexToRgba("869232") };
    expect(paletteFindings(pose("AAAABBBBCCCCDD", 4, 0, 100, colors))).toEqual([
      expect.objectContaining({ code: "palette_harmony", severity: "low", frame: 4, x: 12, y: 0 }),
    ]);
    expect(
      paletteFindings(pose("AAAABBBBCCCCDD", 4, 0, 100, { ...colors, D: hexToRgba("009ca9") })),
    ).toEqual([]);
  });

  test("counts high-color art exactly and still finds less-used declared ramp swatches", () => {
    const ramp = [hexToRgba("1b3c5d"), hexToRgba("3f668f"), hexToRgba("6593c5")];
    const bytes = Array.from({ length: 66 }, (_, r) => [r, 0, 0, 255, r, 0, 0, 255]).flat();
    for (const { r, g, b, a } of ramp) bytes.push(r, g, b, a);
    const image = createRgbaBuffer(135, 1, Uint8ClampedArray.from(bytes));
    const findings = paletteFindings({ ...pose("#"), image }, { colorLimit: 64 }, [ramp]);
    expect(findings.find(({ code }) => code === "palette_count")?.message).toContain(
      "69 visible RGBA colors",
    );
    expect(findings).toContainEqual(
      expect.objectContaining({ code: "ramp_hue_shift", x: 133, y: 0 }),
    );
    expect(findings.filter(({ code }) => code === "near_duplicate_color").length).toBeLessThan(64);
  });
});

describe("animation rubric", () => {
  test("uses caller order and compares cel offsets without changing frame IDs", () => {
    expect(animationFindings(translated([-20, -18, -16, -14]))).toEqual([]);
    expect(animationFindings(translated([-20, -20, -19, -20, -20]))).toEqual([
      expect.objectContaining({
        category: "animation",
        code: "frame_jitter",
        frame: 42,
        x: 1,
        y: 0,
        width: 3,
        height: 3,
      }),
    ]);
  });

  test("leaves a repeated two-pose motion and a smooth reversal alone", () => {
    expect(animationFindings(translated([0, 2, 0, 2, 0]))).toEqual([]);
    expect(animationFindings(translated([0, 2, 0, 2]), { loop: true })).toEqual([]);
    expect(animationFindings(translated([0, 1, 2, 1, 0]), { loop: true })).toEqual([]);
  });

  test.each([
    { code: "frame_jitter", positions: [0, 0, 1, 0, 0] },
    { code: "spacing_easing", positions: [0, 1, 7, 8] },
  ])("keeps $code attached to the same pose at every loop start", ({ code, positions }) => {
    for (const ordered of rotations(translated(positions))) {
      expect(
        animationFindings(ordered, { loop: true }).filter((finding) => finding.code === code),
      ).toEqual([expect.objectContaining({ code, frame: 42, x: 1, y: 0 })]);
    }
  });

  test("flags a shift of the bottom-center pivot proxy around a stable visible center", () => {
    const a = pose(".####.\n.####.\n.####.\n.####.\n..##..\n......\n......\n......", 9);
    const b = pose(".####.\n.####.\n.####.\n.####.\n......\n......\n......\n..##..", 11);
    expect(animationFindings([a, b, a])).toEqual([
      expect.objectContaining({ code: "pivot_drift", frame: 11, x: 1, y: 0, width: 4, height: 8 }),
    ]);
  });

  test("detects sustained pivot drift while the body stays nearly centered", () => {
    const body = ".####.\n.####.\n.####.\n.####.\n";
    const first = pose(`${body}..##..`, 1);
    const one = pose(`${body}......\n..##..`, 2);
    const two = pose(`${body}......\n......\n..##..`, 3);
    expect(animationFindings([first, one, two])).toEqual([]);
    const further = pose(`${body}......\n......\n......\n..##..`, 4);
    expect(animationFindings([first, two, further])).toEqual([
      expect.objectContaining({ code: "pivot_drift", frame: 4, x: 1, y: 0 }),
    ]);
  });

  test("does not confuse differently cropped cels with changing pose registration", () => {
    const frames = [
      pose(".###.\n.###.\n.###.", 1, -2),
      pose("###\n###\n###", 2, -1),
      pose("..###\n..###\n..###", 3, -3),
    ];
    expect(animationFindings(frames, { loop: true })).toEqual([]);
  });

  test("finds one spacing outlier between similar velocities", () => {
    expect(animationFindings(translated([0, 1, 7, 8]))).toEqual([
      expect.objectContaining({ code: "spacing_easing", frame: 42, x: 1, y: 0 }),
    ]);
    expect(animationFindings(translated([0, 6, 7, 13]))).toEqual([
      expect.objectContaining({ code: "spacing_easing", frame: 42, x: 1, y: 0 }),
    ]);
  });

  test("uses outgoing frame durations so uneven pixel steps may move at a steady rate", () => {
    expect(animationFindings(translated([0, 1, 7, 8], [100, 600, 100, 100]))).toEqual([]);
  });

  test("finds foreground coverage loss between two stable poses", () => {
    const a = pose(block, 5);
    const b = pose(".##..\n.##..\n.....", 6);
    expect(animationFindings([a, b, a])).toEqual([
      expect.objectContaining({ code: "volume_loss", frame: 6, x: 1, y: 0, width: 2, height: 2 }),
    ]);
    const stretch = pose("###...\n######", 8);
    expect(animationFindings([a, stretch, a]).some(({ code }) => code === "volume_loss")).toBe(
      false,
    );
  });

  test("accounts for alpha in volume rather than counting occupied positions", () => {
    const opaque = pose(block, 5);
    const faded = pose(".%%%.\n.%%%.\n.%%%.", 6);
    expect(animationFindings([opaque, faded, opaque])).toEqual([
      expect.objectContaining({ code: "volume_loss", frame: 6, x: 1, y: 0 }),
    ]);
  });

  test("finds a blank pose between its cyclic neighbors regardless of the loop start", () => {
    const blank = pose("~....\n.....\n.....", 17);
    const sequence = [blank, pose(block, 5), pose(block, 6), pose(block, 7)];
    expect(animationFindings(sequence)).toEqual([]);
    expect(animationFindings([...sequence.slice(1), blank])).toEqual([]);
    for (const ordered of rotations(sequence)) {
      expect(animationFindings(ordered, { loop: true })).toEqual([
        expect.objectContaining({ code: "volume_loss", frame: 17, x: 0, y: 0 }),
      ]);
    }
  });

  test("checks an exceptional last-to-first jump only when looping is requested", () => {
    const frames = translated([0, 1, 2, 3]);
    expect(animationFindings(frames)).toEqual([]);
    expect(animationFindings(frames, { loop: false })).toEqual([]);
    expect(animationFindings(frames, { loop: true })).toEqual([
      expect.objectContaining({ code: "loop_seam", frame: 19, x: 1, y: 0 }),
    ]);
    expect(animationFindings(translated([0, 1, 2, 1]), { loop: true })).toEqual([]);
  });

  test("measures visible loop discontinuity even with no centroid movement", () => {
    const frames = [pose("####", 9), pose("###*", 2), pose("#***", 4), pose("****", 6)];
    expect(
      animationFindings(frames, { loop: true }).filter(({ code }) => code === "loop_seam"),
    ).toEqual([expect.objectContaining({ code: "loop_seam", frame: 9, x: 0, y: 0 })]);
    const hiddenEdits = [pose("~###", 1), pose(".###", 2), pose(".###", 3)];
    expect(animationFindings(hiddenEdits, { loop: true })).toEqual([]);
  });

  test("locates a substantial palette replacement without flagging a brief accent", () => {
    const a = pose(block, 2, -12);
    const b = pose(".***.\n.***.\n.***.", 4, -12);
    expect(animationFindings([a, b])).toEqual([
      expect.objectContaining({ code: "palette_change", frame: 4, x: 1, y: 0 }),
    ]);
    const accent = pose(".##*.\n.###.\n.###.", 7, -12);
    expect(animationFindings([a, accent, a])).toEqual([]);
  });

  test("compares all visible colors at the palette-change threshold above 64 distinct colors", () => {
    const shared = Array.from({ length: 70 }, (_, r) => [r, 20, 30, 255]).flat();
    const colors = (channel: number, replaced: number, frame: number): QualityFrame => {
      const pixels = Array.from({ length: 30 }, (_, index) =>
        index < replaced ? [200, 20, channel, 255] : [0, 20, 30, 255],
      ).flat();
      const bytes = Uint8ClampedArray.from([210, channel, 100, 0, ...shared, ...pixels]);
      return { ...pose("#", frame), image: createRgbaBuffer(101, 1, bytes) };
    };
    const before = colors(40, 30, 8);
    expect(animationFindings([before, colors(41, 30, 9)])).toEqual([
      expect.objectContaining({ code: "palette_change", frame: 9, x: 71, y: 0 }),
    ]);
    expect(animationFindings([before, colors(41, 29, 9)])).toEqual([]);
  });

  test("compares the last and first palettes only for requested loops, regardless of loop start", () => {
    const frames = [pose("####", 9), pose("##**", 2), pose("****", 4)];
    expect(animationFindings(frames)).toEqual([]);
    for (const ordered of rotations(frames)) {
      expect(
        animationFindings(ordered, { loop: true }).filter(({ code }) => code === "palette_change"),
      ).toEqual([expect.objectContaining({ code: "palette_change", frame: 9, x: 0, y: 0 })]);
    }
  });
});

test("enforces the raster budget before inspecting either rubric", () => {
  const frame = pose("#");
  const atLimit = { ...frame, image: createRgbaBuffer(1024, 1024) };
  expect(() => animationFindings([atLimit, frame])).toThrow(RangeError);
  const aboveLimit = { ...frame, image: createRgbaBuffer(1025, 1024) };
  expect(() => paletteFindings(aboveLimit)).toThrow(RangeError);
});
