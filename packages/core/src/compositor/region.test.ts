/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain these records. */
import { describe, expect, test } from "vitest";
import {
  createCel,
  createFrame,
  createLayer,
  createLinkedCel,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import { blendModeSchema, type RgbaBuffer } from "../model/schemas.js";
import { Compositor, compositeLayers } from "./index.js";

function fixture() {
  const owner = createCel({
    layerId: "back",
    frameIndex: 0,
    x: -1,
    y: 1,
    buffer: createRgbaBuffer(
      3,
      2,
      new Uint8ClampedArray([
        8, 9, 7, 0, 64, 128, 192, 96, 64, 128, 192, 96, 64, 128, 192, 96, 64, 128, 192, 96, 64, 128,
        192, 96,
      ]),
    ),
  });
  return createSprite({
    id: "sprite",
    width: 4,
    height: 4,
    paletteId: "palette",
    layers: [
      createLayer({ id: "back" }),
      createLayer({ id: "group", type: "group", opacity: 197 }),
      createLayer({ id: "front", parentId: "group" }),
      createLayer({ id: "hidden", visible: false }),
    ],
    frames: [createFrame(), createFrame({ index: 1 })],
    cels: [
      owner,
      createLinkedCel(owner, { layerId: "back", frameIndex: 1, x: 1, y: -1 }),
      createCel({
        layerId: "front",
        frameIndex: 0,
        buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([208, 63, 117, 161])),
        x: 1,
        y: 1,
      }),
    ],
  });
}
function crop(full: RgbaBuffer, x: number, y: number, width: number, height: number) {
  const result: number[] = [];
  for (let row = y; row < y + height; row++)
    result.push(
      ...full.data.subarray((row * full.width + x) * 4, (row * full.width + x + width) * 4),
    );
  return result;
}
describe("bounded exact region compositing", () => {
  test("isolates selected group regions before allocation and preserves exact opacity", () => {
    const sprite = fixture();
    sprite.width = sprite.height = 2048;
    const region = { x: 1, y: 1, width: 1, height: 1 };
    const output = compositeLayers(sprite, 0, ["group"], { region });
    expect([output.width, output.height, output.data.byteLength]).toEqual([1, 1, 4]);
    expect(Array.from(output.data)).toEqual([208, 63, 117, 124]);
    output.data.fill(0);
    expect(Array.from(compositeLayers(sprite, 0, ["group"], { region }).data)).toEqual([
      208, 63, 117, 124,
    ]);
    for (const invalid of [
      { ...region, x: 0.5 },
      { ...region, x: 2048 },
      { ...region, width: 0 },
      { ...region, extra: true },
    ])
      expect(() => compositeLayers(sprite, 0, ["group"], { region: invalid })).toThrow();
  });

  test.each(blendModeSchema.options)(
    "matches full isolated groups, offsets and onion skins with %s",
    (mode) => {
      const sprite = fixture();
      sprite.layers[1]!.blendMode = mode;
      const engine = new Compositor();
      const options = {
        onionSkin: {
          previous: 1,
          next: 1,
          opacity: 127,
          previousTint: { r: 255, g: 0, b: 0, a: 151 },
          nextTint: { r: 0, g: 0, b: 255, a: 99 },
        },
      };
      for (const frame of [0, 1]) {
        const full = engine.composite(sprite, frame, options);
        const region = engine.compositeRegion(
          sprite,
          frame,
          { x: 1, y: 1, width: 2, height: 2 },
          options,
        );
        expect([region.width, region.height, region.data.byteLength]).toEqual([2, 2, 16]);
        expect(Array.from(region.data)).toEqual(crop(full, 1, 1, 2, 2));
        region.data.fill(255);
        expect(
          Array.from(
            engine.compositeRegion(sprite, frame, { x: 1, y: 1, width: 2, height: 2 }, options)
              .data,
          ),
        ).toEqual(crop(full, 1, 1, 2, 2));
      }
    },
  );

  test("has literal blend bytes and keeps region allocations bounded on a 2048 canvas", () => {
    const sprite = fixture();
    sprite.width = sprite.height = 2048;
    const engine = new Compositor();
    expect(
      Array.from(engine.compositeRegion(sprite, 0, { x: 1, y: 1, width: 1, height: 1 }).data),
    ).toEqual([167, 81, 138, 174]);
    expect(engine.cacheBytes).toBeLessThanOrEqual(16);
    expect(
      Array.from(engine.compositeRegion(sprite, 1, { x: 2, y: 0, width: 1, height: 1 }).data),
    ).toEqual([64, 128, 192, 96]);
  });

  test.each([
    { x: -1, y: 0, width: 1, height: 1 },
    { x: 0.5, y: 0, width: 1, height: 1 },
    { x: 0, y: 0, width: 0, height: 1 },
    { x: 3, y: 3, width: 2, height: 1 },
    { x: 0, y: 0, width: 1, height: Number.NaN },
    { x: 0, y: 0, width: 1, height: 1, extra: 1 },
  ])("rejects malformed or out of bounds rectangles %#", (rect) => {
    expect(() => new Compositor().compositeRegion(fixture(), 0, rect)).toThrow();
  });

  test("crops indexed tiles with rotation/flips and validates hidden indices outside the region", () => {
    const sprite = fixture();
    sprite.colorMode = "indexed";
    sprite.layers = [createLayer({ id: "tiles", type: "tilemap" })];
    sprite.cels = [];
    sprite.tilemaps = [
      {
        layerId: "tiles",
        tileWidth: 2,
        tileHeight: 2,
        columns: 2,
        rows: 2,
        tiles: [{ colorMode: "indexed", width: 2, height: 2, data: new Uint8Array([0, 1, 2, 3]) }],
        cells: [
          { tileIndex: 0, rotate90: true, flipX: true, flipY: false },
          { tileIndex: 0, rotate90: false, flipX: false, flipY: true },
          null,
          { tileIndex: 0, rotate90: true, flipX: false, flipY: true },
        ],
      },
    ];
    const palette = {
      id: "palette",
      name: "Palette",
      colors: [
        { r: 99, g: 88, b: 77, a: 0 },
        { r: 255, g: 0, b: 0, a: 255 },
        { r: 0, g: 255, b: 0, a: 127 },
        { r: 0, g: 0, b: 255, a: 255 },
      ],
    };
    const engine = new Compositor();
    // First tile is the transpose: [0,2;1,3]. Second is [2,3;0,1].
    expect(
      Array.from(
        engine.compositeRegion(sprite, 0, { x: 1, y: 0, width: 2, height: 2 }, { palette }).data,
      ),
    ).toEqual([0, 255, 0, 127, 0, 255, 0, 127, 0, 0, 255, 255, 0, 0, 0, 0]);
    const full = engine.composite(sprite, 0, { palette });
    expect(
      Array.from(
        engine.compositeRegion(sprite, 0, { x: 1, y: 1, width: 3, height: 3 }, { palette }).data,
      ),
    ).toEqual(crop(full, 1, 1, 3, 3));
    sprite.layers[0]!.visible = false;
    sprite.tilemaps[0]!.tiles[0]!.data[0] = 4;
    expect(() =>
      engine.compositeRegion(sprite, 0, { x: 3, y: 3, width: 1, height: 1 }, { palette }),
    ).toThrow(/index/);
  });

  test("renders small regions in a sparse 2048 sprite with 100 layers and 100 frames", () => {
    const owner = createCel({
      layerId: "layer0",
      frameIndex: 0,
      buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([13, 17, 19, 255])),
    });
    const sprite = createSprite({
      id: "large",
      width: 2048,
      height: 2048,
      paletteId: "palette",
      layers: Array.from({ length: 100 }, (_, i) => createLayer({ id: `layer${i}` })),
      frames: Array.from({ length: 100 }, (_, index) => createFrame({ index })),
      cels: [
        owner,
        ...Array.from({ length: 99 }, (_, i) =>
          createLinkedCel(owner, {
            layerId: `layer${i + 1}`,
            frameIndex: i + 1,
            x: i + 1,
            y: i + 1,
          }),
        ),
      ],
    });
    const engine = new Compositor();
    expect(
      Array.from(engine.compositeRegion(sprite, 99, { x: 99, y: 99, width: 1, height: 1 }).data),
    ).toEqual([13, 17, 19, 255]);
    expect(engine.cacheBytes).toBe(8);
  });
});
