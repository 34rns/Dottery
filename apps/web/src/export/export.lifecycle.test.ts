import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePng } from "@dottery/core/formats";
import { type Browser, expect as browserExpect, chromium, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

vi.setConfig({ testTimeout: 20_000 });
const fixture = `
import React,{StrictMode,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createProject,createPalette,createSprite,createLayer,createRgbaBuffer,serializeProject} from '@dottery/core';
import {History} from '@dottery/core/commands';
import {ExportDialog} from '/src/export/ExportDialog.tsx';
import {defaultExportSettings,prepareExport} from '/src/export/export.ts';
import '/src/App.css';
const project=createProject({id:'project',palettes:[createPalette({id:'palette'})],sprites:[createSprite({id:'sprite',name:'Golden',width:2,height:1,paletteId:'palette',layers:[createLayer({id:'ink'})],frames:[{index:0,durationMs:73},{index:1,durationMs:127}],tags:[{name:'back',from:0,to:1,direction:'reverse',repeat:2}],cels:[[255,0,0,255,0,0,255,255],[0,0,255,255,255,0,0,255]].map((data,frameIndex)=>({layerId:'ink',frameIndex,x:0,y:0,buffer:createRgbaBuffer(2,1,new Uint8ClampedArray(data))}))})]});
const history=new History(project); let pending=[];
function Fixture(){const [state,set]=useState({open:false,revision:0,spriteId:'sprite',frameIndex:0});
window.fixture={snapshot:()=>({project:serializeProject(project),undo:history.undoCount}),change:patch=>set(old=>({...old,...patch})),
encoded:(format,background)=>Array.from(prepareExport(project,'sprite',0,{...defaultExportSettings(),format,range:'tag',tag:'back',background}).encode()[0].data),
hold:()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{write:()=>new Promise((resolve,reject)=>pending.push({resolve,reject}))}}),
release:(fail=false)=>{const next=pending.shift(); if(next)fail?next.reject(new Error('Clipboard permission denied')):next.resolve();},
};
return React.createElement(React.Fragment,null,React.createElement('button',{id:'opener',onClick:()=>set(old=>({...old,open:true}))},'Open export'),
state.open&&React.createElement(ExportDialog,{project,spriteId:state.spriteId,frameIndex:state.frameIndex,revision:state.revision,onClose:()=>set(old=>({...old,open:false}))}));}
createRoot(document.getElementById('root')).render(React.createElement(StrictMode,null,React.createElement(Fixture)));
`;
let server: ViteDevServer, browser: Browser, url: string;
beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
    cacheDir: join(tmpdir(), "opencode", `dottery-p15-export-${process.pid}-${randomUUID()}`),
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, strictPort: false },
    plugins: [
      {
        name: "isolated-export-fixture",
        resolveId(id) {
          if (id === "p15-export-fixture") return "\0p15-export-fixture.js";
        },
        load(id) {
          if (id === "\0p15-export-fixture.js") return fixture;
        },
        configureServer(instance) {
          instance.middlewares.use((request, response, next) => {
            if (request.url !== "/__p15-export.html") return next();
            void instance
              .transformIndexHtml(
                request.url,
                '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@id/p15-export-fixture"></script></body></html>',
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
  url = `http://127.0.0.1:${address.port}/__p15-export.html`;
  browser = await chromium.launch({ headless: true });
}, 30_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function open(width = 1024, dpr = 1) {
  const context = await browser.newContext({
    viewport: { width, height: 720 },
    deviceScaleFactor: dpr,
  });
  const page = await context.newPage(),
    errors: string[] = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(url);
  await page.getByRole("button", { name: "Open export" }).click();
  await browserExpect(page.getByRole("dialog", { name: "Export artwork" })).toBeVisible();
  return { context, page, errors };
}
const call = (page: Page, expression: string) => page.evaluate(`window.fixture.${expression}`);

test("native dialog downloads decoded golden bytes, preserves History and restores focus", async () => {
  const { context, page, errors } = await open();
  try {
    const before = await call(page, "snapshot()");
    await browserExpect(page.getByRole("combobox", { name: "Format", exact: true })).toBeFocused();
    const waiting = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download", exact: true }).click();
    const download = await waiting,
      path = await download.path();
    expect(download.suggestedFilename()).toBe("Golden_current_0001.png");
    const { readFile } = await import("node:fs/promises");
    expect([...decodePng(await readFile(path as string)).data]).toEqual([
      255, 0, 0, 255, 0, 0, 255, 255,
    ]);
    expect(await call(page, "snapshot()")).toEqual(before);
    await browserExpect(page.getByRole("button", { name: "Download", exact: true })).toBeEnabled();
    if (process.env.DOTTERY_EXPORT_SCREENSHOT)
      await page.screenshot({ path: join(tmpdir(), "opencode", "p15-export-desktop.png") });
    await page.keyboard.press("Escape");
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await browserExpect(page.locator("#opener")).toBeFocused();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test.each(["gif", "apng"])(
  "native decoder reads exact %s animation frames, tag order and timing",
  async (format) => {
    const { context, page, errors } = await open();
    try {
      const before = await call(page, "snapshot()");
      for (const background of [null, "#ffffff"]) {
        const backgroundExpression = JSON.stringify(background);
        const decoded = await page.evaluate(`(async()=>{
        const bytes = window.fixture.encoded('${format}',${backgroundExpression});
        const decoder = new ImageDecoder({data:new Uint8Array(bytes),type:'${format === "gif" ? "image/gif" : "image/png"}'});
        try {
          await decoder.tracks.ready;
          const frames=[];
          for(let frameIndex=0;frameIndex<2;frameIndex++) {
            const {image}=await decoder.decode({frameIndex});
            try { const pixels=new Uint8Array(8); await image.copyTo(pixels,{format:'RGBA'});frames.push({pixels:Array.from(pixels),duration:image.duration}); }
            finally { image.close(); }
          }
          return frames;
        } finally {decoder.close();}
      })()`);
        expect(decoded).toEqual([
          {
            pixels: [0, 0, 255, 255, 255, 0, 0, 255],
            duration: format === "gif" ? 130000 : 127000,
          },
          { pixels: [255, 0, 0, 255, 0, 0, 255, 255], duration: format === "gif" ? 70000 : 73000 },
        ]);
      }
      expect(await call(page, "snapshot()")).toEqual(before);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  },
);

test.each(["{frameIndex:1}", "{spriteId:'missing'}"])(
  "changing the export target %s closes the dialog",
  async (patch) => {
    const { context, page, errors } = await open();
    try {
      await call(page, `change(${patch})`);
      await browserExpect(page.getByRole("dialog")).toHaveCount(0);
      await browserExpect(page.locator("#opener")).toBeFocused();
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  },
);

test("invalid drafts block download and clipboard failure stays visible; closed/stale writes cannot update a reopened dialog", async () => {
  const { context, page, errors } = await open();
  try {
    await page.getByLabel("Scale", { exact: true }).fill("");
    await browserExpect(page.getByRole("button", { name: "Download", exact: true })).toBeDisabled();
    await browserExpect(page.getByRole("alert")).toBeVisible();
    await page.getByLabel("Scale", { exact: true }).fill("1");
    await call(page, "hold()");
    await page.getByRole("button", { name: "Copy PNG", exact: true }).click();
    await browserExpect(page.getByLabel("Scale", { exact: true })).toBeDisabled();
    await call(page, "release(true)");
    await browserExpect(page.getByRole("alert")).toContainText("Clipboard permission denied");
    await page.getByRole("button", { name: "Copy PNG", exact: true }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Open export" }).click();
    await call(page, "release()");
    await browserExpect(page.getByRole("status")).not.toContainText("Copied");
    await page.getByRole("button", { name: "Copy PNG", exact: true }).click();
    await call(page, "change({revision:1})");
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await call(page, "release(true)");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test.each([1, 1.25])(
  "375px dialog scrolls settings and keeps exact preview/actions visible at DPR %s",
  async (dpr) => {
    const { context, page, errors } = await open(375, dpr);
    try {
      await page.getByRole("combobox", { name: "Format", exact: true }).selectOption("sheet");
      await page.getByRole("combobox", { name: "Layout", exact: true }).selectOption("grid");
      await page.getByLabel("Scale", { exact: true }).fill("2");
      await page.getByLabel("Padding", { exact: true }).fill("1");
      await page.getByRole("combobox", { name: "Background", exact: true }).selectOption("color");
      await page.getByLabel("Background color", { exact: true }).fill("#00ff00");
      const canvas = page.getByLabel("Export pixel preview", { exact: true });
      await browserExpect(canvas).toHaveAttribute("data-scale", dpr === 1 ? "4" : "5");
      const geometry = await page.evaluate(() => {
        const settings = document.querySelector(".export-settings") as HTMLElement;
        const preview = document.querySelector(".export-preview-surface") as HTMLElement;
        const actions = document.querySelector(".export-actions") as HTMLElement;
        return {
          scroll: settings.scrollHeight > settings.clientHeight,
          preview: preview.getBoundingClientRect().toJSON(),
          actions: actions.getBoundingClientRect().toJSON(),
          width: document.querySelector("dialog")?.getBoundingClientRect().width,
        };
      });
      expect(geometry.scroll).toBe(true);
      expect(geometry.preview.bottom).toBeLessThan(720);
      expect(geometry.actions.bottom).toBeLessThan(720);
      expect(geometry.width).toBeLessThanOrEqual(375);
      const info = await canvas.evaluate((element) => {
        const canvas = element as HTMLCanvasElement,
          rect = canvas.getBoundingClientRect();
        return { left: rect.left, top: rect.top, scale: Number(canvas.dataset.scale) };
      });
      const screenshot = decodePng(await page.screenshot());
      const pixel = (x: number, y: number) => {
        const offset =
          (Math.round(info.top * dpr + y) * screenshot.width + Math.round(info.left * dpr + x)) * 4;
        return [...screenshot.data.slice(offset, offset + 4)];
      };
      expect(pixel(1, 1)).toEqual([0, 255, 0, 255]);
      expect(pixel(info.scale + 1, info.scale + 1)).toEqual([255, 0, 0, 255]);
      expect(pixel(3 * info.scale + 1, info.scale + 1)).toEqual([0, 0, 255, 255]);
      if (process.env.DOTTERY_EXPORT_SCREENSHOT)
        await page.screenshot({ path: join(tmpdir(), "opencode", `p15-export-375-${dpr}.png`) });
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  },
);
