import { colorKey, TRANSPARENT, validateIndexedPalette } from "./image/internal.js";
import type { Palette, PixelBuffer, RGBA } from "./model/schemas.js";
import { read, validateBuffer } from "./raster/internal.js";

export type SafeCandidate = {
  kind: "orphan" | "duplicate_color" | "jaggy";
  x: number;
  y: number;
  before: RGBA | number;
  after: RGBA | number;
};

const MAX_CANDIDATES = 256;
const CONTOUR_RADIUS = 2;
const INWARD_DIRECTIONS = [
  [0, 1],
  [0, -1],
  [1, 0],
  [-1, 0],
] as const;
const alpha = (rgba: number): number => rgba & 255;

type ColorPlane = { width: number; height: number; keyAt: (index: number) => number };

function indexedLookup(palette: Palette) {
  const { colors } = validateIndexedPalette(palette);
  const keys = new Uint32Array(colors.length);
  const canonical = new Uint8Array(colors.length);
  const first = new Map<number, number>();
  // Index zero is reserved even when its palette entry has identical RGBA to a nonzero entry.
  for (const [index, color] of colors.entries()) {
    if (index === 0) continue;
    const key = colorKey(color);
    keys[index] = key;
    const original = first.get(key);
    if (original === undefined) first.set(key, index);
    canonical[index] = original ?? index;
  }
  return { keys, canonical };
}

function isolated({ width, height, keyAt }: ColorPlane, x: number, y: number): boolean {
  const index = y * width + x;
  for (let row = Math.max(0, y - 1); row <= Math.min(y + 1, height - 1); row++) {
    for (let col = Math.max(0, x - 1); col <= Math.min(x + 1, width - 1); col++) {
      const neighbor = row * width + col;
      if (neighbor !== index && alpha(keyAt(neighbor)) > 0) return false;
    }
  }
  return true;
}

/** Locate the matching opaque backing of a 5-by-4 contour motif in any cardinal orientation. */
function contourBacking(
  { width, height, keyAt }: ColorPlane,
  x: number,
  y: number,
  center: number,
  fillNick: boolean,
): number | undefined {
  const index = y * width + x;
  for (const [dx, dy] of INWARD_DIRECTIONS) {
    const vertical = dy !== 0;
    const across = vertical ? x : y;
    const along = vertical ? y : x;
    const outsideEdge = along - (dx + dy);
    const insideEdge = along + CONTOUR_RADIUS * (dx + dy);
    if (
      across < CONTOUR_RADIUS ||
      across + CONTOUR_RADIUS >= (vertical ? width : height) ||
      Math.min(outsideEdge, insideEdge) < 0 ||
      Math.max(outsideEdge, insideEdge) >= (vertical ? height : width)
    )
      continue;

    const inward = dy * width + dx;
    const acrossStride = vertical ? 1 : width;
    const backing = index + inward;
    const solid = keyAt(backing);
    if (alpha(solid) !== 255 || (!fillNick && center !== solid) || alpha(keyAt(index - inward)))
      continue;

    // The exterior is clear; the defect row is ##.## (nick) or ..#.. (protrusion).
    // Two fully opaque, same-color rows on the inside distinguish a backed edge from a thin line.
    let matches = true;
    for (let step = -CONTOUR_RADIUS; step <= CONTOUR_RADIUS; step++) {
      const flank = index + acrossStride * step;
      if (
        alpha(keyAt(flank - inward)) !== 0 ||
        keyAt(flank + inward) !== solid ||
        keyAt(flank + 2 * inward) !== solid ||
        (step !== 0 && (fillNick ? keyAt(flank) !== solid : alpha(keyAt(flank)) !== 0))
      ) {
        matches = false;
        break;
      }
    }
    if (matches) return backing;
  }
  return undefined;
}

/** Read-only, row-major candidates for one native cel. Each target has at most one proposal. */
export function findSafeFixes(buffer: PixelBuffer, palette?: Palette): SafeCandidate[] {
  validateBuffer(buffer);
  const { width, height } = buffer;
  let canonical: Uint8Array | undefined;
  let keyAt: ColorPlane["keyAt"];
  if (buffer.colorMode === "indexed") {
    if (!palette) return [];
    const lookup = indexedLookup(palette);
    const { data } = buffer;
    if (data.some((index) => index >= lookup.keys.length))
      throw new RangeError("Pixel index does not exist in palette");
    canonical = lookup.canonical;
    keyAt = (index) => lookup.keys[data[index] as number] as number;
  } else {
    const view = new DataView(buffer.data.buffer, buffer.data.byteOffset, buffer.data.byteLength);
    keyAt = (index) => view.getUint32(index * 4);
  }

  const plane = { width, height, keyAt };
  const candidates: SafeCandidate[] = [];
  const blockedJaggies = new Set<number>();
  const blank = () => (buffer.colorMode === "indexed" ? 0 : { ...TRANSPARENT });
  let visible = 0;
  let orphans = 0;

  // Validated dimensions bound the scan. Each point only checks constant-size neighborhoods.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const color = keyAt(index);
      const opacity = alpha(color);
      if (opacity > 0) visible++;
      if (candidates.length === MAX_CANDIDATES) {
        if (orphans === 0 || visible > orphans) return candidates;
        continue; // Look for a visible pixel that will remain if every offered orphan is removed.
      }

      const native = buffer.colorMode === "indexed" ? (buffer.data[index] as number) : undefined;
      const canonicalIndex = native === undefined ? undefined : canonical?.[native];
      if (native !== undefined && canonicalIndex !== undefined && canonicalIndex !== native) {
        candidates.push({ kind: "duplicate_color", x, y, before: native, after: canonicalIndex });
        continue;
      }
      if (opacity > 0 && isolated(plane, x, y)) {
        candidates.push({ kind: "orphan", x, y, before: read(buffer, index), after: blank() });
        orphans++;
        continue;
      }

      // Do not overwrite transparent RGBA with hidden RGB or a nonzero transparent index.
      const fillNick = (native ?? color) === 0;
      if ((!fillNick && opacity !== 255) || blockedJaggies.has(index)) continue;
      const backing = contourBacking(plane, x, y, color, fillNick);
      if (backing === undefined) continue;

      const replacement = fillNick ? read(buffer, backing) : blank();
      const after =
        typeof replacement === "number" ? (canonical?.[replacement] ?? replacement) : replacement;
      candidates.push({ kind: "jaggy", x, y, before: read(buffer, index), after });
      // Exact remaps preserve every witness; opaque contour witnesses cannot be isolated orphans.
      // Block later jaggies within the maximum witness radius so their edits are independent.
      for (let row = y; row <= Math.min(y + CONTOUR_RADIUS, height - 1); row++) {
        for (
          let col = Math.max(x - CONTOUR_RADIUS, 0);
          col <= Math.min(x + CONTOUR_RADIUS, width - 1);
          col++
        )
          blockedJaggies.add(row * width + col);
      }
    }
  }

  // All proposals together must leave at least one of the original visible pixels.
  if (orphans > 0 && orphans === visible)
    candidates.splice(
      candidates.findIndex((candidate) => candidate.kind === "orphan"),
      1,
    );
  return candidates;
}
