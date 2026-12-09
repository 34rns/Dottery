import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { glyphs, logoRows, palette, tagline, wordmarkRows } from "../branding/brand-art.mjs";
import {
  decodeNative,
  decodePng,
  encodeNative,
  encodePng,
  exportPng,
} from "../packages/core/dist/formats/index.js";
import {
  createCel,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../packages/core/dist/index.js";
import { fillRect, toAscii } from "../packages/core/dist/raster/index.js";

const markSize = 16;
const target = { spriteId: "dottery-mark", layerId: "mark-pixels", frameIndex: 0 };
const cli = fileURLToPath(new URL("../packages/cli/dist/main.js", import.meta.url));
const brand = new URL("../branding/", import.meta.url);
const web = new URL("../apps/web/public/", import.meta.url);
const colors = Object.fromEntries(
  Object.entries(palette).map(([key, hex]) => [
    key,
    {
      r: Number.parseInt(hex.slice(1, 3), 16),
      g: Number.parseInt(hex.slice(3, 5), 16),
      b: Number.parseInt(hex.slice(5, 7), 16),
      a: 255,
    },
  ]),
);
const legend = { ...colors, ".": { r: 0, g: 0, b: 0, a: 0 } };

async function drawLogo() {
  assert.equal(logoRows.length, markSize);
  const pixels = [];
  for (const [y, row] of logoRows.entries()) {
    assert.equal(row.length, markSize);
    for (const [x, key] of Array.from(row).entries()) {
      if (key === ".") continue;
      assert(Object.hasOwn(colors, key), `Unknown color ${key} at (${x}, ${y})`);
      pixels.push({ x, y, color: colors[key] });
    }
  }

  const paletteId = "dottery-brand";
  const project = createProject({
    id: "dottery-brand-mark",
    name: "Dottery brand mark",
    createdAt: "2026-12-09T00:00:00.000Z",
    palettes: [
      createPalette({ id: paletteId, name: "Dottery brand", colors: Object.values(colors) }),
    ],
    sprites: [
      createSprite({
        id: target.spriteId,
        name: "Dotted D",
        paletteId,
        width: markSize,
        height: markSize,
        layers: [createLayer({ id: target.layerId, name: "Mark" })],
        cels: [
          createCel({
            layerId: target.layerId,
            frameIndex: target.frameIndex,
            buffer: createRgbaBuffer(markSize, markSize),
          }),
        ],
      }),
    ],
  });

  const directory = await mkdtemp(join(tmpdir(), "dottery-brand-"));
  try {
    await writeFile(join(directory, "blank.dottery"), encodeNative(project));
    const recipe = {
      project: "blank.dottery",
      label: "Draw Dottery mark",
      operations: [{ type: "SetPixels", params: { target, pixels } }],
      exports: [
        { format: "native", out: "logo.dottery" },
        { format: "png", out: "logo.png", spriteId: target.spriteId, frames: [target.frameIndex] },
      ],
    };
    const recipePath = join(directory, "draw-logo.json");
    await writeFile(recipePath, JSON.stringify(recipe));
    process.stdout.write(
      execFileSync(process.execPath, [cli, "run", recipePath], { encoding: "utf8" }),
    );
    const [native, png] = await Promise.all([
      readFile(join(directory, "logo.dottery")),
      readFile(join(directory, "logo.png")),
    ]);
    const rows = toAscii({ ...decodePng(png), colorMode: "rgba" }, legend).split("\n");
    assert.deepEqual(rows, logoRows, "The CLI export must match the authored mark cell for cell");
    return { native, png, rows, project: decodeNative(native) };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function bitmap(rows, ink) {
  const runs = [];
  for (const [y, row] of rows.entries()) {
    for (let x = 0; x < row.length; ) {
      const key = row[x];
      let end = x + 1;
      while (row[end] === key) end++;
      if (key !== ".") runs.push({ x, y, width: end - x, key: ink ?? key });
      x = end;
    }
  }
  return { width: rows[0].length, height: rows.length, runs };
}

function lettering(text, ink) {
  const letters = Array.from(text, (character) => {
    if (character === " ") return ["..."];
    assert(Object.hasOwn(glyphs, character), `Missing glyph: ${character}`);
    return glyphs[character].split("/");
  });
  const height = Math.max(...letters.map((letter) => letter.length));
  const rows = Array.from({ length: height }, (_, y) =>
    letters.map((letter) => letter[y] ?? ".".repeat(letter[0].length)).join("."),
  );
  return bitmap(rows, ink);
}

function svg({ width, height, runs }, title) {
  const shapes = runs.map(
    ({ x, y, width, key }) =>
      `  <rect x="${x}" y="${y}" width="${width}" height="1" fill="${palette[key]}"/>`,
  );
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">`,
    `  <title>${title}</title>`,
    ...shapes,
    "</svg>",
    "",
  ].join("\n");
}

function surface(width, height, background) {
  const canvas = createRgbaBuffer(width, height);
  const rect = (x, y, width, height, key) => fillRect(canvas, { x, y, width, height }, colors[key]);
  rect(0, 0, width, height, background);
  return {
    rect,
    paint(image, x, y, scale) {
      for (const run of image.runs)
        rect(x + run.x * scale, y + run.y * scale, run.width * scale, scale, run.key);
    },
    png: () => encodePng({ width, height, data: canvas.data }),
  };
}

function paddedIcon(logo, size, scale) {
  const canvas = surface(size, size, "S");
  const inset = (size - logo.width * scale) / 2;
  canvas.paint(logo, inset, inset, scale);
  return canvas.png();
}

function favicon(entries) {
  const header = Buffer.alloc(6 + 16 * entries.length);
  header.writeUInt16LE(1, 2); // Icon, not cursor.
  header.writeUInt16LE(entries.length, 4);
  let offset = header.length;
  for (const [index, { size, png }] of entries.entries()) {
    const entry = 6 + 16 * index;
    header[entry] = size;
    header[entry + 1] = size;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries.map(({ png }) => png)]);
}

function shareCard(width, height, logo, wordmark) {
  const { rect, paint, png } = surface(width, height, "I");
  const x = 84;
  const y = height / 2 - 164;
  const grid = 360;
  const gridX = width - 460;
  const gridY = (height - grid) / 2;

  rect(x, 72, width - 2 * x, 2, "S");
  rect(x, height - 74, width - 2 * x, 2, "S");
  rect(x, y + 6, 9, 9, "M");
  paint(lettering("LOCAL PIXEL EDITOR", "C"), x + 21, y, 3);
  paint(wordmark, x, y + 60, 12);
  const subtitle = lettering(tagline, "P");
  assert(x + subtitle.width * 4 < gridX, "Tagline overlaps the artwork panel");
  paint(subtitle, x, y + 188, 4);

  let chipX = x;
  const chipY = y + 256;
  for (const label of ["SPRITES", "TILEMAPS", "MCP"]) {
    const text = lettering(label, "P");
    const chipWidth = text.width * 3 + 43;
    rect(chipX, chipY, chipWidth, 39, "S");
    rect(chipX + 12, chipY + 16, 6, 6, "M");
    paint(text, chipX + 30, chipY + 9, 3);
    chipX += chipWidth + 12;
  }

  // One grid cell of breathing room surrounds the 16×16 source.
  rect(gridX, gridY, grid, grid, "S");
  for (let line = 20; line < grid; line += 20) {
    rect(gridX + line, gridY, 1, grid, "I");
    rect(gridX, gridY + line, grid, 1, "I");
  }
  paint(logo, gridX + 20, gridY + 20, 20);
  rect(gridX - 7, gridY - 7, 30, 2, "C");
  rect(gridX - 7, gridY - 5, 2, 28, "C");
  rect(gridX + grid - 23, gridY + grid + 5, 30, 2, "C");
  rect(gridX + grid + 5, gridY + grid - 23, 2, 28, "C");
  for (const [index, key] of ["C", "H", "M", "P"].entries())
    rect(gridX + grid - 72 + 20 * index, gridY + grid + 21, 12, 12, key);

  return png();
}

const { native, png, rows, project } = await drawLogo();
const logo = bitmap(rows);
const wordmark = bitmap(wordmarkRows, "P");
const markSvg = svg(logo, "Dottery mark");
const scaled = (scale) =>
  exportPng(project, target.spriteId, { scale, frames: [target.frameIndex] });
const icons = [
  { src: "icon-192.png", size: 192, purpose: "any" },
  { src: "icon-512.png", size: 512, purpose: "any" },
  { src: "icon-maskable-192.png", size: 192, purpose: "maskable" },
  { src: "icon-maskable-512.png", size: 512, purpose: "maskable" },
];
const manifest = {
  name: "Dottery",
  short_name: "Dottery",
  description: tagline,
  start_url: "./",
  scope: "./",
  display: "standalone",
  theme_color: palette.I,
  background_color: palette.I,
  icons: icons.map(({ src, size, purpose }) => ({
    src,
    sizes: `${size}x${size}`,
    type: "image/png",
    purpose,
  })),
};

const brandFiles = {
  "logo.dottery": native,
  "logo.svg": markSvg,
  "wordmark.svg": svg(wordmark, "Dottery"),
  "logo-pixel.png": png,
  "logo-pixel-4x.png": scaled(4),
  "logo-pixel-8x.png": scaled(8),
  "logo-pixel-16x.png": scaled(16),
  "app-icon-1024.png": scaled(64),
  "social-preview.png": shareCard(1280, 640, logo, wordmark),
};
const webFiles = {
  "logo.svg": markSvg,
  "favicon.ico": favicon([
    { size: 16, png },
    { size: 32, png: scaled(2) },
    { size: 48, png: scaled(3) },
  ]),
  "apple-touch-icon.png": paddedIcon(logo, 180, 10),
  "manifest.webmanifest": `${JSON.stringify(manifest, null, 2)}\n`,
  "og-image.png": shareCard(1200, 630, logo, wordmark),
  ...Object.fromEntries(
    icons.map(({ src, size, purpose }) => [
      src,
      // Keep the square's diagonal inside the central 80%-diameter maskable safe circle.
      purpose === "maskable"
        ? paddedIcon(logo, size, Math.floor((size * 0.8) / (markSize * Math.SQRT2)))
        : scaled(size / markSize),
    ]),
  ),
};

await mkdir(web, { recursive: true });
await Promise.all([
  ...Object.entries(brandFiles).map(([name, data]) => writeFile(new URL(name, brand), data)),
  ...Object.entries(webFiles).map(([name, data]) => writeFile(new URL(name, web), data)),
]);
console.log("Generated Dottery branding and browser assets.");
