---
name: dottery-p12-plan
description: Color palette layers properties and lightweight dockable panels
tags: [dottery, plan, p12]
updated: 2026-12-07
---
# P12 Editor Panels Implementation Plan

**Completion:** P12 implementation and all review repairs are verified:1491unit/71Chromium,lint177,native typecheck,fivebuilds,frozeninstall,42builtfactories/publicimports and24document checks pass. All original workers and the final reviewer finished. Main observed the four review regressions RED→GREEN; no independent post-repair source acceptance is claimed. Reviewed commit follows; publication is recorded separately. Current user explicitly authorizes P13 after P12, stopping before P14; this supersedes the historical P13 gate below. Tasks1–3 are implemented and verified; publication remains pending.

> For agentic workers: implement bounded disjoint tasks, main integrates and verifies. No worker commits or publishes.

**Goal:** Complete [[PROMPT_PACK]] P12 only, preserving exact canvas and command-backed history.
**Architecture:** Native React inspector sections reuse existing core color/palette/structure/compositor helpers. All document changes pass CommandData to App's shared History boundary. UI colors, recent colors and docking dimensions remain transient. Add only the missing SetSpriteProperties command for validated persisted grid/pixel-aspect/name edits.
**Tech stack:** Existing React/TypeScript/Vitest/Playwright and browser File/Blob APIs; no new dependency.
**Spec:** [[PROMPT_PACK]] lines250–260; explicit user instruction to start next prompt authorizes P12. Baseline main c95df10 clean; fresh1443tests/51filesPASS. Stop before P13.

## Global constraints

- Preserve Segoe UI, charcoal surfaces #17191d/#24272d/#202329, text #e3e6ed, muted #a7aebd and warm focus #d7a477. Compact left-aligned controls, meaningful headings, no decoration or new motion.
- Native labeled controls, keyboard reordering/resize/dock alternatives, visible focus, scrollable narrow inspector without page overflow. Preserve drawing-control accessible names for P9–P11 tests.
- Command-only document edits, one history entry per committed action; continuous sliders use local drafts and commit on release/blur/keyboard completion. Cancel active gestures before structural edits; async import must not apply after target/history changes.
- Reuse core math/codecs. Palette index0 stays transparent in indexed use; shared palette changes and locks follow core semantics. No schema/algorithm rewrite. Property metadata is stored but physical pixel aspect does not distort the exact square raster view.
- Expose existing palette/compositor public subpaths with matching aliases. SetSpriteProperties is the sole necessary core behavior extension, validated from existing sprite schema; no direct live mutation.

## Task 1: Color and palette panels

Files `apps/web/src/panels/ColorPalettePanels.tsx`, `color-palette.test.ts` only; imports shared contracts from `panels/types.ts` (main owns).
- [ ] Behavioral tests for palette edit/reorder/zero preservation and imported replacement/undo, recent colors and ramp construction using real commands.
- [ ] Build ColorPanel with primary/secondary swatches, HSV inputs/picker, RGBA sliders, hex, recent colors and core ramp preview/add. Build PalettePanel with swatch selection/right-secondary, add/remove/edit/reorder by drag and buttons, all existing import/export formats, built-in library and indexed/RGBA conversion.
- [ ] Use passed callbacks and fresh revision guards for File I/O, bounded64KiB import, native downloads and actionable errors. Run focused tests and scoped Biome; no shared/App/config changes.

## Task 2: Layers panel

Files `apps/web/src/panels/LayersPanel.tsx`, `layers.test.ts` only; shared contracts main-owned.
- [ ] Test generated commands against real History for add/duplicate/subtree/group/reorder/rename/lock/merge and target selection.
- [ ] List native eye/lock buttons, opacity draft slider, blend select, drag/button reorder, expandable groups, double-click and visible rename, add/duplicate/delete/merge and integer nearest thumbnails from existing core compositor.
- [ ] Parent select permits grouping/unparenting without cyclic parents; image layer addition creates transparent frame0cel through Batch. Run focused tests/scoped checks; no App/config/shared changes.

## Task 3: Main integration, properties and dock

Files `panels/types.ts`, `PropertiesPanel.tsx`, `PanelDock.tsx`, App/ToolControls/styles/config; minimal core command/tests; e2e/docs.
- [ ] Write RED metadata command/history tests; implement SetSpriteProperties using existing schemas and command staging/locks. Expose palette/compositor subpaths.
- [ ] Integrate panel callbacks with active sprite/layer, history revision, selection cancellation and safe target fallback. Preserve old color-control names and palette named/indexed drawing. Add properties size/mode/grid/pixelAspect and reversible resize.
- [ ] Add lightweight dock side and per-panel ordering with buttons/drag, adjustable inspector width and panel height; native resize and range/keyboard controls. Dock changes never enter document history.
- [ ] Browser acceptance for colors/sliders/recent/ramp, palette import/export/remap/mode/undo, layers/groups/locks/reorder/thumbnails, sprite props/history, dock/resizing and375px. Preserve55oldbrowsertests.
- [ ] Run all checks, inspect desktop/narrow, independent bounded source/docs review, repair reproduced findings, update canonical/private records and reviewed publication. Stop before P13.

## Review focus

1. Undo/redo or target switches during palette import cannot apply stale file content.
2. Indexed entry edits recolor every indexed use, reorder preserves rendered colors, locks cannot be bypassed.
3. Groups/empty/deleted/duplicated layers and active targets never paint a different unintended layer.
4. Sliders, imports and compound commands have exact history boundaries and cancel previews safely.
5. Resize/dock/reorder remain accessible at375px and fractionalDPR without changing raster precision.

Related: [[HANDOFF]], [[TASKS]], [[DECISIONS]], [[TESTING]].
