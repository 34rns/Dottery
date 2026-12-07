---
name: dottery-p7-plan
description: P7 structural commands, isolated-group compositor and pure playback implementation ledger
tags: [dottery, plan, p7]
updated: 2026-12-07
---
# P7 Structure and Compositor Implementation Plan

**Goal:** Complete P7 only, then stop before P8.

**Architecture:** Reuse version-1 root snapshot patches for all structure commands and existing sparse pixel patches/history. Add headless `structure`, `compositor`, and `timeline` local barrels, with immutable render/timing outputs and internal command-stage structural helpers. Keep model/snapshot/package-root/dependencies/UI contracts unchanged.

**Tech stack:** Existing strict TypeScript, Zod, Vitest and integer raster blend/transform helpers; no dependency installation.

**Spec:** [[PROMPT_PACK]] lines 185–194. User explicitly said “next prompt” after published P6 on 2026-12-07, authorizing P7 completion and standing reviewed publication. Routine choices below are implementation decisions within that existing spec.

## Global contracts

- Baseline public `fefbbcf`, clean tree, fresh 559 tests/25 files. Work on `p7/structure-compositor`; P8 remains gated. All document edits use commands; preserve timestamps/IDs except explicit caller-supplied new IDs. No random IDs inside commands.
- Layers are stored bottom-to-top. Siblings follow their relative array order; parentId defines the tree even if descendants are not contiguous. Groups are isolated: composite children onto transparent RGBA then apply group opacity/blend once to its sibling backdrop. Hidden groups skip all descendants. Metadata-only tilemap layers have no renderable content yet.
- Compositor always returns owned sprite-sized RGBA. Indexed input requires matching palette via options; zero resolves transparent black. Use P3 straight-alpha blend math and exact final byte rounding. Integer offsets clip at sprite bounds. No environment timers/DOM.
- `compositor/index.ts` exports `composite(sprite:Sprite,frameIndex:number,options?:CompositeOptions):RgbaBuffer`, `compositeLayers(sprite,frameIndex,layerIds:readonly string[],options?:{palette?:Palette}):RgbaBuffer`, `Compositor` with `composite(...)`, `clear()`, and `cacheBytes` getter. CompositeOptions = `{palette?:Palette,onionSkin?:{previous:number,next:number,opacity:number,previousTint:RGBA,nextTint:RGBA}}`. Counts 0..32, opacity byte. Draw ghosts far-to-near, previous then next at equal distance, with no wrapping, behind current frame. Replace ghost RGB with tint RGB; multiply ghost alpha by tint alpha and opacity with half-up rounding. Do not tint current frame.
- `compositeLayers` renders only supplied sibling roots and their descendants in sibling array order, ignoring their external ancestors; require roots share one parent, no duplicates or ancestor overlap. Intended for merge-down isolated pair. Invisible roots still skip.
- `compositor/versions.ts` exports `getLayerVersion(sprite:Sprite,layerId:string):number` and `touchLayer(sprite,layerId):void`; WeakMap runtime counters only. Pixel patch commit calls touchLayer for every cel layer sharing edited bytes. Structural commits replace nested sprite identities, so caches cannot reuse old entries. Direct standalone mutations require explicit touchLayer (or a new sprite object/clear); no persisted version fields. Palette/metadata cache keys also include their current values.
- Cache per layer/frame uses version counters, exact dimensions/offset/visibility/opacity/blend/palette inputs and descendant signatures. Bounded LRU/FIFO storage at most 64 MiB, include final owned cached RGBA bytes. Caller mutation cannot corrupt cache. Render preflight bounds depth128/layers4096/conservative pixel visits16,777,216 and live render scratch64MiB, rejecting before document commit where used. Counters/cache limits are work guards, not performance claims.
- Structure helpers mutate only an isolated working clone supplied by command engine. Export strict `structureParamSchemas`, derived `StructureCommandData` union, and `applyStructureCommand(project:Project,command:StructureCommandData):void` behind `structure/index.ts`; consumers must never apply directly to live documents. C imports the schemas into command parsing and dispatches before target resolution.
- Removal of an owner promotes the first surviving linked cel (sprite cel order) to owner and retargets other surviving links, preserving bytes/offsets. Duplicates own copied data; internal links remap to duplicated owners; links to owners outside the duplicated selection materialize into owned data. No link chains. New layer IDs must be globally unique.
- SetCel replacing an owner rebinds its dependents to the replacement buffer, retaining their individual offsets; replacing a link detaches only that addressed cel. LinkCel replacing an owner promotes/retargets surviving old dependents before canonicalizing its new source. MergeDown preserves outside linked survivors' old content by promoting/materializing before deleting/replacing pair owners. Protected survivor endpoint/link changes reject through raw locks. These explicit contracts resolve the builder check.
- Frame operations maintain dense indices and remap cels/links/tags atomically. Tags track surviving frame membership through structural movement; take min/max mapped members when discontinuous, remove empty tags. Insertions inside a tag extend it; insertion at its start belongs to the tag, insertion immediately after end does not. DuplicateFrame treats insertion the same way. Cannot delete final frame/layer. Locked endpoint cels remain protected by existing raw patch checks, including reindexing/offset edits; unlock first when needed.
- ResizeCanvas changes sprite dimensions and cel offsets by nine-position anchor (left/center/right × top/center/bottom); odd delta centers use floor(delta/2). Preserve off-canvas source data. TrimSprite uses union of positive rendered alpha over all frames, shifts offsets to content origin, empty result 1×1 at origin. ScaleSprite factor1..2048 nearest integer replication: bytes/dimensions once per owner, independent x/y offsets on every cel including links, then restore buffer sharing; reject dimensions outside1..2048/work limits. Exact bytes stay exact.
- MergeDown takes an image layer and immediately lower image sibling, renders isolated pair for every frame, removes upper, retains lower ID/name/parent and sets visible=true,opacity255,blend normal; indexed sprites map RGBA back through current palette. Other backdrop-dependent blend interactions are intentionally baked in isolation, like the pair preview; no promise of preserving arbitrary external blend context. Flatten renders visible full sprite every frame, creates one caller-ID image layer normal/full-opacity at0,0; indexed output remaps current palette. Locked data cannot be deleted/replaced via either path.

## Exact structure command params

All types strict and JSON-safe; sprite-scoped params include `spriteId` unless `target` supplies it. Layer/Tag are existing model records; SerializedBuffer/CelTarget use existing command shapes without circular imports (schema can be shared/repeated minimally in structure schema).

| Type | Params besides spriteId |
| --- | --- |
| AddLayer | `layer:Layer,index?:number` (absolute insertion, default end) |
| RemoveLayer | `layerId` (remove subtree) |
| DuplicateLayer | `layerId,ids:{sourceId:string,id:string}[],name?:string` (exact subtree ID map) |
| RenameLayer | `layerId,name` |
| ReorderLayer | `layerId,index,parentId?:string|null` (absolute final array index; absent keeps parent, null unparents) |
| SetLayerProperties | `layerId,visible?,locked?,opacity?,blendMode?` |
| AddFrame | `index?:number,durationMs?:number` (default append/100ms) |
| RemoveFrame | `frameIndex` |
| DuplicateFrame | `frameIndex,index?:number` (default after source; owned copy with internal sharing) |
| MoveFrame | `from:number,to:number` (final index) |
| SetFrameDuration | `frameIndex,durationMs` |
| CreateTag | `tag:Tag` |
| EditTag | `name,tag:Tag` (can rename; require unique resulting name) |
| DeleteTag | `name` |
| SetCel | `target,buffer:SerializedBuffer,x?,y?` (create/replace owner; missing offset0, existing offset retained) |
| DeleteCel | `target` |
| LinkCel | `target,source:{layerId,frameIndex},x?,y?` (canonicalize linked source; missing target defaults source offset) |
| UnlinkCel | `target` (link becomes independent owned copy; owner no-op) |
| MoveCel | `target,x,y` (addressed cel only) |
| MergeDown | `layerId` |
| Flatten | `layerId:string,name?:string` (new globally unique output ID) |
| TrimSprite | none |
| ResizeCanvas | `width,height,anchor:'top-left'|'top'|'top-right'|'left'|'center'|'right'|'bottom-left'|'bottom'|'bottom-right'` |
| ScaleSprite | `factor` |

## Tasks and ownership

### Task 1 — compositor and runtime revisions

Worker A owns only new `packages/core/src/compositor/**`. Consumes model/raster/image helpers; produces exact compositor/versions contracts above. Write failing ASCII/hex goldens before implementation for order, offsets, indexed alpha, all blend modes, isolated nested groups/opacity, hidden parents, onion ordering/tint, missing frames, strict malformed options and bounded work. Cache tests prove actual hits, edits/linked edits/metadata/palette invalidation, output ownership, eviction/clear; no cache from timing assumptions. Run focused tests/lint/typecheck and report actual RED/GREEN/limits.

- [x] Implement/test compositor, onions, cache and counters; report scoped results without commits. Scoped fresh-context review is pending.

### Task 2 — structural stage helpers

Worker B owns only new `packages/core/src/structure/**`, consuming Task1 composite/compositeLayers and existing image/transform/model. Produce exact24 strict command schemas, union and stage dispatcher above. Split schema/layer/frame/cel/canvas modules to keep responsibilities readable. Test pure stage helper outputs on clones, real graph validity/link promotion/dense reindex/tag membership/ID uniqueness, copy ownership, integer offsets and RGBA/indexed scaling/resize/trim/merge/flatten, all modes/tiny/empty cases, invalid input leaves caller document unchanged through eventual commands. Focused tests first, record RED/GREEN. These helpers are internal staging and not an alternative live edit API.

- [x] Implement/test all stage helpers; report exact limits, render-bake behavior and scoped checks without commits.

### Task 3 — command/history/cache integration

Worker C owns only `packages/core/src/commands/**`. Import `structureParamSchemas` and `StructureCommandData` from structure; spread into paramSchemas, export/narrow StructuralCommandData so existing drawing/color unions remain exact. Dispatch applyStructureCommand before target resolution and mark structural=true; Batch stays one net root patch. Reuse P6 rootPatch and mixed history. Update exhaustive registry tests meaningfully for all39 factories. Pixel patch commits call touchLayer for all linked-sharing cel layers after committed writes. Structural identities naturally invalidate cache; verify undo/redo and mixed rollback with Compositor. Preserve all raw palette/byte locks and pixel-only identity guarantees; do not weaken locks to make reindexing tests pass. Add observed failing tests for every new command JSON replay/inversion/undo, links/groups/hidden locked owners, late mixed failures, new-ID duplicates, history transaction/redo conflicts. Scoped checks/report only, no commits.

- [x] Integrate/test24commands and invalidation; report actual results.

### Task 4 — main pure timeline

Main owns only new `packages/core/src/timeline/**` and docs/probes/review/closeout. Export `frameAtTime(frames:readonly Frame[],timeMs:number,tag?:Tag):number` and `playbackState(...):{frameIndex:number,finished:boolean,cycle:number}`, `playbackDuration(frames,tag?):number` (Infinity when repeat0). Validate dense frame indices/durations, finite nonnegative time and in-range tag. Forward normal order; reverse reversed order; pingpong omits duplicated turning endpoints (`0,1,2,1`), singleton stays one. Each visited frame uses its own duration. Repeat is total cycles,0infinite; finite end holds final visited frame,finished=true. Exact boundary advances; avoid expansion proportional to repeat/time; reject unsafe accumulated cycle/finite duration. No stateful timers/UI.

- [x] Write literal boundary/unequal-duration/reverse/pingpong/repeat/invalid tests, observe RED, implement pure timing and focused checks.

### Task 5 — review and closeout

- [x] Main inspect actual source/APIs, run root lint/typecheck/tests/build and independent built golden/BigInt compositing, structure replay/undo and timeline references; production/docs/prompt/path scans.
- [x] Fresh bounded whole-P7 reviewer; reproduce and fix material findings with regressions, recheck affected/full suite.
- [x] Record decisions/contracts/results, update task/log/handoff/private Brain, review/stage/commit only P7, publish under standing authorization, verify exact remote SHA/clean tree, stop before P8.

## Review focus

1. Deleting/reordering/duplicating owner cels must not dangle links or corrupt off-canvas offsets; dense frames/tags survive mixed edits and undo.
2. Raw structural replay/undo must retain palette-aware both-endpoint locks; helper APIs cannot create a live mutation bypass in adapters.
3. Group opacity applies once to isolated children; all blend/indexed/tint alpha rounding is deterministic and hidden parents omit descendants.
4. Cache must invalidate linked/group descendants on pixel edits/undo and structural/palette changes without caller-owned cached result aliases.
5. Variable durations, singleton/two-frame pingpong, exact finite-repeat endpoints and large elapsed times must not drift or allocate repeated timelines.

## Execution ledger

- Startup: main `fefbbcf`, clean, 559tests pass. User explicitly advances P7 only. Routine design choices above use existing model/commands; no new deps/UI or P8 work.
- Preflight interfaces: structure consumes compositor's exact isolated-root render API; command integration consumes structure schemas/dispatcher and compositor revision hooks; main timeline is independent. No persisted revision/model change.
- Baseline correction: native `pnpm typecheck` found P6 test-only PNG chunk default inferred `Uint8Array<ArrayBuffer>`, incompatible with the helper's general Uint8Array return. Prior RTK typecheck output hid this diagnostic. Main annotated its parameter `Uint8Array`; direct native full typecheck now passes. No runtime behavior changed. P7 typechecks will use native output.
- Main timeline tests observed missing-module RED then pass31literal timing/boundary/invalid cases; scoped formatting and native full typecheck pass before other implementation starts.
- Builder check incorporated: scale each link's own offset; explicit SetCel/LinkCel owner replacement rules and outside-pair linked-survivor preservation for MergeDown. Cache intrinsic group/leaf images, apply blend/opacity only against the actual backdrop; raw both-endpoint locks remain strict.
- Resume: recovered the named session's actual messages and completed compositor report. Only compositor/timeline were implemented; structure/command workers had never been dispatched. Fresh `pnpm test` passes646 tests/28files. Preserve all existing source and the P6 test annotation correction; do not repeat completed implementation.
- Resumed work split follows Tasks2/3 with disjoint structure/commands ownership. A separate read-only agent reviews compositor/timeline while main owns independent references/docs/closeout. No prompt advancement or dependency/model/UI changes.
- Built compositor passes2520 independent exact-rational references across all seven blends, isolated nested groups, offsets, indexed alpha, onions, output ownership and cache invalidation; SHA-256 `0051274e3480a7ba01c0bb12d51f30dcec3adc3e27aa7d5aa038c5eba9378ef8`. Built timeline passes72763 independently expanded-time comparisons for1..7frames/allsubranges/directions/unequaldurations/repeat0..3. Document/prompt/parity/path/API-boundary checks pass. These are bounded correctness checks, not throughput/heap measurements.
- Scoped render/timing review found no material compositor bug, but reproduced rejected safe large-time results and an unrelated4096-frame timeline cap. Main observed both behavioral regressions RED, removed the cap and uses exact BigInt whole-millisecond quotient/remainder with safe-cycle rejection;32timeline tests, scoped lint and core build pass. D-032 supersedes the stricter elapsed bound; no finding is deferred.
- All feature workers completed; main fresh lint112/native typecheck/793tests34files/all five builds/frozen install pass. Rebuilt independent references pass588structural cases (digest in [[TESTING]]),2520renders and72824timing cases. Whole-P7 fresh review is active. Main's stricter production boundary then observed `structure/test-utils.ts` emitted as production; bounded build-exclusion repair is active. Prior boundary checks excluded test suites but missed test helpers, so their weaker result is not final acceptance.
- Final packaging repair excludes test helpers from production inputs while retaining ordinary test checking; removed only two generated helper outputs. Main rebuilds all targets and passes lint/strict boundary (207 inputs/98 outputs/four package imports). Fresh whole-P7 reviewer reports complete specification compliance, no material findings, 30 independent targeted runtime checks and independently confirms the helper exclusion. No finding remains open/deferred; all agents are finished. Reviewed staging/commit/publication and final memory are next, then stop before P8.
- Reviewed commit `04a3a9ce1121cd43d07cf8dd0ab1d4dac1dc0412` was fast-forwarded into main, retested (793/793) and published. Local/remote/GitHub code refs match exactly and the publication boundary is clean. Canonical/private memory records completion; P8 remains gated and unstarted.

Related: [[HANDOFF]], [[TASKS]], [[PROMPT_PACK]], [[TESTING]], [[DECISIONS]].
