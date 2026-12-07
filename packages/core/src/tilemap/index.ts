import {
  dimensionSchema,
  idSchema,
  MAX_DIMENSION,
  MAX_TILEMAP_CELLS,
  MAX_TILEMAP_TILES,
  type Palette,
  type PixelBuffer,
  paletteSchema,
  pixelBufferSchema,
  type RgbaBuffer,
  type Tilemap,
  type TileRef,
  tilemapSchema,
} from "../model/schemas.js";

export type { Tilemap, TileRef } from "../model/schemas.js";
export type { SerializedTilemap } from "../model/serialization.js";
export { serializeTilemap } from "../model/serialization.js";

/** Inverse lookup: clockwise rotation first, then flips in output coordinates. */
function tileSourceIndex(
  x: number,
  y: number,
  width: number,
  height: number,
  ref: TileRef,
): number {
  const u = ref.flipX ? width - 1 - x : x;
  const v = ref.flipY ? height - 1 - y : y;
  return ref.rotate90 ? (height - 1 - u) * width + v : v * width + u;
}

export function deduplicateTiles(
  buffer: PixelBuffer,
  tileWidth: number,
  tileHeight: number,
  layerId: string,
): Tilemap {
  pixelBufferSchema.parse(buffer);
  dimensionSchema.parse(tileWidth);
  dimensionSchema.parse(tileHeight);
  idSchema.parse(layerId);
  if (buffer.width % tileWidth || buffer.height % tileHeight)
    throw new RangeError("Tile dimensions must divide the image exactly");
  const columns = buffer.width / tileWidth;
  const rows = buffer.height / tileHeight;
  if (columns * rows > MAX_TILEMAP_CELLS) throw new RangeError("Tilemap cell limit exceeded");
  const tiles: PixelBuffer[] = [];
  const cells: TileRef[] = [];
  const orientations: Omit<TileRef, "tileIndex">[] = [];
  for (const rotate90 of tileWidth === tileHeight ? [false, true] : [false])
    for (const flipY of [false, true])
      for (const flipX of [false, true]) orientations.push({ rotate90, flipX, flipY });
  const stride = buffer.colorMode === "rgba" ? 4 : 1;
  const length = tileWidth * tileHeight * stride;
  const buckets = new Map<number, TileRef[]>();
  let work = 0;
  const reserve = () => {
    if (++work > 268_435_456) throw new RangeError("Tile deduplication work limit exceeded");
  };
  const transformedByte = (tile: PixelBuffer, ref: TileRef, byte: number) => {
    reserve();
    const pixel = Math.floor(byte / stride);
    return tile.data[
      tileSourceIndex(
        pixel % tileWidth,
        Math.floor(pixel / tileWidth),
        tileWidth,
        tileHeight,
        ref,
      ) *
        stride +
        (byte % stride)
    ] as number;
  };
  const hash = (tile: PixelBuffer, ref: TileRef) => {
    let value = 2166136261;
    for (let byte = 0; byte < length; byte++)
      value = Math.imul(value ^ transformedByte(tile, ref, byte), 16777619);
    return value >>> 0;
  };
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < columns; x++) {
      const data =
        buffer.colorMode === "rgba" ? new Uint8ClampedArray(length) : new Uint8Array(length);
      for (let row = 0; row < tileHeight; row++) {
        const start = ((y * tileHeight + row) * buffer.width + x * tileWidth) * stride;
        data.set(buffer.data.subarray(start, start + tileWidth * stride), row * tileWidth * stride);
      }
      const tile = {
        colorMode: buffer.colorMode,
        width: tileWidth,
        height: tileHeight,
        data,
      } as PixelBuffer;
      const identity = { tileIndex: tiles.length, flipX: false, flipY: false, rotate90: false };
      const candidates = buckets.get(hash(tile, identity)) ?? [];
      const match = candidates.find((candidate) => {
        const representative = tiles[candidate.tileIndex] as PixelBuffer;
        for (let byte = 0; byte < length; byte++)
          if (transformedByte(representative, candidate, byte) !== data[byte]) return false;
        return true;
      });
      if (match) cells.push({ ...match });
      else {
        if (tiles.length >= MAX_TILEMAP_TILES)
          throw new RangeError("Tilemap exceeds 4096 unique tiles");
        tiles.push(tile);
        cells.push(identity);
        for (const orientation of orientations) {
          const ref = { tileIndex: identity.tileIndex, ...orientation };
          const key = hash(tile, ref);
          const bucket = buckets.get(key) ?? [];
          bucket.push(ref);
          buckets.set(key, bucket);
        }
      }
    }
  return tilemapSchema.parse({ layerId, tileWidth, tileHeight, columns, rows, tiles, cells });
}

function validatePalette(map: Tilemap, palette?: Palette): void {
  if (palette !== undefined) paletteSchema.parse(palette);
  if (map.tiles[0]?.colorMode !== "indexed") return;
  if (palette?.colors[0]?.a !== 0)
    throw new RangeError("Indexed tiles require a palette with transparent zero");
  for (const tile of map.tiles)
    for (const index of tile.data)
      if (index >= palette.colors.length) throw new RangeError("Tile index exceeds palette size");
}

function paint(
  output: RgbaBuffer,
  tile: PixelBuffer,
  ref: TileRef,
  dx: number,
  dy: number,
  palette?: Palette,
): void {
  for (let y = 0; y < tile.height; y++)
    for (let x = 0; x < tile.width; x++) {
      const source = tileSourceIndex(x, y, tile.width, tile.height, ref);
      const target = ((dy + y) * output.width + dx + x) * 4;
      if (tile.colorMode === "rgba")
        output.data.set(tile.data.subarray(source * 4, source * 4 + 4), target);
      else {
        const index = tile.data[source] as number;
        if (index === 0) continue;
        const color = palette?.colors[index];
        if (!color) throw new RangeError("Missing tile palette color");
        output.data.set([color.r, color.g, color.b, color.a], target);
      }
    }
}

export function renderTilemap(map: Tilemap, palette?: Palette): RgbaBuffer {
  tilemapSchema.parse(map);
  validatePalette(map, palette);
  const width = map.tileWidth * map.columns;
  const height = map.tileHeight * map.rows;
  const output: RgbaBuffer = {
    colorMode: "rgba",
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4),
  };
  for (const [index, ref] of map.cells.entries())
    if (ref)
      paint(
        output,
        map.tiles[ref.tileIndex] as PixelBuffer,
        ref,
        (index % map.columns) * map.tileWidth,
        Math.floor(index / map.columns) * map.tileHeight,
        palette,
      );
  return output;
}

function tilesetLayout(map: Tilemap): { columns: number; rows: number } {
  const columns = Math.min(
    Math.max(
      1,
      Math.ceil(Math.sqrt(map.tiles.length)),
      Math.ceil(map.tiles.length / Math.floor(MAX_DIMENSION / map.tileHeight)),
    ),
    Math.floor(MAX_DIMENSION / map.tileWidth),
  );
  const rows = Math.max(1, Math.ceil(map.tiles.length / columns));
  if (rows * map.tileHeight > MAX_DIMENSION)
    throw new RangeError("Tileset raster dimensions exceed 2048");
  return { columns, rows };
}
export function renderTileset(map: Tilemap, palette?: Palette): RgbaBuffer {
  tilemapSchema.parse(map);
  const { columns, rows } = tilesetLayout(map);
  return renderTilemap(
    {
      ...map,
      columns,
      rows,
      cells: Array.from({ length: columns * rows }, (_, index) =>
        index < map.tiles.length
          ? { tileIndex: index, flipX: false, flipY: false, rotate90: false }
          : null,
      ),
    },
    palette,
  );
}

/** Tiled applies diagonal swap, then H/V. Clockwise rotation is swap followed by H. */
function gid(ref: TileRef | null): number {
  if (!ref) return 0;
  return (
    ((ref.tileIndex + 1) |
      (ref.flipX !== ref.rotate90 ? 0x80000000 : 0) |
      (ref.flipY ? 0x40000000 : 0) |
      (ref.rotate90 ? 0x20000000 : 0)) >>>
    0
  );
}
export function exportTilemap(
  map: Tilemap,
  format: "json" | "csv" | "tiled",
  imageName = "tileset.png",
): string {
  tilemapSchema.parse(map);
  const data = map.cells.map(gid);
  if (format === "csv")
    return Array.from({ length: map.rows }, (_, row) =>
      data.slice(row * map.columns, (row + 1) * map.columns).join(","),
    ).join("\n");
  if (format === "json")
    return JSON.stringify({
      layerId: map.layerId,
      tileWidth: map.tileWidth,
      tileHeight: map.tileHeight,
      columns: map.columns,
      rows: map.rows,
      cells: data,
    });
  if (format !== "tiled") throw new TypeError("Unknown tilemap export format");
  if (typeof imageName !== "string" || !imageName.trim() || imageName.length > 256)
    throw new TypeError("Expected a tileset image name");
  const { columns, rows } = tilesetLayout(map);
  return JSON.stringify({
    type: "map",
    version: "1.10",
    orientation: "orthogonal",
    renderorder: "right-down",
    infinite: false,
    width: map.columns,
    height: map.rows,
    tilewidth: map.tileWidth,
    tileheight: map.tileHeight,
    layers: [
      {
        id: 1,
        name: map.layerId,
        type: "tilelayer",
        x: 0,
        y: 0,
        width: map.columns,
        height: map.rows,
        opacity: 1,
        visible: true,
        data,
      },
    ],
    tilesets: map.tiles.length
      ? [
          {
            firstgid: 1,
            name: map.layerId,
            tilewidth: map.tileWidth,
            tileheight: map.tileHeight,
            tilecount: map.tiles.length,
            columns,
            image: imageName,
            imagewidth: columns * map.tileWidth,
            imageheight: rows * map.tileHeight,
            margin: 0,
            spacing: 0,
          },
        ]
      : [],
  });
}
