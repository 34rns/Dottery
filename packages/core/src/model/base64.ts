import { MAX_BUFFER_BYTES } from "./schemas.js";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const lookup = new Int16Array(128).fill(-1);
for (let i = 0; i < alphabet.length; i++) lookup[alphabet.charCodeAt(i)] = i;

export function encodeBase64(bytes: Uint8Array | Uint8ClampedArray): string {
  let result = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    result +=
      alphabet.charAt(a >> 2) +
      alphabet.charAt(((a & 3) << 4) | (b >> 4)) +
      (i + 1 < bytes.length ? alphabet.charAt(((b & 15) << 2) | (c >> 6)) : "=") +
      (i + 2 < bytes.length ? alphabet.charAt(c & 63) : "=");
  }
  return result;
}

function scanBase64(text: string, byteLength: number, result?: Uint8Array): void {
  if (
    !Number.isSafeInteger(byteLength) ||
    byteLength < 0 ||
    byteLength > MAX_BUFFER_BYTES ||
    text.length !== Math.ceil(byteLength / 3) * 4
  ) {
    throw new Error("Base64 length does not match the bounded buffer dimensions");
  }
  const value = (offset: number) => {
    const code = text.charCodeAt(offset);
    return code < lookup.length ? (lookup[code] ?? -1) : -1;
  };
  let output = 0;
  for (let i = 0; i < text.length; i += 4) {
    const a = value(i);
    const b = value(i + 1);
    const c = text[i + 2] === "=" ? 0 : value(i + 2);
    const d = text[i + 3] === "=" ? 0 : value(i + 3);
    const remaining = byteLength - output;
    const expected = Math.min(3, remaining);
    const final = i + 4 === text.length;
    if (
      a < 0 ||
      b < 0 ||
      c < 0 ||
      d < 0 ||
      (expected === 1 &&
        (!final || text[i + 2] !== "=" || text[i + 3] !== "=" || (b & 15) !== 0)) ||
      (expected === 2 && (!final || text[i + 2] === "=" || text[i + 3] !== "=" || (c & 3) !== 0)) ||
      (expected === 3 && (text[i + 2] === "=" || text[i + 3] === "="))
    ) {
      throw new Error("Base64 must use canonical alphabet and padding");
    }
    if (result) {
      result[output] = (a << 2) | (b >> 4);
      if (expected > 1) result[output + 1] = ((b & 15) << 4) | (c >> 2);
      if (expected > 2) result[output + 2] = ((c & 3) << 6) | d;
    }
    output += expected;
  }
}

export function validateBase64(text: string, byteLength: number): void {
  scanBase64(text, byteLength);
}

export function decodeBase64(text: string, byteLength: number): Uint8Array {
  validateBase64(text, byteLength);
  const result = new Uint8Array(byteLength);
  scanBase64(text, byteLength, result);
  return result;
}
