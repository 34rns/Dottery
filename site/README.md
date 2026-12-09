# Dottery documentation site

Run `pnpm site:build` from the repository root. It renders Markdown into `site/dist/` and builds the editor into `site/dist/app/`. To preview the same project path GitHub Pages uses:

```sh
pnpm --filter @dottery/web exec vite preview --outDir ../../site/dist --base /Dottery/ --host 127.0.0.1 --port 4173 --strictPort
```

Open `http://127.0.0.1:4173/Dottery/`. Run `pnpm site:check` separately for the browser and link checks. The local origin treats the site as a static build. The published URL used in metadata is `https://34rns.github.io/Dottery/`.

`pages.mjs` maps routes to their source content. Edit the canonical `docs/MCP_TOOLS.md`, `docs/AI_PLAYBOOK.md`, `docs/SHEET_MAKER.md` and `docs/SHORTCUTS.md` directly. Guides written for this site live under `content/`. The build regenerates the sitemap, crawler indexes, and shared metadata.

The homepage uses a 4× render from the original [Lantern Trail sample](../examples/demo-hero/). Regenerate it after `pnpm build` with `node packages/cli/dist/main.js render examples/demo-hero/demo.dottery --sprite scene --frame 0 --scale 4 --out PATH`, then replace `assets/lantern-trail.png`. `assets/reference-study.webp` is a smaller version of the [reference-layer screenshot](../docs/media/reference-layer.png), resized to 960×600. The static app loads the unchanged demo archive.
