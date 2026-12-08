import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { z } from "zod";
import type { RasterImage } from "../formats/png.js";
import { idSchema, nameSchema } from "./identity.js";

export const DEFAULT_REFERENCE_ASSET_BYTES = 16 * 1024 * 1024;
export const MAX_REFERENCE_ASSET_BYTES = 64 * 1024 * 1024;
export const MAX_REFERENCE_ASSET_TOTAL_BYTES = 64 * 1024 * 1024;
export const MAX_REFERENCE_ASSETS = 64;

export const referenceMimeSchema = z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]);
export const referenceAssetIdSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, "Reference asset ID must be a lowercase SHA-256 hex digest");
export const referenceAssetSchema = z.strictObject({
  mime: referenceMimeSchema,
  bytes: z
    .custom<Uint8Array>(
      (value) => value instanceof Uint8Array && value.buffer instanceof ArrayBuffer,
      "Expected non-shared Uint8Array reference asset bytes",
    )
    .refine(
      (bytes) => bytes.byteLength > 0 && bytes.byteLength <= MAX_REFERENCE_ASSET_BYTES,
      "Reference asset bytes must be between 1 byte and 64 MiB",
    ),
});
export type ReferenceAsset = z.infer<typeof referenceAssetSchema>;
export type ReferenceImageDecoder = (bytes: Uint8Array) => RasterImage;

const sourceSide = z.number().int().min(1).max(16384);
const sourceInfoSchema = z
  .strictObject({
    width: sourceSide,
    height: sourceSide,
    mime: referenceMimeSchema,
    hash: referenceAssetIdSchema,
  })
  .refine(
    ({ width, height }) => width * height <= 16_777_216,
    "Reference source exceeds raster bounds",
  );

export const refImageSchema = z
  .strictObject({
    id: idSchema,
    name: nameSchema,
    assetId: referenceAssetIdSchema,
    x: z.number().int(),
    y: z.number().int(),
    scale: z.number().positive().max(2048),
    rotation: z.literal([0, 90, 180, 270]),
    flipH: z.boolean(),
    flipV: z.boolean(),
    opacity: z.number().int().min(0).max(100),
    placement: z.enum(["below", "above", "side"]),
    locked: z.boolean(),
    visible: z.boolean(),
    tintMode: z.enum(["none", "grayscale", "posterize"]).optional(),
    sourceInfo: sourceInfoSchema,
  })
  .refine((reference) => reference.sourceInfo.hash === reference.assetId, {
    path: ["sourceInfo", "hash"],
    message: "Reference source hash must match its asset ID",
  });
export type RefImage = z.infer<typeof refImageSchema>;

export function referenceAssetRecordSchema<T extends z.ZodType>(
  assetSchema: T,
  byteLength: (asset: z.output<T>) => number,
) {
  return z
    .preprocess(
      (input, ctx) => {
        if (input === null || typeof input !== "object") return input;
        if (Object.hasOwn(input, "__proto__")) {
          ctx.addIssue({
            code: "custom",
            message: "Invalid reference asset ID",
            path: ["__proto__"],
          });
          return z.NEVER;
        }
        if (Object.keys(input).length > MAX_REFERENCE_ASSETS) {
          ctx.addIssue({
            code: "custom",
            message: `Reference store exceeds ${MAX_REFERENCE_ASSETS} assets`,
          });
          return z.NEVER;
        }
        return input;
      },
      z.record(referenceAssetIdSchema, assetSchema),
    )
    .superRefine((assets, ctx) => {
      let bytes = 0;
      for (const asset of Object.values(assets)) bytes += byteLength(asset);
      if (bytes > MAX_REFERENCE_ASSET_TOTAL_BYTES)
        ctx.addIssue({ code: "custom", message: "Aggregate reference asset bytes exceed 64 MiB" });
    });
}

export function referenceHash(bytes: Uint8Array): string {
  return bytesToHex(sha256(bytes));
}

export function assertReferenceHash(assetId: string, bytes: Uint8Array): void {
  if (referenceHash(bytes) !== assetId)
    throw new Error(`Reference asset hash mismatch: ${assetId}`);
}

export function createReferenceAsset(
  bytes: Uint8Array,
  mime: string,
  maxBytes = DEFAULT_REFERENCE_ASSET_BYTES,
): { assetId: string; asset: ReferenceAsset } {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_REFERENCE_ASSET_BYTES)
    throw new RangeError("Reference asset byte limit must be an integer between 1 byte and 64 MiB");
  const parsed = referenceAssetSchema.parse({ bytes, mime });
  if (parsed.bytes.byteLength > maxBytes)
    throw new RangeError(`Reference asset exceeds the ${maxBytes}-byte limit`);
  const owned = new Uint8Array(parsed.bytes);
  return { assetId: referenceHash(owned), asset: { mime: parsed.mime, bytes: owned } };
}
