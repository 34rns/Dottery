import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

const launchPath = process.argv[2];
if (!launchPath)
  throw new Error("Usage: node scripts/check-headless.mjs <installed launcher path>");
const launcher = resolve(launchPath);
const run = promisify(execFile);
const windowless = () => {
  for (const name of ["window", "document", "HTMLCanvasElement", "OffscreenCanvas"])
    assert.equal(Object.hasOwn(globalThis, name), false, `Unexpected browser global: ${name}`);
};
windowless();
const core = await import("../packages/core/dist/index.js");
const formats = await import("../packages/core/dist/formats/index.js");
const daemonModule = await import("../packages/daemon/dist/index.js");
const mcp = await import("../packages/mcp/dist/index.js");
assert.equal(typeof daemonModule.startDaemon, "function");
assert.equal(typeof mcp.createMcpServer, "function");
windowless();

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("@playwright/test");
const requireMcp = createRequire(new URL("../packages/mcp/package.json", import.meta.url));
const { Client } = requireMcp("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = requireMcp("@modelcontextprotocol/sdk/client/stdio.js");
const dir = await mkdtemp(join(tmpdir(), "dottery-e8-check-"));
const cli = (args, cwd = dir) =>
  run(process.execPath, [launcher, ...args], { cwd, timeout: 20000 });
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const states = [];
let browser;

async function launch(mode, path, config, folder) {
  const args = [
    launcher,
    "serve",
    mode,
    "--no-open",
    "--daemon-port",
    "0",
    "--config",
    config,
    "--project",
    path,
  ];
  const child = spawn(process.execPath, args, {
    cwd: folder,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const closed = once(child, "close");
  states.push({ child, closed });
  const lines = createInterface({ input: child.stdout });
  try {
    const [line] = await Promise.race([
      once(lines, "line", { signal: AbortSignal.timeout(15000) }),
      closed.then(([code]) => {
        throw new Error(`${mode} exited before startup with code ${code}`);
      }),
    ]);
    return line;
  } finally {
    lines.close();
  }
}

try {
  const palette = core.createPalette({ id: "palette" });
  const initial = core.createProject({
    id: "e8-parity",
    palettes: [palette],
    sprites: [
      core.createSprite({
        id: "sprite",
        width: 4,
        height: 2,
        paletteId: palette.id,
        layers: [core.createLayer({ id: "ink" })],
        cels: [
          core.createCel({ layerId: "ink", frameIndex: 0, buffer: core.createRgbaBuffer(4, 2) }),
        ],
      }),
    ],
  });
  const native = formats.encodeNative(initial);
  const script = {
    vars: { red: { r: 255, g: 0, b: 0, a: 255 } },
    operations: [
      {
        repeat: {
          as: "x",
          count: 4,
          operations: [
            {
              type: "SetPixels",
              params: {
                target: { spriteId: "sprite", layerId: "ink", frameIndex: 0 },
                pixels: [{ x: { $var: "x" }, y: 0, color: { $var: "red" } }],
              },
            },
          ],
        },
      },
    ],
    exports: [
      { format: "png", out: "art.png", frames: [0] },
      { format: "sheet", out: "sheet.png" },
      { format: "gif", out: "art.gif" },
    ],
  };
  const hashes = [];
  browser = await chromium.launch();
  for (const mode of ["--headless", "--watch"]) {
    const folder = join(dir, mode.slice(2));
    const inbox = join(folder, "inbox");
    await mkdir(folder);
    const source = join(folder, "source.dottery");
    const config = join(folder, "daemon.json");
    const scriptPath = join(folder, "draw.json");
    const token = randomBytes(32).toString("hex");
    await Promise.all([
      writeFile(source, native),
      writeFile(config, JSON.stringify({ token, inboxPath: inbox }), { mode: 0o600 }),
      writeFile(scriptPath, JSON.stringify(script)),
    ]);
    const line = await launch(mode, source, config, folder);
    let page;
    let changedEditorMode = false;
    let url;
    if (mode === "--watch") {
      assert.match(line, /^Dottery: http:/);
      const web = new URL(line.slice("Dottery: ".length));
      url = web.searchParams.get("daemon");
      page = await browser.newPage();
      await page.goto(web.href);
      await page
        .getByRole("status", { name: "Document connection" })
        .getByText("Shared document")
        .waitFor();
      const mark = page.locator(".brand-mark");
      await mark.waitFor();
      assert.equal(
        await mark.evaluate((image) => image.decode().then(() => image.naturalWidth)),
        16,
      );
      const manifest = await fetch(new URL("manifest.webmanifest", web));
      assert.equal(manifest.headers.get("content-type"), "application/manifest+json");
      const { icons } = await manifest.json();
      assert.equal(icons.length, 4);
      for (const { src } of icons) {
        const icon = await fetch(new URL(src, web));
        assert.equal(icon.status, 200);
        assert.equal(icon.headers.get("content-type"), "image/png");
        await icon.arrayBuffer();
      }
      if ((await page.locator(".editor-shell").getAttribute("data-editor-mode")) === "beginner") {
        await page.getByText("Help", { exact: true }).click();
        await page.getByRole("button", { name: "Switch to Pro mode", exact: true }).click();
        changedEditorMode = true;
      }
      await page.getByLabel("Pixel grid", { exact: true }).uncheck();
    } else {
      assert.match(line, /^Dottery daemon: http:/);
      url = line.slice("Dottery daemon: ".length);
      const response = await fetch(new URL("/", url), {
        headers: { authorization: `Bearer ${token}` },
      });
      assert.equal(response.status, 404, "Headless mode exposes no editor page");
    }
    assert.ok(url);
    const flags = ["--daemon-url", url, "--config", config];
    const result = await cli(["run", scriptPath, "--live", initial.id, ...flags], folder);
    assert.match(result.stdout, /Exported.*4|4.*file/i);
    const snap = await fetch(`${url}/api/projects/${initial.id}`, {
      headers: { authorization: `Bearer ${token}` },
    }).then((response) => response.json());
    assert.equal(snap.revision, 1);
    assert.equal(snap.history.undoCount, 1);
    const pixels = formats.decodePng(await readFile(join(folder, "art.png")));
    assert.deepEqual(
      [...pixels.data],
      [...Array.from({ length: 4 }, () => [255, 0, 0, 255]).flat(), ...new Uint8Array(16)],
    );
    const client = new Client({ name: "headless-parity", version: "1" });
    try {
      await client.connect(
        new StdioClientTransport({ command: process.execPath, args: [launcher, "mcp", ...flags] }),
      );
      if (mode === "--headless") {
        const { resources } = await client.listResources();
        const manuals = resources.filter(({ uri }) => uri.startsWith("dottery://art-knowledge/"));
        const presets = resources.filter(({ uri }) => uri.startsWith("dottery://style-presets/"));
        assert.equal(manuals.length, 8);
        assert.equal(presets.length, 6);
        for (const { uri } of manuals) {
          const slug = new URL(uri).pathname.slice(1);
          assert.match(slug, /^[a-z-]+$/u);
          const actual = (await client.readResource({ uri })).contents[0];
          const canonical = await readFile(
            new URL(`../docs/art-knowledge/${slug}.md`, import.meta.url),
            "utf8",
          );
          assert.equal(actual?.text, canonical);
        }
        for (const { uri } of presets) {
          const actual = (await client.readResource({ uri })).contents[0];
          assert.ok(actual?.text);
          core.styleBibleSchema.parse(JSON.parse(actual.text).bible);
        }
        const { prompts } = await client.listPrompts();
        assert.equal(prompts.length, 13);
        assert.ok(prompts.some(({ name }) => name === "art_director_variants"));
        console.log(
          "Installed art library: eight exact guides, six valid presets, and 13 prompts.",
        );
        const saved = await client.callTool({
          name: "dottery_save_snapshot",
          arguments: { project_id: initial.id, name: "Verified red pixels" },
        });
        assert.notEqual(saved.isError, true, JSON.stringify(saved.content));
        assert.equal(saved.structuredContent.revision, 1);
        const listed = await client.callTool({
          name: "dottery_list_snapshots",
          arguments: { project_id: initial.id },
        });
        assert.notEqual(listed.isError, true, JSON.stringify(listed.content));
        assert.equal(listed.structuredContent.snapshots[0].id, saved.structuredContent.snapshot.id);
        assert.equal(listed.structuredContent.snapshots[0].revision, 1);
        console.log("Installed AI review: named snapshot saved and listed at revision one.");
      }
      const exported = await client.callTool({
        name: "dottery_export_png",
        arguments: {
          project_id: initial.id,
          sprite_id: "sprite",
          options: { frames: [0] },
        },
      });
      assert.deepEqual(
        Buffer.from(exported.content.find(({ type }) => type === "image").data, "base64"),
        await readFile(join(folder, "art.png")),
      );
    } finally {
      await client.close();
    }
    if (page) {
      await page.waitForFunction(() => {
        const canvas = document.querySelector('[data-testid="sprite-canvas"]');
        const context = canvas.getContext("2d");
        const scale = Number(canvas.dataset.pixelScale);
        const offset = Math.floor(scale / 2);
        const color = context.getImageData(
          Number(canvas.dataset.originX) + 3 * scale + offset,
          Number(canvas.dataset.originY) + offset,
          1,
          1,
        ).data;
        return color[0] === 255 && color[1] === 0 && color[2] === 0 && color[3] === 255;
      });
      if (changedEditorMode) {
        const original = new URL(page.url());
        const relaunched = await launch("--watch", source, config, folder);
        assert.match(relaunched, /^Dottery: http:/);
        const reopened = new URL(relaunched.slice("Dottery: ".length));
        assert.notEqual(original.origin, reopened.origin);
        await page.goto(reopened.href);
        await page.locator('.editor-shell[data-editor-mode="pro"]').waitFor();
      }
      await page.close();
    }
    hashes.push(
      await Promise.all(
        ["art.png", "sheet.png", "sheet.json", "art.gif"].map(async (file) =>
          sha(await readFile(join(folder, file))),
        ),
      ),
    );
    const image = await readFile(join(folder, "art.png"));
    await writeFile(join(inbox, "reference.png"), image);
    const listed = JSON.parse((await cli(["inbox", "list", ...flags])).stdout);
    assert.equal(listed.items[0].name, "reference.png");
    const ref = JSON.parse(
      (
        await cli([
          "refs",
          "add",
          join(inbox, "reference.png"),
          "--project",
          initial.id,
          "--sprite",
          "sprite",
          ...flags,
        ])
      ).stdout,
    );
    assert.equal(ref.width, 4);
    assert.equal(ref.height, 2);
    assert.deepEqual(await readFile(source), Buffer.from(native));
  }
  assert.deepEqual(hashes[0], hashes[1]);
  const tsFolder = join(dir, "headless");
  await writeFile(
    join(tsFolder, "draw.ts"),
    `const script: object = ${JSON.stringify({ ...script, project: "source.dottery", exports: [{ format: "png", out: "from-ts.png", frames: [0] }] })};\nexport default script;`,
  );
  await cli(["run", join(tsFolder, "draw.ts")]);
  assert.equal(sha(await readFile(join(tsFolder, "from-ts.png"))), hashes[0][0]);
  console.log(
    "Installed launcher: pure Node imports, headless/Watch PNG/sheet/GIF equality, TS scripts, Inbox and reference intake passed.",
  );
} finally {
  await browser?.close();
  for (const { child, closed } of states) {
    child.kill();
    await closed;
  }
  await rm(dir, { recursive: true, force: true });
}
