import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, expect as browserExpect, chromium } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, test } from "vitest";

const fixture = `
import React, { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BeginnerTour, useBeginnerTour } from '/src/beginner/Tour.tsx';
import '/src/App.css';
import '/src/settings-theme.css';

const h = React.createElement;
function Fixture() {
  const tour = useBeginnerTour();
  const [panelsOpen, setPanelsOpen] = useState(false);
  useEffect(() => {
    window.firstTour ??= tour;
    window.currentTour = tour;
  }, [tour]);
  const target = (action, label) => h('button', {
    type: 'button', 'data-tour-action': action, onClick: () => tour.signal(action),
  }, label);
  return h('div', { className: 'editor-shell' },
    h('header', { className: 'menu-bar' },
      h('button', { type: 'button', onClick: tour.start }, 'Take the tour'),
      h('button', {
        className: 'panel-toggle', type: 'button', 'aria-controls': 'view-inspector',
        'aria-expanded': panelsOpen, onClick: () => setPanelsOpen(!panelsOpen),
      }, 'View panels'),
      target('export', 'Export artwork')),
    h('div', { className: 'document-bar' }, target('undo', 'Undo')),
    h('main', { className: 'canvas-workspace' }, h('div', { className: 'canvas-view' },
      h('canvas', { 'data-tour-action': 'draw', tabIndex: 0, onClick: () => tour.signal('draw') }))),
    h('aside', { id: 'view-inspector', className: 'view-inspector' + (panelsOpen ? ' is-open' : '') },
      h('button', { className: 'panel-close', type: 'button', onClick: () => setPanelsOpen(false) }, 'Close panels'),
      h('div', { 'data-tour-action': 'color' },
        h('button', { type: 'button', onClick: () => tour.signal('color') }, 'Swatch')),
      target('layer', 'Add layer')),
    h('div', { className: 'timeline-area' }, target('frame', 'Add frame'), target('play', 'Play')),
    h('footer', { className: 'status-bar' }, 'Dottery'),
    h(BeginnerTour, tour));
}
createRoot(document.getElementById('root')).render(h(StrictMode, null, h(Fixture)));
`;

let server: ViteDevServer;
let browser: Browser;
let url: string;

beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
    cacheDir: join(tmpdir(), "opencode", `dottery-tour-vite-${process.pid}`),
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0 },
    plugins: [
      {
        name: "beginner-tour-fixture",
        resolveId: (id) => (id === "tour-fixture" ? "\0tour-fixture.js" : undefined),
        load: (id) => (id === "\0tour-fixture.js" ? fixture : undefined),
        configureServer(instance) {
          instance.middlewares.use((request, response, next) => {
            if (request.url !== "/__tour.html") return next();
            void instance
              .transformIndexHtml(
                request.url,
                '<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/@id/tour-fixture"></script>',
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
  if (!address || typeof address === "string") throw new Error("Expected an ephemeral tour port");
  url = `http://127.0.0.1:${address.port}/__tour.html`;
  browser = await chromium.launch();
}, 20_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

test("the tour advances only on its current action, including when using the original callbacks", async () => {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(4_000);
  try {
    await page.goto(url);
    const start = page.getByRole("button", { name: "Take the tour" });
    const exportButton = page.getByRole("button", { name: "Export artwork" });
    const tour = page.getByRole("complementary", { name: "Beginner tour" });
    const progress = tour.getByRole("status");
    await browserExpect(tour).toHaveCount(0);
    await start.click();
    await browserExpect(progress).toContainText("Step 1 of 7");
    await exportButton.click();
    await browserExpect(progress).toContainText("Step 1 of 7");

    await page.evaluate("window.firstTour.signal('draw'); window.firstTour.signal('draw')");
    await browserExpect(progress).toContainText("Step 2 of 7");
    expect(
      await page.evaluate(
        `['start', 'signal', 'skip', 'back', 'dismiss'].every(key => window.firstTour[key] === window.currentTour[key])`,
      ),
    ).toBe(true);
    await tour.getByRole("button", { name: "Back" }).click();
    await browserExpect(progress).toContainText("Step 1 of 7");
    for (const [action, next] of [
      ["draw", 2],
      ["color", 3],
      ["undo", 4],
      ["layer", 5],
      ["frame", 6],
      ["play", 7],
    ] as const) {
      if (action === "color") await page.getByRole("button", { name: "Swatch" }).click();
      else await page.locator(`[data-tour-action="${action}"]`).click();
      await browserExpect(progress).toContainText(`Step ${next} of 7`);
    }
    await exportButton.click();
    await browserExpect(progress).toContainText("Tour complete");
    await browserExpect(exportButton).toBeFocused();
    await browserExpect(page.locator("[data-tour-step]")).toHaveCount(0);
    await start.click();
    await browserExpect(progress).toContainText("Step 1 of 7");
    await tour.getByRole("button", { name: "Skip tour" }).click();
    await browserExpect(tour).toHaveCount(0);
    await start.click();
    await page.evaluate(
      `for (const action of ['draw', 'color', 'undo', 'layer', 'frame', 'play', 'export']) window.firstTour.signal(action)`,
    );
    await browserExpect(progress).toContainText("Tour complete");
    await tour.getByRole("button", { name: "Finish" }).click();
    await browserExpect(tour).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
}, 25_000);

test("the mobile rail and target highlighting leave drawing and keyboard focus usable", async () => {
  const page = await browser.newPage({
    viewport: { width: 375, height: 667 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(4_000);
  try {
    await page.goto(url);
    const tour = page.getByRole("complementary", { name: "Beginner tour" });
    const canvas = page.locator('canvas[data-tour-action="draw"]');
    const panels = page.getByRole("button", { name: "View panels" });
    const swatch = page.getByRole("button", { name: "Swatch" });
    const showTarget = tour.getByRole("button", { name: "Show target" });
    await page.getByRole("button", { name: "Take the tour" }).press("Enter");
    await browserExpect(tour).toBeFocused();
    await browserExpect(canvas).toHaveCSS("outline-style", "dashed");

    await page.keyboard.press("Tab");
    await browserExpect(showTarget).toBeFocused();
    await page.keyboard.press("Enter");
    await browserExpect(canvas).toBeFocused();
    await canvas.click();
    await browserExpect(tour.getByRole("status")).toContainText("Step 2 of 7");
    await browserExpect(canvas).toBeFocused();
    await browserExpect(panels).toHaveCSS("outline-style", "dashed");
    await showTarget.press("Enter");
    await browserExpect(panels).toBeFocused();
    await panels.press("Enter");
    await browserExpect(swatch).toBeVisible();
    await browserExpect(page.locator('[data-tour-action="color"]')).toHaveCSS(
      "outline-style",
      "dashed",
    );
    const railBounds = await tour.boundingBox();
    const inspectorBounds = await page.locator("#view-inspector").boundingBox();
    if (!railBounds || !inspectorBounds) throw new Error("Expected visible rail and inspector");
    expect(railBounds.x + railBounds.width).toBeLessThanOrEqual(375);
    expect(railBounds.y + railBounds.height).toBeLessThanOrEqual(667);
    expect(inspectorBounds.y + inspectorBounds.height).toBeLessThanOrEqual(railBounds.y);
    await showTarget.press("Enter");
    await browserExpect(swatch).toBeFocused();

    await page.evaluate(
      "window.firstTour.signal('color'); window.firstTour.signal('undo'); window.firstTour.signal('layer')",
    );
    await browserExpect(tour.getByRole("status")).toContainText("Step 5 of 7");
    const closePanels = page.getByRole("button", { name: "Close panels" });
    await showTarget.press("Enter");
    await browserExpect(closePanels).toBeFocused();
    await page.keyboard.press("Enter");
    await showTarget.press("Enter");
    await browserExpect(page.getByRole("button", { name: "Add frame" })).toBeFocused();
    await tour.getByRole("button", { name: "Skip tour" }).press("Enter");
    await browserExpect(canvas).toBeFocused();
  } finally {
    await page.close();
  }
}, 20_000);
