import type { PixelColor } from "../raster/internal.js";
import { copyPatch, type Patch, type PixelChange, type ValueChange } from "./patch.js";

const SIDE = 16;
interface Tile {
  index: number;
  offsets: Uint8Array;
  before: Uint8Array;
  after: Uint8Array;
}
interface TileChange extends Omit<PixelChange, "kind" | "pixels"> {
  kind: "tiles";
  tiles: Tile[];
}
export interface RetainedPatch {
  version: 1;
  projectId: string;
  changes: (TileChange | ValueChange)[];
}

function put(data: Uint8Array, offset: number, color: PixelColor): void {
  if (typeof color === "number") data[offset] = color;
  else data.set([color.r, color.g, color.b, color.a], offset);
}
function color(data: Uint8Array, offset: number, indexed: boolean): PixelColor {
  return indexed
    ? (data[offset] as number)
    : {
        r: data[offset] as number,
        g: data[offset + 1] as number,
        b: data[offset + 2] as number,
        a: data[offset + 3] as number,
      };
}

/** Sparse 16x16 tiles keep exact indices and both byte endpoints, including transparent RGB. */
export function retainPatch(patch: Patch): RetainedPatch {
  return {
    version: 1,
    projectId: patch.projectId,
    changes: patch.changes.map((change) => {
      if (change.kind === "value")
        return copyPatch({ ...patch, changes: [change] }).changes[0] as ValueChange;
      const columns = Math.ceil(change.width / SIDE);
      const groups = new Map<number, PixelChange["pixels"]>();
      for (const pixel of change.pixels) {
        const x = pixel.index % change.width;
        const y = Math.floor(pixel.index / change.width);
        const key = Math.floor(y / SIDE) * columns + Math.floor(x / SIDE);
        let pixels = groups.get(key);
        if (!pixels) {
          pixels = [];
          groups.set(key, pixels);
        }
        pixels.push(pixel);
      }
      const stride = change.colorMode === "indexed" ? 1 : 4;
      return {
        kind: "tiles",
        target: { ...change.target },
        colorMode: change.colorMode,
        width: change.width,
        height: change.height,
        tiles: [...groups].map(([index, pixels]) => {
          const tile = {
            index,
            offsets: new Uint8Array(pixels.length),
            before: new Uint8Array(pixels.length * stride),
            after: new Uint8Array(pixels.length * stride),
          };
          for (const [i, pixel] of pixels.entries()) {
            tile.offsets[i] =
              (Math.floor(pixel.index / change.width) % SIDE) * SIDE +
              ((pixel.index % change.width) % SIDE);
            put(tile.before, i * stride, pixel.before);
            put(tile.after, i * stride, pixel.after);
          }
          return tile;
        }),
      };
    }),
  };
}

export function expandPatch(retained: RetainedPatch): Patch {
  return {
    version: 1,
    projectId: retained.projectId,
    changes: retained.changes.map((change) => {
      if (change.kind === "value")
        return copyPatch({ version: 1, projectId: retained.projectId, changes: [change] })
          .changes[0] as ValueChange;
      const indexed = change.colorMode === "indexed";
      const columns = Math.ceil(change.width / SIDE);
      const stride = indexed ? 1 : 4;
      const pixels: PixelChange["pixels"] = [];
      for (const tile of change.tiles) {
        const x = (tile.index % columns) * SIDE;
        const y = Math.floor(tile.index / columns) * SIDE;
        for (const [i, offset] of tile.offsets.entries())
          pixels.push({
            index: (y + Math.floor(offset / SIDE)) * change.width + x + (offset % SIDE),
            before: color(tile.before, i * stride, indexed),
            after: color(tile.after, i * stride, indexed),
          });
      }
      pixels.sort((a, b) => a.index - b.index);
      return {
        kind: "pixels",
        target: { ...change.target },
        colorMode: change.colorMode,
        width: change.width,
        height: change.height,
        pixels,
      };
    }),
  };
}
