---
name: pixelforge-prompt-pack
description: Step-by-step prompts to build PixelForge, a local open-source pixel art editor driven by AI via MCP and usable manually.
tags: [pixelforge, prompts, mcp, pixel-art]
updated: 2026-12-06
---

# PIXELFORGE: Prompt Pack (A to Z)

Project memory: [[HANDOFF]] · [[TASKS]] · [[DECISIONS]]. This retained pack is the source sequence; completing a prompt never authorizes the next one automatically.

Working name: **PixelForge** (rename anytime). Paste prompts **one at a time**, in order. Do not skip. Each prompt is small on purpose so any model (local or cloud) can finish it, and every prompt ends by updating the MD memory files, so you can stop at any moment and resume in a new chat.

## 0. The Plan in One Page

**Architecture (decided so the model doesn't wander):**

```
packages/core   -> headless engine (TypeScript, zero DOM). All pixel math, layers, frames, undo, file formats.
apps/web        -> manual editor UI (Vite + React + Canvas 2D). Uses core.
packages/daemon -> local server (Node). Holds the open project, HTTP + WebSocket. UI and MCP both talk to it.
packages/mcp    -> MCP server (stdio). Thin bridge: AI tools -> daemon -> live in the UI.
packages/cli    -> optional CLI (export, batch).
docs/           -> the MD "brain" (also your Obsidian vault folder)
```

**Why this shape:** the AI and you edit the *same live document*. When the AI draws via MCP you see it appear in the editor, and you can fix it by hand. The core is headless, so it is testable and exact.

**Grid accuracy rules (non-negotiable, written into AGENTS.md):**
- Integer pixel coordinates only. No floats in the document, ever.
- Canvas: `imageSmoothingEnabled = false`, integer zoom only (1x, 2x, 3x ... or powers of two), CSS `image-rendering: pixelated`, handle `devicePixelRatio`.
- No anti-aliasing in any tool. Lines use Bresenham, ellipses use midpoint, fills use scanline.
- Pointer events are interpolated between samples so fast strokes leave no gaps.
- Every drawing op has golden-image tests.

**Stack defaults:** TypeScript strict, pnpm workspaces, Vite, React, Vitest, Playwright, Zod, `@modelcontextprotocol/sdk`, Biome or ESLint. License: MIT (or choose later in prompt 23).

**Continuity system:** all state lives in files, never in chat memory.

| File | Purpose |
|---|---|
| `AGENTS.md` | Rules + the start/finish protocol every session follows (also symlinked as `CLAUDE.md`) |
| `docs/PROJECT_BRIEF.md` | What we are building and why, features list |
| `docs/ARCHITECTURE.md` | Packages, data flow, data model |
| `docs/DECISIONS.md` | Numbered decisions (ADR-lite), never silently changed |
| `docs/TASKS.md` | The checklist = the prompt list below, with status |
| `docs/SESSION_LOG.md` | Append-only log, newest on top |
| `docs/HANDOFF.md` | Overwritten at the end of every session: exactly where to resume |
| `docs/CONVENTIONS.md` | Code style, naming, folder rules |
| `docs/TESTING.md` | How to test, golden image workflow |
| `docs/MCP_TOOLS.md` | The AI tool contract (kept in sync with code) |
| `docs/AI_PLAYBOOK.md` | How an AI should draw good pixel art with our tools |
| `docs/KNOWN_ISSUES.md` | Bugs, hacks, TODOs |

**Obsidian:** set `docs/` as a folder inside your vault (or open the repo root as a vault). Every doc has YAML frontmatter and uses `[[wikilinks]]`, so the graph view works.

---

## PROMPT 0: Bootstrap the memory system (run this FIRST, before any code)

~~~~
You are the lead engineer on PixelForge: a local, open-source pixel art editor that is (1) fully usable manually and (2) fully controllable by AI through MCP. It must support everything a top pixel art tool supports: precise grid, layers, frames, animation, palettes, tags, onion skin, selections, symmetry, tilemaps, sprite sheet import/export, GIF/APNG export, and more.

Before any code, create the project memory system in an empty git repo. Create these files with real, useful content (not placeholders):

1. AGENTS.md at repo root. It must contain:
   - Project summary (5 lines).
   - THE GRID RULES: integer coordinates only; imageSmoothingEnabled=false; integer zoom only; no anti-aliasing; Bresenham lines, midpoint ellipses, scanline fill; interpolate pointer samples; golden-image tests for every drawing op.
   - SESSION START PROTOCOL: (1) read docs/HANDOFF.md, (2) read docs/TASKS.md, (3) read docs/DECISIONS.md and docs/CONVENTIONS.md, (4) run git status and git log -5, (5) run the test suite and report the result, (6) state in 3 lines what you will do this session. Do not code before this.
   - WORK RULES: do exactly ONE task from TASKS.md per session unless told otherwise; never change a decision in DECISIONS.md without adding a new numbered decision that supersedes it; no placeholder or fake implementations; no TODO without an entry in docs/KNOWN_ISSUES.md; small commits with message format `P<number>: <what>`; if the context is getting long or an error loop starts (same error 3 times), STOP and write HANDOFF.md.
   - SESSION END PROTOCOL: (1) run lint, typecheck, tests, (2) tick the task in docs/TASKS.md, (3) prepend an entry to docs/SESSION_LOG.md (date, task, what changed, files touched, what is verified, what is NOT verified), (4) overwrite docs/HANDOFF.md (current state, exact next step, open problems, commands to run), (5) commit.
   - A line telling Claude Code to read this file (create CLAUDE.md as a symlink or copy pointing to AGENTS.md).
2. docs/PROJECT_BRIEF.md with the full feature list grouped by: Drawing, Selection, Layers, Animation, Color/Palette, Tiles, Import/Export, AI/MCP, Quality.
3. docs/ARCHITECTURE.md with this package layout: packages/core (headless engine, no DOM), apps/web (Vite+React+Canvas2D), packages/daemon (Node HTTP+WebSocket holding the live project), packages/mcp (stdio MCP server bridging to daemon), packages/cli. Include a data-flow description: UI and MCP both send commands to the daemon, the daemon applies them to core, and broadcasts patches to all clients.
4. docs/DECISIONS.md with D-001 to D-010 covering: TypeScript strict; pnpm workspaces; core is headless; integer coordinates; RGBA Uint8ClampedArray cel buffers with optional indexed mode; command pattern for ALL edits (needed for undo, AI batching, and sync); project format is a folder or single JSON+PNG zip, versioned with a schema version field; MCP is a thin bridge, logic lives in core; MIT license placeholder; Obsidian-friendly docs (frontmatter + wikilinks).
5. docs/CONVENTIONS.md, docs/TESTING.md, docs/KNOWN_ISSUES.md, docs/MCP_TOOLS.md, docs/AI_PLAYBOOK.md as short but real skeletons.
6. docs/TASKS.md: a checklist of tasks P1 to P24 using the titles below, each with status [ ], an "owner" column empty, and a one-line goal:
   P1 Monorepo scaffold | P2 Data model | P3 Pixel primitives and shape algorithms | P4 Commands and undo/redo | P5 Selection and symmetry | P6 Color, palettes, indexed mode | P7 Layers, frames, cels, tags | P8 File formats and export | P9 Web app shell and canvas renderer | P10 Drawing tools input | P11 Selection and transform tools UI | P12 Color, layers, palette panels | P13 Timeline and animation playback | P14 Tilemap and sprite-sheet import | P15 Export dialog and settings | P16 Shortcuts, autosave, performance | P17 Daemon and live sync | P18 MCP server core tools | P19 AI vision loop tools | P20 AI high-level helpers | P21 AI playbook and MCP prompts | P22 Test hardening and e2e | P23 Aseprite import, packaging, license, README | P24 Final audit
7. docs/HANDOFF.md saying: "State: only docs exist. Next step: P1."
8. docs/SESSION_LOG.md with the first entry.
Every docs file needs YAML frontmatter (name, description, tags) and uses [[wikilinks]] to link related docs.
Commit as "P0: memory system". Do not write any application code.
~~~~

---

## PROMPT 1 (P1): Monorepo scaffold

~~~~
Follow AGENTS.md session start protocol, then do task P1 only.

Create the pnpm monorepo: root package.json, pnpm-workspace.yaml, tsconfig.base.json (strict, noUncheckedIndexedAccess, ES2022, moduleResolution bundler), Biome (or ESLint+Prettier) config, Vitest config, .gitignore, .editorconfig, LICENSE placeholder (MIT).
Packages (each with package.json, tsconfig, src/index.ts exporting a version constant, and one passing smoke test):
- packages/core (name @pixelforge/core)
- packages/daemon (@pixelforge/daemon)
- packages/mcp (@pixelforge/mcp)
- packages/cli (@pixelforge/cli)
- apps/web (Vite + React + TypeScript, shows a blank page that says PixelForge).
Root scripts: dev, build, test, lint, typecheck, format. Make `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm build` all pass.
Document the scripts in docs/CONVENTIONS.md. Follow session end protocol.
~~~~

## PROMPT 2 (P2): Data model

~~~~
Session start protocol, then task P2 only. Work ONLY in packages/core. No DOM APIs.

Design and implement the document data model with full TypeScript types, factory functions, and Zod schemas:
- Project { schemaVersion, id, name, sprites[], palettes[], createdAt, updatedAt }
- Sprite { id, name, width, height, colorMode: 'rgba' | 'indexed', layers[], frames[], tags[], paletteId, pixelAspect:{x,y} (default 1:1), gridSettings:{w,h,offsetX,offsetY} }
- Layer { id, name, type: 'image' | 'group' | 'tilemap', visible, locked, opacity 0-255, blendMode, parentId? }
- Frame { index, durationMs }
- Cel { layerId, frameIndex, x, y, buffer, linkedTo? } (cels can be offset; linked cels share a source)
- Tag { name, from, to, direction: 'forward'|'reverse'|'pingpong', repeat }
- Palette { id, name, colors: RGBA[] with optional names }
- Buffer = { width, height, data: Uint8ClampedArray } (RGBA) plus an indexed variant { width, height, data: Uint8Array } using palette index 0 = transparent.
Include: ID generation, deep clone, validation (reject non-integer or out-of-range values), JSON-safe serialize/deserialize (buffers as base64 or via a binary container; choose and record as a DECISION).
Write thorough unit tests (creation, validation failures, round trip). Update docs/ARCHITECTURE.md data model section. Session end protocol.
~~~~

## PROMPT 3 (P3): Pixel primitives and shape algorithms

~~~~
Session start protocol, then task P3 only. Work ONLY in packages/core/src/raster.

Implement pure functions operating on a Buffer, all integer-only, all returning the set of changed pixels where useful:
- getPixel, setPixel (bounds-safe), clear, fillRect, copyRegion, blit with blend modes (normal, multiply, screen, overlay, add, subtract, erase) and alpha compositing that is exact and deterministic (document the rounding rule).
- line (Bresenham, with brush size via stamped square/circle brushes), polyline.
- rectangle (outline and filled), with correct handling of any drag direction.
- ellipse and circle (midpoint algorithm; outline and filled; must match for even and odd sizes, and be symmetric).
- floodFill (scanline, with contiguous and global modes, tolerance 0 for exact match, optional tolerance, and handling of the indexed mode).
- pixelPerfect filter (removes L-shaped corners from freehand strokes).
- brushes: square, circle (several sizes), custom stamp from a buffer.
- dither patterns: bayer 2x2/4x4/8x8, checker, and custom matrix, usable as fill/brush mask.
- gradient fill (linear) using a dither pattern so it stays pixel-art-clean.
Tests: for each function write golden tests using small ASCII-art expectations (a helper that converts a buffer to a string of characters and back), so tests are human readable. Include edge cases: 1x1 canvas, shapes partly outside the canvas, zero-size shapes.
Document the ASCII test helper in docs/TESTING.md. Session end protocol.
~~~~

## PROMPT 4 (P4): Commands and undo/redo

~~~~
Session start protocol, then task P4 only. Work in packages/core/src/commands.

Implement the command system. EVERY edit to a document must go through a command. This is what makes undo/redo, AI batching, and live sync possible.
- Command = { type, params (serializable JSON), apply(doc) -> Patch }. A Patch records exactly what changed (for pixel edits: sparse before/after pixels or tile-diffs; for structure edits: before/after values) so it can be inverted and broadcast.
- History manager: undo stack, redo stack, merge of consecutive strokes into one entry, transactions/groups with a label (e.g. "AI: draw tree"), limit and memory budget.
- Commands needed now: SetPixels, DrawLine, DrawRect, DrawEllipse, FloodFill, ClearRegion, PasteBuffer, plus a generic Batch command.
- Command registry keyed by `type` so commands can be created from JSON (needed by the daemon and MCP later).
- Determinism: the same command on the same document always yields the same result.
Tests: apply then undo returns a byte-identical document (hash compare), redo works, grouping works, serialization round trip of commands works. Update docs/ARCHITECTURE.md. Session end protocol.
~~~~

## PROMPT 5 (P5): Selection and symmetry

~~~~
Session start protocol, then task P5 only. Work in packages/core.

Implement:
- Selection model as a 1-bit mask over the sprite: rectangle, ellipse, lasso (polygon), magic wand (contiguous/global with tolerance), color-range select; operations add/subtract/intersect/invert/clear; bounding box; move-selection-only vs move-content.
- Selection-aware drawing: every draw command must respect the active selection mask (pixels outside are untouched).
- Transform ops on a selection or layer: flip H/V, rotate 90/180/270, nearest-neighbor integer scale (2x, 3x...), offset/shift with optional wrap, and a rotsprite-style rotation for arbitrary angles (implement the Rotsprite approach: upscale 8x with scale2x-like, rotate, downscale; document the algorithm).
- Symmetry modes applied at command level: horizontal, vertical, both, radial (N-way), with a configurable axis (integer or half-integer axis supported so that even-width sprites mirror correctly).
- Tile mode: wrap-around drawing on X, Y, or both, for seamless textures.
Golden tests in ASCII for each. Session end protocol.
~~~~

## PROMPT 6 (P6): Color, palettes, indexed mode

~~~~
Session start protocol, then task P6 only. Work in packages/core.

Implement color tools:
- RGBA <-> hex, HSV/HSL/OKLab conversions, deterministic color distance (use OKLab, document it).
- Palette ops: add/remove/reorder/rename colors, find nearest, merge duplicates, sort by hue/lightness.
- Palette import/export: .hex (Lospec), .gpl (GIMP), .pal (JASC), .png (1px per color), .json. Include 5 built-in starter palettes (small public-domain-friendly sets you create yourself, not copyrighted ones).
- Color ramp generator: from a base color produce N shades with hue shifting (warm highlights, cool shadows), configurable.
- Indexed mode: convert RGBA sprite <-> indexed with a given palette; changing a palette color updates all pixels using it; replace-color (global and in selection); remap palette.
- Quantize an arbitrary image into N colors (median cut or k-means in OKLab) with optional dithering.
- Extract palette from an image.
- Adjustments (non-destructive on a copy): hue/saturation/brightness, invert, outline (inner/outer/both, 4- or 8-neighbor), drop shadow (hard, 1px), and clean-up of orphan pixels.
Tests with ASCII and hex fixtures. Session end protocol.
~~~~

## PROMPT 7 (P7): Layers, frames, cels, tags

~~~~
Session start protocol, then task P7 only. Work in packages/core.

Implement structure commands (all undoable): add/remove/duplicate/rename/reorder layers, groups with nested visibility and opacity, lock, blend modes; add/remove/duplicate/move frames; set frame duration; create/edit/delete tags with direction and repeat; link/unlink cels; move a cel's offset; merge down, flatten, and trim sprite to content; resize canvas (anchor options) and scale sprite.
Implement the compositor: composite(sprite, frameIndex, options) -> Buffer with correct layer order, groups, opacity, blend modes, hidden layers skipped, and onion-skin option (previous/next N frames with tint and opacity). Performance: cache per-layer results keyed by version counters.
Implement playback timeline logic (pure): given tags and durations, compute the frame at time t for forward, reverse, pingpong, with repeat counts.
Tests: composite goldens in ASCII for multi-layer cases with alpha, blend, groups; timeline tests. Session end protocol.
~~~~

## PROMPT 8 (P8): File formats and export

~~~~
Session start protocol, then task P8 only. Work in packages/core (pure encoders) and packages/cli.

Implement:
- Native project format: a single .pforge file (zip container: project.json + one PNG per cel + palettes). Versioned with migration hooks. Round-trip test: save then load gives an identical document hash.
- PNG import and export (use a small, well-maintained library, record the choice in DECISIONS.md). Export options: scale (integer), frame selection, layer selection, trim, padding, extrusion.
- Sprite sheet export: layouts horizontal, vertical, grid (columns), packed (simple shelf packer), by tag; padding/spacing; output PNG + JSON metadata in the common "Aseprite JSON array/hash" shape (frames with x,y,w,h,duration, plus meta.frameTags) so it works in Godot/Unity/Phaser importers.
- Sprite sheet import/slice: by grid cell size, by rows/cols, by auto-detect of separated sprites; becomes frames.
- Animated GIF export (correct per-frame delay, transparency, palette limits) and APNG export; image sequence export.
- CLI: `pforge export <file> --format png|sheet|gif|apng --scale N --tag NAME --out PATH`.
Tests: byte-stable exports where possible, decode and compare. Session end protocol.
~~~~

---

## Phase C: the manual editor UI

## PROMPT 9 (P9): Web app shell and canvas renderer

~~~~
Session start protocol, then task P9 only. Work in apps/web. Use @pixelforge/core.

Build the app shell: a dark, dense, professional layout (top menu bar, left tool strip, center canvas, right panels area, bottom timeline area (empty for now), status bar). Create the CanvasView component with a rock-solid pixel-accurate renderer:
- The sprite composite is drawn to an offscreen canvas at 1:1, then drawn scaled to the screen with imageSmoothingEnabled=false, integer zoom only (zoom levels 1,2,3,4,6,8,12,16,24,32,48,64...), correct for devicePixelRatio (no blurry or uneven pixels at any zoom).
- Pan (space+drag, middle mouse, trackpad), zoom to cursor (mouse wheel and pinch), fit-to-screen (largest integer zoom).
- Checkerboard transparency background drawn per screen pixel (not scaled).
- Pixel grid overlay that appears at zoom >= 6, plus a user-configurable guide grid (e.g. every 8 or 16 px) with offset, and rulers with pixel coordinates.
- Hover highlight of the exact pixel under the cursor and status bar showing x, y, and the color under the cursor.
- A pure function screenToPixel(screenX, screenY, view) and pixelToScreen with unit tests (round trip, negatives, all zoom levels, odd window sizes).
Add a Playwright test that loads a 4x4 sprite at zoom 16 and asserts exact screen pixel colors at cell centers and borders. Session end protocol.
~~~~

## PROMPT 10 (P10): Drawing tools input

~~~~
Session start protocol, then task P10 only. Work in apps/web.

Create a Tool interface (onPointerDown/Move/Up, onKey, drawOverlay preview) and implement: Pencil, Eraser, Line, Rectangle, Ellipse, Fill bucket, Color picker (eyedropper, alt-click anywhere), Gradient/dither fill, Pixel-perfect toggle, brush size and shape, Shift for straight lines and squares/circles, Ctrl for fixed-center shapes.
Rules: use pointer events with pointer capture; coalesced events; interpolate EVERY pointer move with Bresenham between the previous and current pixel so there are never gaps; one stroke = one undo step; tool previews render as an overlay (not committed) and commit on pointer-up through a core command; pressure is ignored unless a setting enables it (then it only changes brush size in integer steps); left = primary color, right = secondary color.
Wire undo/redo (Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y) to the core history.
Playwright tests: draw a diagonal stroke quickly and assert there are no gaps; draw each shape and compare to core golden output. Session end protocol.
~~~~

## PROMPT 11 (P11): Selection and transform tools UI

~~~~
Session start protocol, then task P11 only. Work in apps/web.

Add tools: Rectangle select, Ellipse select, Lasso, Magic wand (tolerance control, contiguous/global), Move (moves selected pixels with a floating layer, commit on release or Enter), Hand, Zoom. Show marching-ants selection outline drawn exactly on pixel edges. Add Edit menu: cut/copy/paste (system clipboard as PNG plus internal), paste as new layer/new sprite, flip H/V, rotate 90, scale integer, rotsprite rotate dialog with live preview, shift/wrap, select all/none/invert, crop to selection, trim.
Add symmetry controls (H, V, both, radial N) with a draggable axis shown as a guide, and tiled-draw mode toggles. Everything goes through core commands. Tests via Playwright for select-move-commit and symmetry. Session end protocol.
~~~~

## PROMPT 12 (P12): Color, layers, palette panels

~~~~
Session start protocol, then task P12 only. Work in apps/web.

Build panels:
- Color panel: primary/secondary swatches, HSV picker + hex input + RGBA sliders, recent colors, ramp generator UI.
- Palette panel: grid of swatches, click to select, right-click to set secondary, add/remove/reorder by drag, import/export, switch between RGBA and indexed mode, "edit color affects all pixels" in indexed mode, palette library with the built-ins.
- Layers panel: list with eye/lock icons, opacity slider, blend mode dropdown, drag reorder, groups with expand/collapse, rename on double click, add/duplicate/delete/merge, thumbnail per layer.
- Properties panel for the sprite (size, color mode, grid settings, pixel aspect).
Make panels resizable/dockable (simple, no heavy library unless justified in DECISIONS). All actions via core commands and reflected in history. Session end protocol.
~~~~

## PROMPT 13 (P13): Timeline and animation

~~~~
Session start protocol, then task P13 only. Work in apps/web.

Build the timeline: a grid of layers (rows) by frames (columns) showing cels; click to select a cel; add/duplicate/delete/move frames (drag reorder); set duration per frame (dialog + multi-select); link cels; create/edit tags (named ranges with direction and repeat) shown as colored bars; zoomable timeline.
Playback: play/pause/loop, tag-aware playback, speed multiplier, a floating live preview window at 1x/2x/4x that stays pixel-accurate; onion skinning (previous/next frames count, tint, opacity, on/off per layer) rendered under/over the canvas; scrubbing; keyboard: , and . for previous/next frame, Enter to play.
Frame tools: "new empty frame", "new frame from copy", "reverse frames", "ping-pong expand", "tween offset" (simple linear position interpolation of a cel between two keyframes, integer rounding documented).
Playwright test: create a 4-frame animation, play it, assert displayed frame sequence and timing within tolerance. Session end protocol.
~~~~

## PROMPT 14 (P14): Tilemap and sprite-sheet import

~~~~
Session start protocol, then task P14 only. Work in core + web.

Add a tilemap layer type: a tileset (array of tile buffers of fixed size) plus a grid of tile references with flip/rotate flags. UI: tileset panel, draw tiles with a stamp tool, auto-create tiles from drawn pixels (dedupe identical tiles including flips), edit a tile and see all instances update, export tileset PNG + tilemap JSON (CSV and Tiled-compatible JSON).
Add a Sprite Sheet import dialog: pick an image, choose slice mode (cell size, rows/cols, auto-detect), preview slices with the grid overlay, choose to import as frames or as separate sprites, set durations. Tests for tile dedupe, tilemap export, and slice detection. Session end protocol.
~~~~

## PROMPT 15 (P15): Export dialog and settings

~~~~
Session start protocol, then task P15 only. Work in apps/web.

Create the Export dialog using the P8 encoders: PNG, sprite sheet (all layouts, live preview), GIF, APNG, image sequence, per-tag export, scale, trim, padding, background color, filename templates ({sprite}_{tag}_{frame}). Include "copy to clipboard" and "save as .pforge". Add a Settings dialog (grid colors, checker colors, default new-sprite size and mode, autosave interval, shortcut editor, theme). Save settings to a JSON file in the user config directory via the daemon (browser localStorage as fallback). Test with Playwright that an exported PNG matches the core golden. Session end protocol.
~~~~

## PROMPT 16 (P16): Shortcuts, autosave, performance

~~~~
Session start protocol, then task P16 only.

1) Keyboard shortcuts: a central, remappable registry with sensible defaults similar to common pixel editors (B pencil, E eraser, G fill, I picker, M select, L line, U shapes, V move, X swap colors, [ ] brush size, 1-9 palette quick-pick, Tab hide panels, Ctrl+S, etc.). Document in docs/.
2) Autosave and crash recovery: periodic save of a recovery file; on restart offer to restore.
3) Performance: dirty-rectangle rendering, no full recomposite on a small stroke, tile-based diffs in history, large canvases up to 2048x2048 with 100 layers/frames kept responsive. Add a benchmark script and record numbers in docs/TESTING.md. Fix anything that drops below 60fps for drawing on a 512x512 sprite.
Session end protocol.
~~~~

---

## Phase D: AI and MCP (the core of your idea)

## PROMPT 17 (P17): Daemon and live sync

~~~~
Session start protocol, then task P17 only. Work in packages/daemon and apps/web.

Build a local Node daemon (default 127.0.0.1:7433, localhost only, configurable) that owns the live project(s) using @pixelforge/core:
- HTTP API: list/open/create/save projects, get snapshot, apply command (JSON), undo/redo, export.
- WebSocket: broadcast Patches to all connected clients with a monotonically increasing revision number; clients send commands; conflict rule = server order wins; clients that miss revisions request a resync snapshot.
- Make apps/web connect to the daemon as its document backend (still works offline in a standalone mode using core directly; keep both paths behind one DocumentStore interface).
- Origin tagging: every command carries origin: 'user' | 'ai:<client-name>' so the UI can show "AI is drawing..." and can group AI edits as one undo step.
- Safety: bind to localhost only, a random token required for non-browser clients (stored in a config file), size limits on commands.
Tests: two simulated clients editing, revision ordering, resync after a dropped socket. Update docs/ARCHITECTURE.md with the protocol. Session end protocol.
~~~~

## PROMPT 18 (P18): MCP server core tools

~~~~
Session start protocol, then task P18 only. Work in packages/mcp using @modelcontextprotocol/sdk (stdio transport) and Zod schemas. The MCP server is a thin bridge to the daemon.

Design the tool set with clear names, descriptions written FOR AN AI, strict Zod input schemas, and helpful error messages that say what to fix. Coordinates are always integers, origin top-left, x right, y down.
Tools (v1):
- project: list_projects, open_project, create_sprite(width,height,colorMode,palette), save_project, get_sprite_info (size, layers, frames, tags, palette).
- drawing: set_pixels (list of {x,y,color}), draw_line, draw_rect, draw_ellipse, flood_fill, clear_region, draw_polyline, all taking layer, frame, color (hex or palette index).
- structure: add_layer, remove_layer, rename_layer, set_layer_props, add_frame, duplicate_frame, set_frame_duration, create_tag.
- palette: get_palette, set_palette, add_color, replace_color.
- history: undo, redo, begin_batch(label), end_batch.
- export: export_png, export_spritesheet, export_gif.
Rules: every tool call is validated, tags its origin as ai:<name>, and returns a compact JSON result (what changed, new revision). Support batching so an AI can send many operations in ONE call (`apply_operations` taking an array) to avoid hundreds of round trips. Update docs/MCP_TOOLS.md as the contract (name, params, example, errors). Add an MCP integration test using the SDK client against a test daemon. Provide config snippets for Claude Desktop/Claude Code/OpenCode in the README section of docs/MCP_TOOLS.md. Session end protocol.
~~~~

## PROMPT 19 (P19): AI vision loop tools

~~~~
Session start protocol, then task P19 only. Work in core + daemon + mcp.

An AI draws well only if it can SEE and read the canvas precisely. Add tools:
- render_preview(layer?, frame?, region?, scale, grid:boolean, labels:boolean): returns a PNG image content block, upscaled with integer scaling, with an optional grid and axis coordinate labels every N pixels so the model can read exact coordinates.
- get_region_text(x,y,w,h,layer?,frame?): returns the region as an ASCII grid using a legend (palette index -> single character, `.` for transparent), plus the legend. This is the most reliable way for a model to edit small sprites.
- draw_from_text(x,y, rows[], legend, layer, frame): writes an ASCII block back to the canvas (the inverse of get_region_text), respecting transparency.
- diff_regions / get_changes_since(revision): what changed, so the model can verify its own work.
- measure tools: get_bounding_box(layer/frame), count_colors, find_color(color), check_symmetry(axis) returns mismatched pixels.
- animation preview: render_filmstrip(frames, scale) returns a single PNG with frames side by side, labeled.
Make sure images are size-capped so they do not blow up model context (auto-choose scale, cap at about 1024px). Tests for round trip text <-> pixels and for exact label placement. Update docs/MCP_TOOLS.md. Session end protocol.
~~~~

## PROMPT 20 (P20): AI high-level helpers

~~~~
Session start protocol, then task P20 only.

Add higher-level MCP tools built ONLY from core commands (no new unsafe paths), each returning a summary and being undoable as ONE step:
- outline(layer, color, mode), shade_from_light(direction, ramp), apply_ramp(selection, ramp_colors), dither_region(pattern, colors), mirror_region(axis), recolor(from,to,selection), clean_orphans, anti-jaggy check report (find lines with inconsistent step lengths).
- animation: duplicate_and_shift(frames, dx, dy), tween_positions, bounce/squash-stretch preset, walk-cycle scaffold (creates N frames with offsets for a cel), generate_idle_bob, onion-skin screenshot for a frame.
- import_image(path or base64, fit/quantize to palette), trace_to_palette.
- generate_template: empty 16x16/32x32/64x64 character, tile, icon, UI-button templates with guide layers (guides excluded from export).
- scene tools: place_sprite(spriteRef, x,y), create_spritesheet_from_tags.
Keep every helper deterministic. Write tests. Update docs/MCP_TOOLS.md. Session end protocol.
~~~~

## PROMPT 21 (P21): AI playbook and MCP prompts

~~~~
Session start protocol, then task P21 only.

Write docs/AI_PLAYBOOK.md: the guide an AI must follow when making pixel art with this MCP. Cover: always call get_sprite_info first; work in layers (sketch, base colors, shading, outline, highlights); choose a limited palette first; use render_preview (zoomed, grid on) and get_region_text to check work after EVERY major step; prefer batched apply_operations; name layers and tags; keep silhouettes readable; pixel-art rules (no anti-aliasing, consistent light direction, hue-shifted ramps, avoid pillow shading and banding, clean lines with consistent step lengths); animation rules (key poses first, then in-betweens, consistent timing, loop checks); how to recover from mistakes (undo, begin_batch/end_batch); a verification checklist before reporting done.
Expose it through the MCP server as MCP "prompts" and "resources": prompts like `draw_character`, `draw_tile`, `animate_walk_cycle`, `fix_my_sprite`, and a resource that serves AI_PLAYBOOK.md and the current palette. Also create a ready-to-use Claude Skill / instruction file version (SKILL.md) so your Claude setup can load it. Session end protocol.
~~~~

---

## Phase E: Quality and release

## PROMPT 22 (P22): Test hardening and e2e

~~~~
Session start protocol, then task P22 only.

Audit and harden: (1) property-based tests (fast-check) for core: undo(apply(x)) == identity, symmetric shapes stay symmetric, flood fill never leaks, composite order independence where expected; (2) fuzz the command JSON validation and MCP inputs; (3) Playwright e2e covering the full manual flow (new sprite, draw, layers, animate, export) and the full AI flow (a script plays the role of an MCP client, draws a sprite via tools, and the UI shows it); (4) a CI workflow (GitHub Actions) running lint, typecheck, unit, e2e; (5) coverage report with a minimum threshold on core. Fix every bug found and list leftovers in docs/KNOWN_ISSUES.md. Session end protocol.
~~~~

## PROMPT 23 (P23): Aseprite import, packaging, license, README

~~~~
Session start protocol, then task P23 only.

1) Aseprite .ase/.aseprite import (read-only first; layers, frames, tags, cels, palette, durations, blend modes where practical) and, if feasible, export; clearly document any unsupported features.
2) Packaging so it runs locally with one command: `npx pixelforge` (starts daemon + serves the web app and opens the browser) and optional desktop wrapper evaluation (Tauri vs Electron: write the comparison in DECISIONS.md, implement the lighter one if time allows).
3) Choose the license (MIT or similar), add LICENSE, CONTRIBUTING.md, CODE_OF_CONDUCT.md, a good README with GIFs/screenshots placeholders, an "Install", "Use manually", "Use with AI (MCP)" section, and ready-made MCP config snippets for Claude Desktop, Claude Code, and OpenCode.
4) A sample project folder with a character, a tileset, and a walk animation.
Session end protocol.
~~~~

## PROMPT 24 (P24): Final audit

~~~~
Session start protocol, then task P24 only. Do not add features.

Run a full audit: compare docs/PROJECT_BRIEF.md feature list to the real app, one by one, and mark each as DONE / PARTIAL / MISSING with evidence (file, test, or a manual check). Verify the grid rules in AGENTS.md hold (look for any float coordinates, smoothing, non-integer zoom). Verify docs/MCP_TOOLS.md matches the real tool schemas exactly. Verify ARCHITECTURE.md matches reality. Produce docs/AUDIT.md and a prioritized backlog in docs/TASKS.md (new section "Backlog") for everything partial or missing. Session end protocol.
~~~~

---

## RESUME / RECOVERY PROMPTS (use these any time)

### R1: Resume in a brand new chat (any model)

~~~~
You are continuing the PixelForge project. You have no memory of earlier chats; the repository is the memory. Do this, in order, and do not write code until step 6:
1. Read AGENTS.md.
2. Read docs/HANDOFF.md, then docs/TASKS.md, docs/DECISIONS.md, docs/CONVENTIONS.md.
3. Read the top 3 entries of docs/SESSION_LOG.md and docs/KNOWN_ISSUES.md.
4. Run `git status`, `git log --oneline -10`, and the full test suite.
5. Tell me in at most 8 lines: current state, anything broken, and the exact next step per HANDOFF.md.
6. Wait for my "go", then continue that step and follow the session end protocol.
~~~~

### R2: An error loop / the model is confused

~~~~
Stop. Do not try another fix yet. 1) Write the exact error and what you already tried to docs/KNOWN_ISSUES.md. 2) Run `git diff --stat` and tell me which files you changed in this session. 3) State 3 possible root causes, ranked, with the one command or test that would confirm each. 4) Run only the cheapest confirming check for the top cause. 5) If the change set has become messy, propose `git stash` or reverting to the last green commit instead of patching further. Then update docs/HANDOFF.md so a fresh session could continue.
~~~~

### R3: Context is getting full, wrap up NOW

~~~~
Wrap up immediately. Finish or safely revert the current edit so the repo builds. Run lint, typecheck, tests. Update TASKS.md (mark partial work clearly, e.g. "P10 partial: pencil+eraser done, line/rect not started"), prepend SESSION_LOG.md, and overwrite HANDOFF.md with: what is done, what is half-done, the exact next command to run, and any gotchas. Commit with a "WIP" prefix if tests fail, and say so in HANDOFF.md.
~~~~

### R4: Switch to a different/weaker model mid-task

~~~~
You are a different model taking over mid-project. Trust only the repo, not assumptions. Read AGENTS.md and docs/HANDOFF.md. Then re-verify: run the tests and open the files named in HANDOFF.md. If anything in HANDOFF.md disagrees with the code, the code wins; record the mismatch in docs/KNOWN_ISSUES.md. Work in steps of at most ~50 lines of change, running tests after each step. Ask me before changing any numbered decision.
~~~~

### R5: Sync to Obsidian (second brain)

~~~~
Create or update docs/_INDEX.md as a Map of Content for Obsidian: link every doc with [[wikilinks]], list the current task, the last 5 session log entries, open known issues, and a "Where to resume" line copied from HANDOFF.md. Make sure every docs file has YAML frontmatter (name, description, tags, updated). Then create docs/DECISIONS/ADR-NNN notes only if a decision is long enough to need its own note, linked from DECISIONS.md.
~~~~

### R6: Quality check after any task

~~~~
Review only what changed since the last commit. Check: (1) any float coordinates or non-integer zoom introduced? (2) every edit goes through a command with undo? (3) tests added for the new behavior, including ASCII golden tests where drawing is involved? (4) docs updated (ARCHITECTURE, MCP_TOOLS, TASKS)? (5) any fake/placeholder code? List problems, then fix them.
~~~~

---

## How to run this smoothly

1. Make the repo, put `docs/` in (or link it to) your Obsidian vault, run **Prompt 0**, then P1, P2, and so on in order.
2. Use a stronger model for P0, P2, P4, P17 to P19 (architecture-heavy). Smaller or local models do fine on the others because the prompts are narrow.
3. At the end of every session, check that `docs/HANDOFF.md` changed. If it didn't, run **R3**.
4. New chat or new model? Always start with **R1**.
5. Wire the MCP server (from P18) into your coding tool as soon as it exists. After that you can use the editor itself to make assets for your other projects.
