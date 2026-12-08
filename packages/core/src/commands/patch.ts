import { z } from "zod";
import { getLayerVersion, touchLayer } from "../compositor/versions.js";
import { referenceAssetIdSchema } from "../model/reference.js";
import {
  type Cel,
  celKey,
  type Project,
  projectSchema,
  type Sprite,
  type Tilemap,
} from "../model/schemas.js";
import { deserializeProject, serializeProject } from "../model/serialization.js";
import { equal, type PixelColor, read, write } from "../raster/internal.js";
import { copyJson, equalJson, isUnsafeKey, type JsonValue } from "./json.js";
import { type CelTarget, colorSchema, targetSchema } from "./schemas.js";
import { detachTarget } from "./staging.js";
import { isLocked, resolveTarget, targetKey } from "./target.js";

export interface PixelChange {
  kind: "pixels";
  target: CelTarget;
  colorMode: "rgba" | "indexed";
  width: number;
  height: number;
  pixels: { index: number; before: PixelColor; after: PixelColor }[];
}
export interface ValueChange {
  kind: "value";
  /** A SHA-256 key under `assets` uses null for an absent entry. */
  path: (string | number)[];
  before: JsonValue;
  after: JsonValue;
}
export interface Patch {
  version: 1;
  projectId: string;
  changes: (PixelChange | ValueChange)[];
}

const pixelChange = z
  .strictObject({
    kind: z.literal("pixels"),
    target: targetSchema,
    colorMode: z.enum(["rgba", "indexed"]),
    width: z.number().int().min(1).max(2048),
    height: z.number().int().min(1).max(2048),
    pixels: z
      .array(
        z.strictObject({ index: z.number().int().min(0), before: colorSchema, after: colorSchema }),
      )
      .min(1)
      .max(4_194_304),
  })
  .superRefine((change, ctx) => {
    let previous = -1;
    for (const pixel of change.pixels) {
      if (
        pixel.index <= previous ||
        pixel.index >= change.width * change.height ||
        equal(pixel.before, pixel.after) ||
        (typeof pixel.before === "number") !== (change.colorMode === "indexed") ||
        (typeof pixel.after === "number") !== (change.colorMode === "indexed")
      ) {
        ctx.addIssue({
          code: "custom",
          message: "Pixels must be sorted unique net changes matching mode and dimensions",
        });
        break;
      }
      previous = pixel.index;
    }
  });
const valueChange = z.strictObject({
  kind: z.literal("value"),
  path: z
    .array(z.union([z.string().refine((key) => !isUnsafeKey(key)), z.number().int().min(0)]))
    .max(32),
  before: z.unknown(),
  after: z.unknown(),
});
const patchSchema = z.strictObject({
  version: z.literal(1),
  projectId: z.string().min(1).max(128),
  changes: z.array(z.discriminatedUnion("kind", [pixelChange, valueChange])).max(65536),
});

export function copyPatch(input: unknown): Patch {
  return patchSchema.parse(copyJson(input)) as Patch;
}

export function invertPatch(input: unknown): Patch {
  const patch = copyPatch(input);
  patch.changes.reverse();
  for (const change of patch.changes) {
    if (change.kind === "value") [change.before, change.after] = [change.after, change.before];
    else
      for (const pixel of change.pixels) [pixel.before, pixel.after] = [pixel.after, pixel.before];
  }
  return patch;
}

function referenceListChanges(before: JsonValue, after: JsonValue): ValueChange[] | undefined {
  if (!Array.isArray(before) || !Array.isArray(after) || before.length !== after.length)
    return undefined;
  const changes: ValueChange[] = [];
  for (let index = 0; index < before.length; index++) {
    const { references: previous = null, ...oldArt } = before[index] as Record<string, JsonValue>;
    const { references: next = null, ...newArt } = after[index] as Record<string, JsonValue>;
    if (!equalJson(oldArt, newArt)) return undefined;
    if (!equalJson(previous, next))
      changes.push({
        kind: "value",
        path: ["sprites", index, "references"],
        before: previous,
        after: next,
      });
  }
  return changes;
}

/** Structural commands/transactions retain only their net, canonical snapshot endpoints. */
export function rootPatch(before: Project, after: Project): Patch {
  if (before.id !== after.id) throw new Error("Cannot patch different projects");
  const oldValue = copyJson(JSON.parse(serializeProject(before))) as Record<string, JsonValue>;
  const newValue = copyJson(JSON.parse(serializeProject(after))) as Record<string, JsonValue>;
  const changes: ValueChange[] = [];
  const oldAssets = oldValue.assets as Record<string, JsonValue> | undefined;
  const newAssets = newValue.assets as Record<string, JsonValue> | undefined;
  if (oldAssets || newAssets) {
    for (const [key, value] of Object.entries(oldValue)) {
      const next = newValue[key];
      if (key === "assets" || next === undefined || equalJson(value, next)) continue;
      const compact = key === "sprites" ? referenceListChanges(value, next) : undefined;
      if (compact) changes.push(...compact);
      else changes.push({ kind: "value", path: [key], before: value, after: next });
    }
    if (oldAssets && newAssets) {
      const assetIds = new Set([...Object.keys(oldAssets), ...Object.keys(newAssets)]);
      for (const id of [...assetIds].sort()) {
        const previous = oldAssets[id] ?? null;
        const next = newAssets[id] ?? null;
        if (!equalJson(previous, next))
          changes.push({ kind: "value", path: ["assets", id], before: previous, after: next });
      }
    } else {
      changes.push({
        kind: "value",
        path: ["assets"],
        before: oldAssets ?? null,
        after: newAssets ?? null,
      });
    }
  } else if (!equalJson(oldValue, newValue)) {
    changes.push({ kind: "value", path: [], before: oldValue, after: newValue });
  }
  return { version: 1, projectId: before.id, changes };
}

function stagePixels(project: Project, change: PixelChange): void {
  const resolved = resolveTarget(project, change.target);
  const { buffer } = resolved;
  if (
    targetKey(resolved.target) !== targetKey(change.target) ||
    buffer.width !== change.width ||
    buffer.height !== change.height ||
    buffer.colorMode !== change.colorMode
  )
    throw new Error("Pixel patch requires a matching canonical owner and buffer");
  const changed = new Set<number>();
  for (const pixel of change.pixels) {
    if (!equal(read(buffer, pixel.index), pixel.before))
      throw new Error("Pixel patch old-value conflict");
    write(buffer, pixel.index, pixel.after, changed);
  }
}

function replaceValue(snapshot: JsonValue, change: ValueChange): JsonValue {
  if (change.path.length === 0) {
    if (!equalJson(snapshot, change.before)) throw new Error("Value patch old-value conflict");
    return copyJson(change.after);
  }
  let current = snapshot;
  for (const [index, key] of change.path.entries()) {
    if (
      current === null ||
      typeof current !== "object" ||
      (Array.isArray(current) ? typeof key !== "number" : typeof key !== "string")
    )
      throw new Error("Value path must reference an existing own JSON member");
    const container = current as Record<string | number, JsonValue>;
    const optionalReferenceField =
      (index === 0 && change.path.length === 1 && key === "assets") ||
      (index === 1 &&
        change.path.length === 2 &&
        change.path[0] === "assets" &&
        referenceAssetIdSchema.safeParse(key).success) ||
      (index === 2 &&
        change.path.length === 3 &&
        change.path[0] === "sprites" &&
        typeof change.path[1] === "number" &&
        key === "references");
    const present = Object.hasOwn(container, key);
    if (!present && !optionalReferenceField)
      throw new Error("Value path must reference an existing own JSON member");
    const value = present ? (container[key] as JsonValue) : null;
    if (index === change.path.length - 1) {
      if (!equalJson(value, change.before)) throw new Error("Value patch old-value conflict");
      if (optionalReferenceField && change.after === null) delete container[key];
      else container[key] = copyJson(change.after);
    } else current = value;
  }
  return snapshot;
}

function sameCel(a: Cel, b: Cel): boolean {
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.layerId === b.layerId &&
    a.frameIndex === b.frameIndex &&
    a.linkedTo?.layerId === b.linkedTo?.layerId &&
    a.linkedTo?.frameIndex === b.linkedTo?.frameIndex &&
    a.buffer.colorMode === b.buffer.colorMode &&
    a.buffer.width === b.buffer.width &&
    a.buffer.height === b.buffer.height &&
    a.buffer.data.every((value, index) => value === b.buffer.data[index])
  );
}

/** Existing locks protect cel content even when a structural patch also removes a lock. */
function checkStructuralLocks(before: Project, after: Project): void {
  for (const sprite of before.sprites) {
    const locked = new Set(
      sprite.layers.filter((layer) => isLocked(sprite, layer.id)).map((layer) => layer.id),
    );
    if (locked.size === 0) continue;
    const next = after.sprites.find((candidate) => candidate.id === sprite.id);
    const oldPalette = before.palettes.find((palette) => palette.id === sprite.paletteId);
    const nextPalette = after.palettes.find((palette) => palette.id === next?.paletteId);
    const changedColors = new Set<number>();
    if (sprite.colorMode === "indexed" && next?.colorMode === "indexed") {
      for (const [index, color] of (oldPalette?.colors ?? []).entries()) {
        const replacement = nextPalette?.colors[index];
        // Index zero expands to canonical transparent black at either endpoint.
        if (index !== 0 && (!replacement || !equal(color, replacement))) changedColors.add(index);
      }
    }
    const protectedLayer = (graph: Sprite, id: string): boolean => {
      let current: string | undefined = id;
      while (current !== undefined) {
        if (locked.has(current)) return true;
        current = graph.layers.find((layer) => layer.id === current)?.parentId;
      }
      return false;
    };
    const protectedCel = (graph: Sprite, cel: Cel) =>
      protectedLayer(graph, cel.layerId) ||
      (cel.linkedTo !== undefined && protectedLayer(graph, cel.linkedTo.layerId));
    const oldMaps = new Map(sprite.tilemaps?.map((map) => [map.layerId, map]));
    const nextMaps = new Map(next?.tilemaps?.map((map) => [map.layerId, map]));
    const sameMap = (a: Tilemap, b: Tilemap) =>
      a.tileWidth === b.tileWidth &&
      a.tileHeight === b.tileHeight &&
      a.columns === b.columns &&
      a.rows === b.rows &&
      a.tiles.length === b.tiles.length &&
      a.cells.length === b.cells.length &&
      a.cells.every((ref, index) => {
        const other = b.cells[index];
        return ref === null
          ? other === null
          : !!other &&
              ref.tileIndex === other.tileIndex &&
              ref.flipX === other.flipX &&
              ref.flipY === other.flipY &&
              ref.rotate90 === other.rotate90;
      }) &&
      a.tiles.every((tile, index) => {
        const other = b.tiles[index];
        return (
          !!other &&
          tile.colorMode === other.colorMode &&
          tile.width === other.width &&
          tile.height === other.height &&
          tile.data.every((byte, offset) => byte === other.data[offset])
        );
      });
    for (const id of new Set([...oldMaps.keys(), ...nextMaps.keys()])) {
      const oldMap = oldMaps.get(id);
      const nextMap = nextMaps.get(id);
      if ((oldMap && protectedLayer(sprite, id)) || (next && nextMap && protectedLayer(next, id))) {
        if (
          !oldMap ||
          !nextMap ||
          !sameMap(oldMap, nextMap) ||
          (changedColors.size > 0 &&
            oldMap.tiles.some((tile) => tile.data.some((index) => changedColors.has(index))))
        )
          throw new Error("Structural patch changes a locked tilemap");
      }
    }
    const oldCels = new Map(sprite.cels.map((cel) => [celKey(cel), cel]));
    const nextCels = new Map(next?.cels.map((cel) => [celKey(cel), cel]));
    for (const key of new Set([...oldCels.keys(), ...nextCels.keys()])) {
      const oldCel = oldCels.get(key);
      const nextCel = nextCels.get(key);
      if (
        (oldCel && protectedCel(sprite, oldCel)) ||
        (next && nextCel && protectedCel(next, nextCel))
      ) {
        if (
          !oldCel ||
          !nextCel ||
          !sameCel(oldCel, nextCel) ||
          (changedColors.size > 0 && oldCel.buffer.data.some((index) => changedColors.has(index)))
        )
          throw new Error("Structural patch changes a locked cel");
      }
    }
  }
}

/** Stages all changes and final validation before mutating the caller's project. */
export function applyPatch(project: Project, input: unknown): void {
  const patch = copyPatch(input);
  if (patch.projectId !== project.id) throw new Error("Patch project ID does not match");
  let working = projectSchema.parse(project);
  const structural = patch.changes.some((change) => change.kind === "value");
  if (structural) {
    let snapshot = copyJson(JSON.parse(serializeProject(working)));
    for (const change of patch.changes) {
      if (change.kind === "value") snapshot = replaceValue(snapshot, change);
      else {
        working = deserializeProject(JSON.stringify(snapshot));
        stagePixels(working, change);
        snapshot = copyJson(JSON.parse(serializeProject(working)));
      }
    }
    working = deserializeProject(JSON.stringify(snapshot));
    if (working.id !== project.id)
      throw new Error("Structural patches cannot change project identity");
    checkStructuralLocks(project, working);
    checkStructuralLocks(working, project);
    const assetDescriptor = Object.getOwnPropertyDescriptor(project, "assets");
    const addingAssets = working.assets !== undefined && assetDescriptor === undefined;
    const removingAssets = working.assets === undefined && assetDescriptor !== undefined;
    if (
      (addingAssets && !Object.isExtensible(project)) ||
      (removingAssets && !assetDescriptor?.configurable)
    )
      throw new Error("Structural patches require an editable reference asset store");
    for (const key of Object.keys(working)) {
      if (key === "assets" && addingAssets) continue;
      const descriptor = Object.getOwnPropertyDescriptor(project, key);
      if (!descriptor || !("value" in descriptor) || !descriptor.writable)
        throw new Error("Structural patches require writable own project members");
    }
    if (addingAssets)
      Object.defineProperty(project, "assets", {
        value: working.assets,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    Object.assign(project, working);
    if (removingAssets) delete project.assets;
  } else {
    const copied = new Set<Uint8Array | Uint8ClampedArray>();
    for (const change of patch.changes)
      if (change.kind === "pixels") {
        detachTarget(working, change.target, copied);
        stagePixels(working, change);
      }
    projectSchema.parse(working);
    commitPixels(project, patch, working);
  }
}

/** Internal only: both endpoints and sequential conflicts were validated by the staging boundary. */
export function commitPixels(project: Project, patch: Patch, working: Project): void {
  const writes = patch.changes.map((change) => {
    if (change.kind !== "pixels") throw new Error("Expected pixel change");
    const resolved = resolveTarget(project, change.target);
    return {
      change,
      sprite: resolved.sprite,
      live: resolved.buffer,
      staged: resolveTarget(working, change.target).buffer,
    };
  });
  const revisions = new Map<Sprite, Set<string>>();
  for (const { sprite, live } of writes) {
    let layers = revisions.get(sprite);
    if (!layers) {
      layers = new Set();
      revisions.set(sprite, layers);
    }
    for (const cel of sprite.cels) if (cel.buffer.data === live.data) layers.add(cel.layerId);
  }
  // Revision overflow must reject before any live byte changes.
  for (const [sprite, layers] of revisions)
    for (const layerId of layers)
      if (getLayerVersion(sprite, layerId) === Number.MAX_SAFE_INTEGER)
        throw new RangeError("Layer revision exceeds safe integer");
  const ignored = new Set<number>();
  for (const { change, live, staged } of writes)
    for (const pixel of change.pixels) write(live, pixel.index, read(staged, pixel.index), ignored);
  for (const [sprite, layers] of revisions)
    for (const layerId of layers) touchLayer(sprite, layerId);
}

/** Coalesce pixel-only command patches, retaining earliest-before and latest-after. */
export function combinePatches(a: Patch, b: Patch): Patch {
  if (a.projectId !== b.projectId) throw new Error("Cannot combine different projects");
  const owners = new Map<string, PixelChange>();
  for (const patch of [a, b])
    for (const change of patch.changes) {
      if (change.kind !== "pixels") throw new Error("Command history requires pixel changes");
      const key = targetKey(change.target);
      let owner = owners.get(key);
      if (!owner) {
        owner = { ...change, target: { ...change.target }, pixels: [] };
        owners.set(key, owner);
      }
      if (
        owner.width !== change.width ||
        owner.height !== change.height ||
        owner.colorMode !== change.colorMode
      )
        throw new Error("Incompatible buffer changes");
      const pixels = new Map(owner.pixels.map((pixel) => [pixel.index, pixel]));
      for (const pixel of change.pixels) {
        const previous = pixels.get(pixel.index);
        if (previous && !equal(previous.after, pixel.before))
          throw new Error("Nonconsecutive pixel history");
        pixels.set(pixel.index, { ...pixel, before: previous?.before ?? pixel.before });
      }
      owner.pixels = [...pixels.values()].sort((x, y) => x.index - y.index);
    }
  return copyPatch({
    version: 1,
    projectId: a.projectId,
    changes: [...owners.values()]
      .map((change) => ({
        ...change,
        pixels: change.pixels.filter((pixel) => !equal(pixel.before, pixel.after)),
      }))
      .filter((change) => change.pixels.length > 0),
  });
}
