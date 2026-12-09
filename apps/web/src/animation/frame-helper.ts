import type { Cel, Palette, Sprite } from "@dottery/core";
import { type CommandData, MAX_COMMANDS, serializeBuffer } from "@dottery/core/commands";
import { copyRegion } from "@dottery/core/raster";
import { boundingBox } from "@dottery/core/vision";
import { isCelLayer } from "../panels/layers.js";

export function frameRateCommand(spriteId: string, framesPerSecond: number): CommandData {
  if (!Number.isInteger(framesPerSecond) || framesPerSecond < 1 || framesPerSecond > 60)
    throw new RangeError("Choose a whole frame rate from 1 to 60.");
  return {
    type: "SetFrameDuration",
    params: { spriteId, all: true, durationMs: Math.round(1000 / framesPerSecond) },
  };
}

type Check = { id: string; message: string; fixLabel?: string; fix?: () => CommandData };

function batch(commands: CommandData[]): CommandData {
  if (commands.length >= MAX_COMMANDS)
    throw new Error("Too many changes for one edit; fix a smaller animation.");
  return { type: "Batch", params: { commands } };
}

function celTarget(sprite: Sprite, { layerId, frameIndex }: Cel) {
  return { spriteId: sprite.id, layerId, frameIndex };
}

function paddingCheck(sprite: Sprite, cels: Cel[]): Check | undefined {
  let width = 0;
  let height = 0;
  for (const { buffer } of cels) {
    width = Math.max(width, buffer.width);
    height = Math.max(height, buffer.height);
  }
  const resize = cels.filter(({ buffer }) => buffer.width !== width || buffer.height !== height);
  if (!resize.length) return;
  const affected = new Set(
    resize.filter(({ linkedTo }) => !linkedTo).map(({ frameIndex }) => frameIndex),
  );
  const owners = resize.filter(
    ({ layerId, linkedTo }) =>
      !linkedTo || linkedTo.layerId !== layerId || !affected.has(linkedTo.frameIndex),
  );
  return {
    id: "sizes",
    message:
      "The selected layer's cels have different sizes. Padding keeps the frame pixels in place.",
    fixLabel: "Pad cels to equal size",
    fix: () => {
      const stride = sprite.colorMode === "rgba" ? 4 : 1;
      if (owners.length * width * height * stride > 16 * 1024 * 1024)
        throw new Error("This padding edit is too large; use smaller frame cels.");
      return batch(
        owners.map((cel): CommandData => {
          const padded = copyRegion(cel.buffer, { x: 0, y: 0, width, height });
          if (!padded) throw new Error("Expected positive frame dimensions.");
          return {
            type: "SetCel",
            params: { target: celTarget(sprite, cel), buffer: serializeBuffer(padded) },
          };
        }),
      );
    },
  };
}

function alignmentCheck(sprite: Sprite, cels: Cel[], palette: Palette): Check | undefined {
  if (cels.reduce((total, { buffer }) => total + buffer.width * buffer.height, 0) > 4_194_304)
    return {
      id: "large-alignment",
      message: "The animation is too large to check for shifting transparent padding in one pass.",
    };
  const indexedAlpha = palette.colors.map(({ a }) => a);
  const poses = cels.flatMap((cel) => {
    const buffer = cel.buffer;
    const bounds = boundingBox(
      buffer.colorMode === "rgba"
        ? buffer
        : {
            ...buffer,
            data: buffer.data.map((index) => (indexedAlpha[index] ? index : 0)),
          },
    );
    return bounds ? [{ cel, bounds }] : [];
  });
  const first = poses[0];
  if (!first) return;
  const center = first.cel.x + first.bounds.x + Math.floor(first.bounds.width / 2);
  const bottom = first.cel.y + first.bounds.y + first.bounds.height;
  const moves = poses
    .map(({ cel, bounds }) => ({
      cel,
      bounds,
      x: center - Math.floor(bounds.width / 2) - bounds.x,
      y: bottom - bounds.height - bounds.y,
    }))
    .filter(({ cel, x, y }) => cel.x !== x || cel.y !== y);
  if (!moves.length) return;
  const safe = moves.every(
    ({ x, y, bounds }) =>
      x + bounds.x >= 0 &&
      y + bounds.y >= 0 &&
      x + bounds.x + bounds.width <= sprite.width &&
      y + bounds.y + bounds.height <= sprite.height,
  );
  return {
    id: "padding",
    message: safe
      ? "The artwork bounds shift between frames. Align them only if the motion looks like a jump."
      : "The artwork bounds shift between frames. Aligning to the first pose would clip some pixels.",
    ...(safe
      ? {
          fixLabel: "Align artwork to first pose",
          fix: () =>
            batch(
              moves.map(({ cel, x, y }) => ({
                type: "MoveCel",
                params: { target: celTarget(sprite, cel), x, y },
              })),
            ),
        }
      : {}),
  };
}

function tagsCheck(sprite: Sprite): Check | undefined {
  let end = -1;
  const changes: CommandData[] = [];
  for (const tag of [...sprite.tags].sort((a, b) => a.from - b.from)) {
    if (tag.from <= end) {
      const from = end + 1;
      changes.push(
        from > tag.to
          ? { type: "DeleteTag", params: { spriteId: sprite.id, name: tag.name } }
          : {
              type: "EditTag",
              params: { spriteId: sprite.id, name: tag.name, tag: { ...tag, from } },
            },
      );
    }
    end = Math.max(end, tag.to);
  }
  return changes.length
    ? {
        id: "overlap",
        message:
          "Animation tags overlap. Shorten later tags and remove tags fully covered by an earlier one.",
        fixLabel: "Separate overlapping tags",
        fix: () => batch(changes),
      }
    : undefined;
}

export function checkAnimation(
  sprite: Sprite,
  palette: Palette,
  layerId: string | undefined,
): Check[] {
  const cels = isCelLayer(sprite.layers.find(({ id }) => id === layerId))
    ? sprite.cels
        .filter((cel) => cel.layerId === layerId)
        .sort((a, b) => a.frameIndex - b.frameIndex)
    : [];
  return [
    paddingCheck(sprite, cels),
    alignmentCheck(sprite, cels, palette),
    tagsCheck(sprite),
  ].filter((check): check is Check => check !== undefined);
}
