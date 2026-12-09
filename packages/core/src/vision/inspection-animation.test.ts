import { assert, describe, expect, it } from "vitest";
import { composite } from "../compositor/index.js";
import { encodePng, type RasterImage } from "../formats/png.js";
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
import { createReferenceAsset } from "../model/reference.js";
import type { Cel, Layer } from "../model/schemas.js";
import { serializeProject } from "../model/serialization.js";
import type { Rect } from "../raster/internal.js";
import { renderAnimationInspection } from "./inspection-animation.js";
import { renderFilmstrip } from "./render.js";

const clear = [0, 0, 0, 0];
const red = [255, 0, 0, 255];
const green = [0, 255, 0, 255];
const blue = [0, 0, 255, 255];
const yellow = [255, 255, 0, 255];
const palette = createPalette({ id: "palette" });

function projectWith(
  width: number,
  height: number,
  frameCount: number,
  cels: Cel[] = [],
  layers: Layer[] = [createLayer({ id: "art" })],
) {
  return createProject({
    palettes: [palette],
    sprites: [
      createSprite({
        id: "sprite",
        width,
        height,
        paletteId: palette.id,
        frames: Array.from({ length: frameCount }, (_, index) => createFrame({ index })),
        layers,
        cels,
      }),
    ],
  });
}

function cel(frameIndex: number, x: number, colors: number[][], layerId = "art") {
  return createCel({
    layerId,
    frameIndex,
    x,
    buffer: createRgbaBuffer(colors.length, 1, new Uint8ClampedArray(colors.flat())),
  });
}

function colorRows(image: RasterImage, rect: Rect) {
  return Array.from({ length: rect.height }, (_, dy) => {
    const start = ((rect.y + dy) * image.width + rect.x) * 4;
    return Array.from(image.data.slice(start, start + rect.width * 4));
  });
}

function animationFixture() {
  const project = projectWith(
    4,
    1,
    4,
    [
      cel(0, 0, [red, clear, [255, 0, 0, 128]]),
      cel(1, 1, [green]),
      cel(2, 1, [blue, blue, blue]),
      cel(3, 0, [yellow]),
      cel(0, 3, [green], "guide-child"),
      cel(1, 0, [blue], "guide-child"),
    ],
    [
      createLayer({ id: "art" }),
      createLayer({ id: "guide-child", parentId: "guide" }),
      createLayer({ id: "guide", type: "group", isGuide: true }),
    ],
  );
  const asset = createReferenceAsset(
    encodePng({ width: 1, height: 1, data: new Uint8ClampedArray(green) }),
    "image/png",
  );
  project.assets = { [asset.assetId]: asset.asset };
  const [sprite] = project.sprites;
  assert(sprite);
  sprite.references = [
    {
      id: "reference",
      name: "Reference",
      assetId: asset.assetId,
      x: 2,
      y: 0,
      scale: 1,
      rotation: 0,
      flipH: false,
      flipV: false,
      opacity: 100,
      placement: "above",
      locked: false,
      visible: true,
      sourceInfo: { width: 1, height: 1, hash: asset.assetId, mime: "image/png" },
    },
  ];
  return project;
}

describe("animation inspection", () => {
  it("keeps the legacy filmstrip bytes, guides, and repeated frame order for plain calls", () => {
    const project = animationFixture();
    const [sprite] = project.sprites;
    assert(sprite);
    const frames = [3, 1, 1];
    const legacy = renderFilmstrip(
      frames.map((frame) => ({ frame, image: composite(sprite, frame, { palette }) })),
      { scale: 2 },
    );
    const output = renderAnimationInspection(project, sprite.id, frames, { scale: 2 });
    expect(output).toEqual(legacy);
    const rows = output.frames.map((rect) => colorRows(output.image, rect));
    expect(rows[1]).toEqual(
      Array(2).fill([blue, blue, green, green, clear, clear, clear, clear].flat()),
    );
  });

  it("puts the actual timeline neighbors behind current art and excludes guide subtrees", () => {
    const project = animationFixture();
    const before = serializeProject(project);
    const { image, frames } = renderAnimationInspection(project, "sprite", [1, 3], {
      scale: 1,
      onion: true,
    });
    expect(frames).toEqual([
      { frame: 1, x: 0, y: 12, width: 4, height: 1 },
      { frame: 3, x: 5, y: 12, width: 4, height: 1 },
    ]);
    expect(frames.map((rect) => colorRows(image, rect))).toEqual([
      [[255, 64, 64, 96, ...green, 109, 113, 210, 126, 64, 128, 255, 96]],
      [[...yellow, 255, 64, 64, 96, 255, 64, 64, 96, 255, 64, 64, 96]],
    ]);
    expect(serializeProject(project)).toBe(before);
  });

  it("draws exact native-pixel motion lines and hard marks using each linked cel's own offset", () => {
    const owner = cel(0, 0, [clear, clear]);
    const cels = [
      owner,
      createLinkedCel(owner, { layerId: "art", frameIndex: 1, x: 1 }),
      createLinkedCel(owner, { layerId: "art", frameIndex: 2, x: 2, y: 2 }),
    ];
    const project = projectWith(4, 3, 3, cels);
    const before = serializeProject(project);
    const output = renderAnimationInspection(project, "sprite", [2, 0, 1], {
      scale: 2,
      motionPath: { layer: "art", x: 1, y: 0 },
    });
    expect(output.motionPath).toEqual({
      layer: "art",
      anchor: { x: 1, y: 0 },
      points: [
        { frame: 2, point: { x: 3, y: 2 } },
        { frame: 0, point: { x: 1, y: 0 } },
        { frame: 1, point: { x: 2, y: 0 } },
      ],
    });
    const colors: Record<string, number[]> = {
      ".": clear,
      t: [0, 210, 255, 255],
      X: [255, 200, 0, 255],
    };
    const goldens = [
      [".tt.", "..t.", "...X"],
      [".Xt.", "..t.", "...t"],
      [".tX.", "..t.", "...t"],
    ];
    expect(output.frames.map((rect) => colorRows(output.image, rect))).toEqual(
      goldens.map((rows) =>
        rows.flatMap((row) => {
          const pixels = Array.from(row).flatMap((symbol) => {
            const rgba = colors[symbol];
            assert(rgba);
            return [...rgba, ...rgba];
          });
          return [pixels, pixels];
        }),
      ),
    );
    expect(serializeProject(project)).toBe(before);
    expect(output).toEqual(
      renderAnimationInspection(project, "sprite", [2, 0, 1], {
        scale: 2,
        motionPath: { layer: "art", x: 1, y: 0 },
      }),
    );
  });

  it("reports missing, short, and off-canvas cel positions without inventing connecting lines", () => {
    const project = projectWith(4, 1, 5, [
      cel(0, -1, [clear, clear]),
      cel(2, 2, [clear, clear]),
      cel(3, 0, [clear]),
      cel(4, Number.MAX_SAFE_INTEGER - 1, [clear, clear]),
    ]);
    const output = renderAnimationInspection(project, "sprite", [0, 1, 2, 3, 4], {
      scale: 1,
      motionPath: { layer: "art", x: 1, y: 0 },
    });
    expect(output.motionPath?.points).toEqual([
      { frame: 0, point: { x: 0, y: 0 } },
      { frame: 1, point: null },
      { frame: 2, point: { x: 3, y: 0 } },
      { frame: 3, point: null },
      { frame: 4, point: { x: Number.MAX_SAFE_INTEGER, y: 0 } },
    ]);
    const blank = [...clear, ...clear, ...clear, ...clear];
    expect(output.frames.map((rect) => colorRows(output.image, rect)[0])).toEqual([
      [255, 200, 0, 255, ...clear, ...clear, ...clear],
      blank,
      [...clear, ...clear, ...clear, 255, 200, 0, 255],
      blank,
      blank,
    ]);
  });

  it("clips lines from distant endpoints without rounding the Bresenham phase or scanning the distance", () => {
    const limit = Number.MAX_SAFE_INTEGER;
    const first = { ...cel(0, -limit, [clear]), y: -1 };
    const last = { ...cel(2, limit, [clear]), y: 2 };
    const project = projectWith(4, 3, 3, [first, cel(1, 3, [clear]), last]);
    const result = renderAnimationInspection(project, "sprite", [2, 1, 0], {
      scale: 1,
      motionPath: { layer: "art", x: 0, y: 0 },
      loopSeam: true,
    });
    expect(result.loopSeam).toEqual({ fromFrame: 0, toFrame: 2 });
    expect(result.motionPath?.points).toEqual([
      { frame: 2, point: { x: limit, y: 2 } },
      { frame: 1, point: { x: 3, y: 0 } },
      { frame: 0, point: { x: -limit, y: -1 } },
    ]);
    const blanks = Array(4).fill(clear).flat();
    const trail = Array(4).fill([0, 210, 255, 255]).flat();
    expect(result.frames.map((rect) => colorRows(result.image, rect))).toEqual([
      [blanks, trail, blanks],
      [blanks, trail, blanks],
    ]);
  });

  it("renders the last-to-first seam of the requested playback sequence at exact positions", () => {
    const project = animationFixture();
    const { image, frames, loopSeam } = renderAnimationInspection(project, "sprite", [3, 0, 2], {
      scale: 1,
      loopSeam: true,
    });
    expect(loopSeam).toEqual({ fromFrame: 2, toFrame: 3 });
    expect(frames).toEqual([
      { frame: 2, x: 0, y: 12, width: 4, height: 1 },
      { frame: 3, x: 5, y: 12, width: 4, height: 1 },
    ]);
    expect([image.width, image.height]).toEqual([9, 13]);
    expect(colorRows(image, { x: 0, y: 12, width: 9, height: 1 })).toEqual([
      [
        ...clear,
        ...blue,
        ...blue,
        ...blue,
        255,
        255,
        255,
        255,
        ...yellow,
        ...clear,
        ...clear,
        ...clear,
      ],
    ]);
    const singleton = renderAnimationInspection(project, "sprite", [1], {
      scale: 1,
      loopSeam: true,
    });
    expect(singleton.frames.map(({ frame }) => frame)).toEqual([1, 1]);
    expect(singleton.frames.map((rect) => colorRows(singleton.image, rect))).toEqual([
      [[...clear, ...green, ...clear, ...clear]],
      [[...clear, ...green, ...clear, ...clear]],
    ]);
  });

  it("bounds inputs and caps integer scale using aggregate strip geometry", () => {
    const project = projectWith(200, 1, 3);
    const output = renderAnimationInspection(project, "sprite", [0, 1], { scale: 20 });
    expect([output.scale, output.image.width, output.image.height]).toEqual([2, 801, 14]);
    expect(() => renderAnimationInspection(project, "missing", [0])).toThrow(/sprite/i);
    expect(() => renderAnimationInspection(project, "sprite", [])).toThrow();
    expect(() => renderAnimationInspection(project, "sprite", Array(33).fill(0))).toThrow();
    expect(() => renderAnimationInspection(project, "sprite", [3])).toThrow(/frame/i);
    expect(() => renderAnimationInspection(project, "sprite", [0.5])).toThrow();
    expect(() => renderAnimationInspection(project, "sprite", [0], { scale: 0 })).toThrow();
    expect(() =>
      renderAnimationInspection(project, "sprite", [0], {
        motionPath: { layer: "art", x: -1, y: 0 },
      }),
    ).toThrow();
    expect(() =>
      renderAnimationInspection(project, "sprite", [0], {
        motionPath: { layer: "missing", x: 0, y: 0 },
      }),
    ).toThrow(/image layer/i);
    expect(() => renderAnimationInspection(projectWith(513, 1, 2), "sprite", [0, 1])).toThrow(
      /1024/i,
    );
    expect(() => renderAnimationInspection(projectWith(1, 1013, 1), "sprite", [0])).toThrow(
      /1024/i,
    );
  });

  it("preflights aggregate repeated compositor work on individually admissible art", () => {
    const groups = Array.from({ length: 15 }, (_, index) =>
      createLayer({ id: `group-${index}`, type: "group" }),
    );
    const project = projectWith(260, 1012, 3, [], groups);
    expect(() =>
      renderAnimationInspection(project, "sprite", [0, 1, 2], { scale: 1, onion: true }),
    ).toThrow(/composite work/i);
  });

  it("bounds repeated indexed validation and reuses output for repeated frame indices", () => {
    const project = projectWith(1, 1, 5);
    const [sprite] = project.sprites;
    assert(sprite);
    sprite.colorMode = "indexed";
    sprite.cels = [
      createCel({ layerId: "art", frameIndex: 0, buffer: createIndexedBuffer(2048, 2048) }),
    ];
    expect(() => renderAnimationInspection(project, "sprite", [0, 1, 2, 3, 4])).toThrow(
      /indexed validation work/i,
    );
    const frames = Array<number>(32).fill(0);
    const result = renderAnimationInspection(project, "sprite", frames, { scale: 1 });
    expect(result.frames.map(({ frame }) => frame)).toEqual(frames);
    expect([result.image.width, result.image.height]).toEqual([127, 13]);
  });
});
