import { encodeBase64 } from "../model/base64.js";
import { cloneProject } from "../model/clone.js";
import {
  createCel,
  createFrame,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import { type Cel, type PixelBuffer, type Project, projectSchema } from "../model/schemas.js";
import { applyStructureCommand, type StructureCommandData } from "./index.js";

export function fixture(): Project {
  const owner = createCel({
    layerId: "a",
    frameIndex: 0,
    x: -2,
    y: 1,
    buffer: createRgbaBuffer(2, 1, Uint8ClampedArray.from([255, 0, 0, 255, 0, 0, 0, 0])),
  });
  return createProject({
    id: "project",
    name: "Fixture",
    createdAt: "2026-12-07T00:00:00.000Z",
    palettes: [createPalette({ id: "palette" })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 4,
        height: 3,
        paletteId: "palette",
        layers: [createLayer({ id: "a", name: "A" }), createLayer({ id: "b", name: "B" })],
        frames: [
          createFrame({ index: 0, durationMs: 10 }),
          createFrame({ index: 1, durationMs: 20 }),
          createFrame({ index: 2, durationMs: 30 }),
        ],
        cels: [
          owner,
          createLinkedCel(owner, { layerId: "a", frameIndex: 1, x: 3, y: -1 }),
          createLinkedCel(owner, { layerId: "b", frameIndex: 2, x: 1, y: 2 }),
        ],
        tags: [
          { name: "Walk", from: 0, to: 1, direction: "pingpong", repeat: 2 },
          { name: "Last", from: 2, to: 2, direction: "reverse", repeat: 0 },
        ],
      }),
    ],
  });
}

export function stage(project: Project, command: StructureCommandData): Project {
  const working = cloneProject(project);
  applyStructureCommand(working, command);
  projectSchema.parse(working);
  return working;
}

export function serialized(buffer: PixelBuffer) {
  return {
    colorMode: buffer.colorMode,
    width: buffer.width,
    height: buffer.height,
    encoding: "base64" as const,
    data: encodeBase64(buffer.data),
  };
}

export function cel(project: Project, layerId: string, frameIndex: number): Cel {
  const found = project.sprites[0]?.cels.find(
    (item) => item.layerId === layerId && item.frameIndex === frameIndex,
  );
  if (!found) throw new Error("Fixture cel missing");
  return found;
}

export function sprite(project: Project) {
  const found = project.sprites[0];
  if (!found) throw new Error("Fixture sprite missing");
  return found;
}
