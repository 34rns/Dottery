import { strToU8 } from "fflate";
import { z } from "zod";
import { decodeBase64, encodeBase64, validateBase64 } from "./base64.js";
import {
  assertReferenceHash,
  MAX_REFERENCE_ASSET_BYTES,
  type ReferenceAsset,
  referenceAssetRecordSchema,
  referenceHash,
  referenceMimeSchema,
} from "./reference.js";
import {
  type Cel,
  celFields,
  celKey,
  celLinkSchema,
  colorModeSchema,
  dimensionSchema,
  MAX_BUFFER_BYTES,
  MAX_TILEMAP_TILES,
  type PixelBuffer,
  type Project,
  projectBaseSchema,
  projectSchema,
  SCHEMA_VERSION,
  spriteBaseSchema,
  type Tilemap,
  tilemapFields,
  tilemapSchema,
  validateTilemapLayout,
  validateTilemapTotals,
} from "./schemas.js";

const snapshotBufferSchema = z.strictObject({
  colorMode: colorModeSchema,
  width: dimensionSchema,
  height: dimensionSchema,
  encoding: z.literal("base64"),
  data: z.string().max(Math.ceil(MAX_BUFFER_BYTES / 3) * 4),
});
const snapshotCelSchema = z.union([
  z.strictObject({ ...celFields, buffer: snapshotBufferSchema }),
  z.strictObject({ ...celFields, linkedTo: celLinkSchema }),
]);
export const serializedTilemapSchema = z
  .strictObject({
    ...tilemapFields,
    tiles: z.array(snapshotBufferSchema).max(MAX_TILEMAP_TILES),
  })
  .superRefine((map, ctx) => {
    validateTilemapLayout(map, ctx);
    for (const tile of map.tiles) {
      try {
        validateBase64(tile.data, tile.width * tile.height * (tile.colorMode === "rgba" ? 4 : 1));
      } catch {
        ctx.addIssue({ code: "custom", message: "Invalid tile payload bytes" });
      }
    }
  });
export type SerializedTilemap = z.infer<typeof serializedTilemapSchema>;
export function serializeTilemap(map: Tilemap): SerializedTilemap {
  tilemapSchema.parse(map);
  return serializedTilemapSchema.parse({
    ...map,
    tiles: map.tiles.map((tile) => ({
      ...tile,
      encoding: "base64",
      data: encodeBase64(tile.data),
    })),
  });
}
export function deserializeTilemap(input: SerializedTilemap): Tilemap {
  const map = serializedTilemapSchema.parse(input);
  return {
    ...map,
    tiles: map.tiles.map((tile): PixelBuffer => {
      const data = decodeBase64(
        tile.data,
        tile.width * tile.height * (tile.colorMode === "rgba" ? 4 : 1),
      );
      return tile.colorMode === "rgba"
        ? {
            colorMode: "rgba",
            width: tile.width,
            height: tile.height,
            data: new Uint8ClampedArray(data),
          }
        : { colorMode: "indexed", width: tile.width, height: tile.height, data };
    }),
  };
}

function assetByteLength(data: string): number {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return (data.length / 4) * 3 - padding;
}

export const serializedReferenceAssetSchema = z
  .strictObject({
    mime: referenceMimeSchema,
    encoding: z.literal("base64"),
    data: z.string(),
  })
  .refine(({ data }) => {
    const length = assetByteLength(data);
    return Number.isInteger(length) && length > 0 && length <= MAX_REFERENCE_ASSET_BYTES;
  }, "Reference asset base64 length is invalid or exceeds 64 MiB");
export type SerializedReferenceAsset = z.infer<typeof serializedReferenceAssetSchema>;

export function deserializeReferenceAsset(
  assetId: string,
  { mime, data }: SerializedReferenceAsset,
  maxBytes = MAX_REFERENCE_ASSET_BYTES,
): ReferenceAsset {
  const length = assetByteLength(data);
  if (length > maxBytes) throw new RangeError("Reference asset exceeds the per-asset byte limit");
  const bytes = decodeBase64(data, length, maxBytes);
  assertReferenceHash(assetId, bytes);
  return { mime, bytes };
}

const snapshotSpriteSchema = spriteBaseSchema.extend({
  cels: z.array(snapshotCelSchema),
  tilemaps: z.array(serializedTilemapSchema).max(4096).optional(),
});
export const projectSnapshotSchema = projectBaseSchema
  .extend({
    sprites: z.array(snapshotSpriteSchema),
    assets: referenceAssetRecordSchema(serializedReferenceAssetSchema, (asset) =>
      assetByteLength(asset.data),
    ).optional(),
  })
  .superRefine((snapshot, ctx) => validateTilemapTotals(snapshot.sprites, ctx));
export type ProjectSnapshot = z.infer<typeof projectSnapshotSchema>;

const legacyProjectSnapshotSchema = projectBaseSchema
  .omit({ artBrief: true, styleBibles: true, audit: true })
  .extend({
    schemaVersion: z.literal(1),
    sprites: z.array(snapshotSpriteSchema.omit({ references: true, styleBibleId: true })),
  })
  .superRefine((snapshot, ctx) => validateTilemapTotals(snapshot.sprites, ctx));

function parseSnapshot(input: unknown): ProjectSnapshot {
  if (input && typeof input === "object" && "schemaVersion" in input && input.schemaVersion === 1)
    return { ...legacyProjectSnapshotSchema.parse(input), schemaVersion: SCHEMA_VERSION };
  return projectSnapshotSchema.parse(input);
}

export function serializeProject(project: Project): string {
  const { assets, ...parsed } = projectSchema.parse(project);
  const snapshot: ProjectSnapshot = {
    ...parsed,
    sprites: parsed.sprites.map((sprite) => ({
      ...sprite,
      tilemaps: sprite.tilemaps?.map(serializeTilemap),
      cels: sprite.cels.map((cel) => {
        const fields = { layerId: cel.layerId, frameIndex: cel.frameIndex, x: cel.x, y: cel.y };
        return cel.linkedTo
          ? { ...fields, linkedTo: cel.linkedTo }
          : {
              ...fields,
              buffer: {
                ...cel.buffer,
                encoding: "base64" as const,
                data: encodeBase64(cel.buffer.data),
              },
            };
      }),
    })),
    assets:
      assets &&
      Object.fromEntries(
        Object.entries(assets)
          .sort(([left], [right]) => (left < right ? -1 : 1))
          .map(([id, { mime, bytes }]) => {
            assertReferenceHash(id, bytes);
            return [id, { mime, encoding: "base64" as const, data: encodeBase64(bytes) }];
          }),
      ),
  };
  return JSON.stringify(snapshot);
}

export function auditBaselineHash(project: Project): string {
  return referenceHash(strToU8(serializeProject({ ...project, audit: undefined })));
}

export function deserializeProject(text: string): Project {
  const { assets, ...snapshot } = parseSnapshot(JSON.parse(text));
  const decodedAssets =
    assets &&
    Object.fromEntries(
      Object.entries(assets).map(([id, asset]) => [id, deserializeReferenceAsset(id, asset)]),
    );
  const sprites = snapshot.sprites.map((sprite) => {
    const owners = new Map<string, Cel>();
    for (const cel of sprite.cels) {
      if (!("buffer" in cel)) continue;
      const { buffer } = cel;
      const bytes = decodeBase64(
        buffer.data,
        buffer.width * buffer.height * (buffer.colorMode === "rgba" ? 4 : 1),
      );
      const runtimeBuffer: PixelBuffer =
        buffer.colorMode === "rgba"
          ? {
              colorMode: "rgba",
              width: buffer.width,
              height: buffer.height,
              data: new Uint8ClampedArray(bytes),
            }
          : { colorMode: "indexed", width: buffer.width, height: buffer.height, data: bytes };
      owners.set(celKey(cel), {
        layerId: cel.layerId,
        frameIndex: cel.frameIndex,
        x: cel.x,
        y: cel.y,
        buffer: runtimeBuffer,
      });
    }
    const cels = sprite.cels.map((cel): Cel => {
      const owner = owners.get(celKey("linkedTo" in cel ? cel.linkedTo : cel));
      if (!owner) throw new Error("Snapshot cel references a missing owning cel");
      return "linkedTo" in cel ? { ...cel, buffer: owner.buffer } : { ...owner };
    });
    return {
      ...sprite,
      cels,
      ...(sprite.tilemaps ? { tilemaps: sprite.tilemaps.map(deserializeTilemap) } : {}),
    };
  });
  return projectSchema.parse({
    ...snapshot,
    sprites,
    ...(decodedAssets && { assets: decodedAssets }),
  });
}
