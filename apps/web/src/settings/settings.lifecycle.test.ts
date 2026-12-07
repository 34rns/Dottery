import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, expect as browserExpect, chromium, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { EditorPreferences } from "./model.js";

vi.setConfig({ testTimeout: 20_000 });

const fixture = `
import React, { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SettingsDialog } from '/src/settings/SettingsDialog.tsx';
import { defaultPreferences } from '/src/settings/model.ts';
import '/src/App.css';
function Fixture() {
 const [open,setOpen]=useState(false), [preferences,setPreferences]=useState(defaultPreferences);
 window.fixture={preferences:()=>preferences};
 return React.createElement(React.Fragment,null,
  React.createElement('button',{id:'opener',onClick:()=>setOpen(true)},'Open settings'),
  open&&React.createElement(SettingsDialog,{preferences,onClose:()=>setOpen(false),onSave:async next=>{
    if(window.failure)throw new Error('Storage quota exceeded');
    if(window.hold)await new Promise(resolve=>window.release=resolve);
    setPreferences(next);
  }}));
}
createRoot(document.getElementById('root')).render(React.createElement(StrictMode,null,React.createElement(Fixture)));
`;
let server: ViteDevServer, browser: Browser, url: string;
beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
    cacheDir: join(tmpdir(), "opencode", `dottery-p15-settings-vite-${process.pid}`),
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, strictPort: false },
    plugins: [
      {
        name: "isolated-p15-settings",
        resolveId(id) {
          if (id === "p15-settings-fixture") return "\0p15-settings-fixture.js";
        },
        load(id) {
          if (id === "\0p15-settings-fixture.js") return fixture;
        },
        configureServer(instance) {
          instance.middlewares.use((request, response, next) => {
            if (request.url !== "/__p15-settings.html") return next();
            void instance
              .transformIndexHtml(
                request.url,
                '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@id/p15-settings-fixture"></script></body></html>',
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
  url = `http://127.0.0.1:${address.port}/__p15-settings.html`;
  browser = await chromium.launch({ headless: true });
}, 30_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function open(width = 1024) {
  const context = await browser.newContext({ viewport: { width, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.setDefaultTimeout(5_000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(url);
  await page.getByRole("button", { name: "Open settings" }).click();
  await browserExpect(page.getByRole("dialog", { name: "Settings", exact: true })).toBeVisible();
  return { context, page, errors };
}
async function preferences(page: Page): Promise<EditorPreferences> {
  return (await page.evaluate("window.fixture.preferences()")) as EditorPreferences;
}

test("draft, Reset and Cancel preserve live values; Escape restores opener focus in StrictMode", async () => {
  const { context, page, errors } = await open();
  try {
    await browserExpect(page.getByLabel("Pixel grid color", { exact: true })).toBeFocused();
    if (process.env.DOTTERY_SETTINGS_SCREENSHOT) {
      await page.screenshot({ path: join(tmpdir(), "opencode", "p15-settings-desktop.png") });
    }
    await page.getByLabel("Default width", { exact: true }).fill("24");
    expect((await preferences(page)).newWidth).toBe(32);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await browserExpect(page.locator("#opener")).toBeFocused();
    await page.locator("#opener").click();
    await browserExpect(page.getByLabel("Default width", { exact: true })).toHaveValue("32");
    await page.getByLabel("Default width", { exact: true }).fill("24");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    expect((await preferences(page)).newWidth).toBe(24);
    await page.locator("#opener").click();
    await page.getByRole("button", { name: "Reset defaults", exact: true }).click();
    await browserExpect(page.getByLabel("Default width", { exact: true })).toHaveValue("32");
    expect((await preferences(page)).newWidth).toBe(24);
    await page.keyboard.press("Escape");
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await browserExpect(page.locator("#opener")).toBeFocused();
    expect((await preferences(page)).newWidth).toBe(24);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("invalid and storage-failed Save stay open visibly; pending Save disables edits and duplicate submit", async () => {
  const { context, page, errors } = await open();
  try {
    await page.getByLabel("Default width", { exact: true }).fill("0");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await browserExpect(page.getByRole("alert")).toContainText("width");
    expect((await preferences(page)).newWidth).toBe(32);
    await page.getByLabel("Default width", { exact: true }).fill("24");
    await page.evaluate("window.failure=true");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await browserExpect(page.getByRole("alert")).toHaveText("Storage quota exceeded");
    await browserExpect(page.getByRole("dialog")).toBeVisible();
    expect((await preferences(page)).newWidth).toBe(32);
    await page.evaluate("window.failure=false; window.hold=true");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await browserExpect(page.getByRole("button", { name: "Saving…", exact: true })).toBeDisabled();
    await browserExpect(page.getByLabel("Default width", { exact: true })).toBeDisabled();
    await page.evaluate("window.release()");
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    expect((await preferences(page)).newWidth).toBe(24);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("375px dialog scrolls settings while actions stay inside the viewport and recovery is explicit", async () => {
  const { context, page, errors } = await open(375);
  try {
    await browserExpect(
      page.getByText(
        "Automatic recovery is not available yet. This interval is saved for when it is added.",
      ),
    ).toBeAttached();
    const save = page.getByRole("button", { name: "Save", exact: true });
    const bounds = await save.boundingBox();
    expect(bounds).not.toBeNull();
    expect((bounds?.y ?? 720) + (bounds?.height ?? 1)).toBeLessThanOrEqual(720);
    expect((bounds?.x ?? 375) + (bounds?.width ?? 1)).toBeLessThanOrEqual(375);
    await page.getByLabel("Settings shortcut", { exact: true }).fill("Ctrl+Alt+S");
    const overflow = await page
      .locator("dialog")
      .evaluate((node) => node.scrollWidth > node.clientWidth);
    expect(overflow).toBe(false);
    if (process.env.DOTTERY_SETTINGS_SCREENSHOT) {
      await page.screenshot({ path: join(tmpdir(), "opencode", "p15-settings-375.png") });
    }
    await save.click();
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    expect((await preferences(page)).shortcuts.settings).toBe("Ctrl+Alt+S");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
