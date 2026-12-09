import { colorKey, distance, readColor, type Vector, vector } from "./image/internal.js";
import type { RGBA, RgbaBuffer } from "./model/schemas.js";
import type {
  QualityFinding,
  QualityFrame,
  QualityRubric,
  ReportFinding,
} from "./quality-types.js";
import type { Point, Rect } from "./raster/internal.js";
import { pixelKey } from "./vision/internal.js";

const MAX_PIXELS = 1_048_576;
const MAX_SWATCHES = 64;
const NEAR_DISTANCE = 0.02 ** 2;
const CHROMATIC = 0.04;

type Severity = QualityFinding["severity"];
type Usage = { index: number; count: number };
type Swatch = Usage & { lab: Vector; hue: number; chroma: number };
type SwatchReporter = (index: number, code: string, message: string, severity?: Severity) => void;

const localPoint = (index: number, width: number): Point => ({
  x: index % width,
  y: Math.floor(index / width),
});

const hueDistance = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const chromatic = (color: Swatch) => color.lab[3] === 1 && color.chroma >= CHROMATIC;

function checkArea(frames: readonly QualityFrame[]): void {
  let pixels = 0;
  for (const { image } of frames) {
    pixels += image.width * image.height;
    if (pixels > MAX_PIXELS) throw new RangeError("Critique exceeds 1,048,576 source pixels");
  }
}

function measureSwatches(image: RgbaBuffer, ramps: RGBA[][] | undefined) {
  // Sorting a compact plane keeps exact counts even on true-color inputs without a per-color heap object.
  const keys = new Uint32Array(image.width * image.height);
  let amount = 0;
  let first = -1;
  for (let index = 0; index < keys.length; index++) {
    if (image.data[index * 4 + 3] === 0) continue;
    if (first === -1) first = index;
    keys[amount++] = pixelKey(image, index);
  }
  keys.subarray(0, amount).sort();
  const ranked: { key: number; count: number }[] = [];
  let unique = 0;
  for (let start = 0; start < amount; ) {
    const key = keys[start] as number;
    let end = start + 1;
    while (end < amount && keys[end] === key) end++;
    const count = end - start;
    unique++;
    if (ranked.length < MAX_SWATCHES || count > (ranked.at(-1)?.count ?? 0)) {
      ranked.push({ key, count });
      ranked.sort((a, b) => b.count - a.count || a.key - b.key);
      if (ranked.length > MAX_SWATCHES) ranked.pop();
    }
    start = end;
  }

  const pending = new Map(ranked.map(({ key, count }) => [key, count]));
  for (const ramp of ramps ?? []) {
    for (const color of ramp) {
      const key = colorKey(color);
      if (color.a > 0 && !pending.has(key)) pending.set(key, 0);
    }
  }

  const byKey = new Map<number, Swatch>();
  for (let index = first; index >= 0 && index < keys.length && pending.size > 0; index++) {
    if (image.data[index * 4 + 3] === 0) continue;
    const key = pixelKey(image, index);
    const count = pending.get(key);
    if (count === undefined) continue;
    pending.delete(key);
    const lab = vector(readColor(image, index * 4));
    byKey.set(key, {
      index,
      count,
      lab,
      hue: (Math.atan2(lab[2], lab[1]) * 180) / Math.PI,
      chroma: Math.hypot(lab[1], lab[2]),
    });
  }
  const samples = [...byKey.values()].filter(({ count }) => count > 0);
  return { first, unique, samples, byKey };
}

function inspectNearColors(samples: Swatch[], width: number, note: SwatchReporter): void {
  // Give the less-used swatch the finding; row-major first use resolves equal counts.
  const ranked = samples.slice().sort((a, b) => b.count - a.count || a.index - b.index);
  for (const [index, sample] of ranked.entries()) {
    let closest = NEAR_DISTANCE;
    let matched: Swatch | undefined;
    for (let other = 0; other < index; other++) {
      const candidate = ranked[other] as Swatch;
      const gap = distance(sample.lab, candidate.lab);
      if (gap > closest || (gap === closest && matched)) continue;
      closest = gap;
      matched = candidate;
    }
    if (matched) {
      const { x, y } = localPoint(matched.index, width);
      note(
        sample.index,
        "near_duplicate_color",
        `This visible shade is only ${Math.sqrt(closest).toFixed(3)} OKLab/alpha units from the shade at (${x}, ${y}).`,
      );
    }
  }
}

function inspectRamp(ramp: (Swatch | undefined)[], note: SwatchReporter): void {
  const shades = ramp.filter((color) => color !== undefined).filter(chromatic);
  const [dark, middle, light] = shades;
  if (dark && middle && light) {
    const lightness = shades.map(({ lab }) => lab[0]);
    if (
      Math.max(...lightness) - Math.min(...lightness) >= 0.18 &&
      shades.every(({ hue }) => hueDistance(dark.hue, hue) <= 6)
    ) {
      note(
        middle.index,
        "ramp_hue_shift",
        "This chromatic ramp has at least three shades within 6° of the same hue; review whether the shadows and highlights need a hue shift.",
      );
    }
  }

  for (let index = 1; index + 1 < ramp.length; index++) {
    const [left, stop, right] = [ramp[index - 1], ramp[index], ramp[index + 1]];
    if (!left || !stop || !right || left.lab[3] !== stop.lab[3] || stop.lab[3] !== right.lab[3])
      continue;
    const incoming = Math.sqrt(distance(left.lab, stop.lab));
    const outgoing = Math.sqrt(distance(stop.lab, right.lab));
    if (
      Math.abs(incoming - outgoing) >= 0.08 &&
      Math.max(incoming, outgoing) >= 3 * Math.min(incoming, outgoing)
    ) {
      note(
        stop.index,
        "ramp_spacing",
        `Adjacent ramp steps differ substantially: ${incoming.toFixed(2)} versus ${outgoing.toFixed(2)} OKLab units.`,
      );
      break;
    }
  }
}

function inspectHarmony(samples: Swatch[], note: SwatchReporter): void {
  const colors = samples.filter(chromatic);
  if (colors.length < 4) return;
  const total = colors.reduce((sum, { count }) => sum + count, 0);
  for (const outlier of colors) {
    if (outlier.count < 2 || outlier.count < total / 12 || outlier.count > total / 2) continue;
    const family = colors.filter((color) => color !== outlier);
    const anchor = family[0] as Swatch;
    const gaps = family.map(({ hue }) => hueDistance(hue, outlier.hue));
    // Avoid judging accents near the usual analogous, complementary, or triadic intervals.
    if (
      family.every(({ hue }) => hueDistance(hue, anchor.hue) <= 30) &&
      gaps.every((gap) => gap >= 65 && gap <= 105)
    ) {
      note(
        outlier.index,
        "palette_harmony",
        `This accent sits ${Math.round(Math.min(...gaps))}° from an otherwise closely related hue family; review its role in the palette.`,
      );
      break;
    }
  }
}

export function inspectPalette(
  frame: QualityFrame,
  rules: QualityRubric,
  report: ReportFinding,
  ramps?: RGBA[][],
): void {
  checkArea([frame]);
  const note: SwatchReporter = (index, code, message, severity = "low") =>
    report({
      category: "palette",
      code,
      message,
      severity,
      frame: frame.frame,
      ...localPoint(index, frame.image.width),
    });
  const { first, unique, samples, byKey } = measureSwatches(frame.image, ramps);
  if (rules.colorLimit !== undefined && unique > rules.colorLimit) {
    note(
      first,
      "palette_count",
      `The frame uses ${unique} visible RGBA colors; the limit is ${rules.colorLimit}.`,
      "high",
    );
  }
  inspectNearColors(samples, frame.image.width, note);

  if (ramps?.length) {
    for (const ramp of ramps)
      inspectRamp(
        ramp.map((color) => byKey.get(colorKey(color))),
        note,
      );
  } else if (
    samples.length >= 3 &&
    samples.length <= 8 &&
    samples.every(({ lab }) => lab[3] === 1)
  ) {
    // With no declared ramps, only a small, coherent tonal palette is strong enough evidence.
    const anchor = samples[0] as Swatch;
    if (
      samples.every((color) =>
        chromatic(anchor)
          ? chromatic(color) && hueDistance(anchor.hue, color.hue) <= 45
          : !chromatic(color),
      )
    ) {
      inspectRamp(
        samples.slice().sort((a, b) => a.lab[0] - b.lab[0]),
        note,
      );
    }
  }
  if (unique === samples.length) inspectHarmony(samples, note);
}

type Pose = {
  source: QualityFrame;
  bounds: Rect | null;
  center: Point | null;
  pixels: number;
  alpha: number;
  colors: Map<number, number>;
};

function describePose(source: QualityFrame): Pose {
  const { image } = source;
  let left = image.width;
  let top = image.height;
  let right = -1;
  let bottom = -1;
  let sumX = 0;
  let sumY = 0;
  let alpha = 0;
  let pixels = 0;
  // One exact count per visible RGBA key, bounded by the aggregate source pixel limit.
  const colors = new Map<number, number>();
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const index = y * image.width + x;
      const weight = image.data[index * 4 + 3] as number;
      if (weight === 0) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = y;
      pixels++;
      alpha += weight;
      sumX += x * weight;
      sumY += y * weight;
      const key = pixelKey(image, index);
      colors.set(key, (colors.get(key) ?? 0) + 1);
    }
  }
  return {
    source,
    bounds:
      pixels === 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 },
    center: pixels === 0 ? null : { x: sumX / alpha, y: sumY / alpha },
    pixels,
    alpha,
    colors,
  };
}

type Motion = Point & { pixels: number; rate: number };

function motion(from?: Pose, to?: Pose): Motion | undefined {
  if (!from?.center || !to?.center) return undefined;
  // Subtract the signed poses before adding the local delta, preserving small motion at large offsets.
  const x = to.source.offset.x - from.source.offset.x + (to.center.x - from.center.x);
  const y = to.source.offset.y - from.source.offset.y + (to.center.y - from.center.y);
  const pixels = Math.hypot(x, y);
  return { x, y, pixels, rate: pixels / from.source.durationMs };
}

function reportPose(
  report: ReportFinding,
  pose: Pose,
  code: string,
  message: string,
  severity: Severity,
  location: Point | Rect = pose.bounds ?? { x: 0, y: 0 },
): void {
  report({ category: "animation", frame: pose.source.frame, code, message, severity, ...location });
}

const similarCoverage = (a: Pose, b: Pose) =>
  Math.min(a.alpha, b.alpha) >= 0.8 * Math.max(a.alpha, b.alpha);

function similarBounds(a: Pose, b: Pose): boolean {
  if (!a.bounds || !b.bounds) return false;
  return (
    Math.abs(a.bounds.width - b.bounds.width) <= 1 &&
    Math.abs(a.bounds.height - b.bounds.height) <= 1
  );
}

function pivotFromCenter({ bounds, center }: Pose): Point | undefined {
  if (!bounds || !center) return undefined;
  return {
    x: bounds.x + (bounds.width - 1) / 2 - center.x,
    y: bounds.y + bounds.height - 1 - center.y,
  };
}

function inspectMiddle(
  before: Pose,
  current: Pose,
  after: Pose,
  earlier: Pose | undefined,
  later: Pose | undefined,
  report: ReportFinding,
): void {
  if (!similarCoverage(before, after)) return;
  const neighboringAlpha = Math.min(before.alpha, after.alpha);
  if (current.alpha <= neighboringAlpha * 0.65 && neighboringAlpha - current.alpha >= 3 * 255) {
    const loss = Math.round(100 * (1 - current.alpha / neighboringAlpha));
    reportPose(
      report,
      current,
      "volume_loss",
      `Visible coverage is down ${loss}% from both neighboring poses.`,
      "medium",
    );
  }

  const incoming = motion(before, current);
  const outgoing = motion(current, after);
  if (
    !incoming ||
    !outgoing ||
    !similarCoverage(before, current) ||
    !similarCoverage(after, current)
  )
    return;

  if (similarBounds(before, current) && similarBounds(after, current)) {
    const leading = motion(earlier, before);
    const trailing = motion(after, later);
    const localStep = Math.max(leading?.pixels ?? 0, trailing?.pixels ?? 0);
    const excursion = Math.min(incoming.pixels, outgoing.pixels);
    const residual = Math.hypot(incoming.x + outgoing.x, incoming.y + outgoing.y);
    const minimum = leading || trailing ? Math.max(1, 2 * localStep) : 2;
    if (excursion >= minimum && residual <= excursion / 2) {
      reportPose(
        report,
        current,
        "frame_jitter",
        `The visible center jumps ${excursion.toFixed(1)} px and immediately returns.`,
        "medium",
      );
    }
  }

  // A quiet body center is the witness for the bottom-center proxy; travel itself is not drift.
  if (incoming.pixels >= 1 || outgoing.pixels >= 1) return;
  const prior = pivotFromCenter(before);
  const pivot = pivotFromCenter(current);
  const next = pivotFromCenter(after);
  if (!prior || !pivot || !next) return;
  const span = Math.hypot(next.x - prior.x, next.y - prior.y);
  const drift = Math.hypot(pivot.x - (prior.x + next.x) / 2, pivot.y - (prior.y + next.y) / 2);
  if (span <= 1 && drift >= 2) {
    reportPose(
      report,
      current,
      "pivot_drift",
      `The bottom-center pivot proxy shifts ${drift.toFixed(1)} px relative to a stable visible center.`,
      "low",
    );
  }
  const progress =
    (pivot.x - prior.x) * (next.x - pivot.x) + (pivot.y - prior.y) * (next.y - pivot.y);
  if (span >= 2.5 && progress > 0) {
    reportPose(
      report,
      after,
      "pivot_drift",
      `The bottom-center pivot proxy drifts ${span.toFixed(1)} px over three poses with a stable visible center.`,
      "low",
    );
  }
}

function sameDirection(a: Motion, b: Motion): boolean {
  return a.pixels > 0 && b.pixels > 0 && a.x * b.x + a.y * b.y >= 0.8 * a.pixels * b.pixels;
}

function inspectSpacing(
  first: Pose,
  from: Pose,
  to: Pose,
  last: Pose,
  report: ReportFinding,
): void {
  const leading = motion(first, from);
  const step = motion(from, to);
  const trailing = motion(to, last);
  if (
    !leading ||
    !step ||
    !trailing ||
    !sameDirection(leading, step) ||
    !sameDirection(step, trailing)
  )
    return;
  const lower = Math.min(leading.rate, trailing.rate);
  const upper = Math.max(leading.rate, trailing.rate);
  if (upper > lower * 1.5) return;
  const duration = from.source.durationMs;
  const surge = step.rate >= 3 * upper && step.pixels - upper * duration >= 2;
  const drag = step.rate <= lower / 3 && lower * duration - step.pixels >= 2;
  if (surge || drag) {
    const ratio = surge ? step.rate / upper : lower / step.rate;
    reportPose(
      report,
      to,
      "spacing_easing",
      `Motion into this frame is ${ratio.toFixed(1)}× ${surge ? "faster" : "slower"} than neighboring steps after accounting for frame durations.`,
      "medium",
    );
  }
}

function inspectPaletteChange(before: Pose, after: Pose, report: ReportFinding): void {
  if (!similarCoverage(before, after)) return;
  let lost = 0;
  for (const [key, count] of before.colors) {
    if (!after.colors.has(key)) lost += count;
  }
  if (lost < 2 || lost * 10 < before.pixels * 3) return;
  let gained = 0;
  let mostUsedKey: number | undefined;
  let mostUsedCount = 0;
  for (const [key, count] of after.colors) {
    if (before.colors.has(key)) continue;
    gained += count;
    if (count > mostUsedCount) {
      mostUsedKey = key;
      mostUsedCount = count;
    }
  }
  if (mostUsedKey === undefined || gained < 2 || gained * 10 < after.pixels * 3) return;

  const { image } = after.source;
  const added = Math.round((100 * gained) / after.pixels);
  const removed = Math.round((100 * lost) / before.pixels);
  // Only locate a swatch after the transition qualifies; no per-color positions are retained.
  for (let index = 0; index < image.width * image.height; index++) {
    if (pixelKey(image, index) !== mostUsedKey) continue;
    reportPose(
      report,
      after,
      "palette_change",
      `${added}% of this pose uses colors absent from frame ${before.source.frame}, and ${removed}% of that frame uses colors absent here.`,
      "medium",
      localPoint(index, image.width),
    );
    return;
  }
}

function appearanceChange(from: Pose, to: Pose): number {
  const a = from.source.image;
  const b = to.source.image;
  const dx = to.source.offset.x - from.source.offset.x;
  const dy = to.source.offset.y - from.source.offset.y;
  let shared = 0;
  let identical = 0;
  // Intersect the placed images; even distant cels need no sprite-space scratch buffer.
  const left = Math.max(0, dx);
  const right = Math.min(a.width, dx + b.width);
  const bottom = Math.min(a.height, dy + b.height);
  for (let y = Math.max(0, dy); y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = y * a.width + x;
      const j = (y - dy) * b.width + x - dx;
      if (a.data[i * 4 + 3] === 0 || b.data[j * 4 + 3] === 0) continue;
      shared++;
      if (pixelKey(a, i) === pixelKey(b, j)) identical++;
    }
  }
  const union = from.pixels + to.pixels - shared;
  return union === 0 ? 0 : 1 - identical / union;
}

function inspectSeam(
  first: Pose,
  second: Pose,
  beforeLast: Pose,
  last: Pose,
  report: ReportFinding,
): void {
  const seam = motion(last, first)?.pixels ?? 0;
  const usualStep = Math.max(
    motion(first, second)?.pixels ?? 0,
    motion(beforeLast, last)?.pixels ?? 0,
  );
  if (seam >= usualStep * 2 && seam - usualStep >= 2) {
    reportPose(
      report,
      first,
      "loop_seam",
      `The visible center jumps ${seam.toFixed(1)} px on the loop seam, versus up to ${usualStep.toFixed(1)} px on adjacent steps.`,
      "medium",
    );
    return;
  }
  const change = appearanceChange(last, first);
  const neighboringChange = Math.max(
    appearanceChange(first, second),
    appearanceChange(beforeLast, last),
  );
  if (change >= 0.55 && change - neighboringChange >= 0.3) {
    reportPose(
      report,
      first,
      "loop_seam",
      `${Math.round(100 * change)}% of the visible pixel union changes on the loop seam, substantially more than on adjacent steps.`,
      "medium",
    );
  }
}

export function inspectAnimation(
  frames: readonly QualityFrame[],
  rules: QualityRubric,
  report: ReportFinding,
): void {
  checkArea(frames);
  const count = frames.length;
  if (count < 2) return;
  const loop = rules.loop === true;
  const measured = new Map<number, Pose>();
  const poseAt = (index: number): Pose | undefined => {
    const key = loop ? (index + count) % count : index;
    const remembered = measured.get(key);
    if (remembered) return remembered;
    const source = frames[key];
    if (!source) return undefined;
    const pose = describePose(source);
    measured.set(key, pose);
    return pose;
  };
  for (let index = 0; index < count; index++) {
    const current = poseAt(index) as Pose;
    const before = poseAt(index - 1);
    if (before) inspectPaletteChange(before, current, report);
    const after = poseAt(index + 1);
    if (count >= 3 && before && after) {
      const earlier = poseAt(index - 2);
      inspectMiddle(before, current, after, earlier, poseAt(index + 2), report);
      if (count >= 4 && earlier) inspectSpacing(earlier, before, current, after, report);
    }
    // A loop still needs its opening pair for the wrapped window and seam comparison.
    if (index >= (loop ? 4 : 2)) measured.delete(index - 2);
  }
  if (loop && count >= 3) {
    const first = poseAt(0) as Pose;
    const second = poseAt(1) as Pose;
    const beforeLast = poseAt(count - 2) as Pose;
    const last = poseAt(count - 1) as Pose;
    inspectSeam(first, second, beforeLast, last, report);
  }
}
