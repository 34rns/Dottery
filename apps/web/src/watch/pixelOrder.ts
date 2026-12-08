import type { RasterImage } from "@dottery/core/formats";
import { line, MAX_COORDINATE, type Point } from "@dottery/core/raster";
import type { WatchHint } from "@dottery/daemon/protocol";

const MAX_CHANGED_PIXELS = 4096;

function isRasterPoint(point: Point | undefined): point is Point {
  return (
    !!point &&
    Number.isInteger(point.x) &&
    Number.isInteger(point.y) &&
    Math.abs(point.x) <= MAX_COORDINATE &&
    Math.abs(point.y) <= MAX_COORDINATE
  );
}

/** Hints only order changed composite pixels; they cannot supply new colors. */
export function changedPixelOrder(
  previous: RasterImage,
  current: RasterImage,
  hint: WatchHint,
): number[] | null {
  if (previous === current) return [];
  const { width, height, data } = current;
  const before = previous.data;
  const changed = new Set<number>();
  for (let offset = 0; offset < data.length; offset += 4) {
    if (
      data[offset] !== before[offset] ||
      data[offset + 1] !== before[offset + 1] ||
      data[offset + 2] !== before[offset + 2] ||
      data[offset + 3] !== before[offset + 3]
    ) {
      changed.add(offset / 4);
      if (changed.size > MAX_CHANGED_PIXELS) return null;
    }
  }
  if (!changed.size) return [];

  const order: number[] = [];
  const reveal = (pixel: number) => {
    if (changed.delete(pixel)) order.push(pixel);
  };
  const inBounds = ({ x, y }: Point) => x >= 0 && x < width && y >= 0 && y < height;
  const [from, to] = hint.points ?? [];
  if (hint.kind === "line" && isRasterPoint(from) && isRasterPoint(to)) {
    const samples = [
      ...line(
        { width, height, colorMode: "indexed", data: new Uint8Array(width * height) },
        from,
        to,
        1,
      ),
    ];
    const horizontal = Math.abs(to.x - from.x) >= Math.abs(to.y - from.y);
    if (horizontal ? from.x > to.x : from.y > to.y) samples.reverse();
    for (const pixel of samples) reveal(pixel);
  } else if (hint.kind === "pixels" && hint.points) {
    for (const point of hint.points) {
      if (isRasterPoint(point) && inBounds(point)) reveal(point.y * width + point.x);
    }
  } else if (hint.kind === "fill" && isRasterPoint(from)) {
    if (inBounds(from)) reveal(from.y * width + from.x);
    // Entries appended during iteration are the next breadth-first frontier.
    for (const pixel of order) {
      const x = pixel % width;
      if (x + 1 < width) reveal(pixel + 1);
      if (pixel + width < width * height) reveal(pixel + width);
      if (x > 0) reveal(pixel - 1);
      if (pixel >= width) reveal(pixel - width);
    }
    // A hidden seed or disconnected changed region can still spread by distance from the seed.
    const distance = (pixel: number) =>
      Math.abs((pixel % width) - from.x) + Math.abs(Math.floor(pixel / width) - from.y);
    return [...order, ...[...changed].sort((a, b) => distance(a) - distance(b))];
  }
  return [...order, ...changed];
}
