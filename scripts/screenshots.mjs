import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeGifFrames } from "../packages/core/dist/formats/animation.js";
import { decodeNative, decodePng, encodePng } from "../packages/core/dist/formats/index.js";
import { createProject, serializeProject } from "../packages/core/dist/index.js";
import { startDaemon } from "../packages/daemon/dist/index.js";

const requireWeb = createRequire(new URL("../apps/web/package.json", import.meta.url));
const requireMcp = createRequire(new URL("../packages/mcp/package.json", import.meta.url));
const { chromium, expect } = requireWeb("@playwright/test");
const { Client } = requireMcp("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = requireMcp("@modelcontextprotocol/sdk/client/stdio.js");
const out = new URL("../docs/media/", import.meta.url);
const sample = decodeNative(
  await readFile(new URL("../examples/demo-hero/demo.dottery", import.meta.url)),
);
const configDir = await mkdtemp(join(tmpdir(), "dottery-media-"));
const configPath = join(configDir, "daemon.json");
const viewport = { width: 1440, height: 900 };
const captures = new Map();
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

async function serveEditor() {
  const root = new URL("../apps/web/dist/", import.meta.url);
  const files = new Map();
  for (const directory of ["", "assets/"]) {
    for (const entry of await readdir(new URL(directory, root), { withFileTypes: true })) {
      if (entry.isFile() && mime[extname(entry.name)]) {
        const path = `${directory}${entry.name}`;
        files.set(`/${path}`, {
          type: mime[extname(path)],
          data: await readFile(new URL(path, root)),
        });
      }
    }
  }
  const server = createServer((request, response) => {
    const pathname = request.url?.split("?", 1)[0];
    const file = files.get(pathname === "/" ? "/index.html" : pathname);
    if (!file) response.writeHead(404).end();
    else response.writeHead(200, { "content-type": file.type }).end(file.data);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

function checkRaster(name, { width, height, data }) {
  assert(width > 0 && height > 0, `${name}: empty raster`);
  const seen = new Set();
  for (let i = 0; i < data.length; i += 388) {
    seen.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
    if (seen.size >= 32) break;
  }
  assert(seen.size >= 32, `${name}: insufficient pixel variation`);
}

async function screenshot(page, name, theme) {
  await page.mouse.move(1350, 880);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator(".drawing-error")).toHaveCount(0);
  const key = `${name}${theme === "light" ? "-light" : ""}.png`;
  const image = decodePng(await page.screenshot({ animations: "disabled" }));
  assert.deepEqual([image.width, image.height], [2880, 1800], key);
  checkRaster(key, image);
  captures.set(key, encodePng(image));
}

async function animationFrame(page, durationMs = 220) {
  const source = decodePng(await page.screenshot({ scale: "css", animations: "disabled" }));
  const width = source.width / 2;
  const height = source.height / 2;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * 2 * source.width + x * 2) * 4;
      data.set(source.data.subarray(offset, offset + 4), (y * width + x) * 4);
    }
  }
  return { durationMs, image: { width, height, data } };
}

function gif(name, frames) {
  assert(frames.length >= 3, `${name}: too few frames`);
  assert(
    frames.some(({ image }) => !Buffer.from(image.data).equals(Buffer.from(frames[0].image.data))),
    `${name}: no motion`,
  );
  const bytes = encodeGifFrames(frames, 0, 127, 80);
  assert(bytes.byteLength < 3_000_000, `${name}: GIF exceeds 3 MB`);
  captures.set(`${name}.gif`, bytes);
}

const { server, url } = await serveEditor();
let daemon;
let browser;
try {
  daemon = await startDaemon({ port: 0, configPath, allowedOrigins: [url] });
  browser = await chromium.launch();
  for (const theme of ["dark", "light"]) {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 2,
      colorScheme: theme,
      locale: "en-US",
      timezoneId: "UTC",
    });
    await context.addInitScript(() => {
      let seed = 1729;
      Math.random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      localStorage.setItem(
        "dottery.beginner.v1",
        JSON.stringify({ mode: "pro", welcomeSeen: true, reducedMotion: false, textScale: 100 }),
      );
    });
    const project = createProject({ ...sample, id: `lantern-${theme}` });
    const response = await fetch(`${daemon.url}/api/projects`, {
      method: "POST",
      headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
      body: JSON.stringify({ snapshot: serializeProject(project) }),
    });
    assert(response.ok, await response.text());
    const page = await context.newPage();
    const tool = (name) => page.getByRole("button", { name, exact: true });
    const active = (name) => page.getByLabel(name, { exact: true });
    const canvas = page.getByTestId("sprite-canvas");
    const cursor = page.getByTestId("ai-watch-cursor");
    const projectUrl = `${url}/?daemon=${encodeURIComponent(daemon.url)}&project=${project.id}`;
    const client = new Client({ name: "lantern-media", version: "1" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          fileURLToPath(new URL("../packages/mcp/dist/main.js", import.meta.url)),
          "--daemon-url",
          daemon.url,
          "--config",
          configPath,
          "--name",
          "studio-assistant",
        ],
      }),
    );
    const switchSprite = async (id) => {
      await active("Active sprite").selectOption(id);
      await expect(active("Active sprite")).toHaveValue(id);
      await tool("Fit canvas").click();
    };
    const frameAt = async (index) => {
      await page.getByRole("button", { name: new RegExp(`^Select frame ${index + 1},`) }).click();
    };
    const call = async (name, args) => {
      const reply = await client.callTool({
        name: `dottery_${name}`,
        arguments: { project_id: project.id, ...args },
      });
      assert(!reply.isError, JSON.stringify(reply.content));
    };
    try {
      await page.goto(projectUrl, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("status", { name: "Document connection" })).toHaveText(
        "Shared document",
      );
      if (theme === "light") {
        await tool("Settings").click();
        const settings = page.getByRole("dialog", { name: "Settings", exact: true });
        await settings.getByRole("combobox", { name: "Theme", exact: true }).selectOption("light");
        await settings.getByRole("button", { name: "Save", exact: true }).click();
      }
      await expect(page.locator(".editor-shell")).toHaveAttribute("data-theme", theme);
      await expect(canvas).toHaveAttribute("data-zoom", /\d+/);
      await active("Pixel grid").uncheck();
      await switchSprite("scene");
      await screenshot(page, "editor-overview", theme);
      await active("Active layer").selectOption("scene-grid");
      const tileset = page.getByRole("region", { name: "Tileset tools" });
      await expect(tileset).toContainText("4 tiles");
      await tileset.getByText("4 tiles", { exact: false }).first().scrollIntoViewIfNeeded();
      await screenshot(page, "tilemap", theme);
      await switchSprite("hero");
      await page.getByText("Tern · color study", { exact: true }).first().waitFor();
      await screenshot(page, "reference-layer", theme);

      const referenceFrames = theme === "dark" ? [await animationFrame(page, 480)] : [];
      await tool("Trace guide").click();
      await screenshot(page, "reference-trace", theme);
      if (theme === "dark") referenceFrames.push(await animationFrame(page, 420));
      await tool("Create draft layer").click();
      await expect(
        active("Active layer")
          .locator("option")
          .filter({ hasText: /Draft \(from ref\)/ }),
      ).toHaveCount(1);
      if (theme === "dark") {
        referenceFrames.push(await animationFrame(page, 720));
        gif("reference-to-sprite", referenceFrames);
      }
      await tool("Undo").click();
      await tool("Undo").click();

      await active("Playback tag").selectOption("Walk");
      await frameAt(4);
      await screenshot(page, "timeline-animation", theme);
      if (theme === "dark") {
        const frames = [];
        await tool("Play animation").click();
        for (let index = 0; index < 5; index++) frames.push(await animationFrame(page, 130));
        await tool("Pause animation").click();
        gif("animation-playback", frames);
      }
      await page.getByText("File", { exact: true }).click();
      await tool("Sprite Sheet Maker").click();
      const sheet = page.getByRole("dialog", { name: "Sprite Sheet Maker", exact: true });
      await sheet.getByRole("combobox", { name: "Layout", exact: true }).selectOption("grid");
      await sheet.getByLabel("Columns", { exact: true }).fill("5");
      await sheet.getByRole("combobox", { name: "Engine", exact: true }).selectOption("phaser");
      await expect(sheet.getByRole("status")).toHaveText("10 frames · 160 × 64 px");
      await expect(
        sheet.getByRole("link", { name: /Download .*\.phaser\.json/ }).first(),
      ).toBeVisible();
      await sheet.getByRole("combobox", { name: /Preview zoom/ }).selectOption("2");
      await screenshot(page, "spritesheet-export", theme);
      await page.keyboard.press("Escape");

      await page
        .getByRole("region", { name: "Palette panel", exact: true })
        .scrollIntoViewIfNeeded();
      await screenshot(page, "palette-tools", theme);
      const watch = page.getByRole("region", { name: "Watch dock", exact: true });
      await watch.getByLabel("Playback speed").selectOption("cinematic");
      await watch.getByLabel("Pixels per second", { exact: true }).fill("8");
      await frameAt(0);
      await call("draw_line", {
        sprite_id: "hero",
        layer: "hero-ink",
        frame: 0,
        x1: 4,
        y1: 26,
        x2: 15,
        y2: 30,
        color: "#f2b971",
        watch: true,
      });
      await expect(cursor).toContainText("studio-assistant");
      await watch.getByRole("button", { name: "Pause", exact: true }).click();
      await screenshot(page, "ai-watch-mode", theme);
      if (theme === "dark") {
        const frames = [await animationFrame(page)];
        for (let index = 0; index < 3; index++) {
          await watch.getByRole("button", { name: "Step", exact: true }).click();
          frames.push(await animationFrame(page));
        }
        frames.push(await animationFrame(page, 500));
        gif("ai-draws-live", frames);
      }
      await watch.getByRole("button", { name: "Skip to end", exact: true }).click();
      if (theme === "dark") {
        await tool("Undo").click();
        const frames = [await animationFrame(page, 400)];
        await tool("Pencil").click();
        for (const [x, y] of [
          [6, 4],
          [5, 7],
          [6, 9],
          [28, 8],
          [29, 12],
        ]) {
          const point = await canvas.evaluate(
            (node, [x, y]) => {
              const rect = node.getBoundingClientRect();
              const { originX, originY, dpr, pixelScale } = node.dataset;
              return {
                x: rect.left + (Number(originX) + (x + 0.5) * Number(pixelScale)) / Number(dpr),
                y: rect.top + (Number(originY) + (y + 0.5) * Number(pixelScale)) / Number(dpr),
              };
            },
            [x, y],
          );
          await page.mouse.click(point.x, point.y);
          frames.push(await animationFrame(page));
        }
        gif("drawing-demo", frames);
      }

      await page.getByText("Help", { exact: true }).click();
      await tool("Switch to Beginner mode").click();
      await page.getByText("File", { exact: true }).click();
      await tool("New animation").click();
      const wizard = page.getByRole("dialog", { name: "New animation", exact: true });
      await wizard
        .getByRole("combobox", { name: "Animation quick start", exact: true })
        .selectOption("walk");
      await wizard.getByRole("combobox", { name: "Walk frames", exact: true }).selectOption("6");
      await screenshot(page, "beginner-wizard", theme);
    } finally {
      await client.close();
      await context.close();
    }
  }
  assert.equal(captures.size, 22, "Expected eighteen screenshots and four GIFs");
  await mkdir(out, { recursive: true });
  for (const [name, bytes] of captures) await writeFile(new URL(name, out), bytes);
  console.log(`Verified and wrote ${captures.size} browser captures to docs/media.`);
} finally {
  await browser?.close();
  await daemon?.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await rm(configDir, { recursive: true, force: true });
}
