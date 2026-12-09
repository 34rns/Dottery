import assert from "node:assert/strict";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, join, normalize, relative } from "node:path/posix";
import { fileURLToPath, pathToFileURL } from "node:url";
import MarkdownIt from "markdown-it";
import { demo, pages } from "./pages.mjs";

const repo = new URL("../", import.meta.url);
const output = new URL("./dist/", import.meta.url);
const web = new URL("apps/web/", repo);
const origin = "https://34rns.github.io/Dottery/";
const github = "https://github.com/34rns/Dottery";
const requireWeb = createRequire(new URL("package.json", web));
const { build } = await import(pathToFileURL(requireWeb.resolve("vite")).href);
const { imageSize } = requireWeb("image-size");
const markdown = new MarkdownIt();
const escapeHtml = markdown.utils.escapeHtml;
const sources = new Map(pages.map(([slug, , , file]) => [file, slug]));
sources.set("apps/web/index.html", demo[0]);
const wikiFiles = new Map(
  (await readdir(new URL("docs/", repo), { recursive: true }))
    .filter((name) => name.endsWith(".md"))
    .map((name) => {
      const file = name.replaceAll("\\", "/");
      return [basename(file, ".md"), `docs/${file}`];
    }),
);
const assets = new Map([
  ["branding/logo.svg", "logo.svg"],
  ["apps/web/public/favicon.ico", "favicon.ico"],
  ["apps/web/public/og-image.png", "og-image.png"],
  ["site/assets/lantern-trail.png", "lantern-trail.png"],
  ["site/assets/reference-study.webp", "reference-study.webp"],
  ["site/style.css", "style.css"],
  ["site/demo.css", "demo.css"],
]);
const href = (prefix, slug) => `${prefix}${slug ? `${slug}/` : ""}`;
const canonical = (slug) => href(origin, slug);
const headingId = (value) =>
  value
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s+/gu, "-");

function fileLink(prefix, file, fragment = "") {
  if (file === "README.md" && fragment === "#use-with-ai-mcp") return href(prefix, "ai-with-mcp");
  if (sources.has(file)) return `${href(prefix, sources.get(file))}${fragment}`;
  if (assets.has(file)) return `${prefix}assets/${assets.get(file)}`;
  const type = file.endsWith("/") ? "tree" : "blob";
  return `${github}/${type}/main/${file}${fragment}`;
}

const pageBody = (text) =>
  text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").replace(/^# .+\r?\n/, "");

function renderMarkdown(text, file, prefix) {
  const tokens = markdown.parse(text, {});
  for (const [index, token] of tokens.entries()) {
    if (token.type === "heading_open") {
      const label = tokens[index + 1].content;
      token.attrSet("id", headingId(label));
      if (token.tag === "h1") token.tag = tokens[index + 2].tag = "h2";
    }
    if (token.type !== "inline") continue;
    for (const child of token.children) {
      const attribute = child.type === "link_open" ? "href" : child.type === "image" ? "src" : null;
      if (!attribute) continue;
      const target = child.attrGet(attribute);
      if (/^(?:[\w+.-]+:|[/#])/u.test(target)) continue;
      const [path, anchor] = target.split("#");
      child.attrSet(
        attribute,
        fileLink(prefix, normalize(join(dirname(file), path)), anchor ? `#${anchor}` : ""),
      );
      if (child.type === "image") {
        assert.ok(child.content, `${file}: image needs alt text`);
        child.attrSet("loading", "lazy");
        if (target.endsWith("/reference-study.webp")) {
          child.attrSet("width", "960");
          child.attrSet("height", "600");
        }
      }
    }
  }
  return markdown.renderer.render(tokens, markdown.options, {});
}

function resolveWiki(text, file, absolute = false) {
  return text.replace(
    /\[\[([a-zA-Z0-9_-]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/gu,
    (all, name, heading, label) => {
      const target = wikiFiles.get(name);
      if (!target) return all;
      const fragment = heading ? `#${headingId(heading)}` : "";
      const url = absolute
        ? fileLink(origin, target, fragment)
        : `${relative(dirname(file), target)}${fragment}`;
      return `[${label ?? name.replaceAll("_", " ")}](${url})`;
    },
  );
}

function assistantText(text, file, slug) {
  const absoluteLinks = pageBody(text).replace(/\]\(([^\s()]+)\)/gu, (link, target) => {
    if (/^(?:[\w+.-]+:|\/)/u.test(target)) return link;
    const [path, anchor] = target.split("#");
    const fragment = anchor ? `#${anchor}` : "";
    const url = path
      ? fileLink(origin, normalize(join(dirname(file), path)), fragment)
      : `${canonical(slug)}${fragment}`;
    return `](${url})`;
  });
  return resolveWiki(absoluteLinks, file, true);
}

function metadata([slug, label, description]) {
  const title = slug ? `${label} | Dottery` : "Dottery — Open-Source Pixel Art Editor";
  const image = `${origin}assets/og-image.png`;
  return `<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${canonical(slug)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Dottery">
<meta property="og:url" content="${canonical(slug)}">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:image" content="${image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Dottery pixel logo and Pixel art, by hand or with AI tagline">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
<meta name="twitter:image" content="${image}">
<meta name="twitter:image:alt" content="Dottery pixel logo and tagline">`;
}

async function galleryHtml() {
  const source = new URL("./gallery/", import.meta.url);
  const directories = (await readdir(source, { withFileTypes: true }))
    .filter((item) => item.isDirectory())
    .map((item) => item.name)
    .sort();
  const licenses = {
    "CC0-1.0": "https://creativecommons.org/publicdomain/zero/1.0/",
    "CC-BY-4.0": "https://creativecommons.org/licenses/by/4.0/",
    "CC-BY-SA-4.0": "https://creativecommons.org/licenses/by-sa/4.0/",
  };
  const figures = await Promise.all(
    directories.map(async (slug) => {
      assert.match(slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/u, "Invalid gallery folder name");
      const directory = new URL(`${slug}/`, source);
      const entry = JSON.parse(await readFile(new URL("entry.json", directory), "utf8"));
      for (const field of ["title", "author", "alt"]) {
        assert.ok(
          typeof entry[field] === "string" && entry[field].trim() && entry[field].length <= 220,
          `${slug}: invalid ${field}`,
        );
      }
      assert.ok(Object.hasOwn(licenses, entry.license), `${slug}: unsupported license`);
      assert.match(entry.image, /^[a-z0-9_-]+\.(png|webp)$/u, `${slug}: invalid filename`);
      const bytes = await readFile(new URL(entry.image, directory));
      assert.ok(bytes.length <= 256 * 1024, `${slug}: image exceeds 256 KiB`);
      const { width, height, type } = imageSize(bytes);
      assert.ok(
        type === entry.image.split(".").at(-1) &&
          width > 0 &&
          height > 0 &&
          width <= 2048 &&
          height <= 2048,
        `${slug}: unsupported image dimensions or type`,
      );
      const destination = `assets/gallery/${slug}/`;
      await mkdir(new URL(destination, output), { recursive: true });
      await writeFile(new URL(`${destination}${entry.image}`, output), bytes);
      return `<figure><img src="../${destination}${entry.image}" alt="${escapeHtml(entry.alt)}" width="${width}" height="${height}" loading="lazy"><figcaption><strong>${escapeHtml(entry.title)}</strong><span>${escapeHtml(entry.author)} · <a href="${licenses[entry.license]}">${entry.license}</a></span></figcaption></figure>`;
    }),
  );
  return figures.length
    ? `<div class="gallery">${figures.join("\n")}</div>`
    : "<p>There are no published pieces yet.</p>";
}

function layout(page, content) {
  const [slug, label] = page;
  const prefix = slug ? "../" : "./";
  const nav = (entries) =>
    entries
      .map(
        ([id, title]) =>
          `<a href="${href(prefix, id)}"${id === slug ? ' aria-current="page"' : ""}>${escapeHtml(title)}</a>`,
      )
      .join("\n");
  const data = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Dottery",
    applicationCategory: "DesignApplication",
    operatingSystem: "Windows, macOS, Linux, or a modern web browser",
    url: origin,
    downloadUrl: canonical("getting-started"),
    license: `${github}/blob/main/LICENSE`,
    offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
  };
  const hero = `<section class="hero">
  <div><h1>Pixel art,<br>by hand or with AI.</h1>
  <p>${page[2]}</p>
  <div class="hero-actions"><a class="button" href="${href(prefix, "app")}">Try the browser demo</a>
  <a href="${href(prefix, "getting-started")}">Install Dottery</a></div></div>
  <figure class="hero-art"><img src="${prefix}assets/lantern-trail.png" width="384" height="256" fetchpriority="high" alt="A tiny lantern keeper on a forest path, framed by trees and a blue pool"><figcaption>Lantern Trail · editable sample</figcaption></figure>
</section>`;
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${metadata(page)}
<link rel="icon" href="${prefix}assets/favicon.ico">
<link rel="stylesheet" href="${prefix}assets/style.css">
${slug ? "" : `<script type="application/ld+json">${JSON.stringify(data)}</script>`}</head>
<body><a class="skip" href="#content">Skip to content</a>
<header class="top"><div class="wrap top-inner">
<a class="brand" href="${prefix}"><img src="${prefix}assets/logo.svg" width="32" height="32" alt="">Dottery</a>
<nav aria-label="Primary">${nav([pages[1], pages[7], demo])}<a href="${github}">GitHub</a></nav>
</div></header>
${
  slug
    ? `<div class="wrap docs"><aside><nav class="wide-nav" aria-label="Documentation">${nav(pages)}</nav>
<details class="compact-nav"><summary>Browse guides</summary><nav aria-label="Documentation">${nav(pages)}</nav></details></aside>
<main id="content" tabindex="-1" class="prose"><h1>${escapeHtml(label)}</h1>${content}</main></div>`
    : `<main class="wrap home" id="content" tabindex="-1">${hero}<div class="home-guides prose">${content}</div></main>`
}
<footer class="wrap foot"><span>Open source under the MIT License</span><a href="${prefix}llms.txt">Assistant index</a><a href="${href(prefix, "contributing")}">Contribute</a></footer>
</body></html>\n`;
}

const raw = new Map(
  await Promise.all(
    pages.map(async ([slug, , , file]) => [slug, await readFile(new URL(file, repo), "utf8")]),
  ),
);
await build({
  root: fileURLToPath(web),
  configFile: fileURLToPath(new URL("vite.config.ts", web)),
  mode: "site-demo",
  base: "./",
  build: { outDir: fileURLToPath(new URL("app/", output)), emptyOutDir: true },
});
const app = new URL("app/index.html", output);
const appHtml = await readFile(app, "utf8");
await writeFile(
  app,
  appHtml
    .replace("<title>Dottery</title>", metadata(demo))
    .replace("</head>", '  <link rel="stylesheet" href="../assets/demo.css">\n  </head>')
    .replace("<body>", '<body class="demo-page">')
    .replace(
      '<div id="root"></div>',
      `<aside class="demo-banner" aria-label="Standalone demo">
  <strong>Demo: runs fully in your browser, nothing uploaded.</strong>
  <div><a href="../getting-started/">Install Dottery</a><a href="../ai-with-mcp/">Connect MCP</a></div>
</aside><div id="root"><div class="demo-loading"><h1>Dottery browser demo</h1><p>Loading Lantern Trail…</p></div></div>`,
    ),
);
await copyFile(
  new URL("examples/demo-hero/demo.dottery", repo),
  new URL("app/lantern-trail.dottery", output),
);
await mkdir(new URL("assets/", output), { recursive: true });
await Promise.all(
  [...assets].map(([source, name]) =>
    copyFile(new URL(source, repo), new URL(`assets/${name}`, output)),
  ),
);

for (const page of pages) {
  const [slug, , , file] = page;
  const prefix = slug ? "../" : "./";
  const directory = new URL(slug ? `${slug}/` : "./", output);
  await mkdir(directory, { recursive: true });
  let content = renderMarkdown(resolveWiki(pageBody(raw.get(slug)), file), file, prefix);
  if (slug === "gallery") {
    const start = content.indexOf("<h2");
    content = `${content.slice(0, start)}${await galleryHtml()}${content.slice(start)}`;
  }
  await writeFile(new URL("index.html", directory), layout(page, content));
}

const routes = [...pages, demo];
const assistant = `# Dottery\n\n> Dottery is an MIT-licensed, local-first pixel art editor and sprite sheet maker. Use it by hand, or connect an assistant through the local stdio MCP server. The browser demo runs independently of the daemon.\n\n## Guides\n\n${routes
  .slice(1)
  .map(([slug, label, description]) => `- [${label}](${canonical(slug)}): ${description}`)
  .join("\n")}\n`;
await Promise.all([
  writeFile(new URL(".nojekyll", output), ""),
  writeFile(
    new URL("robots.txt", output),
    `User-agent: *\nAllow: /\nSitemap: ${origin}sitemap.xml\n`,
  ),
  writeFile(
    new URL("sitemap.xml", output),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${routes.map(([slug]) => `  <url><loc>${canonical(slug)}</loc></url>`).join("\n")}\n</urlset>\n`,
  ),
  writeFile(new URL("llms.txt", output), assistant),
  writeFile(
    new URL("llms-full.txt", output),
    `${assistant}\n${pages
      .slice(1)
      .map(
        ([slug, label, , file]) =>
          `---\n\n# ${label}\n\nSource: ${canonical(slug)}\n\n${assistantText(raw.get(slug), file, slug)}`,
      )
      .join("\n")}`,
  ),
]);
console.log(`Built ${routes.length} routes in site/dist.`);
