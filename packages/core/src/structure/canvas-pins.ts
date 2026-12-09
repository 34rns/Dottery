import type { Project, Sprite } from "../model/schemas.js";
import { requireNewIds } from "./internal.js";
import type { StructureCommandData } from "./schemas.js";

type CanvasPinCommand = Extract<
  StructureCommandData,
  { type: "AddCanvasPin" | "ResolveCanvasPin" | "ClearCanvasPins" }
>;

export function applyCanvasPinCommand(
  project: Project,
  sprite: Sprite,
  command: CanvasPinCommand,
): void {
  const guide = sprite.layers.find((layer) => layer.pins !== undefined);
  switch (command.type) {
    case "AddCanvasPin": {
      const { guideId, pin } = command.params;
      if (guide?.pins) guide.pins.push(pin);
      else {
        requireNewIds(project, [guideId]);
        sprite.layers.push({
          id: guideId,
          name: "Canvas pins",
          type: "image",
          visible: true,
          locked: false,
          opacity: 255,
          blendMode: "normal",
          isGuide: true,
          pins: [pin],
        });
      }
      break;
    }
    case "ResolveCanvasPin": {
      const { pinId, note } = command.params;
      const pin = guide?.pins?.find(({ id }) => id === pinId);
      if (!pin) throw new RangeError("Canvas pin does not exist in sprite");
      pin.resolved = true;
      if (note !== undefined) pin.note = note;
      break;
    }
    case "ClearCanvasPins":
      if (guide?.pins?.length) guide.pins = [];
      break;
  }
}
