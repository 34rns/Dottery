const SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_CONTAINER_BYTES = 128 * 1024 * 1024;
const table = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ (table[(crc ^ byte) & 255] as number);
  return (crc ^ 0xffffffff) >>> 0;
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let length = 0;
  for (const part of parts) {
    if (!(part instanceof Uint8Array) || !(part.buffer instanceof ArrayBuffer)) {
      throw new Error("Expected non-shared byte arrays");
    }
    length += part.length;
    if (length > 256 * 1024 * 1024) throw new Error("Byte concatenation exceeds 256 MiB");
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function checkType(type: string): void {
  if (!/^[A-Za-z]{4}$/.test(type) || type[2] !== type[2]?.toUpperCase()) {
    throw new Error("Invalid PNG chunk type or reserved bit");
  }
}

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  checkType(type);
  const result = concatBytes([new Uint8Array(8), data, new Uint8Array(4)]);
  const view = new DataView(result.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index++) result[4 + index] = type.charCodeAt(index);
  view.setUint32(result.length - 4, crc32(result.subarray(4, -4)));
  return result;
}

export function readPngChunks(bytes: Uint8Array): { type: string; data: Uint8Array }[] {
  if (
    !(bytes instanceof Uint8Array) ||
    !(bytes.buffer instanceof ArrayBuffer) ||
    bytes.length > MAX_CONTAINER_BYTES ||
    !SIGNATURE.every((byte, index) => bytes[index] === byte)
  ) {
    throw new Error("Invalid PNG signature or container size");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: { type: string; data: Uint8Array }[] = [];
  let offset = 8;
  let ended = false;
  let idat = false;
  let idatEnded = false;
  let palette = false;
  while (offset < bytes.length) {
    if (ended || offset + 12 > bytes.length || chunks.length >= 65536)
      throw new Error("Invalid PNG chunk boundaries");
    const length = view.getUint32(offset);
    if (length > 0x7fffffff || offset + 12 + length > bytes.length)
      throw new Error("Truncated PNG chunk");
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    checkType(type);
    if (
      view.getUint32(offset + 8 + length) !== crc32(bytes.subarray(offset + 4, offset + 8 + length))
    )
      throw new Error(`PNG CRC mismatch: ${type}`);
    if (
      (chunks.length === 0 && (type !== "IHDR" || length !== 13)) ||
      (chunks.length > 0 && type === "IHDR")
    )
      throw new Error("PNG requires one leading IHDR");
    if (type === "PLTE") {
      if (palette || idat || !length || length > 768 || length % 3)
        throw new Error("Invalid PNG palette order or length");
      palette = true;
    }
    if (type === "IDAT") {
      if (idatEnded) throw new Error("PNG IDAT chunks must be consecutive");
      idat = true;
    } else if (idat) idatEnded = true;
    if (type === "IEND") {
      if (!idat || length !== 0) throw new Error("Invalid PNG IEND");
      ended = true;
    }
    if (type[0] === type[0]?.toUpperCase() && !["IHDR", "PLTE", "IDAT", "IEND"].includes(type))
      throw new Error(`Unknown critical PNG chunk: ${type}`);
    chunks.push({ type, data: new Uint8Array(bytes.subarray(offset + 8, offset + 8 + length)) });
    offset += 12 + length;
  }
  if (!ended) throw new Error("Missing PNG IEND");
  return chunks;
}
