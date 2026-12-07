import { decode, encode } from "fast-png";
import { describe, expect, it } from "vitest";
import type { Palette, PaletteColor } from "../model/schemas.js";
import { exportPalette, importPalette, type PaletteFormat } from "./index.js";

const colors = [
  { r: 0, g: 0, b: 0, a: 0 },
  { r: 255, g: 64, b: 32, a: 128 },
  { r: 1, g: 2, b: 3, a: 255 },
];
const palette = (): Palette => ({
  id: "test",
  name: "Test",
  colors: colors.map((color) => ({ ...color })),
});
const read = (input: string | Uint8Array, format: PaletteFormat) =>
  importPalette(input, format, "imported", "Imported");

// Test-only PNG builder: lets malformed-container fixtures retain valid chunk CRCs.
function chunk(type: string, data: Uint8Array = new Uint8Array()): Uint8Array {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(
    [...type].map((letter) => letter.charCodeAt(0)),
    4,
  );
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (const value of bytes.subarray(4, bytes.length - 4)) {
    crc ^= value;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  view.setUint32(bytes.length - 4, (crc ^ 0xffffffff) >>> 0);
  return bytes;
}
function join(...pieces: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
  let offset = 0;
  for (const piece of pieces) {
    bytes.set(piece, offset);
    offset += piece.length;
  }
  return bytes;
}
// A complete zlib stream with one stored DEFLATE block, independent of the PNG codec.
function storedZlib(data: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(data.length + 11);
  bytes.set([
    0x78,
    0x01,
    0x01,
    data.length & 255,
    data.length >>> 8,
    ~data.length & 255,
    (~data.length >>> 8) & 255,
  ]);
  bytes.set(data, 7);
  let a = 1;
  let b = 0;
  for (const value of data) {
    a = (a + value) % 65521;
    b = (b + a) % 65521;
  }
  new DataView(bytes.buffer).setUint32(bytes.length - 4, (b * 65536 + a) >>> 0);
  return bytes;
}
function filteredPng(
  colorType: number,
  width: number,
  height: number,
  data: Uint8Array,
): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = colorType;
  return join(
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    ...(colorType === 3 ? [chunk("PLTE", new Uint8Array([0, 0, 0]))] : []),
    chunk("IDAT", storedZlib(data)),
    chunk("IEND"),
  );
}
const png = () =>
  encode({ width: 1, height: 1, channels: 4, depth: 8, data: new Uint8Array([255, 64, 32, 128]) });

describe("standard text palette fixtures", () => {
  it("reads Lospec RGB hex and alpha hex extensions with comments and CRLF", () => {
    expect(
      read("; Palette\r\n00000000\r\n#ff402080\r\n// comment\r\n010203\r\n", "hex").colors,
    ).toEqual(colors);
    expect(exportPalette(palette(), "hex")).toBe("00000000\nff402080\n010203ff\n");
  });
  it("reads a GIMP palette with whitespace, metadata and names", () => {
    const result = read(
      "GIMP Palette\r\nName: Tiny example\r\nColumns: 3\r\n# Comment\r\n  0   0   0 Clear\r\n255 64 32\tEmber orange\r\n1 2 3 Ink\r\n",
      "gpl",
    );
    expect(result.colors).toEqual([
      { r: 0, g: 0, b: 0, a: 255, name: "Clear" },
      { r: 255, g: 64, b: 32, a: 255, name: "Ember orange" },
      { r: 1, g: 2, b: 3, a: 255, name: "Ink" },
    ]);
    expect(result.id).toBe("imported");
    expect(result.name).toBe("Imported");
    expect(exportPalette(palette(), "gpl")).toBe(
      "GIMP Palette\nName: Test\nColumns: 0\n#\n0 0 0\n255 64 32\n1 2 3\n",
    );
  });
  it("reads the JASC-PAL 0100 specification fixture and exports RGB", () => {
    const text = "JASC-PAL\r\n0100\r\n3\r\n0 0 0\r\n255 64 32\r\n1 2 3\r\n";
    expect(read(text, "pal").colors).toEqual(colors.map((color) => ({ ...color, a: 255 })));
    expect(exportPalette(palette(), "pal")).toBe("JASC-PAL\n0100\n3\n0 0 0\n255 64 32\n1 2 3\n");
  });
  it.each(["gpl", "pal"] as const)(
    "explicitly loses alpha at the RGB-only %s boundary",
    (format) => {
      expect(read(exportPalette(palette(), format), format).colors.map((color) => color.a)).toEqual(
        [255, 255, 255],
      );
      expect(palette().colors.map((color) => color.a)).toEqual([0, 128, 255]);
    },
  );
  it("reads a strict versioned JSON payload with labels and preserves alpha", () => {
    const text = '{"version":1,"colors":[{"r":9,"g":8,"b":7,"a":6,"name":"Mist"}]}';
    expect(read(text, "json").colors).toEqual([{ r: 9, g: 8, b: 7, a: 6, name: "Mist" }]);
    const output = exportPalette(palette(), "json") as string;
    expect(JSON.parse(output)).toEqual({ version: 1, colors });
    expect(read(output, "json").colors).toEqual(colors);
  });
  it("imports a full 256-entry JSON payload within the byte budget", () => {
    const input = {
      ...palette(),
      colors: Array.from({ length: 256 }, (_, r) => ({ r, g: 0, b: 0, a: 255 })),
    };
    expect(read(exportPalette(input, "json"), "json").colors).toEqual(input.colors);
  });
  it.each([
    ["xyzxyz", "hex"],
    ["#12345", "hex"],
    ["", "hex"],
    ["GIMP Palette\n256 0 0 Bad", "gpl"],
    ["GIMP Palette\n1.5 0 0 Bad", "gpl"],
    ["GIMP Palette\nColumns: -1\n0 0 0", "gpl"],
    ["0 0 0", "gpl"],
    ["JASC-PAL\n0200\n1\n0 0 0", "pal"],
    ["JASC-PAL\n0100\n2\n0 0 0", "pal"],
    ["JASC-PAL\n0100\n1\n0 0 0\n1 1 1", "pal"],
    ["JASC-PAL\n0100\n1\n0 0 0 name", "pal"],
    ['{"version":2,"colors":[]}', "json"],
    ['{"version":1,"colors":[],"extra":1}', "json"],
    ['{"version":1,"colors":[{"r":1,"g":2,"b":3,"a":256}]}', "json"],
  ] as const)("rejects invalid %s (%s)", (input, format) =>
    expect(() => read(input, format)).toThrow(),
  );
  it("bounds bytes, lines and counts before returning a palette", () => {
    expect(() => read("a".repeat(65537), "hex")).toThrow();
    expect(() => read("é".repeat(32769), "hex")).toThrow();
    expect(() => read(`${"\n".repeat(1024)}ffffff`, "hex")).toThrow();
    expect(() => read("ffffff\n".repeat(257), "hex")).toThrow();
    expect(() => read(new Uint8Array([1, 2, 3]), "hex")).toThrow();
    expect(() => read("ffffff", "nope" as PaletteFormat)).toThrow();
    expect(() => importPalette("ffffff", "hex", "", "Name")).toThrow();
  });
  it("owns imported/exported data and safely emits line-based labels", () => {
    const input = palette();
    input.name = "Header\nInjected";
    (input.colors[1] as PaletteColor).name = "Color\r\nInjected";
    const text = exportPalette(input, "gpl") as string;
    expect(text).toContain("Name: Header Injected\n");
    expect(read(text, "gpl").colors[1]?.name).toBe("Color Injected");
    const result = read(exportPalette(input, "json"), "json");
    (result.colors[0] as PaletteColor).r = 99;
    expect(input.colors[0]?.r).toBe(0);
  });
});

describe("bounded PNG palette strips", () => {
  it.each(
    [0, 2, 3, 4, 6].flatMap((colorType) =>
      [
        [1, 1],
        [1, 2],
        [2, 1],
      ].flatMap(([width, height]) =>
        [-1, 1].map((delta) => [colorType, width as number, height as number, delta] as const),
      ),
    ),
  )(
    "rejects color type %i strip %ix%i with %i filtered bytes relative to its header",
    (colorType, width, height, delta) => {
      const channels = colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 1;
      const size = height * (1 + width * channels);
      const exact = filteredPng(colorType, width, height, new Uint8Array(size));
      expect(read(exact, "png").colors).toEqual(
        Array.from({ length: width * height }, () => ({
          r: 0,
          g: 0,
          b: 0,
          a: colorType === 4 || colorType === 6 ? 0 : 255,
        })),
      );
      expect(() =>
        read(filteredPng(colorType, width, height, new Uint8Array(size + delta)), "png"),
      ).toThrow();
    },
  );
  it("exports horizontal RGBA8 with one pixel per entry", () => {
    const output = exportPalette(palette(), "png") as Uint8Array;
    const decoded = decode(output, { checkCrc: true });
    expect([decoded.width, decoded.height, decoded.channels, decoded.depth]).toEqual([3, 1, 4, 8]);
    expect([...decoded.data]).toEqual([0, 0, 0, 0, 255, 64, 32, 128, 1, 2, 3, 255]);
    expect(read(output, "png").colors).toEqual(colors);
    output.fill(0);
    expect(read(exportPalette(palette(), "png"), "png").colors).toEqual(colors);
  });
  it("imports independent vertical RGB8, grayscale and grayscale-alpha strips", () => {
    const vertical = encode({
      width: 1,
      height: 2,
      channels: 3,
      data: new Uint8Array([255, 0, 0, 0, 0, 255]),
    });
    expect(read(vertical, "png").colors).toEqual([
      { r: 255, g: 0, b: 0, a: 255 },
      { r: 0, g: 0, b: 255, a: 255 },
    ]);
    expect(
      read(encode({ width: 2, height: 1, channels: 1, data: new Uint8Array([0, 128]) }), "png")
        .colors,
    ).toEqual([
      { r: 0, g: 0, b: 0, a: 255 },
      { r: 128, g: 128, b: 128, a: 255 },
    ]);
    expect(
      read(encode({ width: 1, height: 1, channels: 2, data: new Uint8Array([64, 128]) }), "png")
        .colors,
    ).toEqual([{ r: 64, g: 64, b: 64, a: 128 }]);
  });
  it("imports indexed PNG8 with PLTE and tRNS alpha", () => {
    const bytes = encode({
      width: 2,
      height: 1,
      depth: 8,
      channels: 1,
      data: new Uint8Array([0, 1]),
      palette: [
        [0, 0, 0, 0],
        [255, 64, 32, 128],
      ],
    });
    expect(read(bytes, "png").colors).toEqual(colors.slice(0, 2));
  });
  it("bounds strip dimensions and rejects unsupported depth/interlace", () => {
    expect(() =>
      read(encode({ width: 2, height: 2, channels: 1, data: new Uint8Array(4) }), "png"),
    ).toThrow();
    expect(() =>
      read(encode({ width: 257, height: 1, channels: 1, data: new Uint8Array(257) }), "png"),
    ).toThrow();
    expect(() =>
      read(
        encode({ width: 1, height: 1, depth: 16, channels: 1, data: new Uint16Array([65535]) }),
        "png",
      ),
    ).toThrow();
    expect(() =>
      read(
        encode(
          { width: 1, height: 1, channels: 4, data: new Uint8Array(4) },
          { interlace: "Adam7" },
        ),
        "png",
      ),
    ).toThrow();
    expect(
      read(encode({ width: 256, height: 1, channels: 1, data: new Uint8Array(256) }), "png").colors,
    ).toHaveLength(256);
  });
  it("rejects truncation, chunk overflow, CRC corruption, trailing data and duplicate headers", () => {
    const bytes = png();
    const corrupt = bytes.slice();
    corrupt[29] = (corrupt[29] as number) ^ 1;
    const overflow = bytes.slice();
    new DataView(overflow.buffer).setUint32(33, 0xffffffff);
    for (const invalid of [
      bytes.slice(0, -1),
      bytes.slice(0, 20),
      corrupt,
      overflow,
      join(bytes, new Uint8Array([0])),
      join(bytes.slice(0, 33), bytes.slice(8, 33), bytes.slice(33)),
    ])
      expect(() => read(invalid, "png")).toThrow();
  });
  it.each(["acTL", "fcTL", "fdAT", "iCCP", "zTXt", "iTXt"])(
    "rejects animation/compressed ancillary %s before decoding",
    (type) => {
      const bytes = png();
      expect(() =>
        read(
          join(bytes.slice(0, 33), chunk(type, new Uint8Array([0, 1, 0])), bytes.slice(33)),
          "png",
        ),
      ).toThrow();
    },
  );
  it("validates critical chunk order, IDAT continuity and compressed/input limits", () => {
    const bytes = png();
    const idatLength = new DataView(bytes.buffer).getUint32(33);
    const dataEnd = 33 + 12 + idatLength;
    const idat = bytes.slice(33, dataEnd);
    const header = bytes.slice(0, 33);
    const end = bytes.slice(dataEnd);
    for (const invalid of [
      join(bytes.slice(0, 8), idat, bytes.slice(8, 33), end),
      join(header, end),
      join(header, chunk("ABCD"), idat, end),
      join(header, idat, chunk("tEXt", new Uint8Array([65, 0, 66])), idat, end),
      join(header, chunk("IDAT", new Uint8Array(8193)), end),
      new Uint8Array(65537),
    ])
      expect(() => read(invalid, "png")).toThrow();
  });
  it("rejects a truncated compressed stream even with complete chunks and valid CRCs", () => {
    const bytes = png();
    const size = new DataView(bytes.buffer).getUint32(33);
    const short = chunk("IDAT", bytes.slice(41, 41 + size - 6));
    expect(() => read(join(bytes.slice(0, 33), short, chunk("IEND")), "png")).toThrow();
  });
});
