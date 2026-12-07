import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePng, encodePng } from "@dottery/core/formats";
import { type Browser, expect as browserExpect, chromium, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, onTestFailed, test, vi } from "vitest";

vi.setConfig({ testTimeout: 20_000 });

const fixture = `
import React, { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createPalette, createProject, createSprite, createLayer, serializeProject } from '@dottery/core';
import { History } from '@dottery/core/commands';
import { SpriteSheetImport } from '/src/import/SpriteSheetImport.tsx';
import '/src/App.css';
const project = createProject({ id:'project', palettes:[createPalette({id:'palette'})], sprites:[createSprite({ id:'sprite', width:1, height:1, paletteId:'palette', layers:[createLayer({id:'ink'})] })] });
const history = new History(project);
let update, pending=[], original=File.prototype.arrayBuffer;
function Fixture() {
 const [state,set] = useState({open:false,revision:0,layerId:'ink'}); update=set;
 window.fixture={ state:()=>({snapshot:serializeProject(project),undo:history.undoCount,revision:state.revision}), change:patch=>set(old=>({...old,...patch})), undo:()=>{history.undo();set(old=>({...old,revision:old.revision+1}));},
 hold:()=>{File.prototype.arrayBuffer=function(){const file=this;return new Promise((resolve,reject)=>pending.push({file,resolve,reject}));};},
 release:async(index=0)=>{const read=pending[index];read.resolve(await original.call(read.file));},
 fail:(index=0)=>pending[index].reject(new Error('Disk read failed')),
 oversized:()=>Object.defineProperty(File.prototype,'size',{configurable:true,get:()=>128*1024*1024+1}),
 };
 return React.createElement(React.Fragment,null,
  React.createElement('button',{id:'opener',onClick:()=>set(old=>({...old,open:true}))},'Import sheet'),
  state.open&&React.createElement(SpriteSheetImport,{project,spriteId:'sprite',layerId:state.layerId,revision:state.revision,
   onCommand:(command,label)=>{history.execute(command,{label});set(old=>({...old,revision:old.revision+1}));},
   onActivate:target=>window.activated=target,onClose:()=>set(old=>({...old,open:false}))}));
}
createRoot(document.getElementById('root')).render(React.createElement(StrictMode,null,React.createElement(Fixture)));
`;
let server: ViteDevServer, browser: Browser, url: string;
beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
    // Concurrent P13/P14 Vite servers must not rewrite each other's optimized dependencies.
    cacheDir: join(tmpdir(), "opencode", `dottery-p14-import-vite-${process.pid}`),
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, strictPort: false },
    plugins: [
      {
        name: "isolated-p14-import",
        resolveId(id) {
          if (id === "p14-import-fixture") return "\0p14-import-fixture.js";
        },
        load(id) {
          if (id === "\0p14-import-fixture.js") return fixture;
        },
        configureServer(instance) {
          instance.middlewares.use((request, response, next) => {
            if (request.url !== "/__p14-import.html") return next();
            void instance
              .transformIndexHtml(
                request.url,
                '<html><body><div id="root"></div><script type="module" src="/@id/p14-import-fixture"></script></body></html>',
              )
              .then((html) => {
                response.setHeader("Content-Type", "text/html");
                response.end(html);
              });
          });
        },
      },
    ],
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string") throw new Error("Expected ephemeral server address");
  url = `http://127.0.0.1:${address.port}/__p14-import.html`;
  browser = await chromium.launch({ headless: true });
}, 30_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

const png = encodePng({
  width: 2,
  height: 1,
  data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]),
});
async function open(width = 640, dpr = 1, progress: (step: string) => void = () => {}) {
  progress("create browser context");
  const context = await browser.newContext({
    viewport: { width, height: 720 },
    deviceScaleFactor: dpr,
  });
  const page = await context.newPage(),
    errors: string[] = [];
  page.setDefaultTimeout(8_000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  progress("navigate to the fixture");
  await page.goto(url);
  progress("open native dialog");
  try {
    await page.getByRole("button", { name: "Import sheet", exact: true }).click();
  } catch (cause) {
    console.error("P14 fixture did not mount", errors, await page.locator("body").textContent());
    await context.close();
    throw cause;
  }
  await browserExpect(page.getByRole("dialog", { name: "Import sprite sheet" })).toBeVisible();
  return { context, page, errors };
}
function call(page: Page, code: string) {
  return page.evaluate(`window.fixture.${code}`);
}
function pick(page: Page) {
  return page
    .getByLabel("PNG file")
    .setInputFiles({ name: "walk.png", mimeType: "image/png", buffer: Buffer.from(png) });
}
async function onePixelSlices(page: Page) {
  await browserExpect(page.getByRole("status")).toContainText("px;");
  await page.getByLabel("Cell width", { exact: true }).fill("1");
  await page.getByLabel("Cell height", { exact: true }).fill("1");
  await browserExpect(page.getByRole("status")).toContainText("2 slices");
}

test("StrictMode native modal imports exact frames, duration, focus and one undo", async () => {
  let step = "start";
  onTestFailed(() => console.error(`P14 StrictMode import failed at: ${step}`));
  const { context, page, errors } = await open(1024, 1, (next) => {
    step = next;
  });
  try {
    step = "initial focus";
    await browserExpect(page.getByLabel("PNG file")).toBeFocused();
    step = "PNG upload";
    await pick(page);
    step = "slice fields and count";
    await onePixelSlices(page);
    step = "duration";
    await page.getByLabel("Duration (ms)").fill("73");
    if (process.env.DOTTERY_IMPORT_SCREENSHOT) {
      step = "desktop screenshot";
      await page.screenshot({ path: `${process.env.TEMP}/opencode/p14-import-desktop.png` });
    }
    step = "enabled import button";
    await browserExpect(
      page.getByRole("button", { name: "Import frames", exact: true }),
    ).toBeEnabled();
    step = "commit import";
    await page.getByRole("button", { name: "Import frames", exact: true }).click();
    step = "dialog closed and focus restored";
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await browserExpect(page.locator("#opener")).toBeFocused();
    const result = (await call(page, "state()")) as { snapshot: string; undo: number };
    const sprite = JSON.parse(result.snapshot).sprites[0];
    expect(sprite.frames.map((frame: { durationMs: number }) => frame.durationMs)).toEqual([
      100, 73, 73,
    ]);
    expect(
      sprite.cels.map((cel: { buffer: { data: string } }) => [
        ...Buffer.from(cel.buffer.data, "base64"),
      ]),
    ).toEqual([
      [255, 0, 0, 255],
      [0, 0, 255, 255],
    ]);
    expect(result.undo).toBe(1);
    step = "undo imported frames";
    await call(page, "undo()");
    expect(
      JSON.parse(((await call(page, "state()")) as { snapshot: string }).snapshot).sprites[0].frames
        .length,
    ).toBe(1);
    expect(errors).toEqual([]);
  } catch (cause) {
    console.error(
      "P14 import diagnostics",
      step,
      errors,
      await page
        .locator(".sheet-import")
        .textContent()
        .catch(() => "Dialog absent"),
      await page.locator(".sheet-import input").evaluateAll((inputs) =>
        inputs.map((input) => ({
          label: input.closest("label")?.textContent,
          value: (input as HTMLInputElement).value,
        })),
      ),
    );
    throw cause;
  } finally {
    await context.close();
  }
});

test("rows/columns and alpha modes update the grid/count; empty alpha cannot import", async () => {
  const { context, page, errors } = await open();
  try {
    const bytes = encodePng({
      width: 3,
      height: 1,
      data: new Uint8ClampedArray([255, 0, 0, 255, 7, 8, 9, 0, 0, 0, 255, 255]),
    });
    await page
      .getByLabel("PNG file")
      .setInputFiles({ name: "split.png", mimeType: "image/png", buffer: Buffer.from(bytes) });
    await page.getByLabel("Slice mode").selectOption("rows-cols");
    await page.getByLabel("Columns", { exact: true }).fill("3");
    await browserExpect(page.getByRole("status")).toContainText("3 slices");
    await page.getByLabel("Slice mode").selectOption("auto");
    await browserExpect(page.getByRole("status")).toContainText("2 slices");
    await page.getByLabel("Connectivity").selectOption("8");
    await browserExpect(page.getByRole("status")).toContainText("2 slices");
    const empty = encodePng({ width: 1, height: 1, data: new Uint8ClampedArray([7, 8, 9, 0]) });
    await page
      .getByLabel("PNG file")
      .setInputFiles({ name: "empty.png", mimeType: "image/png", buffer: Buffer.from(empty) });
    await browserExpect(
      page.getByRole("button", { name: "Import frames", exact: true }),
    ).toBeDisabled();
    await browserExpect(page.getByText("No slices found", { exact: false })).toBeVisible();
    expect(((await call(page, "state()")) as { undo: number }).undo).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("read failures remain local and oversized file metadata rejects before reading", async () => {
  const { context, page, errors } = await open();
  try {
    await call(page, "hold()");
    await pick(page);
    await call(page, "fail()");
    await browserExpect(page.getByRole("alert")).toHaveText("Disk read failed");
    await browserExpect(page.getByRole("status")).not.toContainText("Reading");
    await call(page, "oversized()");
    await page
      .getByLabel("PNG file")
      .setInputFiles({ name: "large.png", mimeType: "image/png", buffer: Buffer.from(png) });
    await browserExpect(page.getByRole("alert")).toContainText("128 MiB");
    expect(((await call(page, "state()")) as { undo: number }).undo).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("modal cancellation, invalid slices, local errors and absent explicit image target keep History empty", async () => {
  const { context, page, errors } = await open();
  try {
    await pick(page);
    await page.getByLabel("Cell width", { exact: true }).fill("3");
    await browserExpect(
      page.getByRole("button", { name: "Import frames", exact: true }),
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    await browserExpect(page.locator("#opener")).toBeFocused();
    expect(((await call(page, "state()")) as { undo: number }).undo).toBe(0);
    await call(page, "change({layerId:undefined})");
    await page.locator("#opener").click();
    await pick(page);
    await onePixelSlices(page);
    await browserExpect(
      page.getByRole("button", { name: "Import frames", exact: true }),
    ).toBeDisabled();
    await page.getByLabel("Import as").selectOption("sprites");
    await browserExpect(
      page.getByRole("button", { name: "Import sprites", exact: true }),
    ).toBeEnabled();
    await page.getByRole("button", { name: "Import sprites", exact: true }).click();
    expect(
      JSON.parse(((await call(page, "state()")) as { snapshot: string }).snapshot).sprites.length,
    ).toBe(3);
    await page.locator("#opener").click();
    await page
      .getByLabel("PNG file")
      .setInputFiles({ name: "bad.png", mimeType: "image/png", buffer: Buffer.from([1, 2, 3]) });
    await browserExpect(page.getByRole("alert")).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("changed revision/target and Escape cancel held reads; newer file wins and read failures stay local", async () => {
  const { context, page, errors } = await open();
  try {
    await call(page, "hold()");
    await pick(page);
    await browserExpect(page.getByRole("status")).toContainText("Reading");
    await browserExpect(page.getByLabel("Cell width", { exact: true })).toBeDisabled();
    await browserExpect(page.getByLabel("Cell height", { exact: true })).toBeDisabled();
    await call(page, "change({revision:1})");
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await call(page, "release(0)");
    expect(((await call(page, "state()")) as { undo: number }).undo).toBe(0);
    await page.locator("#opener").click();
    await pick(page);
    await page.keyboard.press("Escape");
    await call(page, "release(1)");
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await page.locator("#opener").click();
    await pick(page);
    await call(page, "change({layerId:'missing'})");
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await call(page, "release(2)");
    await call(page, "change({layerId:'ink'})");
    await page.locator("#opener").click();
    await pick(page);
    await page
      .getByLabel("PNG file")
      .setInputFiles({ name: "new.png", mimeType: "image/png", buffer: Buffer.from(png) });
    await call(page, "release(3)");
    await browserExpect(page.getByRole("status")).toContainText("Reading");
    await call(page, "release(4)");
    await onePixelSlices(page);
    await page.keyboard.press("Escape");
    expect(((await call(page, "state()")) as { undo: number }).undo).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test.each([1, 1.25, 2])(
  "375px preview paints literal nearest pixels at DPR %s and controls stay within modal",
  async (dpr) => {
    const { context, page, errors } = await open(375, dpr);
    try {
      await pick(page);
      await onePixelSlices(page);
      const canvas = page.getByLabel("Sprite sheet preview", { exact: true });
      await browserExpect(canvas).toHaveAttribute("data-scale", String(Math.round(4 * dpr)));
      const pixelOrigin = async () => {
        const box = await canvas.boundingBox();
        if (!box) throw new Error("Expected a visible preview canvas");
        return { x: Math.round(box.x * dpr), y: Math.round(box.y * dpr) };
      };
      const alignment = async () => {
        const box = await canvas.boundingBox();
        if (!box) throw new Error("Expected a visible preview canvas");
        return [box.x % (dpr === 1.25 ? 4 : 1), box.y % (dpr === 1.25 ? 4 : 1)];
      };
      await page.locator(".sheet-settings").evaluate((element) => {
        element.scrollTop += 1;
      });
      await browserExpect.poll(alignment, { timeout: 1500 }).toEqual([0, 0]);
      const overlayOrigin = await pixelOrigin();
      const overlay = decodePng(await page.screenshot());
      const overlayOffset = (overlayOrigin.y * overlay.width + overlayOrigin.x) * 4;
      expect([...overlay.data.slice(overlayOffset, overlayOffset + 4)]).toEqual([
        215, 164, 119, 255,
      ]);
      await page.getByLabel("Show slice grid").uncheck();
      await browserExpect.poll(alignment, { timeout: 1500 }).toEqual([0, 0]);
      const origin = await pixelOrigin();
      const shot = decodePng(await page.screenshot());
      const scale = Math.round(4 * dpr);
      for (let y = 0; y < scale; y++)
        for (let x = 0; x < 2 * scale; x++) {
          expect([
            ...shot.data.slice(
              ((origin.y + y) * shot.width + origin.x + x) * 4,
              ((origin.y + y) * shot.width + origin.x + x) * 4 + 4,
            ),
          ]).toEqual(x < scale ? [255, 0, 0, 255] : [0, 0, 255, 255]);
        }
      const boxes = await page
        .locator(".sheet-import input, .sheet-import select, .sheet-import button")
        .evaluateAll((elements) =>
          elements.map((element) => {
            const box = element.getBoundingClientRect();
            return [box.left, box.right];
          }),
        );
      expect(
        boxes.every(
          ([left, right]) => left !== undefined && right !== undefined && left >= 0 && right <= 375,
        ),
      ).toBe(true);
      await page
        .getByRole("button", { name: "Import frames", exact: true })
        .scrollIntoViewIfNeeded();
      await browserExpect(
        page.getByRole("button", { name: "Import frames", exact: true }),
      ).toBeInViewport();
      await page.getByRole("dialog").evaluate((element) => {
        element.scrollTop = 0;
      });
      await page.screenshot({
        path: `${process.env.TEMP}/opencode/p14-import-375-${String(dpr).replace(".", "-")}.png`,
      });
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  },
);

test("scrolling a large sheet by one CSS pixel keeps its canvas outside the scrolled content", async () => {
  const dpr = 1.25;
  const { context, page, errors } = await open(375, dpr);
  try {
    const data = new Uint8ClampedArray(400 * 80 * 4);
    for (let offset = 0; offset < data.length; offset += 4) data.set([255, 0, 0, 255], offset);
    await page.getByLabel("PNG file").setInputFiles({
      name: "large.png",
      mimeType: "image/png",
      buffer: Buffer.from(encodePng({ width: 400, height: 80, data })),
    });
    await page.getByLabel("Slice mode").selectOption("rows-cols");
    await page.getByLabel("Show slice grid").uncheck();
    const scroller = page.getByRole("region", { name: "Scrollable sheet preview", exact: true });
    await scroller.evaluate((element) => {
      element.scrollLeft = 1;
      element.scrollTop = 1;
      element.dispatchEvent(new Event("scroll"));
    });
    const box = await page.getByLabel("Sprite sheet preview", { exact: true }).boundingBox();
    if (!box) throw new Error("Expected a visible large-sheet canvas");
    const shot = decodePng(await page.screenshot());
    const left = Math.round(box.x * dpr),
      top = Math.round(box.y * dpr);
    for (let y = 0; y < 20; y++)
      for (let x = 0; x < 20; x++) {
        const offset = ((top + y) * shot.width + left + x) * 4;
        expect([...shot.data.slice(offset, offset + 4)]).toEqual([255, 0, 0, 255]);
      }
    expect(((await call(page, "state()")) as { undo: number }).undo).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
