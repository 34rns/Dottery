import {
  type Cel,
  createIndexedBuffer,
  createRgbaBuffer,
  type Sprite,
  type Tag,
  tagSchema,
} from "@dottery/core";
import { type CommandData, serializeBuffer } from "@dottery/core/commands";
import { isCelLayer } from "../panels/layers.js";
import type { PanelCommand } from "../panels/types.js";

export type FrameAction = { command: CommandData; label: string; frameIndex?: number };

function requireFrame(sprite: Sprite, index: number, insertion = false): void {
  if (
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index >= sprite.frames.length + Number(insertion)
  )
    throw new RangeError("Frame is outside this animation.");
}

function target(sprite: Sprite, layerId: string, frameIndex: number) {
  requireFrame(sprite, frameIndex);
  const layer = sprite.layers.find((entry) => entry.id === layerId);
  if (!isCelLayer(layer)) throw new Error("Select a paintable image layer cell first.");
  return { spriteId: sprite.id, layerId, frameIndex };
}

function requireCel(sprite: Sprite, layerId: string, frameIndex: number): Cel {
  target(sprite, layerId, frameIndex);
  const cel = sprite.cels.find(
    (entry) => entry.layerId === layerId && entry.frameIndex === frameIndex,
  );
  if (!cel) throw new Error("This cell is empty. Create a cel first.");
  return cel;
}

function emptyBuffer(sprite: Sprite) {
  return serializeBuffer(
    sprite.colorMode === "indexed"
      ? createIndexedBuffer(sprite.width, sprite.height)
      : createRgbaBuffer(sprite.width, sprite.height),
  );
}

function batch(commands: CommandData[], label: string, frameIndex?: number): FrameAction {
  return {
    command: { type: "Batch", params: { commands } },
    label,
    ...(frameIndex === undefined ? {} : { frameIndex }),
  };
}

/** Inserts transparent cels on paintable image layers, including hidden layers. */
export function newEmptyFrameAction(sprite: Sprite, index: number): FrameAction {
  requireFrame(sprite, index, true);
  const durationMs = sprite.frames[index]?.durationMs ?? sprite.frames.at(-1)?.durationMs ?? 100;
  const commands: CommandData[] = [
    { type: "AddFrame", params: { spriteId: sprite.id, index, durationMs } },
  ];
  const layers = sprite.layers.filter(isCelLayer);
  if (layers.length) {
    const buffer = emptyBuffer(sprite);
    for (const layer of layers) {
      commands.push({
        type: "SetCel",
        params: {
          target: { spriteId: sprite.id, layerId: layer.id, frameIndex: index },
          buffer,
          x: 0,
          y: 0,
        },
      });
    }
  }
  return batch(commands, "New empty frame", index);
}

export function duplicateFrameAction(sprite: Sprite, frameIndex: number): FrameAction {
  requireFrame(sprite, frameIndex);
  return {
    command: { type: "DuplicateFrame", params: { spriteId: sprite.id, frameIndex } },
    label: "New frame from copy",
    frameIndex: frameIndex + 1,
  };
}

export function deleteFrameAction(sprite: Sprite, frameIndex: number): FrameAction {
  requireFrame(sprite, frameIndex);
  if (sprite.frames.length < 2) throw new Error("Cannot delete the final frame.");
  return {
    command: { type: "RemoveFrame", params: { spriteId: sprite.id, frameIndex } },
    label: "Delete frame",
    frameIndex: Math.min(frameIndex, sprite.frames.length - 2),
  };
}

export function moveFrameAction(sprite: Sprite, from: number, to: number): FrameAction | undefined {
  requireFrame(sprite, from);
  requireFrame(sprite, to);
  if (from === to) return;
  return {
    command: { type: "MoveFrame", params: { spriteId: sprite.id, from, to } },
    label: "Move frame",
    frameIndex: to,
  };
}

export function durationAction(
  sprite: Sprite,
  frames: readonly number[],
  durationMs: number,
): FrameAction {
  if (!Number.isSafeInteger(durationMs) || durationMs < 1)
    throw new RangeError("Duration must be a positive integer in milliseconds.");
  if (!frames.length) throw new Error("Select at least one frame.");
  const indices = [...new Set(frames)].sort((a, b) => a - b);
  for (const index of indices) requireFrame(sprite, index);
  return batch(
    indices.map((frameIndex) => ({
      type: "SetFrameDuration",
      params: { spriteId: sprite.id, frameIndex, durationMs },
    })),
    "Set frame duration",
  );
}

export function reverseFramesAction(sprite: Sprite): FrameAction | undefined {
  if (sprite.frames.length < 2) return;
  // Moving the final frame to each successive position reverses the current order.
  return batch(
    [
      ...sprite.frames.slice(1).map(
        (_, to): CommandData => ({
          type: "MoveFrame",
          params: { spriteId: sprite.id, from: sprite.frames.length - 1, to },
        }),
      ),
      // Intermediate moves can widen a contiguous range; map original bounds only once.
      ...sprite.tags.map(
        (tag): CommandData => ({
          type: "EditTag",
          params: {
            spriteId: sprite.id,
            name: tag.name,
            tag: {
              ...tag,
              from: sprite.frames.length - 1 - tag.to,
              to: sprite.frames.length - 1 - tag.from,
            },
          },
        }),
      ),
    ],
    "Reverse frames",
  );
}

export function pingPongAction(sprite: Sprite): FrameAction | undefined {
  if (sprite.frames.length < 3) return;
  const commands: CommandData[] = [];
  for (let source = sprite.frames.length - 2; source >= 1; source--) {
    commands.push({
      type: "DuplicateFrame",
      params: {
        spriteId: sprite.id,
        frameIndex: source,
        index: sprite.frames.length + commands.length,
      },
    });
  }
  return batch(commands, "Ping-pong expand");
}

export function newCelAction(sprite: Sprite, layerId: string, frameIndex: number): FrameAction {
  const selected = target(sprite, layerId, frameIndex);
  if (sprite.cels.some((cel) => cel.layerId === layerId && cel.frameIndex === frameIndex))
    throw new Error("This cell already has a cel.");
  return {
    command: {
      type: "SetCel",
      params: { target: selected, buffer: emptyBuffer(sprite), x: 0, y: 0 },
    },
    label: "New cel",
    frameIndex,
  };
}

export function deleteCelAction(sprite: Sprite, layerId: string, frameIndex: number): FrameAction {
  requireCel(sprite, layerId, frameIndex);
  return {
    command: { type: "DeleteCel", params: { target: target(sprite, layerId, frameIndex) } },
    label: "Delete cel",
  };
}

export function linkPreviousCelAction(
  sprite: Sprite,
  layerId: string,
  frameIndex: number,
): FrameAction {
  const selected = target(sprite, layerId, frameIndex);
  const previous = requireCel(sprite, layerId, frameIndex - 1);
  const existing = sprite.cels.find(
    (cel) => cel.layerId === layerId && cel.frameIndex === frameIndex,
  );
  return {
    command: {
      type: "LinkCel",
      params: {
        target: selected,
        source: previous.linkedTo
          ? { ...previous.linkedTo }
          : { layerId, frameIndex: frameIndex - 1 },
        x: existing?.x ?? previous.x,
        y: existing?.y ?? previous.y,
      },
    },
    label: "Link cel to previous",
    frameIndex,
  };
}

export function unlinkCelAction(sprite: Sprite, layerId: string, frameIndex: number): FrameAction {
  const cel = requireCel(sprite, layerId, frameIndex);
  if (!cel.linkedTo) throw new Error("This cel is already independent.");
  return {
    command: { type: "UnlinkCel", params: { target: target(sprite, layerId, frameIndex) } },
    label: "Unlink cel",
  };
}

/** Linear offsets use floor(value + .5), including negative halves; pixel content stays intact. */
export function tweenOffsetAction(
  sprite: Sprite,
  layerId: string,
  from: number,
  to: number,
): FrameAction {
  const first = requireCel(sprite, layerId, from);
  const last = requireCel(sprite, layerId, to);
  if (to - from < 2) throw new Error("Tween needs two keyframes with an interior frame.");
  const cels = new Map(
    sprite.cels.filter((cel) => cel.layerId === layerId).map((cel) => [cel.frameIndex, cel]),
  );
  const commands: CommandData[] = [];
  const buffer = serializeBuffer(first.buffer);
  for (let frameIndex = from + 1; frameIndex < to; frameIndex++) {
    const t = (frameIndex - from) / (to - from);
    const x = Math.floor(first.x + (last.x - first.x) * t + 0.5);
    const y = Math.floor(first.y + (last.y - first.y) * t + 0.5);
    const selected = target(sprite, layerId, frameIndex);
    commands.push(
      cels.has(frameIndex)
        ? { type: "MoveCel", params: { target: selected, x, y } }
        : { type: "SetCel", params: { target: selected, buffer, x, y } },
    );
  }
  return batch(commands, "Tween offset");
}

export function tagAction(sprite: Sprite, input: Tag, previousName?: string): FrameAction {
  const tag = tagSchema.parse({ ...input, name: input.name.trim() });
  requireFrame(sprite, tag.from);
  requireFrame(sprite, tag.to);
  if (previousName !== undefined && !sprite.tags.some((entry) => entry.name === previousName))
    throw new Error("Tag no longer exists.");
  if (sprite.tags.some((entry) => entry.name === tag.name && entry.name !== previousName))
    throw new Error("Tag names must be unique.");
  return {
    command:
      previousName === undefined
        ? { type: "CreateTag", params: { spriteId: sprite.id, tag } }
        : { type: "EditTag", params: { spriteId: sprite.id, name: previousName, tag } },
    label: previousName === undefined ? "Create tag" : "Edit tag",
  };
}

export function deleteTagAction(sprite: Sprite, name: string): FrameAction {
  if (!sprite.tags.some((entry) => entry.name === name)) throw new Error("Tag no longer exists.");
  return {
    command: { type: "DeleteTag", params: { spriteId: sprite.id, name } },
    label: "Delete tag",
  };
}

/** The parent callback throws on rejection; selection must follow a successful history commit. */
export function submitFrameAction(
  action: FrameAction,
  onCommand: PanelCommand,
  onSelect: (layerId: string, frameIndex: number) => void,
  layerId: string,
): void {
  onCommand(action.command, action.label);
  if (action.frameIndex !== undefined) onSelect(layerId, action.frameIndex);
}
