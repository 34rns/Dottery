import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePng, encodePng } from "@dottery/core/formats";
import { type Browser, expect as browserExpect, chromium, type Locator } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

vi.setConfig({ testTimeout: 15_000 });

const fixture = `
import {StrictMode,createElement,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createProject,createPalette,createSprite,createLayer,createRgbaBuffer,serializeProject} from '@dottery/core';
import {exportGif} from '@dottery/core/formats';
import {SheetMaker} from '/src/export/SheetMaker.tsx';
import '/src/App.css';
import '/src/settings-theme.css';
const palette=createPalette({id:'palette'});
const sprite=createSprite({id:'sprite',name:'Runner',width:1,height:1,paletteId:palette.id,
 layers:[createLayer({id:'ink'})],frames:[{index:0,durationMs:80},{index:1,durationMs:140}],
 tags:[{name:'First',from:0,to:0,direction:'forward',repeat:0},{name:'Second',from:1,to:1,direction:'forward',repeat:0}],
 cels:[[255,0,0,255],[0,0,255,255]].map((pixels,frameIndex)=>({layerId:'ink',frameIndex,x:0,y:0,
 buffer:createRgbaBuffer(1,1,new Uint8ClampedArray(pixels))}))});
const query=new URLSearchParams(location.search);
const sizes={square:{width:1024,height:1024,count:3},tall:{width:128,height:2048,count:1}};
const dimensions=sizes[query.get('size')];
const source=dimensions?createSprite({id:sprite.id,name:sprite.name,paletteId:palette.id,layers:sprite.layers,
 width:dimensions.width,height:dimensions.height,
 frames:Array.from({length:dimensions.count},(_,index)=>({index,durationMs:100}))}):sprite;
const project=createProject({id:'project',palettes:[palette],sprites:[source]});
function Fixture(){
 const [open,setOpen]=useState(false);
 const [revision,setRevision]=useState(0);
 window.sheetFixture={snapshot:()=>serializeProject(project),gif:()=>[...exportGif(project,'sprite')],removeTarget:()=>setRevision(1)};
 return createElement('main',{className:'editor-shell','data-theme':query.get('theme')},
  createElement('button',{onClick:()=>setOpen(true)},'Open maker'),
  open&&createElement(SheetMaker,{project,spriteId:revision?'missing':'sprite',revision,onClose:()=>setOpen(false)}));
}
createRoot(document.getElementById('root')).render(createElement(StrictMode,null,createElement(Fixture)));
`;

const entry = "/__sheet-maker.html";
let server: ViteDevServer, browser: Browser, url: string;
beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
    cacheDir: join(tmpdir(), "opencode", `dottery-sheet-maker-${randomUUID()}`),
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0 },
    plugins: [
      {
        name: "isolated-sheet-maker-fixture",
        resolveId(id) {
          if (id === "sheet-maker-fixture") return "\0sheet-maker-fixture.js";
        },
        load(id) {
          if (id === "\0sheet-maker-fixture.js") return fixture;
        },
        configureServer(instance) {
          instance.middlewares.use((request, response, next) => {
            if (request.url?.split("?")[0] !== entry) return next();
            void instance
              .transformIndexHtml(
                entry,
                '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@id/sheet-maker-fixture"></script></body></html>',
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
  if (!address || typeof address === "string") throw new Error("Expected ephemeral Vite address");
  url = `http://127.0.0.1:${address.port}${entry}`;
  browser = await chromium.launch({ headless: true });
}, 30_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function open({ width = 1000, dpr = 1, theme = "dark", size = "small" } = {}) {
  const context = await browser.newContext({
    viewport: { width, height: 720 },
    deviceScaleFactor: dpr,
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(3500);
  await page.goto(`${url}?theme=${theme}&size=${size}`);
  const opener = page.getByRole("button", { name: "Open maker" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Sprite Sheet Maker" });
  await browserExpect(dialog).toBeVisible();
  return { context, page, dialog, opener, errors };
}

async function download(link: Locator) {
  const [file] = await Promise.all([link.page().waitForEvent("download"), link.click()]);
  return { name: file.suggestedFilename(), data: await readFile(await file.path()) };
}

const red = [255, 0, 0, 255];
const blue = [0, 0, 255, 255];

test("375px current animation previews exact frame boundaries and downloads both Phaser files", async () => {
  const { context, page, dialog, opener, errors } = await open({ width: 375, dpr: 1.25 });
  try {
    const before = await page.evaluate("window.sheetFixture.snapshot()");
    await browserExpect(dialog.getByRole("combobox", { name: "Source", exact: true })).toHaveValue(
      "current",
    );
    const contained = await dialog.evaluate(
      (element) =>
        element.getBoundingClientRect().width <= innerWidth &&
        element.scrollWidth <= element.clientWidth,
    );
    expect(contained).toBe(true);

    const canvas = dialog.getByLabel("Sprite sheet preview", { exact: true });
    await browserExpect(canvas).toHaveAttribute("data-scale", "5");
    const samples = await canvas.evaluate((element: HTMLCanvasElement) => {
      const context = element.getContext("2d");
      if (!context) throw new Error("Expected Canvas2D preview");
      return [0, 1, 5, 6].map((x) => [...context.getImageData(x, 1, 1, 1).data]);
    });
    expect(samples).toEqual([[215, 164, 119, 255], red, [215, 164, 119, 255], blue]);
    if (process.env.DOTTERY_SHEET_MAKER_SCREENSHOTS) {
      await page.screenshot({ path: join(tmpdir(), "opencode", "sheet-maker-375.png") });
    }

    await dialog.getByRole("combobox", { name: "Layout", exact: true }).selectOption("grid");
    await dialog.getByLabel("Columns", { exact: true }).fill("1");
    await dialog.getByRole("combobox", { name: "Engine", exact: true }).selectOption("phaser");
    await browserExpect(dialog.getByText("this.load.multiatlas", { exact: false })).toBeVisible();
    const png = await download(dialog.getByRole("link", { name: /^Download .*\.png$/i }));
    const json = await download(dialog.getByRole("link", { name: /^Download .*\.json$/i }));
    const { width, height, data } = decodePng(png.data);
    expect([width, height, [...data]]).toEqual([1, 2, [...red, ...blue]]);
    expect(JSON.parse(json.data.toString()).textures[0]).toMatchObject({
      image: png.name,
      frames: [{ frame: { x: 0, y: 0, w: 1, h: 1 } }, { frame: { x: 0, y: 1, w: 1, h: 1 } }],
    });
    expect(await page.evaluate("window.sheetFixture.snapshot()")).toEqual(before);

    await page.keyboard.press("Escape");
    await browserExpect(dialog).toHaveCount(0);
    await browserExpect(opener).toBeFocused();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("file drops keep order and take only the first image of an animated GIF", async () => {
  const { context, page, dialog, errors } = await open({ width: 320, theme: "light" });
  try {
    const makePng = (pixels: number[]) =>
      encodePng({ width: 1, height: 1, data: new Uint8ClampedArray(pixels) });
    const images = [
      { name: "blue.png", data: [...makePng(blue)], mime: "image/png" },
      {
        name: "motion.gif",
        data: await page.evaluate<number[]>("window.sheetFixture.gif()"),
        mime: "image/gif",
      },
    ];
    const transfer = await page.evaluateHandle((files) => {
      const transfer = new DataTransfer();
      for (const { name, data, mime } of files) {
        transfer.items.add(new File([new Uint8Array(data)], name, { type: mime }));
      }
      return transfer;
    }, images);
    try {
      await dialog.dispatchEvent("drop", { dataTransfer: transfer });
    } finally {
      await transfer.dispose();
    }
    const source = dialog.getByRole("combobox", { name: "Source", exact: true });
    await browserExpect(source).toHaveValue("files");
    await browserExpect(dialog.getByLabel("One sheet per tag")).toBeDisabled();
    const pngLink = dialog.getByRole("link", { name: /^Download .*\.png$/i });
    expect([...decodePng((await download(pngLink)).data).data]).toEqual([...blue, ...red]);

    await dialog.getByRole("button", { name: "Move motion.gif up" }).click();
    expect([...decodePng((await download(pngLink)).data).data]).toEqual([...red, ...blue]);

    await dialog.getByLabel("Add images").setInputFiles({
      name: "broken.gif",
      mimeType: "image/gif",
      buffer: Buffer.from("not an image"),
    });
    await browserExpect(dialog.getByRole("alert")).toContainText("broken.gif");
    expect([...decodePng((await download(pngLink)).data).data]).toEqual([...red, ...blue]);

    await dialog.getByRole("combobox", { name: "Layout", exact: true }).selectOption("packed");
    await dialog.getByLabel("Padding", { exact: true }).fill("1");
    await dialog.getByLabel("Scale", { exact: true }).fill("2");
    const padded = decodePng((await download(pngLink)).data);
    const pixel = (x: number, y: number) => {
      const offset = (y * padded.width + x) * 4;
      return [...padded.data.subarray(offset, offset + 4)];
    };
    expect([padded.width, padded.height]).toEqual([8, 4]);
    expect([pixel(0, 0), pixel(1, 1), pixel(2, 2), pixel(5, 1)]).toEqual([
      [0, 0, 0, 0],
      red,
      red,
      blue,
    ]);
    await dialog.getByRole("button", { name: "Remove blue.png" }).click();
    expect(decodePng((await download(pngLink)).data).width).toBe(4);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("invalid options and a missing current target hide previous downloads", async () => {
  const { context, page, dialog, errors } = await open();
  try {
    await dialog.getByLabel("One sheet per tag").check();
    const preview = dialog.getByRole("combobox", { name: "Preview sheet", exact: true });
    await browserExpect(preview.locator("option")).toHaveCount(2);
    const links = dialog.getByRole("link", { name: /^Download .*\.png$/i });
    await browserExpect(links).toHaveCount(2);
    if (process.env.DOTTERY_SHEET_MAKER_SCREENSHOTS) {
      await page.screenshot({ path: join(tmpdir(), "opencode", "sheet-maker-desktop.png") });
    }
    const scale = dialog.getByLabel("Scale", { exact: true });
    await scale.fill("1.5");
    await browserExpect(dialog.getByRole("alert")).toContainText(/whole number/i);
    await browserExpect(links).toHaveCount(0);
    await scale.fill("2048");
    await browserExpect(dialog.getByRole("alert")).toContainText(/too large to preview/i);
    await browserExpect(links).toHaveCount(0);
    await scale.fill("1");
    await browserExpect(links).toHaveCount(2);
    await page.evaluate("window.sheetFixture.removeTarget()");
    await browserExpect(links).toHaveCount(0);
    await browserExpect(dialog.getByRole("alert")).toContainText(/current animation/i);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test.each([
  { size: "square", scale: "1", dimensions: "3 frames · 2048 × 2048 px" },
  { size: "tall", scale: "4", dimensions: "1 frame · 512 × 8192 px" },
])(
  "packed $size sheets fit exactly at the browser pixel cap",
  async ({ size, scale, dimensions }) => {
    const { context, dialog } = await open({ size });
    try {
      await dialog.getByRole("combobox", { name: "Layout", exact: true }).selectOption("packed");
      await dialog.getByLabel("Scale", { exact: true }).fill(scale);
      await browserExpect(dialog.getByRole("status")).toHaveText(dimensions);
      await browserExpect(dialog.getByRole("link", { name: /^Download .*\.png$/i })).toBeVisible();
    } finally {
      await context.close();
    }
  },
);
