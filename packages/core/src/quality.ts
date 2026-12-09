import type { CommandData } from "./commands/schemas.js";
import { isLocked, resolveTarget } from "./commands/target.js";
import { renderFrames } from "./formats/export.js";
import { indexedToRgba } from "./image/conversion.js";
import { createRgbaBuffer } from "./model/factories.js";
import type { Project, RgbaBuffer } from "./model/schemas.js";
import { inspectRaster } from "./quality-raster.js";
import { findSafeFixes } from "./quality-repairs.js";
import { inspectAnimation, inspectPalette } from "./quality-temporal.js";
import {
  type QualityCategory,
  type QualityFinding,
  type QualityFrame,
  type QualityRubric,
  qualityCategories,
  qualityRubricSchema,
} from "./quality-types.js";
import { compareReferenceRegions } from "./reference-quality.js";
import { checkStyle, guardInspectionFrames } from "./style.js";

export type QualityScope = {
  sprite_id: string;
  layer?: string | undefined;
  frames?: readonly number[] | undefined;
};
const MAX_PIXELS = 1_048_576;
const MAX_FRAMES = 32;
const MAX_FINDINGS = 64;
const penalties = { high: 20, medium: 8, low: 3 };

export function qualityTarget(project: Project, scope: QualityScope) {
  const sprite = project.sprites.find(({ id }) => id === scope.sprite_id);
  if (!sprite) throw new RangeError("Sprite does not exist in the project");
  const { layer } = scope;
  if (
    layer !== undefined &&
    !sprite.layers.some(({ id, type }) => id === layer && type === "image")
  )
    throw new RangeError("Critique layer must be an explicit image layer");
  const indices = scope.frames ?? sprite.frames.map(({ index }) => index);
  if (!indices.length || indices.length > MAX_FRAMES || new Set(indices).size !== indices.length)
    throw new RangeError("Choose 1–32 distinct frames for critique");
  if (indices.some((index) => !Number.isSafeInteger(index) || index < 0 || !sprite.frames[index]))
    throw new RangeError("Frame does not exist in the addressed sprite");
  const selected = new Set(indices);
  const cels = new Map(
    sprite.cels
      .filter((cel) => cel.layerId === layer && selected.has(cel.frameIndex))
      .map((cel) => [cel.frameIndex, cel]),
  );
  const area = indices.reduce((sum, frame) => {
    const { width, height } = cels.get(frame)?.buffer ?? sprite;
    return sum + width * height;
  }, 0);
  if (area > MAX_PIXELS)
    throw new RangeError(
      "Critique exceeds 1,048,576 source pixels; choose fewer frames or a smaller cel",
    );
  const palette = project.palettes.find(({ id }) => id === sprite.paletteId);
  if (!palette) throw new RangeError("Sprite palette does not exist");
  const planeUses = new Map<Uint8Array | Uint8ClampedArray, number>();
  if (layer !== undefined)
    for (const { buffer } of sprite.cels)
      planeUses.set(buffer.data, (planeUses.get(buffer.data) ?? 0) + 1);
  return { sprite, indices, cels, palette, planeUses };
}

export const qualityFixCategory = {
  orphan: "clusters",
  duplicate_color: "palette",
  jaggy: "line",
} as const;
export type QualityIssue = {
  kind: keyof typeof qualityFixCategory;
  frame: number;
  x: number;
  y: number;
};

function canChangePlacedPixel(
  issue: Pick<QualityIssue, "kind" | "x" | "y">,
  cel: { x: number; y: number },
  sprite: { width: number; height: number },
): boolean {
  if (issue.kind === "duplicate_color") return true;
  // An exact index remap preserves appearance; other edits must preserve every possible tile seam.
  const x = issue.x + cel.x;
  const y = issue.y + cel.y;
  return x > 0 && y > 0 && x < sprite.width - 1 && y < sprite.height - 1;
}

export function buildQualityFix(
  project: Project,
  scope: QualityScope & { layer: string },
  issues: readonly QualityIssue[],
): CommandData {
  if (!issues.length || issues.length > 128) throw new RangeError("Choose 1–128 issues to fix");
  const { sprite, cels, palette, planeUses } = qualityTarget(project, scope);
  const grouped = new Map<number, QualityIssue[]>();
  for (const issue of issues) {
    const list = grouped.get(issue.frame) ?? [];
    if (list.some(({ x, y }) => x === issue.x && y === issue.y))
      throw new Error("Fix requests must not share a pixel");
    if (
      issue.kind !== "duplicate_color" &&
      list.some(
        ({ kind, x, y }) =>
          kind !== "duplicate_color" && Math.max(Math.abs(x - issue.x), Math.abs(y - issue.y)) <= 4,
      )
    )
      throw new Error("Nearby contour repairs must be rechecked in separate passes");
    list.push(issue);
    grouped.set(issue.frame, list);
  }
  const commands: CommandData[] = [];
  for (const [frame, selected] of grouped) {
    const cel = cels.get(frame);
    if (!cel) throw new Error("Repair requires an existing image cel inside the selected frames");
    if (planeUses.get(cel.buffer.data) !== 1)
      throw new Error("Repairs cannot change a linked cel shared with another target");
    const target = { spriteId: sprite.id, layerId: scope.layer, frameIndex: frame };
    const { buffer } = resolveTarget(project, target);
    const candidates = findSafeFixes(buffer, palette);
    const visible = (value: number | { a: number }) =>
      typeof value === "number" ? value !== 0 && (palette.colors[value]?.a ?? 0) > 0 : value.a > 0;
    let removed = 0;
    const pixels = selected.map((issue) => {
      if (!canChangePlacedPixel(issue, cel, sprite))
        throw new Error("Appearance-changing repairs cannot touch or go outside the sprite border");
      const { kind, x, y } = issue;
      const fresh = candidates.find(
        (candidate) => candidate.kind === kind && candidate.x === x && candidate.y === y,
      );
      if (!fresh) throw new Error("Issue is not a current safe repair; run critique_sprite again");
      if (visible(fresh.before) && !visible(fresh.after)) removed++;
      return { x, y, color: fresh.after };
    });
    if (removed > 0) {
      let remaining = 0;
      if (buffer.colorMode === "indexed") {
        for (const index of buffer.data) if (visible(index) && ++remaining > removed) break;
      } else {
        for (let offset = 3; offset < buffer.data.length; offset += 4)
          if (buffer.data[offset] && ++remaining > removed) break;
      }
      if (remaining <= removed) throw new Error("Repairs must leave visible artwork in the cel");
    }
    commands.push({ type: "SetPixels", params: { target, pixels } });
  }
  return { type: "Batch", params: { commands, requireUndo: true } };
}

export function critiqueSprite(
  project: Project,
  scope: QualityScope,
  rubric: QualityRubric = {},
  reference?: RgbaBuffer,
) {
  const { sprite, indices, cels, palette, planeUses } = qualityTarget(project, scope);
  const parsed = qualityRubricSchema.parse(rubric);
  const categories = [...new Set(parsed.categories ?? qualityCategories)];
  const wanted = new Set(categories);
  const bible = project.styleBibles?.find(({ id }) => id === sprite.styleBibleId);
  const brief = project.artBrief;
  const colorLimit = parsed.colorLimit ?? brief?.colorLimit;
  const lightDirection = parsed.lightDirection ?? bible?.lightDirection ?? brief?.lightDirection;
  const rules = qualityRubricSchema.parse({
    ...parsed,
    categories,
    ...(colorLimit === undefined ? {} : { colorLimit }),
    ...(lightDirection === undefined ? {} : { lightDirection }),
    ...(parsed.tileable === undefined && brief?.purpose === "tile" ? { tileable: "both" } : {}),
    ...(parsed.loop === undefined &&
    sprite.tags.some(
      (tag) => tag.from === indices[0] && tag.to === indices.at(-1) && tag.repeat === 0,
    )
      ? { loop: true }
      : {}),
  });
  const examined = new Map(
    categories.map((category) => [category, { high: 0, medium: 0, low: 0 }]),
  );
  const unavailable: Partial<Record<QualityCategory, string>> = {};
  const retained: Record<QualityFinding["severity"], QualityFinding[]> = {
    high: [],
    medium: [],
    low: [],
  };
  const note = (finding: QualityFinding) => {
    const tally = examined.get(finding.category);
    if (!tally) return;
    tally[finding.severity]++;
    const bucket = retained[finding.severity];
    if (bucket.length < MAX_FINDINGS) bucket.push(finding);
  };

  let frames: QualityFrame[];
  if (scope.layer === undefined) {
    guardInspectionFrames(project, sprite, indices);
    frames = renderFrames(project, sprite.id, { frames: [...indices] }).map(
      ({ frameIndex, image, durationMs }) => ({
        frame: frameIndex,
        image: { ...image, colorMode: "rgba" },
        durationMs,
        offset: { x: 0, y: 0 },
      }),
    );
  } else {
    frames = indices.map((frame) => {
      const cel = cels.get(frame);
      const empty = () => createRgbaBuffer(sprite.width, sprite.height);
      const image = cel
        ? cel.buffer.colorMode === "rgba"
          ? cel.buffer
          : indexedToRgba(cel.buffer, palette)
        : empty();
      return {
        frame,
        image,
        durationMs: sprite.frames[frame]?.durationMs ?? 100,
        offset: { x: cel?.x ?? 0, y: cel?.y ?? 0 },
      };
    });
  }
  const repairs: QualityIssue[] = [];
  const canRepair = scope.layer !== undefined && !isLocked(sprite, scope.layer);
  let repairLimitReached = false;
  for (const frame of frames) {
    inspectRaster(frame, rules, note);
    if (wanted.has("palette")) inspectPalette(frame, rules, note, bible?.ramps);
    if (wanted.has("reference") && reference && scope.layer === undefined) {
      const { width, height } = frame.image;
      const comparison = compareReferenceRegions(frame.image, reference, {
        x: 0,
        y: 0,
        width,
        height,
      });
      for (const region of comparison.worst_regions) {
        const { x, y, width, height, distance } = region;
        if (distance < 0.03) continue;
        note({
          category: "reference",
          code: "reference_distance",
          frame: frame.frame,
          x,
          y,
          width,
          height,
          severity: distance >= 0.4 ? "high" : distance >= 0.15 ? "medium" : "low",
          message: `Mean perceptual distance in this region: ${distance.toFixed(3)}.`,
        });
      }
    }
    const cel = cels.get(frame.frame);
    if (canRepair && cel && planeUses.get(cel.buffer.data) === 1 && !repairLimitReached)
      for (const candidate of findSafeFixes(cel.buffer, palette)) {
        if (!canChangePlacedPixel(candidate, cel, sprite)) continue;
        const { kind, x, y } = candidate;
        if (!wanted.has(qualityFixCategory[kind])) continue;
        if (repairs.length >= MAX_FINDINGS) {
          repairLimitReached = true;
          break;
        }
        repairs.push({ kind, frame: frame.frame, x, y });
      }
  }
  if (wanted.has("animation")) {
    if (frames.length < 2) unavailable.animation = "Select at least two frames in playback order.";
    else inspectAnimation(frames, rules, note);
  }
  if (wanted.has("geometry") && !rules.symmetry && !rules.tileable && !rules.expectedProportions)
    unavailable.geometry = "No expected symmetry, proportions, or tile edges were specified.";
  const first = frames[0];
  if (
    first &&
    !frames.some(({ image }) => image.data.some((value, offset) => offset % 4 === 3 && value > 0))
  ) {
    note({
      category: "readability",
      code: "empty_silhouette",
      frame: first.frame,
      x: 0,
      y: 0,
      severity: "high",
      message: "The selected artwork has no visible pixels at native size.",
    });
    for (const category of ["line", "shading", "clusters", "anti_aliasing", "geometry"] as const)
      if (wanted.has(category))
        unavailable[category] = "The selected artwork is entirely transparent.";
  }
  if (wanted.has("reference") && (!reference || scope.layer !== undefined))
    unavailable.reference =
      scope.layer === undefined
        ? "Choose an attached reference to compare."
        : "Reference comparisons require sprite-space artwork.";
  let styleUnevaluated: ReturnType<typeof checkStyle>["unevaluated"] | undefined;
  if (wanted.has("style")) {
    if (!bible || scope.layer !== undefined)
      unavailable.style =
        scope.layer === undefined
          ? "No style bible is attached."
          : "Style bible checks require sprite-space artwork.";
    else {
      const styles = checkStyle(
        project,
        sprite.id,
        bible,
        indices,
        undefined,
        ({ rule, ...finding }) =>
          note({
            ...finding,
            category: "style",
            code: `style_${rule}`,
            severity: rule === "palette" ? "high" : "medium",
          }),
      );
      styleUnevaluated = styles.unevaluated;
    }
  }
  const scores = Object.fromEntries(
    [...examined].map(([category, counts]) => [
      category,
      unavailable[category] === undefined
        ? Math.max(
            0,
            100 -
              counts.high * penalties.high -
              counts.medium * penalties.medium -
              counts.low * penalties.low,
          )
        : null,
    ]),
  );
  const findings = [...retained.high, ...retained.medium, ...retained.low].slice(0, MAX_FINDINGS);
  const totals = [...examined.values()].reduce(
    (counts, next) => ({
      high: counts.high + next.high,
      medium: counts.medium + next.medium,
      low: counts.low + next.low,
    }),
    { high: 0, medium: 0, low: 0 },
  );
  return {
    scores,
    findings,
    totals,
    unavailable,
    styleUnevaluated,
    repairs,
    repairLimitReached,
    truncated: totals.high + totals.medium + totals.low > findings.length,
  };
}
