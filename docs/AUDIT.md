---
name: dottery-final-audit
description: P24 evidence-based feature, grid, MCP contract and architecture audit
tags: [dottery, audit, verification]
updated: 2026-12-08
---
# Dottery final audit

**Product baseline:** P23, `184dd57851eb581fc001cc4d41ace466f098203d`. P24 changes the audit, documentation and contract checker. This audit covers every feature bullet in [[PROJECT_BRIEF]]. **DONE** means the described behavior has source and verification evidence; **PARTIAL** means some controls, surfaces or supported cases are still missing; **MISSING** means a named feature has no implementation. Core-only support is identified where a manual control is missing. See the [prioritized backlog](TASKS.md#backlog) for each open item.

## Drawing

| Feature | Status | Evidence and limits |
| --- | --- | --- |
| Pencil, eraser, picker, pixel-perfect strokes, square/circle/custom brushes, integer pressure | PARTIAL | `apps/web/e2e/drawing.spec.ts` covers fast strokes, picking, pixel-perfect, brush shapes and pressure. `packages/core/src/raster/shapes.test.ts` covers custom stamps; the web brush picker offers square/circle only. B03. |
| Lines, polylines, filled/outlined shapes and drag constraints | DONE | Bresenham and midpoint raster goldens in `packages/core/src/raster/shapes.test.ts`; `drawing.spec.ts` exercises drag direction, Shift/Ctrl and exact shape output; the polyline is exposed via core/MCP. |
| Scanline fill, global/contiguous modes, tolerance and selections | PARTIAL | `packages/core/src/raster/fill.test.ts`, `properties.test.ts` and `commands/context.test.ts` cover exact and tolerant fill, scanline connectivity and write masks. MCP exposes mode/tolerance; the web bucket uses fixed defaults. Selections constrain drawing commands, not independent structural edits such as changing a tilemap. B03. |
| Linear dither gradients, checker/Bayer/custom patterns | PARTIAL | Core patterns and exact endpoints: `packages/core/src/raster/fill.test.ts`; MCP exposes Bayer 2/4/8 and checker; the web gradient uses Bayer 4 and does not expose custom matrices. B03. |
| H/V/both/radial symmetry, configurable axes, wrapped strokes | DONE | `packages/core/src/symmetry/symmetry.test.ts` checks exact doubled axes and wrap; `apps/web/e2e/selection.spec.ts` tests the integrated controls and literal pixels. |
| Whole-pixel pan/zoom, cursor anchor, guides/rulers, hover and checker | DONE | `apps/web/e2e/canvas.spec.ts`, `navigation.spec.ts`, and `apps/web/src/canvas/view.test.ts` compare literal screen pixels and mappings. Unsupported unusual DPR periods fail visibly instead of resampling. |

## Selection

| Feature | Status | Evidence and limits |
| --- | --- | --- |
| Rectangle, ellipse, lasso, wand, color range, Boolean masks and bounds | PARTIAL | `packages/core/src/selection/selection.test.ts` covers all masks and combinators. `apps/web/e2e/selection.spec.ts` covers rectangle, ellipse, lasso and wand plus selection modifiers; no separate arbitrary color-range UI. B04. |
| Selection-only move, floating content, clipboard and paste destinations | PARTIAL | The core supports mask translation; `apps/web/src/selection/editor.ts` and `selection.spec.ts` verify content moves, cancellation and paste as layer/sprite. There is no separate marquee-only translation control. B04. |
| Flip, quarter-turn rotations, scale, Rotsprite, wrap shift, crop/trim | PARTIAL | `packages/core/src/transform/transform.test.ts` and `selected.test.ts` cover exact operations. The editor has Rotate 90° and Rotsprite, but lacks separate 180°/270° actions. Crop/trim apply within existing tilemap/lock limitations. B04 and B05. |
| Pixel-edge marching ants, detached previews and Undo | DONE | `apps/web/e2e/selection.spec.ts` verifies fractional-DPR edges, floating cancellation, exact pixels and undo; `live-sync.spec.ts` covers stale dialogs and visible guide previews. |

## Layers and cels

| Feature | Status | Evidence and limits |
| --- | --- | --- |
| Image/group/tilemap, hierarchy, order, names, visibility, locks, blend/opacity | DONE | `packages/core/src/commands/structure.test.ts`, `apps/web/e2e/panels.spec.ts`, `tilemap.spec.ts`, and `packages/core/src/compositor/compositor.test.ts`. |
| Offset/linked cels, duplicate, merge/flatten, anchor resize, scale and trim | PARTIAL | `packages/core/src/commands/structure.test.ts` covers commands; `apps/web/e2e/animation.spec.ts` exercises links, `panels.spec.ts` exercises resize. Direct cel offset editing and Flatten are not separate web controls. Tilemap sprites reject resize/scale/trim/flatten; guide sprites reject Flatten and mixed guide/artwork merges. B05. |
| Deterministic compositor, thumbnails, dirty regions and caching | DONE | `packages/core/src/compositor/{compositor,region,cache}.test.ts`, `apps/web/e2e/performance.spec.ts`, and `apps/web/src/panels/LayersPanel.tsx`. |

## Animation

| Feature | Status | Evidence and limits |
| --- | --- | --- |
| Frame creation/delete/copy/reorder, durations, multi-select and cel timeline | DONE | `apps/web/e2e/animation.spec.ts` validates frame membership and duration edits; core structural tests cover empty/missing/linked cel rules. |
| Named tags, direction/repeat, playback/loop/speed/scrub and preview | DONE | `apps/web/e2e/animation.spec.ts` checks timing/pose order, named tags, selection changes and preview; `packages/core/src/timeline` computes supported directions and finite/unbounded repeat. |
| Configurable onion skins and per-layer exclusions | DONE | `apps/web/e2e/animation.spec.ts` covers visible onion display without changing committed hover/preview; compositor tests verify exact tint and opacity. |
| Reverse/ping-pong expansion, integer tween, bob/walk/bounce | DONE | Web frame actions in `apps/web/src/animation/frame-actions.test.ts`; MCP/headless preset goldens in `packages/core/src/helpers/animation.test.ts`. Walk scaffolds supply structure and offsets. |

## Color and palette

| Feature | Status | Evidence and limits |
| --- | --- | --- |
| RGBA/indexed, transparent index zero, HSV/HSL/OKLab, hex/sliders/swatches/recent | DONE | `packages/core/src/commands/color.test.ts`, `packages/core/src/color`, and `apps/web/e2e/panels.spec.ts`; picker exposes HSV/RGBA, HSL/OKLab are headless conversions. |
| Palette edits, sort/dedup, nearest/extract, merge/remap and hue ramps | PARTIAL | `packages/core/src/palette/index.test.ts` and `packages/core/src/image/conversion.test.ts` cover operations. The inspector exposes swatch edits, reorder, presets and ramps, but lacks dedicated sort, dedup and extract controls. B06. |
| HEX, GPL, JASC PAL, PNG and JSON palette formats; five originals | DONE | `packages/core/src/palette/formats.test.ts` and `apps/web/e2e/panels.spec.ts`; GPL/JASC are RGB-only, PNG palettes are bounded strips. |
| Quantize/dither, replace/recolor, HSB/invert, outline/shadow/orphan cleanup | PARTIAL | `packages/core/src/image/{conversion,adjustment}.test.ts` and `packages/core/src/commands/color.test.ts` cover effects and exact replacement; MCP exposes some as helpers. The editor lacks a general adjustment/quantization panel. B06. |

## Tiles

| Feature | Status | Evidence and limits |
| --- | --- | --- |
| Fixed-size tile banks and grids, flips/rotations, stamp/edit/dedupe | DONE | `packages/core/src/tilemap` supports exact deduplication including flips and square rotation. `apps/web/e2e/tilemap.spec.ts` checks interpolated stamping, shared pixels and lock/history behavior. One static map per layer across all frames. |
| Seamless draw and PNG/JSON/CSV/Tiled exports | DONE | `selection.spec.ts` and `tilemap.spec.ts` verify edge wrapping and downloads; Tiled GID transformations are tested in the core. |
| PNG sheet slicing by grid, rows/columns and separated art, with preview | DONE | `apps/web/e2e/import.spec.ts` and `packages/core/src/formats/export.test.ts` verify transparent separation, slicing, preview, explicit import destinations and one Undo step. |

## Import, export and distribution

| Feature | Status | Evidence and limits |
| --- | --- | --- |
| Native ZIP, metadata, PNG planes, palettes, round trips and migrations | DONE | `packages/core/src/formats/native.test.ts` checks exact snapshots, hidden bytes, sharing, migration and malformed containers. Native Save is in the browser; reopening uses launcher `--project`, daemon or MCP. A browser file picker is **MISSING** (B01). |
| PNG with frame/layer/scale/trim/padding/extrusion; clipboard | PARTIAL | Core `formats/export.test.ts` tests layer filters and extrusion, and web `export.spec.ts` checks pixels and downloads. The web Export dialog does not expose layer filter or extrusion. Browser clipboard access depends on permission; internal clipboard fallback is tested. B07. |
| All five sheet layouts with Aseprite-shaped metadata | DONE | `apps/web/e2e/export.spec.ts` checks all layouts, exact art dimensions and matching metadata; the complete manual flow tests actual two-frame duration metadata. |
| GIF/APNG, image sequences, filenames and CLI exports | DONE | `apps/web/e2e/export.spec.ts`, `packages/cli/src/export.test.ts` and the encoders' literal pixel/timing tests. CLI exports the first sprite; browser filename templates support frame/sprite/tag. |
| Practical read-only Aseprite import | DONE | `packages/core/src/formats/aseprite.test.ts` and CLI no-overwrite test verify the supported subset in [[ASEPRITE]]. Binary Aseprite export and advanced compatibility are **MISSING** (B09). |
| Local launcher and desktop evaluation | DONE | Installed tarball opened the sample in production Chromium and shared an exact MCP edit; see [[TESTING]]. D-061 compares Tauri and Electron. Bare registry `npx dottery` and desktop wrappers are **MISSING** (B10); the tarball `npx` command works. |

## AI/MCP

| Feature | Status | Evidence and limits |
| --- | --- | --- |
| Daemon, manual editor, CLI and MCP on one stream | PARTIAL | `apps/web/e2e/live-sync.spec.ts` verifies manual/AI edits and shared Undo through actual stdio. The CLI imports/exports detached files and has no live editing subcommand. B08. |
| Drawing/structure/palette/history/export tools, batches and origins | DONE | `packages/mcp/src/{tools,stdio}.test.ts` uses the SDK and a real daemon. Each successful batch commits one ordered revision/undo step; stale expected revisions reject. |
| Integer previews/grid/labels, region text, diffs, measures and filmstrips | DONE | `packages/core/src/vision` and `packages/mcp/src/tools.test.ts` verify exact pixels, metadata and caps, including raw cel-local versus composite sprite-space reads. |
| Deterministic drawing/animation helpers, quantized import, guide templates/placement | DONE | `packages/core/src/helpers` and `packages/mcp/src/helpers.test.ts` check explicit targets, read-only reports, guide removal from art export and single-step Undo. |
| Playbook/prompts/resources, setup and size limits | DONE | `packages/mcp/src/prompts.test.ts` and built stdio exercise four prompts, both resource types, staged palette reads and response bounds. [[MCP_TOOLS]] covers client setup. Desktop and some host-specific workflows are unverified (B11). |

## Quality

| Feature | Status | Evidence and limits |
| --- | --- | --- |
| Strict TypeScript/headless core, validation and deterministic integer output | DONE | Workspace typecheck, the core ES2022-only `tsconfig.json`, boundary tests and the grid audit below. |
| Commands, patches, bounded History, serializable input and migrations | DONE | `packages/core/src/commands/{commands,history,performance}.test.ts`, property tests and native migration tests. Daemon, MCP and web edit through the command boundary. |
| Golden pixels, properties, format round trips and manual/AI browser flows | DONE | [[TESTING]] records coverage and CI; `properties.test.ts`, `tools.test.ts`, `live-sync.spec.ts` and `export.spec.ts` exercise the requested properties and complete workflows. |
| Shortcuts, recovery/settings, accessibility, panels and benchmarks | PARTIAL | `shortcuts.spec.ts`, `settings.spec.ts`, `recovery.spec.ts`, `panels.spec.ts` and `performance.spec.ts` verify browser-local paths. Shared filesystem recovery/settings persistence is **MISSING** (B02). Full assistive-technology, high-load and other-browser/hardware checks remain open (B12–B13). |
| Loopback/auth, Origin checks, transport limits and missed revisions | DONE | `packages/daemon/src/{live-sync,session-capacity,changes}.test.ts` and web live-sync tests cover ordered revisions, auth, command limits, dropped messages and resync. Transport caps do not bound total process heap. |
| Evidence-based final audit and visible remaining work | DONE | This audit, [[TASKS]], [[KNOWN_ISSUES]], and the matching built MCP schema check. |

## Grid rules

| Rule | Evidence |
| --- | --- |
| Integer storage and external command boundaries | `packages/core/src/model/schemas.ts`, `commands/schemas.ts`, `raster/internal.ts` and the strict MCP SDK/core validation tests reject fractional input. Aseprite coordinates arrive as signed integer fields; precise/scaled bounds reject rather than silently round. |
| Integer zoom, nearest-neighbor drawing and high-DPI alignment | `apps/web/src/canvas/view.ts` checks integer zoom and rounds device-pixel scale; `renderer.ts` disables smoothing; `App.css` sets `image-rendering: pixelated`. Preview canvases likewise disable smoothing. Tests compare literal edges and centers over six DPRs in `canvas.spec.ts`. |
| No raster antialiasing | `packages/core/src/raster/{stroke,shapes,geometry,fill}.ts` implements Bresenham, midpoint shapes and four-connected scanline fill. Raster goldens and reference properties check geometry, clipping and transparency. |
| Interpolation and coalesced samples | `CanvasView.tsx` consumes `getCoalescedEvents`; `apps/web/src/tools/drawing.ts` connects samples through the raster stroke path. `drawing.spec.ts` checks gap-free fast/coalesced strokes and cancellation. |
| Pixel goldens | Core raster, command, helper and vision tests assert literal ASCII/typed bytes; browser drawing tests assert shape goldens, transparent edges and one Undo step. Verification covers supported drawing operations and representative inputs, with additional randomized shapes/fill/history checks. |
| Doubled axes and temporary fractional math | `packages/core/src/symmetry` and its tests cover odd/even centers and integer rounding. View/DPR, inverse rotation, hue/conversion and tween intermediates are allowed; representative assertions check integer outputs and no stored fractional coordinates. |

## MCP and architecture

- `node scripts/check-mcp-contract.mjs` runs `tools/list` against the built SDK server. It checks all 61 names, validates all 61 example argument objects in [[MCP_TOOLS]] with the SDK's JSON Schema validator, and compares each exposed input and any output schema exactly with [MCP_SCHEMAS.json](MCP_SCHEMAS.json). Daemon state, cross-field bounds and core constraints can reject inputs that pass the wire schema. Prompt and resource behavior has separate SDK/subprocess tests.
- `packages/core` has no DOM or daemon dependencies. The web app chooses local or daemon-backed DocumentStore; the daemon owns open shared projects, History and the revision queue. MCP holds only detached batch state, uses the same core commands, and posts conditional commits. The CLI is a detached-file process. `scripts/dottery.mjs` starts the static loopback server and existing daemon, and reuses MCP stdio. [[ARCHITECTURE]] reflects these boundaries.
- The release uses MIT, a local tarball and a bundled original sample. The workflow builds and checks the five workspaces using Chromium and uploads test reports and a tarball. Neither the npm registry name nor a hosted editor is required for the local workflow.

Related: [[PROJECT_BRIEF]], [[TASKS]], [[ARCHITECTURE]], [[MCP_TOOLS]], [[TESTING]], [[KNOWN_ISSUES]], [[HANDOFF]].
