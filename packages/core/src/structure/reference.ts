import { DEFAULT_REFERENCE_ASSET_BYTES, type RefImage } from "../model/reference.js";
import type { Project, Sprite } from "../model/schemas.js";
import {
  deserializeReferenceAsset,
  type SerializedReferenceAsset,
} from "../model/serialization.js";
import { requireIndex } from "./internal.js";
import type { StructureCommandData } from "./schemas.js";

type ReferenceCommand = Extract<
  StructureCommandData,
  {
    type:
      | "AddReference"
      | "RemoveReference"
      | "SetReferenceTransform"
      | "SetReferenceOpacity"
      | "SetReferenceVisibility"
      | "LockReference"
      | "ReorderReferences"
      | "ReplaceReferenceAsset";
  }
>;

function ensureAsset(
  project: Project,
  { hash, mime, width, height }: RefImage["sourceInfo"],
  supplied: SerializedReferenceAsset | undefined,
): void {
  const existing = project.assets?.[hash];
  if ((existing && existing.mime !== mime) || (supplied && supplied.mime !== mime))
    throw new Error("Reference source MIME must match its asset");
  if (
    project.sprites.some((sprite) =>
      sprite.references?.some(
        (reference) =>
          reference.assetId === hash &&
          (reference.sourceInfo.width !== width || reference.sourceInfo.height !== height),
      ),
    )
  )
    throw new Error("Reference source dimensions must match other uses of the asset");
  if (supplied) {
    // Verify supplied bytes even when their digest is already stored.
    const asset = deserializeReferenceAsset(hash, supplied, DEFAULT_REFERENCE_ASSET_BYTES);
    if (!existing) {
      project.assets ??= {};
      project.assets[hash] = asset;
    }
  } else if (!existing) throw new RangeError("Reference asset does not exist");
}

function releaseAsset(project: Project, assetId: string): void {
  if (
    !project.assets ||
    project.sprites.some((sprite) =>
      sprite.references?.some((reference) => reference.assetId === assetId),
    )
  )
    return;
  delete project.assets[assetId];
  if (Object.keys(project.assets).length === 0) delete project.assets;
}

export function applyReferenceCommand(
  project: Project,
  sprite: Sprite,
  command: ReferenceCommand,
): void {
  if (command.type === "AddReference") {
    const { reference, asset } = command.params;
    ensureAsset(project, reference.sourceInfo, asset);
    sprite.references ??= [];
    sprite.references.push(reference);
    return;
  }

  const references = sprite.references;
  const index =
    references?.findIndex((reference) => reference.id === command.params.referenceId) ?? -1;
  const reference = references?.[index];
  if (!references || !reference) throw new RangeError("Reference does not exist in sprite");
  if (reference.locked && command.type !== "LockReference") throw new Error("Reference is locked");

  switch (command.type) {
    case "RemoveReference":
      references.splice(index, 1);
      if (references.length === 0) delete sprite.references;
      releaseAsset(project, reference.assetId);
      break;
    case "SetReferenceTransform": {
      const { spriteId: _, referenceId: _id, ...transform } = command.params;
      Object.assign(reference, transform);
      break;
    }
    case "SetReferenceOpacity":
      reference.opacity = command.params.opacity;
      break;
    case "SetReferenceVisibility":
      reference.visible = command.params.visible;
      break;
    case "LockReference":
      reference.locked = command.params.locked;
      break;
    case "ReorderReferences":
      requireIndex(command.params.index, references.length);
      references.splice(index, 1);
      references.splice(command.params.index, 0, reference);
      break;
    case "ReplaceReferenceAsset": {
      const { sourceInfo, asset } = command.params;
      const previousAssetId = reference.assetId;
      ensureAsset(project, sourceInfo, asset);
      reference.sourceInfo = sourceInfo;
      reference.assetId = sourceInfo.hash;
      if (previousAssetId !== reference.assetId) releaseAsset(project, previousAssetId);
      break;
    }
  }
}
