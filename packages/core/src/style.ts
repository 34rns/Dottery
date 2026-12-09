import { renderFrames } from "./formats/export.js";
import { colorKey } from "./image/internal.js";
import {
  dimensionSchema,
  exceedsRasterLayerLimit,
  idSchema,
  type Layer,
  type PixelBuffer,
  type Project,
  type Sprite,
  type StyleBible,
  styleBibleSchema,
} from "./model/schemas.js";

const MAX_SOURCE_PIXELS = 4_194_304;
const MAX_COMPOSITE_VISITS = 16_777_216;
const MAX_INDEXED_BYTE_VISITS = 16_777_216;
const MAX_VALIDATION_RECORDS = 4_194_304;
const MAX_FRAMES = 256;
const MAX_REPORTED_VIOLATIONS = 128;
const OPAQUE_BLACK = colorKey({ r: 0, g: 0, b: 0, a: 255 });

export const styleRuleIds = [
  "palette",
  "outline",
  "lightDirection",
  "shadingLevels",
  "clusterSize",
  "detailDensity",
] as const;
export type StyleRule = (typeof styleRuleIds)[number];

const RATIONALE = {
  palette: "Visible export pixels must match a palette RGBA exactly; alpha zero is ignored.",
  outline:
    "A visible pixel borders the silhouette if a cardinal neighbor is transparent or off-canvas. Black requires opaque black there; colored requires a declared outline color. None only flags declared outline colors at the boundary. Selective allows gaps and can retreat one pixel inward by cardinal steps. None and selective only identify outlines from declared colors.",
  lightDirection:
    "Only immediate neighbors of different shades in the same declared dark-to-light ramp provide a sample along the named light direction; the light-facing pixel must be brighter.",
  shadingLevels:
    "Distinct visible shades are counted per declared ramp per frame; each new shade past the limit is flagged at its first pixel.",
  clusterSize:
    "Clusters join visible pixels of identical RGBA within a frame using the configured connectivity (four by default); undersized clusters are reported at their first pixel.",
  detailDensity:
    "Density counts same-color clusters per 100 visible pixels in a frame, ignoring transparency. Excess is reported at that frame's first visible pixel.",
} satisfies Record<StyleRule, string>;

export interface StyleViolation {
  rule: StyleRule;
  frame: number;
  x: number;
  y: number;
  message: string;
}
export interface StyleReport {
  violations: StyleViolation[];
  counts: Partial<Record<StyleRule, number>>;
  totalViolations: number;
  truncated: boolean;
  framesInspected: number[];
  rationale: Partial<Record<StyleRule, string>>;
  unevaluated: Partial<Record<StyleRule, string>>;
}

type Offset = readonly [dx: number, dy: number];
const LIGHT_OFFSETS = {
  top: [0, -1],
  "top-right": [1, -1],
  right: [1, 0],
  "bottom-right": [1, 1],
  bottom: [0, 1],
  "bottom-left": [-1, 1],
  left: [-1, 0],
  "top-left": [-1, -1],
} as const satisfies Record<NonNullable<StyleBible["lightDirection"]>, Offset>;
const CARDINAL = [LIGHT_OFFSETS.top, LIGHT_OFFSETS.right, LIGHT_OFFSETS.bottom, LIGHT_OFFSETS.left];

interface ClusterScan {
  visited: Uint8Array;
  queue: Uint32Array;
  offsets: readonly Offset[];
}

function clusterSize(
  { visited, queue, offsets }: ClusterScan,
  start: number,
  width: number,
  height: number,
  color: number,
  keyAt: (index: number) => number,
): number {
  // Mark before enqueuing so each visible pixel is visited once, even with diagonals.
  visited[start] = 1;
  queue[0] = start;
  let size = 1;
  for (let head = 0; head < size; head++) {
    const current = queue[head] as number;
    const currentX = current % width;
    const currentY = Math.floor(current / width);
    for (const [dx, dy] of offsets) {
      const x = currentX + dx;
      const y = currentY + dy;
      if (x < 0 || x >= width || y < 0 || y >= height) continue;
      const next = y * width + x;
      if (visited[next] || keyAt(next) !== color) continue;
      visited[next] = 1;
      queue[size++] = next;
    }
  }
  return size;
}

function outlineMessage(
  rule: StyleBible["outlineRule"],
  color: number,
  outlineColors: ReadonlySet<number>,
  x: number,
  y: number,
  isBoundary: (x: number, y: number) => boolean,
): string | undefined {
  switch (rule) {
    case "black":
      if (color !== OPAQUE_BLACK && isBoundary(x, y))
        return "Visible boundary pixel must be opaque black.";
      break;
    case "colored":
      if (!outlineColors.has(color) && isBoundary(x, y))
        return "Visible boundary pixel does not use a declared outline color.";
      break;
    case "none":
      if (outlineColors.has(color) && isBoundary(x, y))
        return "Visible boundary pixel uses a declared outline color, but the rule is none.";
      break;
    case "selective":
      // Declared swatches identify candidate ink; a missing segment is allowed. For an
      // interior candidate all four neighbors are visible and in bounds by definition.
      if (
        outlineColors.has(color) &&
        !isBoundary(x, y) &&
        !CARDINAL.some(([dx, dy]) => isBoundary(x + dx, y + dy))
      )
        return "Declared outline color is more than one pixel inside the boundary.";
      break;
  }
}

function guardIndexedWork(project: Project, selected: Sprite, frameCount: number): void {
  let visits = 0;
  for (const sprite of project.sprites) {
    // Export parses the whole project once, then the compositor scans all of the
    // selected sprite's indexed planes per frame, even hidden or unselected cels.
    const passes = sprite === selected ? frameCount + 1 : 1;
    const seen = new Set<Uint8Array>();
    const charge = (buffer: PixelBuffer) => {
      if (buffer.colorMode !== "indexed" || seen.has(buffer.data)) return;
      seen.add(buffer.data);
      visits += buffer.data.byteLength * passes;
      if (visits > MAX_INDEXED_BYTE_VISITS)
        throw new RangeError(
          "Style check indexed validation work exceeds 16,777,216 byte visits; request a single frame or reduce indexed data",
        );
    };
    for (const { buffer } of sprite.cels) charge(buffer);
    for (const map of sprite.tilemaps ?? []) for (const tile of map.tiles) charge(tile);
  }
}

function guardCompositeWork(
  sprite: Sprite,
  selected: ReadonlySet<number> | undefined,
  frameCount: number,
): void {
  const { width, height, layers, cels, tilemaps, frames, tags, references } = sprite;
  const area = width * height;
  // These are the compositor's hierarchy bounds, enforced here before export's project parse.
  if (exceedsRasterLayerLimit(layers, 4096))
    throw new RangeError("Style check exceeds 4096 layers");

  let records = 0;
  const chargeRecords = (count: number, passes = frameCount + 1) => {
    records += count * passes;
    if (records > MAX_VALIDATION_RECORDS)
      throw new RangeError(
        "Style check repeated validation work exceeds 4,194,304 record visits; request a single frame",
      );
  };
  chargeRecords(
    layers.length + cels.length + frames.length + tags.length + (references?.length ?? 0),
  );

  let visits = 0;
  const chargeRaster = (count: number) => {
    visits += count;
    if (visits > MAX_COMPOSITE_VISITS)
      throw new RangeError(
        "Style check composite work exceeds 16,777,216 pixel visits; request a single frame",
      );
  };
  chargeRaster(area * frameCount);

  const children = new Map<string | undefined, Layer[]>();
  for (const layer of layers) {
    const siblings = children.get(layer.parentId) ?? [];
    siblings.push(layer);
    children.set(layer.parentId, siblings);
  }
  const visited = new Set<string>();
  const active = new Set<string>();
  const walk = (parentId: string | undefined, depth: number, parentActive: boolean) => {
    for (const layer of children.get(parentId) ?? []) {
      if (visited.has(layer.id)) continue;
      if (depth > 128) throw new RangeError("Style check exceeds layer depth 128");
      visited.add(layer.id);
      // Both project and per-frame sprite validation walk ancestors, including hidden layers.
      chargeRecords(depth);
      const visible = parentActive && layer.visible && !layer.isGuide && layer.opacity !== 0;
      if (visible) {
        active.add(layer.id);
        if (layer.type === "group") chargeRaster(area * frameCount);
      }
      walk(layer.id, depth + 1, visible);
    }
  };
  walk(undefined, 1, true);
  if (visited.size !== layers.length)
    throw new RangeError("Invalid layer hierarchy for style check");

  const ownersByBacking = new Map<ArrayBufferLike, number>();
  const chargeOwnership = ({ data }: PixelBuffer) => {
    // Disjoint views of the same backing buffer are compared with every prior
    // owner in each sprite validation and again in the project-level refinement.
    const previous = ownersByBacking.get(data.buffer) ?? 0;
    chargeRecords(previous, frameCount + 2);
    ownersByBacking.set(data.buffer, previous + 1);
  };

  // Match the compositor's blend and source-sampling visits without walking raster bytes.
  // An empty image layer has no raster cost, while groups and tilemaps recur across frames.
  for (const map of tilemaps ?? []) {
    chargeRecords(1 + map.cells.length + map.tiles.length);
    for (const tile of map.tiles) chargeOwnership(tile);
    if (!active.has(map.layerId)) continue;
    const sampled =
      Math.min(width, map.columns * map.tileWidth) * Math.min(height, map.rows * map.tileHeight);
    chargeRaster((area + sampled) * frameCount);
  }
  for (const cel of cels) {
    if (!cel.linkedTo) chargeOwnership(cel.buffer);
    if ((selected && !selected.has(cel.frameIndex)) || !active.has(cel.layerId)) continue;
    const clippedWidth = Math.max(
      0,
      Math.min(width, cel.x + cel.buffer.width) - Math.max(0, cel.x),
    );
    const clippedHeight = Math.max(
      0,
      Math.min(height, cel.y + cel.buffer.height) - Math.max(0, cel.y),
    );
    chargeRaster(area + clippedWidth * clippedHeight);
  }
}

export function guardInspectionFrames(
  project: Project,
  sprite: Sprite,
  frames?: readonly number[],
) {
  if (
    frames?.some(
      (index) => !Number.isSafeInteger(index) || index < 0 || index >= sprite.frames.length,
    )
  )
    throw new RangeError("Frame does not exist");
  if (frames && (!frames.length || new Set(frames).size !== frames.length))
    throw new RangeError("Choose nonempty, distinct frames");
  const count = frames?.length ?? sprite.frames.length;
  if (count > MAX_FRAMES)
    throw new RangeError("Style check exceeds 256 frames; request a single frame");
  if (sprite.width * sprite.height * count > MAX_SOURCE_PIXELS)
    throw new RangeError("Style check exceeds 4,194,304 source pixels; request a single frame");
  guardCompositeWork(sprite, frames && new Set(frames), count);
  guardIndexedWork(project, sprite, count);
}

/** Inspect full-resolution export art in frame order, using sprite-space coordinates. */
export function checkStyle(
  project: Project,
  spriteId: string,
  bible: StyleBible,
  frame?: number | readonly number[],
  rule?: StyleRule,
  onViolation?: (violation: StyleViolation) => void,
): StyleReport {
  idSchema.parse(spriteId);
  if (rule !== undefined && !styleRuleIds.includes(rule))
    throw new RangeError("Unknown style rule");
  const sprite = project.sprites.find((candidate) => candidate.id === spriteId);
  if (!sprite) throw new RangeError("Sprite does not exist");
  const width = dimensionSchema.parse(sprite.width);
  const height = dimensionSchema.parse(sprite.height);
  const selected = typeof frame === "number" ? [frame] : frame;
  const area = width * height;
  guardInspectionFrames(project, sprite, selected);

  const rules = styleBibleSchema.parse(bible);
  const selectedRules = rule === undefined ? styleRuleIds : [rule];
  const includes = (id: StyleRule) => rule === undefined || rule === id;
  const checkPalette = includes("palette");
  const palette = new Set(rules.palette.map(colorKey));
  const outlineRule = includes("outline") ? rules.outlineRule : undefined;
  const outlineColors = new Set(rules.outlineColors?.map(colorKey));
  const outlineNeedsColors =
    (outlineRule === "none" || outlineRule === "selective") && outlineColors.size === 0;
  const light =
    includes("lightDirection") && rules.lightDirection !== undefined
      ? LIGHT_OFFSETS[rules.lightDirection]
      : undefined;
  const lightMessage = `A darker shade faces ${rules.lightDirection} beside a brighter shade in the same ramp.`;
  const shadeLimit = includes("shadingLevels") ? rules.shadingLevels : undefined;
  const shadeMessage = `This shade exceeds the limit of ${shadeLimit} distinct shades in its ramp.`;
  const rampColors = new Map<number, { ramp: number; shade: number }>();
  // Validation guarantees unique ramp membership and increasing integer Rec.709 luma.
  if (light || shadeLimit !== undefined)
    for (const [ramp, colors] of (rules.ramps ?? []).entries())
      for (const [shade, color] of colors.entries())
        rampColors.set(colorKey(color), { ramp, shade });

  const minimum = includes("clusterSize") ? rules.clusterRules?.minPixels : undefined;
  const densityLimit = includes("detailDensity") ? rules.maxClustersPer100Pixels : undefined;
  const clusterMessage = `Same-color cluster is smaller than ${minimum} pixels.`;
  const frames = renderFrames(
    project,
    spriteId,
    selected === undefined ? undefined : { frames: [...selected] },
  );
  const clusterScan: ClusterScan | undefined =
    minimum !== undefined || densityLimit !== undefined
      ? {
          visited: new Uint8Array(area),
          queue: new Uint32Array(area),
          offsets: rules.clusterRules?.connectivity === 8 ? Object.values(LIGHT_OFFSETS) : CARDINAL,
        }
      : undefined;
  const counts: StyleReport["counts"] = Object.fromEntries(selectedRules.map((id) => [id, 0]));
  const violations: StyleViolation[] = [];
  let totalViolations = 0;
  let hasVisibleSample = false;
  let hasLightSample = false;
  let hasShadingSample = false;

  for (const { frameIndex, image } of frames) {
    const note = (rule: StyleRule, x: number, y: number, message: string) => {
      counts[rule] = (counts[rule] ?? 0) + 1;
      totalViolations++;
      if (violations.length < MAX_REPORTED_VIOLATIONS || onViolation) {
        const violation = { rule, frame: frameIndex, x, y, message };
        if (violations.length < MAX_REPORTED_VIOLATIONS) violations.push(violation);
        onViolation?.(violation);
      }
    };
    const { data } = image;
    const bytes = new DataView(data.buffer, data.byteOffset, data.byteLength);
    // Big-endian byte order matches colorKey (RGBA) regardless of the host's endianness.
    const keyAt = (index: number) => bytes.getUint32(index * 4);
    const isBoundary = (x: number, y: number) => {
      const alpha = (y * width + x) * 4 + 3;
      return (
        x === 0 ||
        x === width - 1 ||
        y === 0 ||
        y === height - 1 ||
        !data[alpha - 4] ||
        !data[alpha + 4] ||
        !data[alpha - width * 4] ||
        !data[alpha + width * 4]
      );
    };
    const seenShades = new Set<number>();
    const usedShades = new Uint16Array(rules.ramps?.length ?? 0);
    clusterScan?.visited.fill(0);
    let visiblePixels = 0;
    let clusters = 0;
    let firstCluster: number | undefined;

    // Pixel and cluster violations follow row-major order; frame density comes last.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        if (!data[index * 4 + 3]) continue;
        visiblePixels++;
        const color = keyAt(index);
        if (checkPalette && !palette.has(color))
          note("palette", x, y, "Visible RGBA is not in the declared palette.");
        const outline = outlineMessage(outlineRule, color, outlineColors, x, y, isBoundary);
        if (outline) note("outline", x, y, outline);

        const ramp = rampColors.get(color);
        if (ramp && light) {
          // Anchor an inversion on its darker, light-facing pixel. Each pair is visited once.
          const awayX = x - light[0];
          const awayY = y - light[1];
          if (awayX >= 0 && awayX < width && awayY >= 0 && awayY < height) {
            const away = rampColors.get(keyAt(awayY * width + awayX));
            if (away?.ramp === ramp.ramp && away.shade !== ramp.shade) {
              hasLightSample = true;
              if (away.shade > ramp.shade) note("lightDirection", x, y, lightMessage);
            }
          }
        }
        if (ramp && shadeLimit !== undefined && !seenShades.has(color)) {
          seenShades.add(color);
          const used = (usedShades[ramp.ramp] as number) + 1;
          usedShades[ramp.ramp] = used;
          if (used > shadeLimit) note("shadingLevels", x, y, shadeMessage);
        }

        if (clusterScan && !clusterScan.visited[index]) {
          firstCluster ??= index;
          clusters++;
          const size = clusterSize(clusterScan, index, width, height, color, keyAt);
          if (minimum !== undefined && size < minimum) note("clusterSize", x, y, clusterMessage);
        }
      }
    }
    hasVisibleSample ||= visiblePixels > 0;
    hasShadingSample ||= seenShades.size > 0;
    if (
      firstCluster !== undefined &&
      densityLimit !== undefined &&
      clusters * 100 > densityLimit * visiblePixels
    )
      note(
        "detailDensity",
        firstCluster % width,
        Math.floor(firstCluster / width),
        `${clusters} clusters among ${visiblePixels} visible pixels exceed ${densityLimit} per 100 pixels.`,
      );
  }

  // Undefined means a rule is not configured; false means it was enabled but had no sample.
  const samples: Record<StyleRule, boolean | undefined> = {
    palette: hasVisibleSample,
    outline: outlineRule === undefined ? undefined : hasVisibleSample && !outlineNeedsColors,
    lightDirection: light === undefined ? undefined : hasLightSample,
    shadingLevels: shadeLimit === undefined ? undefined : hasShadingSample,
    clusterSize: minimum === undefined ? undefined : hasVisibleSample,
    detailDensity: densityLimit === undefined ? undefined : hasVisibleSample,
  };
  const noVisible = "No visible pixels in the inspected frames.";
  const noSampleReasons: Record<StyleRule, string> = {
    palette: noVisible,
    outline: outlineNeedsColors
      ? "No outline colors are declared for this outline rule."
      : noVisible,
    lightDirection:
      "No adjacent pixels of different shades in the same ramp along the light direction.",
    shadingLevels: "No visible pixels match a declared ramp color.",
    clusterSize: noVisible,
    detailDensity: noVisible,
  };
  const unevaluated: StyleReport["unevaluated"] = {};
  for (const id of selectedRules) {
    if (samples[id] === false) unevaluated[id] = noSampleReasons[id];
    else if (samples[id] === undefined && rule !== undefined)
      unevaluated[id] = "This rule is not configured in the style bible.";
  }
  return {
    violations,
    counts,
    totalViolations,
    truncated: totalViolations > violations.length,
    framesInspected: frames.map(({ frameIndex }) => frameIndex),
    rationale: Object.fromEntries(selectedRules.map((id) => [id, RATIONALE[id]])),
    unevaluated,
  };
}
