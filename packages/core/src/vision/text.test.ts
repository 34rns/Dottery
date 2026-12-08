import { describe, expect, it } from "vitest";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import type { ColorMode, PixelBuffer } from "../model/schemas.js";
import type { PixelColor } from "../raster/internal.js";
import { regionText, textBuffer } from "./index.js";

const zero = { r: 0, g: 0, b: 0, a: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };

describe("exact vision text", () => {
  it("uses canonical dots and keeps distinct raw indices in first-seen order", () => {
    const buffer = createIndexedBuffer(4, 2, new Uint8Array([9, 0, 2, 9, 2, 3, 0, 3]));
    const text = regionText(buffer, { x: 1, y: 0, width: 3, height: 2 });
    expect(text.rows).toEqual([".AB", "C.C"]);
    expect({ ...text.legend }).toEqual({ ".": 0, A: 2, B: 9, C: 3 });
    expect(Object.getPrototypeOf(text.legend)).toBeNull();
    expect(textBuffer(text.rows, text.legend, "indexed").data).toEqual(
      new Uint8Array([0, 2, 9, 3, 0, 3]),
    );
    expect(buffer.data).toEqual(new Uint8Array([9, 0, 2, 9, 2, 3, 0, 3]));
  });

  it("round-trips hidden transparent RGB and exact alpha bytes", () => {
    const bytes = new Uint8ClampedArray([0, 0, 0, 0, 7, 8, 9, 0, 255, 0, 0, 255, 7, 8, 9, 1]);
    const buffer = createRgbaBuffer(4, 1, bytes);
    const text = regionText(buffer, { x: 0, y: 0, width: 4, height: 1 });
    expect(text.rows).toEqual([".ABC"]);
    expect({ ...text.legend }).toEqual({
      ".": zero,
      A: { r: 7, g: 8, b: 9, a: 0 },
      B: red,
      C: { r: 7, g: 8, b: 9, a: 1 },
    });
    expect(textBuffer(text.rows, text.legend, "rgba").data).toEqual(bytes);
  });

  it("clears canonical transparent writes and counts Unicode code points as pixels", () => {
    const buffer = textBuffer(["😀.😀"], { "😀": red, ".": zero }, "rgba");
    expect(buffer.width).toBe(3);
    expect(buffer.data).toEqual(
      new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0, 255]),
    );
  });

  it("uses safe BMP symbols past letters and digits through 256 nonzero colors", () => {
    const buffer = createRgbaBuffer(256, 1);
    for (let x = 0; x < 256; x++) buffer.data.set([x, 0, 0, 255], x * 4);
    const text = regionText(buffer, { x: 0, y: 0, width: 256, height: 1 });
    const symbols = Array.from(text.rows[0] ?? "");
    expect(symbols).toHaveLength(256);
    expect(new Set(symbols).size).toBe(256);
    expect(symbols.slice(0, 4)).toEqual(["A", "B", "C", "D"]);
    expect(symbols.slice(60, 63)).toEqual(["8", "9", "Ā"]);
    expect(
      symbols.every((symbol) => symbol.length === 1 && !/[\s\p{C}\p{Z}\p{M}]/u.test(symbol)),
    ).toBe(true);
    expect(textBuffer(text.rows, text.legend, "rgba").data).toEqual(buffer.data);
  });

  it("rejects more than 256 nonzero colors with a smaller-region hint", () => {
    const buffer = createRgbaBuffer(257, 1);
    for (let x = 0; x < 257; x++) buffer.data.set([x % 256, Math.floor(x / 256), 0, 255], x * 4);
    expect(() => regionText(buffer, { x: 0, y: 0, width: 257, height: 1 })).toThrow(
      /smaller region/i,
    );
  });

  it("accepts exactly 4096 pixels and rejects larger regions and text", () => {
    const buffer = createIndexedBuffer(64, 65);
    const text = regionText(buffer, { x: 0, y: 0, width: 64, height: 64 });
    expect(textBuffer(text.rows, text.legend, "indexed").data.length).toBe(4096);
    expect(() => regionText(buffer, { x: 0, y: 0, width: 64, height: 65 })).toThrow(
      /4096|smaller region/i,
    );
    expect(() => textBuffer(Array(65).fill(".".repeat(64)), { ".": 0 }, "indexed")).toThrow(
      /4096/i,
    );
  });

  it.each([
    { x: -1, y: 0, width: 1, height: 1 },
    { x: 0, y: 2, width: 1, height: 1 },
    { x: 1, y: 0, width: 2, height: 1 },
    { x: 0.5, y: 0, width: 1, height: 1 },
    { x: 0, y: 0, width: 1.5, height: 1 },
    { x: 0, y: 0, width: 0, height: 1 },
    { x: 0, y: 0, width: 1, height: -1 },
  ])("strictly rejects invalid or outside region %j", (rect) => {
    expect(() => regionText(createIndexedBuffer(2, 2), rect)).toThrow();
  });

  it.each([[], [""], ["A", "AA"], ["A\n"], ["\ud800"], [" "]].map((rows) => ({ rows })))(
    "rejects malformed rows $rows",
    ({ rows }) => {
      expect(() => textBuffer(rows, { A: 1 }, "indexed")).toThrow();
    },
  );

  it.each(["AA", "", "\n", " ", "\ud800", "\u200b"])(
    "rejects unsafe or multi-codepoint legend keys %j",
    (key) => {
      expect(() => textBuffer(["A"], { A: 1, [key]: 2 }, "indexed")).toThrow();
    },
  );

  it("requires own legend symbols and validates every supplied color", () => {
    expect(() => textBuffer(["A"], Object.create({ A: 1 }), "indexed")).toThrow();
    expect(() => textBuffer(["A"], { A: 1, B: 256 }, "indexed")).toThrow();
    expect(() => textBuffer(["A"], { A: 1.5 }, "indexed")).toThrow();
    expect(() => textBuffer(["A"], { A: red }, "indexed")).toThrow();
    expect(() => textBuffer(["A"], { A: 1 }, "rgba")).toThrow();
    const invalid = { r: 0, g: 0, b: 0, a: 255, extra: true } as PixelColor;
    expect(() => textBuffer(["A"], { A: invalid }, "rgba")).toThrow();
    expect(() => textBuffer(["A"], { A: 1 }, "invalid" as ColorMode)).toThrow();
    expect(() =>
      regionText(
        { width: 1, height: 1, colorMode: "indexed", data: new Uint8Array(0) } as PixelBuffer,
        { x: 0, y: 0, width: 1, height: 1 },
      ),
    ).toThrow();
  });
});
