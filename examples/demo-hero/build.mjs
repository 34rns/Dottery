import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serializeBuffer } from "../../packages/core/dist/commands/index.js";
import {
  decodeNative,
  encodeNative,
  encodePng,
  exportPng,
} from "../../packages/core/dist/formats/index.js";
import {
  createFrame,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  referenceHash,
} from "../../packages/core/dist/index.js";
import { fillRect } from "../../packages/core/dist/raster/index.js";

const swatches = {
  ink: "182536",
  shadow: "2b4352",
  deep: "284f55",
  pine: "396e64",
  fern: "569375",
  leaf: "83ba85",
  spark: "bdde9d",
  coat: "377d87",
  rim: "66b6a8",
  dusk: "535975",
  clay: "995760",
  salmon: "d98270",
  gold: "f2b971",
  cream: "fff0b9",
  path: "957368",
  stone: "676d7b",
  pale: "aab2a6",
  water: "34667e",
  foam: "66a5a7",
};
const colors = Object.fromEntries(
  Object.entries(swatches).map(([name, hex]) => {
    const bytes = Buffer.from(hex, "hex");
    return [name, { r: bytes[0], g: bytes[1], b: bytes[2], a: 255 }];
  }),
);
const paint = (image, x, y, width, height, key) =>
  fillRect(image, { x, y, width, height }, colors[key]);
const image = (width, height) => createRgbaBuffer(width, height);
const png = ({ width, height, data }) => encodePng({ width, height, data });

function drawHero(buffer, x, y, pose) {
  const { bob, left, right, sway, glow } = pose;
  const box = (a, b, w, h, color) => paint(buffer, x + a, y + b + bob, w, h, color);
  paint(buffer, x + 8, y + 27, 16, 2, "shadow");
  box(10 + left, 23 - bob, 5, 4, "ink");
  box(18 + right, 23 - bob, 5, 4, "ink");
  box(10 + left, 24 - bob, 4, 2, "dusk");
  box(19 + right, 24 - bob, 3, 2, "dusk");
  box(8 + sway, 16, 17, 8, "ink");
  box(9 + sway, 17, 15, 6, "coat");
  box(10, 16, 13, 2, "rim");
  box(11, 20, 3, 2, "deep");
  box(16, 20, 1, 3, "rim");
  box(7, 8, 18, 9, "ink");
  box(9, 5, 14, 5, "ink");
  box(11, 3, 10, 3, "ink");
  box(9, 8, 14, 8, "coat");
  box(11, 5, 10, 4, "rim");
  box(12, 4, 7, 2, "fern");
  box(10, 9, 12, 6, "cream");
  box(11, 10, 10, 5, "gold");
  box(12, 11, 2, 2, "ink");
  box(19, 11, 2, 2, "ink");
  box(15, 13, 3, 1, "clay");
  box(8, 15, 16, 2, "salmon");
  box(18, 16, 4, 2, "clay");
  box(21 + sway, 17, 4, 4, "clay");
  box(24 + sway, 19, 5, 6, "ink");
  box(25 + sway, 20, 3, 4, glow ? "cream" : "gold");
  box(26 + sway, 20, 1, 2, glow ? "spark" : "salmon");
}

const poses = [
  [0, 0, 0, 0, 0],
  [-1, 0, 0, 0, 1],
  [-1, 0, 0, 1, 0],
  [0, 0, 0, 1, 1],
  [0, -2, 2, 1, 1],
  [0, -1, 1, 0, 1],
  [-1, 0, 1, 0, 0],
  [0, 2, -2, -1, 0],
  [0, 1, -1, -1, 1],
  [-1, 1, 0, 0, 1],
].map(([bob, left, right, sway, glow]) => ({ bob, left, right, sway, glow }));

function terrain(kind) {
  const tile = image(16, 16);
  paint(tile, 0, 0, 16, 16, kind === 3 ? "water" : "fern");
  if (kind === 1) {
    paint(tile, 0, 3, 16, 10, "path");
    paint(tile, 0, 4, 16, 1, "gold");
    paint(tile, 0, 11, 16, 2, "clay");
  } else if (kind === 2) {
    paint(tile, 0, 0, 16, 16, "path");
    paint(tile, 0, 3, 16, 1, "gold");
  }
  const color = ["leaf", "salmon", "stone", "foam"][kind];
  for (const [x, y] of [
    [2, 2],
    [9, 7],
    [4, 10],
    [12, 3],
    [14, 14],
    [1, 13],
  ]) {
    paint(tile, x, y, (y % 2) + 1, 1, color);
    if (kind === 0) paint(tile, x, y + 1, 1, 2, "pine");
  }
  if (kind === 3) for (const y of [5, 12]) paint(tile, 4, y, 6, 1, "foam");
  return tile;
}

function tree(buffer, x, y, height) {
  paint(buffer, x - 4, y + height - 3, 19, 3, "pine");
  paint(buffer, x + 3, y + height - 8, 5, 7, "ink");
  paint(buffer, x + 4, y + height - 8, 2, 6, "path");
  for (let row = 0; row < height - 7; row++) {
    const radius = Math.min(8, 1 + Math.floor((row % 7) / 2) + Math.floor(row / 4));
    paint(buffer, x + 5 - radius, y + row, radius * 2 + 1, 1, "deep");
    paint(buffer, x + 5 - radius, y + row, radius + 1, 1, row % 7 < 2 ? "leaf" : "pine");
  }
}

const tiles = [0, 1, 2, 3].map(terrain);
const reference = image(128, 128);
paint(reference, 0, 0, 128, 128, "ink");
paint(reference, 3, 3, 122, 122, "cream");
paint(reference, 8, 8, 112, 105, "deep");
for (let y = 12; y < 112; y += 8) paint(reference, 8, y, 112, 1, "pine");
const sketch = image(32, 32);
drawHero(sketch, 0, 0, poses[1]);
for (let y = 0; y < 32; y++) {
  for (let x = 0; x < 32; x++) {
    const pixel = (y * 32 + x) * 4;
    if (!sketch.data[pixel + 3]) continue;
    const shade = Object.keys(colors).find(
      (key) =>
        colors[key].r === sketch.data[pixel] &&
        colors[key].g === sketch.data[pixel + 1] &&
        colors[key].b === sketch.data[pixel + 2],
    );
    paint(reference, 16 + x * 3, 8 + y * 3, 3, 3, shade);
  }
}
for (const [index, key] of ["ink", "deep", "coat", "rim", "salmon", "gold", "cream"].entries()) {
  paint(reference, 13 + index * 15, 116, 12, 5, key);
}
const referenceBytes = png(reference);
const palette = createPalette({
  id: "trail-palette",
  name: "Lantern Trail",
  colors: Object.values(colors),
});
const layer = (id, name, type = "image") => createLayer({ id, name, type });
const hero = createSprite({
  id: "hero",
  name: "Tern the lantern keeper",
  width: 32,
  height: 32,
  paletteId: palette.id,
  layers: [layer("hero-ink", "Tern · pose art")],
  frames: poses.map((_, index) => createFrame({ index, durationMs: index < 4 ? 160 : 90 })),
});
const atlas = createSprite({
  id: "tiles",
  name: "Trail tiles · 16 px",
  width: 64,
  height: 16,
  paletteId: palette.id,
  layers: [layer("tiles-grid", "Trail tiles", "tilemap")],
});
const scene = createSprite({
  id: "scene",
  name: "Lantern Trail",
  width: 96,
  height: 64,
  paletteId: palette.id,
  layers: [
    layer("scene-grid", "Trail terrain", "tilemap"),
    layer("scene-art", "Trees and trail sign"),
  ],
});
const project = createProject({
  id: "demo-hero",
  name: "Lantern Trail",
  createdAt: "2026-12-09T00:00:00.000Z",
  artBrief: {
    subject: "A lantern keeper walks a quiet forest trail",
    purpose: "game-character",
    canvasSize: { width: 32, height: 32 },
    mood: "Quiet dusk",
    animationNeeds: "Four-frame idle and six-frame walk",
  },
  palettes: [palette],
  sprites: [hero, atlas, scene],
});
const operations = [];
const setCel = (spriteId, layerId, frameIndex, buffer) => ({
  type: "SetCel",
  params: { target: { spriteId, layerId, frameIndex }, buffer: serializeBuffer(buffer) },
});
for (const [frame, pose] of poses.entries()) {
  const buffer = image(32, 32);
  drawHero(buffer, 0, 0, pose);
  operations.push(setCel("hero", "hero-ink", frame, buffer));
}
for (const [name, from, to] of [
  ["Idle", 0, 3],
  ["Walk", 4, 9],
]) {
  operations.push({
    type: "CreateTag",
    params: { spriteId: "hero", tag: { name, from, to, direction: "forward", repeat: 0 } },
  });
}
const assetId = referenceHash(referenceBytes);
operations.push({
  type: "AddReference",
  params: {
    spriteId: "hero",
    reference: {
      id: "tern-study",
      name: "Tern · color study",
      assetId,
      x: 0,
      y: 0,
      scale: 0.25,
      rotation: 0,
      flipH: false,
      flipV: false,
      opacity: 75,
      placement: "side",
      locked: false,
      visible: true,
      sourceInfo: { width: 128, height: 128, mime: "image/png", hash: assetId },
    },
    asset: {
      mime: "image/png",
      encoding: "base64",
      data: Buffer.from(referenceBytes).toString("base64"),
    },
  },
});
function setTiles(spriteId, layerId, columns, rows, layout) {
  return {
    type: "SetTilemap",
    params: {
      spriteId,
      map: {
        layerId,
        columns,
        rows,
        tileWidth: 16,
        tileHeight: 16,
        tiles: tiles.map(serializeBuffer),
        cells: layout.map((tileIndex) => ({
          tileIndex,
          flipX: false,
          flipY: false,
          rotate90: false,
        })),
      },
    },
  };
}
operations.push(setTiles("tiles", "tiles-grid", 4, 1, [0, 1, 2, 3]));
operations.push(
  setTiles(
    "scene",
    "scene-grid",
    6,
    4,
    [0, 0, 0, 0, 3, 3, 0, 0, 0, 0, 3, 3, 1, 1, 1, 2, 2, 1, 0, 0, 0, 0, 0, 0],
  ),
);
const foreground = image(96, 64);
for (const [x, y, height] of [
  [2, 4, 24],
  [12, 2, 29],
  [20, 8, 21],
  [58, 5, 22],
  [78, 34, 26],
  [6, 40, 22],
])
  tree(foreground, x, y, height);
paint(foreground, 61, 32, 2, 12, "ink");
paint(foreground, 55, 31, 15, 7, "ink");
paint(foreground, 56, 32, 13, 5, "gold");
paint(foreground, 60, 34, 6, 1, "clay");
paint(foreground, 65, 33, 2, 3, "clay");
drawHero(foreground, 28, 17, poses[4]);
for (const [x, y] of [
  [22, 39],
  [73, 13],
  [25, 15],
  [69, 47],
  [84, 26],
]) {
  paint(foreground, x, y, 2, 1, "cream");
  paint(foreground, x, y + 1, 1, 1, "gold");
}
operations.push(setCel("scene", "scene-art", 0, foreground));

const work = await mkdtemp(join(tmpdir(), "dottery-demo-"));
const out = new URL("./", import.meta.url);
try {
  await writeFile(join(work, "blank.dottery"), encodeNative(project));
  await writeFile(
    join(work, "draw.json"),
    JSON.stringify({
      project: "blank.dottery",
      label: "Draw Lantern Trail",
      operations,
      exports: [{ format: "native", out: "demo.dottery" }],
    }),
  );
  const launcher = fileURLToPath(new URL("../../scripts/dottery.mjs", import.meta.url));
  execFileSync(process.execPath, [launcher, "run", join(work, "draw.json")], { stdio: "inherit" });
  const bytes = await readFile(join(work, "demo.dottery"));
  const finished = decodeNative(bytes);
  const character = finished.sprites.find(({ id }) => id === "hero");
  assert.deepEqual(
    character.tags.map(({ name, from, to }) => [name, from, to]),
    [
      ["Idle", 0, 3],
      ["Walk", 4, 9],
    ],
  );
  assert.equal(
    new Set(
      poses.map((_, frame) => referenceHash(exportPng(finished, "hero", { frames: [frame] }))),
    ).size,
    10,
  );
  assert.equal(finished.sprites.find(({ id }) => id === "scene").tilemaps[0].tileWidth, 16);
  await writeFile(new URL("demo.dottery", out), bytes);
  await writeFile(new URL("reference.png", out), referenceBytes);
  console.log(
    "Built Lantern Trail: ten distinct poses, four terrain tiles, and an original color study.",
  );
} finally {
  await rm(work, { recursive: true, force: true });
}
