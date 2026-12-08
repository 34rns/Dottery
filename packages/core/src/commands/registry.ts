import { applyImportSpriteSheet } from "../formats/slice.js";
import { cloneProject } from "../model/clone.js";
import { type PixelBuffer, type Project, projectSchema } from "../model/schemas.js";
import { blit } from "../raster/blend.js";
import { fillRect, setPixel } from "../raster/buffer.js";
import { floodFill } from "../raster/fill.js";
import { equal, type PixelColor, read } from "../raster/internal.js";
import { ellipse, rectangle } from "../raster/shapes.js";
import { line } from "../raster/stroke.js";
import { applyStructureCommand } from "../structure/index.js";
import { structureParamSchemas } from "../structure/schemas.js";
import {
  applyPixelColorCommand,
  applyStructuralColorCommand,
  isStructuralColorCommand,
} from "./color.js";
import { drawWithContext, hasDrawingContext, MAX_MAPPED_WORK } from "./drawing.js";
import { freezeJson, type JsonValue } from "./json.js";
import {
  applyPatch,
  commitPixels,
  copyPatch,
  type Patch,
  type PixelChange,
  rootPatch,
} from "./patch.js";
import {
  type CelTarget,
  type CommandData,
  type CommandType,
  decodeBuffer,
  type LeafCommandData,
  parseCommand,
  type StructureCommandData,
} from "./schemas.js";
import { detachTarget } from "./staging.js";
import { resolveTarget, targetKey } from "./target.js";
import { applyTilemapCommand } from "./tilemap.js";
import { transformCommand } from "./transform.js";

export type Command = CommandData & { apply(project: Project): Patch };
const dataByCommand = new WeakMap<Command, CommandData>();

function isStructureCommand(command: LeafCommandData): command is StructureCommandData {
  return Object.hasOwn(structureParamSchemas, command.type);
}

export function commandData(input: unknown): CommandData {
  if (input !== null && typeof input === "object") {
    const owned = dataByCommand.get(input as Command);
    if (owned) return owned;
  }
  return parseCommand(input);
}

function isStructural(data: CommandData): boolean {
  return data.type === "Batch"
    ? data.params.commands.some(isStructural)
    : data.type === "ImportSpriteSheet" ||
        data.type === "SetTilemap" ||
        data.type === "SetTile" ||
        data.type === "StampTiles" ||
        isStructuralColorCommand(data) ||
        isStructureCommand(data);
}

/** Internal prepare/commit split lets History retain successfully before any live mutation. */
export function prepareCommand(
  project: Project,
  data: CommandData,
): { working: Project; patch: Patch } {
  const structural = isStructural(data);
  const working = structural ? cloneProject(project) : projectSchema.parse(project);
  const copied = new Set<PixelBuffer["data"]>();
  const touched = new Map<string, { target: CelTarget; indices: Set<number> }>();
  let mappedWork = 0;
  const reserve = (work: number) => {
    mappedWork += work;
    if (!Number.isSafeInteger(mappedWork) || mappedWork > MAX_MAPPED_WORK)
      throw new RangeError("Command exceeds 16777216 mapped sample visits");
  };
  const run = (command: CommandData): void => {
    if (command.type === "Batch") {
      for (const child of command.params.commands) run(child);
      return;
    }
    if (command.type === "ImportSpriteSheet") {
      applyImportSpriteSheet(working, command);
      return;
    }
    if (
      command.type === "SetTilemap" ||
      command.type === "SetTile" ||
      command.type === "StampTiles"
    ) {
      applyTilemapCommand(working, command);
      return;
    }
    if (isStructuralColorCommand(command)) {
      applyStructuralColorCommand(working, command);
      return;
    }
    if (isStructureCommand(command)) {
      applyStructureCommand(working, command);
      return;
    }
    if (!structural) detachTarget(working, command.params.target, copied);
    const resolved = resolveTarget(working, command.params.target);
    const { sprite, buffer, target } = resolved;
    const palette = working.palettes.find((candidate) => candidate.id === sprite.paletteId);
    const validateColor = (color: PixelColor) => {
      if (
        typeof color === "number"
          ? buffer.colorMode !== "indexed" || !palette || color >= palette.colors.length
          : buffer.colorMode !== "rgba"
      )
        throw new Error("Color does not match target mode or palette");
    };
    const sourceBuffer = (source: PixelBuffer) => {
      if (source.colorMode !== buffer.colorMode)
        throw new Error("Source buffer mode does not match");
      if (source.colorMode === "indexed") for (const color of source.data) validateColor(color);
      return source;
    };
    let changed: Set<number>;
    if (command.type === "ReplaceColor" || command.type === "AdjustColors") {
      if (!palette) throw new Error("Target palette does not exist");
      changed = applyPixelColorCommand(command, resolved, palette, validateColor);
    } else if (command.type === "Transform") changed = transformCommand(command, resolved);
    else if (hasDrawingContext(command.params.context))
      changed = drawWithContext(command, resolved, validateColor, sourceBuffer, reserve);
    else
      switch (command.type) {
        case "SetPixels": {
          changed = new Set();
          for (const pixel of command.params.pixels) {
            validateColor(pixel.color);
            for (const index of setPixel(buffer, pixel.x, pixel.y, pixel.color)) changed.add(index);
          }
          break;
        }
        case "DrawLine": {
          const { from, to, color, options } = command.params;
          validateColor(color);
          const brush = options?.brush;
          changed = line(buffer, from, to, color, {
            mask: options?.mask,
            brush:
              brush?.kind === "custom"
                ? { kind: "custom", buffer: sourceBuffer(decodeBuffer(brush.buffer)) }
                : brush,
          });
          break;
        }
        case "DrawRect":
        case "DrawEllipse": {
          const { rect, color, options } = command.params;
          validateColor(color);
          changed = (command.type === "DrawRect" ? rectangle : ellipse)(
            buffer,
            rect,
            color,
            options,
          );
          break;
        }
        case "FloodFill": {
          const { seed, color, options } = command.params;
          validateColor(color);
          changed = floodFill(buffer, seed, color, options);
          break;
        }
        case "ClearRegion":
          changed = fillRect(
            buffer,
            command.params.rect,
            buffer.colorMode === "indexed" ? 0 : { r: 0, g: 0, b: 0, a: 0 },
            command.params.mask,
          );
          break;
        case "PasteBuffer": {
          const { buffer: source, x, y, options } = command.params;
          changed = blit(buffer, sourceBuffer(decodeBuffer(source)), x, y, options);
          break;
        }
      }
    const key = targetKey(target);
    let changes = touched.get(key);
    if (!changes) {
      changes = { target, indices: new Set() };
      touched.set(key, changes);
    }
    for (const index of changed) changes.indices.add(index);
  };
  run(data);
  projectSchema.parse(working);
  if (structural) {
    const patch = rootPatch(project, working);
    return { working, patch };
  }
  const patch: Patch = { version: 1, projectId: project.id, changes: [] };
  for (const { target, indices } of touched.values()) {
    const before = resolveTarget(project, target).buffer;
    const after = resolveTarget(working, target).buffer;
    const pixels: PixelChange["pixels"] = [];
    for (const index of [...indices].sort((a, b) => a - b)) {
      const old = read(before, index);
      const current = read(after, index);
      if (!equal(old, current)) pixels.push({ index, before: old, after: current });
    }
    if (pixels.length)
      patch.changes.push({
        kind: "pixels",
        target,
        colorMode: before.colorMode,
        width: before.width,
        height: before.height,
        pixels,
      });
  }
  // Generated patches retain the same public schema/JSON work guards as replayed patches.
  return { working, patch: copyPatch(patch) };
}

function applyCommand(project: Project, data: CommandData): Patch {
  const { working, patch } = prepareCommand(project, data);
  if (patch.changes.length) {
    if (patch.changes.some((change) => change.kind === "value")) applyPatch(project, patch);
    else commitPixels(project, patch, working);
  }
  return patch;
}

export function createCommand(input: unknown): Command {
  const data = parseCommand(input);
  freezeJson(data as unknown as JsonValue);
  const command: Command = Object.freeze({
    ...data,
    apply: (project: Project) => applyCommand(project, data),
  });
  dataByCommand.set(command, data);
  return command;
}

export function serializeCommand(input: unknown): string {
  return JSON.stringify(commandData(input));
}
export function deserializeCommand(json: string): Command {
  if (typeof json !== "string") throw new TypeError("Expected a command JSON string");
  return createCommand(JSON.parse(json));
}

export const registry: Readonly<Record<CommandType, (params: unknown) => Command>> = Object.freeze({
  SetTilemap: (params: unknown) => createCommand({ type: "SetTilemap", params }),
  StampTiles: (params: unknown) => createCommand({ type: "StampTiles", params }),
  SetTile: (params: unknown) => createCommand({ type: "SetTile", params }),
  SetSpriteProperties: (params: unknown) => createCommand({ type: "SetSpriteProperties", params }),
  ImportSpriteSheet: (params: unknown) => createCommand({ type: "ImportSpriteSheet", params }),
  SetPixels: (params: unknown) => createCommand({ type: "SetPixels", params }),
  DrawLine: (params: unknown) => createCommand({ type: "DrawLine", params }),
  DrawRect: (params: unknown) => createCommand({ type: "DrawRect", params }),
  DrawEllipse: (params: unknown) => createCommand({ type: "DrawEllipse", params }),
  FloodFill: (params: unknown) => createCommand({ type: "FloodFill", params }),
  ClearRegion: (params: unknown) => createCommand({ type: "ClearRegion", params }),
  PasteBuffer: (params: unknown) => createCommand({ type: "PasteBuffer", params }),
  Transform: (params: unknown) => createCommand({ type: "Transform", params }),
  EditPalette: (params: unknown) => createCommand({ type: "EditPalette", params }),
  SetPalette: (params: unknown) => createCommand({ type: "SetPalette", params }),
  ConvertColorMode: (params: unknown) => createCommand({ type: "ConvertColorMode", params }),
  RemapPalette: (params: unknown) => createCommand({ type: "RemapPalette", params }),
  ReplaceColor: (params: unknown) => createCommand({ type: "ReplaceColor", params }),
  AdjustColors: (params: unknown) => createCommand({ type: "AdjustColors", params }),
  Batch: (params: unknown) => createCommand({ type: "Batch", params }),
  AddLayer: (params: unknown) => createCommand({ type: "AddLayer", params }),
  AddSprite: (params: unknown) => createCommand({ type: "AddSprite", params }),
  RemoveLayer: (params: unknown) => createCommand({ type: "RemoveLayer", params }),
  DuplicateLayer: (params: unknown) => createCommand({ type: "DuplicateLayer", params }),
  RenameLayer: (params: unknown) => createCommand({ type: "RenameLayer", params }),
  ReorderLayer: (params: unknown) => createCommand({ type: "ReorderLayer", params }),
  SetLayerProperties: (params: unknown) => createCommand({ type: "SetLayerProperties", params }),
  AddFrame: (params: unknown) => createCommand({ type: "AddFrame", params }),
  RemoveFrame: (params: unknown) => createCommand({ type: "RemoveFrame", params }),
  DuplicateFrame: (params: unknown) => createCommand({ type: "DuplicateFrame", params }),
  MoveFrame: (params: unknown) => createCommand({ type: "MoveFrame", params }),
  SetFrameDuration: (params: unknown) => createCommand({ type: "SetFrameDuration", params }),
  CreateTag: (params: unknown) => createCommand({ type: "CreateTag", params }),
  EditTag: (params: unknown) => createCommand({ type: "EditTag", params }),
  DeleteTag: (params: unknown) => createCommand({ type: "DeleteTag", params }),
  SetCel: (params: unknown) => createCommand({ type: "SetCel", params }),
  DeleteCel: (params: unknown) => createCommand({ type: "DeleteCel", params }),
  LinkCel: (params: unknown) => createCommand({ type: "LinkCel", params }),
  UnlinkCel: (params: unknown) => createCommand({ type: "UnlinkCel", params }),
  MoveCel: (params: unknown) => createCommand({ type: "MoveCel", params }),
  MergeDown: (params: unknown) => createCommand({ type: "MergeDown", params }),
  Flatten: (params: unknown) => createCommand({ type: "Flatten", params }),
  TrimSprite: (params: unknown) => createCommand({ type: "TrimSprite", params }),
  ResizeCanvas: (params: unknown) => createCommand({ type: "ResizeCanvas", params }),
  ScaleSprite: (params: unknown) => createCommand({ type: "ScaleSprite", params }),
  AddReference: (params: unknown) => createCommand({ type: "AddReference", params }),
  RemoveReference: (params: unknown) => createCommand({ type: "RemoveReference", params }),
  SetReferenceTransform: (params: unknown) =>
    createCommand({ type: "SetReferenceTransform", params }),
  SetReferenceOpacity: (params: unknown) => createCommand({ type: "SetReferenceOpacity", params }),
  SetReferenceVisibility: (params: unknown) =>
    createCommand({ type: "SetReferenceVisibility", params }),
  LockReference: (params: unknown) => createCommand({ type: "LockReference", params }),
  ReorderReferences: (params: unknown) => createCommand({ type: "ReorderReferences", params }),
  ReplaceReferenceAsset: (params: unknown) =>
    createCommand({ type: "ReplaceReferenceAsset", params }),
});
