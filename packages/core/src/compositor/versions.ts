import { idSchema, type Sprite } from "../model/schemas.js";

const revisions = new WeakMap<Sprite, Map<string, number>>();

export function getLayerVersion(sprite: Sprite, layerId: string): number {
  idSchema.parse(layerId);
  if (!sprite.layers.some((layer) => layer.id === layerId)) {
    throw new RangeError("Layer does not exist in sprite");
  }
  return revisions.get(sprite)?.get(layerId) ?? 0;
}

/** Standalone byte edits must touch every affected layer; commands handle shared cels. */
export function touchLayer(sprite: Sprite, layerId: string): void {
  const version = getLayerVersion(sprite, layerId);
  if (version === Number.MAX_SAFE_INTEGER)
    throw new RangeError("Layer revision exceeds safe integer");
  let layers = revisions.get(sprite);
  if (layers === undefined) {
    layers = new Map();
    revisions.set(sprite, layers);
  }
  layers.set(layerId, version + 1);
}
