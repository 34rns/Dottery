/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures and parsed chunk assertions establish each index. */
import { zlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { decodePng, encodePng } from "./png.js";
import { concatBytes, crc32, pngChunk, readPngChunks } from "./png-container.js";

const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

function fixture(
  width: number,
  height: number,
  depth: number,
  type: number,
  raw: number[],
  interlace = 0,
  extras: Uint8Array[] = [],
) {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([depth, type, 0, 0, interlace], 8);
  return concatBytes([
    signature,
    pngChunk("IHDR", header),
    ...extras,
    pngChunk("IDAT", zlibSync(new Uint8Array(raw))),
    pngChunk("IEND", new Uint8Array()),
  ]);
}

describe("PNG boundaries", () => {
  it("uses standard CRC and owns parsed chunk bytes", () => {
    expect(crc32(new Uint8Array([49, 50, 51, 52, 53, 54, 55, 56, 57]))).toBe(0xcbf43926);
    const bytes = fixture(1, 1, 8, 6, [0, 12, 23, 34, 0]);
    const chunks = readPngChunks(bytes);
    expect(chunks.map((chunk) => chunk.type)).toEqual(["IHDR", "IDAT", "IEND"]);
    chunks[0]!.data.fill(0);
    expect(decodePng(bytes).width).toBe(1);
    expect(() => readPngChunks(concatBytes([bytes, new Uint8Array([0])]))).toThrow();
    const corrupt = bytes.slice();
    corrupt[29] = corrupt[29]! ^ 1;
    expect(() => readPngChunks(corrupt)).toThrow(/CRC/);
  });

  it("round-trips hidden RGBA deterministically without sharing", () => {
    const image = {
      width: 2,
      height: 1,
      data: new Uint8ClampedArray([12, 23, 34, 0, 255, 0, 19, 128]),
    };
    const encoded = encodePng(image);
    expect(encodePng(image)).toEqual(encoded);
    const decoded = decodePng(encoded);
    expect([...decoded.data]).toEqual([12, 23, 34, 0, 255, 0, 19, 128]);
    decoded.data.fill(0);
    expect([...image.data]).toEqual([12, 23, 34, 0, 255, 0, 19, 128]);
  });

  it.each([
    [1, 0, [0, 0x40], [0, 0, 0, 255, 255, 255, 255, 255]],
    [2, 0, [0, 0x60], [85, 85, 85, 255, 170, 170, 170, 255]],
    [4, 0, [0, 0x1e], [17, 17, 17, 255, 238, 238, 238, 255]],
    [16, 0, [0, 0, 128, 255, 255], [0, 0, 0, 255, 255, 255, 255, 255]],
    [16, 4, [0, 128, 128, 128, 129, 1, 1, 255, 255], [128, 128, 128, 128, 1, 1, 1, 255]],
  ])("expands legal grayscale depth %i type %i", (depth, type, raw, expected) => {
    expect([
      ...decodePng(fixture(2, 1, depth as number, type as number, raw as number[])).data,
    ]).toEqual(expected);
  });

  it("decodes palette alpha and 16-bit RGB transparency exactly", () => {
    const indexed = fixture(2, 1, 1, 3, [0, 0x40], 0, [
      pngChunk("PLTE", new Uint8Array([1, 2, 3, 9, 8, 7])),
      pngChunk("tRNS", new Uint8Array([0, 127])),
    ]);
    expect([...decodePng(indexed).data]).toEqual([1, 2, 3, 0, 9, 8, 7, 127]);
    const rgb = fixture(1, 1, 16, 2, [0, 128, 128, 1, 1, 255, 255], 0, [
      pngChunk("tRNS", new Uint8Array([128, 128, 1, 1, 255, 255])),
    ]);
    expect([...decodePng(rgb).data]).toEqual([128, 1, 255, 0]);
  });

  it("decodes Adam7 including packed pass rows", () => {
    // 2x2: pass 1=(0,0), pass 6=(1,0), pass 7=(0,1),(1,1).
    expect([...decodePng(fixture(2, 2, 1, 0, [0, 0x80, 0, 0, 0, 0x40], 1)).data]).toEqual([
      255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255,
    ]);
    expect([
      ...decodePng(
        fixture(2, 2, 8, 6, [0, 1, 2, 3, 4, 0, 5, 6, 7, 8, 0, 9, 10, 11, 12, 13, 14, 15, 16], 1),
      ).data,
    ]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  });

  it("rejects valid-CRC malformed layouts, filtered lengths and palettes", () => {
    for (const bytes of [
      fixture(1, 1, 8, 6, [0, 1, 2, 3]),
      fixture(1, 1, 8, 6, [0, 1, 2, 3, 4, 5]),
      fixture(1, 1, 8, 6, [5, 1, 2, 3, 4]),
      fixture(1, 1, 4, 2, [0, 0, 0]),
      fixture(1, 1, 1, 3, [0, 0x80], 0, [pngChunk("PLTE", new Uint8Array([1, 2, 3]))]),
      fixture(1, 1, 8, 6, [0, 1, 2, 3, 4], 0, [pngChunk("acTL", new Uint8Array(8))]),
      fixture(1, 1, 8, 6, [0, 1, 2, 3, 4], 0, [pngChunk("ABCD", new Uint8Array())]),
      fixture(16384, 16384, 8, 6, []),
    ])
      expect(() => decodePng(bytes)).toThrow();
  });

  it("ignores compressed profile metadata and rejects bad zlib checksums", () => {
    const bytes = fixture(1, 1, 8, 6, [0, 1, 2, 3, 4], 0, [
      pngChunk("iCCP", new Uint8Array([88, 0, 0, 255])),
    ]);
    expect([...decodePng(bytes).data]).toEqual([1, 2, 3, 4]);
    const chunks = readPngChunks(bytes);
    const idat = chunks.find((chunk) => chunk.type === "IDAT")!;
    idat.data[idat.data.length - 1] = idat.data.at(-1)! ^ 1;
    expect(() =>
      decodePng(
        concatBytes([signature, ...chunks.map((chunk) => pngChunk(chunk.type, chunk.data))]),
      ),
    ).toThrow();
  });

  it("validates raster storage and exact shape before encoding", () => {
    expect(() => encodePng({ width: 1, height: 1, data: new Uint8ClampedArray(3) })).toThrow();
    expect(() => encodePng({ width: 1.5, height: 1, data: new Uint8ClampedArray(4) })).toThrow();
    expect(() =>
      encodePng({ width: 1, height: 1, data: new Uint8ClampedArray(new SharedArrayBuffer(4)) }),
    ).toThrow();
    expect(() =>
      encodePng({ width: 1, height: 1, data: new Uint8ClampedArray(4), extra: 1 } as never),
    ).toThrow();
  });

  it.each([
    [8, 0, [0, 42], [42, 42, 42, 255]],
    [8, 2, [0, 1, 2, 3], [1, 2, 3, 255]],
    [8, 4, [0, 42, 127], [42, 42, 42, 127]],
    [16, 6, [0, 0, 128, 0, 129, 128, 128, 255, 255], [0, 1, 128, 255]],
  ])("decodes remaining legal direct-color depth %i type %i", (depth, type, raw, want) => {
    expect([
      ...decodePng(fixture(1, 1, depth as number, type as number, raw as number[])).data,
    ]).toEqual(want);
  });

  it.each([
    [2, 0x40],
    [4, 0x10],
    [8, 1],
  ])("decodes indexed depth %i in Adam7", (depth, packed) => {
    expect([
      ...decodePng(
        fixture(1, 1, depth, 3, [0, packed], 1, [
          pngChunk("PLTE", new Uint8Array([1, 2, 3, 4, 5, 6])),
        ]),
      ).data,
    ]).toEqual([4, 5, 6, 255]);
  });

  it("decodes interlaced 16-bit RGBA without dropping channels", () => {
    expect([
      ...decodePng(
        fixture(
          2,
          2,
          16,
          6,
          [
            0, 1, 1, 2, 2, 3, 3, 4, 4, 0, 5, 5, 6, 6, 7, 7, 8, 8, 0, 9, 9, 10, 10, 11, 11, 12, 12,
            13, 13, 14, 14, 15, 15, 16, 16,
          ],
          1,
        ),
      ).data,
    ]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  });

  it("rejects stream tails, truncation, preset dictionaries and large inflation", () => {
    const base = readPngChunks(fixture(1, 1, 8, 6, [0, 1, 2, 3, 4]));
    const compressed = base[1]!.data;
    for (const replacement of [
      concatBytes([compressed.subarray(0, -4), new Uint8Array([0]), compressed.subarray(-4)]),
      concatBytes([compressed.subarray(0, compressed.length - 5), compressed.subarray(-4)]),
      concatBytes([new Uint8Array([0x78, 0x20]), compressed.subarray(2)]),
      zlibSync(new Uint8Array(100000)),
    ]) {
      expect(() =>
        decodePng(
          concatBytes([
            signature,
            pngChunk("IHDR", base[0]!.data),
            pngChunk("IDAT", replacement),
            pngChunk("IEND", new Uint8Array()),
          ]),
        ),
      ).toThrow();
    }
  });

  it("rejects invalid ordering and palette/transparency cardinality with correct CRCs", () => {
    const base = readPngChunks(fixture(1, 1, 8, 6, [0, 1, 2, 3, 4]));
    const ihdr = pngChunk("IHDR", base[0]!.data);
    const idat = pngChunk("IDAT", base[1]!.data);
    const end = pngChunk("IEND", new Uint8Array());
    for (const parts of [
      [ihdr, ihdr, idat, end],
      [ihdr, idat, pngChunk("tEXt", new Uint8Array()), idat, end],
      [ihdr, idat, pngChunk("PLTE", new Uint8Array([1, 2, 3])), end],
      [ihdr, pngChunk("tRNS", new Uint8Array([1])), idat, end],
    ])
      expect(() => decodePng(concatBytes([signature, ...parts]))).toThrow();
    expect(() =>
      fixture(1, 1, 8, 6, [0, 1, 2, 3, 4], 0, [pngChunk("texT", new Uint8Array())]),
    ).toThrow();
    expect(() =>
      decodePng(
        fixture(1, 1, 1, 3, [0, 0], 0, [
          pngChunk("PLTE", new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])),
        ]),
      ),
    ).toThrow();
  });

  it.each([
    [0, 10, 20, 0, 30, 50],
    [1, 10, 10, 1, 30, 20],
    [2, 10, 20, 2, 20, 30],
    [3, 10, 15, 3, 25, 25],
    [4, 10, 10, 4, 20, 20],
  ])("unfilters literal scanlines %j", (...raw) => {
    expect([...decodePng(fixture(2, 2, 8, 0, raw)).data]).toEqual([
      10, 10, 10, 255, 20, 20, 20, 255, 30, 30, 30, 255, 50, 50, 50, 255,
    ]);
  });

  it("supports raster sides beyond document bounds and rejects input bytes over 128 MiB", () => {
    const image = { width: 16384, height: 1, data: new Uint8ClampedArray(16384 * 4) };
    image.data.set([9, 8, 7, 6], image.data.length - 4);
    const decoded = decodePng(encodePng(image));
    expect(decoded.width).toBe(16384);
    expect([...decoded.data.subarray(-4)]).toEqual([9, 8, 7, 6]);
    expect(() => decodePng(new Uint8Array(128 * 1024 * 1024 + 1))).toThrow(/128 MiB/);
    expect(() => decodePng(fixture(16385, 1, 8, 6, []))).toThrow();
  });
});
