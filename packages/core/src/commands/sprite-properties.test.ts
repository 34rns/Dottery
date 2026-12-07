import { expect, test } from "vitest";
import {
  createCel,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import { serializeProject } from "../model/serialization.js";
import { createCommand, History } from "./index.js";

function fixture() {
  return createProject({
    palettes: [createPalette({ id: "palette" })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 1,
        height: 1,
        paletteId: "palette",
        layers: [createLayer({ id: "ink", locked: true })],
        cels: [
          createCel({
            layerId: "ink",
            frameIndex: 0,
            buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([1, 2, 3, 255])),
          }),
        ],
      }),
    ],
  });
}
test("sprite metadata is one reversible command without touching locked pixel content", () => {
  const project = fixture();
  const history = new History(project);
  const before = serializeProject(project);
  history.execute({
    type: "SetSpriteProperties",
    params: {
      spriteId: "sprite",
      name: "Revised",
      gridSettings: { w: 3, h: 4, offsetX: -1, offsetY: 2 },
      pixelAspect: { x: 2, y: 1 },
    },
  });
  expect(project.sprites[0]).toMatchObject({
    name: "Revised",
    gridSettings: { w: 3, h: 4, offsetX: -1, offsetY: 2 },
    pixelAspect: { x: 2, y: 1 },
  });
  expect([...(project.sprites[0]?.cels[0]?.buffer.data ?? [])]).toEqual([1, 2, 3, 255]);
  const after = serializeProject(project);
  expect(history.undoCount).toBe(1);
  history.undo();
  expect(serializeProject(project)).toBe(before);
  history.redo();
  expect(serializeProject(project)).toBe(after);
});
test.each([
  { pixelAspect: { x: 0, y: 1 } },
  { pixelAspect: { x: 1.5, y: 1 } },
  { gridSettings: { w: 0, h: 1, offsetX: 0, offsetY: 0 } },
  { name: " " },
  { width: 5 },
])("invalid sprite metadata is rejected atomically: %j", (params) => {
  const project = fixture();
  const before = serializeProject(project);
  expect(() =>
    createCommand({ type: "SetSpriteProperties", params: { spriteId: "sprite", ...params } }).apply(
      project,
    ),
  ).toThrow();
  expect(serializeProject(project)).toBe(before);
});
