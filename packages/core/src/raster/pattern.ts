import { integer } from "./internal.js";

export interface DitherPattern {
  width: number;
  height: number;
  values: readonly number[];
  levels: number;
}
export interface RasterMask {
  pattern: DitherPattern;
  coverage: number;
}

export function validatePattern(pattern: DitherPattern): void {
  integer(pattern.width, "pattern width", 1, 64);
  integer(pattern.height, "pattern height", 1, 64);
  const area = pattern.width * pattern.height;
  integer(pattern.levels, "pattern levels", 1, area);
  if (!Array.isArray(pattern.values) || pattern.values.length !== area)
    throw new TypeError("Pattern length mismatch");
  const ranks = new Set<number>();
  for (const value of pattern.values) {
    integer(value, "pattern rank", 0, pattern.levels - 1);
    ranks.add(value);
  }
  if (ranks.size !== pattern.levels) throw new RangeError("Pattern ranks must cover every level");
}

export function validateMask(mask?: RasterMask): void {
  if (mask === undefined) return;
  validatePattern(mask.pattern);
  if (!Number.isFinite(mask.coverage) || mask.coverage < 0 || mask.coverage > 1) {
    throw new RangeError("Mask coverage must be in [0, 1]");
  }
}

/** Custom rectangular integer rank matrix, at most 64x64, covering levels 0..max.
 * Repeated ranks are allowed; thresholds sit at the midpoint of each rank interval.
 */
export function customPattern(matrix: readonly (readonly number[])[]): DitherPattern {
  const width = matrix[0]?.length ?? 0;
  integer(width, "pattern width", 1, 64);
  integer(matrix.length, "pattern height", 1, 64);
  if (matrix.some((row) => row.length !== width))
    throw new RangeError("Pattern rows must be rectangular");
  const values = matrix.flat();
  const pattern = { width, height: matrix.length, values, levels: Math.max(...values) + 1 };
  validatePattern(pattern);
  return Object.freeze({ ...pattern, values: Object.freeze(values) });
}

export function bayerPattern(size: 2 | 4 | 8): DitherPattern {
  if (size !== 2 && size !== 4 && size !== 8) throw new RangeError("Bayer size must be 2, 4 or 8");
  let matrix = [[0]];
  while (matrix.length < size) {
    const previous = matrix;
    const width = previous.length;
    const offsets = [
      [0, 2],
      [3, 1],
    ];
    matrix = Array.from({ length: width * 2 }, (_, y) =>
      Array.from(
        { length: width * 2 },
        (_, x) =>
          4 * (previous[y % width]?.[x % width] as number) +
          (offsets[Math.floor(y / width)]?.[Math.floor(x / width)] as number),
      ),
    );
  }
  return customPattern(matrix);
}

export function checkerPattern(): DitherPattern {
  return customPattern([
    [0, 1],
    [1, 0],
  ]);
}

export function threshold(pattern: DitherPattern, x: number, y: number): number {
  const column = ((x % pattern.width) + pattern.width) % pattern.width;
  const row = ((y % pattern.height) + pattern.height) % pattern.height;
  return ((pattern.values[row * pattern.width + column] as number) + 0.5) / pattern.levels;
}

/** Absolute canvas anchoring, including negative coordinates. Exact threshold ties are covered. */
export function patternAt(pattern: DitherPattern, x: number, y: number): number {
  validatePattern(pattern);
  integer(x, "pattern x");
  integer(y, "pattern y");
  return threshold(pattern, x, y);
}

export function covered(mask: RasterMask | undefined, x: number, y: number): boolean {
  return !mask || mask.coverage >= threshold(mask.pattern, x, y);
}
