import { decode, encode } from "fast-png";
import { zlibSync } from "fflate";
import { inflateZlibExact } from "./codec-private.js";
import { concatBytes, pngChunk, readPngChunks } from "./png-container.js";

export type RasterImage = { width: number; height: number; data: Uint8ClampedArray };
const SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_PIXELS = 16777216;
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

function checkDimensions(width: number, height: number): void {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 16384 ||
    height > 16384 ||
    width * height > MAX_PIXELS
  )
    throw new Error("Raster dimensions exceed integer side/pixel bounds");
}

export function encodePng(image: RasterImage): Uint8Array {
  if (
    !image ||
    Object.getPrototypeOf(image) !== Object.prototype ||
    Object.keys(image).length !== 3 ||
    !Object.hasOwn(image, "width") ||
    !Object.hasOwn(image, "height") ||
    !Object.hasOwn(image, "data")
  )
    throw new Error("Expected a plain RasterImage");
  checkDimensions(image.width, image.height);
  if (
    !(image.data instanceof Uint8ClampedArray) ||
    !(image.data.buffer instanceof ArrayBuffer) ||
    image.data.length !== image.width * image.height * 4
  )
    throw new Error("Expected exact non-shared RGBA bytes");
  return new Uint8Array(
    encode(
      { width: image.width, height: image.height, data: image.data, depth: 8, channels: 4 },
      { zlib: { level: 6 } },
    ),
  );
}

export function decodePng(bytes: Uint8Array): RasterImage {
  if (
    !(bytes instanceof Uint8Array) ||
    !(bytes.buffer instanceof ArrayBuffer) ||
    bytes.length > 128 * 1024 * 1024
  )
    throw new Error("PNG input exceeds 128 MiB or is not non-shared bytes");
  const chunks = readPngChunks(bytes);
  const header = chunks[0]?.data;
  if (!header) throw new Error("Missing PNG header");
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const width = view.getUint32(0);
  const height = view.getUint32(4);
  checkDimensions(width, height);
  const depth = view.getUint8(8);
  const type = view.getUint8(9);
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
  if (
    !channels ||
    !(
      { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] } as Record<
        number,
        number[]
      >
    )[type]?.includes(depth) ||
    header[10] !== 0 ||
    header[11] !== 0 ||
    view.getUint8(12) > 1
  )
    throw new Error("Illegal PNG image layout");
  let palette: Uint8Array | undefined;
  let transparency: Uint8Array | undefined;
  let seenIdat = false;
  for (const chunk of chunks) {
    if (["acTL", "fcTL", "fdAT"].includes(chunk.type))
      throw new Error("Animated PNG is not a static image");
    if (chunk.type === "IDAT") seenIdat = true;
    if (chunk.type === "PLTE") {
      if (
        type === 0 ||
        type === 4 ||
        transparency ||
        (type === 3 && chunk.data.length / 3 > 2 ** depth)
      )
        throw new Error("Illegal PNG palette");
      palette = chunk.data;
    }
    if (chunk.type === "tRNS") {
      if (
        seenIdat ||
        transparency ||
        (type === 3
          ? !palette || !chunk.data.length || chunk.data.length > palette.length / 3
          : type === 0
            ? chunk.data.length !== 2
            : type === 2
              ? chunk.data.length !== 6
              : true)
      )
        throw new Error("Illegal PNG transparency");
      transparency = chunk.data;
      if (type !== 3) {
        const samples = new DataView(
          transparency.buffer,
          transparency.byteOffset,
          transparency.byteLength,
        );
        for (let i = 0; i < transparency.length; i += 2)
          if (samples.getUint16(i) >= 2 ** depth)
            throw new Error("PNG transparent sample exceeds depth");
      }
    }
  }
  if (type === 3 && !palette) throw new Error("Indexed PNG requires a palette");
  const passes = (header[12] === 1 ? ADAM7 : [[0, 0, 1, 1] as const])
    .map(([x, y, dx, dy]) => ({
      x,
      y,
      dx,
      dy,
      w: Math.max(0, Math.ceil((width - x) / dx)),
      h: Math.max(0, Math.ceil((height - y) / dy)),
    }))
    .filter((pass) => pass.w && pass.h);
  const expected = passes.reduce(
    (total, pass) => total + (1 + Math.ceil((pass.w * channels * depth) / 8)) * pass.h,
    0,
  );
  const compressed = concatBytes(
    chunks.filter((chunk) => chunk.type === "IDAT").map((chunk) => chunk.data),
  );
  const raw = inflateZlibExact(compressed, expected);
  const data = new Uint8ClampedArray(width * height * 4);
  let offset = 0;
  const transparencyView =
    transparency && type !== 3
      ? new DataView(transparency.buffer, transparency.byteOffset, transparency.byteLength)
      : undefined;
  const transparentSamples = transparencyView
    ? Array.from({ length: transparencyView.byteLength / 2 }, (_, index) =>
        transparencyView.getUint16(index * 2),
      )
    : undefined;
  const byte = (sample: number) =>
    depth === 16
      ? Math.floor((sample + 128) / 257)
      : depth < 8
        ? (sample * 255) / ((1 << depth) - 1)
        : sample;
  const samples = new Array<number>(channels);
  for (const pass of passes) {
    const rowBytes = Math.ceil((pass.w * channels * depth) / 8);
    const size = (rowBytes + 1) * pass.h;
    const passHeader = header.slice();
    new DataView(passHeader.buffer).setUint32(0, pass.w);
    new DataView(passHeader.buffer).setUint32(4, pass.h);
    passHeader[12] = 0;
    // Decode each pass without metadata: fast-png's Adam7 path assumes byte-sized samples.
    // Transparency is applied here as raw sample equality, including single-pixel RGB tRNS.
    const decoded = decode(
      concatBytes([
        SIGNATURE,
        pngChunk("IHDR", passHeader),
        pngChunk(
          "IDAT",
          header[12] === 0 ? compressed : zlibSync(raw.subarray(offset, offset + size)),
        ),
        pngChunk("IEND", new Uint8Array()),
      ]),
    );
    offset += size;
    for (let y = 0; y < pass.h; y++)
      for (let x = 0; x < pass.w; x++) {
        for (let channel = 0; channel < channels; channel++) {
          const index = (y * pass.w + x) * channels + channel;
          samples[channel] =
            depth < 8
              ? ((decoded.data[y * rowBytes + Math.floor((x * depth) / 8)] as number) >>>
                  (8 - depth - ((x * depth) % 8))) &
                ((1 << depth) - 1)
              : (decoded.data[index] as number);
        }
        const dest = ((pass.y + y * pass.dy) * width + pass.x + x * pass.dx) * 4;
        if (type === 3) {
          const index = samples[0] as number;
          if (!palette || index * 3 >= palette.length)
            throw new Error("PNG pixel references a missing palette entry");
          data[dest] = palette[index * 3] as number;
          data[dest + 1] = palette[index * 3 + 1] as number;
          data[dest + 2] = palette[index * 3 + 2] as number;
          data[dest + 3] = transparency?.[index] ?? 255;
        } else {
          const gray = type === 0 || type === 4;
          data[dest] = byte(samples[0] as number);
          data[dest + 1] = byte(samples[gray ? 0 : 1] as number);
          data[dest + 2] = byte(samples[gray ? 0 : 2] as number);
          data[dest + 3] =
            type === 4 || type === 6
              ? byte(samples[channels - 1] as number)
              : transparentSamples?.every((sample, index) => samples[index] === sample)
                ? 0
                : 255;
        }
      }
  }
  return { width, height, data };
}
