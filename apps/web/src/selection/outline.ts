import { type SelectionMask, validateSelection } from "@dottery/core/selection";

/** One byte per cell: top=1, right=2, bottom=4, left=8; no edge-object expansion. */
export function selectionOutline(mask: SelectionMask): {
  width: number;
  height: number;
  data: Uint8Array;
} {
  validateSelection(mask);
  const { width, height } = mask;
  const data = new Uint8Array(width * height);
  const has = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    const index = y * width + x;
    return ((mask.data[index >> 3] as number) & (1 << (index & 7))) !== 0;
  };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!has(x, y)) continue;
      data[y * width + x] =
        (has(x, y - 1) ? 0 : 1) |
        (has(x + 1, y) ? 0 : 2) |
        (has(x, y + 1) ? 0 : 4) |
        (has(x - 1, y) ? 0 : 8);
    }
  return { width, height, data };
}
