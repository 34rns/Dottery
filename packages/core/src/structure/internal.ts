import { cloneBuffer } from "../model/clone.js";
import {
  type Cel,
  type CelLink,
  celKey,
  type Layer,
  type Project,
  type Sprite,
} from "../model/schemas.js";

export function findLayer(sprite: Sprite, id: string): Layer {
  const found = sprite.layers.find((layer) => layer.id === id);
  if (!found) throw new RangeError("Layer does not exist in sprite");
  return found;
}

export function requireIndex(index: number, length: number, insertion = false): void {
  if (!Number.isSafeInteger(index) || index < 0 || index >= length + (insertion ? 1 : 0))
    throw new RangeError("Index outside available range");
}

export function requireTarget(sprite: Sprite, target: CelLink): void {
  if (findLayer(sprite, target.layerId).type !== "image")
    throw new TypeError("Cel requires an image layer");
  requireIndex(target.frameIndex, sprite.frames.length);
}

export function findCel(sprite: Sprite, target: CelLink): Cel {
  requireTarget(sprite, target);
  const found = sprite.cels.find(
    (cel) => cel.layerId === target.layerId && cel.frameIndex === target.frameIndex,
  );
  if (!found) throw new RangeError("Cel does not exist");
  return found;
}

export function requireNewIds(project: Project, ids: readonly string[]): void {
  const taken = new Set([
    project.id,
    ...project.palettes.map((palette) => palette.id),
    ...project.sprites.flatMap((sprite) => [sprite.id, ...sprite.layers.map((layer) => layer.id)]),
  ]);
  for (const id of ids) {
    if (taken.has(id)) throw new RangeError("New layer IDs must be globally unique");
    taken.add(id);
  }
}

export function subtree(sprite: Sprite, id: string): Set<string> {
  findLayer(sprite, id);
  const children = new Map<string, string[]>();
  for (const layer of sprite.layers) {
    if (layer.parentId === undefined) continue;
    const list = children.get(layer.parentId) ?? [];
    list.push(layer.id);
    children.set(layer.parentId, list);
  }
  const ids = new Set<string>();
  const pending = [id];
  while (pending.length) {
    const next = pending.pop();
    if (next === undefined || ids.has(next)) continue;
    ids.add(next);
    pending.push(...(children.get(next) ?? []));
  }
  return ids;
}

/** Promote outside dependents before removing owners; offsets belong to each cel. */
export function removeCels(sprite: Sprite, removed: Set<Cel>): void {
  const survivors = sprite.cels.filter((cel) => !removed.has(cel));
  const removedOwners = new Set([...removed].filter((cel) => !cel.linkedTo).map(celKey));
  const promoted = new Map<string, Cel>();
  for (const cel of survivors) {
    if (!cel.linkedTo) continue;
    const key = celKey(cel.linkedTo);
    if (!removedOwners.has(key)) continue;
    const owner = promoted.get(key);
    if (owner) {
      cel.linkedTo = { layerId: owner.layerId, frameIndex: owner.frameIndex };
      cel.buffer = owner.buffer;
    } else {
      delete cel.linkedTo;
      promoted.set(key, cel);
    }
  }
  sprite.cels = survivors;
}

/** Internal copied owners retain links; references outside the selection become owned copies. */
export function duplicateCels(selected: readonly Cel[], address: (cel: CelLink) => CelLink): Cel[] {
  const keys = new Set(selected.map(celKey));
  guardOutput(
    selected
      .filter((cel) => !cel.linkedTo || !keys.has(celKey(cel.linkedTo)))
      .map((cel) => cel.buffer),
  );
  const copies = new Map<string, Cel>();
  for (const cel of selected)
    copies.set(celKey(cel), { ...cel, ...address(cel), buffer: cel.buffer });
  for (const cel of selected) {
    const copy = copies.get(celKey(cel));
    if (!copy) throw new Error("Missing duplicate cel");
    const internalOwner = cel.linkedTo ? copies.get(celKey(cel.linkedTo)) : undefined;
    if (internalOwner) {
      copy.linkedTo = { layerId: internalOwner.layerId, frameIndex: internalOwner.frameIndex };
    } else {
      delete copy.linkedTo;
      copy.buffer = cloneBuffer(cel.buffer);
    }
  }
  for (const cel of selected) {
    if (!cel.linkedTo) continue;
    const copy = copies.get(celKey(cel));
    const owner = copies.get(celKey(cel.linkedTo));
    if (copy && owner) copy.buffer = owner.buffer;
  }
  return [...copies.values()];
}

export function guardOutput(
  buffers: readonly { width: number; height: number; colorMode: string }[],
): void {
  let pixels = 0;
  let bytes = 0;
  for (const buffer of buffers) {
    pixels += buffer.width * buffer.height;
    bytes += buffer.width * buffer.height * (buffer.colorMode === "rgba" ? 4 : 1);
  }
  if (!Number.isSafeInteger(pixels) || pixels > 16_777_216 || bytes > 64 * 1024 * 1024)
    throw new RangeError("Structural output exceeds pixel/64 MiB work limit");
}
