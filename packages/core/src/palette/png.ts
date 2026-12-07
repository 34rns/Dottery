import { decode, encode } from "fast-png";
import { unzlibSync } from "fflate";
import type { PaletteColor, RGBA } from "../model/schemas.js";

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_BYTES = 65536;
const MAX_IDAT = 8192;

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const value of bytes) {
    crc ^= value;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) === 0 ? 0 : 0xedb88320);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function preflight(input: string | Uint8Array) {
  if (!(input instanceof Uint8Array) || !(input.buffer instanceof ArrayBuffer))
    throw new TypeError("PNG palette requires non-shared Uint8Array bytes");
  if (input.length < 57 || input.length > MAX_BYTES)
    throw new RangeError("PNG strip must fit in 64 KiB");
  const bytes = new Uint8Array(input);
  if (!SIGNATURE.every((value, index) => bytes[index] === value))
    throw new TypeError("Invalid PNG signature");
  const view = new DataView(bytes.buffer);
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = -1;
  let paletteCount = 0;
  let hasTransparency = false;
  let alpha: Uint8Array | undefined;
  let transparent: number[] | undefined;
  let idatBytes = 0;
  let idatStarted = false;
  let idatEnded = false;
  let ended = false;
  const compressed: Uint8Array[] = [];
  const retained: Uint8Array[] = [bytes.subarray(0, 8)];
  while (offset < bytes.length) {
    if (bytes.length - offset < 12) throw new TypeError("Truncated PNG chunk");
    const length = view.getUint32(offset);
    const end = offset + 12 + length;
    if (end > bytes.length) throw new TypeError("PNG chunk exceeds input bounds");
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type)) throw new TypeError("Invalid PNG chunk type");
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== view.getUint32(end - 4))
      throw new TypeError("Invalid PNG chunk CRC");
    const start = offset + 8;
    if (offset === 8 && type !== "IHDR") throw new TypeError("IHDR must be the first PNG chunk");
    if (["acTL", "fcTL", "fdAT", "iCCP", "zTXt", "iTXt"].includes(type))
      throw new TypeError("Animation and compressed ancillary PNG chunks are unsupported");
    if (idatStarted && type !== "IDAT") idatEnded = true;
    switch (type) {
      case "IHDR":
        if (offset !== 8 || length !== 13)
          throw new TypeError("PNG requires a single 13-byte IHDR");
        width = view.getUint32(start);
        height = view.getUint32(start + 4);
        colorType = bytes[start + 9] as number;
        if (width < 1 || height < 1 || width * height > 256 || (width !== 1 && height !== 1))
          throw new RangeError("PNG palette must be a 1..256 pixel horizontal or vertical strip");
        if (
          bytes[start + 8] !== 8 ||
          ![0, 2, 3, 4, 6].includes(colorType) ||
          bytes[start + 10] !== 0 ||
          bytes[start + 11] !== 0 ||
          bytes[start + 12] !== 0
        )
          throw new TypeError(
            "PNG palette supports noninterlaced 8-bit grayscale, RGB, indexed, gray-alpha or RGBA only",
          );
        break;
      case "PLTE":
        if (
          paletteCount !== 0 ||
          idatStarted ||
          hasTransparency ||
          colorType === 0 ||
          colorType === 4 ||
          length < 3 ||
          length > 768 ||
          length % 3 !== 0
        )
          throw new TypeError("Invalid PNG PLTE length or order");
        paletteCount = length / 3;
        break;
      case "tRNS":
        if (hasTransparency || idatStarted) throw new TypeError("Invalid PNG tRNS order");
        hasTransparency = true;
        if (colorType === 3) {
          if (paletteCount === 0 || length < 1 || length > paletteCount)
            throw new TypeError("Invalid indexed PNG transparency");
          alpha = bytes.slice(start, start + length);
        } else if ((colorType === 0 && length === 2) || (colorType === 2 && length === 6)) {
          transparent = [];
          for (let index = start; index < start + length; index += 2) {
            const value = view.getUint16(index);
            if (value > 255) throw new TypeError("PNG transparency key exceeds bit depth");
            transparent.push(value);
          }
        } else throw new TypeError("Invalid PNG transparency type or length");
        break;
      case "IDAT":
        if (idatEnded || (colorType === 3 && paletteCount === 0))
          throw new TypeError("Invalid PNG IDAT order");
        idatStarted = true;
        idatBytes += length;
        if (idatBytes > MAX_IDAT)
          throw new RangeError("PNG strip compressed data exceeds 8192 bytes");
        compressed.push(bytes.subarray(start, start + length));
        break;
      case "IEND":
        if (!idatStarted || idatBytes === 0 || length !== 0 || end !== bytes.length)
          throw new TypeError("Invalid PNG IEND or trailing bytes");
        ended = true;
        break;
      default:
        if ((type.charCodeAt(0) & 32) === 0) throw new TypeError("Unknown critical PNG chunk");
        break;
    }
    // Ignore metadata and apply transparency ourselves; no ancillary decoder allocations.
    if (["IHDR", "PLTE", "IDAT", "IEND"].includes(type)) retained.push(bytes.subarray(offset, end));
    offset = end;
  }
  if (!ended) throw new TypeError("PNG strip is missing IEND");
  const imageData = new Uint8Array(idatBytes);
  let imageOffset = 0;
  for (const part of compressed) {
    imageData.set(part, imageOffset);
    imageOffset += part.length;
  }
  const channels = colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 1;
  // The decoder pads short scanlines and ignores extra bytes; validate the actual stream first.
  if (unzlibSync(imageData).length !== height * (1 + width * channels))
    throw new TypeError("PNG filtered data length does not match its header");
  const filtered = new Uint8Array(retained.reduce((sum, item) => sum + item.length, 0));
  let destination = 0;
  for (const item of retained) {
    filtered.set(item, destination);
    destination += item.length;
  }
  return { bytes: filtered, width, height, colorType, alpha, transparent };
}

/** The compressed-size cap also bounds malformed inflater output, independent of IHDR. */
export function decodeStrip(input: string | Uint8Array): RGBA[] {
  const checked = preflight(input);
  const image = decode(checked.bytes, { checkCrc: true });
  const count = checked.width * checked.height;
  if (
    image.width !== checked.width ||
    image.height !== checked.height ||
    image.depth !== 8 ||
    image.data.length !== count * image.channels
  )
    throw new TypeError("Unexpected decoded PNG strip layout");
  const colors: RGBA[] = [];
  for (let index = 0; index < count; index++) {
    const offset = index * image.channels;
    const first = image.data[offset] as number;
    if (checked.colorType === 3) {
      const color = image.palette?.[first];
      if (!color || color.length < 3)
        throw new RangeError("PNG pixel references a missing palette entry");
      colors.push({
        r: color[0] as number,
        g: color[1] as number,
        b: color[2] as number,
        a: checked.alpha?.[first] ?? 255,
      });
    } else {
      const gray = checked.colorType === 0 || checked.colorType === 4;
      const r = first;
      const g = gray ? first : (image.data[offset + 1] as number);
      const b = gray ? first : (image.data[offset + 2] as number);
      const key = checked.transparent;
      const hidden = key !== undefined && key[0] === r && (gray || (key[1] === g && key[2] === b));
      const a = hidden
        ? 0
        : checked.colorType === 4
          ? (image.data[offset + 1] as number)
          : checked.colorType === 6
            ? (image.data[offset + 3] as number)
            : 255;
      colors.push({ r, g, b, a });
    }
  }
  return colors;
}

export function encodeStrip(colors: PaletteColor[]): Uint8Array {
  const data = new Uint8Array(colors.length * 4);
  for (const [index, { r, g, b, a }] of colors.entries()) data.set([r, g, b, a], index * 4);
  return encode({ width: colors.length, height: 1, channels: 4, depth: 8, data });
}
