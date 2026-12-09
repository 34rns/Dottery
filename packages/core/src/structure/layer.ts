import { cloneBuffer } from "../model/clone.js";
import type { Project, Sprite } from "../model/schemas.js";
import {
  duplicateCels,
  findLayer,
  removeCels,
  requireIndex,
  requireNewIds,
  subtree,
} from "./internal.js";
import type { StructureCommandData } from "./schemas.js";

export type LayerCommand = Extract<
  StructureCommandData,
  {
    type:
      | "AddLayer"
      | "RemoveLayer"
      | "DuplicateLayer"
      | "RenameLayer"
      | "ReorderLayer"
      | "SetLayerProperties";
  }
>;

export function applyLayerCommand(project: Project, sprite: Sprite, command: LayerCommand): void {
  switch (command.type) {
    case "AddLayer": {
      const { layer, index = sprite.layers.length } = command.params;
      requireNewIds(project, [layer.id]);
      requireIndex(index, sprite.layers.length, true);
      if (layer.parentId !== undefined && findLayer(sprite, layer.parentId).type !== "group")
        throw new TypeError("Parent must be a group");
      sprite.layers.splice(index, 0, { ...layer });
      break;
    }
    case "RemoveLayer": {
      const ids = subtree(sprite, command.params.layerId);
      if (ids.size === sprite.layers.length) throw new RangeError("Cannot remove the final layer");
      removeCels(sprite, new Set(sprite.cels.filter((cel) => ids.has(cel.layerId))));
      sprite.layers = sprite.layers.filter((layer) => !ids.has(layer.id));
      if (sprite.tilemaps) sprite.tilemaps = sprite.tilemaps.filter((map) => !ids.has(map.layerId));
      break;
    }
    case "DuplicateLayer": {
      const { layerId, ids, name } = command.params;
      const selected = subtree(sprite, layerId);
      const map = new Map(ids.map(({ sourceId, id }) => [sourceId, id]));
      if (
        ids.length !== selected.size ||
        map.size !== selected.size ||
        [...selected].some((id) => !map.has(id))
      )
        throw new RangeError("DuplicateLayer requires an exact subtree ID map");
      requireNewIds(
        project,
        ids.map(({ id }) => id),
      );
      const layers = sprite.layers.filter((layer) => selected.has(layer.id));
      const mapped = (id: string): string => {
        const copy = map.get(id);
        if (!copy) throw new Error("Missing layer ID map");
        return copy;
      };
      // Layer duplication stays within the same sprite and must not duplicate its review pins.
      const copies = layers.map(({ pins: _pins, ...layer }) => ({
        ...layer,
        id: mapped(layer.id),
        ...(layer.parentId !== undefined && selected.has(layer.parentId)
          ? { parentId: mapped(layer.parentId) }
          : {}),
        ...(layer.id === layerId && name !== undefined ? { name } : {}),
      }));
      const cels = duplicateCels(
        sprite.cels.filter((cel) => selected.has(cel.layerId)),
        (cel) => ({ layerId: mapped(cel.layerId), frameIndex: cel.frameIndex }),
      );
      const lastLayer = layers[layers.length - 1];
      if (!lastLayer) throw new Error("Missing duplicate subtree");
      const last = sprite.layers.indexOf(lastLayer);
      sprite.layers.splice(last + 1, 0, ...copies);
      sprite.cels.push(...cels);
      if (sprite.tilemaps)
        sprite.tilemaps.push(
          ...sprite.tilemaps
            .filter((tilemap) => selected.has(tilemap.layerId))
            .map((tilemap) => ({
              ...tilemap,
              layerId: mapped(tilemap.layerId),
              tiles: tilemap.tiles.map(cloneBuffer),
              cells: tilemap.cells.map((ref) => (ref ? { ...ref } : null)),
            })),
        );
      break;
    }
    case "RenameLayer":
      findLayer(sprite, command.params.layerId).name = command.params.name;
      break;
    case "ReorderLayer": {
      const { layerId, index, parentId } = command.params;
      const layer = findLayer(sprite, layerId);
      requireIndex(index, sprite.layers.length);
      if (parentId !== undefined && parentId !== null) {
        if (findLayer(sprite, parentId).type !== "group" || subtree(sprite, layerId).has(parentId))
          throw new RangeError("Invalid or cyclic layer parent");
        layer.parentId = parentId;
      } else if (parentId === null) delete layer.parentId;
      sprite.layers.splice(sprite.layers.indexOf(layer), 1);
      sprite.layers.splice(index, 0, layer);
      break;
    }
    case "SetLayerProperties": {
      const { layerId, visible, locked, opacity, blendMode, isGuide } = command.params;
      const layer = findLayer(sprite, layerId);
      if (visible !== undefined) layer.visible = visible;
      if (locked !== undefined) layer.locked = locked;
      if (opacity !== undefined) layer.opacity = opacity;
      if (blendMode !== undefined) layer.blendMode = blendMode;
      if (isGuide !== undefined) layer.isGuide = isGuide;
      break;
    }
  }
}
