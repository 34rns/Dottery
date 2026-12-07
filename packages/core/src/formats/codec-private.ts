import {
  Z_BUF_ERROR,
  Z_NO_FLUSH,
  Z_OK,
  Z_STREAM_END,
  ZStream,
  zlibInflate,
  zlibInflateEnd,
  zlibInflateInit2,
} from "pako";

export function inflateExact(bytes: Uint8Array, expected: number): Uint8Array {
  if (!Number.isSafeInteger(expected) || expected < 0 || expected > 129 * 1024 * 1024)
    throw new Error("Invalid inflate bound");
  const result = new Uint8Array(expected);
  const overflow = new Uint8Array(1);
  const stream = new ZStream();
  if (zlibInflateInit2(stream, -15) !== Z_OK) throw new Error("Cannot initialize DEFLATE");
  try {
    stream.input = bytes;
    stream.output = expected ? result : overflow;
    stream.avail_out = stream.output.length;
    while (true) {
      if (!stream.avail_in && stream.next_in < bytes.length)
        stream.avail_in = Math.min(1024, bytes.length - stream.next_in);
      const beforeIn = stream.total_in;
      const beforeOut = stream.total_out;
      const status = zlibInflate(stream, Z_NO_FLUSH);
      if (stream.total_out > expected) throw new Error("Inflated data exceeds declared size");
      if (status === Z_STREAM_END) {
        if (stream.total_out !== expected || stream.next_in !== bytes.length)
          throw new Error("Incomplete or trailing DEFLATE data");
        return result;
      }
      if (status !== Z_OK && status !== Z_BUF_ERROR)
        throw new Error(`Invalid DEFLATE data: ${stream.msg}`);
      if (stream.total_in === beforeIn && stream.total_out === beforeOut)
        throw new Error("Incomplete DEFLATE data");
      // One extra byte distinguishes a full valid output from an understated size.
      if (!stream.avail_out) {
        stream.output = overflow;
        stream.next_out = 0;
        stream.avail_out = 1;
      }
    }
  } finally {
    zlibInflateEnd(stream);
  }
}

export function inflateZlibExact(bytes: Uint8Array, expected: number): Uint8Array {
  const cmf = bytes[0] ?? 0;
  const flags = bytes[1] ?? 0;
  if (
    bytes.length < 6 ||
    (cmf & 15) !== 8 ||
    cmf >>> 4 > 7 ||
    ((cmf << 8) + flags) % 31 ||
    flags & 32
  )
    throw new Error("Invalid zlib header");
  const raw = inflateExact(bytes.subarray(2, -4), expected);
  let a = 1;
  let b = 0;
  for (const byte of raw) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  if (
    new DataView(bytes.buffer, bytes.byteOffset + bytes.length - 4, 4).getUint32(0) !==
    ((b << 16) | a) >>> 0
  )
    throw new Error("Zlib Adler checksum mismatch");
  return raw;
}
