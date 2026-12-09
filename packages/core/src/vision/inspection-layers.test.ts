import { assert, expect, it } from "vitest";
import {
  createCel,
  createFrame,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import type { Cel, Layer } from "../model/schemas.js";
import { renderLayerInspection } from "./inspection-layers.js";

function fixture(width: number, height: number, layers: Layer[], cels: Cel[], frameCount = 1) {
  const palette = createPalette({ id: "palette" });
  return createProject({
    palettes: [palette],
    sprites: [
      createSprite({
        id: "sprite",
        width,
        height,
        paletteId: palette.id,
        layers,
        cels,
        frames: Array.from({ length: frameCount }, (_, index) => createFrame({ index })),
      }),
    ],
  });
}

it("rejects overlapping group renders above the aggregate pixel budget even when the sheet fits", () => {
  const groups = Array.from({ length: 24 }, (_, index) =>
    createLayer({
      id: `group-${index}`,
      type: "group",
      visible: index !== 0,
      blendMode: index === 0 ? "erase" : "normal",
      ...(index === 0 ? {} : { parentId: `group-${index - 1}` }),
    }),
  );
  const leaves = Array.from({ length: 6 }, (_, index) =>
    createLayer({
      id: `leaf-${index}`,
      parentId: "group-23",
      blendMode: index === 5 ? "erase" : "normal",
    }),
  );
  const cels = leaves.map(({ id }) =>
    createCel({
      layerId: id,
      frameIndex: 0,
      buffer: createRgbaBuffer(1, 1, Uint8ClampedArray.of(255, 0, 0, 255)),
    }),
  );
  const project = fixture(192, 192, [...groups, ...leaves], cels);
  const options = { layers: groups.map(({ id }) => id), scale: 1 };
  expect(() => renderLayerInspection(project, "sprite", 0, options)).toThrow(
    /16,777,216 pixel visits/i,
  );

  const leaf = project.sprites[0]?.layers.find(({ id }) => id === "leaf-0");
  assert(leaf);
  leaf.visible = false;
  expect(renderLayerInspection(project, "sprite", 0, options).tiles).toHaveLength(24);
});

it("bounds repeated ownership validation for valid disjoint views of one backing buffer", () => {
  const layers = Array.from({ length: 24 }, (_, index) => createLayer({ id: `layer-${index}` }));
  const project = fixture(1, 1, layers, [], 600);
  const [sprite] = project.sprites;
  assert(sprite);
  const data = new Uint8ClampedArray(600 * 4);
  sprite.cels = sprite.frames.map(({ index }) => ({
    layerId: "layer-0",
    frameIndex: index,
    x: 0,
    y: 0,
    buffer: {
      colorMode: "rgba",
      width: 1,
      height: 1,
      data: data.subarray(index * 4, index * 4 + 4),
    },
  }));
  expect(() => renderLayerInspection(project, "sprite", 0, { scale: 1 })).toThrow(
    /4,194,304 record visits/i,
  );
});

it("preserves exact cropped contributions from hidden roots, nested erasers and solo masks", () => {
  const red = [255, 0, 0, 255];
  const blue = [0, 0, 255, 255];
  const green = [0, 255, 0, 255];
  const clear = [0, 0, 0, 0];
  const layers = [
    createLayer({ id: "outer", type: "group", visible: false, blendMode: "erase" }),
    createLayer({ id: "inner", type: "group", parentId: "outer" }),
    createLayer({ id: "paint", parentId: "inner" }),
    createLayer({ id: "erase", parentId: "inner", blendMode: "erase" }),
    createLayer({ id: "hidden", parentId: "inner", visible: false }),
  ];
  const cels = [
    createCel({
      layerId: "paint",
      frameIndex: 0,
      buffer: createRgbaBuffer(4, 1, new Uint8ClampedArray([...red, ...red, ...red, ...red])),
    }),
    createCel({
      layerId: "erase",
      frameIndex: 0,
      x: 2,
      buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray(blue)),
    }),
    createCel({
      layerId: "hidden",
      frameIndex: 0,
      x: 1,
      buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray(green)),
    }),
  ];
  const project = fixture(4, 2, layers, cels);
  const {
    image,
    tiles,
    layers: metadata,
  } = renderLayerInspection(project, "sprite", 0, {
    layers: ["outer", "erase", "hidden"],
    region: { x: 1, y: 0, width: 3, height: 1 },
    scale: 1,
  });
  expect(metadata.map(({ id, visible, blendMode }) => [id, visible, blendMode])).toEqual([
    ["outer", false, "erase"],
    ["erase", true, "erase"],
    ["hidden", false, "normal"],
  ]);
  expect(
    tiles.map(({ contentRect: { x, y, width } }) => {
      const start = (y * image.width + x) * 4;
      return Array.from(image.data.subarray(start, start + width * 4));
    }),
  ).toEqual([
    [...red, ...clear, ...red],
    [...clear, ...blue, ...clear],
    [...green, ...clear, ...clear],
  ]);
});
