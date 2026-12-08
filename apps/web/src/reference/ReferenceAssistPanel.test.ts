import { fileURLToPath } from "node:url";
import { type Browser, expect as browserExpect, chromium, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, test } from "vitest";

const fixture = `
import { createElement as h, useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createFrame, createPalette, createProject, createReferenceAsset, createSprite } from '@dottery/core';
import { History } from '@dottery/core/commands';
import { encodePng } from '@dottery/core/formats';
import { ReferenceAssistPanel } from '/src/reference/ReferenceAssistPanel.tsx';
import '/src/App.css';

const data = new Uint8ClampedArray([
  255,0,0,255, 255,0,0,255, 0,0,255,255, 0,0,255,255,
  255,0,0,255, 255,0,0,255, 0,0,255,255, 0,0,255,255,
]);
const { assetId, asset } = createReferenceAsset(encodePng({width:4,height:2,data}), 'image/png');
const reference = {
  id:'photo', name:'Photograph', assetId, sourceInfo:{width:4,height:2,mime:'image/png',hash:assetId},
  x:0,y:0,scale:1,rotation:0,flipH:false,flipV:false,opacity:50,placement:'below',locked:false,visible:true,
};
const project = createProject({ palettes:[createPalette({id:'palette',colors:[{r:0,g:255,b:0,a:255}]})],
  assets:{[assetId]:asset}, sprites:[createSprite({id:'sprite',width:4,height:4,paletteId:'palette',
    frames:[createFrame(),createFrame({index:1})], references:[reference]})],
});
const history = new History(project);
const calls = { previews:[], grids:[], palettes:[] };
const art = { width:4, height:4, data:new Uint8ClampedArray(64) };
const sourceImage = { width:4, height:2, data };

function Fixture() {
  const [state, set] = useState({});
  const [preview, setPreview] = useState(null);
  const onPreview = useCallback(image => {
    calls.previews.push(image && Array.from(image.data));
    setPreview(image);
  }, []);
  const sprite = project.sprites[0];
  window.assist = { calls, set,
    undo:()=>{history.undo(); set({...state});},
    layers:() => sprite.layers.slice(1).map(layer => {
      const cel = sprite.cels.find(item => item.layerId === layer.id);
      return { name:layer.name, guide:!!layer.isGuide, frame:cel.frameIndex, first:Array.from(cel.buffer.data.slice(0,4)) };
    }),
  };
  return h('div', {className:'editor-shell'}, h('aside', {className:'view-inspector is-open'},
    h('output', {'aria-label':'Preview state','data-unrelated':String(!!state.unrelated)}, preview ? 'Shown' : 'Off'),
    state.closed ? null : h(ReferenceAssistPanel, {project, sprite, art, reference:sprite.references[0], sourceImage,
      frameIndex:1, disabled:false, ...state, onPreview,
      onCommand:(command,label)=>{history.execute(command,{label}); set({...state});},
      onGrid:suggestion=>calls.grids.push(suggestion), onPalette:colors=>calls.palettes.push(colors),
    })));
}
createRoot(document.getElementById('root')).render(h(Fixture));
`;

let server: ViteDevServer;
let browser: Browser;
let url: string;

beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    cacheDir: fileURLToPath(
      new URL("../../node_modules/.vite-reference-assist-test", import.meta.url),
    ),
    logLevel: "silent",
    server: { host: "127.0.0.1", port: 0, strictPort: false },
    plugins: [
      {
        name: "reference-assist-panel-test",
        resolveId: (id) => (id === "assist-test" ? "\0assist-test.js" : undefined),
        load: (id) => (id === "\0assist-test.js" ? fixture : undefined),
        configureServer(instance) {
          instance.middlewares.use((request, response, next) => {
            if (request.url !== "/__assist-test.html") return next();
            void instance
              .transformIndexHtml(
                request.url,
                '<!doctype html><div id="root"></div><script type="module" src="/@id/assist-test"></script>',
              )
              .then((html) => {
                response.setHeader("Content-Type", "text/html");
                response.end(html);
              }, next);
          });
        },
      },
    ],
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string") throw new Error("Expected an isolated Vite port");
  url = `http://127.0.0.1:${address.port}/__assist-test.html`;
  browser = await chromium.launch();
}, 30_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function open(width = 1000): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.goto(url);
  return page;
}

test("publishes stable, transient preview and heat tint pixels and cleans up on unmount", async () => {
  const page = await open();
  try {
    const preview = page.getByRole("button", { name: "Pixelate preview" });
    await preview.press("Enter", { timeout: 4000 });
    await browserExpect(preview).toHaveAttribute("aria-pressed", "true");
    const previewState = page.getByLabel("Preview state");
    await browserExpect(previewState).toHaveText("Shown");
    const first: number[] = await page.evaluate("window.assist.calls.previews.at(-1)");
    expect(first).toHaveLength(64);
    expect(first.slice(0, 4)).toEqual([255, 0, 0, 128]);
    await page.evaluate("window.assist.set({ unrelated:true })");
    await browserExpect(previewState).toHaveAttribute("data-unrelated", "true");
    expect(await page.evaluate("window.assist.calls.previews")).toEqual([first]);

    const check = page.getByRole("button", { name: "Check my work" });
    await check.press("Enter");
    await browserExpect(preview).toHaveAttribute("aria-pressed", "false");
    await browserExpect(check).toHaveAttribute("aria-pressed", "true");
    const tint: number[] = await page.evaluate("window.assist.calls.previews.at(-1)");
    expect(tint).toHaveLength(64);
    expect(tint.slice(0, 4)).toEqual([255, 64, 0, 192]);
    expect(await page.evaluate("window.assist.calls.previews.at(-2)")).toBeNull();
    expect(await page.evaluate("window.assist.layers()")).toEqual([]);

    await page.evaluate("window.assist.set({closed:true})");
    await browserExpect(previewState).toHaveText("Off");
    expect(await page.evaluate("window.assist.calls.previews.at(-1)")).toBeNull();
  } finally {
    await page.close();
  }
}, 15_000);

test("creates separate layer commands in the requested frame and honors draft palette options", async () => {
  const page = await open();
  try {
    const colors = page.getByRole("combobox", { name: "Draft colors" });
    await colors.selectOption({ label: "Limit colors" });
    const limit = page.getByRole("spinbutton", { name: "Color limit" });
    await limit.fill("0");
    const create = page.getByRole("button", { name: "Create draft layer" });
    await browserExpect(create).toBeDisabled();
    await browserExpect(limit).toHaveAttribute("aria-invalid", "true");

    await colors.selectOption({ label: "Current palette" });
    await create.press("Enter");
    expect(await page.evaluate("window.assist.layers()")).toEqual([
      { name: "Draft (from ref)", guide: false, frame: 1, first: [0, 255, 0, 255] },
    ]);
    await page.getByRole("button", { name: "Trace guide" }).press("Enter");
    const layers = await page.evaluate("window.assist.layers()");
    expect(layers).toHaveLength(2);
    expect(layers).toContainEqual(expect.objectContaining({ guide: true, frame: 1 }));
    await page.evaluate("window.assist.undo()");
    await expect.poll(() => page.evaluate("window.assist.layers().length")).toBe(1);
  } finally {
    await page.close();
  }
}, 15_000);

test("shows the grid and source colors before any explicit action", async () => {
  const page = await open(375);
  try {
    await page.getByRole("button", { name: "Match grid" }).press("Enter");
    await browserExpect(page.getByRole("img", { name: "Suggested grid preview" })).toBeVisible();
    await browserExpect(page.getByText("4 × 2 px canvas")).toBeVisible();
    expect(await page.evaluate("window.assist.calls.grids")).toEqual([]);
    await page.getByRole("button", { name: "Create new sprite" }).press("Enter");
    expect(await page.evaluate("window.assist.calls.grids")).toEqual([
      { width: 4, height: 2, gridSettings: { w: 2, h: 2, offsetX: 0, offsetY: 0 } },
    ]);

    await page.getByRole("button", { name: "Palette from reference" }).press("Enter");
    const list = page.getByRole("list", { name: "Extracted colors" });
    const count = page.getByRole("spinbutton", { name: "Colors to extract" });
    await count.fill("1");
    await browserExpect(list.getByRole("listitem")).toHaveCount(1);
    await count.fill("2");
    await browserExpect(list.getByRole("listitem")).toHaveCount(2);
    expect(await page.evaluate("window.assist.calls.palettes")).toEqual([]);
    await page.getByRole("button", { name: "Apply colors" }).press("Enter");
    const swatches = await page.evaluate("window.assist.calls.palettes.at(-1)");
    expect(swatches).toHaveLength(2);
    expect(swatches).toEqual(
      expect.arrayContaining([
        { r: 255, g: 0, b: 0, a: 255 },
        { r: 0, g: 0, b: 255, a: 255 },
      ]),
    );
  } finally {
    await page.close();
  }
}, 15_000);
