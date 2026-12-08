---
name: dottery-extension-prompt-pack
description: Extension prompts for Dottery (run after P24): reference images, AI watch and headless modes, beginner mode, full AI control and art quality, then branding, screenshots, professional repo, SEO, release and final audit LAST.
tags: [dottery, prompts, reference-image, mcp, branding, seo]
updated: 2026-12-08
---

# DOTTERY: Extension Prompt Pack (run AFTER P24 of the main pack)

The project is now named **Dottery** (it was PixelForge in the first pack). Prompt **E0** does the rename and registers these new tasks in your memory files, so the same continuity system (AGENTS.md, HANDOFF.md, TASKS.md, SESSION_LOG.md) keeps working. Paste prompts **one at a time, in order**. The resume prompts R1 to R6 from the first pack still apply unchanged.

## What this pack adds

| Area | Prompts |
|---|---|
| Rename and bookkeeping | E0 |
| **Reference images** (user and AI can add them; imitate, trace, convert) | E1 to E6 |
| **Watch mode** (see the AI draw live) and **headless mode** (no UI) | E7, E8 |
| **Beginner mode**, easy animation and sprite sheet maker | E9, E10 |
| **Full AI control and best-possible art** (NO chat box; you keep chatting in your normal AI app): every UI action available to the AI, art brief and style bible, better AI "eyes", art-quality critique engine, pro art process library, read-only status panel, checkpoints, pins, making-of replay | E11 to E18 |
| **LAST: brand, icon, real screenshots/GIFs, README, GitHub polish** | E19 to E22 |
| **LAST: SEO, docs site, live demo, distribution, release** | E23 to E25 |
| Final audit | E26 |

## How a reference image reaches the AI (read this once)

An image you paste into an AI chat is visible to the model, but the model **cannot automatically forward those pixels to a tool**. So Dottery supports four ways in, all ending in the same reference layer:
1. **Drag-and-drop or paste (Ctrl+V)** into the Dottery editor (manual users and AI watchers).
2. **Inbox folder**: drop an image into `~/Dottery/inbox` and the daemon picks it up.
3. **MCP tool `add_reference`** with a local file path or base64 data (what an AI uses when it has the file).
4. **Local HTTP upload** endpoint on the daemon (for scripts and other apps).

---

## PROMPT E0: Rename to Dottery and register the new tasks

~~~~
Session start protocol (AGENTS.md), then do task E0 only.

1) Rename the project from PixelForge to Dottery everywhere: package names (@dottery/core, @dottery/daemon, @dottery/mcp, @dottery/cli), the CLI binary (`dottery`), the native file extension (.dottery), config directory names, UI strings, docs, MCP server name ("dottery"), and AGENTS.md. Keep a one-time migration so old .pforge files still open. Record the rename as a new numbered decision in docs/DECISIONS.md (do not edit old decisions).
2) Append a new section "Extension pack" to docs/TASKS.md with tasks E1 to E26, listed in this exact RUN ORDER (branding, repo polish, SEO, and release come LAST, then the final audit):
E1 Reference data model | E2 Reference commands and compositor rules | E3 Reference UI | E4 Reference assist tools | E5 MCP reference tools and inbox | E6 Make-from-reference workflows | E7 Watch mode (live AI drawing) | E8 Headless mode | E9 Beginner mode | E10 Easy animation and sheet maker | E11 Full AI control parity | E12 Art brief and style bible | E13 AI perception upgrade (better eyes) | E14 Art quality engine | E15 Pro art process library and style presets | E16 AI status panel (read-only), checkpoints, variants, scope locks | E17 Canvas pins and change proposals | E18 Making-of replay and audit trail | E19 Brand and icon | E20 Demo project and automated screenshots | E21 Professional README | E22 GitHub repo polish | E23 Docs site, SEO, live demo | E24 npm, MCP registries, distribution | E25 Release engineering | E26 Final audit
3) Run lint, typecheck, tests, and build; all must pass. Session end protocol.
~~~~

---
## Part 1: Reference images

## PROMPT E1: Reference data model (core)

~~~~
Session start protocol, then task E1 only. Work in packages/core. No DOM.

Add the reference image feature to the document model:
- RefImage { id, name, assetId, x, y (integers, in canvas pixels), scale (integer factor >= 1 OR a fractional scale allowed ONLY for reference images, never for drawing data; record this exception in DECISIONS.md), rotation (0/90/180/270 only), flipH, flipV, opacity 0-100, placement: 'below' | 'above' | 'side', locked, visible, tintMode?: 'none' | 'grayscale' | 'posterize', sourceInfo (original size, mime, hash) }.
- Sprite.references: RefImage[] and Project.assets: content-addressed store (hash -> bytes) so the same image is stored once. Size limit per asset (configurable, default 16 MB) with a clear error.
- RefImages are NOT cels and NOT layers: they never appear in any export or composite unless the caller explicitly asks (option includeReferences:false by default).
- Zod schemas, serialization into the .dottery container (assets stored as files in the zip), schema version bump with a migration from the previous version.
- Decoding helper interface (decodeImage(bytes) -> RGBA Buffer) injected, so core stays DOM-free; provide a Node implementation in the cli/daemon package.
Tests: serialization round trip, asset dedupe, migration, validation. Update docs/ARCHITECTURE.md. Session end protocol.
~~~~

## PROMPT E2: Reference commands and compositor rules

~~~~
Session start protocol, then task E2 only. Work in packages/core.

All reference edits go through undoable commands: AddReference, RemoveReference, SetReferenceTransform (position, scale, rotation, flips), SetReferenceOpacity, SetReferenceVisibility, LockReference, ReorderReferences, ReplaceReferenceAsset.
Compositor: add composeWithReferences(sprite, frame, options) that returns the sprite composite plus reference render instructions (below/above/side placement, opacity, tint). Rules: references render only in editor/preview calls; every export function must ignore them by default (add a test that fails if a reference leaks into PNG, sheet, GIF, or APNG output).
Add helpers (pure functions): fitReferenceToCanvas(mode: contain | cover | pixel-match), pixelateReference(refId, targetW, targetH, method: nearest | box | median, paletteOrNull) -> Buffer (used for previews and "draft" generation), extractReferencePalette(refId, maxColors), referenceGridSuggestion(refId, canvasW, canvasH).
Tests with small ASCII/hex fixtures. Update docs/MCP_TOOLS.md draft section "references". Session end protocol.
~~~~

## PROMPT E3: Reference UI

~~~~
Session start protocol, then task E3 only. Work in apps/web.

Build the reference experience, easy enough for a first-time user:
- Add a reference by: drag-and-drop onto the canvas, Ctrl+V paste from clipboard, File > Add reference, or a "+" in a new References panel.
- On add: show the image semi-transparent BELOW the drawing layers, auto-fitted to the canvas (contain), selected for editing.
- Transform handles: move, scale, with snapping to canvas edges/center; rotate 90, flip H/V; numeric fields for X, Y, scale; opacity slider; lock; hide (hotkey R toggles all references); reorder; delete.
- Placement modes: below the drawing, above the drawing (for tracing, with opacity), and SIDE PANEL (a floating, resizable, zoomable reference window that does not overlap the canvas) for imitating.
- Eyedropper that can pick colors from the reference (hold Alt+Shift) and a "Make palette from reference" button.
- A "Compare" toggle: flicker between your drawing and the reference, or split-slider overlay.
- References never move when the user draws, and never get hit by drawing tools (tools only touch layers).
Playwright tests: add by drag-drop and paste, scale/move, hide, exporting does NOT include it. Session end protocol.
~~~~

## PROMPT E4: Reference assist tools

~~~~
Session start protocol, then task E4 only. Work in core + web.

Add beginner-friendly "help me imitate" tools built on core helpers (all non-destructive and undoable):
1) "Pixelate preview": show how the reference would look at the current canvas size (nearest/box/median), optionally limited to N colors or the current palette, as a live overlay.
2) "Create draft layer from reference": converts the pixelated, palette-limited version into a NEW layer named "Draft (from ref)" the user can paint over, delete, or lower in opacity.
3) "Trace guide": an edge/outline guide layer (simple, deterministic edge detection on the pixelated version) marked as a guide so it is excluded from exports.
4) "Match grid": suggests a canvas size and grid from the reference (for example 32x32, 64x64), with a preview, and can create a new sprite at that size.
5) "Palette from reference": extract N colors (OKLab k-means from P6), show them, apply to the sprite palette.
6) "Check my work" overlay: shows where my drawing differs most from the pixelated reference (heat tint), as a learning aid, not a score you must hit.
Add tests for determinism (same input, same output). Document in docs/PROJECT_BRIEF.md. Session end protocol.
~~~~

## PROMPT E5: MCP reference tools and the inbox

~~~~
Session start protocol, then task E5 only. Work in daemon + mcp.

Add MCP tools (Zod schemas, errors written for AIs, origin tagged ai:<name>):
- add_reference({ source: { path } | { base64, mime } , name?, placement, fit }): validates type (png/jpg/webp/gif first frame), size cap, and returns the reference id plus size and dominant palette.
- list_references, get_reference_info, update_reference (transform/opacity/placement/visibility), remove_reference.
- render_reference_compare({ referenceId, scale, layout: 'side-by-side' | 'overlay' | 'flicker-strip' }): returns one PNG so the AI can visually compare its canvas to the reference.
- reference_palette({ referenceId, maxColors }), reference_pixelate({ referenceId, width, height, colors, method }) -> returns an image preview and can write it to a layer.
- compare_to_reference({ referenceId, region? }) -> numeric similarity (per-region color distance in OKLab) plus the 5 worst regions with coordinates, so the AI knows what to fix.
Inbox: the daemon watches ~/Dottery/inbox (configurable); new images appear in a "Inbox" tray in the UI and are announced via an MCP resource and a tool `list_inbox` / `adopt_inbox_item(id, asSprite|asReference)`. Add a localhost-only HTTP upload endpoint (token protected, size limited, type sniffed by magic bytes, never executes anything).
Security: only read paths the user allowed (allowlist in config, default: inbox, project folder, Downloads), refuse everything else with a clear message. Treat image contents as untrusted data. Add integration tests with the SDK client. Update docs/MCP_TOOLS.md. Session end protocol.
~~~~

## PROMPT E6: Make-from-reference workflows

~~~~
Session start protocol, then task E6 only. Work in core + mcp + docs.

Create deterministic building blocks and MCP prompts for the three outputs a user may want from a reference: (A) a single image, (B) a sprite sheet, (C) an animation.
- MCP prompts: `sprite_from_reference`, `animation_from_reference`, `spritesheet_from_reference`, `redraw_in_my_style` (arguments: referenceId, target size, color count, style notes, frame count, tag names).
- Orchestration helper tool `plan_from_reference({ referenceId, goal, width, height, colors, frames? })`: returns a step plan (analyze palette, pick canvas size, draft layer, outline pass, shading pass, highlight pass, verify with compare_to_reference, export) with the exact tool calls to run. It must not draw anything by itself.
- Two reference types: ONE reference image to redraw; or a reference SHEET (several poses) to slice into frames with slice_reference_sheet({ referenceId, grid | auto }) and import as animation frames.
- Update docs/AI_PLAYBOOK.md with a "Working from a reference" section: always call render_reference_compare before and after each pass, iterate until the worst-region list is clean or 3 passes are done, never paste the pixelated draft as the final art unless the user asked for a direct conversion, always report what was approximated.
- Add an end-to-end test: a script acting as an AI client takes a fixture reference, runs the plan, and exports a PNG plus sheet; assert dimensions, palette size, and that references are not in the export.
Session end protocol.
~~~~


---

## Part 2: Watch the AI work, or run it headless

## PROMPT E7: Watch mode (see the AI draw, live)

~~~~
Session start protocol, then task E7 only. Work in daemon + web (+ small core additions).

Goal: when an AI edits through MCP, the user can WATCH it happen, which should feel satisfying, not just see the final result appear.
Implementation:
- The daemon already broadcasts patches with origin ai:<name>. Add a PlaybackQueue in the web app: AI patches are expanded into small visual steps (a line becomes pixel-by-pixel, a fill spreads outward from the seed, set_pixels reveals in drawing order, a layer add animates in) and rendered progressively. The document state is always the final truth; the animation is only a visual layer on top, so nothing can desync (if the queue falls behind, jump to the final state).
- Speed control in the UI: Instant, Fast, Normal, Cinematic, and a "pixels per second" slider; a Skip-to-end button; Pause/Step buttons.
- An AI cursor: a labeled cursor (showing the AI name and current tool) that moves to each pixel being drawn, with a short fading highlight trail.
- Activity panel: a live feed such as "AI: drew line (3,4)-(20,4) on Outline", with a click to jump to that moment; every AI action group is also ONE undo step with its label.
- Controls: "Take over" (pauses AI edits until resumed), "Lock canvas while AI works" (setting), "Follow AI" (auto-pan and zoom to the area being edited).
- Setting per MCP call: operations can pass `watch: 'auto' | true | false`; default comes from settings. In `false` the edit applies instantly.
- Playwright test: an MCP client draws a line and fill; assert the canvas shows intermediate states over time and the final state is byte-identical to the headless result. Update docs/ARCHITECTURE.md. Session end protocol.
~~~~

## PROMPT E8: Headless mode

~~~~
Session start protocol, then task E8 only. Work in daemon + cli + mcp.

Make Dottery fully usable with NO UI:
- `dottery serve --headless` starts the daemon without serving or opening the web app; `dottery serve --watch` (default when a UI is available) also serves the web app and opens the browser. The MCP server works identically in both modes; tools never depend on a UI being open.
- `dottery run <script.json|script.ts>`: runs a batch of operations (same JSON as apply_operations) against a project and exports results; supports variables and loops via a simple documented schema; exits with proper codes.
- `dottery render <project> --frame/--tag/--scale/--out`, `dottery sheet`, `dottery gif`, `dottery refs add <file>`, `dottery inbox list`.
- Headless correctness: results must be byte-identical to results produced with the UI open (add a test that runs the same script both ways and compares hashes).
- CI use: document running Dottery in GitHub Actions to generate assets automatically (a sample workflow file in docs/examples).
- Make sure there is no accidental dependency on DOM, window, or canvas in core/daemon/mcp (add a lint rule or a test that imports them in a pure Node environment).
Update docs/MCP_TOOLS.md and the README stub with a table "Headless vs Watch". Session end protocol.
~~~~


---

## Part 3: Easy for beginners

## PROMPT E9: Beginner mode

~~~~
Session start protocol, then task E9 only. Work in apps/web.

Add a Beginner mode (default on first launch, switchable any time to Pro mode; the choice is remembered):
- Welcome screen with big choices: "New image", "New animation", "New sprite sheet", "Start from a reference image", "Open project", "Take the tour".
- New-sprite wizard with templates: character 16/32/64, tile 16/32, icon 16/32, UI button, empty custom; each can add guide layers and a starter palette from the built-ins; shows a live preview of the size at 1x, 4x and in a game-like scene.
- Simple UI: only the essential tools visible (pencil, eraser, fill, line, shapes, picker, select, move), one color panel, one layers panel, one timeline strip; advanced panels are collapsed under "More". Every tool has a tooltip with a short animated hint (a tiny looping GIF-like canvas animation, no external assets).
- Interactive tour (6 to 8 steps with highlighting): draw, change color, undo, add a layer, add a frame, play, export. Skippable, replayable from Help.
- A friendly "Why does my line look wrong?" helper: explains pixel-perfect mode, brush size, and symmetry in plain words.
- Optional AI coach hooks: a Help panel that shows the exact MCP prompts to paste into an AI chat ("Help me draw a 32x32 sword from my reference") and a button "Copy MCP setup".
- Accessibility: keyboard navigable, color-blind-safe UI accents, scalable UI text, reduced-motion setting.
Playwright test: a fresh profile completes the tour and exports a PNG with no errors. Session end protocol.
~~~~

## PROMPT E10: Easy animation and sprite sheet maker

~~~~
Session start protocol, then task E10 only. Work in core + web.

Make animations and sheets easy:
- "Animation quick start" in the new-animation wizard: choose Idle (bob), Blink, Walk (4 or 6 frame scaffold), Run, Jump, Attack swing, Loop-bounce, Spin (using rotsprite), Fade in/out. Each preset creates frames, durations, tags, and onion skin ready, built from core commands (deterministic).
- "Frame helper" bar: add frame, copy previous frame, play, loop, FPS slider that edits durations globally, a live preview at the right size.
- "Sprite Sheet Maker" mode (simple page): drag in frames/images or use the current animation, choose layout (row, grid, packed), padding, scale, per-tag sheets; live preview with the grid; export presets: Godot (SpriteFrames-friendly sheet + JSON), Unity (sliced PNG settings notes), Phaser (atlas JSON), GameMaker, and a plain PNG; each preset includes a short "how to import" hint.
- Import wizard from a reference sheet: slice, preview frames playing, fix the frame order, set durations.
- Validation helper: warns about common issues (inconsistent frame sizes, transparent padding that will jitter, durations of zero, tags overlapping) with one-click fixes.
Tests: preset determinism with golden frames, sheet layout correctness, preset JSON validated against the schemas you document. Session end protocol.
~~~~


---

## Part 4: Full AI control and best-possible art

**Design rule for this whole part:** there is NO chat box inside Dottery. You keep talking to the AI in your normal AI app (Claude, OpenCode, etc.). Dottery's job is to give the AI **every control, better eyes, and a professional process**, and to let you **see** what it is doing. Add this rule as a numbered decision in docs/DECISIONS.md in E11. Honest note: these prompts give the AI the best tools and process possible; the final art quality still depends on how capable the AI model is, and taste stays partly subjective.

## PROMPT E11: Full AI control parity

~~~~
Session start protocol, then task E11 only. Work in apps/web, daemon, mcp, core.

Principle: ANYTHING a human can do in Dottery, the AI can do through MCP with the same precision. Record as a new decision: "The app has no chat box; AI communication is MCP only."
1) Create docs/CAPABILITY_MATRIX.md: a table of every UI action (every tool and tool option, brush size/shape, pixel-perfect, dither, symmetry, tile mode, every selection op, every transform, clipboard, layers, groups, blend modes, frames, cels, tags, timeline, playback, onion skin, palette and color ops, tilemap ops, references, view settings like zoom/pan/grid/guides, import, export, project and history ops, safe settings) with its MCP tool name and status.
2) Build ONE UI action registry in apps/web: every menu item, button, and shortcut registers an action id plus the core command or view operation it runs. Write a parity test that FAILS if any registered action has no MCP tool or exposed command.
3) Add every missing tool: set_active_tool, set_tool_options, all selection tools, all transform tools (flip, rotate, rotsprite, integer scale, shift/wrap), internal clipboard ops, view ops (zoom, pan, grid and guide toggles, show/hide references, onion settings), timeline ops (play, pause, scrub), tile ops, read/write of a safe subset of settings.
4) `get_capabilities`: returns all tools with versions, limits (max canvas size, color modes, blend modes, max batch size), and a summary of the current state, so an AI always knows exactly what it can do.
5) Raw power: `apply_operations` accepts ANY registered command JSON inside one undoable transaction, supports `dry_run: true` (returns the predicted change summary without applying), and handles up to 10,000 operations per call. Add run-length-encoded `get_pixels_raw` / `set_pixels_raw` for large regions.
6) Make tool results compact and informative (what changed, new revision, bounding box of the change).
Add integration tests with the SDK client for every new tool group. Update docs/MCP_TOOLS.md. Session end protocol.
~~~~

## PROMPT E12: Art brief and style bible

~~~~
Session start protocol, then task E12 only. Work in core, web, mcp, docs.

Give the AI a clear target so every piece is consistent and intentional:
- ArtBrief stored in the project: subject, purpose (game character, tile, icon, UI, VFX), canvas size, color count limit, style preset, light direction, mood, outline rule (none, black, colored, selective), shading levels, dithering allowed, camera angle (side, 3/4, top-down, isometric), animation needs, and do/don't notes.
- StyleBible: a reusable set of rules (palette, ramp rules, outline rule, light direction, shading levels, detail density, pixel-cluster rules) that can be attached to many sprites for consistency across a whole game.
- MCP tools: get_art_brief, set_art_brief, get_style_bible, set_style_bible, check_style (validates the current sprite against the style bible and returns specific violations with coordinates).
- UI: a simple Brief panel (form with dropdowns, no chat) where the user can fill or edit the brief by hand; the AI reads it with get_art_brief.
- Playbook rule (docs/AI_PLAYBOOK.md): if the brief is empty or vague, the AI asks the user questions in the user's own chat app, then records the answers with set_art_brief BEFORE drawing.
Tests for validators with intentionally violating fixtures. Session end protocol.
~~~~

## PROMPT E13: AI perception upgrade (better eyes)

~~~~
Session start protocol, then task E13 only. Work in core, daemon, mcp.

An AI can only make excellent art if it can see the work in many ways, like a human artist who squints, flips, and zooms. Add these tools (all cap output image size to protect model context, auto-choosing integer scales):
- render_views({ views[], scales[], background }) returns ONE contact-sheet PNG with labels. Views: color, silhouette (solid fill), grayscale value, palette-index map (each palette entry a distinct label color), outline-only, edge map, alpha, cluster map (connected same-color regions colored), mirrored (flipped horizontally, to spot drawing errors), and diff heatmap against a snapshot or reference.
- render_in_context({ backgrounds[], scales[1,2,3] }) shows the sprite at real game sizes on sample backgrounds (grass, stone, dark, sky, UI panel) to judge readability.
- zoom_crops({ regions[] | auto }) returns labeled close-ups with coordinate rulers for fine edits.
- solo_layer_view and layer_breakdown (each layer separately in one sheet).
- before_after_strip({ snapshotId }) and flicker strips for comparing versions.
- color_report: histogram, palette ramps as swatch rows, near-duplicate colors, usage counts.
- For animation: render_filmstrip with onion overlay, motion-path overlay (tracks a chosen point across frames), and loop-seam check strip (last frame next to first).
Everything deterministic. Tests with fixtures comparing exact image output. Update docs/MCP_TOOLS.md and AI_PLAYBOOK.md with WHEN to use each view. Session end protocol.
~~~~

## PROMPT E14: Art quality engine

~~~~
Session start protocol, then task E14 only. Work in core (pure analyzers) and mcp.

Build deterministic analyzers so the AI can measure and improve quality like an art reviewer. Expose `critique_sprite({ scope, rubric })` returning scores, findings with exact coordinates, severity, and suggested fix tool calls. Rubric categories:
- Readability: silhouette clarity at 1x, value contrast, small-size legibility.
- Palette: count, hue-shifted ramps, near-duplicate colors, harmony, ramp spacing.
- Line quality: jaggies (inconsistent step lengths), doubled pixels, uneven thickness, broken lines.
- Shading: banding, pillow shading, inconsistent light direction, flat areas lacking form.
- Clusters: stray single pixels (noise), clutter, over-detail for the size.
- Anti-aliasing: accidental AA, missing hand-AA on key curves.
- Symmetry and proportions where expected; tile seams for tiles.
- Animation: frame jitter, pivot drift, bad spacing/easing, volume loss, loop seam errors, inconsistent palette across frames.
- Reference match (if a reference exists): worst regions by OKLab distance.
- Style bible violations (from E12).
Add `auto_fix({ issues[] })` for the SAFE fixes only (orphan pixels, duplicate colors, trivially fixable jaggies), always undoable as one step.
QUALITY GATE rule in the playbook: before presenting any final art, the AI runs critique_sprite and fixes until there are no high-severity findings or 5 passes have been done, then reports the remaining issues honestly.
Tests with intentionally flawed fixtures (one per rule) and clean fixtures that must pass. Be honest in docs: analyzers measure objective problems; they cannot judge taste. Session end protocol.
~~~~

## PROMPT E15: Pro art process library and style presets

~~~~
Session start protocol, then task E15 only. Docs, core presets, mcp resources and prompts. Write ORIGINAL content in your own words (do not copy tutorials or books).

Create docs/art-knowledge/ with practical, concrete guides the AI can load as MCP resources:
- pixel-fundamentals (clusters, line rules, selective outlining, hand anti-aliasing, dithering, banding)
- color (hue shifting, ramp building, palette design, contrast, limited palettes, color harmony)
- lighting-and-form (light direction, core shadow, reflected light, rim light, material rendering: metal, cloth, skin, stone, wood, water, glass)
- character-design (silhouette first, proportions for chibi/stylized/realistic at 16/32/64 px, faces and eyes in tiny sizes, hands and feet, costume readability)
- creatures-props-environment (animals, monsters, items, tiles, seamless tiling, trees, rocks, UI icons)
- vfx (sparks, explosions, smoke, magic, water splashes with frame counts)
- animation (key poses, breakdowns, spacing and easing, smears, squash and stretch, secondary motion, anticipation, follow-through; idle, walk, run, jump, attack cycles with typical frame counts and timings; loop checks)
- isometric-and-perspective
Style presets as StyleBible JSON templates with validators (from E12): Game Boy 4-color, NES-style limits, 16-bit console style, modern high-detail pixel art, minimalist icon, isometric tile set; use generic technical constraints, not copyrighted characters or games.
Add MCP prompts that run the professional PROCESS in stages with a goal and a quality gate per stage: `art_process_character`, `art_process_tile`, `art_process_icon`, `art_process_animation`, `art_director_variants` (the AI first makes 3 different thumbnail concepts as separate variants, compares them with render_views, then continues with the strongest). Each stage: thumbnail/blockout, silhouette, base colors, value pass, color pass, shading, outline, highlights, detail, polish, critique and fix. Update docs/AI_PLAYBOOK.md to reference them. Session end protocol.
~~~~

## PROMPT E16: AI status panel (read-only), checkpoints, variants, scope locks

~~~~
Session start protocol, then task E16 only. Work in daemon, web, core, mcp. IMPORTANT: do NOT add any chat input, message box, or conversation UI anywhere. Communication with the AI stays in the user's own AI app.

1) AI Status panel (READ-ONLY): shows the AI's current status line and why, a plan checklist with step states, and short layer notes ("what is this layer"). MCP tools: set_status, set_plan, update_plan_step, note_layer. No text input fields.
2) Checkpoints with BUTTONS only: after a stage the AI calls submit_checkpoint(stage, summary); the UI shows a banner with before/after and the buttons Approve, Needs changes, Revert to before. The AI reads the result with get_checkpoint_decision (and wait_for_checkpoint(timeout)). "Needs changes" only flags it; the user explains in their normal AI chat. Modes in settings: Autopilot (no stops), Checkpoints (stop at each stage), Step-by-step.
3) Snapshots and variants: save_snapshot(name), list_snapshots, restore_snapshot, create_variant (copy of the sprite as A/B/C), compare_variants (renders them side by side), promote_variant. A visual history strip with thumbnails in the UI.
4) Scope locks and safety: the user can protect layers, restrict the AI to chosen layers/regions, or turn on "AI read-only"; a big always-visible STOP AI button halts further AI edits immediately. By default the AI has full control (E11); locks only apply when the user sets them.
Tests: checkpoint flow with a simulated client, scope enforcement, stop button halts a batch mid-way and leaves a consistent undoable state. Session end protocol.
~~~~

## PROMPT E17: Canvas pins and change proposals

~~~~
Session start protocol, then task E17 only. Work in core, web, mcp. No free-text chat.

1) Canvas pins: the user clicks a pixel or drags a region and picks a PRESET label (Too big, Too small, Wrong color, Fix shape, Add detail, Remove, Looks good, Animate this) with an optional very short tag (max 40 chars). Pins live on a guide layer (excluded from all exports). MCP tools: get_pins, resolve_pin(id, note), clear_pins. The AI reads pins, fixes them, and marks them resolved.
2) Change proposals: the AI can call propose_change(operations, label) to show a GHOST preview (semi-transparent overlay, with a before/after toggle) before applying it; the user clicks Accept or Reject in the UI; the AI reads the outcome with get_proposal_result. Accepted proposals apply as one undo step.
3) Add playbook rules: when pins exist, address them first; when unsure about a risky change, use a proposal instead of applying directly.
Playwright tests for pin creation, ghost preview, accept/reject. Session end protocol.
~~~~

## PROMPT E18: Making-of replay and audit trail

~~~~
Session start protocol, then task E18 only. Work in core, daemon, web, cli.

1) Operation log: record every AI operation group with timestamp, origin, label, and optional rationale into the project (compact, compressible). It never changes the artwork; it is history only.
2) Replay: a Replay viewer that plays back the artwork being built (timelapse) at adjustable speed, using the E7 watch-mode renderer; export the replay as a GIF and as an image sequence (and MP4 only if an encoder is already available; do not add heavy dependencies without recording a decision).
3) Making-of document: `export_making_of` generates a Markdown file with the brief, the stage snapshots (images), palette, key decisions from the status notes, and the final art, useful for portfolios and for the README media.
4) Audit trail view: list of AI edits with a click to jump to that revision; restore to any point.
Tests: log determinism, replay final frame equals the final art byte for byte. Session end protocol.
~~~~


---

## Part 5: Branding, repository polish, SEO, release, and final audit (do these LAST)

These come last on purpose: screenshots, README, and SEO only look good once the app is finished.

## PROMPT E19: Brand and icon

~~~~
Session start protocol, then task E19 only.

Create the Dottery brand, and DOGFOOD it: make the logo with Dottery itself (via the CLI or MCP script) so it is real pixel art on a clean grid.
- Concept: a friendly, minimal pixel mark (a dot/dotted shape that reads well at 16x16, 32x32, and 128x128) with a limited palette (4 to 6 colors, record it in docs/BRAND.md with hex values, plus usage rules).
- Deliver in /branding and apps/web/public: logo.svg (hand-built SVG that exactly matches the pixel grid using <rect> with shape-rendering="crispEdges"), logo-pixel.png (nearest-neighbor scaled 1x, 4x, 8x, 16x), wordmark (pixel-style lettering you design on a grid, no external fonts required), favicon.ico (16, 32, 48), apple-touch-icon.png (180), PWA icons (192, 512, maskable), Windows/mac icon source (1024), a GitHub social preview 1280x640 (logo, name, one-line tagline, tiny feature chips), and an og-image.png 1200x630.
- Add the favicon, theme-color, and web app manifest to the web app; show the logo in the app header and in the CLI banner.
- Write docs/BRAND.md: name, tagline options (pick one and record it), voice, colors, clear space, do/don't.
- A script `pnpm brand:build` that regenerates every size from the source pixel art so assets never drift.
Verify visually by rendering the images and checking edges are crisp (no blur). Session end protocol.
~~~~

## PROMPT E20: Demo project and automated screenshots

~~~~
Session start protocol, then task E20 only.

Create a high-quality demo project and generate REAL screenshots and GIFs automatically, so the repo looks professional and the images are always reproducible.
1) /examples/demo-hero: a polished sample (a small character with 4-frame idle and 6-frame walk, a 16x16 tileset, a tiny scene, a reference image you created yourself (no copyrighted images; use your own simple illustration or a public-domain/CC0 image and record the source and license in /examples/LICENSES.md)). Built through the real MCP/CLI scripts so it also tests the AI path.
2) A Playwright script `pnpm screenshots` with a FIXED viewport (1440x900, deviceScaleFactor 2), fixed theme, fixed seed, hidden dev overlays, that captures into /docs/media: editor-overview.png, reference-layer.png (reference beside canvas), reference-trace.png, timeline-animation.png, spritesheet-export.png, beginner-wizard.png, ai-watch-mode.png (the AI cursor mid-drawing, with the activity feed), palette-tools.png, tilemap.png, dark and light variants if both exist.
3) GIFs (record by capturing frames and encoding with Dottery's own GIF encoder where possible): drawing demo, AI-draws-live demo (watch mode), animation playback, reference to sprite flow. Keep each under 3 MB; optimize PNGs (lossless).
4) A CI job that regenerates the media and fails if screenshots are missing or blank (pixel-variance check), but does not commit automatically.
5) Review every captured image yourself: open each, confirm nothing is cut off, no debug text, no personal paths, no errors; fix and recapture until each looks good. List the final media in docs/media/README.md with alt text for each.
Session end protocol.
~~~~

## PROMPT E21: Professional README

~~~~
Session start protocol, then task E21 only.

Write the README.md like a top open-source project. Structure:
1. Centered logo, name, one-line tagline, and a row of real badges (CI status, license, npm version, MCP-compatible, PRs welcome, last commit); only badges that truly work.
2. A hero GIF (AI-draws-live) and a short "What is Dottery?" paragraph: a local-first, open-source pixel art editor you can use by hand or drive with AI through MCP.
3. Feature grid with screenshots: pixel-perfect canvas, layers, animation timeline, sprite sheets, tilemaps, palettes, reference images (trace and imitate), watch mode, headless mode, beginner mode.
4. Quick start in 3 commands (npx dottery), then "Use manually", "Use with AI (MCP)" with copy-paste configs for Claude Desktop, Claude Code, and OpenCode, and "Headless / CI".
5. A "Start from a reference image" walkthrough with the 4 ways to add a reference (drag-drop, paste, inbox, MCP).
6. An honest comparison table with other pixel editors (only claims you verified; no false statements; use neutral wording such as "Dottery focuses on X").
7. Supported formats table (import/export), export presets for game engines, keyboard shortcuts summary, FAQ (privacy: everything is local; is it free; offline).
8. Roadmap (from TASKS backlog), Contributing, Security, License, Credits.
Use natural keyword-rich wording (pixel art editor, sprite editor, sprite sheet maker, animation, MCP server, AI pixel art, open source, Aseprite alternative) without keyword stuffing. Keep headings scannable and every image with alt text. Verify every command in the README actually runs on a clean clone (run them). Session end protocol.
~~~~

## PROMPT E22: GitHub repo polish

~~~~
Session start protocol, then task E22 only.

Prepare everything that makes the GitHub repository look maintained and trustworthy:
- docs/GITHUB_SETUP.md containing the exact values to paste into the GitHub UI: Description (under 350 chars, starting with the main keywords), Website URL, and Topics (up to 20), choose from: pixel-art, pixel-art-editor, pixelart, sprite-editor, sprite-sheet, spritesheet, animation, gamedev, game-development, indie-game, mcp, mcp-server, model-context-protocol, ai-agents, claude, llm, local-first, open-source, typescript, tilemap, aseprite-alternative. Also the social preview upload steps (use the 1280x640 image).
- Files: CONTRIBUTING.md, CODE_OF_CONDUCT.md, SECURITY.md (how to report), SUPPORT.md, CHANGELOG.md (Keep a Changelog format), CITATION.cff, .github/ISSUE_TEMPLATE (bug, feature, question; with forms), PULL_REQUEST_TEMPLATE.md, labels list (bug, enhancement, good first issue, help wanted, mcp, ui, core, docs), dependabot.yml, a CODEOWNERS file, and a FUNDING.yml placeholder (empty is fine).
- Seed 10 well-written "good first issue" drafts in docs/good-first-issues.md (each with context, steps, acceptance criteria, and the files involved).
- Enable-by-instructions: GitHub Discussions categories, a pinned "Show your art" discussion, and a Release template.
- Add repository-level badges/CI workflows that really pass; protect main branch instructions.
Session end protocol.
~~~~


## PROMPT E23: Docs site, SEO, and live web demo

~~~~
Session start protocol, then task E23 only.

1) Docs site (VitePress, or the simplest static generator; record the choice) in /site, deployed with GitHub Pages via workflow. Pages: Home, Getting started, Manual guide, Beginner guide, Animation guide, Sprite sheets and engine export, Reference images, AI with MCP (setup per client), Watch vs Headless, CLI reference, File formats, Shortcuts, FAQ, Contributing, Changelog. Reuse docs/MCP_TOOLS.md and the AI playbook as real pages (single source of truth, no copy drift).
2) On-page SEO for every page: unique <title> and meta description, one H1, clean URLs, canonical URLs, Open Graph and Twitter card tags using the og-image, sitemap.xml, robots.txt, descriptive image alt text, internal links, JSON-LD SoftwareApplication structured data (name, applicationCategory: DesignApplication, operatingSystem, offers: free, license) on the home page, fast loading (optimized images, no layout shift).
3) `llms.txt` and `llms-full.txt` at the site root describing Dottery and its MCP tools for AI crawlers and assistants.
4) A LIVE WEB DEMO at /app: a static build of apps/web in standalone mode (no daemon) so anyone can try Dottery in the browser with a sample project; clear banner "demo: runs fully in your browser, nothing uploaded", with a call-to-action for the full local version and MCP.
5) Write docs/SEO_PLAN.md: honest explanation that ranking depends on real content, stars, and links; list the keywords/phrases targeted (pixel art editor, free sprite editor, sprite sheet maker, pixel art animation tool, MCP pixel art, AI pixel art tool, open source Aseprite alternative), a content plan of 8 articles/tutorials to write (for example "How to turn a reference image into pixel art", "Make a walk cycle in 10 minutes", "Let Claude draw pixel art with MCP"), and a checklist to verify with Lighthouse (aim for 90+ on performance, accessibility, best practices, SEO) and fix issues found.
Run Lighthouse (or equivalent) locally and record the scores in docs/SEO_PLAN.md. Session end protocol.
~~~~

## PROMPT E24: npm, MCP registries, and distribution

~~~~
Session start protocol, then task E24 only.

Prepare distribution assets (do not publish or post anything yourself; prepare it for me to review):
- npm: package.json for the published packages with a good description, keywords (pixel-art, pixel-art-editor, sprite-editor, spritesheet, mcp, mcp-server, model-context-protocol, ai, gamedev, aseprite-alternative), repository, homepage, bugs, license, files, bin; test `npx dottery` from a packed tarball in a clean temp directory.
- MCP discovery: prepare the metadata and entries needed for MCP server directories/registries (server name, description, install command, tool list, config snippet), and draft pull request text for awesome-mcp lists and awesome pixel-art / gamedev tool lists. Put all in docs/DISTRIBUTION.md with the exact submission steps and links to check at submission time (verify the current requirements of each registry before submitting).
- docs/LAUNCH_KIT.md: honest, non-spammy drafts for a Show HN post, a Reddit post for pixel art and gamedev communities (read each community's self-promotion rules first and note them), an itch.io tools page text, a short X/Bluesky thread, and a 60-second demo video script using the demo GIFs. Include screenshots to attach for each.
- A "Show your art" gallery page in the docs site fed by a folder of user submissions (/site/gallery) with a submission guide.
Session end protocol.
~~~~

## PROMPT E25: Release engineering

~~~~
Session start protocol, then task E25 only.

Set up releases: semantic versioning with Changesets (or equivalent), a GitHub Actions release workflow (test, build, publish npm packages on tag, create a GitHub Release with notes from the changelog and attach: the packed web app zip, the CLI bundle, and optionally desktop builds if P23 produced them), checksums, provenance if available, a Dockerfile and docker-compose for the daemon (headless) with docs, and a `dottery doctor` command that checks Node version, ports, permissions, inbox folder, and prints MCP setup help. Dry-run the full release locally and record the results in docs/RELEASING.md. Version 0.1.0 is the first release; write its release notes with screenshots. Session end protocol.
~~~~

## PROMPT E26: Final audit of the extension

~~~~
Session start protocol, then task E26 only. Do not add features.

Audit everything added since E0:
1) Reference feature: verify the four ways to add references, that references never leak into exports, undo works, and the MCP tools match docs/MCP_TOOLS.md exactly.
2) Watch vs headless: verify identical output hashes; verify the UI stays smooth while AI edits stream in.
3) Beginner mode: run the tour on a fresh profile and note anything confusing.
4) Brand and media: view every image in /branding and /docs/media; confirm crisp pixels, correct sizes, no debug text, no private paths, no copyrighted content; confirm licenses of example assets.
5) Repo and SEO: README commands run on a clean clone; all links work; Lighthouse scores recorded; GitHub topics/description file matches the repository; docs site builds and the live demo loads.
6) Security: localhost binding, token, allowlist, upload limits, dependency audit (pnpm audit), no secrets committed.
7) Full AI control and art quality: run the capability parity test (every UI action has an MCP tool); confirm there is NO chat box anywhere in the UI; run a real end-to-end test where an AI client creates a character with idle and walk animations from a reference using the art-process prompts, passes the quality gate, and the result is reviewed by you visually; confirm the STOP button, scope locks, checkpoints, and replay work.
Produce docs/AUDIT_EXTENSION.md with DONE / PARTIAL / MISSING per item, then add a prioritized backlog to docs/TASKS.md. Session end protocol.
~~~~

---

## Order, tips, and honest notes

1. Run **E0 to E6** first (reference images), then **E7, E8** (watch and headless), then **E9, E10** (beginner experience), then **E11 to E18** (full AI control and best-possible art). Do the branding, repository polish, SEO, and release (**E19 to E25**) LAST, because screenshots only look good once the app is finished, and finish with the final audit **E26**.
2. Use a stronger model for **E5, E6, E7, E11, E14, E15**. The brand, README, and SEO prompts work well with any model, but check the images yourself.
3. Screenshots and GIFs are generated by script from the real app (E20), so they stay accurate whenever you change the UI. Re-run `pnpm screenshots` before every release.
4. SEO: this pack sets up everything that is in your control (topics, description, README wording, a docs site, structured data, a live demo, registry listings). Ranking at the top also needs real stars, links, and tutorials from you, which is why E23 and E24 include a content plan and a launch kit. Nothing can guarantee a rank.
5. Use only images you own or that are CC0 or public domain in screenshots and examples. Do not use copyrighted characters.
