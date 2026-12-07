---
name: dottery-p11-plan
description: Selection tools, floating edits, clipboard, transforms and mapped drawing UI
tags: [dottery, plan, p11]
updated: 2026-12-07
---
# P11 Selection and Transform Implementation Plan

> For agentic workers: implement bounded disjoint tasks in this session; main integrates, verifies and publishes reviewed files. No worker commits or publication.

**Goal:** Complete [[PROMPT_PACK]] P11 only, preserving P10's exact renderer and command-backed history.
**Architecture:** A transient selection editor owns masks, internal clipboard and detached floating/transform previews. Selection tools implement the existing Tool contract; the renderer reads masks/guides separately from image bytes. All document changes use core commands and one history entry; the missing AddSprite operation receives a minimal core command so paste-as-new-sprite remains undoable.
**Tech stack:** Existing React/TypeScript/core/Vitest/Playwright, native Clipboard PNG and HTML dialog; no new dependency or service.
**Spec:** [[PROMPT_PACK]] lines241–248; user explicitly authorized finishing repairs and starting P11. Baseline main c0aea44, clean,1266tests pass. Stop before P12.

## Global constraints

- Preserve the existing charcoal/warm-accent editor, native focusable controls and responsive inspector. Use no decorative animation; only purposeful marching ants, disabled under reduced motion.
- Integer sprite coordinates and doubled integer symmetry axes; exact whole physical-pixel outlines. Core public subpaths/aliases may expose existing selection/symmetry/transform/color helpers; do not duplicate algorithms.
- Null selection means unrestricted; an empty mask selects nothing. Selection is transient, never persisted. Clipboard mask holes and selected transparent pixels must remain distinct internally.
- Preview changes apply only to detached project clones through core commands. Cancel/blur/settings/history changes discard previews; release/Enter commits one history step. Locked/linked/indexed/offset targets retain core invariants.
- Clipboard exports PNG plus an owned internal selection. Clipboard failures preserve internal data and report an actionable error. Async paste cannot apply after a target/history change. External PNG is bounded before command creation; paste-as-layer/sprite uses explicit generated IDs.
- Reuse P9 input mapping, coalesced sampling and camera. Add keyboard alternatives for move/axes and focus-managed transform dialogs. Keep future P12 panels/timeline/saving disabled.

## Shared boundary

`apps/web/src/selection/types.ts` defines `SelectionEditor`, factory options and selection tool settings. It consumes a Project and dynamic CelTarget getter, `commit(CommandData,label)`, `changed()` and `error(message)` callbacks. Getters expose selection, preview and floating state. Methods select/copy/cut/paste/move/transform/previewTransform/commit/cancel/crop/trim own transient state and commands. Main owns this shared contract; workers import it without changing it.

## Task 1 — command-backed editing adapter

Files: `apps/web/src/selection/editor.ts`, `editor.test.ts`; minimal AddSprite support/tests under existing core structure/commands.

- [x] Write failing behavioral fixtures for selected copy/cut/paste, holes/transparent pixels, indexed/offset/linked locks, isolated move/transform preview, cancellation/Enter, one-step history/undo/redo and crop/trim/new layer/new sprite.
- [x] Implement the shared SelectionEditor using existing core selection/raster/transform/model/command helpers. Add validated undoable AddSprite through the structure registry; no direct live mutation.
- [x] Run focused Vitest, scoped Biome and relevant typechecks; report exact API/limits/ownership. No App/canvas/config edits.

## Task 2 — selection pointer tools

Files: `apps/web/src/selection/tools.ts`, `tools.test.ts` only.

- [x] Write failing fixtures for rectangle/ellipse/lasso/wand tolerance and contiguous/global behavior, clipping, select-move-release/Enter/Escape, modifier selection combinations and keyboard nudge.
- [x] Implement `createSelectionTool({editor,project,getTarget,getSettings,error}):Tool` using the shared contract and public core helpers. Coalesced samples are already ordered by CanvasView; lasso is bounded to4096 vertices. Persistent masks survive tool changes, canceled gesture previews do not.
- [x] Run focused tests and scoped checks; no App/editor/canvas/shared contract changes.

## Task 3 — main integration and visible controls

Files: package exports/aliases, selection/types, App/EditMenu/SelectionControls/clipboard adapters, drawing context integration, renderer/CanvasView, browser specs, docs.

- [x] Expose required existing core subpaths; integrate dynamic active sprite/layer, selection editor and normal drawing restrictions/symmetry/tile. Ensure selection capture precedes symmetry/destination masking and mapped stamps are not clipped before wrapping/reflection.
- [x] Render cached exact boundary segments as one-physical-pixel black/white dashes and integer symmetry guides. Add draggable axes plus doubled-unit numeric alternatives. Hand/Pan and Zoom remain view-only.
- [x] Add Edit actions: cut/copy/paste/internal/system PNG, paste-as-layer/sprite, flip H/V, rotate90, integer scale, Rotsprite live-preview dialog, shift/wrap, all/none/invert, crop, trim. Add accessible controls for tool/wand/symmetry/tile, focus handling, errors, cancellation, shortcuts and narrow scrolling.
- [x] Add native browser pixel tests: select/move/commit/undo, floating cancellation/Enter, drawing selection mask, H/V/radial and tiled edge output, outlines/guides, clipboard PNG permissions/failure fallback, transforms/dialog and new layer/sprite/history. Preserve all P9/P10 acceptance.
- [x] Run lint/native typecheck/unit/build/frozen install/e2e and built public imports. Inspect desktop/narrow renders. Independent bounded final source and docs review; fix reproduced findings. Update canonical/private memory, explicitly stage/review/commit/publish; verify exactSHA/clean tree. Stop before P12.

## Review focus

1. Async clipboard completion after undo, target switch or another edit must not overwrite current work.
2. Selection membership includes transparent pixels and excludes holes; offset/linked/indexed targets cannot bypass locks.
3. Move/transform cancellation, blur, pointer capture retirement and Enter/release cannot double commit or leave stale previews.
4. Core symmetry/tile must see original off-canvas brush samples; selection is tested at mapped destinations.
5. Outline/axis placement remains exact at fractional DPR; dialog/menu/inspector controls remain keyboard usable at375px.

## Verified execution ledger

- Task 1: implemented; current full suite includes adapter/clipboard/history/lock/transform fixtures and AddSprite validation/replay. Pasted-shift absolute preview and clipboard notification repairs are present. No direct document mutation path was added.
- Task 2: implemented; pointer tools reuse core masks, bounded lasso geometry and existing Tool lifecycle. Current browser acceptance exercises rectangle/ellipse/lasso/wand and pointer/keyboard move behavior.
- Task 3: implementation, source review and documentation audit complete. Final 1443 unit tests/51 files, 55 Chromium tests, lint166, native root/all-package typecheck, five builds, frozen install, built public imports and strict production boundary pass. Desktop/narrow/dialog screenshots were inspected. The audit-requested stale handoff statements are corrected. Published code `48ec95feecc3be6401a81581d306bb90bc41633e` matches local/remote/GitHub exactly, with a clean boundary and all 42 candidate hashes verified. Stop before P12.
- Final repairs: KI-025 pasted-layer Move/undo regression observed RED→GREEN; KI-026 floating-paste dialog transform/one-undo browser golden observed RED→GREEN after tracing Strict Mode cleanup; KI-027 transform-window-blur browser golden observed RED→GREEN. Existing lifecycle cancellation tests pass. KI-028 resized-preview cropping is explicitly disclosed; full expanded previews are not claimed.
- Ruling: keep the existing committed-dimension preview renderer and disclose cropped whole-sprite scale previews, as the reviewer proposed. Apply reveals the full resized output; the cost is that users cannot inspect the entire expanded result before committing, but Undo restores the original sprite. No later-prompt feature or dependency was introduced.
- Final source review used a separate read-only agent; main owns regression repair verification. No independent post-repair source rereview is claimed. Other engines, physical hardware, peak process heap and maximum-document latency remain unverified.

Related: [[HANDOFF]], [[TASKS]], [[DECISIONS]], [[TESTING]].
