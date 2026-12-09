import type { RgbaBuffer } from "./model/schemas.js";
import type {
  QualityCategory,
  QualityFinding,
  QualityFrame,
  QualityRubric,
  ReportFinding,
} from "./quality-types.js";
import type { Point, Rect } from "./raster/internal.js";
import { pixelKey } from "./vision/internal.js";

type Direction = readonly [dx: number, dy: number];
const LIGHT_DIRECTIONS = {
  top: [0, -1],
  "top-right": [1, -1],
  right: [1, 0],
  "bottom-right": [1, 1],
  bottom: [0, 1],
  "bottom-left": [-1, 1],
  left: [-1, 0],
  "top-left": [-1, -1],
} as const satisfies Record<NonNullable<QualityRubric["lightDirection"]>, Direction>;
const AXES = [LIGHT_DIRECTIONS.right, LIGHT_DIRECTIONS.bottom];
const CARDINAL = [
  LIGHT_DIRECTIONS.top,
  LIGHT_DIRECTIONS.right,
  LIGHT_DIRECTIONS.bottom,
  LIGHT_DIRECTIONS.left,
];
const DIAGONAL = [
  LIGHT_DIRECTIONS["top-right"],
  LIGHT_DIRECTIONS["bottom-right"],
  LIGHT_DIRECTIONS["bottom-left"],
  LIGHT_DIRECTIONS["top-left"],
];
const NEIGHBORS = [...CARDINAL, ...DIAGONAL];
const LINE_AXES = [...AXES, LIGHT_DIRECTIONS["bottom-right"], LIGHT_DIRECTIONS["top-right"]];
const SMALL_SPRITE_SIDE = 32;

type Sample = (x: number, y: number) => number;
type Note = (
  code: string,
  location: Point | Rect,
  severity: QualityFinding["severity"],
  message: string,
) => void;

interface Raster {
  width: number;
  height: number;
  pixels: Uint32Array;
  bounds: Rect;
  visibleCount: number;
  sample: Sample;
}

const alpha = (key: number): number => key & 255;
const opaque = (key: number): boolean => alpha(key) === 255;
// Luma in byte units times 10,000; the thresholds below use the same integer scale.
const value = (key: number): number =>
  (key >>> 24) * 2126 + ((key >>> 16) & 255) * 7152 + ((key >>> 8) & 255) * 722;

function prepareRaster(image: RgbaBuffer): Raster | undefined {
  const { width, height, data } = image;
  const pixels = new Uint32Array(width * height);
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  let visibleCount = 0;
  for (let index = 0; index < pixels.length; index++) {
    if (data[index * 4 + 3] === 0) continue;
    pixels[index] = pixelKey(image, index);
    const x = index % width;
    const y = Math.floor(index / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = y;
    visibleCount++;
  }
  if (visibleCount === 0) return undefined;

  return {
    width,
    height,
    pixels,
    bounds: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 },
    visibleCount,
    sample: (x, y) =>
      x < 0 || x >= width || y < 0 || y >= height ? 0 : (pixels[y * width + x] as number),
  };
}

function findPoint(
  raster: Raster,
  test: (x: number, y: number, color: number) => boolean,
): Point | undefined {
  const { x: left, y: top, width, height } = raster.bounds;
  for (let y = top; y < top + height; y++) {
    for (let x = left; x < left + width; x++) {
      if (test(x, y, raster.sample(x, y))) return { x, y };
    }
  }
}

function visitComponents(
  { width, height, pixels }: Raster,
  byColor: boolean,
  visit: (start: Point, size: number) => void,
): void {
  const visited = new Uint8Array(pixels.length);
  const queue = new Uint32Array(pixels.length);
  for (let start = 0; start < pixels.length; start++) {
    const color = pixels[start];
    if (!color || visited[start]) continue;
    visited[start] = 1;
    queue[0] = start;
    let size = 1;
    for (let head = 0; head < size; head++) {
      const index = queue[head] as number;
      const x = index % width;
      const y = Math.floor(index / width);
      for (const [dx, dy] of NEIGHBORS) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const next = ny * width + nx;
        if (visited[next] || !pixels[next] || (byColor && pixels[next] !== color)) continue;
        visited[next] = 1;
        queue[size++] = next;
      }
    }
    visit({ x: start % width, y: Math.floor(start / width) }, size);
  }
}

function inspectReadability(raster: Raster, note: Note): void {
  let largest: { point: Point; size: number } | undefined;
  let fragment: { point: Point; size: number } | undefined;
  visitComponents(raster, false, (point, size) => {
    if (size < 2) return; // The clusters category checks detached single pixels.
    if (size > (largest?.size ?? 0)) {
      fragment = largest;
      largest = { point, size };
    } else if (size > (fragment?.size ?? 0)) {
      fragment = { point, size };
    }
  });
  if (fragment) {
    note(
      "silhouette_fragmented",
      fragment.point,
      "medium",
      "The 1× silhouette has separate visible components of at least two pixels each.",
    );
  }

  const { sample, bounds } = raster;
  let edges = 0;
  let lowContrast = 0;
  let first: Point | undefined;
  for (let y = bounds.y; y < bounds.y + bounds.height; y++) {
    for (let x = bounds.x; x < bounds.x + bounds.width; x++) {
      const color = sample(x, y);
      if (!opaque(color)) continue;
      for (const [dx, dy] of AXES) {
        const next = sample(x + dx, y + dy);
        if (next === color || !opaque(next)) continue;
        edges++;
        if (Math.abs(value(color) - value(next)) <= 160_000) {
          lowContrast++;
          first ??= { x, y };
        }
      }
    }
  }
  if (first && lowContrast >= 3 && lowContrast * 2 >= edges) {
    note(
      "low_value_contrast",
      first,
      "medium",
      `${lowContrast} of ${edges} distinct opaque color joins differ by at most 16 luma levels.`,
    );
  }

  if (bounds.width > SMALL_SPRITE_SIDE || bounds.height > SMALL_SPRITE_SIDE) return;
  const neck = findPoint(
    raster,
    (x, y, color) =>
      color !== 0 &&
      AXES.some(([dx, dy]) => {
        if (sample(x - dy, y - dx) || sample(x + dy, y + dx)) return false;
        return [-1, 1].every((sign) => {
          const nx = x + sign * dx;
          const ny = y + sign * dy;
          return sample(nx, ny) && (sample(nx - dy, ny - dx) || sample(nx + dy, ny + dx));
        });
      }),
  );
  if (neck)
    note(
      "fragile_small_detail",
      neck,
      "low",
      "A one-pixel neck between thicker shapes may be hard to read at small size.",
    );
}

function doubledDiagonal(sample: Sample, x: number, y: number, color: number): boolean {
  if (!color) return false;
  // The two arms continue on the same diagonal on both ends of the extra elbow.
  return DIAGONAL.some(
    ([dx, dy]) =>
      sample(x + dx, y) === color &&
      sample(x, y + dy) === color &&
      sample(x + dx, y + dy) !== color &&
      sample(x - dx, y) !== color &&
      sample(x, y - dy) !== color &&
      sample(x + 2 * dx, y - dy) === color &&
      sample(x - dx, y + 2 * dy) === color,
  );
}

function lineBulge(sample: Sample, x: number, y: number, color: number): boolean {
  if (!color) return false;
  for (const [nx, ny] of CARDINAL) {
    const hasBase = (tx: number, ty: number) =>
      sample(tx + nx, ty + ny) === color && sample(tx + 2 * nx, ty + 2 * ny) !== color;
    if (sample(x - ny, y - nx) === color || !hasBase(x - ny, y - nx)) continue;

    let count = 0;
    let tx = x;
    let ty = y;
    while (
      count < 4 &&
      sample(tx, ty) === color &&
      hasBase(tx, ty) &&
      sample(tx - nx, ty - ny) !== color
    ) {
      count++;
      tx += ny;
      ty += nx;
    }
    if (count > 0 && count <= 3 && sample(tx, ty) !== color && hasBase(tx, ty)) return true;
  }
  return false;
}

function lineGap(sample: Sample, x: number, y: number, color: number): boolean {
  for (const [dx, dy] of LINE_AXES) {
    const stroke = sample(x + dx, y + dy);
    if (!stroke || stroke === color || sample(x - dx, y - dy) !== stroke) continue;
    if (sample(x + 2 * dx, y + 2 * dy) !== stroke || sample(x - 2 * dx, y - 2 * dy) !== stroke)
      continue;
    const thin = [-1, 1].every((sign) => {
      const nx = x + sign * dx;
      const ny = y + sign * dy;
      return sample(nx - dy, ny + dx) !== stroke && sample(nx + dy, ny - dx) !== stroke;
    });
    if (thin) return true;
  }
  return false;
}

function inspectLine(raster: Raster, note: Note): void {
  const { sample } = raster;
  const doubled = findPoint(raster, (x, y, color) => doubledDiagonal(sample, x, y, color));
  if (doubled)
    note(
      "doubled_diagonal_pixel",
      doubled,
      "low",
      "An extra elbow joins two pixels already connected by a continuing diagonal.",
    );
  const bulge = findPoint(raster, (x, y, color) => lineBulge(sample, x, y, color));
  if (bulge)
    note(
      "uneven_line_thickness",
      bulge,
      "low",
      "A short two-pixel-thick run interrupts a one-pixel-thick line.",
    );
  const gap = findPoint(raster, (x, y, color) => lineGap(sample, x, y, color));
  if (gap)
    note(
      "broken_line",
      gap,
      "medium",
      "A one-pixel break separates aligned, matching thin strokes.",
    );
}

function hasBands(sample: Sample, x: number, y: number, color: number): boolean {
  if (!opaque(color)) return false;
  for (const [dx, dy] of AXES) {
    const before = sample(x - dx, y - dy);
    const after = sample(x + dx, y + dy);
    if (!opaque(before) || !opaque(after) || before === color || after === color) continue;
    const firstStep = value(color) - value(before);
    const nextStep = value(after) - value(color);
    if (firstStep * nextStep <= 0 || Math.abs(firstStep) < 200_000 || Math.abs(nextStep) < 200_000)
      continue;

    let thinBefore = true;
    let thinAfter = true;
    let span = 0;
    for (; span < 4; span++) {
      const tx = x + span * dy;
      const ty = y + span * dx;
      if (
        sample(tx, ty) !== color ||
        sample(tx - dx, ty - dy) !== before ||
        sample(tx + dx, ty + dy) !== after
      )
        break;
      thinBefore &&= sample(tx - 2 * dx, ty - 2 * dy) !== before;
      thinAfter &&= sample(tx + 2 * dx, ty + 2 * dy) !== after;
      if (!thinBefore && !thinAfter) break;
    }
    if (span === 4) return true;
  }
  return false;
}

function hasPillow(sample: Sample, x: number, y: number, color: number): boolean {
  if (!opaque(color)) return false;
  return AXES.every(([dx, dy]) => {
    let previous = value(color);
    let drops = 0;
    for (let radius = 1; radius <= 4; radius++) {
      const next = sample(x + radius * dx, y + radius * dy);
      if (!opaque(next) || next !== sample(x - radius * dx, y - radius * dy)) return false;
      const light = value(next);
      if (light > previous) return false;
      if (previous - light >= 200_000 && ++drops === 2) return true;
      previous = light;
    }
    return false;
  });
}

function findFlatArea({ bounds, sample }: Raster): Rect | undefined {
  const size = 8;
  if (bounds.width < size || bounds.height < size) return undefined;
  const sides = new Uint16Array(bounds.width);
  // A same-color square ending here extends the minimum of the three adjacent squares.
  for (let y = bounds.y; y < bounds.y + bounds.height; y++) {
    let upperLeft = 0;
    for (let column = 0; column < bounds.width; column++) {
      const x = bounds.x + column;
      const color = sample(x, y);
      const above = sides[column] as number;
      let side = opaque(color) ? 1 : 0;
      if (
        side &&
        column > 0 &&
        color === sample(x - 1, y) &&
        color === sample(x, y - 1) &&
        color === sample(x - 1, y - 1)
      ) {
        side += Math.min(sides[column - 1] as number, above, upperLeft);
      }
      if (side === size) return { x: x - size + 1, y: y - size + 1, width: size, height: size };
      sides[column] = side;
      upperLeft = above;
    }
  }
}

function findReversedLight(raster: Raster, [dx, dy]: Direction): Point | undefined {
  const { sample } = raster;
  return findPoint(raster, (x, y, color) => {
    const facing = sample(x + dx, y + dy);
    if (!opaque(color) || !opaque(facing) || value(color) - value(facing) < 240_000) return false;
    // Along this ray, both samples must be inside the opaque shape rather than its endcaps.
    if (!opaque(sample(x - dx, y - dy)) || !opaque(sample(x + 2 * dx, y + 2 * dy))) return false;
    const redChange = (color >>> 24) - (facing >>> 24);
    const greenChange = ((color >>> 16) & 255) - ((facing >>> 16) & 255);
    const blueChange = ((color >>> 8) & 255) - ((facing >>> 8) & 255);
    // Ignore abrupt changes in chroma that are weak evidence of a single material's shade ramp.
    return (
      Math.max(redChange, greenChange, blueChange) - Math.min(redChange, greenChange, blueChange) <=
      72
    );
  });
}

function inspectShading(raster: Raster, rules: QualityRubric, note: Note): void {
  const { sample } = raster;
  const banding = findPoint(raster, (x, y, color) => hasBands(sample, x, y, color));
  if (banding)
    note(
      "shading_banding",
      banding,
      "low",
      "Adjacent one-pixel shade bands follow the same straight run for at least four pixels.",
    );
  const pillow = findPoint(raster, (x, y, color) => hasPillow(sample, x, y, color));
  if (pillow)
    note(
      "pillow_shading",
      pillow,
      "low",
      "Shade values fall by two steps in all four directions from a bright center.",
    );
  if (rules.lightDirection) {
    const reversed = findReversedLight(raster, LIGHT_DIRECTIONS[rules.lightDirection]);
    if (reversed)
      note(
        "reversed_light_direction",
        reversed,
        "medium",
        `This interior pixel is brighter than the similar color toward the expected ${rules.lightDirection} light.`,
      );
  }
  const flat = findFlatArea(raster);
  if (flat)
    note(
      "flat_shading_area",
      flat,
      "low",
      "An 8×8 opaque area uses one color; review whether it needs shading for form.",
    );
}

function inspectClusters(raster: Raster, note: Note): void {
  const { bounds, sample, visibleCount } = raster;
  if (visibleCount > 1) {
    const detached = findPoint(
      raster,
      (x, y, color) => color !== 0 && NEIGHBORS.every(([dx, dy]) => sample(x + dx, y + dy) === 0),
    );
    if (detached)
      note(
        "detached_single_pixel",
        detached,
        "low",
        "This visible pixel has no visible neighbors, even diagonally.",
      );
  }

  const stray = findPoint(raster, (x, y, color) => {
    const surround = sample(x - 1, y);
    return (
      color !== 0 &&
      surround !== 0 &&
      surround !== color &&
      CARDINAL.every(([dx, dy]) => sample(x + dx, y + dy) === surround) &&
      DIAGONAL.every(([dx, dy]) => sample(x + dx, y + dy) !== color)
    );
  });
  if (stray)
    note(
      "stray_cluster_pixel",
      stray,
      "low",
      "A same-color singleton is enclosed by another color on all four sides.",
    );

  const window: number[] = [];
  const clutter = findPoint(raster, (x, y) => {
    if (
      x <= bounds.x ||
      x >= bounds.x + bounds.width - 1 ||
      y <= bounds.y ||
      y >= bounds.y + bounds.height - 1
    )
      return false;
    window.length = 0;
    let joins = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const color = sample(x + dx, y + dy);
        if (!opaque(color)) return false;
        if (!window.includes(color)) window.push(color);
        if (dx > -1 && color !== sample(x + dx - 1, y + dy)) joins++;
        if (dy > -1 && color !== sample(x + dx, y + dy - 1)) joins++;
      }
    }
    return window.length >= 5 && joins >= 10;
  });
  if (clutter)
    note(
      "cluster_clutter",
      { x: clutter.x - 1, y: clutter.y - 1, width: 3, height: 3 },
      "low",
      "A 3×3 area has at least five opaque colors and ten differing cardinal joins.",
    );

  if (bounds.width > SMALL_SPRITE_SIDE || bounds.height > SMALL_SPRITE_SIDE || visibleCount < 16)
    return;
  let firstTiny: Point | undefined;
  let tinyClusters = 0;
  let tinyPixels = 0;
  visitComponents(raster, true, (point, size) => {
    if (size > 2) return;
    firstTiny ??= point;
    tinyClusters++;
    tinyPixels += size;
  });
  if (firstTiny && tinyClusters >= 6 && tinyPixels * 3 >= visibleCount) {
    note(
      "over_detail",
      firstTiny,
      "low",
      `${tinyPixels} of ${visibleCount} visible pixels in this small sprite belong to one- or two-pixel color clusters.`,
    );
  }
}

function hasAlphaFringe(sample: Sample, x: number, y: number, color: number): boolean {
  const coverage = alpha(color);
  if (coverage === 0 || coverage === 255) return false;
  for (const [dx, dy] of NEIGHBORS) {
    if (sample(x - dx, y - dy)) continue;
    const next = alpha(sample(x + dx, y + dy));
    if (next > coverage && next < 255 && opaque(sample(x + 2 * dx, y + 2 * dy))) return true;
    if (dx !== 0 && dy !== 0) continue;
    if (
      next === 255 &&
      [-1, 1].every((sign) => {
        const tx = x + sign * dy;
        const ty = y + sign * dx;
        return opaque(sample(tx, ty)) && sample(tx - dx, ty - dy) === 0;
      })
    )
      return true;
  }
  return false;
}

function followsContour(pixel: Sample, edges: Int32Array, line: number, inward: number): boolean {
  for (let row = line; row < line + 3; row++) {
    const first = edges[row] as number;
    const second = edges[row + 1] as number;
    if (Math.abs(first - second) <= 1) continue;
    const firstIsOuter = (second - first) * inward > 0;
    const outer = firstIsOuter ? first : second;
    const inner = firstIsOuter ? second : first;
    const outerLine = firstIsOuter ? row : row + 1;
    // The outer run must reach a neighbor of the next edge, with no transparent break.
    for (let at = outer + inward; at !== inner; at += inward) {
      if (!pixel(at, outerLine)) return false;
    }
  }
  return true;
}

function inspectContours(
  raster: Raster,
  lineNote: Note | undefined,
  aaNote: Note | undefined,
): void {
  const { width, height, sample } = raster;
  for (const scanX of [true, false]) {
    const depth = scanX ? width : height;
    const lines = scanX ? height : width;
    if (lines < 4) continue;
    const pixel = scanX ? sample : (at: number, line: number) => sample(line, at);
    const edges = new Int32Array(lines);
    for (const towardBody of [1, -1]) {
      if (!lineNote && !aaNote) return;
      for (let line = 0; line < lines; line++) {
        let at = towardBody === 1 ? 0 : depth - 1;
        while (at >= 0 && at < depth && pixel(at, line) === 0) at += towardBody;
        edges[line] = at >= 0 && at < depth ? at : -1;
      }
      for (let line = 0; line <= lines - 4; line++) {
        const a = edges[line] as number;
        const b = edges[line + 1] as number;
        const c = edges[line + 2] as number;
        const d = edges[line + 3] as number;
        if (a < 0 || b < 0 || c < 0 || d < 0) continue;
        const first = b - a;
        const middle = c - b;
        const last = d - c;
        const stepSpike = first === last && first * middle > 0 && Math.abs(middle - first) >= 2;
        const edgeReversal = a === b && a === d && a === edges[line + 4] && Math.abs(middle) === 1;
        if (
          lineNote &&
          (edgeReversal || (stepSpike && followsContour(pixel, edges, line, towardBody)))
        ) {
          const at = edgeReversal && (c - a) * towardBody > 0 ? a : c;
          const point = scanX ? { x: at, y: line + 2 } : { x: line + 2, y: at };
          lineNote(
            "jagged_steps",
            point,
            "low",
            "The outer contour reverses for one pixel or has a step two pixels different from its neighbors.",
          );
          lineNote = undefined;
        }
        const bends =
          first * last >= 0 && Math.abs(middle - first) === 1 && last - middle === middle - first;
        if (
          aaNote &&
          bends &&
          [a, b, c, d].every((at, i) => {
            const color = pixel(at, line + i);
            return opaque(color) && color === pixel(at + towardBody, line + i);
          }) &&
          followsContour(pixel, edges, line, towardBody)
        ) {
          const point = scanX ? { x: c, y: line + 2 } : { x: line + 2, y: c };
          aaNote(
            "missing_curve_aa",
            point,
            "low",
            "A curved outer stair uses only flat opaque edge pixels; review whether hand anti-aliasing would help.",
          );
          aaNote = undefined;
        }
        if (!lineNote && !aaNote) return;
      }
    }
  }
}

function inspectGeometry(
  raster: Raster,
  { symmetry, tileable, expectedProportions }: QualityRubric,
  note: Note,
): void {
  const { sample, bounds, width, height } = raster;
  if (symmetry === "horizontal" || symmetry === "both") {
    const axisX2 = 2 * bounds.x + bounds.width - 1;
    const mismatch = findPoint(
      raster,
      (x, y, color) => 2 * x < axisX2 && color !== sample(axisX2 - x, y),
    );
    if (mismatch)
      note(
        "asymmetry_horizontal",
        mismatch,
        "high",
        "Visible RGBA differs from its left/right reflection across the center of the visible bounds.",
      );
  }
  if (symmetry === "vertical" || symmetry === "both") {
    const axisY2 = 2 * bounds.y + bounds.height - 1;
    const mismatch = findPoint(
      raster,
      (x, y, color) => 2 * y < axisY2 && color !== sample(x, axisY2 - y),
    );
    if (mismatch)
      note(
        "asymmetry_vertical",
        mismatch,
        "high",
        "Visible RGBA differs from its top/bottom reflection across the center of the visible bounds.",
      );
  }
  if (
    expectedProportions &&
    bounds.width * expectedProportions.height !== bounds.height * expectedProportions.width
  ) {
    note(
      "proportion_mismatch",
      bounds,
      "high",
      `The visible ${bounds.width}:${bounds.height} ratio differs from the requested ${expectedProportions.width}:${expectedProportions.height}.`,
    );
  }

  for (const axis of ["x", "y"] as const) {
    if (tileable !== axis && tileable !== "both") continue;
    const alongX = axis === "x";
    let colorMismatch: Point | undefined;
    let alphaMismatch: Point | undefined;
    for (let cross = 0; cross < (alongX ? height : width); cross++) {
      const point = alongX ? { x: 0, y: cross } : { x: cross, y: 0 };
      const first = sample(point.x, point.y);
      const last = alongX ? sample(width - 1, cross) : sample(cross, height - 1);
      if (first === last) continue;
      if (alpha(first) !== alpha(last)) {
        alphaMismatch = point;
        break;
      }
      colorMismatch ??= point;
    }
    const point = alphaMismatch ?? colorMismatch;
    if (point) {
      note(
        `tile_seam_${axis}`,
        point,
        alphaMismatch ? "high" : "medium",
        `Opposite ${axis}-axis tile edges do not match in visible RGBA.`,
      );
    }
  }
}

/** Reports one representative location per subrule and frame. All passes are linear in source pixels. */
export function inspectRaster(
  frame: QualityFrame,
  rules: QualityRubric,
  report: ReportFinding,
): void {
  const enabled = (category: QualityCategory) => rules.categories?.includes(category) ?? true;
  const readability = enabled("readability");
  const line = enabled("line");
  const shading = enabled("shading");
  const clusters = enabled("clusters");
  const aa = enabled("anti_aliasing");
  const geometry =
    enabled("geometry") && (rules.symmetry || rules.tileable || rules.expectedProportions);
  if (!(readability || line || shading || clusters || aa || geometry)) return;
  const raster = prepareRaster(frame.image);
  if (!raster) return;

  const forCategory =
    (category: QualityCategory): Note =>
    (code, location, severity, message) =>
      report({ category, code, frame: frame.frame, ...location, severity, message });
  if (readability) inspectReadability(raster, forCategory("readability"));
  if (line) inspectLine(raster, forCategory("line"));
  if (shading) inspectShading(raster, rules, forCategory("shading"));
  if (clusters) inspectClusters(raster, forCategory("clusters"));
  const aaNote = aa ? forCategory("anti_aliasing") : undefined;
  if (aaNote) {
    const fringe = findPoint(raster, (x, y, color) => hasAlphaFringe(raster.sample, x, y, color));
    if (fringe)
      aaNote(
        "accidental_alpha_fringe",
        fringe,
        "medium",
        "Partial alpha feathers the silhouette or breaks an otherwise opaque straight edge.",
      );
  }
  if (line || aa) inspectContours(raster, line ? forCategory("line") : undefined, aaNote);
  if (geometry) inspectGeometry(raster, rules, forCategory("geometry"));
}
