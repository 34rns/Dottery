import {
  createCel,
  createIndexedBuffer,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  type Project,
} from "@dottery/core";

type Color = readonly [number, number, number, number];

function projectFromPixels(
  name: string,
  width: number,
  height: number,
  colors: readonly Color[],
  data: Uint8ClampedArray,
): Project {
  const palette = createPalette({
    id: "sample-palette",
    name: "Study colors",
    colors: colors.map(([r, g, b, a]) => ({ r, g, b, a })),
  });
  const layer = createLayer({ id: "sample-layer", name: "Artwork" });
  return createProject({
    id: "sample-project",
    name,
    createdAt: "2026-12-07T00:00:00.000Z",
    palettes: [palette],
    sprites: [
      createSprite({
        id: "sample-sprite",
        name,
        width,
        height,
        paletteId: palette.id,
        layers: [layer],
        cels: [
          createCel({
            layerId: layer.id,
            frameIndex: 0,
            buffer: createRgbaBuffer(width, height, data),
          }),
        ],
      }),
    ],
  });
}

/** Original sample; building initial data is separate from editing a live document. */
export function createDemoProject(): Project {
  const colors: Record<string, Color> = {
    ".": [0, 0, 0, 0],
    d: [54, 90, 90, 255],
    a: [207, 134, 68, 255],
    b: [243, 198, 120, 255],
    e: [117, 141, 108, 255],
  };
  const rows = [
    "................",
    "......dddd......",
    ".....d....d.....",
    ".....d....d.....",
    "....dddddddd....",
    "....daaaaabd....",
    "...edaaabbad....",
    "..eedaaabbad.ee.",
    "...edaaaaaad.ee.",
    "....dddddddd.e..",
    ".....dddddd.....",
    "......dddd......",
    ".....eeddee.....",
    "....ee.dd.ee....",
    "...eee.dd.eee...",
    "................",
  ];
  if (rows.some((row) => row.length !== 16)) throw new Error("Invalid sample row");
  const pixels = rows.flatMap((row) =>
    [...row].flatMap((key) => {
      const color = colors[key];
      if (!color) throw new Error("Invalid sample color");
      return [...color];
    }),
  );
  return projectFromPixels(
    "Lantern study",
    16,
    16,
    Object.values(colors),
    new Uint8ClampedArray(pixels),
  );
}

/** Selected only by the explicit e2e boot mode, never by a production URL. */
export function createColorTestProject(alpha = false): Project {
  const colors: Color[] = [
    [255, 0, 0, 255],
    [0, 255, 0, 255],
    [0, 0, 255, 255],
    [255, 255, 255, 255],
    [0, 255, 255, 255],
    [255, 0, 255, 255],
    [255, 255, 0, 255],
    [0, 0, 0, 255],
    [255, 128, 0, 255],
    [128, 0, 255, 255],
    [0, 128, 128, 255],
    [128, 128, 128, 255],
    [32, 64, 96, 255],
    [96, 160, 32, 255],
    [224, 192, 160, 255],
    [64, 32, 16, 255],
  ];
  if (alpha) {
    colors[0] = [0, 0, 0, 0];
    colors[1] = [255, 0, 0, 128];
  }
  return projectFromPixels(
    "Color reference",
    4,
    4,
    [[0, 0, 0, 0], ...colors],
    new Uint8ClampedArray(colors.flatMap((color) => [...color])),
  );
}

/** Empty fixture is reachable only through the explicit e2e boot mode. */
export function createDrawingTestProject(): Project {
  return projectFromPixels(
    "Drawing reference",
    16,
    16,
    [
      [0, 0, 0, 0],
      [54, 90, 90, 255],
      [207, 134, 68, 255],
    ],
    new Uint8ClampedArray(16 * 16 * 4),
  );
}

/** Named palette references exercise metadata at the drawing adapter boundary. */
export function createNamedDrawingTestProject(indexed = false): Project {
  const palette = createPalette({
    id: "named-palette",
    colors: [
      { name: "Clear", r: 0, g: 0, b: 0, a: 0 },
      { name: "Ink", r: 54, g: 90, b: 90, a: 255 },
      { name: "Clay", r: 207, g: 134, b: 68, a: 255 },
    ],
  });
  const layer = createLayer({ id: "named-layer", name: "Artwork" });
  return createProject({
    id: "named-project",
    name: "Named drawing reference",
    createdAt: "2026-12-07T00:00:00.000Z",
    palettes: [palette],
    sprites: [
      createSprite({
        id: "named-sprite",
        name: "Named drawing reference",
        width: 16,
        height: 16,
        paletteId: palette.id,
        colorMode: indexed ? "indexed" : "rgba",
        layers: [layer],
        cels: [
          createCel({
            layerId: layer.id,
            frameIndex: 0,
            buffer: indexed ? createIndexedBuffer(16, 16) : createRgbaBuffer(16, 16),
          }),
        ],
      }),
    ],
  });
}
