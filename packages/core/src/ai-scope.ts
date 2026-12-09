import type { AiScope } from "./ai-review.js";
import { equalJson, type JsonValue } from "./commands/json.js";
import type { Patch, ValueChange } from "./commands/patch.js";
import { resolveTarget } from "./commands/target.js";
import { type Cel, celKey, type Project, type Sprite } from "./model/schemas.js";
import { type ProjectSnapshot, serializeProject } from "./model/serialization.js";

type Bounds = { left: number; top: number; right: number; bottom: number };
type PlacementCheck = (sprite: Sprite, owner: Cel, bounds: Bounds) => void;

function includePixel(bounds: Bounds, width: number, index: number): void {
  const x = index % width;
  const y = Math.floor(index / width);
  bounds.left = Math.min(bounds.left, x);
  bounds.top = Math.min(bounds.top, y);
  bounds.right = Math.max(bounds.right, x);
  bounds.bottom = Math.max(bounds.bottom, y);
}

function rejectStructure(): never {
  throw new Error("AI scope does not allow structural changes while restrictions are active");
}

function withoutCels({ sprites, ...project }: ProjectSnapshot): string {
  return JSON.stringify({ ...project, sprites: sprites.map(({ cels: _, ...sprite }) => sprite) });
}

/** Prove the only structural difference is adding owners to previously empty image cells. */
function checkSparsePaint(
  before: Project,
  after: Project,
  change: ValueChange,
  check: PlacementCheck,
): void {
  const old: ProjectSnapshot = JSON.parse(serializeProject(before));
  const next: ProjectSnapshot = JSON.parse(serializeProject(after));
  const root = change.path.length === 0;
  if (
    change.stageRevert ||
    (!root && (change.path.length !== 1 || change.path[0] !== "sprites")) ||
    !equalJson(change.before, (root ? old : old.sprites) as JsonValue) ||
    !equalJson(change.after, (root ? next : next.sprites) as JsonValue) ||
    withoutCels(old) !== withoutCels(next)
  )
    rejectStructure();

  let additions = 0;
  for (const [index, sprite] of after.sprites.entries()) {
    const oldSprite = before.sprites[index];
    if (!oldSprite) rejectStructure();
    const previousCels = new Map(oldSprite.cels.map((cel) => [celKey(cel), cel]));
    let matched = 0;
    for (const cel of sprite.cels) {
      const previous = previousCels.get(celKey(cel));
      const { buffer } = cel;
      if (previous) {
        if (
          previous !== oldSprite.cels[matched++] ||
          previous.x !== cel.x ||
          previous.y !== cel.y ||
          previous.linkedTo?.layerId !== cel.linkedTo?.layerId ||
          previous.linkedTo?.frameIndex !== cel.linkedTo?.frameIndex ||
          previous.buffer.width !== buffer.width ||
          previous.buffer.height !== buffer.height ||
          previous.buffer.colorMode !== buffer.colorMode
        )
          rejectStructure();
      } else {
        if (cel.linkedTo) rejectStructure();
        additions++;
      }
      if (cel.linkedTo) continue;
      const bounds = { left: buffer.width, top: buffer.height, right: -1, bottom: -1 };
      const stride = buffer.colorMode === "rgba" ? 4 : 1;
      for (let offset = 0; offset < buffer.data.length; offset += stride) {
        for (let channel = 0; channel < stride; channel++) {
          const byte = offset + channel;
          if (buffer.data[byte] === (previous?.buffer.data[byte] ?? 0)) continue;
          includePixel(bounds, buffer.width, offset / stride);
          break;
        }
      }
      if (bounds.right !== -1) check(sprite, cel, bounds);
      else if (!previous) rejectStructure();
    }
    if (matched !== oldSprite.cels.length) rejectStructure();
  }
  if (additions === 0) rejectStructure();
}

/** Check a prepared Patch1 against the current AI scope without applying it. */
export function assertAiScope(
  before: Project,
  patch: Patch,
  scope: AiScope,
  after?: Project,
): void {
  if (patch.version !== 1 || patch.projectId !== before.id)
    throw new Error("AI scope requires a Patch1 for this project");
  if (patch.changes.length === 0) return;
  const { readOnly, allowedLayers, protectedLayers, region } = scope;
  if (readOnly) throw new Error("AI scope is read-only");
  if (allowedLayers === null && protectedLayers.length === 0 && !region) return;

  const allowed = allowedLayers === null ? null : new Set(allowedLayers);
  const protectedIds = new Set(protectedLayers);
  if (region) {
    const sprite = before.sprites.find(({ id }) => id === region.spriteId);
    if (
      !sprite ||
      ![region.x, region.y, region.width, region.height].every(Number.isSafeInteger) ||
      region.x < 0 ||
      region.y < 0 ||
      region.width <= 0 ||
      region.height <= 0 ||
      region.x + region.width > sprite.width ||
      region.y + region.height > sprite.height
    )
      throw new Error("AI scope region must be an integer rectangle inside its sprite");
  }

  const check: PlacementCheck = (sprite, owner, { left, top, right, bottom }) => {
    if (region && sprite.id !== region.spriteId)
      throw new Error("AI pixel change is outside the allowed region");
    const parents = new Map(sprite.layers.map(({ id, parentId }) => [id, parentId]));
    for (const cel of sprite.cels) {
      if (cel.buffer.data !== owner.buffer.data) continue;
      let layerId: string | undefined = cel.layerId;
      while (layerId !== undefined) {
        if (protectedIds.has(layerId)) throw new Error(`Layer ${layerId} is protected by AI scope`);
        layerId = parents.get(layerId);
      }
      if (allowed && !allowed.has(cel.layerId))
        throw new Error(`AI scope does not allow layer ${cel.layerId}`);
      if (
        region &&
        (cel.x + left < region.x ||
          cel.y + top < region.y ||
          cel.x + right >= region.x + region.width ||
          cel.y + bottom >= region.y + region.height)
      )
        throw new Error("AI pixel change is outside the allowed region");
    }
  };

  for (const change of patch.changes) {
    if (change.kind === "value") {
      if (!after || patch.changes.length !== 1) rejectStructure();
      checkSparsePaint(before, after, change, check);
      return;
    }
    const { sprite, buffer, addressed } = resolveTarget(before, change.target);
    const { width, height } = change;
    if (
      addressed.linkedTo ||
      buffer.colorMode !== change.colorMode ||
      buffer.width !== width ||
      buffer.height !== height
    )
      throw new Error("AI scope requires a matching canonical pixel owner");
    const bounds = { left: width, top: height, right: -1, bottom: -1 };
    if (region) {
      // A rectangle contains the exact change set iff it contains its extrema.
      for (const { index } of change.pixels) {
        if (!Number.isSafeInteger(index) || index < 0 || index >= width * height)
          throw new Error("AI scope requires valid pixel indices");
        includePixel(bounds, width, index);
      }
    }
    check(sprite, addressed, bounds);
  }
}
