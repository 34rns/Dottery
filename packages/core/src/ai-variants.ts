import { equalJson } from "./commands/json.js";
import type { CommandData, ProjectReplacementCommandData } from "./commands/schemas.js";
import { isLocked } from "./commands/target.js";
import { cloneSprite } from "./model/clone.js";
import { idSchema, nameSchema } from "./model/identity.js";
import type { Project, Sprite } from "./model/schemas.js";
import {
  deserializeProject,
  type ProjectSnapshot,
  serializeProject,
} from "./model/serialization.js";
import { structureParamSchemas } from "./structure/schemas.js";

function usedIds(project: Project): Set<string> {
  const ids = new Set([project.id]);
  for (const { id } of project.palettes) ids.add(id);
  for (const { id } of project.styleBibles ?? []) ids.add(id);
  for (const sprite of project.sprites) {
    ids.add(sprite.id);
    for (const { id } of sprite.layers) ids.add(id);
    for (const { id } of sprite.references ?? []) ids.add(id);
  }
  return ids;
}

function copySprite(source: Sprite, id: string, name: string, ids: Set<string>): Sprite {
  const copy = cloneSprite(source);
  const prefix = id.slice(0, 100);
  let sequence = 0;
  const newId = (kind: string) => {
    let candidate: string;
    do candidate = `${prefix}-${kind}-${++sequence}`;
    while (ids.has(candidate));
    ids.add(candidate);
    return candidate;
  };
  const layers = new Map(copy.layers.map((layer) => [layer.id, newId("layer")]));
  const layerId = (previous: string) => {
    const next = layers.get(previous);
    if (next === undefined) throw new Error("Missing copied layer ID");
    return next;
  };

  copy.id = id;
  copy.name = name;
  for (const layer of copy.layers) {
    layer.id = layerId(layer.id);
    if (layer.parentId !== undefined) layer.parentId = layerId(layer.parentId);
    // New artwork is editable and can be removed by Undo without unlocking its source.
    layer.locked = false;
  }
  for (const cel of copy.cels) {
    cel.layerId = layerId(cel.layerId);
    if (cel.linkedTo) cel.linkedTo.layerId = layerId(cel.linkedTo.layerId);
  }
  for (const map of copy.tilemaps ?? []) map.layerId = layerId(map.layerId);
  for (const reference of copy.references ?? []) reference.id = newId("ref");
  return copy;
}

/** Build a normal persisted sprite addition with independent artwork and reference IDs. */
export function buildVariant(
  project: Project,
  sourceId: string,
  variantId: string,
  name: string,
): CommandData {
  const source = project.sprites.find(({ id }) => id === sourceId);
  if (!source) throw new Error("Source sprite does not exist");
  idSchema.parse(variantId);
  nameSchema.parse(name);
  const ids = usedIds(project);
  if (ids.has(variantId)) throw new Error("Variant ID must be globally unique");
  ids.add(variantId);
  const copy = copySprite(source, variantId, name, ids);
  const snapshot: ProjectSnapshot = JSON.parse(serializeProject({ ...project, sprites: [copy] }));
  const params = structureParamSchemas.AddSprite.parse({ sprite: snapshot.sprites[0] });
  return {
    type: "Batch",
    params: { requireUndo: true, commands: [{ type: "AddSprite", params }] },
  };
}

function promoteVariant(project: Project, sourceId: string, variantId: string): Project {
  const source = project.sprites.find(({ id }) => id === sourceId);
  const variant = project.sprites.find(({ id }) => id === variantId);
  if (!source || !variant) throw new Error("Source or variant sprite does not exist");
  const replacement = copySprite(variant, source.id, source.name, usedIds(project));
  const sprites = project.sprites.map((sprite) => (sprite === source ? replacement : sprite));
  const result = { ...project, sprites };
  if (project.assets && source.references?.length) {
    const unused = new Set(source.references.map(({ assetId }) => assetId));
    for (const sprite of sprites)
      for (const { assetId } of sprite.references ?? []) unused.delete(assetId);
    if (unused.size > 0) {
      result.assets = { ...project.assets };
      for (const id of unused) delete result.assets[id];
      if (Object.keys(result.assets).length === 0) delete result.assets;
    }
  }
  return result;
}

export function assertReplacementLocks(before: Project, after: Project): void {
  const replacements = new Map(after.sprites.map((sprite) => [sprite.id, sprite]));
  for (const sprite of before.sprites) {
    const next = replacements.get(sprite.id);
    const nextLayers = new Map(next?.layers.map((layer) => [layer.id, layer]));
    // Patch1 replay separately guards locked cel bytes, placements, maps, and indexed colors.
    for (const layer of sprite.layers) {
      if (!isLocked(sprite, layer.id)) continue;
      const replacement = nextLayers.get(layer.id);
      if (
        !replacement ||
        !equalJson(JSON.parse(JSON.stringify(layer)), JSON.parse(JSON.stringify(replacement)))
      )
        throw new Error("Project replacement changes a locked layer");
    }
    for (const [index, reference] of (sprite.references ?? []).entries()) {
      if (!reference.locked) continue;
      const replacement = next?.references?.[index];
      if (
        !replacement ||
        !equalJson(JSON.parse(JSON.stringify(reference)), JSON.parse(JSON.stringify(replacement)))
      )
        throw new Error("Project replacement changes a locked reference");
    }
  }
}

/** Internal command stage: History installs the validated result via Patch1. */
export function prepareProjectReplacement(
  before: Project,
  staged: Project,
  command: ProjectReplacementCommandData,
): Project {
  const next =
    command.type === "RestoreProject"
      ? deserializeProject(command.params.snapshot)
      : promoteVariant(staged, command.params.sourceId, command.params.variantId);
  if (next.id !== before.id)
    throw new Error("Snapshot project ID must match the current project ID");
  if (!(command.type === "RestoreProject" && command.params.stageRevert)) {
    assertReplacementLocks(before, next);
    if (staged !== before) assertReplacementLocks(staged, next);
  }
  return next;
}
