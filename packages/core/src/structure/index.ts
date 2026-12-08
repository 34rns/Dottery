import { type Project, projectSchema } from "../model/schemas.js";
import { deserializeProject, serializeProject } from "../model/serialization.js";
import { applyCanvasCommand } from "./canvas.js";
import { applyCelCommand } from "./cel.js";
import { applyFrameCommand } from "./frame.js";
import { applyLayerCommand } from "./layer.js";
import { applyReferenceCommand } from "./reference.js";
import { parseStructureCommand, type StructureCommandData } from "./schemas.js";

export { type StructureCommandData, structureParamSchemas } from "./schemas.js";

/** Internal command stage only: caller supplies an isolated clone and owns commit/lock checks. */
export function applyStructureCommand(project: Project, input: StructureCommandData): void {
  const command = parseStructureCommand(input);
  projectSchema.parse(project);
  if (command.type === "AddSprite") {
    // Use the canonical snapshot decoder to restore ownership and validate the whole graph.
    const snapshot = JSON.parse(serializeProject(project));
    snapshot.sprites.push(command.params.sprite);
    const restored = deserializeProject(JSON.stringify(snapshot));
    project.sprites = restored.sprites;
    return;
  }
  const spriteId =
    "target" in command.params ? command.params.target.spriteId : command.params.spriteId;
  const sprite = project.sprites.find((sprite) => sprite.id === spriteId);
  if (!sprite) throw new RangeError("Sprite does not exist");
  switch (command.type) {
    case "SetSpriteProperties": {
      const { spriteId: _, ...properties } = command.params;
      Object.assign(sprite, properties);
      break;
    }
    case "AddLayer":
    case "RemoveLayer":
    case "DuplicateLayer":
    case "RenameLayer":
    case "ReorderLayer":
    case "SetLayerProperties":
      applyLayerCommand(project, sprite, command);
      break;
    case "AddFrame":
    case "RemoveFrame":
    case "DuplicateFrame":
    case "MoveFrame":
    case "SetFrameDuration":
    case "CreateTag":
    case "EditTag":
    case "DeleteTag":
      applyFrameCommand(sprite, command);
      break;
    case "SetCel":
    case "DeleteCel":
    case "LinkCel":
    case "UnlinkCel":
    case "MoveCel":
      applyCelCommand(sprite, command);
      break;
    case "MergeDown":
    case "Flatten":
    case "TrimSprite":
    case "ResizeCanvas":
    case "ScaleSprite":
      applyCanvasCommand(project, sprite, command);
      break;
    case "AddReference":
    case "RemoveReference":
    case "SetReferenceTransform":
    case "SetReferenceOpacity":
    case "SetReferenceVisibility":
    case "LockReference":
    case "ReorderReferences":
    case "ReplaceReferenceAsset":
      applyReferenceCommand(project, sprite, command);
      break;
  }
  projectSchema.parse(project);
}
