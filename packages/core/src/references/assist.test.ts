import { expect, test } from "vitest";
import { History } from "../commands/index.js";
import { composite } from "../compositor/index.js";
import { decodePng, encodePng, exportPng, type RasterImage } from "../formats/index.js";
import {
  type ColorMode,
  createFrame,
  createLayer,
  createPalette,
  createProject,
  createReferenceAsset,
  createReferenceDraft,
  createReferenceLayerCommand,
  createRgbaBuffer,
  createSprite,
  type RgbaBuffer,
  referenceAssistOverlay,
  referenceAssistPalette,
  serializeProject,
} from "../index.js";
import { fromAscii, toAscii } from "../raster/ascii.js";

const clear = { r: 0, g: 0, b: 0, a: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const green = { r: 0, g: 255, b: 0, a: 255 };
const gray = (value: number) => ({ r: value, g: value, b: value, a: 255 });
const legend = {
  ".": clear,
  H: { ...green, a: 0 },
  R: red,
  G: green,
  r: { ...red, a: 128 },
  g: { ...green, a: 128 },
  B: { r: 0, g: 0, b: 255, a: 255 },
  K: gray(0),
  W: gray(255),
  w: gray(128),
  M: { r: 170, g: 85, b: 0, a: 255 },
  N: { r: 85, g: 170, b: 0, a: 255 },
};

function rgba(text: string): RgbaBuffer {
  const result = fromAscii(text, legend, "rgba");
  if (result.colorMode !== "rgba") throw new Error("Expected RGBA fixture");
  return result;
}

function raster({ width, height, data }: RgbaBuffer): RasterImage {
  return { width, height, data };
}

function fixture(source: RgbaBuffer, colorMode: ColorMode = "rgba") {
  const { assetId, asset } = createReferenceAsset(encodePng(raster(source)), "image/png");
  const palette = createPalette({ id: "palette", colors: [clear, green, red] });
  const sprite = createSprite({
    id: "sprite",
    width: source.width,
    height: source.height,
    colorMode,
    paletteId: palette.id,
    layers: [createLayer({ id: "art", locked: true })],
    frames: [createFrame(), createFrame({ index: 1 })],
    references: [
      {
        id: "ref",
        name: "Study",
        assetId,
        x: -3,
        y: 12,
        scale: 0.5,
        rotation: 0,
        flipH: false,
        flipV: false,
        placement: "side",
        tintMode: "grayscale",
        opacity: 30,
        visible: true,
        locked: true,
        sourceInfo: {
          width: source.width,
          height: source.height,
          mime: "image/png",
          hash: assetId,
        },
      },
    ],
  });
  return createProject({ palettes: [palette], sprites: [sprite], assets: { [assetId]: asset } });
}

test.each([
  ["nearest", "G\nR"],
  ["box", "M\nN"],
  ["median", "R\nG"],
] as const)("draft %s uses the exact reference resize without display styling", (method, want) => {
  const project = fixture(rgba("RGR\nGRG"));
  const draft = createReferenceDraft(project, "sprite", "ref", {
    width: 1,
    height: 2,
    method,
    decodeImage: decodePng,
  });
  expect(toAscii(draft, legend)).toBe(want);
});

test("draft palette matching is explicit and keeps sampled alpha", () => {
  const source = rgba("RWrH");
  const project = fixture(source);
  const palette = createPalette({ colors: [{ ...green, name: "Green" }] });
  const options = { width: 4, height: 1, method: "nearest", decodeImage: decodePng } as const;
  expect(createReferenceDraft(project, "sprite", "ref", options)).toEqual(source);
  const matched = createReferenceDraft(project, "sprite", "ref", { ...options, palette });
  expect(toAscii(matched, legend)).toBe("GGgH");
});

test("draft color limiting constrains the full RGBA entries and canonicalizes transparent pixels", () => {
  const source = rgba("RrH");
  const project = fixture(source);
  const before = serializeProject(project);
  const decoded = raster(source);
  const options = {
    width: 3,
    height: 1,
    method: "nearest",
    colorLimit: 2,
    decodeImage: (bytes: Uint8Array) => {
      bytes.fill(0);
      return decoded;
    },
  } as const;
  const first = createReferenceDraft(project, "sprite", "ref", options);
  const second = createReferenceDraft(project, "sprite", "ref", options);
  expect([...second.data]).toEqual([255, 0, 0, 192, 255, 0, 0, 192, 0, 0, 0, 0]);
  expect(first).toEqual(second);
  first.data.fill(0);
  expect(second.data[3]).toBe(192);
  expect(toAscii(source, legend)).toBe("RrH");
  expect(serializeProject(project)).toBe(before);
});

test("palette extraction retains exact first-seen colors plus transparent zero when they fit", () => {
  const source = rgba("HGRrG");
  const first = referenceAssistPalette(source, 5);
  const second = referenceAssistPalette(source, 4);
  expect(first).toEqual([clear, green, red, legend.r]);
  expect(second).toEqual(first);
  const swatch = first[1];
  if (!swatch) throw new Error("Missing fixture swatch");
  swatch.r = 201;
  expect(second).toEqual([clear, green, red, legend.r]);
  expect(toAscii(source, legend)).toBe("HGRrG");
  expect(referenceAssistPalette(rgba("H."), 1)).toEqual([clear]);
});

test("OKLab refinement moves a misclustered median-cut sample to its nearest center", () => {
  const source = createRgbaBuffer(
    4,
    1,
    new Uint8ClampedArray([
      0, 0, 0, 255, 150, 150, 150, 255, 160, 160, 160, 255, 170, 170, 170, 255,
    ]),
  );
  const want = [clear, gray(0), gray(160)];
  expect(referenceAssistPalette(source, 3)).toEqual(want);
  expect(referenceAssistPalette(source, 3)).toEqual(want);
});

test("OKLab cluster means weight repeated pixels and exclude hidden RGB", () => {
  expect(referenceAssistPalette(rgba("KKKWH"), 2)).toEqual([clear, gray(34)]);
});

function highColorReference(): RgbaBuffer {
  const source = createRgbaBuffer(257, 256);
  for (let index = 0; index < source.width * source.height; index++) {
    const offset = index * 4;
    source.data[offset] = index & 255;
    source.data[offset + 1] = (index >>> 8) & 255;
    source.data[offset + 2] = index >>> 16;
    source.data[offset + 3] = 255;
  }
  source.data.set([10, 20, 30, 0]);
  return source;
}

test("palette refinement fits a bounded deterministic sample above 65,536 unique colors", () => {
  const source = highColorReference();
  const first = referenceAssistPalette(source, 8);
  expect(first).toHaveLength(8);
  expect(first[0]).toEqual(clear);
  expect(first.slice(1).every(({ a }) => a === 255)).toBe(true);
  expect(referenceAssistPalette(source, 8)).toEqual(first);
});

test("limited draft maps an entire high-color reference at its original size", () => {
  const source = highColorReference();
  const project = fixture(source);
  const options = {
    width: source.width,
    height: source.height,
    method: "nearest",
    colorLimit: 8,
    decodeImage: decodePng,
  } as const;
  const draft = createReferenceDraft(project, "sprite", "ref", options);
  expect([draft.width, draft.height]).toEqual([257, 256]);
  const sampled = new DataView(draft.data.buffer, draft.data.byteOffset, draft.data.byteLength);
  const palette = new Set<number>();
  let transparent = 0;
  for (let offset = 0; offset < draft.data.length; offset += 4) {
    const color = sampled.getUint32(offset);
    palette.add(color);
    if ((color & 255) === 0) transparent++;
  }
  expect(sampled.getUint32(0)).toBe(0);
  expect(transparent).toBe(1);
  expect(palette.size).toBe(8);
  expect(createReferenceDraft(project, "sprite", "ref", options)).toEqual(draft);
});

test("high-color palette fitting keeps visible colors when the sample grid falls in gaps", () => {
  const source = createRgbaBuffer(512, 512);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 512; x++) {
      // The 128x128 nearest sample takes column 2 in each group of four.
      if (x % 4 === 2) continue;
      source.data.set([x % 256, y, x >>> 8, 1], 4 * (y * source.width + x));
    }
  }
  const colors = referenceAssistPalette(source, 8);
  expect(colors[0]).toEqual(clear);
  expect(colors).toHaveLength(8);
  expect(colors.slice(1).every(({ a }) => a === 1)).toBe(true);
});

test("draft descriptor owns its pixels and adds an exportable cel to the chosen frame in one step", () => {
  const draft = rgba("RG");
  const project = fixture(draft);
  const history = new History(project);
  const before = serializeProject(project);
  const command = createReferenceLayerCommand(project, "sprite", 1, "draft", "draft", draft);
  expect(command.type).toBe("Batch");
  expect(serializeProject(project)).toBe(before);
  expect(toAscii(draft, legend)).toBe("RG");
  draft.data.fill(0);
  history.execute(JSON.parse(JSON.stringify(command)));
  expect(project.sprites[0]?.layers.at(-1)).toMatchObject({
    id: "draft",
    name: "Draft (from ref)",
    type: "image",
    locked: false,
  });
  expect(decodePng(exportPng(project, "sprite", { frames: [0] }))).toEqual(raster(rgba("..")));
  expect(decodePng(exportPng(project, "sprite", { frames: [1] }))).toEqual(raster(rgba("RG")));
  expect(history.undoCount).toBe(1);
  history.undo();
  expect(serializeProject(project)).toBe(before);
});

test("unretainable draft and trace commands reject before changing either history stack", () => {
  const draft = rgba("R");
  const project = fixture(draft);
  const sprite = project.sprites[0];
  if (!sprite) throw new Error("Missing fixture sprite");
  sprite.layers = [createLayer({ id: "art" })];
  const target = { spriteId: sprite.id, layerId: "art", frameIndex: 0 };
  sprite.cels = [{ layerId: "art", frameIndex: 0, x: 0, y: 0, buffer: rgba(".") }];
  for (const id of ["other-a", "other-b"]) {
    const other = createSprite({
      id,
      width: 2048,
      height: 1536,
      paletteId: sprite.paletteId,
      layers: [createLayer({ id: `${id}-art` })],
    });
    // The two 12 MiB owners alone take 64 MiB in the two base64 patch endpoints.
    other.cels = [
      { layerId: `${id}-art`, frameIndex: 0, x: 0, y: 0, buffer: createRgbaBuffer(2048, 1536) },
    ];
    project.sprites.push(other);
  }
  const history = new History(project);
  for (const color of [red, green]) {
    history.execute({ type: "SetPixels", params: { target, pixels: [{ x: 0, y: 0, color }] } });
  }
  history.undo();
  for (const kind of ["draft", "trace"] as const) {
    expect(() => createReferenceLayerCommand(project, "sprite", 0, "new", kind, draft)).toThrow(
      /undo limit.*smaller/i,
    );
  }
  expect(history.undoCount).toBe(1);
  expect(history.redoCount).toBe(1);
  expect(project.sprites[0]?.layers.map(({ id }) => id)).toEqual(["art"]);
  expect(project.sprites[0]?.cels[0]?.buffer.data).toEqual(rgba("R").data);
});

test("layer budget counts new cel bytes in the target mode and linked owners only once", () => {
  const palette = createPalette({ id: "palette", colors: [clear, red] });
  const geometry = { width: 2048, height: 2048, paletteId: palette.id };
  const project = createProject({
    palettes: [palette],
    sprites: [
      createSprite({
        ...geometry,
        id: "art-sprite",
        layers: [createLayer({ id: "art" })],
        frames: [createFrame(), createFrame({ index: 1 })],
      }),
      createSprite({ ...geometry, id: "indexed-sprite", colorMode: "indexed" }),
    ],
  });
  const art = project.sprites[0];
  if (!art) throw new Error("Missing fixture sprite");
  const draft = createRgbaBuffer(2048, 2048);
  const owner = { layerId: "art", frameIndex: 0, x: 0, y: 0, buffer: draft };
  art.cels = [owner, { ...owner, frameIndex: 1, linkedTo: { layerId: "art", frameIndex: 0 } }];
  expect(() => createReferenceLayerCommand(project, art.id, 0, "new", "draft", draft)).toThrow(
    /64 MiB Undo limit/,
  );
  expect(
    createReferenceLayerCommand(project, "indexed-sprite", 0, "new", "draft", draft).type,
  ).toBe("Batch");
});

test("trace detects only four-neighbor edges and exports neither them nor the original reference", () => {
  const draft = rgba("RRRRR\nRGRRR\nRRRRR\nRRRRR\nRRRRR");
  const project = fixture(draft);
  const history = new History(project);
  const before = serializeProject(project);
  const png = exportPng(project, "sprite", { frames: [0] });
  const command = createReferenceLayerCommand(project, "sprite", 0, "trace", "trace", draft);
  expect(serializeProject(project)).toBe(before);
  expect(toAscii(draft, legend)).toBe("RRRRR\nRGRRR\nRRRRR\nRRRRR\nRRRRR");
  history.execute(command);
  const sprite = project.sprites[0];
  if (!sprite) throw new Error("Missing fixture sprite");
  expect(sprite.layers.at(-1)).toMatchObject({ id: "trace", name: "Trace guide", isGuide: true });
  expect(toAscii(composite(sprite, 0), legend)).toBe("RRRRR\nRGR.R\nRR..R\nR...R\nRRRRR");
  expect(exportPng(project, "sprite", { frames: [0] })).toEqual(png);
  expect(exportPng(project, "sprite", { frames: [0], layerIds: ["trace"] })).toEqual(png);
  expect(history.undoCount).toBe(1);
  history.undo();
  expect(serializeProject(project)).toBe(before);
});

test.each(["draft", "trace"] as const)(
  "%s in an indexed sprite uses its actual palette",
  (kind) => {
    const draft = rgba("rHG");
    const project = fixture(draft, "indexed");
    const history = new History(project);
    history.execute(createReferenceLayerCommand(project, "sprite", 0, "new", kind, draft));
    expect(project.sprites[0]?.cels[0]?.buffer).toEqual({
      width: 3,
      height: 1,
      colorMode: "indexed",
      data: new Uint8Array([2, 0, 1]),
    });
  },
);

test("preview blends the draft above art at half opacity and owns the output", () => {
  const art = rgba("RHB");
  const draft = rgba("BRH");
  const result = referenceAssistOverlay(art, draft, "preview");
  expect(result).toEqual({
    width: 3,
    height: 1,
    data: new Uint8ClampedArray([127, 0, 128, 255, 255, 0, 0, 128, 0, 0, 255, 255]),
  });
  result.data.fill(0);
  expect(toAscii(art, legend)).toBe("RHB");
  expect(toAscii(draft, legend)).toBe("BRH");
});

test("difference heat highlights larger and missing-pixel differences while preserving equal pixels", () => {
  const art = rgba("KKRH.");
  const draft = rgba("wWR.R");
  const result = referenceAssistOverlay(raster(art), draft, "difference");
  expect([...result.data]).toEqual([
    96, 24, 0, 255, 192, 48, 0, 255, 255, 0, 0, 255, 0, 255, 0, 0, 255, 64, 0, 192,
  ]);
  const equal = referenceAssistOverlay(raster(art), art, "difference");
  expect(equal).toEqual(raster(art));
  expect(equal.data).not.toBe(art.data);
  expect(toAscii(art, legend)).toBe("KKRH.");
  expect(toAscii(draft, legend)).toBe("wWR.R");
});

test("draft rejects conflicting limits and bad inputs before decoding", () => {
  const project = fixture(rgba("RG"));
  const options = {
    width: 2,
    height: 1,
    method: "nearest",
    decodeImage: () => {
      throw new Error("Unexpected decode");
    },
  } as const;
  expect(() =>
    createReferenceDraft(project, "sprite", "ref", {
      ...options,
      palette: createPalette(),
      colorLimit: 4,
    }),
  ).toThrow(/palette.*color limit|color limit.*palette/i);
  expect(() =>
    createReferenceDraft(project, "sprite", "ref", { ...options, colorLimit: 256.5 }),
  ).toThrow(/color limit.*integer/i);
  expect(() => createReferenceDraft(project, "sprite", "ref", { ...options, width: 2049 })).toThrow(
    /2048/,
  );
  expect(() => createReferenceDraft(project, "sprite", "missing", options)).toThrow(
    /reference does not exist/i,
  );
});

test("palette extraction rejects bad counts and invalid RGBA buffers", () => {
  const source = rgba("R");
  expect(() => referenceAssistPalette(source, 0)).toThrow(/color count.*integer/i);
  expect(() => referenceAssistPalette(source, 1)).toThrow(/at least two colors/i);
  expect(() => referenceAssistPalette({ ...source, width: 2 }, 2)).toThrow(/RGBA byte length/);
});

test("assist layers reject missing targets, duplicate IDs, invalid kinds, and the wrong size", () => {
  const draft = rgba("RG");
  const project = fixture(draft);
  const before = serializeProject(project);
  expect(() => createReferenceLayerCommand(project, "missing", 0, "new", "draft", draft)).toThrow(
    /sprite does not exist/i,
  );
  expect(() => createReferenceLayerCommand(project, "sprite", 2, "new", "draft", draft)).toThrow(
    /frame does not exist/i,
  );
  for (const id of ["art", "ref"]) {
    expect(() => createReferenceLayerCommand(project, "sprite", 0, id, "draft", draft)).toThrow(
      /globally unique/i,
    );
  }
  expect(() =>
    createReferenceLayerCommand(project, "sprite", 0, "new", "bad" as "draft", draft),
  ).toThrow(/draft|trace/);
  expect(() =>
    createReferenceLayerCommand(project, "sprite", 0, "new", "draft", rgba("R")),
  ).toThrow(/dimensions must match/i);
  expect(serializeProject(project)).toBe(before);
});

test("overlay rejects mismatched dimensions, invalid art bytes, and unknown overlay mode", () => {
  const art = raster(rgba("RG"));
  expect(() => referenceAssistOverlay(art, rgba("R"), "preview")).toThrow(/dimensions must match/i);
  expect(() =>
    referenceAssistOverlay({ ...art, data: new Uint8ClampedArray(0) }, rgba("RG"), "preview"),
  ).toThrow(/RGBA bytes/);
  expect(() => referenceAssistOverlay(art, rgba("RG"), "bad" as "preview")).toThrow(
    /preview|difference/,
  );
});
