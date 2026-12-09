import type { Sprite, Tag } from "../model/schemas.js";
import { duplicateCels, removeCels, requireIndex } from "./internal.js";
import type { StructureCommandData } from "./schemas.js";

export type FrameCommand = Extract<
  StructureCommandData,
  {
    type:
      | "AddFrame"
      | "RemoveFrame"
      | "DuplicateFrame"
      | "MoveFrame"
      | "SetFrameDuration"
      | "CreateTag"
      | "EditTag"
      | "DeleteTag";
  }
>;

function remap(sprite: Sprite, mapping: Map<number, number>): void {
  const index = (old: number): number => {
    const next = mapping.get(old);
    if (next === undefined) throw new Error("Missing frame map");
    return next;
  };
  for (const cel of sprite.cels) {
    cel.frameIndex = index(cel.frameIndex);
    if (cel.linkedTo) cel.linkedTo.frameIndex = index(cel.linkedTo.frameIndex);
  }
  const guide = sprite.layers.find((layer) => layer.pins !== undefined);
  if (guide?.pins)
    guide.pins = guide.pins.flatMap((pin) => {
      const frame = mapping.get(pin.frame);
      return frame === undefined ? [] : [{ ...pin, frame }];
    });
  sprite.frames.forEach((frame, index) => {
    frame.index = index;
  });
  sprite.tags = sprite.tags.flatMap((tag) => {
    let from = Number.POSITIVE_INFINITY;
    let to = -1;
    for (let old = tag.from; old <= tag.to; old++) {
      const next = mapping.get(old);
      if (next !== undefined) {
        from = Math.min(from, next);
        to = Math.max(to, next);
      }
    }
    return to < 0 ? [] : [{ ...tag, from, to }];
  });
}

function insert(sprite: Sprite, index: number, durationMs: number): void {
  requireIndex(index, sprite.frames.length, true);
  const tags = sprite.tags.map((tag) => ({ ...tag }));
  const mapping = new Map(
    sprite.frames.map((frame) => [
      frame.index,
      frame.index >= index ? frame.index + 1 : frame.index,
    ]),
  );
  sprite.frames.splice(index, 0, { index, durationMs });
  remap(sprite, mapping);
  sprite.tags = tags.map((tag) =>
    index < tag.from
      ? { ...tag, from: tag.from + 1, to: tag.to + 1 }
      : index <= tag.to
        ? { ...tag, to: tag.to + 1 }
        : tag,
  );
}

function checkTag(sprite: Sprite, tag: Tag, replacing?: string): void {
  requireIndex(tag.to, sprite.frames.length);
  if (sprite.tags.some((existing) => existing.name === tag.name && existing.name !== replacing))
    throw new RangeError("Tag names must be unique");
}

export function applyFrameCommand(sprite: Sprite, command: FrameCommand): void {
  switch (command.type) {
    case "AddFrame":
      insert(
        sprite,
        command.params.index ?? sprite.frames.length,
        command.params.durationMs ?? 100,
      );
      break;
    case "RemoveFrame": {
      const { frameIndex } = command.params;
      requireIndex(frameIndex, sprite.frames.length);
      if (sprite.frames.length === 1) throw new RangeError("Cannot delete the final frame");
      removeCels(sprite, new Set(sprite.cels.filter((cel) => cel.frameIndex === frameIndex)));
      const mapping = new Map(
        sprite.frames
          .filter((frame) => frame.index !== frameIndex)
          .map((frame) => [frame.index, frame.index > frameIndex ? frame.index - 1 : frame.index]),
      );
      sprite.frames.splice(frameIndex, 1);
      remap(sprite, mapping);
      break;
    }
    case "DuplicateFrame": {
      const { frameIndex, index = frameIndex + 1 } = command.params;
      requireIndex(frameIndex, sprite.frames.length);
      requireIndex(index, sprite.frames.length, true);
      const duration = sprite.frames[frameIndex]?.durationMs;
      if (duration === undefined) throw new Error("Frame missing");
      const copies = duplicateCels(
        sprite.cels.filter((cel) => cel.frameIndex === frameIndex),
        (cel) => ({ layerId: cel.layerId, frameIndex: index }),
      );
      insert(sprite, index, duration);
      sprite.cels.push(...copies);
      break;
    }
    case "MoveFrame": {
      const { from, to } = command.params;
      requireIndex(from, sprite.frames.length);
      requireIndex(to, sprite.frames.length);
      const order = sprite.frames.map((frame) => frame.index);
      const frame = sprite.frames.splice(from, 1)[0];
      const old = order.splice(from, 1)[0];
      if (!frame || old === undefined) throw new Error("Frame missing");
      sprite.frames.splice(to, 0, frame);
      order.splice(to, 0, old);
      remap(sprite, new Map(order.map((old, next) => [old, next])));
      break;
    }
    case "SetFrameDuration": {
      const params = command.params;
      if ("all" in params) {
        for (const frame of sprite.frames) frame.durationMs = params.durationMs;
      } else {
        requireIndex(params.frameIndex, sprite.frames.length);
        const frame = sprite.frames[params.frameIndex];
        if (frame) frame.durationMs = params.durationMs;
      }
      break;
    }
    case "CreateTag":
      checkTag(sprite, command.params.tag);
      sprite.tags.push({ ...command.params.tag });
      break;
    case "EditTag": {
      const index = sprite.tags.findIndex((tag) => tag.name === command.params.name);
      if (index < 0) throw new RangeError("Tag does not exist");
      checkTag(sprite, command.params.tag, command.params.name);
      sprite.tags[index] = { ...command.params.tag };
      break;
    }
    case "DeleteTag": {
      const index = sprite.tags.findIndex((tag) => tag.name === command.params.name);
      if (index < 0) throw new RangeError("Tag does not exist");
      sprite.tags.splice(index, 1);
      break;
    }
  }
}
