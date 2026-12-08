/** biome-ignore-all lint/style/noNonNullAssertion: Fixed binary fixtures establish indexed bytes and records. */
import { deflateSync, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import {
  createCel,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import { serializeProject } from "../model/serialization.js";
import { inflateExact } from "./codec-private.js";
import { decodeNative, encodeNative } from "./native.js";
import { decodePng, encodePng } from "./png.js";
import { concatBytes, crc32, pngChunk, readPngChunks } from "./png-container.js";

// Buffer has this slice behavior; keep the core test boundary free of Node ambient types.
class ViewBytes extends Uint8Array {
  override slice(start?: number, end?: number): this {
    return this.subarray(start, end) as this;
  }
}

function byteView(bytes: Uint8Array, padding: number): ViewBytes {
  const backing = new Uint8Array(bytes.length + padding * 2).fill(0xa5);
  backing.set(bytes, padding);
  return new ViewBytes(backing.buffer, padding, bytes.length);
}

function project() {
  return createProject({
    id: "transport",
    createdAt: "2026-12-07T00:00:00.000Z",
    palettes: [createPalette({ id: "palette" })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 1,
        height: 1,
        paletteId: "palette",
        layers: [createLayer({ id: "layer" })],
        cels: [
          createCel({
            layerId: "layer",
            frameIndex: 0,
            buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([12, 23, 34, 0])),
          }),
        ],
      }),
    ],
  });
}

function storedBlock(data: Uint8Array, final: boolean, invalid = false): Uint8Array {
  const header = new Uint8Array(5);
  const view = new DataView(header.buffer);
  header[0] = final ? 1 : 0;
  view.setUint16(1, data.length, true);
  view.setUint16(3, invalid ? 0 : data.length ^ 0xffff, true);
  return concatBytes([header, data]);
}

function storedStream(data: Uint8Array, split: number, invalid = false): Uint8Array {
  return split === 0
    ? storedBlock(data, true, invalid)
    : concatBytes([
        storedBlock(data.subarray(0, split), false),
        storedBlock(data.subarray(split), true, invalid),
      ]);
}

function pngFromRaw(raw: Uint8Array, compressed: Uint8Array): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, (raw.length - 1) / 4);
  view.setUint32(4, 1);
  header.set([8, 6, 0, 0, 0], 8);
  let a = 1;
  let b = 0;
  for (const byte of raw) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  const checksum = new Uint8Array(4);
  new DataView(checksum.buffer).setUint32(0, ((b << 16) | a) >>> 0);
  return concatBytes([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", concatBytes([new Uint8Array([0x78, 0x01]), compressed, checksum])),
    pngChunk("IEND", new Uint8Array()),
  ]);
}

function deflatedManifest(data: Uint8Array, compressed: Uint8Array): Uint8Array {
  const name = strToU8("project.json");
  const local = new Uint8Array(30);
  const central = new Uint8Array(46);
  const end = new Uint8Array(22);
  const lv = new DataView(local.buffer);
  const cv = new DataView(central.buffer);
  const ev = new DataView(end.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint16(8, 8, true);
  lv.setUint32(14, crc32(data), true);
  lv.setUint32(18, compressed.length, true);
  lv.setUint32(22, data.length, true);
  lv.setUint16(26, name.length, true);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(6, 20, true);
  cv.setUint16(10, 8, true);
  cv.setUint32(16, crc32(data), true);
  cv.setUint32(20, compressed.length, true);
  cv.setUint32(24, data.length, true);
  cv.setUint16(28, name.length, true);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, central.length + name.length, true);
  ev.setUint32(16, local.length + name.length + compressed.length, true);
  return concatBytes([local, name, compressed, central, name, end]);
}

describe("codec review regressions", () => {
  it.each([0, 37])("decodes PNG byte subclasses at backing offset %i", (padding) => {
    const image = { width: 1, height: 1, data: new Uint8ClampedArray([12, 23, 34, 0]) };
    expect(decodePng(byteView(encodePng(image), padding))).toEqual(image);
  });

  it.each([0, 37])("owns PNG chunks from byte subclasses at backing offset %i", (padding) => {
    const bytes = byteView(
      encodePng({ width: 1, height: 1, data: new Uint8ClampedArray([12, 23, 34, 0]) }),
      padding,
    );
    const before = new Uint8Array(bytes);
    for (const chunk of readPngChunks(bytes)) {
      expect(chunk.data.buffer).not.toBe(bytes.buffer);
      chunk.data.fill(0xa5);
    }
    expect(new Uint8Array(bytes)).toEqual(before);
  });

  it.each([0, 37])("loads stored native byte subclasses at backing offset %i", (padding) => {
    const source = project();
    const stored = zipSync(unzipSync(encodeNative(source)), { level: 0 });
    expect(serializeProject(decodeNative(byteView(stored, padding)))).toBe(
      serializeProject(source),
    );
  });

  it.each(["project.json", "cels/0.png"])(
    "rejects a forged stored %s size before copying its 8 MiB body",
    (name) => {
      const files = unzipSync(encodeNative(project()));
      const bodySize = 8 * 1024 * 1024;
      files[name] = new Uint8Array(bodySize).fill(32);
      const bytes = zipSync(files, { level: 0 });
      const view = new DataView(bytes.buffer);
      let central = view.getUint32(bytes.length - 6, true);
      while (true) {
        const nameSize = view.getUint16(central + 28, true);
        const entryName = bytes.subarray(central + 46, central + 46 + nameSize);
        if (entryName.every((byte, index) => byte === strToU8(name)[index])) {
          const local = view.getUint32(central + 42, true);
          view.setUint32(local + 22, 1, true);
          view.setUint32(central + 24, 1, true);
          break;
        }
        central += 46 + nameSize + view.getUint16(central + 30, true);
      }
      let largeCopies = 0;
      const originalBytes = Uint8Array;
      const originalSlice = Uint8Array.prototype.slice;
      const slice = vi.spyOn(Uint8Array.prototype, "slice").mockImplementation(function (
        this: Uint8Array,
        start?: number,
        end?: number,
      ) {
        if (this.length === bodySize) largeCopies++;
        return originalSlice.call(this, start, end);
      });
      vi.stubGlobal(
        "Uint8Array",
        new Proxy(originalBytes, {
          construct(target, args, newTarget) {
            if (args[0] instanceof originalBytes && args[0].length === bodySize) largeCopies++;
            return Reflect.construct(target, args, newTarget);
          },
        }),
      );
      try {
        expect(() => decodeNative(bytes)).toThrow(/size/);
        expect(largeCopies).toBe(0);
      } finally {
        vi.unstubAllGlobals();
        slice.mockRestore();
      }
    },
  );

  it.each([
    ["first block", 0, 5],
    ["later block", 1, 5],
    ["NLEN split across 1024-byte feeds", 1015, 1025],
  ] as const)("rejects bad stored NLEN in a PNG %s", (_label, split, length) => {
    const raw = new Uint8Array(length);
    raw.set([0, 12, 23, 34, 255]);
    const valid = pngFromRaw(raw, storedStream(raw, split));
    expect(decodePng(valid).data).toEqual(new Uint8ClampedArray(raw.subarray(1)));
    expect(() => decodePng(pngFromRaw(raw, storedStream(raw, split, true)))).toThrow();
  });

  it.each([
    ["first block", 0],
    ["later block", 1],
    ["NLEN split across 1024-byte feeds", 1015],
  ] as const)("rejects bad stored NLEN in a native %s", (_label, split) => {
    const source = createProject({ id: "empty", createdAt: "2026-12-07T00:00:00.000Z" });
    const data = strToU8(
      `${JSON.stringify({ format: "dottery", version: source.schemaVersion, project: source })}${" ".repeat(1200)}`,
    );
    expect(serializeProject(decodeNative(deflatedManifest(data, storedStream(data, split))))).toBe(
      serializeProject(source),
    );
    expect(() => decodeNative(deflatedManifest(data, storedStream(data, split, true)))).toThrow();
  });

  it("requires bounded exact output, final termination and complete compressed input", () => {
    for (const length of [0, 1, 1024, 100000]) {
      const data = new Uint8Array(length).fill(42);
      const compressed = deflateSync(data);
      expect(inflateExact(compressed, length)).toEqual(data);
      expect(() => inflateExact(compressed, length + 1)).toThrow();
      if (length) expect(() => inflateExact(compressed, length - 1)).toThrow();
      expect(() => inflateExact(compressed.subarray(0, -1), length)).toThrow();
      expect(() => inflateExact(concatBytes([compressed, new Uint8Array([0])]), length)).toThrow();
      expect(() => inflateExact(concatBytes([compressed, compressed]), length)).toThrow();
    }
    expect(() => inflateExact(new Uint8Array(), 0)).toThrow();
    expect(() => inflateExact(deflateSync(new Uint8Array(1024 * 1024)), 1)).toThrow();
    expect(() => inflateExact(storedBlock(new Uint8Array([42]), false), 1)).toThrow();
  });

  it("reimports every byte of a maximum-pixel high-entropy PNG export", () => {
    const data = new Uint8ClampedArray(4096 * 4096 * 4);
    const words = new Uint32Array(data.buffer);
    let seed = 0x12345678;
    for (let index = 0; index < words.length; index++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      words[index] = seed;
    }
    const encoded = encodePng({ width: 4096, height: 4096, data });
    expect(encoded.length).toBeGreaterThan(64 * 1024 * 1024);
    expect(encoded.length).toBeLessThanOrEqual(128 * 1024 * 1024);
    const decoded = decodePng(encoded);
    expect([decoded.width, decoded.height]).toEqual([4096, 4096]);
    // Compare all words without materializing millions of matcher objects on failure.
    const actual = new Uint32Array(decoded.data.buffer);
    expect(actual.length).toBe(words.length);
    expect(actual.every((word, index) => word === words[index])).toBe(true);
  }, 60000);
});
