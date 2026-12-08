import { createLayer, createRgbaBuffer, serializeProject } from "@dottery/core";
import { History, serializeBuffer } from "@dottery/core/commands";
import { renderFrames, serializeRasterImage } from "@dottery/core/formats";
import { describe, expect, it } from "vitest";
import { createDemoProject } from "../demo.js";
import type { ToolSample } from "../tools/types.js";
import { createTilemapAction, editTilePixelAction } from "./actions.js";
import { createTileStampTool } from "./stamp.js";

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Missing fixture value");
  return value;
}

const sample = (x: number, y: number, button = 0): ToolSample => ({
  x,
  y,
  button,
  pressure: 1,
  shiftKey: false,
  ctrlKey: false,
  altKey: false,
});
function setup() {
  const project = createDemoProject();
  const history = new History(project);
  const sprite = required(project.sprites[0]);
  const action = createTilemapAction(sprite, 0, required(sprite.layers[0]).id, 2, 2, false);
  history.execute(action.command);
  history.execute(
    editTilePixelAction(required(project.sprites[0]), action.layerId, 0, 0, 0, {
      r: 255,
      g: 0,
      b: 0,
      a: 255,
    }),
  );
  let errors: string[] = [];
  const tool = createTileStampTool({
    project,
    spriteId: sprite.id,
    layerId: action.layerId,
    getRef: () => ({ tileIndex: 0, flipX: false, flipY: false, rotate90: false }),
    commit: (command) => history.execute(command),
    error: (message) => {
      errors = [...errors, message];
    },
  });
  return { project, history, tool, layerId: action.layerId, errors: () => errors };
}
describe("tile stamp UI commands", () => {
  it("tile drag previews retain visible guide pixels", () => {
    const { project, history, tool, errors } = setup();
    const sprite = required(project.sprites[0]);
    history.execute({
      type: "Batch",
      params: {
        commands: [
          {
            type: "AddLayer",
            params: { spriteId: sprite.id, layer: createLayer({ id: "guide", isGuide: true }) },
          },
          {
            type: "SetCel",
            params: {
              target: { spriteId: sprite.id, layerId: "guide", frameIndex: 0 },
              x: 6,
              y: 6,
              buffer: serializeBuffer(
                createRgbaBuffer(1, 1, new Uint8ClampedArray([0, 0, 255, 255])),
              ),
            },
          },
        ],
      },
    });
    expect(tool.onPointerDown(sample(0, 0))).toBe(true);
    const image = required(tool.drawOverlay());
    expect(
      Array.from(image.data.slice((6 * image.width + 6) * 4, (6 * image.width + 6 + 1) * 4)),
    ).toEqual([0, 0, 255, 255]);
    tool.onPointerUp(sample(0, 0));
    expect(errors()).toEqual([]);
  });

  it("appends sheet frames without resizing or losing an existing tilemap", () => {
    const { project, history } = setup();
    const sprite = required(project.sprites[0]);
    const before = serializeProject(project);
    history.execute({
      type: "ImportSpriteSheet",
      params: {
        spriteId: sprite.id,
        layerId: required(sprite.layers.find((layer) => layer.type === "image")).id,
        image: serializeRasterImage({
          width: 2,
          height: 2,
          data: new Uint8ClampedArray(16).fill(255),
        }),
        slicing: { mode: "grid", cellWidth: 2, cellHeight: 2 },
        durationMs: 90,
      },
    });
    expect(required(project.sprites[0]).frames).toHaveLength(2);
    expect(required(project.sprites[0]).tilemaps).toHaveLength(1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });
  it("interpolates grid cells with isolated preview and one undo per drag", () => {
    const { project, history, tool, layerId, errors } = setup();
    const before = serializeProject(project),
      count = history.undoCount;
    expect(tool.onPointerDown(sample(0, 0))).toBe(true);
    tool.onPointerMove(sample(10, 0));
    expect(tool.drawOverlay()?.data[0]).toBe(255);
    expect(serializeProject(project)).toBe(before);
    tool.onPointerUp(sample(10, 0));
    expect(errors()).toEqual([]);
    expect(history.undoCount).toBe(count + 1);
    const map = required(
      required(project.sprites[0]).tilemaps?.find((map) => map.layerId === layerId),
    );
    expect(map.cells.slice(0, 6).every(Boolean)).toBe(true);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    history.redo();
    expect(required(required(project.sprites[0]).tilemaps?.[0]).cells[5]).not.toBeNull();
  });
  it("Escape and cancellation discard previews and history", () => {
    const { project, tool, history } = setup();
    const before = serializeProject(project),
      count = history.undoCount;
    tool.onPointerDown(sample(0, 0));
    tool.onPointerMove(sample(6, 6));
    expect(tool.onKey("Escape")).toBe(true);
    tool.onPointerUp(sample(6, 6));
    expect(tool.drawOverlay()).toBeNull();
    expect(history.undoCount).toBe(count);
    expect(serializeProject(project)).toBe(before);
  });
  it("right button erases cells; tile pixel edit updates all instances", () => {
    const { project, tool, history, layerId } = setup();
    tool.onPointerDown(sample(0, 0));
    tool.onPointerUp(sample(2, 0));
    history.execute(
      editTilePixelAction(required(project.sprites[0]), layerId, 0, 0, 0, {
        r: 0,
        g: 255,
        b: 0,
        a: 255,
      }),
    );
    const image = required(renderFrames(project, required(project.sprites[0]).id)[0]).image;
    expect(Array.from(image.data.slice(0, 4))).toEqual([0, 255, 0, 255]);
    expect(Array.from(image.data.slice(8, 12))).toEqual([0, 255, 0, 255]);
    tool.onPointerDown(sample(0, 0, 2));
    tool.onPointerUp(sample(0, 0, 2));
    const map = required(required(project.sprites[0]).tilemaps?.[0]);
    expect(map.cells[0]).toBeNull();
    expect(map.cells[1]).not.toBeNull();
  });
  it("rejects fractional or excessive paths without live edits", () => {
    const { project, tool, history, errors } = setup();
    const before = serializeProject(project),
      count = history.undoCount;
    expect(tool.onPointerDown(sample(0.5, 0))).toBe(false);
    tool.onPointerDown(sample(0, 0));
    tool.onPointerMove(sample(1_000_000, 0));
    tool.onPointerUp(sample(1_000_000, 0));
    expect(errors().length).toBeGreaterThan(0);
    expect(history.undoCount).toBe(count);
    expect(serializeProject(project)).toBe(before);
  });
});
