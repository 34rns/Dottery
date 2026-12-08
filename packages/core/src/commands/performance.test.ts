/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain these records. */
import { describe, expect, test, vi } from "vitest";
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
import { serializeProject } from "../model/serialization.js";
import * as commands from "./index.js";

const target = { spriteId: "sprite", layerId: "owner", frameIndex: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
function fixture() {
  const owner = createCel({ layerId: "owner", frameIndex: 0, buffer: createRgbaBuffer(32, 32) });
  return createProject({
    id: "project",
    createdAt: "2026-12-07T00:00:00.000Z",
    palettes: [createPalette({ id: "palette" })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 32,
        height: 32,
        paletteId: "palette",
        layers: [
          createLayer({ id: "owner" }),
          createLayer({ id: "link" }),
          createLayer({ id: "other" }),
        ],
        frames: [createFrame(), createFrame({ index: 1 })],
        cels: [
          owner,
          createLinkedCel(owner, { layerId: "link", frameIndex: 1, x: -1, y: 2 }),
          createCel({ layerId: "other", frameIndex: 0, buffer: createRgbaBuffer(32, 32) }),
        ],
      }),
    ],
  });
}
const set = (x = 0, y = 0) => ({
  type: "SetPixels",
  params: { target, pixels: [{ x, y, color: red }] },
});

describe("P16 touched-owner staging and compact retention", () => {
  test("command, History and public replay copy only the touched owner's bytes once", () => {
    for (const path of ["command", "history", "replay"] as const) {
      const project = fixture();
      const owner = project.sprites[0]!.cels[0]!.buffer;
      const other = project.sprites[0]!.cels[2]!.buffer;
      const h = new commands.History(project);
      const patch = commands.createCommand(set()).apply(fixture());
      const allocations: number[] = [];
      const Native = Uint8ClampedArray;
      vi.stubGlobal(
        "Uint8ClampedArray",
        new Proxy(Native, {
          construct(arrayType, args) {
            const result = Reflect.construct(arrayType, args) as Uint8ClampedArray;
            allocations.push(result.byteLength);
            return result;
          },
        }),
      );
      try {
        if (path === "command") commands.createCommand(set()).apply(project);
        else if (path === "history") h.execute(set());
        else commands.applyPatch(project, patch);
      } finally {
        vi.unstubAllGlobals();
      }
      expect(allocations, path).toEqual([32 * 32 * 4]);
      expect(project.sprites[0]!.cels[0]!.buffer).toBe(owner);
      expect(project.sprites[0]!.cels[1]!.buffer.data).toBe(owner.data);
      expect(project.sprites[0]!.cels[2]!.buffer).toBe(other);
      expect(Array.from(owner.data.subarray(0, 4))).toEqual([255, 0, 0, 255]);
      expect(other.data.every((byte) => byte === 0)).toBe(true);
    }
  });

  test("retains dense edits compactly across tiles while returning owned version1 patches", () => {
    const project = fixture();
    project.sprites[0]!.cels[0]!.buffer.data.set([9, 8, 7, 0], (17 * 32 + 17) * 4);
    const before = serializeProject(project);
    const h = new commands.History(project);
    const patch = h.execute({
      type: "DrawRect",
      params: {
        target,
        rect: { x: 0, y: 0, width: 32, height: 32 },
        color: red,
        options: { filled: true },
      },
    });
    const after = serializeProject(project);
    expect(patch.version).toBe(1);
    expect(h.memoryUsageBytes).toBeGreaterThan(9 * 1024);
    expect(h.memoryUsageBytes).toBeLessThan(12_000);
    const retained = h.memoryUsageBytes;
    patch.changes.length = 0;
    const inverse = h.undo()!;
    expect(serializeProject(project)).toBe(before);
    expect(h.memoryUsageBytes).toBe(retained);
    inverse.changes.length = 0;
    const replay = cloneProject(project);
    commands.applyPatch(replay, h.redo()!);
    expect(serializeProject(replay)).toBe(after);
    expect(serializeProject(project)).toBe(after);
    h.undo();
    expect(serializeProject(project)).toBe(before);
  });

  test("late conflicts and locks leave every target and history stack untouched", () => {
    const project = fixture();
    const patch = commands
      .createCommand({
        type: "Batch",
        params: {
          commands: [
            set(),
            {
              type: "SetPixels",
              params: {
                target: { ...target, layerId: "other" },
                pixels: [{ x: 2, y: 2, color: red }],
              },
            },
          ],
        },
      })
      .apply(fixture());
    project.sprites[0]!.cels[2]!.buffer.data[264] = 12;
    const before = serializeProject(project);
    expect(() => commands.applyPatch(project, patch)).toThrow(/conflict/);
    expect(serializeProject(project)).toBe(before);
    const h = new commands.History(project);
    project.sprites[0]!.layers[1]!.locked = true;
    expect(() => h.execute(set())).toThrow(/locked/);
    expect(h.undoCount).toBe(0);
    project.sprites[0]!.layers[1]!.locked = false;
    project.sprites[0]!.cels[2]!.buffer = project.sprites[0]!.cels[0]!.buffer;
    expect(() => h.execute(set())).toThrow();
    expect(() => commands.createCommand(set()).apply(project)).toThrow();
    expect(() => commands.applyPatch(project, patch)).toThrow();
    expect(project.sprites[0]!.cels[0]!.buffer.data[0]).toBe(0);
  });

  test("maps all linked placements, clips before union and returns null for structural edits", () => {
    const project = fixture();
    const patch = commands
      .createCommand({ type: "Batch", params: { commands: [set(0, 0), set(2, 1)] } })
      .apply(project);
    expect(commands.pixelPatchRegions(project, patch)).toEqual([
      { spriteId: "sprite", frameIndex: 0, x: 0, y: 0, width: 3, height: 2 },
      { spriteId: "sprite", frameIndex: 1, x: 1, y: 3, width: 1, height: 1 },
    ]);
    expect(
      commands.pixelPatchRegions(project, { version: 1, projectId: project.id, changes: [] }),
    ).toEqual([]);
    const structural = commands
      .createCommand({
        type: "RenameLayer",
        params: { spriteId: "sprite", layerId: "owner", name: "Ink" },
      })
      .apply(project);
    expect(commands.pixelPatchRegions(project, structural)).toBeNull();
  });

  test("compact tiles restore partial edge tiles and late transaction conflicts exactly", () => {
    const project = fixture();
    const owner = project.sprites[0]!.cels[0]!;
    owner.buffer = createRgbaBuffer(31, 17);
    project.sprites[0]!.cels[1]!.buffer = owner.buffer;
    owner.buffer.data.set([9, 8, 7, 0], (16 * 31 + 30) * 4);
    const before = serializeProject(project);
    const h = new commands.History(project);
    h.begin("Edges");
    h.execute(set(30, 16));
    h.execute(set(16, 0));
    h.commit();
    const after = serializeProject(project);
    owner.buffer.data[16 * 4] = 12;
    const corrupt = serializeProject(project);
    expect(() => h.undo()).toThrow(/conflict/);
    expect(serializeProject(project)).toBe(corrupt);
    expect(h.undoCount).toBe(1);
    owner.buffer.data[16 * 4] = 255;
    h.undo();
    expect(serializeProject(project)).toBe(before);
    h.redo();
    expect(serializeProject(project)).toBe(after);
  });
});
