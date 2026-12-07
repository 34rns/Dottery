import { type Project, tilemapSchema } from "../model/schemas.js";
import { deserializeTilemap } from "../model/serialization.js";
import { decodeBuffer, type TilemapCommandData } from "./schemas.js";
import { isLocked } from "./target.js";

/** Stage only; registry commits the validated clone through a root history patch. */
export function applyTilemapCommand(project: Project, command: TilemapCommandData): void {
  const sprite = project.sprites.find((candidate) => candidate.id === command.params.spriteId);
  const layerId =
    command.type === "SetTilemap" ? command.params.map.layerId : command.params.layerId;
  if (sprite?.layers.find((layer) => layer.id === layerId)?.type !== "tilemap")
    throw new RangeError("Target must reference an existing tilemap layer");
  if (isLocked(sprite, layerId)) throw new Error("Tilemap layer is locked");
  if (command.type === "SetTilemap") {
    const map = deserializeTilemap(command.params.map);
    const maps = sprite.tilemaps ?? [];
    const position = maps.findIndex((candidate) => candidate.layerId === layerId);
    if (position < 0) maps.push(map);
    else maps[position] = map;
    sprite.tilemaps = maps;
    return;
  }
  const map = sprite.tilemaps?.find((candidate) => candidate.layerId === layerId);
  if (!map) throw new RangeError("Tilemap payload does not exist");
  if (command.type === "SetTile") {
    if (command.params.tileIndex >= map.tiles.length) throw new RangeError("Tile does not exist");
    map.tiles[command.params.tileIndex] = decodeBuffer(command.params.buffer);
  } else {
    for (const cell of command.params.cells) {
      if (cell.x < 0 || cell.y < 0 || cell.x >= map.columns || cell.y >= map.rows)
        throw new RangeError("Tilemap cell is outside the grid");
      map.cells[cell.y * map.columns + cell.x] = cell.ref === null ? null : { ...cell.ref };
    }
  }
  tilemapSchema.parse(map);
}
