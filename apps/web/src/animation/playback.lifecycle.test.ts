import { fileURLToPath } from "node:url";
import { decodePng } from "@dottery/core/formats";
import { type Browser, expect as browserExpect, chromium, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, test } from "vitest";

const fixture = `
import React, { act, StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createSprite, createFrame, createTag } from '@dottery/core';
import { usePlayback } from '/src/animation/usePlayback.ts';
import { AnimationPreview } from '/src/animation/AnimationPreview.tsx';
async function perform(action) {
 globalThis.IS_REACT_ACT_ENVIRONMENT = true;
 try { return await act(action); } finally { globalThis.IS_REACT_ACT_ENVIRONMENT = false; }
}
let now = 0, sequence = 0, callbacks = new Map(), api, update, hidden = false;
let seen = [], errors = [], previousCallback;
window.requestAnimationFrame = callback => { callbacks.set(++sequence, callback); return sequence; };
window.cancelAnimationFrame = id => callbacks.delete(id);
Object.defineProperty(performance, 'now', { value: () => now });
Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
const source = createSprite({ width: 2, height: 2, paletteId: 'palette',
 frames: [100, 200, 300].map((durationMs, index) => createFrame({ index, durationMs })),
 tags: [createTag({ name: 'Reverse', from: 0, to: 2, direction: 'reverse', repeat: 2 }), createTag({ name: 'Last', from:1, to:2, direction:'reverse' })] });
const image = { width: 2, height: 2, data: new Uint8ClampedArray([255,0,0,255, 0,0,255,255, 0,255,0,255, 255,255,255,255]) };
function Fixture() {
 const [options, setOptions] = useState({ sprite: source, revision: 0, frameIndex: 0, tagName: '', loop: true, speed: 1, callbackVersion: 0 });
 const [currentImage, setImage] = useState(image);
 update = setOptions;
 api = usePlayback({ ...options, onFrame: index => { seen.push([index, options.callbackVersion]); setOptions(old => ({...old, frameIndex:index})); if (options.pauseOnFrame) api.pause(); }, onError: message => errors.push(message) });
 window.fixture = {
  toggle: () => perform(() => api.toggle()), pause: () => perform(() => api.pause()),
  set: patch => perform(() => update(old => ({...old, ...patch}))),
  changeSprite: () => perform(() => update(old => ({...old, sprite: {...old.sprite}}))),
  tick: time => perform(() => { now = time; const pending = [...callbacks.values()]; previousCallback = pending[0]; callbacks.clear(); pending.forEach(callback => callback(time)); }),
  staleTick: time => perform(() => previousCallback?.(time)),
  blur: () => perform(() => window.dispatchEvent(new Event('blur'))),
  visibility: value => perform(() => { hidden = value; document.dispatchEvent(new Event('visibilitychange')); }),
  state: () => ({ playing: api.playing, requests: callbacks.size, seen, errors }),
  unmount: () => perform(() => root.unmount()),
  invalidImage: () => perform(() => setImage({...image, data:new Uint8ClampedArray(1)})),
  largeImage: () => perform(() => { const data = new Uint8ClampedArray(2048*2048*4); data.set([255,0,0,255],data.length-4); setImage({width:2048,height:2048,data}); }),
  restoreImage: () => perform(() => setImage(image)),
 };
 return React.createElement(React.Fragment, null,
   React.createElement('output', {id:'state', 'data-frame':options.frameIndex, 'data-playing':api.playing}),
   React.createElement(AnimationPreview, {image:currentImage}));
}
const root = createRoot(document.getElementById('root'));
await perform(() => root.render(React.createElement(StrictMode, null, React.createElement(Fixture))));
`;

let server: ViteDevServer;
let browser: Browser;
let url: string;

beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, strictPort: false },
    plugins: [
      {
        name: "isolated-p13-worker-fixture",
        resolveId(id) {
          if (id === "p13-worker-fixture") return "\0p13-worker-fixture.js";
        },
        load(id) {
          if (id === "\0p13-worker-fixture.js") return fixture;
        },
        configureServer(instance) {
          instance.middlewares.use((request, response, next) => {
            if (request.url !== "/__p13-worker.html") return next();
            const html = `<html><head><style>body{margin:0;background:#181b23;color:#e3e6ed;font:12px 'Segoe UI',sans-serif}button,select{font:inherit}.animation-preview{box-sizing:border-box;width:360px;padding:8px;background:#20242e;border:1px solid #8993a6;z-index:100}.preview-toolbar{display:flex;align-items:center;gap:8px}.preview-handle{flex:1}.preview-help{display:block}.select-field{display:grid}.preview-viewport{background:#303642}</style></head><body><div id="root"></div><script type="module" src="/@id/p13-worker-fixture"></script></body></html>`;
            void instance.transformIndexHtml(request.url, html).then((result) => {
              response.setHeader("Content-Type", "text/html");
              response.end(result);
            });
          });
        },
      },
    ],
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string")
    throw new Error("Expected isolated ephemeral server address");
  url = `http://127.0.0.1:${address.port}/__p13-worker.html`;
  browser = await chromium.launch({ headless: true });
}, 30_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function open(dpr = 1, width = 640) {
  const context = await browser.newContext({
    viewport: { width, height: 640 },
    deviceScaleFactor: dpr,
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(url);
  await browserExpect(page.locator("#state")).toHaveAttribute("data-frame", "0");
  return { page, context, errors };
}

async function call(page: Page, expression: string) {
  return page.evaluate(`window.fixture.${expression}`);
}
async function state(page: Page) {
  return page.evaluate("window.fixture.state()") as Promise<{
    playing: boolean;
    requests: number;
    seen: [number, number][];
    errors: string[];
  }>;
}

test("actual StrictMode hook keeps its clock and latest callbacks across frame renders; pause/restart/seek", async () => {
  const { page, context, errors } = await open();
  try {
    await call(page, "toggle()");
    await call(page, "tick(99)");
    await browserExpect(page.locator("#state")).toHaveAttribute("data-frame", "0");
    await call(page, "tick(100)");
    await call(page, "set({callbackVersion: 1})");
    await call(page, "tick(299)");
    await browserExpect(page.locator("#state")).toHaveAttribute("data-frame", "1");
    await call(page, "tick(300)");
    expect((await state(page)).seen).toEqual([
      [1, 0],
      [2, 1],
    ]);
    await call(page, "pause()");
    await call(page, "staleTick(600)");
    expect(await state(page)).toMatchObject({
      playing: false,
      requests: 0,
      seen: [
        [1, 0],
        [2, 1],
      ],
    });
    await call(page, "set({frameIndex: 1})");
    await call(page, "toggle()");
    await call(page, "tick(500)");
    await browserExpect(page.locator("#state")).toHaveAttribute("data-frame", "2");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("actual hook pauses on document, target, settings, blur, hidden and unmount; stale RAF is inert", async () => {
  const { page, context, errors } = await open();
  try {
    for (const change of [
      "set({revision:1})",
      "changeSprite()",
      "set({tagName:'Reverse'})",
      "set({loop:false})",
      "set({speed:2})",
      "blur()",
      "visibility(true)",
    ]) {
      await call(page, "toggle()");
      expect(await state(page)).toMatchObject({ playing: true, requests: 1 });
      await call(page, change);
      expect(await state(page)).toMatchObject({ playing: false, requests: 0 });
    }
    await call(page, "visibility(false)");
    await call(page, "toggle()");
    await call(page, "tick(10)");
    await call(page, "unmount()");
    await call(page, "staleTick(9000)");
    expect((await state(page)).requests).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("finite speed-adjusted reverse playback finishes on its last frame and invalid settings report errors", async () => {
  const { page, context, errors } = await open();
  try {
    await call(page, "set({frameIndex:2,tagName:'Reverse',loop:false,speed:2})");
    await call(page, "toggle()");
    await call(page, "tick(150)");
    await browserExpect(page.locator("#state")).toHaveAttribute("data-frame", "1");
    await call(page, "tick(250)");
    await browserExpect(page.locator("#state")).toHaveAttribute("data-frame", "0");
    await call(page, "tick(300)");
    expect(await state(page)).toMatchObject({
      playing: false,
      requests: 0,
      seen: [
        [1, 0],
        [0, 0],
      ],
    });
    await call(page, "set({speed:0})");
    await call(page, "toggle()");
    expect(await state(page)).toMatchObject({ playing: false, requests: 0 });
    expect((await state(page)).errors[0]).toMatch(/speed/i);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("an initial frame callback can pause without leaving an orphaned RAF or playing state", async () => {
  const { page, context } = await open();
  try {
    await call(page, "set({tagName:'Last',pauseOnFrame:true})");
    await call(page, "toggle()");
    expect(await state(page)).toMatchObject({ playing: false, requests: 0, seen: [[2, 0]] });
  } finally {
    await context.close();
  }
});

test.each([1, 1.25, 1.5, 1.75, 2, 1.1])(
  "actual preview paints exact physical cells at all zooms at DPR %s; keyboard movement, close and reopen",
  async (dpr) => {
    const { page, context, errors } = await open(dpr);
    try {
      await page.getByRole("button", { name: "Animation preview", exact: true }).click();
      const canvas = page.getByRole("img", { name: "Current animation frame" });
      const scaleControl = page.getByLabel("Preview scale");
      for (const zoom of [1, 2, 4]) {
        await scaleControl.selectOption(String(zoom));
        await browserExpect(canvas).toHaveAttribute("data-zoom", String(zoom));
        const image = decodePng(await canvas.screenshot());
        const scale = Math.max(1, Math.round(zoom * dpr));
        const colors = [
          [255, 0, 0, 255],
          [0, 0, 255, 255],
          [0, 255, 0, 255],
          [255, 255, 255, 255],
        ];
        for (let y = 0; y < scale * 2; y++)
          for (let x = 0; x < scale * 2; x++) {
            const offset = (y * image.width + x) * 4;
            expect([...image.data.subarray(offset, offset + 4)]).toEqual(
              colors[Math.floor(y / scale) * 2 + Math.floor(x / scale)],
            );
          }
      }
      const dialog = page.getByRole("dialog", { name: "Animation preview" });
      const before = await dialog.boundingBox();
      await page.getByRole("button", { name: /Move animation preview/ }).press("ArrowRight");
      const after = await dialog.boundingBox();
      expect(after?.x).toBe((before?.x ?? 0) + 1);
      if (dpr === 1) {
        const handle = await page
          .getByRole("button", { name: /Move animation preview/ })
          .boundingBox();
        if (!handle || !after) throw new Error("Expected movable preview bounds");
        await page.mouse.move(handle.x + 10, handle.y + 10);
        await page.mouse.down();
        await page.mouse.move(handle.x + 34, handle.y + 22);
        await page.mouse.up();
        await browserExpect(dialog).toHaveCSS("left", `${after.x + 24}px`);
        await browserExpect(dialog).toHaveCSS("top", `${after.y + 12}px`);
      }
      if (dpr === 1 && process.env.DOTTERY_PREVIEW_SCREENSHOT)
        await page.screenshot({ path: `${process.env.DOTTERY_PREVIEW_SCREENSHOT}-desktop.png` });
      await page.getByRole("button", { name: "Close animation preview" }).click();
      await browserExpect(dialog).toHaveCount(0);
      await page.getByRole("button", { name: "Animation preview", exact: true }).click();
      await browserExpect(canvas).toHaveAttribute("data-zoom", "4");
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  },
  20_000,
);

test("preview shows errors and bounds large-image allocations inside a narrow scrollable window", async () => {
  const { page, context, errors } = await open(1.5, 375);
  try {
    await page.getByRole("button", { name: "Animation preview", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Animation preview" });
    const bounds = await dialog.boundingBox();
    expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(367);
    await call(page, "invalidImage()");
    await browserExpect(page.getByRole("alert")).toContainText("exact non-shared RGBA bytes");
    await call(page, "largeImage()");
    await page.getByLabel("Preview scale").selectOption("4");
    const canvas = page.getByRole("img", { name: "Current animation frame" });
    await browserExpect(canvas).toHaveAttribute("data-zoom", "4");
    const dimensions = await canvas.evaluate((element) => ({
      width: (element as HTMLCanvasElement).width,
      height: (element as HTMLCanvasElement).height,
    }));
    expect(dimensions.width * dimensions.height).toBeLessThan(375 * 640 * 4);
    await page.getByRole("region", { name: /Preview image/ }).evaluate((element) => {
      element.scrollLeft = element.scrollWidth;
      element.scrollTop = element.scrollHeight;
      element.dispatchEvent(new Event("scroll"));
    });
    await browserExpect(canvas).toHaveAttribute("data-scale", "6");
    const redPixels = await canvas.evaluate((element) => {
      const target = element as HTMLCanvasElement;
      const bytes = target.getContext("2d")?.getImageData(0, 0, target.width, target.height).data;
      let count = 0;
      if (bytes)
        for (let index = 0; index < bytes.length; index += 4)
          if (bytes[index] === 255 && bytes[index + 3] === 255) count++;
      return count;
    });
    expect(redPixels).toBe(36);
    await call(page, "restoreImage()");
    await browserExpect(page.getByRole("alert")).toHaveCount(0);
    const restored = await canvas.evaluate((element) => [
      ...((element as HTMLCanvasElement).getContext("2d")?.getImageData(0, 0, 1, 1).data ?? []),
    ]);
    expect(restored).toEqual([255, 0, 0, 255]);
    if (process.env.DOTTERY_PREVIEW_SCREENSHOT)
      await page.screenshot({ path: `${process.env.DOTTERY_PREVIEW_SCREENSHOT}-narrow.png` });
    await page.setViewportSize({ width: 320, height: 480 });
    await browserExpect
      .poll(async () => {
        const resized = await dialog.boundingBox();
        return (resized?.x ?? Infinity) + (resized?.width ?? Infinity);
      })
      .toBeLessThanOrEqual(312);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}, 20_000);
