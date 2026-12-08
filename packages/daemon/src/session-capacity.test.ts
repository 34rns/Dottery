import {
  createCel,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  serializeProject,
} from "@dottery/core";
import { expect, test, vi } from "vitest";

vi.mock("./config.js", async (original) => ({
  ...(await original<typeof import("./config.js")>()),
  MAX_SNAPSHOT_BYTES: 20000,
}));
const { ProjectSession } = await import("./session.js");

function fixture() {
  return createProject({
    id: "capacity-project",
    createdAt: "2026-12-08T00:00:00.000Z",
    palettes: [createPalette({ id: "palette" })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 16,
        height: 16,
        paletteId: "palette",
        layers: [createLayer({ id: "layer" })],
        cels: [createCel({ layerId: "layer", frameIndex: 0, buffer: createRgbaBuffer(16, 16) })],
      }),
    ],
  });
}

test("an edit that would exceed resync capacity rejects before project history or revision changes", () => {
  const session = new ProjectSession(fixture());
  session.apply(
    {
      type: "SetPixels",
      params: {
        target: { spriteId: "sprite", layerId: "layer", frameIndex: 0 },
        pixels: [{ x: 0, y: 0, color: { r: 23, g: 0, b: 0, a: 255 } }],
      },
    },
    "user",
    "Pixel",
  );
  session.undo("user");
  const before = serializeProject(session.project),
    history = session.historyState(),
    revision = session.revision;
  expect(() =>
    session.apply(
      {
        type: "Batch",
        params: {
          commands: Array.from({ length: 200 }, () => ({
            type: "DuplicateFrame",
            params: { spriteId: "sprite", frameIndex: 0 },
          })),
        },
      },
      "ai:capacity",
    ),
  ).toThrow(/snapshot|capacity|transport/i);
  expect(serializeProject(session.project)).toBe(before);
  expect(session.historyState()).toEqual(history);
  expect(session.revision).toBe(revision);
  expect(() => session.snapshot()).not.toThrow();
  session.redo("user");
  expect(session.project.sprites[0]?.cels[0]?.buffer.data[0]).toBe(23);
});
