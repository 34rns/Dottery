---
name: dottery-p10-plan
description: Command-backed pointer tools, isolated previews and one-step gesture history
tags: [dottery, plan, p10]
updated: 2026-12-07
---
# P10 Drawing Input Implementation Plan

> For agentic workers: implement bounded disjoint tasks, test before implementation, no worker commits/publication. Main integrates and verifies.

**Goal:** Complete PROMPT10 only, preserving P9's exact camera and all headless behavior.
**Architecture:** Tools rasterize standalone copied cel buffers with existing core algorithms. They derive net SetPixels commands, preview those commands on an isolated project clone, and commit once through live History on pointer-up. CanvasView maps/coalesces native input and displays the complete isolated preview as its sprite overlay without changing committed source/status bytes or camera. React owns controls/history revisions; transient gesture data stays outside React.
**Tech stack:** Existing TypeScript/React/Vite/Vitest/Playwright; no new dependencies/services.
**Spec:** [[PROMPT_PACK]] lines230–239; user explicitly authorized P9 then P10. Stop before P11. P9 published code74b8543/publicationrecordb0275af; startup1100tests pass.

## Constraints and design calls

- Preserve charcoal/warm-accent chrome, native accessible controls and immediate canvas feedback; no decorative animation. Existing Pan remains initial tool. Selection/timeline/file operations stay disabled.
- Main adds public core `commands` and `raster` subpaths and all matching Vite/Vitest/TS aliases; existing package root/formats stay compatible. Core algorithm/model/history implementations are unchanged.
- Tool IDs: `pan`, `pencil`, `eraser`, `line`, `rectangle`, `ellipse`, `fill`, `picker`, `gradient`. Brush size1..64, square/circle; pressure off by default, explicit opt-in maps pressure0..1 to integer1..configuredsize. Shape outlines default; a Filled checkbox enables filled rectangles/ellipses. Gradient uses core Bayer4 over the cel, primary→secondary; right-button reverses colors. RGBA inputs use exact8hex validation; indexed input chooses valid palette entries only.
- Every sampled move joins with canonical core Bresenham; coalesced points precede the dispatched point. Pixel-perfect invokes core corner removal on interpolated centers. Shift constrains lines/pencil to nearest45degrees and shapes to equal inclusive sides; Ctrl centers rectangles/ellipses around the start. Ignore pressure unless enabled. Left/right choose primary/secondary. Alt-click temporarily samples the committed visible sprite composite without drawing. Transparent picker preserves alpha; indexed picker uses deterministic nearest palette match.
- Gestures capture settings/target at down. Cancellation, Escape, lostcapture, blur, tool/settings replacement, resize or second touch discard previews with no history entry. Pan/space/middle and two-touch navigation retain P9 behavior; second touch cancels drawing before beginning navigation. Wheel/view changes cancel drawing. Pointer-up includes its endpoint and commits at most once. Extra/mismatched pointers cannot commit.
- Preview rendering is rAF-coalesced; `Tool.drawOverlay()` returns a cached full sprite composite with the preview included, or null. Renderer displays it in the source image slot while camera/status continue to use committed geometry/bytes. Re-upload images only when changed; same-dimension commits do not re-fit or reset pan/zoom. No mutable window test API.
- Brush/source paths cap65536samples and coordinate magnitude1,000,000; core work guards remain authoritative. Net SetPixels chunks≤65536 and a bounded Batch support model-sized cels. Failures discard preview and surface a recoverable drawing error without changing committed data/history. No measured maximum-size throughput claim.

## Shared interface (Task1 owns `tools/types.ts`)

```ts
type ToolName = "pan"|"pencil"|"eraser"|"line"|"rectangle"|"ellipse"|"fill"|"picker"|"gradient";
type ToolSample = {x:number;y:number;button:number;pressure:number;shiftKey:boolean;ctrlKey:boolean;altKey:boolean};
type ToolSettings = {name:ToolName;size:number;shape:"square"|"circle";pixelPerfect:boolean;pressure:boolean;filled:boolean;primary:RGBA;secondary:RGBA};
interface Tool {
 readonly active:boolean; // settings.name !== pan
 readonly drawing:boolean;
 onPointerDown(sample:ToolSample):boolean; // true consumes/captures pointer
 onPointerMove(sample:ToolSample):void;
 onPointerUp(sample:ToolSample):void;
 onKey(key:string):boolean;
 drawOverlay():RasterImage|null;
 cancel():void;
}
function createDrawingTool(options:{project:Project;target:CelTarget;getSettings:()=>ToolSettings;commit:(command:CommandData,label:string)=>void;pick:(color:RGBA,secondary:boolean)=>void;error:(message:string)=>void}):Tool;
```

## Task1 — deterministic tool engine

Files: create `apps/web/src/tools/{types,drawing,drawing.test}.ts` (private geometry helpers if needed). Own only this folder.

- [x] Write/run failing tests: literal gap-free sparse diagonal; all shape directions/degenerates/Shift/Ctrl against core; pixel-perfect orthogonal corner; brush shape/size/pressure opt-in; fill/gradient; secondary/alt-picker; clipped/offset/indexed targets; preview leaves project/history unchanged; pointer-up once commits, cancellation/no-op none; invalid/work bounds and locks preserve state.
- [x] Implement shared API by reusing raster `line`, `polyline`, `pixelPerfect`, `rectangle`, `ellipse`, `floodFill`, `gradientFill` on standalone buffers; SetPixels diff commands for both preview clone and live commit callback. Match true live output to preview through core commands/renderFrames. Pick visible composite color.
- [x] Focused Vitest/Biome/web typecheck once exports exist; hand off exact behavior and test evidence. No shared App/CanvasView/config edits.

## Task2 — native canvas input and isolated preview display

Files: modify `apps/web/src/canvas/CanvasView.tsx`, `renderer.ts`; add focused canvas input/lifecycle tests. Own canvas folder only; preserve all P9 tests.

- [x] Add optional `tool?:Tool|null` CanvasView prop; import shared types. Extend renderer with `setPreview(image:RasterImage|null)` and prefer preview source for sprite painting, retaining original source geometry; clear/dispose preview correctly. Existing painter fake/lifecycle mocks must remain compatible or be extended.
- [x] Add native mapped/coalesced pointer routing, right-button context suppression only for drawing, Space down/up, pan precedence and two-touch transition, cancellation and tool identity updates. Keep source hover/status exact. Call drawOverlay once per scheduled paint; update preview only by returned image identity. Same-size image updates preserve view.
- [x] Test coalesced ordering/endpoint, capture cleanup, preview refresh/cancel, same-size image camera preservation, unchanged P9 lifecycle/allocation behavior. Main owns actual browser interaction acceptance. No App/tools/config edits.

## Task3 — main integration and browser acceptance

Files: core package exports only, web/Vitest aliases; App/ToolControls/icons/CSS; drawing e2e fixture/specs, main boot; docs/Brain.

- [x] Add public imports and controls: selectable named tool buttons, brush size/shape, pixel-perfect/pressure/filled toggles, exact primary/secondary colors and swatches. Core History instance tied to owned project; commit/undo/redo increment a revision consumed by composite memo. Visible Undo/Redo and Ctrl+Z/Ctrl+Shift+Z/Ctrl+Y (Meta equivalents) work outside editable fields; cancel pending gesture before history. Show drawing errors accessibly.
- [x] Expose e2e-only blank16×16fixture through existing mode gate. Browser tests inspect actual canvas pixels/hover, never test-only mutation: fast diagonal/no gaps; all shape core goldens, reverse/Shift/Ctrl; preview canceled vs pointer-up; secondary/picker; fill/gradient/eraser; one gesture one undo/redo; coalesced/pressure/pan/cancel cases; DPR and camera preservation.
- [x] Local focused UI catalog query; inspect actual desktop/narrow renders, keyboard controls, form shortcuts, errors/overflow. Preserve source fixture gate and exact P9 screenshot suite.
- [x] Run lint/native typecheck/all unit tests/build/frozen install/full e2e. Independent bounded final source review and docs audit; fix reproduced findings, update canonical/Brain memory. Stage/review/commit/publish under standing authorization; verify exactGit/GitHubSHA/clean tree. Stop beforeP11.

## Review focus

1. Captured pointer-up bubbling/lostcapture must never double commit or leave preview visible.
2. Same-size preview/commit updates cannot reset exact camera or make hover read preview bytes.
3. Linked/locked/offset/indexed cels retain command invariants and errors are atomic.
4. Sparse/coalesced reverse strokes, modifier changes and pressure quantization preserve deterministic integer goldens.
5. Forms/Space/right-click/touch navigation remain usable at375px and fractionalDPR; physical hardware stays explicitly unverified.

## Execution ledger

- Complete/published: code `072fe0ea55161fb84a2def5f292129d106c9b71e` matches local Git, remote main and GitHub's Git-ref API, with a clean publication boundary. All five review repairs are implemented and accepted, including KI-024's combined Shift/pressure release case. Fresh 1266 unit tests/47 files, 41 Chromium tests, lint on 154 files, native root/all-package typechecks, five builds, frozen ignore-scripts installation and built public imports pass. Documentation audit had already accepted 32 files; 29 hashes remained identical and the three source/test differences are covered by final pressure-repair acceptance and the full browser suite. Independent final reviewer passes 136 focused tests and exact source/built-core probes, with no material finding. All 33 published candidate hashes match; parent status-only publication notes retain the source boundary. Stop before P11. Entries below are historical checkpoints.
- Task1/2 are complete;51tool tests/133canvas tests and1172workspace tests pass. Main integrated native controls/history/public subpaths and all16drawing browser cases; full35browser tests, lint154, native typechecks, five builds and frozen install pass. Actual desktop/narrow screenshots inspected.
- Worker observed/fixed exact65,536sample release failure. Main found Pan+Alt guard rejection; both button regressions observed fail then pass after bounded repair, including actual browser Pan+Alt. Existing resize test race directly reproduced at stale142zoom and repaired by awaiting16paint. One concurrent-load Batch test timeout is now scoped30seconds; isolated fullsuite passes and final timeout-only verification remains.
- Final independent source review is active; docs audit, canonical/private closeout and reviewed publication remain. P11 remains gated. No new dependency or headless algorithm change.
- Final review reproduced four input defects (KI-020–023); all repairs are implemented and observed regressions pass. Fresh1199unit/47files and40browser tests pass, plus lint154/native typechecks/fivebuilds/frozeninstall/publicimports/coreboundary220/120. Both implementers are finished; bounded source rereview and documentation delta acceptance are pending. Initial docs-audit corrections are applied.

Related: [[HANDOFF]], [[TASKS]], [[DECISIONS]], [[TESTING]].
