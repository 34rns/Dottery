import {
  createCel,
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

/** Original read-only sample; building initial data is separate from editing a live document. */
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
