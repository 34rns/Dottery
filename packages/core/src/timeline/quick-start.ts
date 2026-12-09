import {
  type CelTarget,
  type CommandData,
  MAX_COMMANDS,
  serializeBuffer,
} from "../commands/index.js";
import { parseCommand } from "../commands/schemas.js";
import { isLocked } from "../commands/target.js";
import { resolveHelperTarget } from "../helpers/internal.js";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import {
  type Layer,
  MAX_BUFFER_BYTES,
  MAX_DIMENSION,
  type Palette,
  type PixelBuffer,
  type Project,
  type Sprite,
} from "../model/schemas.js";
import { copyRegion, fromAscii } from "../raster/index.js";
import { transformBuffer } from "../transform/index.js";

export type AnimationPreset =
  | "idle"
  | "blink"
  | "walk"
  | "run"
  | "jump"
  | "attack"
  | "bounce"
  | "spin"
  | "fade";

type Pose = {
  durationMs: number;
  dx?: number;
  dy?: number;
  heightPercent?: number;
  degrees?: number;
  opacity?: number;
};

const presets: Record<AnimationPreset, { label: string; poses: readonly Pose[] }> = {
  idle: {
    label: "Idle",
    poses: [
      { durationMs: 220 },
      { durationMs: 110, dy: -1 },
      { durationMs: 160, dy: -2 },
      { durationMs: 130, dy: -1 },
    ],
  },
  blink: {
    label: "Blink",
    poses: [
      { durationMs: 480 },
      { durationMs: 65, heightPercent: 67 },
      { durationMs: 85, heightPercent: 20 },
      { durationMs: 65, heightPercent: 67 },
    ],
  },
  walk: {
    label: "Walk",
    poses: [
      { durationMs: 120 },
      { durationMs: 100, dx: 1 },
      { durationMs: 120, dy: -1 },
      { durationMs: 100, dx: -1 },
    ],
  },
  run: {
    label: "Run",
    poses: [
      { durationMs: 90 },
      { durationMs: 60, dx: 2, dy: -2 },
      { durationMs: 75, dx: 1, dy: -1 },
      { durationMs: 60, dx: -1, dy: -2 },
      { durationMs: 85, dx: -2 },
    ],
  },
  jump: {
    label: "Jump",
    poses: [
      { durationMs: 140 },
      { durationMs: 85, heightPercent: 75 },
      { durationMs: 95, dy: -2 },
      { durationMs: 145, dy: -3 },
      { durationMs: 90, dy: -2 },
      { durationMs: 120, heightPercent: 75 },
    ],
  },
  attack: {
    label: "Attack swing",
    poses: [
      { durationMs: 140 },
      { durationMs: 110, dx: -1, degrees: -45 },
      { durationMs: 65, dx: 2, degrees: 45 },
      { durationMs: 120, dx: 1, degrees: 90 },
      { durationMs: 150 },
    ],
  },
  bounce: {
    label: "Loop-bounce",
    poses: [
      { durationMs: 115 },
      { durationMs: 90, dy: -2, heightPercent: 125 },
      { durationMs: 130, dy: -3 },
      { durationMs: 80, dy: -2 },
      { durationMs: 95, heightPercent: 60 },
    ],
  },
  spin: {
    label: "Spin",
    poses: Array.from({ length: 8 }, (_, step) => ({ durationMs: 80, degrees: step * 45 })),
  },
  fade: {
    label: "Fade in/out",
    poses: [
      { durationMs: 125 },
      { durationMs: 90, opacity: 170 },
      { durationMs: 90, opacity: 85 },
      { durationMs: 115, opacity: 0 },
      { durationMs: 90, opacity: 85 },
      { durationMs: 90, opacity: 170 },
    ],
  },
};

const walkSix: readonly Pose[] = [
  { durationMs: 110 },
  { durationMs: 85, dx: 1 },
  { durationMs: 95, dx: 1, dy: -1 },
  { durationMs: 110 },
  { durationMs: 85, dx: -1 },
  { durationMs: 95, dx: -1, dy: -1 },
];

export const animationQuickStarts = Object.freeze(
  (Object.keys(presets) as AnimationPreset[]).map((id) =>
    Object.freeze({ id, label: presets[id].label }),
  ),
);

// Sample pixel centers, picking the higher index at an exact source boundary.
function sampleIndex(index: number, sourceSize: number, size: number): number {
  return Math.floor(((2 * index + 1) * sourceSize) / (2 * size));
}

const doodle = [".BBB.", "BBABB", "BBBBB", ".BBBB", ".B.B."];

function starterDoodle(sprite: Sprite, palette: Palette): PixelBuffer {
  const indexed = sprite.colorMode === "indexed";
  const visible = palette.colors.flatMap(({ r, g, b, a }, index) =>
    a > 0 && (!indexed || index !== 0) ? [indexed ? index : { r, g, b, a }] : [],
  );
  const accent = visible[0];
  const body = visible[Math.floor(visible.length / 2)];
  if (accent === undefined || body === undefined)
    throw new RangeError("A blank animation starter needs a visible palette color");

  const width = Math.min(doodle.length, Math.max(1, sprite.width - 2));
  const height = Math.min(doodle.length, Math.max(1, sprite.height - 2));
  const rows = Array.from({ length: height }, (_, y) => {
    const row = doodle[sampleIndex(y, doodle.length, height)] as string;
    return Array.from({ length: width }, (_, x) => row[sampleIndex(x, row.length, width)]).join("");
  });
  return fromAscii(
    rows.join("\n"),
    { ".": indexed ? 0 : { r: 0, g: 0, b: 0, a: 0 }, A: accent, B: body },
    sprite.colorMode,
  );
}

function samplePose(source: PixelBuffer, pose: Pose): PixelBuffer {
  if (pose.degrees) return transformBuffer(source, { type: "rotsprite", degrees: pose.degrees });
  if (pose.opacity !== undefined && source.colorMode === "rgba") {
    const data = new Uint8ClampedArray(source.data);
    for (let i = 3; i < data.length; i += 4)
      data[i] = Math.round(((data[i] as number) * pose.opacity) / 255);
    return { ...source, data };
  }
  if (pose.heightPercent === undefined) return source;
  const height = Math.max(
    1,
    Math.min(MAX_DIMENSION, Math.round((source.height * pose.heightPercent) / 100)),
  );
  if (height === source.height) return source;
  const sample =
    source.colorMode === "rgba"
      ? createRgbaBuffer(source.width, height)
      : createIndexedBuffer(source.width, height);
  const stride = source.data.length / source.height;
  for (let row = 0; row < height; row++) {
    const offset = sampleIndex(row, source.height, height) * stride;
    sample.data.set(source.data.subarray(offset, offset + stride), row * stride);
  }
  return sample;
}

function isGuide(layers: ReadonlyMap<string, Layer>, id: string): boolean {
  let layer = layers.get(id);
  while (layer) {
    if (layer.isGuide) return true;
    layer = layer.parentId === undefined ? undefined : layers.get(layer.parentId);
  }
  return false;
}

// Keep a generated marker on canvas; authored cels keep their original coordinate space.
function fitMarker(offset: number, freeSpace: number): number {
  return Math.min(Math.max(0, freeSpace), Math.max(Math.min(0, freeSpace), offset));
}

function clipsStoredPixels(sample: PixelBuffer, x: number, y: number, sprite: Sprite): boolean {
  if (x >= 0 && y >= 0 && x + sample.width <= sprite.width && y + sample.height <= sprite.height)
    return false;
  const channels = sample.colorMode === "rgba" ? 4 : 1;
  // Hidden RGB and nonzero palette indices remain stored even when they render transparent.
  return sample.data.some((byte, index) => {
    if (byte === 0) return false;
    const pixel = Math.floor(index / channels);
    const spriteX = x + (pixel % sample.width);
    const spriteY = y + Math.floor(pixel / sample.width);
    return spriteX < 0 || spriteX >= sprite.width || spriteY < 0 || spriteY >= sprite.height;
  });
}

/** Plan a single editable cycle around frame 0 of an explicit, initialized image layer. */
export function buildAnimationQuickStart(
  project: Project,
  target: CelTarget,
  preset: AnimationPreset,
  walkFrames: 4 | 6 = 4,
): { command: CommandData; tag: string; frameCount: number } {
  if (typeof preset !== "string" || !Object.hasOwn(presets, preset))
    throw new RangeError("Unknown animation preset");
  if (walkFrames !== 4 && walkFrames !== 6) throw new RangeError("Walk needs four or six frames");
  const { sprite, cel, buffer, palette } = resolveHelperTarget(project, target);
  if (!cel) throw new RangeError("Animation target cel does not exist");
  if (sprite.frames.length !== 1)
    throw new RangeError("Animation quick starts need a single-frame sprite");
  if (isLocked(sprite, target.layerId)) throw new Error("Animation target layer is locked");
  const layers = new Map(sprite.layers.map((layer) => [layer.id, layer]));
  if (isGuide(layers, target.layerId))
    throw new Error("Animation quick starts need an artwork layer, not a guide");
  if (preset === "fade" && buffer.colorMode !== "rgba")
    throw new TypeError(
      "Fade needs an RGBA image layer to edit alpha without changing its palette",
    );

  const { label, poses: defaultPoses } = presets[preset];
  const poses = preset === "walk" && walkFrames === 6 ? walkSix : defaultPoses;
  const frameCount = poses.length;
  const blank = !buffer.data.some((byte) => byte !== 0);
  const keepFirst =
    !blank &&
    !cel.linkedTo &&
    cel.x === 0 &&
    cel.y === 0 &&
    buffer.width === sprite.width &&
    buffer.height === sprite.height;
  const channels = sprite.colorMode === "rgba" ? 4 : 1;
  const frameBytes = sprite.width * sprite.height * channels;
  const encodedBytes = (frameCount - Number(keepFirst)) * 4 * Math.ceil(frameBytes / 3);
  // Bound the encoded payload (and hence raw output) before allocating any pose rasters.
  if (encodedBytes > MAX_BUFFER_BYTES)
    throw new RangeError(
      "Animation quick start exceeds the 16 MiB serialized pixel work limit; use a smaller canvas",
    );
  if (!blank && frameCount * buffer.data.byteLength > MAX_BUFFER_BYTES)
    throw new RangeError("Animation quick start exceeds the 16 MiB source pixel work limit");
  if (cel.linkedTo && isLocked(sprite, cel.linkedTo.layerId))
    throw new Error("Animation target is linked to a locked layer");
  const commands: CommandData[] = [];

  if (!cel.linkedTo) {
    const dependents = sprite.cels.filter(({ linkedTo }) => linkedTo?.layerId === target.layerId);
    if (dependents.some(({ layerId }) => isLocked(sprite, layerId)))
      throw new Error("Animation target shares a cel with a locked layer");
    // Removing a shared owner first preserves its original bytes on the surviving layer(s).
    if (!keepFirst && dependents.length) commands.push({ type: "DeleteCel", params: { target } });
  }

  const guides = sprite.cels.filter(
    ({ layerId, linkedTo }) =>
      isGuide(layers, layerId) &&
      !isLocked(sprite, layerId) &&
      (!linkedTo || !isLocked(sprite, linkedTo.layerId)),
  );
  if (
    commands.length + 3 + Number(!keepFirst) + (frameCount - 1) * (2 + guides.length) >
    MAX_COMMANDS
  )
    throw new RangeError("Animation quick start exceeds the command work limit");

  const source = blank ? starterDoodle(sprite, palette) : buffer;
  const originX = blank ? Math.floor((sprite.width - source.width) / 2) : cel.x;
  const originY = blank ? Math.floor((sprite.height - source.height) / 2) : cel.y;

  for (const [frameIndex, pose] of poses.entries()) {
    const { durationMs } = pose;
    if (frameIndex === 0) {
      commands.push({
        type: "SetFrameDuration",
        params: { spriteId: sprite.id, frameIndex, durationMs },
      });
      if (keepFirst) continue;
    } else {
      commands.push({
        type: "AddFrame",
        params: { spriteId: sprite.id, index: frameIndex, durationMs },
      });
    }
    const sample = samplePose(source, pose);
    // Center rotations and blinks; plant squash/stretch against the original bottom edge.
    const deltaY = source.height - sample.height;
    const centerY = preset === "blink" || pose.degrees !== undefined;
    let x = originX + Math.floor((source.width - sample.width) / 2) + (pose.dx ?? 0);
    let y = originY + (centerY ? Math.floor(deltaY / 2) : deltaY) + (pose.dy ?? 0);
    if (blank) {
      x = fitMarker(x, sprite.width - sample.width);
      y = fitMarker(y, sprite.height - sample.height);
    } else if (clipsStoredPixels(sample, x, y, sprite)) {
      throw new RangeError(
        `${label} would place stored pixels outside the canvas; move the artwork inward or expand the canvas`,
      );
    }
    const baked = copyRegion(sample, { x: -x, y: -y, width: sprite.width, height: sprite.height });
    if (!baked) throw new RangeError("Animation canvas must have positive dimensions");
    commands.push({
      type: "SetCel",
      params: { target: { ...target, frameIndex }, buffer: serializeBuffer(baked), x: 0, y: 0 },
    });
    if (frameIndex === 0) continue;
    for (const guide of guides) {
      commands.push({
        type: "LinkCel",
        params: {
          target: { spriteId: sprite.id, layerId: guide.layerId, frameIndex },
          source: { layerId: guide.layerId, frameIndex: 0 },
        },
      });
    }
  }

  const names = new Set(sprite.tags.map(({ name }) => name));
  let tag = label;
  for (let suffix = 2; names.has(tag); suffix++) tag = `${label} ${suffix}`;
  commands.push({
    type: "CreateTag",
    params: {
      spriteId: sprite.id,
      tag: { name: tag, from: 0, to: frameCount - 1, direction: "forward", repeat: 0 },
    },
  });
  return { command: parseCommand({ type: "Batch", params: { commands } }), tag, frameCount };
}
