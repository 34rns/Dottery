import { describe, expect, test } from "vitest";
import { createIndexedBuffer } from "../model/factories.js";
import { fromAscii, toAscii } from "../raster/ascii.js";
import { transformBuffer, transformSelectedBuffer } from "./index.js";

const colors = {
  ".": 0,
  "1": 1,
  "2": 2,
  "3": 3,
};
const rgba = {
  ".": { r: 0, g: 0, b: 0, a: 0 },
  "1": { r: 17, g: 33, b: 250, a: 0 },
  "2": { r: 230, g: 119, b: 2, a: 0 },
  "3": { r: 0, g: 0, b: 255, a: 255 },
};
const bits = { ".": 0, "#": 1 };
const operation = { type: "rotsprite", degrees: 37 } as const;

describe("coupled selection transforms", () => {
  // Literal goldens follow tuple Scale2x decisions, then inverse center sampling at 8x.
  test.each(["indexed", "rgba"] as const)(
    "%s sparse multicolor samples keep content and membership together",
    (mode) => {
      const legend = mode === "indexed" ? colors : rgba;
      const source = fromAscii("1231\n11.1\n..22\n.213", legend, mode);
      const membership = fromAscii("####\n##.#\n..##\n.###", bits);
      const before = [...source.data];
      const maskBefore = [...membership.data];
      const result = transformSelectedBuffer(source, membership, operation);
      expect(toAscii(result.content, legend)).toBe(
        "..1...\n..12..\n....31\n..2.1.\n..12..\n...3..",
      );
      expect(toAscii(result.membership, bits)).toBe(
        "..#...\n..##..\n....##\n..#.#.\n..##..\n...#..",
      );
      expect([...source.data]).toEqual(before);
      expect([...membership.data]).toEqual(maskBefore);
      expect(result.content.data).not.toBe(source.data);
      expect(result.membership.data).not.toBe(membership.data);
    },
  );

  test.each(["indexed", "rgba"] as const)(
    "%s selected zero differs from an unselected zero through every Scale2x pass",
    (mode) => {
      const legend = mode === "indexed" ? colors : rgba;
      const source = fromAscii("...\n...\n.1.", legend, mode);
      const membership = fromAscii("#.#\n#..\n.##", bits);
      const result = transformSelectedBuffer(source, membership, operation);
      expect(toAscii(result.content, legend)).toBe(".....\n.....\n.....\n.1...\n.....");
      expect(toAscii(result.membership, bits)).toBe(".....\n.##..\n.....\n.##..\n.....");
    },
  );

  test.each([
    [{ type: "flip", axis: "horizontal" }, "21.\n..3", "##.\n#.#"],
    [{ type: "rotate", degrees: 90 }, "3.\n.1\n.2", "#.\n.#\n##"],
    [{ type: "rotsprite", degrees: 450 }, "3.\n.1\n.2", "#.\n.#\n##"],
    [
      { type: "scale", factor: 2 },
      "..1122\n..1122\n33....\n33....",
      "..####\n..####\n##..##\n##..##",
    ],
    [{ type: "shift", dx: -1, dy: 0, wrapX: true }, "12.\n..3", "##.\n.##"],
  ] as const)(
    "exact operation %j retains selected zero and ignores unselected content",
    (op, content, mask) => {
      const source = fromAscii("312\n32.", colors);
      const membership = fromAscii(".##\n#.#", bits);
      const result = transformSelectedBuffer(source, membership, op);
      expect(toAscii(result.content, colors)).toBe(content);
      expect(toAscii(result.membership, bits)).toBe(mask);
      expect(toAscii(source, colors)).toBe("312\n32.");
      expect(toAscii(membership, bits)).toBe(".##\n#.#");
    },
  );

  test("accounts for tuple scratch and final membership before allocating Rotsprite planes", () => {
    const source = createIndexedBuffer(230, 230);
    const membership = createIndexedBuffer(230, 230, new Uint8Array(230 * 230).fill(1));
    expect(transformBuffer(source, { type: "rotsprite", degrees: 45 }).width).toBe(326);
    expect(() =>
      transformSelectedBuffer(source, membership, { type: "rotsprite", degrees: 45 }),
    ).toThrow(/scratch\/output exceeds 64 MiB/);
    expect(source.data.every((value) => value === 0)).toBe(true);
    expect(membership.data.every((value) => value === 1)).toBe(true);
    expect(
      transformSelectedBuffer(source, membership, { type: "rotsprite", degrees: 90 }).content.width,
    ).toBe(230);
  });

  test("rejects nonbinary, nonindexed and mismatched membership without mutating inputs", () => {
    const source = fromAscii("12\n3.", colors);
    for (const membership of [
      fromAscii("12\n3.", colors),
      fromAscii("12\n3.", rgba, "rgba"),
      createIndexedBuffer(1, 2),
      { colorMode: "indexed" as const, width: 2, height: 2, data: new Uint8Array(1) },
    ])
      expect(() => transformSelectedBuffer(source, membership, operation)).toThrow();
    expect(toAscii(source, colors)).toBe("12\n3.");
  });
});
