import { type Point, point } from "./internal.js";

/** Removes consecutive duplicates and unit orthogonal L corners; preserves first/last pixels.
 * Input samples are not interpolated; call before polyline. Returned points are copies.
 */
export function pixelPerfect(points: readonly Point[]): Point[] {
  points.forEach(point);
  const result: Point[] = [];
  for (const current of points) {
    const previous = result[result.length - 1];
    if (previous?.x === current.x && previous.y === current.y) continue;
    const before = result[result.length - 2];
    if (
      before &&
      previous &&
      Math.abs(before.x - current.x) === 1 &&
      Math.abs(before.y - current.y) === 1 &&
      Math.abs(before.x - previous.x) + Math.abs(before.y - previous.y) === 1 &&
      Math.abs(previous.x - current.x) + Math.abs(previous.y - current.y) === 1
    )
      result.pop();
    result.push({ ...current });
  }
  return result;
}
