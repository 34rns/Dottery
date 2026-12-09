import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const output = new URL("./dist/", import.meta.url);
assert.ok(existsSync(new URL("app/index.html", output)), "Build the standalone demo first");
const requireWeb = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { preview } = await import(pathToFileURL(requireWeb.resolve("vite")).href);
const { chromium } = requireWeb("@playwright/test");
const server = await preview({
  root: fileURLToPath(new URL("./", import.meta.url)),
  configFile: false,
  appType: "mpa",
  base: "/Dottery/",
  build: { outDir: "dist" },
  preview: { host: "127.0.0.1", port: 0 },
});
const base = new URL("http://127.0.0.1/Dottery/");
base.port = String(server.httpServer.address().port);
let browser;
const connection = (page) => page.locator('[aria-label="Document connection"]');

try {
  const sitemap = await fetch(new URL("sitemap.xml", base));
  assert.equal(sitemap.status, 200);
  const published = [...(await sitemap.text()).matchAll(/<loc>(.*?)<\/loc>/g)].map(
    ([, url]) => url,
  );
  for (const route of [
    "",
    "getting-started/",
    "manual/",
    "beginner/",
    "animation/",
    "sprite-sheets/",
    "references/",
    "ai-with-mcp/",
    "ai-playbook/",
    "watch-vs-headless/",
    "cli/",
    "formats/",
    "shortcuts/",
    "faq/",
    "contributing/",
    "changelog/",
    "gallery/",
    "app/",
  ]) {
    assert.ok(published.includes(`https://34rns.github.io/Dottery/${route}`), `Missing ${route}`);
  }
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 375, height: 800 } });
  const titles = new Set();
  const descriptions = new Set();
  const links = new Set();
  for (const url of published) {
    const pathname = new URL(url).pathname;
    const response = await page.goto(new URL(pathname, base).href);
    assert.equal(response.status(), 200, pathname);
    if (pathname.endsWith("/app/")) {
      assert.equal(await connection(page).textContent(), "Local document");
    }
    assert.equal(await page.getByRole("heading", { level: 1 }).count(), 1, pathname);
    const title = await page.title();
    const description = await page.locator('meta[name="description"]').getAttribute("content");
    assert.ok(title && !titles.has(title), `Duplicate title: ${title}`);
    assert.ok(
      description && !descriptions.has(description),
      `Duplicate description: ${description}`,
    );
    titles.add(title);
    descriptions.add(description);
    assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"), url);
    assert.equal(await page.locator('meta[property="og:url"]').getAttribute("content"), url);
    if (pathname === base.pathname) {
      const schema = JSON.parse(
        await page.locator('script[type="application/ld+json"]').textContent(),
      );
      assert.equal(schema.name, "Dottery");
      assert.equal(schema["@type"], "SoftwareApplication");
      assert.equal(schema.offers.price, 0);
    }
    assert.equal(
      await page.locator('meta[name="twitter:card"]').getAttribute("content"),
      "summary_large_image",
    );
    assert.equal(await page.locator("img:not([alt])").count(), 0);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      pathname,
    );
    for (const href of await page
      .locator("a[href], img[src]")
      .evaluateAll((nodes) => nodes.map((node) => node.href ?? node.src))) {
      if (!href.startsWith(base.href)) continue;
      const target = new URL(href);
      if (target.pathname === pathname && target.hash) {
        assert.equal(
          await page.locator(`[id="${decodeURIComponent(target.hash.slice(1))}"]`).count(),
          1,
          href,
        );
      } else {
        links.add(href);
      }
    }
  }
  for (const file of ["robots.txt", "llms.txt", "llms-full.txt", "assets/og-image.png"]) {
    links.add(new URL(file, base).href);
  }
  for (const href of links) {
    const url = new URL(href);
    const response = await fetch(url);
    assert.equal(response.status, 200, href);
    if (url.hash)
      assert.ok(
        (await response.text()).includes(`id="${decodeURIComponent(url.hash.slice(1))}"`),
        href,
      );
  }
  await page.goto(new URL("gallery/", base).href);
  const galleryArt = page.getByRole("img", { name: /Lantern keeper on a forest path/i });
  assert.equal(
    await galleryArt.evaluate((image) => image.decode().then(() => image.naturalWidth)),
    384,
  );
  assert.ok(await page.getByText("Dottery contributors · CC0-1.0", { exact: true }).isVisible());

  const requests = [];
  page.on("request", (request) => requests.push(request));
  await page.goto(new URL("app/?daemon=http%3A%2F%2F127.0.0.1%3A7433&project=ignored", base).href);
  assert.equal(await connection(page).textContent(), "Local document");
  assert.equal(await page.getByRole("heading", { name: "Side preview", level: 2 }).count(), 1);
  assert.equal(await page.getByRole("button", { name: "Select frame 1 160 ms" }).count(), 1);
  const activeSprite = page.getByLabel("Active sprite", { exact: true });
  assert.equal(await activeSprite.inputValue(), "hero");
  await page.getByText("File", { exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Save as \.dottery/ }).click();
  assert.equal((await download).suggestedFilename(), "Lantern Trail.dottery");
  await activeSprite.selectOption("scene");
  assert.equal(await activeSprite.inputValue(), "scene");
  assert.ok(
    requests.every((request) => request.url().startsWith(base.href) && request.method() === "GET"),
  );
  assert.equal(
    await page.getByRole("link", { name: "Install Dottery" }).getAttribute("href"),
    "../getting-started/",
  );
  console.log(
    `Verified ${published.length} Pages routes, ${links.size} internal links, and the no-daemon standalone demo.`,
  );
} finally {
  await browser?.close();
  await server.close();
}
