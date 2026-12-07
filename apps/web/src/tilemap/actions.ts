import {
  cloneBuffer,
  createIndexedBuffer,
  createLayer,
  createRgbaBuffer,
  type RGBA,
  type Sprite,
} from "@dottery/core";
import { type CommandData, serializeBuffer } from "@dottery/core/commands";
import { copyRegion, setPixel } from "@dottery/core/raster";
import { deduplicateTiles, serializeTilemap, type Tilemap } from "@dottery/core/tilemap";

export function createTilemapAction(
  sprite: Sprite,
  frameIndex: number,
  sourceId: string | undefined,
  tileWidth: number,
  tileHeight: number,
  fromImage: boolean,
) {
  if (
    ![tileWidth, tileHeight].every(
      (value) => Number.isInteger(value) && value >= 1 && value <= 64,
    ) ||
    sprite.width % tileWidth ||
    sprite.height % tileHeight
  )
    throw new Error(
      "Tile sizes must be integers from 1 to 64 and divide the sprite dimensions exactly.",
    );
  const layer = createLayer({ type: "tilemap", name: "Tilemap" });
  const empty = () =>
    sprite.colorMode === "indexed"
      ? createIndexedBuffer(tileWidth, tileHeight)
      : createRgbaBuffer(tileWidth, tileHeight);
  let map: Tilemap;
  if (fromImage) {
    const cel = sprite.cels.find(
      (cel) => cel.layerId === sourceId && cel.frameIndex === frameIndex,
    );
    if (!cel) throw new Error("Choose an image cel to create tiles from its drawn pixels.");
    const source = copyRegion(cel.buffer, {
      x: -cel.x,
      y: -cel.y,
      width: sprite.width,
      height: sprite.height,
    });
    if (!source) throw new Error("Cannot read the source image.");
    map = deduplicateTiles(source, tileWidth, tileHeight, layer.id);
  } else
    map = {
      layerId: layer.id,
      tileWidth,
      tileHeight,
      columns: sprite.width / tileWidth,
      rows: sprite.height / tileHeight,
      tiles: [empty()],
      cells: Array((sprite.width / tileWidth) * (sprite.height / tileHeight)).fill(null),
    };
  const command: CommandData = {
    type: "Batch",
    params: {
      commands: [
        { type: "AddLayer", params: { spriteId: sprite.id, layer } },
        { type: "SetTilemap", params: { spriteId: sprite.id, map: serializeTilemap(map) } },
      ],
    },
  };
  return { command, layerId: layer.id };
}

export function editTilePixelAction(
  sprite: Sprite,
  layerId: string,
  tileIndex: number,
  x: number,
  y: number,
  color: RGBA | number,
): CommandData {
  const tile = sprite.tilemaps?.find((map) => map.layerId === layerId)?.tiles[tileIndex];
  if (!tile) throw new Error("Choose an existing tile before editing its pixels.");
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    x < 0 ||
    y < 0 ||
    x >= tile.width ||
    y >= tile.height
  )
    throw new Error("Pixel coordinates must be inside the tile.");
  const buffer = cloneBuffer(tile);
  setPixel(buffer, x, y, color);
  return {
    type: "SetTile",
    params: { spriteId: sprite.id, layerId, tileIndex, buffer: serializeBuffer(buffer) },
  };
}
