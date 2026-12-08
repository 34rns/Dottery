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

export async function prepareReference(
  blob: Blob,
  fileName: string,
  canvas: { width: number; height: number },
) {
  if (!blob.size || blob.size > DEFAULT_REFERENCE_ASSET_BYTES)
    throw new RangeError("Choose a nonempty PNG reference up to 16 MiB.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const image = decodePng(bytes);
  const { width, height } = image;
  const mime = "image/png" as const;
  const assetId = referenceHash(bytes);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 16384)
    binary += String.fromCharCode(...bytes.subarray(index, index + 16384));
  const reference: RefImage = {
    ...fitReferenceToCanvas({ width, height }, canvas, "contain"),
    id: generateId(),
    name:
      fileName
        .replace(/\.png$/i, "")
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
