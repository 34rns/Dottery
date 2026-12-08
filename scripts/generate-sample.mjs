import { writeFile } from "node:fs/promises";
import { encodeNative, exportGif } from "../packages/core/dist/formats/index.js";
import { createCel, createFrame, createLayer, createProject } from "../packages/core/dist/index.js";
import { fromAscii } from "../packages/core/dist/raster/index.js";
import { deduplicateTiles } from "../packages/core/dist/tilemap/index.js";

const legend = {
  ".": { r: 0, g: 0, b: 0, a: 0 },
  I: { r: 32, g: 37, b: 58, a: 255 },
  A: { r: 228, g: 130, b: 73, a: 255 },
  L: { r: 255, g: 205, b: 132, a: 255 },
  B: { r: 75, g: 148, b: 149, a: 255 },
  D: { r: 52, g: 93, b: 108, a: 255 },
};
const art = [
  "............",
  ".....II.....",
  "....IAAI....",
  "...IALLAI...",
  "...IALILAI..",
  "..IIBBBII...",
  "..IDBBBI....",
  "...IBBII....",
  "....II......",
];
const poses = [
  ["....I.I.....", "...II.II...."],
  [".....II.....", ".....III...."],
  ["....I..I....", "....II.II..."],
  [".....II.....", "....III....."],
];
const paletteId = "courier-palette";
const frames = poses.map((_, index) => createFrame({ index, durationMs: 120 }));
const tileArt = [
  "BBBBDDDD",
  "BBBBDDDB",
  "BBBBDDBD",
  "BBBBDDDB",
  "IIIIAAAL",
  "IDDIALLA",
  "IDDIALLA",
  "IIIIAAAL",
];
const tilemap = deduplicateTiles(
  fromAscii(tileArt.join("\n"), legend, "rgba"),
  4,
  4,
  "courier-tiles",
);
const spriteDefaults = { colorMode: "rgba", paletteId, pixelAspect: { x: 1, y: 1 } };
const project = createProject({
  id: "sample-courier",
  name: "Courier Crossing",
  createdAt: "2026-12-08T00:00:00.000Z",
  palettes: [{ id: paletteId, name: "Courtyard", colors: Object.values(legend) }],
  sprites: [
    {
      ...spriteDefaults,
      id: "courier",
      name: "Courier",
      width: 12,
      height: 12,
      gridSettings: { w: 4, h: 4, offsetX: 0, offsetY: 0 },
      layers: [createLayer({ id: "courier-art", name: "Courier artwork" })],
      frames,
      tags: [{ name: "Walk", from: 0, to: 3, direction: "forward", repeat: 0 }],
      cels: poses.map((legs, frameIndex) =>
        createCel({
          layerId: "courier-art",
          frameIndex,
          buffer: fromAscii([...art, ...legs, "............"].join("\n"), legend, "rgba"),
        }),
      ),
    },
    {
      ...spriteDefaults,
      id: "courtyard",
      name: "Courtyard tiles",
      width: 8,
      height: 8,
      gridSettings: { w: 4, h: 4, offsetX: 0, offsetY: 0 },
      layers: [createLayer({ id: "courier-tiles", name: "Courtyard tiles", type: "tilemap" })],
      frames: [createFrame()],
      cels: [],
      tags: [],
      tilemaps: [tilemap],
    },
  ],
});

await writeFile(new URL("../samples/courier.dottery", import.meta.url), encodeNative(project));
await writeFile(
  new URL("../samples/courier-walk.gif", import.meta.url),
  exportGif(project, "courier", { tag: "Walk", scale: 6 }),
);
