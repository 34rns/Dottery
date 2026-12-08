import {
  DEFAULT_REFERENCE_ASSET_BYTES,
  fitReferenceToCanvas,
  generateId,
  type Palette,
  type ReferenceAsset,
  type RefImage,
  type RGBA,
  referenceHash,
} from "@dottery/core";
import type { CommandData } from "@dottery/core/commands";
import { decodePng, type RasterImage } from "@dottery/core/formats";
import { imageSize } from "image-size";

const referenceMimes = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
} as const;

function referenceHeader(bytes: Uint8Array) {
  let header: ReturnType<typeof imageSize>;
  try {
    header = imageSize(bytes);
  } catch {
    throw new Error("Choose a valid PNG, JPEG, WebP or GIF image.");
  }
  const type = header.type;
  const mime = referenceMimes[type as keyof typeof referenceMimes];
  if (!type || !Object.hasOwn(referenceMimes, type) || !mime)
    throw new Error("Choose a PNG, JPEG, WebP or GIF image.");
  const rotated = type === "jpg" && (header.orientation ?? 1) >= 5;
  const width = rotated ? header.height : header.width;
  const height = rotated ? header.width : header.height;
  if (!width || !height || width > 16384 || height > 16384 || width * height > 16_777_216)
    throw new RangeError("Reference image exceeds the supported pixel dimensions.");
  return { width, height, mime };
}

export function decodeReferenceRaster(
  { bytes, mime }: ReferenceAsset,
  expected?: { width: number; height: number },
) {
  if (mime !== "image/png") throw new Error("This editor currently previews PNG references.");
  if (expected) {
    if (bytes.byteLength < 24) throw new Error("Reference PNG header is incomplete.");
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (header.getUint32(16) !== expected.width || header.getUint32(20) !== expected.height)
      throw new Error("Reference dimensions do not match its PNG.");
  }
  return decodePng(bytes);
}

export async function decodeReferenceAssetImage(
  asset: ReferenceAsset,
  expected?: { width: number; height: number },
): Promise<RasterImage> {
  if (asset.mime === "image/png") return decodeReferenceRaster(asset, expected);
  const header = referenceHeader(asset.bytes);
  if (
    header.mime !== asset.mime ||
    (expected && (header.width !== expected.width || header.height !== expected.height))
  )
    throw new Error("Reference metadata does not match the image header.");
  const bitmap = await createImageBitmap(
    new Blob([new Uint8Array(asset.bytes)], { type: asset.mime }),
  );
  try {
    const { width, height } = bitmap;
    if (width !== header.width || height !== header.height)
      throw new Error("Decoded reference dimensions differ from its header.");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    try {
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("This browser cannot preview the reference.");
      context.drawImage(bitmap, 0, 0);
      return { width, height, data: context.getImageData(0, 0, width, height).data };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    bitmap.close();
  }
}

export async function prepareReference(
  blob: Blob,
  fileName: string,
  canvas: { width: number; height: number },
) {
  if (!blob.size || blob.size > DEFAULT_REFERENCE_ASSET_BYTES)
    throw new RangeError("Choose a nonempty reference image up to 16 MiB.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const { mime } = referenceHeader(bytes);
  const image = await decodeReferenceAssetImage({ bytes, mime });
  const { width, height } = image;
  const assetId = referenceHash(bytes);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 16384)
    binary += String.fromCharCode(...bytes.subarray(index, index + 16384));
  const reference: RefImage = {
    ...fitReferenceToCanvas({ width, height }, canvas, "contain"),
    id: generateId(),
    name:
      fileName
        .replace(/\.(png|jpe?g|webp|gif)$/i, "")
        .trim()
        .slice(0, 256) || "Reference",
    assetId,
    sourceInfo: { width, height, hash: assetId, mime },
    rotation: 0,
    flipH: false,
    flipV: false,
    opacity: 50,
    placement: "below",
    locked: false,
    visible: true,
  };
  return { image, reference, asset: { mime, encoding: "base64" as const, data: btoa(binary) } };
}

export function sameClipboardArtwork(copy: RasterImage, incoming: RasterImage): boolean {
  if (copy.width !== incoming.width || copy.height !== incoming.height) return false;
  for (let index = 0; index < copy.data.length; index += 4) {
    const alpha = copy.data[index + 3];
    if (alpha !== incoming.data[index + 3]) return false;
    // System Clipboard encoders may discard RGB beneath fully transparent pixels.
    if (
      alpha &&
      (copy.data[index] !== incoming.data[index] ||
        copy.data[index + 1] !== incoming.data[index + 1] ||
        copy.data[index + 2] !== incoming.data[index + 2])
    )
      return false;
  }
  return true;
}

export function appendReferenceColors(
  palette: Palette,
  swatches: readonly RGBA[],
  indexed = false,
): CommandData | null {
  const colors = [...palette.colors];
  for (const color of swatches)
    if (
      color.a > 0 &&
      !colors.some(
        (entry) =>
          entry.r === color.r && entry.g === color.g && entry.b === color.b && entry.a === color.a,
      )
    )
      colors.push(color);
  if (colors.length > 256)
    throw new Error("The palette does not have room for all reference colors.");
  return colors.length === palette.colors.length
    ? null
    : {
        type: "SetPalette",
        params: {
          paletteId: palette.id,
          colors,
          ...(indexed ? { remap: palette.colors.map((_, index) => index) } : {}),
        },
      };
}
