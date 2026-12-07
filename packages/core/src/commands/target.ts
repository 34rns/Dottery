import type { Cel, PixelBuffer, Project, Sprite } from "../model/schemas.js";
import type { CelTarget } from "./schemas.js";

export function targetKey(target: CelTarget): string {
  return JSON.stringify([target.spriteId, target.layerId, target.frameIndex]);
}

export function isLocked(sprite: Sprite, layerId: string): boolean {
  const seen = new Set<string>();
  let current: string | undefined = layerId;
  while (current !== undefined) {
    if (seen.has(current)) throw new Error("Layer ancestry cycle");
    seen.add(current);
    const layer = sprite.layers.find((candidate) => candidate.id === current);
    if (!layer) throw new Error("Layer does not exist");
    if (layer.locked) return true;
    current = layer.parentId;
  }
  return false;
}

export function resolveTarget(
  project: Project,
  target: CelTarget,
): { target: CelTarget; sprite: Sprite; cel: Cel; addressed: Cel; buffer: PixelBuffer } {
  const sprite = project.sprites.find((candidate) => candidate.id === target.spriteId);
  if (sprite?.layers.find((layer) => layer.id === target.layerId)?.type !== "image")
    throw new Error("Target must reference an existing image layer");
  const selected = sprite.cels.find(
    (cel) => cel.layerId === target.layerId && cel.frameIndex === target.frameIndex,
  );
  if (!selected) throw new Error("Target image cel does not exist");
  const owner = selected.linkedTo
    ? sprite.cels.find(
        (cel) =>
          cel.layerId === selected.linkedTo?.layerId &&
          cel.frameIndex === selected.linkedTo?.frameIndex,
      )
    : selected;
  if (!owner || owner.linkedTo) throw new Error("Target owner does not exist");
  // Linked cels share bytes, so every affected layer must be writable.
  if (
    sprite.cels.some(
      (cel) => cel.buffer.data === owner.buffer.data && isLocked(sprite, cel.layerId),
    )
  )
    throw new Error("Target layer is locked");
  return {
    sprite,
    cel: owner,
    addressed: selected,
    buffer: owner.buffer,
    target: { spriteId: sprite.id, layerId: owner.layerId, frameIndex: owner.frameIndex },
  };
}
