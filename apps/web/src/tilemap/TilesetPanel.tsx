import {
  cloneBuffer,
  createIndexedBuffer,
  createRgbaBuffer,
  type Palette,
  type RGBA,
  type Sprite,
} from "@dottery/core";
import type { CommandData } from "@dottery/core/commands";
import { encodePng, type RasterImage } from "@dottery/core/formats";
import { findNearestColor } from "@dottery/core/palette";
import {
  exportTilemap,
  renderTileset,
  serializeTilemap,
  type TileRef,
} from "@dottery/core/tilemap";
import { useEffect, useRef, useState } from "react";
import { actionAttributes, actionButton } from "../actions/registry.js";
import { IntegerField } from "../IntegerField.js";
import { createTilemapAction, editTilePixelAction } from "./actions.js";
import "./tilemap.css";

export function PixelPreview({
  image,
  label,
  scale = 1,
}: {
  image: RasterImage;
  label: string;
  scale?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    context.imageSmoothingEnabled = false;
    context.putImageData(
      new ImageData(new Uint8ClampedArray(image.data), image.width, image.height),
      0,
      0,
    );
  }, [image]);
  return (
    <canvas
      ref={canvas}
      width={image.width}
      height={image.height}
      style={{
        width: image.width * scale,
        height: image.height * scale,
        imageRendering: "pixelated",
      }}
      role="img"
      aria-label={label}
    />
  );
}
function download(data: Uint8Array | string, name: string, type: string) {
  const url = URL.createObjectURL(
    new Blob([typeof data === "string" ? data : new Uint8Array(data)], { type }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
type Props = {
  sprite: Sprite;
  palette: Palette;
  layerId: string | undefined;
  frameIndex: number;
  revision: number;
  primary: RGBA;
  selection: TileRef;
  onSelection: (ref: TileRef) => void;
  onCommand: (command: CommandData, label: string) => void;
  onLayer: (id: string) => void;
  onStamp: () => void;
  error: (message: string) => void;
};
export function TilesetPanel(props: Props) {
  const { sprite, palette, layerId, selection } = props;
  const [tileWidth, setTileWidth] = useState(8),
    [tileHeight, setTileHeight] = useState(8);
  const [x, setX] = useState(0),
    [y, setY] = useState(0),
    [cellX, setCellX] = useState(0),
    [cellY, setCellY] = useState(0);
  const [page, setPage] = useState(0);
  const map = sprite.tilemaps?.find((map) => map.layerId === layerId);
  const tile = map?.tiles[selection.tileIndex];
  const run = (operation: () => void) => {
    try {
      operation();
    } catch (cause) {
      props.error(cause instanceof Error ? cause.message : "Could not edit tiles.");
    }
  };
  const make = (fromImage: boolean) =>
    run(() => {
      const action = createTilemapAction(
        sprite,
        props.frameIndex,
        layerId,
        tileWidth,
        tileHeight,
        fromImage,
      );
      props.onCommand(
        action.command,
        fromImage ? "Create tiles from image" : "Create blank tilemap",
      );
      props.onSelection({ tileIndex: 0, flipX: false, flipY: false, rotate90: false });
      props.onLayer(action.layerId);
      props.onStamp();
    });
  const paint = (erase: boolean) =>
    run(() => {
      const color = erase
        ? sprite.colorMode === "indexed"
          ? 0
          : { r: 0, g: 0, b: 0, a: 0 }
        : sprite.colorMode === "indexed"
          ? findNearestColor(palette, props.primary)
          : props.primary;
      props.onCommand(
        editTilePixelAction(sprite, layerId ?? "", selection.tileIndex, x, y, color),
        erase ? "Erase tile pixel" : "Paint tile pixel",
      );
    });
  const stamp = (erase: boolean) =>
    run(() => {
      if (!map) throw new Error("Choose a tilemap layer.");
      props.onCommand(
        {
          type: "StampTiles",
          params: {
            spriteId: sprite.id,
            layerId: map.layerId,
            cells: [{ x: cellX, y: cellY, ref: erase ? null : selection }],
          },
        },
        erase ? "Erase tile cell" : "Stamp tile cell",
      );
    });
  const first = Math.min(page, Math.max(0, Math.ceil((map?.tiles.length ?? 0) / 64) - 1)) * 64;
  return (
    <section className="panel-section tileset-panel" aria-label="Tileset tools">
      <details className="tile-create" open={!map}>
        <summary {...actionAttributes("menu")}>Create tilemap</summary>
        <fieldset>
          <legend>Create tilemap</legend>
          <div className="field-pair">
            <IntegerField
              label="Tile width"
              name="Tile width"
              value={tileWidth}
              min={1}
              max={64}
              onCommit={setTileWidth}
            />
            <IntegerField
              label="Tile height"
              name="Tile height"
              value={tileHeight}
              min={1}
              max={64}
              onCommit={setTileHeight}
            />
          </div>
          <p className="field-hint">
            Tile sizes must divide the sprite. Tilemaps share one grid across frames.
          </p>
          <button
            type="button"
            className="button"
            {...actionButton("SetTilemap", () => make(false))}
          >
            New blank tilemap
          </button>
          <button
            type="button"
            className="button"
            disabled={sprite.layers.find((layer) => layer.id === layerId)?.type !== "image"}
            {...actionButton("SetTilemap", () => make(true))}
          >
            Tiles from image
          </button>
        </fieldset>
      </details>
      {map ? (
        <>
          <p className="field-hint">
            {map.tiles.length} tiles · {map.columns} × {map.rows} cells. Right-drag erases cells.
          </p>
          <fieldset className="tile-thumbnails" aria-label="Tiles">
            {map.tiles.slice(first, first + 64).map((buffer, offset) => {
              const index = first + offset;
              const image = renderTileset(
                { ...map, columns: 1, rows: 1, tiles: [buffer], cells: [null] },
                palette,
              );
              return (
                <button
                  type="button"
                  key={index}
                  aria-label={`Tile ${index + 1}`}
                  aria-pressed={selection.tileIndex === index}
                  {...actionButton("tileView", () => {
                    props.onSelection({ ...selection, tileIndex: index });
                    props.onStamp();
                  })}
                >
                  <PixelPreview
                    image={image}
                    label={`Tile ${index + 1} pixels`}
                    scale={Math.max(
                      1,
                      Math.min(4, Math.floor(32 / Math.max(buffer.width, buffer.height))),
                    )}
                  />
                  <span>{index + 1}</span>
                </button>
              );
            })}
          </fieldset>
          {map.tiles.length > 64 && (
            <div className="tile-paging">
              <button
                type="button"
                disabled={first === 0}
                {...actionButton("tileView", () => setPage(Math.max(0, page - 1)))}
              >
                Previous tiles
              </button>
              <button
                type="button"
                disabled={first + 64 >= map.tiles.length}
                {...actionButton("tileView", () => setPage(page + 1))}
              >
                Next tiles
              </button>
            </div>
          )}
          <button
            type="button"
            className="button"
            {...actionButton("SetTilemap", () =>
              run(() => {
                const buffer =
                  sprite.colorMode === "indexed"
                    ? createIndexedBuffer(map.tileWidth, map.tileHeight)
                    : createRgbaBuffer(map.tileWidth, map.tileHeight);
                props.onCommand(
                  {
                    type: "SetTilemap",
                    params: {
                      spriteId: sprite.id,
                      map: serializeTilemap({
                        ...map,
                        tiles: [...map.tiles.map(cloneBuffer), buffer],
                      }),
                    },
                  },
                  "Add blank tile",
                );
                props.onSelection({ ...selection, tileIndex: map.tiles.length });
                setPage(Math.floor(map.tiles.length / 64));
              }),
            )}
          >
            Add blank tile
          </button>
          <fieldset>
            <legend>Tile stamp</legend>
            <label>
              <input
                {...actionAttributes("tileView")}
                type="checkbox"
                checked={selection.flipX}
                onChange={(event) =>
                  props.onSelection({ ...selection, flipX: event.currentTarget.checked })
                }
              />{" "}
              Flip horizontal
            </label>
            <label>
              <input
                {...actionAttributes("tileView")}
                type="checkbox"
                checked={selection.flipY}
                onChange={(event) =>
                  props.onSelection({ ...selection, flipY: event.currentTarget.checked })
                }
              />{" "}
              Flip vertical
            </label>
            <label>
              <input
                {...actionAttributes("tileView")}
                type="checkbox"
                disabled={map.tileWidth !== map.tileHeight}
                checked={selection.rotate90}
                onChange={(event) =>
                  props.onSelection({ ...selection, rotate90: event.currentTarget.checked })
                }
              />{" "}
              Rotate 90° clockwise
            </label>
            <button type="button" className="button" {...actionButton("tool", props.onStamp)}>
              Use tile stamp
            </button>
            <div className="field-pair">
              <IntegerField
                label="Cell column"
                name="Cell column"
                value={cellX}
                min={0}
                max={map.columns - 1}
                onCommit={setCellX}
              />
              <IntegerField
                label="Cell row"
                name="Cell row"
                value={cellY}
                min={0}
                max={map.rows - 1}
                onCommit={setCellY}
              />
            </div>
            <div className="tile-paging">
              <button
                type="button"
                className="button"
                {...actionButton("StampTiles", () => stamp(false))}
              >
                Stamp cell
              </button>
              <button
                type="button"
                className="button"
                {...actionButton("StampTiles", () => stamp(true))}
              >
                Erase cell
              </button>
            </div>
          </fieldset>
          {tile && (
            <fieldset>
              <legend>Edit tile {selection.tileIndex + 1}</legend>
              <p className="field-hint">
                Paint in the tile's original orientation. Every instance updates.
              </p>
              <div className="tile-pixel-preview">
                <PixelPreview
                  image={renderTileset(
                    { ...map, columns: 1, rows: 1, tiles: [tile], cells: [null] },
                    palette,
                  )}
                  label="Selected tile pixels"
                  scale={Math.max(
                    1,
                    Math.min(8, Math.floor(128 / Math.max(tile.width, tile.height))),
                  )}
                />
              </div>
              <div className="field-pair">
                <IntegerField
                  label="Tile pixel X"
                  name="Tile pixel X"
                  value={x}
                  min={0}
                  max={tile.width - 1}
                  onCommit={setX}
                />
                <IntegerField
                  label="Tile pixel Y"
                  name="Tile pixel Y"
                  value={y}
                  min={0}
                  max={tile.height - 1}
                  onCommit={setY}
                />
              </div>
              <div className="tile-paging">
                <button
                  type="button"
                  className="button"
                  {...actionButton("SetTile", () => paint(false))}
                >
                  Paint tile pixel
                </button>
                <button
                  type="button"
                  className="button"
                  {...actionButton("SetTile", () => paint(true))}
                >
                  Erase tile pixel
                </button>
              </div>
            </fieldset>
          )}
          <fieldset>
            <legend>Export tilemap</legend>
            <button
              type="button"
              className="button"
              {...actionButton("tileExport", () =>
                run(() => {
                  const { width, height, data } = renderTileset(map, palette);
                  download(encodePng({ width, height, data }), "tileset.png", "image/png");
                }),
              )}
            >
              Tileset PNG
            </button>
            {(
              [
                ["json", "Tilemap JSON"],
                ["csv", "Tilemap CSV"],
                ["tiled", "Tiled JSON"],
              ] as const
            ).map(([format, label]) => (
              <button
                key={format}
                type="button"
                className="button"
                {...actionButton("tileExport", () =>
                  run(() =>
                    download(
                      exportTilemap(map, format, "tileset.png"),
                      format === "csv"
                        ? "tilemap.csv"
                        : format === "tiled"
                          ? "tilemap.tmj"
                          : "tilemap.json",
                      format === "csv" ? "text/csv" : "application/json",
                    ),
                  ),
                )}
              >
                {label}
              </button>
            ))}
          </fieldset>
        </>
      ) : (
        <p className="field-hint">
          Select a tilemap layer to edit its tiles, stamp cells or export.
        </p>
      )}
    </section>
  );
}
