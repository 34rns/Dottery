---
name: dottery-p14-tilemap-import
description: Authorized P14 implementation and verification plan
tags: [dottery, plan, tilemap, import]
updated: 2026-12-07
---
# P14 tilemaps and sprite-sheet import implementation plan

> **For agentic workers:** Use executing-plans or subagent-driven-development for the bounded tasks below. Only P14 is authorized; stop before P15.

**Goal:** Paint reusable tiles, edit all instances together, export tile data, and import sliced PNG sheets through shared History.

**Architecture:** Add optional per-sprite tilemap payloads referencing tilemap layers. Keep image cels and old snapshots compatible. Pure headless tile helpers handle exact transforms, deduplication and export; validated structural commands own every edit. Web reuses native panels, dialogs, the Tool interface and existing PNG/slice/import APIs.

**Tech stack:** Existing strict TypeScript, Zod, React, Canvas 2D, codecs, Vitest and Playwright; no new dependency.

**Spec:** [[PROMPT_PACK]] P14 and D-043 in [[DECISIONS]].

## Global constraints

- Integer persisted geometry, exact nearest-neighbor pixels and owned buffers. Preserve indexed palette indices and hidden RGBA bytes.
- All document edits use core commands/History, including tile edits, stamps and imports. Validate before live writes; enforce both-endpoint locks.
- Static tilemap grids render on every animation frame. Rotation is clockwise 90 degrees; only square tiles permit it. Transform order is clockwise rotation, then horizontal/vertical flips.
- Existing documents omit optional tilemaps. New payloads round-trip through snapshots/native files, clone, structural history and compositing.
- Retain the charcoal editor tokens, native keyboard controls, focus/escape behavior and current responsive layout. No decorative motion on repeated editor actions.
- Reuse existing sliceImage modes: exact cell grid, rows/columns, alpha-connected auto detection. Invalid/empty slices cannot commit. Pause playback before opening the import dialog; stale async input cannot edit another target.

## Review focus

1. Tile edits update all transformed instances and previews without mutating caller-owned bytes.
2. Undo/redo, layer duplication/removal, palette/color conversion and canvas operations preserve tile data or reject explicitly before mutation.
3. Locked layer/group and raw replay cannot bypass tile protection.
4. Exports encode all eight square orientations correctly in Tiled GIDs; CSV/plain JSON preserve transform flags and use zero for empty cells.
5. Import cancel, stale file reads, invalid slice sizes and absent image targets leave the document/history intact.

## Task 1: Headless tilemaps

**Files:** core model schemas/clone/serialization, commands registry/schemas/patch, structure/color/compositor integration, native format and new `packages/core/src/tilemap/` helpers/tests. Parent owns public package/config aliases.

**Interfaces:** `Sprite.tilemaps?: Tilemap[]`; `Tilemap {layerId,tileWidth,tileHeight,columns,rows,tiles:PixelBuffer[],cells:(TileRef|null)[]}`; `TileRef {tileIndex,flipX,flipY,rotate90}`. New `SetTilemap {spriteId,map:SerializedTilemap}`, `StampTiles {spriteId,layerId,cells:{x,y,ref:TileRef|null}[]}`, `SetTile {spriteId,layerId,tileIndex,buffer:SerializedBuffer}` commands.

- [x] Write/run failing pixel goldens for transformed dedupe, compositor propagation, history, validation/locks and persisted round-trips.
- [x] Implement `deduplicateTiles(buffer,tileWidth,tileHeight,layerId):Tilemap`, `serializeTilemap(map)`, `renderTilemap(map,palette):RgbaBuffer`, `renderTileset(map,palette):RgbaBuffer`, `exportTilemap(map,format:'json'|'csv'|'tiled',imageName?):string`. Stable row-major first representative; verify hash matches by exact bytes.
- [x] Integrate commands and all affected existing structural/color/native paths. Reject unsupported operations explicitly, preserving atomicity; do not silently discard tile content.
- [x] Run focused tests/typecheck, then return exact APIs, changed files and evidence. No commit/publication by worker.

## Task 2: Sprite-sheet import

**Files:** new `apps/web/src/import/` dialog/helpers/tests only; parent owns App/styles/browser integration.

**Interfaces:** `SpriteSheetImport({project,spriteId,layerId,revision,onCommand,onActivate,onClose})`; onCommand receives one CommandData and label; onActivate receives CelTarget. Frames append to explicit existing image layer; separate sprites use AddSprite/Batch with owned RGBA buffers and selected shared palette.

- [x] Write/run failing tests against literal slice pixels and real History, covering frames/separate sprites, durations, cancel/invalid/stale/locked inputs.
- [x] Build native modal with bounded PNG file selection, slicing mode/options, actual image and grid overlay, slice count/dimensions and duration. Use existing PNG/slicing helpers and atomic commands.
- [x] Restore focus, handle Escape and errors/loading; guard async file reads and any changed project/target/revision. Support narrow viewport without clipping controls.
- [x] Run focused tests/typecheck and return exact integration API/evidence. No App/style/config edits and no worker commit.

## Task 3: Tileset UI and integration

**Files:** new `apps/web/src/tilemap/` panel/stamp tool/tests; App/styles/layer selection; core package exports plus Vite/Vitest/TS aliases; browser tests.

- [x] Write/run failing tests for command-backed tile creation/edit/stamp, isolated previews, cancellation, right-button erase, gap-free drag and one Undo per stroke.
- [x] Add Tileset dock with tile dimensions, create blank/from drawn image (dedupe), selectable thumbnails/flip/rotation, explicit tile pixel edit controls and tileset PNG/map downloads. Provide numeric cell stamp controls as a keyboard alternative.
- [x] Wire stamp Tool to exact canvas; tile targets remain distinct from image selection, playback pauses before dialogs/edits, missing explicit targets never fall back. Integrate import in File and add a sprite selector for imported sprites.
- [x] Run actual browser workflows for stamping/shared edits/undo/export, import modes/durations/grid/cancel/errors and preserved drawing/animation. Inspect desktop and375px renders and console.

## Task 4: Verification and closeout

- [x] Run `pnpm lint`, native `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm --filter @dottery/web test:e2e`; frozen install/built public imports and docs/parity/prompt/path checks.
- [x] Bounded independent source review, reproduce/fix material findings and rerun affected/full checks. Record evidence and limitations accurately.
- [x] Update canonical handoff/tasks/log/testing/architecture/conventions and private Brain status/handoff. Review staged task files, commit/push under existing authorization, verify remote SHA and clean tree. Stop before P15.

Related: [[HANDOFF]], [[TASKS]], [[DECISIONS]], [[TESTING]].
