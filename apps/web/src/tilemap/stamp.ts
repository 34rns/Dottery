import { cloneProject, createIndexedBuffer, type Project, type Sprite } from "@dottery/core";
import { type CommandData, createCommand } from "@dottery/core/commands";
import type { RasterImage } from "@dottery/core/formats";
import { line } from "@dottery/core/raster";
import type { TileRef } from "@dottery/core/tilemap";
import { EditorCompositor } from "../canvas/composite.js";
import type { Tool, ToolSample } from "../tools/types.js";

type Options = {
  project: Project;
  spriteId: string;
  layerId: string;
  getRef: () => TileRef;
  commit: (command: CommandData, label: string) => void;
  error: (message: string) => void;
  frameIndex?: number;
};
export function createTileStampTool(options: Options): Tool {
  type Cell = { x: number; y: number; ref: TileRef | null };
  let gesture: {
    sprite: Sprite;
    ref: TileRef | null;
    last: { x: number; y: number };
    mask: ReturnType<typeof createIndexedBuffer>;
    cells: Map<number, Cell>;
    overlay: RasterImage | null;
  } | null = null;
  const fail = (error: unknown) => {
    gesture = null;
    options.error(error instanceof Error ? error.message : "Could not stamp tiles.");
  };
  const validate = (sample: ToolSample) => {
    if (
      ![sample.x, sample.y].every(
        (value) => Number.isSafeInteger(value) && Math.abs(value) <= 1_000_000,
      )
    )
      throw new Error("Tile stamp coordinates must be bounded integers.");
  };
  const command = (): CommandData | null =>
    gesture?.cells.size
      ? {
          type: "StampTiles",
          params: {
            spriteId: options.spriteId,
            layerId: options.layerId,
            cells: [...gesture.cells.values()],
          },
        }
      : null;
  const move = (sample: ToolSample) => {
    if (!gesture) return;
    validate(sample);
    const map = gesture.sprite.tilemaps?.find((map) => map.layerId === options.layerId);
    if (
      !map ||
      options.project.sprites.find((sprite) => sprite.id === options.spriteId) !== gesture.sprite
    )
      throw new Error("Tilemap changed during the stroke. Start again.");
    const point = {
      x: Math.floor(sample.x / map.tileWidth),
      y: Math.floor(sample.y / map.tileHeight),
    };
    if (Math.max(Math.abs(point.x - gesture.last.x), Math.abs(point.y - gesture.last.y)) > 65536)
      throw new Error("Tile stamp path exceeds 65536 cells.");
    for (const index of line(gesture.mask, gesture.last, point, 1))
      gesture.cells.set(index, {
        x: index % map.columns,
        y: Math.floor(index / map.columns),
        ref: gesture.ref,
      });
    if (gesture.cells.size > 65536) throw new Error("Tile stamp stroke exceeds 65536 cells.");
    gesture.last = point;
    const pending = command();
    if (pending) {
      const preview = cloneProject(options.project);
      createCommand(pending).apply(preview);
      gesture.overlay = new EditorCompositor().render(
        preview,
        options.spriteId,
        options.frameIndex ?? 0,
      ).image;
    }
  };
  return {
    active: true,
    get drawing() {
      return gesture !== null;
    },
    onPointerDown(sample) {
      if (gesture || sample.altKey || ![0, 2].includes(sample.button)) return false;
      try {
        validate(sample);
        const sprite = options.project.sprites.find((sprite) => sprite.id === options.spriteId);
        const map = sprite?.tilemaps?.find((map) => map.layerId === options.layerId);
        if (!sprite || !map) throw new Error("Choose a tilemap layer before stamping.");
        gesture = {
          sprite,
          ref: sample.button === 2 ? null : { ...options.getRef() },
          last: {
            x: Math.floor(sample.x / map.tileWidth),
            y: Math.floor(sample.y / map.tileHeight),
          },
          mask: createIndexedBuffer(map.columns, map.rows),
          cells: new Map(),
          overlay: null,
        };
        move(sample);
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    },
    onPointerMove(sample) {
      try {
        move(sample);
      } catch (error) {
        fail(error);
      }
    },
    onPointerUp(sample) {
      if (!gesture) return;
      try {
        move(sample);
        const pending = command();
        gesture = null;
        if (pending) options.commit(pending, "Stamp tiles");
      } catch (error) {
        fail(error);
      }
    },
    onKey(key) {
      if (key !== "Escape") return false;
      gesture = null;
      return true;
    },
    drawOverlay: () => gesture?.overlay ?? null,
    cancel() {
      gesture = null;
    },
  };
}
