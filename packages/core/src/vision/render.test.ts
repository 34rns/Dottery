import { describe, expect, it } from "vitest";
import type { RasterImage } from "../formats/png.js";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import type { RgbaBuffer } from "../model/schemas.js";
import { renderFilmstrip, renderPreview } from "./index.js";

const pixel = (image: RasterImage, x: number, y: number) =>
  Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x + 1) * 4));
const ink = (image: RasterImage, x: number, y: number, width: number, height: number) =>
  Array.from({ length: height }, (_, dy) =>
    Array.from({ length: width }, (_, dx) =>
      pixel(image, x + dx, y + dy)[0] === 0 ? "#" : ".",
    ).join(""),
  );
const red = [255, 0, 0, 255];
const blue = [0, 0, 255, 255];
const art = () => createRgbaBuffer(2, 1, new Uint8ClampedArray([...red, ...blue]));

describe("integer vision previews", () => {
  it("replicates pixels exactly and returns an encoder-compatible owned RasterImage", () => {
    const source = art();
    const result = renderPreview(source, { scale: 2 });
    expect({
      ...result,
      image: { width: result.image.width, height: result.image.height },
    }).toEqual({
      image: { width: 4, height: 2 },
      scale: 2,
      contentRect: { x: 0, y: 0, width: 4, height: 2 },
    });
    expect(Object.keys(result.image).sort()).toEqual(["data", "height", "width"]);
    expect(Array.from(result.image.data)).toEqual([
      ...red,
      ...red,
      ...blue,
      ...blue,
      ...red,
      ...red,
      ...blue,
      ...blue,
    ]);
    result.image.data[0] = 0;
    expect(source.data[0]).toBe(255);
  });

  it("preserves transparent hidden RGB in replicated art", () => {
    const source = createRgbaBuffer(1, 1, new Uint8ClampedArray([13, 14, 15, 0]));
    expect(Array.from(renderPreview(source, { scale: 2 }).image.data)).toEqual(
      Array(4).fill([13, 14, 15, 0]).flat(),
    );
  });

  it("adds internal grid gutters without overwriting art pixels", () => {
    const source = createRgbaBuffer(
      2,
      2,
      new Uint8ClampedArray([...red, ...blue, ...blue, ...red]),
    );
    const { image, contentRect } = renderPreview(source, { scale: 2, grid: true });
    expect(contentRect).toEqual({ x: 0, y: 0, width: 5, height: 5 });
    expect([image.width, image.height]).toEqual([5, 5]);
    expect(pixel(image, 1, 1)).toEqual(red);
    expect(pixel(image, 3, 0)).toEqual(blue);
    expect(pixel(image, 0, 3)).toEqual(blue);
    expect(pixel(image, 4, 4)).toEqual(red);
    expect(pixel(image, 2, 1)).toEqual([128, 128, 128, 255]);
    expect(pixel(image, 4, 2)).toEqual([128, 128, 128, 255]);
  });

  it("reserves 24 left and 12 top pixels and draws exact signed bitmap origin labels", () => {
    const { image, contentRect } = renderPreview(createRgbaBuffer(16, 16), {
      scale: 2,
      labels: true,
      originX: -8,
      originY: 12,
    });
    expect(contentRect).toEqual({ x: 24, y: 12, width: 32, height: 32 });
    expect([image.width, image.height]).toEqual([56, 44]);
    expect(ink(image, 24, 3, 7, 5)).toEqual([
      "....###",
      "....#.#",
      "###.###",
      "....#.#",
      "....###",
    ]);
    expect(ink(image, 15, 12, 7, 5)).toEqual([
      ".#..###",
      "##....#",
      ".#..###",
      ".#..#..",
      "###.###",
    ]);
    expect(pixel(image, 24, 12)).toEqual([0, 0, 0, 0]);
    expect(pixel(image, 0, 0)).toEqual([255, 255, 255, 255]);
  });

  it("skips crowded or out-of-bounds labels instead of overlapping", () => {
    const { image } = renderPreview(createRgbaBuffer(8, 8), {
      scale: 1,
      labels: true,
      labelEvery: 1,
      originX: 100,
      originY: 100,
    });
    expect(ink(image, 24, 0, 8, 12)).toEqual(Array(12).fill("........"));
    expect(ink(image, 0, 12, 24, 8)).toEqual(Array(8).fill("........................"));
    const short = renderPreview(createRgbaBuffer(2, 1), { scale: 1, labels: true, originX: 1 });
    expect(ink(short.image, 24, 0, 2, 12)).toEqual(Array(12).fill(".."));
  });

  it("auto-scales up to 16 and clamps explicit scales to both output side caps", () => {
    expect(renderPreview(art()).scale).toBe(16);
    expect(renderPreview(createRgbaBuffer(64, 1)).scale).toBe(16);
    const large = renderPreview(createRgbaBuffer(100, 300), {
      scale: 100,
      labels: true,
      grid: true,
    });
    expect(large.scale).toBe(2);
    expect([large.image.width, large.image.height]).toEqual([323, 911]);
    const exact = renderPreview(createRgbaBuffer(1024, 1), { scale: 999 });
    expect([exact.scale, exact.image.width]).toEqual([1, 1024]);
    expect(renderPreview(createRgbaBuffer(1, 1000), { labels: true }).image.height).toBe(1012);
  });

  it("rejects an image that cannot fit at scale one including grid and margins", () => {
    expect(() => renderPreview(createRgbaBuffer(1025, 1))).toThrow(/smaller region/i);
    expect(() => renderPreview(createRgbaBuffer(501, 1), { labels: true, grid: true })).toThrow(
      /smaller region/i,
    );
    expect(() => renderPreview(createRgbaBuffer(1, 1013), { labels: true })).toThrow(
      /smaller region/i,
    );
  });

  it.each([
    { scale: 0 },
    { scale: -1 },
    { scale: 1.5 },
    { scale: Number.NaN },
    { grid: 1 },
    { labels: "yes" },
    { labelEvery: 0 },
    { labelEvery: 1.5 },
    { originX: 0.5 },
    { originY: Number.POSITIVE_INFINITY },
    { other: true },
  ])("rejects malformed preview options %j", (options) => {
    expect(() => renderPreview(art(), options as Parameters<typeof renderPreview>[1])).toThrow();
  });

  it("rejects non-RGBA and malformed option objects", () => {
    expect(() => renderPreview(createIndexedBuffer(1, 1) as unknown as RgbaBuffer)).toThrow();
    expect(() =>
      renderPreview(art(), null as unknown as Parameters<typeof renderPreview>[1]),
    ).toThrow();
  });
});

describe("vision filmstrips", () => {
  it("places frames side by side with a 12px label header and 1px gaps", () => {
    const result = renderFilmstrip(
      [
        { image: art(), frame: 12 },
        { image: art(), frame: 3 },
      ],
      { scale: 4 },
    );
    expect(result.scale).toBe(4);
    expect([result.image.width, result.image.height]).toEqual([17, 16]);
    expect(result.frames).toEqual([
      { frame: 12, x: 0, y: 12, width: 8, height: 4 },
      { frame: 3, x: 9, y: 12, width: 8, height: 4 },
    ]);
    expect(ink(result.image, 0, 3, 7, 5)).toEqual([
      ".#..###",
      "##....#",
      ".#..###",
      ".#..#..",
      "###.###",
    ]);
    expect(pixel(result.image, 0, 12)).toEqual(red);
    expect(pixel(result.image, 7, 15)).toEqual(blue);
    expect(pixel(result.image, 8, 15)).toEqual([255, 255, 255, 255]);
    expect(pixel(result.image, 9, 12)).toEqual(red);
  });

  it("reserves readable label space independently of narrow artwork", () => {
    const { image, frames } = renderFilmstrip(
      [
        { image: art(), frame: 12 },
        { image: art(), frame: 3 },
      ],
      { scale: 1 },
    );
    expect([image.width, image.height]).toEqual([11, 13]);
    expect(frames).toEqual([
      { frame: 12, x: 0, y: 12, width: 2, height: 1 },
      { frame: 3, x: 8, y: 12, width: 2, height: 1 },
    ]);
    expect(ink(image, 0, 3, 7, 5)).toEqual([".#..###", "##....#", ".#..###", ".#..#..", "###.###"]);
    expect(ink(image, 8, 3, 3, 5)).toEqual(["###", "..#", "###", "..#", "###"]);
    expect(pixel(image, 8, 12)).toEqual(red);
    expect(pixel(image, 9, 12)).toEqual(blue);
    const wide = renderFilmstrip([{ image: art(), frame: 123456 }], { scale: 1 });
    expect(wide.image.width).toBe(23);
    expect(ink(wide.image, 0, 3, 3, 5)).toEqual([".#.", "##.", ".#.", ".#.", "###"]);
  });

  it("caps 32 frames and reduces scale using the entire strip and header", () => {
    const frames = Array.from({ length: 32 }, (_, frame) => ({
      image: createRgbaBuffer(20, 1),
      frame,
    }));
    const result = renderFilmstrip(frames, { scale: 16 });
    expect([result.scale, result.image.width, result.image.height]).toEqual([1, 671, 13]);
    expect(renderFilmstrip([{ image: art(), frame: 0 }]).scale).toBe(16);
    expect(
      renderFilmstrip([{ image: createRgbaBuffer(1, 506), frame: 0 }], { scale: 9 }).scale,
    ).toBe(2);
    expect(() => renderFilmstrip([...frames, frames[0] as (typeof frames)[number]])).toThrow(/32/i);
    expect(() =>
      renderFilmstrip(
        Array.from({ length: 32 }, () => ({ image: art(), frame: Number.MAX_SAFE_INTEGER })),
        { scale: 1 },
      ),
    ).toThrow(/fewer frames/i);
  });

  it("preflights empty, differing, malformed or unfit frames before rendering", () => {
    expect(() => renderFilmstrip([])).toThrow();
    expect(() => renderFilmstrip([{ image: art(), frame: -1 }])).toThrow();
    expect(() => renderFilmstrip([{ image: art(), frame: 0.5 }])).toThrow();
    expect(() =>
      renderFilmstrip([
        { image: art(), frame: 0 },
        { image: createRgbaBuffer(1, 2), frame: 1 },
      ]),
    ).toThrow(/dimensions|size/i);
    expect(() =>
      renderFilmstrip([
        { image: createRgbaBuffer(513, 1), frame: 0 },
        { image: createRgbaBuffer(513, 1), frame: 1 },
      ]),
    ).toThrow(/smaller region/i);
    expect(() => renderFilmstrip([{ image: createRgbaBuffer(1, 1013), frame: 0 }])).toThrow(
      /smaller region/i,
    );
    expect(() => renderFilmstrip([{ image: art(), frame: 0 }], { scale: 0 })).toThrow();
    expect(() =>
      renderFilmstrip([{ image: createIndexedBuffer(1, 1) as unknown as RgbaBuffer, frame: 0 }]),
    ).toThrow();
  });
});
