import { fileURLToPath } from "node:url";
import { decodePng } from "@dottery/core/formats";
import { type Browser, expect as browserExpect, chromium, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, test } from "vitest";

const fixture = `
import { createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createPalette, createProject, createReferenceAsset, createSprite } from '@dottery/core';
import { History } from '@dottery/core/commands';
import { encodePng } from '@dottery/core/formats';
import { ReferencesPanel, SideReferenceViewer } from '/src/reference/ReferencesPanel.tsx';
import '/src/App.css';

const image = { width: 3, height: 2, data: new Uint8ClampedArray([
  255,0,0,255, 0,255,0,255, 0,0,255,255,
  255,255,0,255, 0,255,255,255, 152,15,237,255,
]) };
const { assetId, asset } = createReferenceAsset(encodePng(image), 'image/png');
const reference = (id, name) => ({
  id, name, assetId, sourceInfo: { width:3, height:2, mime:'image/png', hash:assetId },
  x:0, y:0, scale:1, rotation:0, flipH:false, flipV:false,
  opacity:50, placement:'below', locked:false, visible:true,
});
const project = createProject({
  palettes:[createPalette({id:'palette'})], assets:{[assetId]:asset},
  sprites:[createSprite({ id:'sprite', width:4, height:4, paletteId:'palette',
    references:[reference('photo','Photograph'), reference('sketch','Sketch')],
  })],
});
const history = new History(project);
const calls = { edits:[], add:0, palettes:[] };

function Fixture() {
  const [, revision] = useState(0);
  const [selectedId, onSelect] = useState('photo');
  const [hidden, setHidden] = useState(false);
  const [compare, onCompare] = useState(null);
  const [editingOnCanvas, setEditing] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [overrides, set] = useState({});
  function edit(command, label) {
    history.execute(command, {label});
    calls.edits.push(command);
    revision(value=>value + 1);
  }
  window.panel = {
    calls, set, setDrawerOpen,
    setLocked: locked=>edit({type:'LockReference',params:{spriteId:'sprite',referenceId:'photo',locked}}, 'Lock'),
    setTint: tintMode=>edit({type:'SetReferenceTransform',params:{spriteId:'sprite',referenceId:'photo',tintMode}}, 'Tint'),
  };
  const shared = { references:project.sprites[0].references ?? [], images:new Map([[assetId, image]]),
    selectedId, hidden, ...overrides };
  return h('div', {className:'editor-shell'},
    h('main', {id:'canvas-workspace', className:'canvas-workspace'},
      h('div', {className:'canvas-view',role:'region','aria-label':'Artwork viewport'}),
      h(SideReferenceViewer, shared)),
    h('aside', {className:'view-inspector' + (drawerOpen ? ' is-open' : '')},
      h(ReferencesPanel, {...shared, spriteId:'sprite', compare, editingOnCanvas,
        onSelect, onCompare, onToggleHidden:()=>setHidden(!hidden), onEditOnCanvas:()=>setEditing(!editingOnCanvas),
        onAdd:()=>calls.add++, onMakePalette:id=>calls.palettes.push(id), onEdit:edit })));
}
createRoot(document.getElementById('root')).render(h(Fixture));
`;

let server: ViteDevServer;
let browser: Browser;
let url: string;

beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
    cacheDir: fileURLToPath(
      new URL("../../node_modules/.vite-references-panel-test", import.meta.url),
    ),
    logLevel: "silent",
    server: { host: "127.0.0.1", port: 0, strictPort: false },
    plugins: [
      {
        name: "reference-panel-test",
        resolveId: (id) => (id === "reference-test" ? "\0reference-test.js" : undefined),
        load: (id) => (id === "\0reference-test.js" ? fixture : undefined),
        configureServer(instance) {
          instance.middlewares.use((request, response, next) => {
            if (request.url !== "/__reference-test.html") return next();
            void instance
              .transformIndexHtml(
                request.url,
                '<!doctype html><div id="root"></div><script type="module" src="/@id/reference-test"></script>',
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
  url = `http://127.0.0.1:${address.port}/__reference-test.html`;
  browser = await chromium.launch();
}, 30_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function open(width = 1000) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(url);
  try {
    await browserExpect(page.getByRole("heading", { name: "References", exact: true })).toBeVisible(
      { timeout: 4000 },
    );
  } catch (cause) {
    await page.close();
    if (errors.length) throw new Error(errors.join("\n"), { cause });
    throw cause;
  }
  return page;
}

function edits(page: Page): Promise<unknown[]> {
  return page.evaluate("window.panel.calls.edits");
}

test("keeps selection explicit after reordering, hiding and deleting a reference", async () => {
  const page = await open();
  try {
    const add = page.getByRole("button", { name: "Add reference" });
    await add.press("Enter");
    expect(await page.evaluate("window.panel.calls.add")).toBe(1);
    await page.getByRole("button", { name: /^Sketch/ }).press("Enter");
    const list = page.getByRole("list", { name: "Reference images" });
    await browserExpect(list.getByRole("button").first()).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Make palette from reference" }).press("Enter");
    expect(await page.evaluate("window.panel.calls.palettes")).toEqual(["sketch"]);
    await page.getByRole("button", { name: "Move reference down" }).press("Enter");
    await browserExpect(list.getByRole("button").first()).toContainText("Photograph");
    await page.getByRole("button", { name: "Hide reference", exact: true }).press("Enter");
    await browserExpect(list.getByRole("button", { name: /^Sketch/ })).toContainText("Hidden");
    await page.getByRole("button", { name: "Delete reference" }).press("Enter");
    await browserExpect(page.getByText("Select a reference to edit it.")).toBeVisible();
    await page.evaluate("window.panel.set({ references: [] })");
    await browserExpect(page.getByText(/Drop a PNG/)).toBeVisible();
  } finally {
    await page.close();
  }
}, 15_000);

test("dispatches field changes once and enforces the reference lock", async () => {
  const page = await open();
  try {
    const x = page.getByRole("spinbutton", { name: "Reference X" });
    await x.fill("-3.5");
    await x.press("Enter");
    await browserExpect(x).toHaveAttribute("aria-invalid", "true");
    expect(await edits(page)).toEqual([]);

    await x.fill("-3");
    expect(await edits(page)).toEqual([]);
    await x.press("Enter");
    await page.getByRole("spinbutton", { name: "Reference scale" }).fill("0.25");
    await page.getByRole("button", { name: "Rotate 90°" }).click();
    expect(await edits(page)).toEqual([
      {
        type: "SetReferenceTransform",
        params: { spriteId: "sprite", referenceId: "photo", x: -3 },
      },
      {
        type: "SetReferenceTransform",
        params: { spriteId: "sprite", referenceId: "photo", scale: 0.25 },
      },
      {
        type: "SetReferenceTransform",
        params: { spriteId: "sprite", referenceId: "photo", rotation: 90 },
      },
    ]);
    await page.getByRole("button", { name: "Lock reference" }).click();
    await browserExpect(x).toBeDisabled();
    await browserExpect(page.getByRole("slider", { name: "Reference opacity" })).toBeDisabled();
    await browserExpect(page.getByRole("button", { name: "Delete reference" })).toBeDisabled();
    await page.getByRole("button", { name: "Hide all references" }).click();
    await browserExpect(page.getByRole("button", { name: "Show all references" })).toBeVisible();
    await page.getByRole("button", { name: "Unlock reference" }).click();
    await browserExpect(x).toBeEnabled();
    await x.fill("17");
    await page.evaluate("window.panel.setLocked(true)");
    await browserExpect(x).toBeDisabled();
    await page.evaluate("window.panel.setLocked(false)");
    await browserExpect(x).toHaveValue("-3", { timeout: 2000 });
  } finally {
    await page.close();
  }
}, 15_000);

test("commits a native opacity drag once and keeps comparison transient", async () => {
  const page = await open();
  try {
    const opacity = page.getByRole("slider", { name: "Reference opacity" });
    await opacity.scrollIntoViewIfNeeded();
    const box = await opacity.boundingBox();
    if (!box) throw new Error("No opacity slider bounds");
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, y + 28, { steps: 6 });
    expect(await edits(page)).toEqual([]);
    const dragValue = Number(await opacity.inputValue());
    expect(dragValue).toBeGreaterThan(50);
    await page.mouse.up();
    expect(await edits(page)).toEqual([
      {
        type: "SetReferenceOpacity",
        params: { spriteId: "sprite", referenceId: "photo", opacity: dragValue },
      },
    ]);
    await opacity.press("ArrowLeft");
    expect(await edits(page)).toHaveLength(2);
    const compare = page.getByRole("button", { name: "Compare", exact: true });
    await compare.press("Enter");
    const split = page.getByRole("slider", { name: "Compare split" });
    await split.press("End");
    await browserExpect(split).toHaveValue("100");
    await compare.press("Enter");
    await browserExpect(split).toHaveCount(0);
    expect(await edits(page)).toHaveLength(2);
  } finally {
    await page.close();
  }
}, 15_000);

test("keeps the side viewer in the workspace when the narrow inspector closes", async () => {
  const page = await open(375);
  try {
    await page.getByRole("combobox", { name: "Reference placement" }).selectOption("side");
    const viewer = page.getByRole("region", { name: "Side reference", exact: true });
    await page.evaluate("window.panel.setDrawerOpen(false)");
    await browserExpect(
      page.getByRole("heading", { name: "References", exact: true }),
    ).toBeHidden();
    await browserExpect(viewer).toBeVisible({ timeout: 2000 });
    const art = page.getByRole("region", { name: "Artwork viewport" });
    const bounds = await art.boundingBox();
    const side = await viewer.boundingBox();
    if (!bounds || !side) throw new Error("Expected both workspace panes to have bounds");
    expect(bounds.height).toBeGreaterThan(side.height);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(side.y);
    await browserExpect(viewer.getByRole("img")).toBeVisible();

    await page.setViewportSize({ width: 1000, height: 900 });
    const desktopArt = await art.boundingBox();
    const desktopSide = await viewer.boundingBox();
    if (!desktopArt || !desktopSide) throw new Error("Expected both desktop panes to have bounds");
    expect(desktopArt.x + desktopArt.width).toBeLessThanOrEqual(desktopSide.x);
    expect(desktopArt.height).toBe(desktopSide.height);
    await page.evaluate("window.panel.set({ hidden:true })");
    await browserExpect(viewer).toHaveCount(0);
    expect(await art.boundingBox()).toEqual(await page.locator("#canvas-workspace").boundingBox());
  } finally {
    await page.close();
  }
}, 15_000);

test("allows side-only comparison and exposes an explicit canvas edit toggle for overlays", async () => {
  const page = await open();
  try {
    const start = page.getByRole("button", { name: "Edit on canvas", exact: true });
    await browserExpect(start).toBeVisible({ timeout: 2000 });
    await start.press("Enter");
    const done = page.getByRole("button", { name: "Done editing reference", exact: true });
    await browserExpect(done).toHaveAttribute("aria-pressed", "true");
    await done.press("Enter");
    await browserExpect(start).toHaveAttribute("aria-pressed", "false");
    const placement = page.getByRole("combobox", { name: "Reference placement" });
    await placement.selectOption("side");
    await browserExpect(start).toHaveCount(0);
    await page.getByRole("button", { name: /^Sketch/ }).press("Enter");
    await placement.selectOption("side");
    const compare = page.getByRole("button", { name: "Compare", exact: true });
    await browserExpect(compare).toBeEnabled({ timeout: 2000 });
    await compare.press("Enter");
    const split = page.getByRole("slider", { name: "Compare split" });
    await split.press("Home");
    await browserExpect(split).toHaveValue("0");
    expect(await edits(page)).toHaveLength(2);
  } finally {
    await page.close();
  }
}, 15_000);

test("fits the transformed side image and resizes or zooms without document edits", async () => {
  const page = await open();
  try {
    await page.getByRole("combobox", { name: "Reference placement" }).selectOption("side");
    await page.getByRole("button", { name: "Rotate 90°" }).click();
    await page.getByRole("button", { name: "Flip H" }).click();
    await page.getByRole("button", { name: "Flip V" }).click();
    await page.getByRole("slider", { name: "Reference opacity" }).press("End");
    const preview = page.getByRole("img", { name: "Photograph reference preview" });
    await browserExpect(preview).toBeVisible();
    const { width, height, data } = decodePng(await preview.screenshot());
    expect(width).toBeLessThan(height);
    const upperLeft = (Math.floor(height / 6) * width + Math.floor(width / 4)) * 4;
    expect([...data.slice(upperLeft, upperLeft + 4)]).toEqual([0, 0, 255, 255]);

    await page.evaluate("window.panel.setTint('posterize')");
    await browserExpect
      .poll(() =>
        preview.evaluate((element) => {
          const canvas = element as HTMLCanvasElement;
          return [...(canvas.getContext("2d")?.getImageData(2, 1, 1, 1).data ?? [])];
        }),
      )
      .toEqual([170, 0, 255, 255]);
    await page.getByRole("slider", { name: "Reference opacity" }).press("ArrowLeft");
    await browserExpect(preview).toHaveCSS("opacity", "0.99");

    const count = (await edits(page)).length;
    await page.getByRole("combobox", { name: "Reference preview zoom" }).selectOption("4");
    const magnified = await preview.boundingBox();
    expect(magnified).toMatchObject({ width: 8, height: 12 });
    const heightControl = page.getByRole("slider", { name: "Reference preview height" });
    await heightControl.press("End");
    await browserExpect(heightControl).toHaveValue("416");
    await browserExpect(page.getByRole("region", { name: /^Side preview image/ })).toHaveCSS(
      "height",
      "416px",
    );
    expect(await edits(page)).toHaveLength(count);

    await page.evaluate("window.panel.set({ images: new Map(), busy: true })");
    await browserExpect(
      page.getByRole("region", { name: "References", exact: true }).getByRole("status"),
    ).toContainText("Loading reference");
    await page.evaluate("window.panel.set({ images: new Map() })");
    await browserExpect(
      page.getByRole("region", { name: "Side reference", exact: true }).getByRole("status"),
    ).toContainText("preview unavailable");
  } finally {
    await page.close();
  }
}, 15_000);
