---
name: dottery-p16-shortcuts-recovery-performance
description: Authorized P16 central shortcuts, standalone recovery and measured dirty rendering plan
tags: [dottery, plan, shortcuts, recovery, performance]
updated: 2026-12-08
---
# P16 shortcuts, recovery and performance implementation plan

> **For agentic workers:** Use executing-plans for parent integration and bounded parallel workers below. Each worker owns its listed paths; parent handles cross-module integration and one whole-branch source review. Only P16 is authorized; stop before P17.

**Goal:** Make repeated editing fast, remappable and recoverable without losing exact pixels or command history semantics.

**Architecture:** Reuse the approved P16 prompt and existing core commands/encoders. Browser-only recovery stores an atomic native-project recovery file in IndexedDB until P17 supplies filesystem persistence. Add one shortcut definition/validation module, migrate P15 preferences without resetting choices, and optimize drawing by changed regions and target-only staging; public version1 patches retain their contract.

**Tech stack:** Existing strict TypeScript, React, native dialogs/IndexedDB/Canvas2D, Vitest, Playwright and local Node benchmark scripts. No dependency or paid service.

**Spec:** [[PROMPT_PACK]] P16, D-045–047 in [[DECISIONS]]. P15 published `b65257b49887e1eca56151d41b6fb9dfbecb4951`; startup1,696tests/68filesPASS.

## Global constraints and parent choices

- Every live document edit uses core commands/History. A recovered native project becomes a separately initialized document with fresh History, never an unvalidated replacement inside an active history graph.
- Preserve integer grids, linked owners/all-sharing-layer locks, atomic validation/replay, source isolation, preview cancellation, selection/symmetry and byte-exact undo/redo. Public Patch stays version1; compact history is internal and measured against its retained representation.
- Keyboard defaults cover B/E/G/I/M/L/U/V/X, brackets,1–9, Tab and file/history/selection/playback actions. Plain1 now selects a palette entry as required by P16; move Actual size to Ctrl+Alt+0 and document the superseded P9 default. Tab toggles panels only with canvas focus; Shift+Tab and native controls retain focus navigation. Space/Alt temporary pointer gestures and Escape cancellation remain contextual controls.
- Version2 preferences migrate version1 settings/bindings explicitly, preserve colors/defaults/theme/interval and validate collisions/browser-reserved keys. Keep Shift restricted to letter keys until an explicit key-layout design changes it. Defaults and displayed labels come from the registry.
- Recovery interval remains0or10–3600seconds. Persist only committed revisions, keep the last valid file on write/encoding failure, ignore canceled/stale work, and offer Restore/Discard on restart. Browser recovery is not a daemon/filesystem claim.
- Keep the existing Segoe UI, charcoal/apricot tokens, native controls, focus rings and375pxdialog behavior. No motion on keyboard actions. Check final desktop/narrow browser renders and console.
- Benchmark real command/preview/composite/upload paths:512×512drawing targets a16.67msframe budget; also exercise2048×2048with100layers and100frames using bounded sparse/linked fixtures, not an unbounded dense100×100allocation. Report actual OS/runtime/fixture sizes, median/p95 and limitations. Do not infer a universal60fpsguarantee from one machine.

## Review focus

1. Customized letters/Tab/navigation conflict with focused controls, dialogs, IME/AltGraph, selection gestures or browser shortcuts; form editing/navigation must remain native.
2. Existing version1 preferences and unusual custom bindings must migrate without silent resets or collisions.
3. Interrupted/quota-denied/late recovery writes and restore/discard races must preserve the last good bytes and never overwrite an unanswered recovery file.
4. Dirty updates must include offsets, links, groups, blend modes, transparency, indexed colors, undo/redo and old preview extents; compare with independent full composites/goldens.
5. Performance optimizations must not skip trust-boundary validation, change atomic failure/history/memory limits, alias live bytes in previews, or hide work from the benchmark.

## Task1: Core pixel staging, compact history and region compositing (worker A)

**Own:** `packages/core/src/commands/`, `packages/core/src/compositor/` and focused co-located tests only. Coordinate any unavoidable model/public-barrel change with parent. No web/docs/package/lock edits.

**Produces:** `Compositor.compositeRegion(sprite,frameIndex,rect,options?) -> RgbaBuffer`, where rect is integer{x,y,width,height}, lies within sprite and result owns only the cropped region. Export `pixelPatchRegions(project,patch) -> Array<{spriteId,frameIndex,x,y,width,height}> | null` through commands; null means full invalidation for structural changes, empty means no visible pixel changes. Include every linked placement/frame sharing changed bytes. Keep `History.execute/undo/redo` returning the existing Patch.

- [x] Write/run failing region-vs-literal/full-composite, all-blend/group/indexed/offset/link and malformed-rect tests; add atomic late-conflict/lock/alias/undo/replay tests for staging and internal tile-based retention.
- [x] Optimize copies to touched pixel targets, preserve strict public boundaries, store compact tile diffs internally without changing public Patch/schema. Preserve retained64MiB/count budget semantics for the new representation.
- [x] Implement bounded region compositing and correct invalidation; support the large sparse fixture without blindly raising resource guards. Report exact guards/any behavior changes for D-047.
- [x] Run focused commands/compositor tests and native core typecheck; report before/after measured command/region numbers. No commits/pushes.

## Task2: Incremental drawing/canvas and reproducible benchmarks (worker B)

**Own:** `apps/web/src/tools/drawing.ts`, its tests; `apps/web/src/canvas/renderer.ts`, `CanvasView.tsx` and relevant tests; new `apps/web/src/canvas/composite.ts`/tests; `apps/web/e2e/performance.spec.ts`; `scripts/benchmark-p16.mjs`. Do not edit App/settings/recovery/docs/package/config.

**Consumes:** Task1 region API and `pixelPatchRegions`. **Produces:** `EditorCompositor` from canvas/composite with `render(project,spriteId,frameIndex,patch?) -> {image:RasterImage,dirty:{x,y,width,height}|null}` and `clear()`. Absent patch/structural/target change performs full render; repeated patch identity must not reapply work. Add optional `dirty` prop to CanvasView. Existing CanvasViewHandle stays compatible; parent will handle keyboard refactor after this worker finishes.

- [x] Add failing exact preview/cancel/commit and dirty upload/paint tests, including shapes shrinking/moving, hiddenRGB, selection/symmetry/links and fractionalDPR. Assert actual bounded work/region uploads, not only identical final images.
- [x] Reuse core commands for isolated previews, avoid whole-project clones/full composites on small strokes, and union old/new preview/hover extents when repainting. Fall back to full rendering for structural/view/unsupported changes correctly.
- [x] Implement EditorCompositor and dirty CanvasView/renderer updates; avoid live aliasing and unnecessary DOM/React work during pointer samples.
- [x] Benchmark real paths on512and2048sparse100layer/100framefixtures; include warmups, median/p95, correctness assertions and allocation/retention context. Add a real Chromium pointer/preview/commit benchmark with the16.67mstarget and report observed blockers. No fake60fpsclaim or arbitrary threshold relaxation.
- [x] Run focused drawing/canvas tests and native web typecheck; report exact interfaces/results and optional remaining bottlenecks. No commits/pushes.

## Task3: Native-file browser crash recovery (worker C)

**Own:** new `apps/web/src/recovery/` helpers/hook/RecoveryGate/dialog/CSS/tests only. Parent integrates App/main/settings and owns end-to-end cases.

**Produces:** `useRecoveryAutosave({project,revision,intervalSeconds,onError})` and `RecoveryGate({children:(project:Project|undefined)=>ReactNode})`. Gate waits for its read and offers a validated native file to Restore/Discard before mounting the editor; no record supplies undefined. Restore supplies decoded owned Project with fresh parent App/History. Export storage helpers for actual-browser tests. No direct document mutations or App import. If asynchronous encoding is used, keep it off the drawing thread and guard canceled/stale requests.

- [x] Add failing native-bytes roundtrip, malformed/versioned-record, unavailable/quota storage, periodic dirty-only save, disabled interval, stale/unmounted completion and failed-write-preserves-old-file tests. Browser tests must use actual IndexedDB; mocks alone cannot establish crash recovery.
- [x] Implement bounded versioned single-session IndexedDB native-file storage using encodeNative/decodeNative. Write atomically, retain prior valid bytes on failure, suppress unanswered/late overwrite, and surface actionable read/write/restore errors.
- [x] Implement native Restore/Discard UI with Escape/focus/narrow/error states. Do not claim filesystem persistence before P17. Run focused tests and native web typecheck. No commits/pushes.

## Task4: Central shortcuts, preferences migration and parent integration

**Own:** new `apps/web/src/shortcuts/`; settings model/dialog/tests, App/main/App.css, navigation integration after workerB completes; new e2e/shortcuts.spec.ts and recovery.spec.ts; docs and root benchmark script registration if needed.

- [x] Add failing registry/migration/collision/control-focus tests and browser cases for required keys, remapping/reload, palette1–9, bracket bounds, shapes/move, Tab/Shift+Tab, Ctrl+S and protected native controls.
- [x] Define central action/default/label parser/dispatcher; migrate version1 to2 without lost settings, integrate settings fields and help/docs, remove duplicate fixed handlers for registered actions. Preserve gesture cancellation and pause playback before structural/file dialogs.
- [x] Integrate RecoveryGate/main and autosave hook on committed revisions/settings interval; add real IndexedDB restart/restore/discard/error browser coverage. Pass patches from commit/undo/redo into EditorCompositor and dirty canvas prop; structural/target changes fully invalidate.
- [x] Run whole lint/native typecheck/unit/build, then full Chromium without competing CPU checks; run benchmark and record actual numbers/limitations in [[TESTING]]. Inspect desktop/375pxrenders and console.
- [x] One bounded whole-P16 source review, reproduce/fix material findings with regressions, final documentation audit. Update canonical/private checkpoints and reviewed commit/publication under existing authorization. Verify exact SHA/clean boundary and stop before P17.

## Execution record

All three implementation workers finished without commits. Resumed parent integrated their exact APIs and observed the Strict Mode upload regression before repairing revision/target caching (KI-044). Startup1,767tests/74files; repaired root1,769tests/74files,lint249,nativealltypechecks,fivebuilds,frozeninstall and built/document boundaries pass. Final108browsercases pass after review repairs. One source reviewer inspected28production files and found Move cancellation, Tab focus theft and stale shortcut hints; one registry/three browser RED→GREEN regressions verify the repairs (KI-045–047). Final audit/publication status is in [[HANDOFF]].

Main's isolated benchmark and actual fixture sizes are recorded in [[TESTING]];512previewp95=1.212msand commitp95=2.462ms.2048startup p95=21.012/32.760msis a disclosed limit, not a hidden60fpsguarantee. All compositor numerical guards remain unchanged. P17 remains gated.

On2026-12-08, the final documentation repair re-audit accepts all60candidate hashes after three factual corrections. Fresh1,769unit tests/74files,lint249,nativealltypechecks,fivebuilds and document/built checks pass; prior108Chromium and Node benchmark evidence is reused for unchanged inputs. Reviewed code `2e28ab0bade52ed87a500cbd433a3058403f1330` is published on main with exact local/remote/GitHub SHA and a clean boundary. Parent reviews the publication-status-only follow-up; all implementers/auditors are finished. Stop before P17 and await explicit advancement.

Related: [[HANDOFF]], [[TASKS]], [[DECISIONS]], [[TESTING]], [[CONVENTIONS]].
