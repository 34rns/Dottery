import { expect, test } from "vitest";
import { decodePng, encodePng, type RasterImage } from "../formats/index.js";
import {
  createPalette,
  createProject,
  createReferenceAsset,
  createSprite,
  extractReferencePalette,
  fitReferenceToCanvas,
  pixelateReference,
  type RefImage,
  referenceGridSuggestion,
  serializeProject,
} from "../index.js";
import { fromAscii, toAscii } from "../raster/ascii.js";

const clear = { r: 0, g: 0, b: 0, a: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const green = { r: 0, g: 255, b: 0, a: 255 };
const legend = {
  ".": clear,
  R: red,
  G: green,
  H: { ...green, a: 0 },
  r: { ...red, a: 128 },
  l: { ...red, a: 1 },
  M: { r: 170, g: 85, b: 0, a: 255 },
  N: { r: 85, g: 170, b: 0, a: 255 },
  y: { r: 128, g: 128, b: 0, a: 128 },
};

function raster(text: string): RasterImage {
  const { width, height, data } = fromAscii(text, legend, "rgba");
  return { width, height, data: new Uint8ClampedArray(data) };
}

function fixture(source: string | RasterImage, changes: Partial<RefImage> = {}) {
  const image = typeof source === "string" ? raster(source) : source;
  const { assetId, asset } = createReferenceAsset(encodePng(image), "image/png");
  const palette = createPalette({ id: "palette" });
  const reference: RefImage = {
    id: "ref",
    name: "Study",
    assetId,
    x: 10,
    y: -4,
    scale: 0.5,
    rotation: 0,
    flipH: false,
    flipV: false,
    opacity: 25,
    placement: "side",
    locked: true,
    visible: false,
    tintMode: "grayscale",
    sourceInfo: { width: image.width, height: image.height, mime: "image/png", hash: assetId },
    ...changes,
  };
  const sprite = createSprite({
    id: "sprite",
    width: 16,
    height: 16,
    paletteId: palette.id,
    references: [reference],
  });
  return createProject({ palettes: [palette], sprites: [sprite], assets: { [assetId]: asset } });
}

test.each([
  ["contain", { x: 0, y: 1, scale: 5 / 6 }],
  ["cover", { x: -5, y: 0, scale: 2.5 }],
  ["pixel-match", { x: -1, y: 1, scale: 1 }],
] as const)("centers a reference with the %s fit using integer offsets", (mode, expected) => {
  expect(fitReferenceToCanvas({ width: 6, height: 2 }, { width: 5, height: 5 }, mode)).toEqual(
    expected,
  );
});

test("fit keeps a flush edge at zero when the scale ratio is inexact", () => {
  const source = { width: 11, height: 11 };
  const canvas = { width: 25, height: 25 };
  const expected = { x: 0, y: 0, scale: 25 / 11 };
  expect(fitReferenceToCanvas(source, canvas, "contain")).toEqual(expected);
  expect(fitReferenceToCanvas(source, canvas, "cover")).toEqual(expected);
});

test("cover crops without leaving even a fractional uncovered column", () => {
  const fit = fitReferenceToCanvas({ width: 4, height: 3 }, { width: 5, height: 4 }, "cover");
  expect(fit.x).toBe(0);
  expect(fit.x + fit.scale * 4).toBeGreaterThanOrEqual(5);
});

test("palette extraction retains visible art missed by the bounded sampling grid", () => {
  const image = { width: 512, height: 512, data: new Uint8ClampedArray(512 * 512 * 4) };
  image.data.set([255, 0, 0, 255]);
  expect(extractReferencePalette(fixture(image), "sprite", "ref", 2, () => image)).toEqual([
    clear,
    red,
  ]);
});

test.each([
  ["nearest", "G\nR"],
  ["box", "M\nN"],
  ["median", "R\nG"],
] as const)("pixelates opaque reds and greens with %s", (method, expected) => {
  const project = fixture("RGR\nGRG");
  const result = pixelateReference(project, "sprite", "ref", {
    width: 1,
    height: 2,
    method,
    decodeImage: decodePng,
  });
  expect(toAscii(result, legend)).toBe(expected);
});

test("box filtering weights the exact overlap of non-integer source footprints", () => {
  const result = pixelateReference(fixture("RGR"), "sprite", "ref", {
    width: 2,
    height: 1,
    method: "box",
    decodeImage: decodePng,
  });
  expect(toAscii(result, legend)).toBe("MM");
});

test.each([
  ["nearest", "H"],
  ["box", "r"],
  ["median", "r"],
] as const)("%s handles transparent pixels without bleeding their hidden RGB", (method, want) => {
  const result = pixelateReference(fixture("RH"), "sprite", "ref", {
    width: 1,
    height: 1,
    method,
    decodeImage: decodePng,
  });
  expect(toAscii(result, legend)).toBe(want);
});

test.each(["box", "median"] as const)("%s produces exact clear for zero output alpha", (method) => {
  const result = pixelateReference(fixture("l.H"), "sprite", "ref", {
    width: 1,
    height: 1,
    method,
    decodeImage: decodePng,
  });
  expect([...result.data]).toEqual([0, 0, 0, 0]);
});

test.each([
  [90, true, false, 2, 3, "R.\nGG\n.G"],
  [180, false, true, 3, 2, ".GR\nGG."],
  [270, true, true, 2, 3, ".R\nGG\nG."],
] as const)(
  "rotates a rectangular source %i degrees clockwise before display-axis flips",
  (rotation, flipH, flipV, width, height, expected) => {
    const project = fixture("RG.\n.GG", { rotation, flipH, flipV });
    for (const method of ["nearest", "box", "median"] as const) {
      const result = pixelateReference(project, "sprite", "ref", {
        width,
        height,
        method,
        decodeImage: decodePng,
      });
      expect(toAscii(result, legend)).toBe(expected);
    }
  },
);

test("palette matching uses perceptual distance and keeps exact source alpha", () => {
  const palette = createPalette({ colors: [green, { ...red, name: "Red" }, clear] });
  const result = pixelateReference(fixture("yH."), "sprite", "ref", {
    width: 3,
    height: 1,
    method: "nearest",
    palette,
    decodeImage: decodePng,
  });
  // Olive is equally far from red and green in RGB, but nearest to red in OKLab.
  expect(toAscii(result, legend)).toBe("rH.");
});

test("palette matching can use entry zero in an ordinary RGBA palette", () => {
  const project = fixture("GR");
  const base = { width: 2, height: 1, method: "nearest", decodeImage: decodePng } as const;
  expect(
    toAscii(pixelateReference(project, "sprite", "ref", { ...base, palette: null }), legend),
  ).toBe("GR");
  const palette = createPalette({ colors: [green] });
  expect(toAscii(pixelateReference(project, "sprite", "ref", { ...base, palette }), legend)).toBe(
    "GG",
  );
  expect(() =>
    pixelateReference(project, "sprite", "ref", {
      ...base,
      palette: createPalette({ colors: [clear] }),
    }),
  ).toThrow(/visible.*palette/i);
});

test("pixelation gives the decoder owned input and never aliases its decoded bytes", () => {
  const project = fixture("RG");
  const before = serializeProject(project);
  const decoded = raster("RG");
  const decodeImage = (bytes: Uint8Array) => {
    bytes.fill(0);
    return decoded;
  };
  const options = { width: 2, height: 1, method: "nearest", decodeImage } as const;
  const first = pixelateReference(project, "sprite", "ref", options);
  const second = pixelateReference(project, "sprite", "ref", options);
  expect(second).toEqual(first);
  first.data.fill(0);
  expect(toAscii(second, legend)).toBe("RG");
  expect([...decoded.data]).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
  expect(serializeProject(project)).toBe(before);
});

test("rejects missing IDs and out-of-bounds targets before image decoding", () => {
  const project = fixture("RG");
  const decodeImage = () => {
    throw new Error("The decoder should not run");
  };
  const options = { width: 2, height: 1, method: "nearest", decodeImage } as const;
  expect(() => pixelateReference(project, "missing", "ref", options)).toThrow(/sprite/i);
  expect(() => pixelateReference(project, "sprite", "missing", options)).toThrow(/reference/i);
  expect(() => pixelateReference({ ...project, assets: {} }, "sprite", "ref", options)).toThrow(
    /asset/i,
  );
  expect(() => pixelateReference(project, "sprite", "ref", { ...options, width: 2049 })).toThrow(
    /2048/,
  );
});

test.each([
  [{ width: 1, height: 2, data: new Uint8ClampedArray(8) }, /source dimensions/i],
  [{ width: 2, height: 1, data: new Uint8ClampedArray(4) }, /RGBA bytes/i],
  [{ width: 16385, height: 1, data: new Uint8ClampedArray(4) }, /16384/],
  [{ width: 4097, height: 4097, data: new Uint8ClampedArray(4) }, /64 MiB/],
] as const)("rejects bad decoded geometry or storage (%o)", (image, expected) => {
  expect(() =>
    pixelateReference(fixture("RG"), "sprite", "ref", {
      width: 1,
      height: 1,
      method: "nearest",
      decodeImage: () => image,
    }),
  ).toThrow(expected);
});

test("extracts owned first-seen source colors and reserves the core transparent entry", () => {
  const project = fixture("HGRG", { rotation: 180 });
  const first = extractReferencePalette(project, "sprite", "ref", 3, decodePng);
  expect(first).toEqual([clear, green, red]);
  const color = first[1];
  if (!color) throw new Error("Missing fixture color");
  color.r = 200;
  expect(extractReferencePalette(project, "sprite", "ref", 3, decodePng)).toEqual([
    clear,
    green,
    red,
  ]);
  expect(extractReferencePalette(project, "sprite", "ref", 2, decodePng)).toHaveLength(2);
});

test("accepts wide reference rasters beyond the artwork buffer limit", () => {
  const width = 4096;
  const height = 20;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel++) {
    data[4 * pixel + (pixel % width < width / 2 ? 0 : 1)] = 255;
    data[4 * pixel + 3] = 255;
  }
  const project = fixture({ width, height, data });
  expect(extractReferencePalette(project, "sprite", "ref", 3, decodePng)).toEqual([
    clear,
    red,
    green,
  ]);
  const result = pixelateReference(project, "sprite", "ref", {
    width: 2,
    height: 1,
    method: "box",
    decodeImage: decodePng,
  });
  expect(toAscii(result, legend)).toBe("RG");
});

test.each([
  [{ width: 1920, height: 1080 }, { width: 64, height: 64 }, { width: 64, height: 36 }, 4],
  [{ width: 3, height: 6 }, { width: 32, height: 32 }, { width: 2, height: 4 }, 2],
  [{ width: 16384, height: 1 }, { width: 2048, height: 3 }, { width: 2048, height: 1 }, 1],
  [{ width: 240, height: 480 }, { width: 17, height: 29 }, { width: 8, height: 16 }, 8],
] as const)(
  "suggests an aligned integer canvas and grid for %o inside %o",
  (source, canvas, expected, cell) => {
    expect(referenceGridSuggestion(source, canvas)).toEqual({
      ...expected,
      gridSettings: { w: cell, h: cell, offsetX: 0, offsetY: 0 },
    });
  },
);

test("fit and grid reject dimensions outside source and canvas bounds", () => {
  const valid = { width: 32, height: 32 };
  for (const transform of [
    (source: RasterImageSize, canvas: RasterImageSize) =>
      fitReferenceToCanvas(source, canvas, "contain"),
    referenceGridSuggestion,
  ]) {
    expect(() => transform({ width: 4097, height: 4097 }, valid)).toThrow(/64 MiB/);
    expect(() => transform(valid, { width: 2049, height: 1 })).toThrow(/2048/);
    expect(() => transform({ width: 0.5, height: 1 }, valid)).toThrow();
  }
});

type RasterImageSize = Pick<RasterImage, "width" | "height">;
