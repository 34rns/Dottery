import { integer } from "./internal.js";

/** Midpoint ellipse in an inclusive integer bounding box, including even-sized centers.
 * Extents are capped at 8192: bounded work and exact Number integer intermediates.
 */
export function ellipseBoundary(
  width: number,
  height: number,
  plot: (x: number, y: number) => void,
): void {
  integer(width, "ellipse width", 0, 8192);
  integer(height, "ellipse height", 0, 8192);
  if (width === 0 || height === 0) return;
  if (width === 1 || height === 1) {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) plot(x, y);
    return;
  }
  let left = 0;
  let right = width - 1;
  const a = width - 1;
  const b = height - 1;
  const odd = b % 2;
  let bottom = Math.floor((b + 1) / 2);
  let top = bottom - odd;
  let dx = 4 * (1 - a) * b * b;
  let dy = 4 * (odd + 1) * a * a;
  let error = dx + dy + odd * a * a;
  const stepY = 8 * a * a;
  const stepX = 8 * b * b;
  do {
    plot(right, bottom);
    plot(left, bottom);
    plot(left, top);
    plot(right, top);
    const twice = 2 * error;
    if (twice <= dy) {
      bottom++;
      top--;
      dy += stepY;
      error += dy;
    }
    if (twice >= dx || 2 * error > dy) {
      left++;
      right--;
      dx += stepX;
      error += dx;
    }
  } while (left <= right);
  while (bottom - top < b) {
    plot(left - 1, bottom);
    plot(right + 1, bottom);
    bottom++;
    plot(left - 1, top);
    plot(right + 1, top);
    top--;
  }
}

export function ellipseSpans(width: number, height: number): Map<number, [number, number]> {
  const rows = new Map<number, [number, number]>();
  ellipseBoundary(width, height, (x, y) => {
    const row = rows.get(y);
    if (row) {
      row[0] = Math.min(row[0], x);
      row[1] = Math.max(row[1], x);
    } else rows.set(y, [x, x]);
  });
  return rows;
}
