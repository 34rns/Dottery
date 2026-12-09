---
name: dottery-brand
description: Dottery's visual identity, voice, and reproducible pixel-art assets
tags: [dottery, brand, pixel-art]
updated: 2026-12-09
---
# Dottery brand

Use **Dottery** in prose and titles, and `dottery` for the executable. The mark is a rounded pixel **D** with a mint dot in its open center. The stepped badge, dot, and 40×9 wordmark were drawn for this project on grids. The artwork and companion lettering use no third-party images or fonts.

## Tagline and voice

- **Selected:** Pixel art, by hand or with AI.
- Alternatives considered: *A local studio for pixel art.* and *Draw one pixel at a time.*

Write in plain, friendly language. Name what people can do: draw a frame, build a tileset, or connect an AI tool through MCP. Say when work stays local. Avoid hype and claims about what an AI will draw. The editor works by hand; AI assistance is optional.

## Palette

| Swatch | Hex | Use |
| --- | --- | --- |
| Ink | `#17191D` | Badge edge, dark card ground, browser theme color |
| Slate | `#2B2A32` | Badge interior, icon matte, art grid and chip backgrounds |
| Copper | `#D7A477` | D's lower-right shadow and small card labels |
| Apricot | `#FFC980` | Main face of the D |
| Mint | `#88D6C5` | Center dot and small accents |
| Paper | `#FFF1DE` | Wordmark, tagline and chip lettering |

Use Ink or Slate behind Paper lettering. The mark has five opaque colors plus transparent space; Paper joins them in the wordmark and social cards.

## Usage

- **Do** use the full-color mark at 16 px and larger. Use a whole-number scale of the 16×16 grid. Give the visible badge at least two source pixels of clear space on each side; the asset supplies the first pixel.
- **Do** use the wordmark on a quiet dark background, at 120 px wide or larger and at a whole-number scale of its 40×9 grid. Where it will not fit, pair the mark with live text in the surrounding UI's high-contrast color.
- **Don't** stretch, rotate, crop, recolor, outline, or smooth the mark. Keep the dot and the space around it intact. Give busy backgrounds a solid field before placing the mark.
- Use the separate maskable PNGs for masked launcher shapes. Their opaque Slate matte fills the icon and the entire badge fits within the central safe circle (80% of the icon diameter).

## Assets

| File | Use |
| --- | --- |
| `branding/logo.dottery` | Editable native project with the canonical 16×16 mark |
| `branding/logo.svg`, `apps/web/public/logo.svg` | Identical mark vectors made of exact integer rectangles |
| `branding/logo-pixel.png`, `logo-pixel-4x.png`, `logo-pixel-8x.png`, `logo-pixel-16x.png` (all in `branding/`) | Transparent 16, 64, 128 and 256 px square mark exports |
| `branding/wordmark.svg` | Original 40×9 pixel lettering, in Paper |
| `branding/app-icon-1024.png` | 1024×1024 source raster for Windows and macOS icon tools |
| `branding/social-preview.png` | 1280×640 GitHub social preview |
| `apps/web/public/og-image.png` | 1200×630 Open Graph image |
| `apps/web/public/favicon.ico` | 16, 32 and 48 px PNG entries in one ICO |
| `apps/web/public/apple-touch-icon.png` | Opaque 180×180 touch icon |
| `apps/web/public/icon-192.png`, `apps/web/public/icon-512.png` | Standard web app icons |
| `apps/web/public/icon-maskable-192.png`, `apps/web/public/icon-maskable-512.png` | Opaque maskable web app icons |
| `apps/web/public/manifest.webmanifest` | Web app metadata and icon declarations |

## Regenerate

`branding/brand-art.mjs` contains the editable pixel grids and palette. The mark starts as a blank Dottery project with fixed IDs and timestamps. `scripts/brand-build.mjs` translates each painted cell into one `SetPixels` edit on the explicit `dottery-mark` sprite, `mark-pixels` layer and frame `0`, then invokes the built `dottery run` CLI to apply that command and export the editable project and 1× PNG.

Run `pnpm brand:build` from the repository root. With built workspaces, `node scripts/brand-build.mjs` runs the generator directly. It checks the exported pixels against the source grid before deriving the SVGs, scaled PNGs, icons and social cards. Outputs are deterministic; regeneration uses only the installed local workspace tools. Edit the grid source rather than a generated asset.

Related: [[PROJECT_BRIEF]], [[AI_PLAYBOOK]], [[EXTENSION_PROMPT_PACK]].
