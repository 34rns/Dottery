import { MAX_REFERENCE_ASSET_BYTES, type ReferenceImageDecoder } from "@dottery/core";
import { decodePng } from "@dottery/core/formats";

export const decodeReferenceImage: ReferenceImageDecoder = (bytes) => {
  if (bytes.byteLength > MAX_REFERENCE_ASSET_BYTES)
    throw new RangeError("Reference image exceeds the 64 MiB hard limit");
  return decodePng(bytes);
};
