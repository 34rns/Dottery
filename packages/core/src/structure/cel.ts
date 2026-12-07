import { decodeBase64 } from "../model/base64.js";
import { cloneBuffer } from "../model/clone.js";
import { type Cel, celKey, type PixelBuffer, type Sprite } from "../model/schemas.js";
import { findCel, removeCels, requireTarget } from "./internal.js";
import type { StructureCommandData } from "./schemas.js";

export type CelCommand = Extract<
  StructureCommandData,
  { type: "SetCel" | "DeleteCel" | "LinkCel" | "UnlinkCel" | "MoveCel" }
>;

export function applyCelCommand(sprite: Sprite, command: CelCommand): void {
  const { target } = command.params;
  requireTarget(sprite, target);
  const existing = sprite.cels.find(
    (cel) => cel.layerId === target.layerId && cel.frameIndex === target.frameIndex,
  );
  switch (command.type) {
    case "SetCel": {
      const { buffer, x, y } = command.params;
      if (buffer.colorMode !== sprite.colorMode)
        throw new TypeError("Cel buffer mode must match sprite");
      const data = decodeBase64(
        buffer.data,
        buffer.width * buffer.height * (buffer.colorMode === "rgba" ? 4 : 1),
      );
      const decoded: PixelBuffer =
        buffer.colorMode === "rgba"
          ? {
              colorMode: "rgba",
              width: buffer.width,
              height: buffer.height,
              data: new Uint8ClampedArray(data),
            }
          : { colorMode: "indexed", width: buffer.width, height: buffer.height, data };
      const replacement: Cel = {
        layerId: target.layerId,
        frameIndex: target.frameIndex,
        x: x ?? existing?.x ?? 0,
        y: y ?? existing?.y ?? 0,
        buffer: decoded,
      };
      if (existing && !existing.linkedTo) {
        for (const cel of sprite.cels)
          if (cel.linkedTo && celKey(cel.linkedTo) === celKey(existing)) cel.buffer = decoded;
      }
      if (existing) sprite.cels[sprite.cels.indexOf(existing)] = replacement;
      else sprite.cels.push(replacement);
      break;
    }
    case "DeleteCel":
      removeCels(sprite, new Set([findCel(sprite, target)]));
      break;
    case "LinkCel": {
      const selected = findCel(sprite, command.params.source);
      if (selected === existing) throw new RangeError("Cannot link cel to itself");
      const position = existing ? sprite.cels.indexOf(existing) : sprite.cels.length;
      if (existing) removeCels(sprite, new Set([existing]));
      const source = findCel(sprite, command.params.source);
      const owner = source.linkedTo ? findCel(sprite, source.linkedTo) : source;
      const replacement: Cel = {
        layerId: target.layerId,
        frameIndex: target.frameIndex,
        x: command.params.x ?? selected.x,
        y: command.params.y ?? selected.y,
        buffer: owner.buffer,
        linkedTo: { layerId: owner.layerId, frameIndex: owner.frameIndex },
      };
      sprite.cels.splice(position, 0, replacement);
      break;
    }
    case "UnlinkCel": {
      const cel = findCel(sprite, target);
      if (cel.linkedTo) {
        cel.buffer = cloneBuffer(cel.buffer);
        delete cel.linkedTo;
      }
      break;
    }
    case "MoveCel": {
      const cel = findCel(sprite, target);
      cel.x = command.params.x;
      cel.y = command.params.y;
      break;
    }
  }
}
