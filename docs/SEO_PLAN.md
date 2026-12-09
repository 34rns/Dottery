# Dottery search and docs plan

The useful search result is a guide readers can follow or a demo they can try. Indexing and rankings depend on the quality of the pages, search intent, and relevant links. GitHub stars can reflect adoption and help people discover the project; a star count does not guarantee search rankings. `llms.txt` and `llms-full.txt` make the content easier to browse in text form. They do not guarantee AI citations.

## Search terms and destinations

| Query | Page |
| --- | --- |
| pixel art editor | [`/`](../site/content/home.md) |
| free sprite editor | [`/getting-started/`](../site/content/getting-started.md) and the browser demo |
| sprite sheet maker | [`/sprite-sheets/`](SHEET_MAKER.md) |
| pixel art animation tool | [`/animation/`](../site/content/animation.md) |
| MCP pixel art | [`/ai-with-mcp/`](MCP_TOOLS.md) |
| AI pixel art tool | [`/ai-playbook/`](AI_PLAYBOOK.md) |
| open source Aseprite alternative | [`/faq/`](../site/content/faq.md), with the [import limits](ASEPRITE.md) |

## Eight tutorials to write

1. **Turn a reference image into pixel art.** Use the CC0 Lantern Trail study. Show Beside, Trace guide, and a PNG that excludes the reference.
2. **Make a six-frame pixel art walk cycle.** Build a loop, mark contact and passing poses, adjust timing, and check the last-to-first transition.
3. **Export one sprite sheet for Godot, Unity, and Phaser.** Use the same images and show which metadata each engine consumes. Verify each engine before claiming it works.
4. **Let an MCP assistant edit a pixel sprite with you.** Show project discovery, a declared layer and frame, the live cursor, and one-step Undo in Watch.
5. **Generate sprite assets in CI without a browser.** Start with the sample JSON script, show exact exported files, and explain detached and live modes.
6. **Build a forest tilemap with four tiles.** Stamp a small scene and demonstrate how a shared tile edit affects reused placements.
7. **Reduce a palette without losing readability.** Compare RGBA and indexed workflows on the same original sprite and explain transparent index zero.
8. **Move a sprite from Aseprite to Dottery.** Convert a supported fixture, check frame order and blend behavior, and explain when to keep the source untouched.

## Lighthouse and index checks

- [x] Run `pnpm site:build` and `pnpm site:check`. Review one H1, unique titles/descriptions, canonical URLs, alt text, and internal links under the real project subpath.
- [x] Preview locally using [`site/README.md`](../site/README.md). Run Lighthouse mobile on `/`, `/ai-with-mcp/`, and `/app/`; target 90+ for performance, accessibility, best practices and SEO.
- [x] Check LCP, blocking time, and CLS; verify the editor is usable at mobile and desktop widths. Keep image dimensions explicit, and keep the docs free of third-party scripts and webfonts.
- [ ] After authorized publication, confirm the HTTPS status, canonicals, Open Graph card, sitemap and all sample/download links. Submit the sitemap in Search Console if available and check indexing after crawlers have visited. On the shared `github.io` host, only the host-root `/robots.txt` controls crawlers; this Pages project still generates its own file for standalone hosting.
- [ ] Verify the homepage's `SoftwareApplication` JSON-LD with Google's tooling. The schema records the free MIT application; no ratings or reviews are fabricated.

## Local measurements, 2026-12-09

Lighthouse 13.7.0 with Playwright Chromium 1255, default mobile emulation and simulated throttling, against the production Vite preview at `/Dottery/` on Windows. These are lab scores; field performance and indexing have not been measured.

| Route | Performance | Accessibility | Best practices | SEO | LCP / CLS |
| --- | ---: | ---: | ---: | ---: | --- |
| Site home | 100 | 100 | 100 | 100 | 0.9 s / 0 |
| AI with MCP | 99 | 100 | 100 | 100 | 0.9 s / 0 |
| Browser demo | 95 | 100 | 100 | 100 | 0.9 s / 0 |

The demo's initial audit found a skipped reference heading level and mismatched visible and accessible frame labels. The final run passed both audits after correcting the heading and deriving frame names from the button contents. The demo measured 270 ms of blocking time. Vite warns about the existing editor chunk size.

Sources: [Google SEO starter guide](https://developers.google.com/search/docs/fundamentals/seo-starter-guide), [software application structured data](https://developers.google.com/search/docs/appearance/structured-data/software-app), and the [`llms.txt` proposal](https://llmstxt.org/).
