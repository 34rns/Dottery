---
name: dottery-p13-plan
description: Command-backed frame timeline tags playback onion skins and preview
tags: [dottery, plan, p13]
updated: 2026-12-07
---
# P13 Timeline and Animation Implementation Plan

> For agentic workers: bounded disjoint tasks; main owns integration, final verification, review and commits. No worker commits or publishes.

**Goal:** Implement [[PROMPT_PACK]] P13 only, then stop before P14.
**Architecture:** Existing core frame/cel/tag commands and playback/compositor functions remain authoritative. App owns active frame/layer and shared History; view-only playback/onion/preview settings stay transient. Expose the existing timeline barrel. No dependency or core algorithm rewrite.
**Tech stack:** Existing React/TypeScript/Vitest/Playwright, native forms/Canvas2D and requestAnimationFrame.
**Spec:** [[PROMPT_PACK]] lines263–271. User explicitly authorizes P13 after completed P12 commit2628c15. Startup clean and fresh1491tests/54filesPASS.

## Global constraints

- Preserve dense charcoal editor, Segoe UI, native keyboard controls and exact canvas. No decorative motion.
- Every document edit uses existing commands/Batch and one shared History action; stop playback/cancel previews before structural edits, target switches and undo/redo.
- Active frame indices are dense nonnegative integers. Missing explicit layer targets remain unselected. Empty cells need explicit New cel before painting; never silently paint another cell.
- Core playback handles variable duration, direction, pingpong and repeat; browser clock supplies elapsed milliseconds times speed. Loop off plays one cycle; loop on honors authored repeat (zero means unbounded). Pause on lifecycle/target/document/settings changes.
- Onion display stays separate from committed image used by hover/color picking and document tools. Support previous/next counts/tints/opacity, under/over, per-layer exclusions, off while playing. Preview shows committed animation only at1x/2x/4x with nearest integer cells.
- Tween offsets use `floor(start + (end-start)*t + .5)` for each stored integer coordinate. Existing cel content stays unchanged; missing interior cels copy the first key cel through SetCel. Reverse/pingpong tools affect the whole animation; duration supports multi-selection. No placeholder buttons.

## Task 1: Timeline, frame/cel/tag tools

Files `apps/web/src/animation/Timeline.tsx`, `frame-actions.ts`, `frame-actions.test.ts`; consumes shared `types.ts` main-owned.
- [x] RED tests against real History for AddFrame/duplicate/delete/reorder, multi-duration Batch, reverse/pingpong, integer tween/new cells, links and tags, with undo/redo and lock rejection.
- [x] Timeline rows layers/columns frames; selected cel, shift frame range, scrub, zoom, native drag reorder with move buttons. Add/duplicate/delete frame, duration form, New/Delete/Link/Unlink cel, named editable range/direction/repeat tag bars/forms.
- [x] New empty frame adds transparent cels for image layers via Batch; copy frame uses DuplicateFrame. Frame tools compose existing commands into one action. `onSelect(layerId,frameIndex)` follows successful edits.
- [x] Focused tests/scoped formatting pass; main owns App/styles/config/docs.

## Task 2: Playback, onion rendering and floating preview

Files `apps/web/src/animation/usePlayback.ts`, `playback.ts`, `playback.test.ts`, `onion.ts`, `onion.test.ts`, `AnimationPreview.tsx`, `OnionControls.tsx`; shared types main-owned.
- [x] RED timing tests using real core playback, controllable elapsed time and lifecycle; no wall-clock sleeps in unit tests. Verify variable durations, reverse/pingpong, finite repeats, speed, pause/restart/seek and invalid input.
- [x] Implement `usePlayback(options)` returning `{playing,toggle,pause}`; latest onFrame/onError refs, RAF cleanup/StrictMode, revision/target/settings changes pause, no document edits.
- [x] `renderOnion(sprite,palette,frameIndex,settings): RasterImage` reuses core compositor/raster for ghost tint/blending and per-layer exclusions. No persisted mutation; return owned display. `OnionControls` edits transient settings.
- [x] `AnimationPreview({image})` toggles a floating movable/closable live preview at1/2/4integerzoom; integer nearest Canvas2D, no smoothing, bounded scrollable view, keyboard move alternative, visible errors. Focused tests/checks pass; main owns App/styles/config.

## Task 3: App integration and final acceptance

Files shared `animation/types.ts`, App/CanvasView/styles, LayersPanel helpers/props, package/config aliases, e2e/docs.
- [x] Frame-aware drawing/selection/clipboard target and rendered composite; safe target reconciliation on structural history. Layer additions/thumbnails use active frame. All UI callbacks use shared commit boundary.
- [x] Expose timeline subpath. Integrate playback, tags/loop/speed and keyboard comma/period/Enter without stealing form/selection-Enter events. Main CanvasView receives separate display image while hover/tools read committed bytes; preserve detached gesture previews.
- [x] Expand/resizable timeline; horizontal scroll and keyboard alternatives fit375px. Integrated browser tests cover4distinct frames/durations, observed pixel sequence/timing, pause/undo, tags, links, onion and preview; real-History ASCII unit tests cover integer tween offsets/content/locks.
- [x] Run lint/typecheck/tests/build/frozen install/public imports/full browser; inspect desktop/narrow; final independent bounded review, repair actual findings with RED→GREEN, update docs/Brain, staged review/commit/publication. Stop P14.

## Review focus

1. Playback must not reset its clock every onFrame render or mutate document/history.
2. Frame insertion/deletion/reordering must not direct a stroke into an unintended layer/frame or reuse stale selection/async clipboard data.
3. Linked owners, locked layers and all frame tools must remain atomic through command replay and history.
4. Onion skins/preview must not contaminate hover, color picking, exports or live bytes; current drawing previews still take precedence.
5. StrictMode/lifecycle cleanup, finite repeat boundaries, delayed RAF callbacks and narrow/DPR layouts must leave usable controls and whole pixels.

Related: [[HANDOFF]], [[TASKS]], [[DECISIONS]], [[TESTING]].

## Verification and review ledger

- Recovered both completed workers; main fresh1558unit tests/59files and81Chromiumcases pass. Lint191, native typechecks, fivebuilds, frozeninstall and built timeline/42factory imports pass. No dependency/core implementation rewrite.
- Final source review reproduced edit-dialog frame drift and stale selected playback tags. Main's3regressions observedRED then pass in final81suite. Existing skip-link regression alsoRED→GREEN after Enter leaves links alone. No finding deferred and no independent post-repair source acceptance invented.
- Timing instrumentation starts at actual Play; prior pre-click locator delay falsely inflated the first interval. Pixel sequence and duration−90ms/+150mstolerance are unchanged. Main inspected desktop/375pxrenders and a clear in-app console. Physical hardware/other engines/peak heap remain unverified.
- Final documentation audit accepted39candidate hashes/25metadata records without required corrections. Reviewed code70f862a (including P12code2628c15) published on main; exact local/remote/GitHub SHA and clean boundary pass. Main owns the status-only publication record, with product/test/build bytes unchanged. Stop before P14; all workers finished.
