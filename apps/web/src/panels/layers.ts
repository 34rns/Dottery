import {
  createIndexedBuffer,
  createLayer,
  createRgbaBuffer,
  generateId,
  type Layer,
  type Palette,
  type Sprite,
} from "@dottery/core";
import { type CommandData, serializeBuffer } from "@dottery/core/commands";
import { compositeLayers } from "@dottery/core/compositor";
import type { PanelCommand } from "./types.js";

export type LayerAction = { command: CommandData; label: string; selectId?: string };

export function isCelLayer(
  layer: Layer | undefined,
): layer is Layer & { type: "image"; pins?: undefined } {
  return layer?.type === "image" && layer.pins === undefined;
}

function requireLayer(sprite: Sprite, id: string): Layer {
  const layer = sprite.layers.find((entry) => entry.id === id);
  if (!layer) throw new Error("Layer no longer exists.");
  return layer;
}

export function layerSubtree(sprite: Sprite, id: string): Set<string> {
  requireLayer(sprite, id);
  const children = new Map<string, string[]>();
  for (const layer of sprite.layers) {
    if (layer.parentId === undefined) continue;
    const siblings = children.get(layer.parentId) ?? [];
    siblings.push(layer.id);
    children.set(layer.parentId, siblings);
  }
  const ids = new Set<string>();
  const pending = [id];
  while (pending.length) {
    const next = pending.pop();
    if (next === undefined || ids.has(next)) continue;
    ids.add(next);
    pending.push(...(children.get(next) ?? []));
  }
  return ids;
}

/** Core stores siblings bottom-to-top; inspector rows show the top sibling first. */
export function layerRows(
  sprite: Sprite,
  collapsed: ReadonlySet<string>,
): { layer: Layer; depth: number }[] {
  const children = new Map<string | undefined, Layer[]>();
  for (const layer of sprite.layers) {
    const siblings = children.get(layer.parentId) ?? [];
    siblings.push(layer);
    children.set(layer.parentId, siblings);
  }
  const rows: { layer: Layer; depth: number }[] = [];
  const pending = (children.get(undefined) ?? []).map((layer) => ({ layer, depth: 0 }));
  while (pending.length) {
    const row = pending.pop();
    if (!row) continue;
    rows.push(row);
    if (!collapsed.has(row.layer.id)) {
      pending.push(
        ...(children.get(row.layer.id) ?? []).map((layer) => ({ layer, depth: row.depth + 1 })),
      );
    }
  }
  return rows;
}

/** Upscale small art by whole pixels; downsample with integer nearest source coordinates. */
export function layerThumbnail(sprite: Sprite, palette: Palette, id: string, frameIndex = 0) {
  const source = compositeLayers(sprite, frameIndex, [id], { palette });
  const result = createRgbaBuffer(32, 32);
  const ratio = Math.min(32 / source.width, 32 / source.height);
  const scale = ratio >= 1 ? Math.floor(ratio) : ratio;
  const width = Math.max(1, Math.floor(source.width * scale));
  const height = Math.max(1, Math.floor(source.height * scale));
  const left = Math.floor((32 - width) / 2);
  const top = Math.floor((32 - height) / 2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const input =
        (Math.floor((y * source.height) / height) * source.width +
          Math.floor((x * source.width) / width)) *
        4;
      result.data.set(source.data.subarray(input, input + 4), ((top + y) * 32 + left + x) * 4);
    }
  }
  return result;
}

export function addLayerAction(
  sprite: Sprite,
  type: "image" | "group",
  parentId?: string,
  frameIndex = 0,
): LayerAction {
  const layer = createLayer({
    type,
    name: type === "group" ? "Group" : "Layer",
    ...(parentId === undefined ? {} : { parentId }),
  });
  const add: CommandData = { type: "AddLayer", params: { spriteId: sprite.id, layer } };
  const command: CommandData =
    type === "group"
      ? add
      : {
          type: "Batch",
          params: {
            commands: [
              add,
              {
                type: "SetCel",
                params: {
                  target: { spriteId: sprite.id, layerId: layer.id, frameIndex },
                  buffer: serializeBuffer(
                    sprite.colorMode === "indexed"
                      ? createIndexedBuffer(sprite.width, sprite.height)
                      : createRgbaBuffer(sprite.width, sprite.height),
                  ),
                },
              },
            ],
          },
        };
  return { command, label: type === "group" ? "Add group" : "Add image layer", selectId: layer.id };
}

export function duplicateLayerAction(sprite: Sprite, id: string): LayerAction {
  const layer = requireLayer(sprite, id);
  const selected = layerSubtree(sprite, id);
  const ids = sprite.layers
    .filter((entry) => selected.has(entry.id))
    .map((entry) => ({ sourceId: entry.id, id: generateId() }));
  const selectId = ids.find((entry) => entry.sourceId === id)?.id;
  if (!selectId) throw new Error("Layer no longer exists.");
  return {
    command: {
      type: "DuplicateLayer",
      params: { spriteId: sprite.id, layerId: id, ids, name: `${layer.name.slice(0, 251)} copy` },
    },
    label: "Duplicate layer",
    selectId,
  };
}

export function moveLayerAction(
  sprite: Sprite,
  id: string,
  direction: "up" | "down",
): LayerAction | undefined {
  const layer = requireLayer(sprite, id);
  const siblings = sprite.layers.filter((entry) => entry.parentId === layer.parentId);
  const target = siblings[siblings.indexOf(layer) + (direction === "up" ? 1 : -1)];
  return target ? reorderLayerAction(sprite, id, target.id) : undefined;
}

export function reorderLayerAction(
  sprite: Sprite,
  id: string,
  targetId: string,
): LayerAction | undefined {
  if (id === targetId) return undefined;
  requireLayer(sprite, id);
  const target = requireLayer(sprite, targetId);
  return {
    command: {
      type: "ReorderLayer",
      params: {
        spriteId: sprite.id,
        layerId: id,
        index: sprite.layers.indexOf(target),
        parentId: target.parentId ?? null,
      },
    },
    label: "Reorder layer",
  };
}

export function parentLayerAction(
  sprite: Sprite,
  id: string,
  parentId: string | null,
): LayerAction {
  requireLayer(sprite, id);
  return {
    command: {
      type: "ReorderLayer",
      params: { spriteId: sprite.id, layerId: id, index: sprite.layers.length - 1, parentId },
    },
    label: "Change layer parent",
  };
}

export function renameLayerAction(sprite: Sprite, id: string, name: string): LayerAction {
  return {
    command: {
      type: "RenameLayer",
      params: { spriteId: sprite.id, layerId: id, name: name.trim() },
    },
    label: "Rename layer",
  };
}

export function propertyLayerAction(
  sprite: Sprite,
  id: string,
  properties: Omit<
    Extract<CommandData, { type: "SetLayerProperties" }>["params"],
    "spriteId" | "layerId"
  >,
): LayerAction {
  return {
    command: {
      type: "SetLayerProperties",
      params: { spriteId: sprite.id, layerId: id, ...properties },
    },
    label: "Change layer properties",
  };
}

export function deleteLayerAction(sprite: Sprite, id: string): LayerAction {
  const selected = layerSubtree(sprite, id);
  const layer = requireLayer(sprite, id);
  const survivors = sprite.layers.filter((entry) => !selected.has(entry.id));
  const fallback = survivors.find((entry) => entry.id === layer.parentId) ?? survivors.at(-1);
  return {
    command: { type: "RemoveLayer", params: { spriteId: sprite.id, layerId: id } },
    label: "Delete layer",
    ...(fallback ? { selectId: fallback.id } : {}),
  };
}

export function mergeLayerAction(sprite: Sprite, id: string): LayerAction | undefined {
  const layer = requireLayer(sprite, id);
  const siblings = sprite.layers.filter((entry) => entry.parentId === layer.parentId);
  const lower = siblings[siblings.indexOf(layer) - 1];
  if (layer.type !== "image" || lower?.type !== "image") return undefined;
  return {
    command: { type: "MergeDown", params: { spriteId: sprite.id, layerId: id } },
    label: "Merge layer down",
    selectId: lower.id,
  };
}

export function submitLayerAction(
  action: LayerAction,
  onCommand: PanelCommand,
  onSelect: (id: string) => void,
): void {
  onCommand(action.command, action.label);
  if (action.selectId !== undefined) onSelect(action.selectId);
}
