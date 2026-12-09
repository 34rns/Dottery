/** biome-ignore-all lint/style/noNonNullAssertion: The test decoders assert complete emitted fixtures. */
import { decode } from "fast-png";
import { describe, expect, it } from "vitest";
import { AuditTrail, exportAuditReplay } from "../audit.js";
import { History } from "../commands/history.js";
import { createProject, createRgbaBuffer, createSprite } from "../model/factories.js";
import type { Project, Tag } from "../model/schemas.js";
import { serializeProject } from "../model/serialization.js";
import { type AnimationOptions, exportApng, exportGif } from "./animation.js";

const R = [255, 0, 0, 255];
const B = [0, 0, 255, 255];
const T = [0, 0, 0, 0];

function project(pixels: number[][], durations = pixels.map(() => 100), width = 2): Project {
  return createProject({
    id: "project",
    createdAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
    palettes: [{ id: "palette", name: "Palette", colors: [{ r: 0, g: 0, b: 0, a: 0 }] }],
    sprites: [
      createSprite({
        id: "sprite",
        name: "Sprite",
        width,
        height: pixels[0]!.length / 4 / width,
        paletteId: "palette",
        layers: [
          {
            id: "layer",
            name: "Layer",
            type: "image",
            visible: true,
            locked: false,
            opacity: 255,
            blendMode: "normal",
          },
        ],
        frames: durations.map((durationMs, index) => ({ index, durationMs })),
        cels: pixels.map((data, frameIndex) => ({
          layerId: "layer",
          frameIndex,
          x: 0,
          y: 0,
          buffer: createRgbaBuffer(width, data.length / 4 / width, new Uint8ClampedArray(data)),
        })),
      }),
    ],
  });
}

// Test-only GIF reader: independently decodes LZW and applies full GIF disposal/compositing.
function gif(bytes: Uint8Array) {
  let at = 6;
  const byte = () => bytes[at++]!;
  const word = () => byte() | (byte() << 8);
  const width = word();
  const height = word();
  const packed = byte();
  const background = byte();
  byte();
  const table = (flags: number) =>
    Array.from({ length: 2 << (flags & 7) }, () => [byte(), byte(), byte()]);
  const global = packed & 128 ? table(packed) : [];
  const blocks = () => {
    const result: number[] = [];
    for (let size = byte(); size; size = byte()) for (let i = 0; i < size; i++) result.push(byte());
    return result;
  };
  let loop: number | undefined;
  let delay = 0;
  let disposal = 0;
  let transparent = -1;
  let previousDisposal = 0;
  let previousTransparent = -1;
  let canvas = new Uint8ClampedArray(width * height * 4);
  let saved = canvas.slice();
  const frames: {
    data: number[];
    delay: number;
    disposal: number;
    colors: number;
    transparent: number;
  }[] = [];
  for (let marker = byte(); marker !== 0x3b; marker = byte()) {
    if (marker === 0x21) {
      const extension = byte();
      if (extension === 0xf9) {
        expect(byte()).toBe(4);
        const flags = byte();
        disposal = (flags >> 2) & 7;
        delay = word() * 10;
        const index = byte();
        transparent = flags & 1 ? index : -1;
        expect(byte()).toBe(0);
      } else {
        const payload = blocks();
        if (extension === 0xff && String.fromCharCode(...payload.slice(0, 11)) === "NETSCAPE2.0")
          loop = payload[12]! | (payload[13]! << 8);
      }
      continue;
    }
    expect(marker).toBe(0x2c);
    const left = word();
    const top = word();
    const w = word();
    const h = word();
    const flags = byte();
    expect(flags & 64).toBe(0);
    const palette = flags & 128 ? table(flags) : global;
    const minimum = byte();
    const compressed = blocks();
    let bit = 0;
    let bits = minimum + 1;
    const clear = 1 << minimum;
    const end = clear + 1;
    let dictionary: number[][] = [];
    const reset = () => {
      dictionary = Array.from({ length: end + 1 }, (_, i) => (i < clear ? [i] : []));
      bits = minimum + 1;
    };
    reset();
    let previous: number[] | undefined;
    const indices: number[] = [];
    for (;;) {
      let code = 0;
      for (let i = 0; i < bits; i++, bit++) code |= ((compressed[bit >> 3]! >> (bit & 7)) & 1) << i;
      if (code === clear) {
        reset();
        previous = undefined;
        continue;
      }
      if (code === end) break;
      const entry: number[] = dictionary[code]?.length
        ? dictionary[code]!
        : previous && code === dictionary.length
          ? [...previous, previous[0]!]
          : [];
      if (!entry.length) throw new Error("Invalid GIF LZW code");
      indices.push(...entry);
      if (previous && dictionary.length < 4096) {
        dictionary.push([...previous, entry[0]!]);
        if (dictionary.length === 1 << bits && bits < 12) bits++;
      }
      previous = entry;
    }
    expect(indices.length).toBe(w * h);
    if (previousDisposal === 2) {
      const bg =
        previousTransparent === background ? T : [...(global[background] ?? [0, 0, 0]), 255];
      for (let p = 0; p < canvas.length; p += 4) canvas.set(bg, p);
    } else if (previousDisposal === 3) canvas = saved.slice();
    saved = canvas.slice();
    indices.forEach((index, p) => {
      if (index !== transparent)
        canvas.set(
          [...palette[index]!, 255],
          ((top + Math.floor(p / w)) * width + left + (p % w)) * 4,
        );
    });
    frames.push({
      data: Array.from(canvas),
      delay,
      disposal,
      colors:
        new Set(indices.filter((index) => index !== transparent)).size +
        (indices.includes(transparent) ? 1 : 0),
      transparent,
    });
    previousDisposal = disposal;
    previousTransparent = transparent;
  }
  expect(at).toBe(bytes.length);
  return { width, height, loop, frames };
}

// Independent PNG chunk/CRC reader, with fast-png decoding each APNG frame's real IDAT stream.
function apng(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: { type: string; data: Uint8Array; raw: Uint8Array }[] = [];
  for (let at = 8; at < bytes.length; ) {
    const n = view.getUint32(at);
    let crc = 0xffffffff;
    for (const value of bytes.subarray(at + 4, at + 8 + n)) {
      crc ^= value;
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    expect(view.getUint32(at + 8 + n)).toBe((crc ^ 0xffffffff) >>> 0);
    chunks.push({
      type: String.fromCharCode(...bytes.subarray(at + 4, at + 8)),
      data: bytes.slice(at + 8, at + 8 + n),
      raw: bytes.slice(at, at + n + 12),
    });
    at += n + 12;
    expect(at).toBeLessThanOrEqual(bytes.length);
  }
  const join = (arrays: Uint8Array[]) => {
    const result = new Uint8Array(arrays.reduce((sum, array) => sum + array.length, 0));
    let at = 0;
    for (const array of arrays) {
      result.set(array, at);
      at += array.length;
    }
    return result;
  };
  const makeIdat = (data: Uint8Array) => {
    const result = new Uint8Array(data.length + 12);
    const v = new DataView(result.buffer);
    v.setUint32(0, data.length);
    result.set([73, 68, 65, 84], 4);
    result.set(data, 8);
    let crc = 0xffffffff;
    for (const value of result.subarray(4, -4)) {
      crc ^= value;
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    v.setUint32(result.length - 4, (crc ^ 0xffffffff) >>> 0);
    return result;
  };
  let sequence = 0;
  const frames: { data: number[]; delay: number; numerator: number; denominator: number }[] = [];
  let control: DataView | undefined;
  let payload: Uint8Array[] = [];
  const finish = () => {
    if (!control) return;
    const image = decode(
      join([bytes.slice(0, 8), chunks[0]!.raw, ...payload, chunks.at(-1)!.raw]),
      { checkCrc: true },
    );
    const numerator = control.getUint16(20);
    const denominator = control.getUint16(22);
    frames.push({
      data: Array.from(image.data),
      delay: (numerator / denominator) * 1000,
      numerator,
      denominator,
    });
  };
  for (const chunk of chunks) {
    if (chunk.type === "fcTL") {
      finish();
      control = new DataView(chunk.data.buffer);
      expect(control.getUint32(0)).toBe(sequence++);
      expect([
        control.getUint32(12),
        control.getUint32(16),
        control.getUint8(24),
        control.getUint8(25),
      ]).toEqual([0, 0, 0, 0]);
      payload = [];
    } else if (chunk.type === "IDAT") payload.push(chunk.raw);
    else if (chunk.type === "fdAT") {
      expect(new DataView(chunk.data.buffer).getUint32(0)).toBe(sequence++);
      payload.push(makeIdat(chunk.data.slice(4)));
    }
  }
  finish();
  const actl = new DataView(chunks.find((chunk) => chunk.type === "acTL")!.data.buffer);
  expect(actl.getUint32(0)).toBe(frames.length);
  expect(chunks[0]!.data.slice(8)).toEqual(new Uint8Array([8, 6, 0, 0, 0]));
  return {
    frames,
    repeat: actl.getUint32(4),
    width: view.getUint32(16),
    height: view.getUint32(20),
  };
}

describe("GIF/APNG decoded animation contracts", () => {
  it("replays ordered artwork on the final GIF grid with speed-adjusted holds", () => {
    const input = project([[...R, ...T]]);
    const trail = new AuditTrail(input);
    const history = new History(input);
    const timestamp = "2026-12-09T00:00:00.000Z";
    trail.append(
      input,
      history.execute({
        type: "SetPixels",
        params: {
          target: { spriteId: "sprite", layerId: "layer", frameIndex: 0 },
          pixels: [{ x: 1, y: 0, color: { r: 0, g: 0, b: 255, a: 255 } }],
        },
      }),
      { revision: 1, timestamp, origin: "ai:artist", label: "Add blue" },
    );
    trail.append(
      input,
      history.execute({
        type: "ResizeCanvas",
        params: { spriteId: "sprite", width: 3, height: 1, anchor: "top-left" },
      }),
      { revision: 2, timestamp, origin: "user", label: "Resize" },
    );
    const [artifact] = exportAuditReplay(trail, { spriteId: "sprite", format: "gif", speed: 2 });
    expect(artifact?.mime).toBe("image/gif");
    const replay = gif(artifact!.data);
    expect([replay.width, replay.height]).toEqual([3, 1]);
    expect(replay.frames.map(({ data, delay }) => [data, delay])).toEqual([
      [[...R, ...T, ...T], 130],
      [[...R, ...B, ...T], 130],
      [[...R, ...B, ...T], 380],
    ]);
    expect(replay.frames.at(-1)?.data).toEqual(gif(exportGif(input, "sprite")).frames[0]?.data);
  });

  it("decodes exact GIF colors, half-up/minimum delays and clears preceding pixels", () => {
    const decoded = gif(
      exportGif(
        project(
          [
            [...R, ...T],
            [...T, ...B],
          ],
          [15, 1],
        ),
        "sprite",
        { repeat: 1 },
      ),
    );
    expect([decoded.width, decoded.height, decoded.loop]).toEqual([2, 1, undefined]);
    expect(decoded.frames.map((frame) => [frame.data, frame.delay, frame.disposal])).toEqual([
      [[...R, ...T], 20, 2],
      [[...T, ...B], 10, 2],
    ]);
  });

  it("keeps close RGB colors exact and applies the inclusive GIF alpha threshold", () => {
    const input = project([[1, 2, 3, 127, 2, 3, 4, 128]]);
    expect(gif(exportGif(input, "sprite")).frames[0]!.data).toEqual([...T, 2, 3, 4, 255]);
    expect(gif(exportGif(input, "sprite", { alphaThreshold: 126 })).frames[0]!.data).toEqual([
      1, 2, 3, 255, 2, 3, 4, 255,
    ]);
    expect(gif(exportGif(input, "sprite", { alphaThreshold: 255 })).frames[0]!.data).toEqual([
      ...T,
      ...T,
    ]);
  });

  it("retains all 256 opaque colors without reserving an unused transparent entry", () => {
    const data = Array.from({ length: 256 }, (_, i) => [i, i, i, 255]).flat();
    expect(gif(exportGif(project([data], [100], 256), "sprite")).frames[0]!.data).toEqual(data);
  });

  it("retains every opaque GIF color between transparent frames and at the end of replay", () => {
    const blank = Array<number>(256 * 4).fill(0);
    const opaque = Array.from({ length: 256 }, (_, i) => [i, 255 - i, i ^ 125, 255]).flat();
    const sparse = [...blank.slice(0, -4), ...B];
    const animation = gif(
      exportGif(project([blank, opaque, sparse, opaque], undefined, 256), "sprite"),
    );
    expect(animation.frames.map(({ data }) => data)).toEqual([blank, opaque, sparse, opaque]);
    expect(animation.frames.map(({ transparent }) => transparent)).toEqual([0, -1, 0, -1]);

    const input = project([blank], undefined, 256);
    const trail = new AuditTrail(input);
    const history = new History(input);
    trail.append(
      input,
      history.execute({
        type: "SetPixels",
        params: {
          target: { spriteId: "sprite", layerId: "layer", frameIndex: 0 },
          pixels: Array.from({ length: 256 }, (_, x) => ({
            x,
            y: 0,
            color: { r: x, g: 255 - x, b: x ^ 125, a: 255 },
          })),
        },
      }),
      { revision: 1, timestamp: "2026-12-09T00:00:00.000Z", origin: "ai:artist", label: "Paint" },
    );
    const replay = gif(exportAuditReplay(trail, { spriteId: "sprite", format: "gif" })[0]!.data);
    expect(replay.frames.map(({ data }) => data)).toEqual([blank, opaque]);
  });

  it("initializes transparent disposal without reducing a fully populated opening palette", () => {
    const opaque = Array.from({ length: 256 }, (_, i) => [i, i, i, 255]).flat();
    const blank = Array<number>(256 * 4).fill(0);
    const sparse = [...B, ...blank.slice(4)];
    const decoded = gif(exportGif(project([opaque, sparse], undefined, 256), "sprite"));
    expect([decoded.width, decoded.height]).toEqual([256, 1]);
    expect(decoded.frames.map(({ data, delay }) => [data, delay])).toEqual([
      [blank, 0],
      [opaque, 100],
      [sparse, 100],
    ]);
  });

  it("clears an opaque frame before a transparent frame even with local color tables", () => {
    const decoded = gif(
      exportGif(
        project([
          [...R, ...R],
          [...T, ...B],
          [...T, ...T],
        ]),
        "sprite",
      ),
    );
    expect(decoded.frames.map((frame) => frame.data)).toEqual([
      [...R, ...R],
      [...T, ...B],
      [...T, ...T],
    ]);
  });

  it("decodes dense LZW dictionary growth/reset and keeps complex APNG pixels exact", () => {
    let state = 123456789;
    const data = Array.from({ length: 16384 }, () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const value = state >>> 24;
      return [value, 255 - value, value ^ 85, 255];
    }).flat();
    const input = project([data], [100], 2048);
    expect(gif(exportGif(input, "sprite")).frames[0]!.data).toEqual(data);
    expect(apng(exportApng(input, "sprite")).frames[0]!.data).toEqual(data);
  });

  it("quantizes more than 256 colors deterministically and reserves transparency within maxColors", () => {
    const data = [
      ...T,
      ...Array.from({ length: 1023 }, (_, i) => [
        i & 255,
        (i >> 8) * 70,
        (i * 13) & 255,
        255,
      ]).flat(),
    ];
    const input = project([data], [100], 1024);
    const bytes = exportGif(input, "sprite", { maxColors: 32 });
    expect(exportGif(input, "sprite", { maxColors: 32 })).toEqual(bytes);
    const frame = gif(bytes).frames[0]!;
    expect(frame.colors).toBeLessThanOrEqual(32);
    expect(frame.colors).toBeGreaterThan(8);
    expect(frame.data.slice(0, 4)).toEqual(T);
    expect(frame.data.filter((_, i) => i % 4 === 3).slice(1)).toEqual(Array(1023).fill(255));
    expect(apng(exportApng(input, "sprite")).frames[0]!.data).toEqual(data);
  });

  it("exports RasterImages wider than the document 2048-side limit for both formats", () => {
    const input = project(
      [
        [
          ...Array.from({ length: 512 }, () => R).flat(),
          ...Array.from({ length: 513 }, () => B).flat(),
        ],
      ],
      [100],
      1025,
    );
    const g = gif(exportGif(input, "sprite", { scale: 2 }));
    const a = apng(exportApng(input, "sprite", { scale: 2 }));
    expect([g.width, g.height, a.width, a.height]).toEqual([2050, 2, 2050, 2]);
    for (const frame of [g.frames[0]!, a.frames[0]!]) {
      expect(frame.data.slice(1023 * 4, 1025 * 4)).toEqual([...R, ...B]);
      expect(frame.data.slice(-4)).toEqual(B);
    }
  }, 20000);

  it("keeps APNG RGBA, unequal exact millisecond delays, source blending and valid CRCs", () => {
    const input = project(
      [
        [...R, ...T],
        [12, 34, 56, 128, ...B],
      ],
      [17, 1234],
    );
    const bytes = exportApng(input, "sprite", { repeat: 7 });
    expect(exportApng(input, "sprite", { repeat: 7 })).toEqual(bytes);
    const decoded = apng(bytes);
    expect(decoded.repeat).toBe(7);
    expect(
      decoded.frames.map((frame) => [frame.data, frame.delay, frame.numerator, frame.denominator]),
    ).toEqual([
      [[...R, ...T], 17, 17, 1000],
      [[12, 34, 56, 128, ...B], 1234, 617, 500],
    ]);
  });

  it.each(["reverse", "pingpong"] as const)(
    "uses %s tag order, durations and default cycles",
    (direction) => {
      const input = project(
        [
          [...R, ...T],
          [...B, ...T],
          [0, 255, 0, 255, ...T],
        ],
        [10, 20, 30],
      );
      input.sprites[0]!.tags = [
        { name: "Action", from: 0, to: 2, direction, repeat: 3 } satisfies Tag,
      ];
      const expected = direction === "reverse" ? [30, 20, 10] : [10, 20, 30, 20];
      const g = gif(exportGif(input, "sprite", { tag: "Action" }));
      const a = apng(exportApng(input, "sprite", { tag: "Action" }));
      expect(g.frames.map((frame) => frame.delay)).toEqual(expected);
      expect(a.frames.map((frame) => frame.delay)).toEqual(expected);
      expect([g.loop, a.repeat]).toEqual([2, 3]);
      expect(g.frames.map((frame) => frame.data)).toEqual(a.frames.map((frame) => frame.data));
    },
  );

  it.each([0, 1, 2, 65536])("encodes GIF total cycles %i without an off-by-one", (repeat) => {
    expect(gif(exportGif(project([[...R, ...B]]), "sprite", { repeat })).loop).toBe(
      repeat === 1 ? undefined : repeat === 0 ? 0 : repeat - 1,
    );
  });

  it("splits GIF delays beyond uint16 centiseconds without losing quantized time", () => {
    const decoded = gif(exportGif(project([[...R, ...B]], [655355]), "sprite"));
    expect(decoded.frames.map((frame) => frame.delay)).toEqual([655350, 10]);
    expect(decoded.frames.map((frame) => frame.data)).toEqual([
      [...R, ...B],
      [...R, ...B],
    ]);
  });

  it.each([
    [65537, [65000, 537]],
    [65535001, [65535000, 1]],
    [65536000, [65535000, 1000]],
  ])("splits APNG %i ms into exact rational holds", (duration, expected) => {
    const decoded = apng(exportApng(project([[...R, ...B]], [duration]), "sprite"));
    expect(decoded.frames.map((frame) => Math.round(frame.delay))).toEqual(expected);
    expect(decoded.frames.every((frame) => frame.data.join() === [...R, ...B].join())).toBe(true);
  });

  it("preserves the live project and returns independent stable bytes", () => {
    const input = project([
      [...R, ...T],
      [...T, ...B],
    ]);
    const before = JSON.stringify(serializeProject(input));
    for (const encode of [exportGif, exportApng]) {
      const first = encode(input, "sprite", {
        frames: [1, 0],
        trim: true,
        extrusion: 1,
        padding: 1,
      });
      const original = first.slice();
      first.fill(0);
      expect(
        encode(input, "sprite", { frames: [1, 0], trim: true, extrusion: 1, padding: 1 }),
      ).toEqual(original);
    }
    expect(JSON.stringify(serializeProject(input))).toBe(before);
  });

  it("decodes shared trim registration, extrusion and padding in each animation frame", () => {
    const input = project(
      [
        [...R, ...T, ...T],
        [...T, ...B, ...T],
      ],
      [100, 200],
      3,
    );
    for (const decodeAnimation of [gif, apng]) {
      const bytes = (decodeAnimation === gif ? exportGif : exportApng)(input, "sprite", {
        trim: true,
        extrusion: 1,
        padding: 1,
      });
      const result = decodeAnimation(bytes);
      expect([result.width, result.height]).toEqual([6, 5]);
      expect(result.frames.map((frame) => frame.data.slice(6 * 2 * 4, 6 * 3 * 4))).toEqual([
        [...T, ...R, ...R, ...T, ...T, ...T],
        [...T, ...T, ...T, ...B, ...B, ...T],
      ]);
    }
  });

  it("allows repeated explicit frames, repeat override and a one-color GIF", () => {
    const input = project([[...R, ...R]]);
    input.sprites[0]!.tags = [{ name: "Action", from: 0, to: 0, direction: "pingpong", repeat: 3 }];
    expect(
      gif(exportGif(input, "sprite", { frames: [0, 0], maxColors: 1 })).frames.map(
        (frame) => frame.data,
      ),
    ).toEqual([
      [...R, ...R],
      [...R, ...R],
    ]);
    expect(gif(exportGif(input, "sprite", { tag: "Action", repeat: 1 })).loop).toBeUndefined();
    expect(apng(exportApng(input, "sprite", { tag: "Action", repeat: 0 })).repeat).toBe(0);
  });

  it("accepts the 16384 export-side boundary and rejects the next padded width", () => {
    const input = project([Array.from({ length: 2048 }, () => R).flat()], [100], 2048);
    expect(gif(exportGif(input, "sprite", { scale: 8 })).width).toBe(16384);
    expect(apng(exportApng(input, "sprite", { scale: 8 })).width).toBe(16384);
    for (const encode of [exportGif, exportApng])
      expect(() => encode(input, "sprite", { scale: 8, padding: 1 })).toThrow();
  });

  it("accepts exactly 4096 emitted holds with correctly decoded pixels and delays", () => {
    const g = gif(exportGif(project([R], [655350 * 4096], 1), "sprite"));
    const a = apng(exportApng(project([R], [65535000 * 4096], 1), "sprite"));
    expect([g.frames.length, a.frames.length]).toEqual([4096, 4096]);
    expect(
      g.frames.every((frame) => frame.delay === 655350 && frame.data.join() === R.join()),
    ).toBe(true);
    expect(
      a.frames.every((frame) => frame.delay === 65535000 && frame.data.join() === R.join()),
    ).toBe(true);
  }, 20000);
});

describe("animation input/work bounds", () => {
  it.each([
    null,
    [],
    new Date(),
    { unknown: 1 },
    { repeat: null },
    { repeat: -1 },
    { repeat: 0.5 },
    { repeat: Infinity },
    { alphaThreshold: null },
    { alphaThreshold: -1 },
    { alphaThreshold: 256 },
    { alphaThreshold: 1.5 },
    { maxColors: null },
    { maxColors: 0 },
    { maxColors: 257 },
    { maxColors: 1.5 },
    { scale: 0 },
    { scale: 1.5 },
    { frames: [] },
    { frames: [1] },
    { frames: [0], tag: "bad" },
    { layerIds: ["bad"] },
    { padding: -1 },
    { extrusion: 4097 },
  ])("rejects invalid animation/inherited options %j", (options) => {
    const input = project([[...R, ...B]]);
    for (const encode of [exportGif, exportApng])
      expect(() => encode(input, "sprite", options as AnimationOptions)).toThrow();
  });

  it("rejects unrepresentable cycles, geometry, emitted counts and cumulative split pixel work", () => {
    const input = project([[...R, ...B]]);
    expect(() => exportGif(input, "sprite", { repeat: 65537 })).toThrow();
    expect(() => exportApng(input, "sprite", { repeat: 4294967296 })).toThrow();
    expect(apng(exportApng(input, "sprite", { repeat: 4294967295 })).repeat).toBe(4294967295);
    for (const encode of [exportGif, exportApng]) {
      expect(() => encode(input, "sprite", { scale: 2048, padding: 4096 })).toThrow();
      expect(() => encode(project([[...R, ...B]], [Number.MAX_SAFE_INTEGER]), "sprite")).toThrow();
    }
    expect(() => exportGif(project([[...R, ...B]], [655350 * 4097]), "sprite")).toThrow();
    expect(() => exportApng(project([[...R, ...B]], [65535000 * 4097]), "sprite")).toThrow();
    expect(() => exportGif(project([[...R, ...T]]), "sprite", { maxColors: 1 })).toThrow();
    expect(() => exportGif(input, "sprite", { frames: Array(4097).fill(0) })).toThrow();
    expect(() => exportApng(input, "sprite", { frames: Array(4097).fill(0) })).toThrow();
    const wide = Array.from({ length: 1025 }, () => R).flat();
    expect(() =>
      exportGif(project([wide], [655350 * 4096], 1025), "sprite", { scale: 2 }),
    ).toThrow();
    expect(() =>
      exportApng(project([wide], [65535000 * 4096], 1025), "sprite", { scale: 2 }),
    ).toThrow();
  });
});
