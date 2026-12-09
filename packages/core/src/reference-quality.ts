import { colorDistance } from "./color/index.js";
import type { RgbaBuffer } from "./model/schemas.js";
import type { Rect } from "./raster/internal.js";

function rgbaWord(word: number) {
  return { r: word >>> 24, g: (word >>> 16) & 255, b: (word >>> 8) & 255, a: word & 255 };
}

/** Compare an aligned art crop with the full reference, keeping sprite-space region origins. */
export function compareReferenceRegions(art: RgbaBuffer, draft: RgbaBuffer, bounds: Rect) {
  if (
    !Number.isSafeInteger(bounds.x) ||
    !Number.isSafeInteger(bounds.y) ||
    bounds.x < 0 ||
    bounds.y < 0 ||
    bounds.width !== art.width ||
    bounds.height !== art.height ||
    art.width < 1 ||
    art.height < 1 ||
    bounds.x + bounds.width > draft.width ||
    bounds.y + bounds.height > draft.height
  )
    throw new RangeError(
      "Reference comparison requires a matching crop inside the aligned reference",
    );
  const blockWidth = Math.ceil(bounds.width / 8);
  const blockHeight = Math.ceil(bounds.height / 8);
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const artBytes = new DataView(art.data.buffer, art.data.byteOffset, art.data.byteLength);
  const referenceBytes = new DataView(
    draft.data.buffer,
    draft.data.byteOffset,
    draft.data.byteLength,
  );
  const worst = [];
  let total = 0;
  for (let y = bounds.y; y < bottom; y += blockHeight) {
    for (let x = bounds.x; x < right; x += blockWidth) {
      const width = Math.min(blockWidth, right - x);
      const height = Math.min(blockHeight, bottom - y);
      let difference = 0;
      for (let py = y; py < y + height; py++) {
        for (let px = x; px < x + width; px++) {
          const a = artBytes.getUint32(((py - bounds.y) * art.width + px - bounds.x) * 4);
          const b = referenceBytes.getUint32((py * draft.width + px) * 4);
          if (a !== b) difference += Math.sqrt(colorDistance(rgbaWord(a), rgbaWord(b)));
        }
      }
      total += difference;
      if (difference > 0)
        worst.push({ x, y, width, height, distance: difference / (width * height) });
    }
  }
  const mean_distance = total / (bounds.width * bounds.height);
  return {
    mean_distance,
    similarity: 1 / (1 + mean_distance),
    worst_regions: worst
      .sort((a, b) => b.distance - a.distance || a.y - b.y || a.x - b.x)
      .slice(0, 5),
  };
}
