import {
  MAX_REFERENCE_ASSET_BYTES,
  type ReferenceAsset,
  type ReferenceImageDecoder,
} from "@dottery/core";
import { decodePng, type RasterImage } from "@dottery/core/formats";

export const REFERENCE_MAGIC_BYTES = 12;
const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_RASTER_SIDE = 16_384;
const MAX_RASTER_PIXELS = 16_777_216;

export const decodeReferenceImage: ReferenceImageDecoder = (bytes) => {
  if (bytes.byteLength > MAX_REFERENCE_ASSET_BYTES)
    throw new RangeError("Reference image exceeds the 64 MiB hard limit");
  return decodePng(bytes);
};

export function sniffReferenceMime(bytes: Uint8Array): ReferenceAsset["mime"] | undefined {
  const header = Buffer.from(
    bytes.buffer,
    bytes.byteOffset,
    Math.min(bytes.length, REFERENCE_MAGIC_BYTES),
  );
  if (header.subarray(0, 8).equals(PNG_MAGIC)) return "image/png";
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return "image/jpeg";
  const gif = header.toString("latin1", 0, 6);
  if (gif === "GIF87a" || gif === "GIF89a") return "image/gif";
  if (header.toString("latin1", 0, 4) === "RIFF" && header.toString("latin1", 8, 12) === "WEBP")
    return "image/webp";
}

export async function decodeReferenceSource(
  bytes: Uint8Array,
  claimedMime?: string,
): Promise<{ image: RasterImage; mime: ReferenceAsset["mime"] }> {
  if (!(bytes instanceof Uint8Array) || !(bytes.buffer instanceof ArrayBuffer) || !bytes.byteLength)
    throw new Error("Reference image must contain nonempty, non-shared bytes");
  if (bytes.byteLength > MAX_REFERENCE_ASSET_BYTES)
    throw new RangeError("Reference image exceeds the 64 MiB hard limit");
  const mime = sniffReferenceMime(bytes);
  if (!mime) throw new Error("Unsupported reference image; choose PNG, JPEG, WebP or GIF");
  if (claimedMime !== undefined && claimedMime !== mime)
    throw new Error(`Reference MIME does not match its bytes (${mime})`);
  if (mime === "image/png") return { image: decodeReferenceImage(bytes), mime };
  // The first-frame decoder can accept a GIF truncated after a complete first frame.
  if (mime === "image/gif" && bytes.at(-1) !== 0x3b)
    throw new Error("Incomplete GIF reference image");

  const input = Buffer.from(bytes);
  const { default: sharp } = await import("sharp");
  const source = sharp(input, { pages: 1, failOn: "warning", limitInputPixels: MAX_RASTER_PIXELS });
  const metadata = await source.metadata();
  if (`image/${metadata.format}` !== mime)
    throw new Error("Reference image format does not match its magic bytes");
  if (
    metadata.width < 1 ||
    metadata.height < 1 ||
    metadata.width > MAX_RASTER_SIDE ||
    metadata.height > MAX_RASTER_SIDE
  )
    throw new RangeError("Reference image dimensions exceed the 16384-pixel side limit");
  if (metadata.width * metadata.height > MAX_RASTER_PIXELS)
    throw new RangeError("Reference image exceeds the 16777216-pixel limit");

  const { data, info } = await source
    .autoOrient()
    .toColourspace("srgb")
    .ensureAlpha()
    .raw({ depth: "uchar" })
    .timeout({ seconds: 10 })
    .toBuffer({ resolveWithObject: true });
  const { width, height } = metadata.autoOrient;
  if (
    info.width !== width ||
    info.height !== height ||
    info.channels !== 4 ||
    data.length !== width * height * 4
  )
    throw new Error("Decoded reference image does not match its RGBA dimensions");
  return { image: { width, height, data: new Uint8ClampedArray(data) }, mime };
}
