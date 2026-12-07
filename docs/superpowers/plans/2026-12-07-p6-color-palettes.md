---
name: dottery-p6-plan
description: P6 color math, palette exchange, indexed conversion and command implementation ledger
tags: [dottery, plan, p6]
updated: 2026-12-07
---
# P6 Color and Palettes Implementation Plan

**Goal:** Complete PROMPT 6 after P5 closeout, then stop before P7.

**Architecture:** Pure owned color/palette/image helpers live behind local `color`, `palette`, and `image` barrels. Serializable P6 commands stage those helpers in the existing atomic command engine; structural palette/mode changes use existing version-1 value patches and history. No UI, transport, model-schema or package-root API changes.

**Tech stack:** Existing TypeScript/Zod/Vitest; pin `fast-png` 8.0.0 for free, pure JavaScript PNG palette-strip encoding/decoding, with header/size validation before decode. No Node or DOM globals in production core.

**Spec:** [[PROMPT_PACK]] lines 168–182. User explicitly authorized finishing P5 then P6 on 2026-12-07. Routine interface and algorithm choices below are agent decisions within that scope.

## Global contracts

- Colors remain byte RGBA. Export `HSV={h,s,v,alpha}`, `HSL={h,s,l,alpha}`, `OKLab={l,a,b,alpha}`; HSV/HSL hue is `[0,360)` and other components are normalized. OKLab lightness/alpha are 0..1 and chroma a/b are -0.5..0.5. Validate finite ranges; inverse OKLab clips final RGB gamut and rounds final byte channels half upward. Distance is deterministic squared Euclidean OKLab plus squared normalized alpha difference; normalize fully transparent RGB for matching. Stable ties choose the first palette index. Strip optional palette-entry names before passing colors to strict RGBA schemas.
- `color/index.ts`: `rgbaToHex`, `hexToRgba`, `rgbaToHsv`, `hsvToRgba`, `rgbaToHsl`, `hslToRgba`, `rgbaToOklab`, `oklabToRgba`, `colorDistance`. Export explicit conversion types. Hex accepts optional `#` and 3/4/6/8 digits; output canonical `#rrggbbaa`.
- `palette/index.ts`: `findNearestColor(palette:Palette,color:RGBA):number`; `editPalette(palette,operation):{palette:Palette,remap:number[]}`; `validatePaletteOperation(input:unknown):PaletteOperation`; `generateRamp(base:RGBA,count:number,options?:RampOptions):RGBA[]`; `importPalette(input:string|Uint8Array,format,id,name):Palette`; `exportPalette(palette,format):string|Uint8Array`; `starterPalettes():Palette[]` returns five original, independently owned sets with transparent entry zero. Export `RampOptions={shadowHue?:number,highlightHue?:number,hueShift?:number,minLightness?:number,maxLightness?:number}`: endpoint hues 0..360 exclusive, strength 0..1 default .25, lightness endpoints 0..1 default .1/.95 in ascending order; count one returns the base. Other counts span dark to light, shifting toward cool 240-degree shadows and warm 50-degree highlights by default. Parsers validate and own operation objects.
- `PaletteOperation` is a strict discriminated union: `add {color}`, `remove {index}`, `reorder {order:number[]}`, `rename {index,name}`, `set {index,color}`, `merge`, `sort {by:'hue'|'lightness'}`. Preserve palette ID/name; old-index-to-new-index remap is complete. Removing the last entry rejects; removed colors map to nearest remaining color. Merge uses exact RGBA, retains first labels. Sort is stable and keeps entry zero fixed. Reordering uses an exact permutation. Do not silently change referenced indexed transparency.
- Palette formats are `hex|gpl|pal|png|json`. PNG is one pixel per color in a horizontal or vertical strip of 1..256 colors, validated before decoder allocation; export horizontal RGBA8. Bound input to 64 KiB and total compressed image data to 8192 bytes; reject duplicate headers, animation, and compressed ancillary chunks before `fast-png` decode, whose inflater does not enforce header-sized output. Validate chunk bounds/order and CRC. Text import bounds bytes/lines/counts/channels and handles comments/newlines. Preserve alpha in JSON/PNG/hex; document the RGB-only GPL/JASC boundary. JSON is a strict versioned palette payload; no file-system I/O. Five sets are authored here, without downloaded palette assets.
- `image/index.ts`: `rgbaToIndexed(buffer:RgbaBuffer,palette:Palette,options?:{dither?:boolean}):IndexedBuffer`; `indexedToRgba(buffer:IndexedBuffer,palette:Palette):RgbaBuffer`; `remapIndexed(buffer:IndexedBuffer,map:readonly number[]):IndexedBuffer`; `extractPalette(buffer:RgbaBuffer,maxColors?:number):RGBA[]`; `quantize(buffer:RgbaBuffer,count:number,options?:{dither?:boolean}):{buffer:IndexedBuffer,colors:RGBA[]}`; `adjustBuffer(buffer:RgbaBuffer,operation:AdjustmentOperation):RgbaBuffer`.
- Indexed entry zero is transparent; nontransparent source pixels must map to nonzero nontransparent entries, with deterministic lower-index ties. Transparent source pixels become zero. Conversion quantizes alpha/RGB to palette entries, intentionally losing unmatched colors and hidden transparent RGB. Decode validates every index before allocation/output. Inputs and palettes remain unchanged.
- Quantize/extract reserve transparent zero within the 1..256 count, reject a visible image with count one. Weighted median cut in OKLab has deterministic channel/box/sample tie ordering and byte output representatives; optional deterministic Floyd–Steinberg error diffusion. Extraction retains exact first-seen colors if they fit, otherwise quantizes. No random seeds or external services.
- `AdjustmentOperation`: `hsb {hue:number,saturation:number,brightness:number}` (degree shift -360..360 and additive saturation/brightness deltas -1..1); `invert`; `outline {placement:'inner'|'outer'|'both',neighbors:4|8,color:RGBA}`; `shadow {color:RGBA,dx?:number,dy?:number}` (one-pixel offsets -1..1, default 1,1, reject both zero); `cleanup {neighbors:4|8}` (remove visible pixels without visible neighbors). Export owned strict `validateAdjustmentOperation(input:unknown):AdjustmentOperation`. Operate on immutable source and return an owned fixed-size copy. Preserve transparent pixels for color adjustments; effects clip at buffer bounds. Command adapters handle indexed expansion/remapping.

## File ownership and interfaces

### Task 1 — color and palette helpers

Create `packages/core/src/color/**` and `palette/**` including co-located tests. Own only those directories. Consume P2 RGBA/Palette schemas and buffer validation; produce all color/palette interfaces above. Dependency manifest/lockfile installation belongs to main.

- [x] Write failing tests for published OKLab primaries, byte/hex and HSV/HSL round trips, alpha and nearest ties; palette remaps, labels, stable sorting, ramp hue shifts, five owned sets, every format and malformed/oversized inputs.
- [x] Run focused Vitest to observe missing features, implement the interfaces, and obtain green hex/ASCII fixtures. Test the RGB-only format boundary explicitly.
- [x] Run scoped lint/typecheck and report actual APIs, rounding, parsing limits, observed RED/GREEN and limitations. No commits/publication by workers.

### Task 2 — indexed image algorithms

Create `packages/core/src/image/**` and tests; own only that directory. Consume Task 1's color math and nearest lookup. Produce the image interfaces above.

- [x] Write failing tests for exact indexed round trips, transparency, invalid indices/palettes/remaps, deterministic quantization/dither, extraction, and ASCII adjustment outputs for every placement/neighborhood mode.
- [x] Implement owned outputs with strict validation, bounded work, deterministic ties/rounding, and no document mutation path.
- [x] Verify source bytes unchanged, requested palette count includes zero, no new indices from dithering, and immutable-source effect behavior. Report focused checks and actual limits.

### Task 3 — document commands

Modify `commands/{schemas,registry,patch,history}.ts`, add `commands/color.ts` and tests; own only `commands/**` after P5 is committed. Consume pure helper interfaces above. Add:

- `EditPalette {paletteId,operation:PaletteOperation}`: apply pure remap to every indexed sprite referencing the palette; palette updates immediately affect all referencing pixels. Enforce transparent zero and locks of affected indexed content, including linked/group locks and hidden layers. Automatic matching of used positive-alpha colors must choose nonzero positive-alpha entries and reject if none exist; never silently erase pixels. Pure palette-only helpers may still return a valid one-entry palette when no indexed document references it.
- `SetPalette {paletteId,colors:PaletteColor[],name?,remap?:number[]}`: validated replacement/import/ramp/extraction commit path. Explicit remap applies to all referencing indexed sprites; otherwise preserve indices and reject invalid resulting graphs. Every explicit indexed map is complete/in range with `map[0]===0`; an explicit nonzero-to-zero map may intentionally erase pixels. Automatic maps preserve visible colors as above.
- `ConvertColorMode {spriteId,colorMode:'rgba'|'indexed',paletteId?,dither?}`: convert every owned cel once, restore linked sharing, use requested palette for indexing and current palette for RGBA expansion. Reject affected locks; preserve offsets/dimensions/timestamps/IDs.
- `RemapPalette {spriteId,paletteId,map?:number[]}`: indexed only, map current palette to selected palette using explicit complete map or deterministic nearest matching; preserve index zero.
- `ReplaceColor {target,from:PixelColor,to:PixelColor,selection?:SerializedSelection}`: exact global addressed-cel replacement or sprite-space selection filter, existing shared-owner and lock rules.
- `AdjustColors {target,operation:AdjustmentOperation,selection?:SerializedSelection}`: apply copy effect, optional destination mask, exact RGBA or palette-expanded/remapped indexed output, existing target/lock rules.

- [x] Add strict JSON schemas, exhaustive registry fixtures, failing command/hash/replay/history/transaction and late-Batch atomicity tests before implementation.
- [x] Stage all commands on the working clone; whenever a structural P6 command occurs, emit a single before/after root value patch for the complete Batch. Extend `applyPatch` structural lock validation at both endpoints to compare palette-resolved indexed colors in addition to cel bytes, protecting raw replay/undo as well as commands. Plain P4/P5 pixel commands retain their patch/identity contracts. Structural commands may replace nested identities as already documented.
- [x] Extend history transactions: retain pixel-only combination, but promote any transaction containing structural changes to one net before/after root value patch, deriving the original snapshot by inverting its pending patch. Verify mixed ordering, net-empty commits preserving redo, rollback, and old-value conflicts. Existing pixel-only `combinePatches` deliberately rejects values and cannot be reused for mixed transactions unchanged.
- [x] Test shared palettes across sprites, locked recoloring without byte changes, selected offset links, malformed remaps, mode conversion sharing, patch old-value conflicts, exact undo/redo, and mixed draw/color Batch rollback. Report actual signatures and validation rules.

## Review focus

1. Palette edits must never silently reinterpret existing indices when colors are reordered/removed; transparent zero and all shared palette users remain valid.
2. Palette-only recoloring can change locked visible content without changing cel bytes; test and reject that bypass, including groups/links.
3. Conversion of linked cels must preserve sharing/offsets and stage complete changes before committing; mixed Batch failures leave bytes, metadata and history unchanged.
4. Tiny/transparent/partial-alpha images, single-color budgets, exact ties, and dithering boundaries must stay deterministic and respect requested count.
5. Imported counts, PNG headers/chunks and mutable returned arrays must not permit excessive allocation, corrupt documents, or alias caller input.

## Task 4 — main verification and closeout

- [x] Main inspects actual diff/APIs; runs `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, production ES-only/no-test boundary and docs integrity checks.
- [x] Independently check built color values, file fixtures, palette/index remaps, snapshot hashes, JSON replay and exact undo/redo; run a fresh bounded whole-P6 review and fix material findings with regressions.
- [x] Record actual contracts/dependency choice in [[DECISIONS]], [[ARCHITECTURE]], [[CONVENTIONS]], [[TESTING]], README and project memory. Tick only verified work; update private Brain.
- [x] Review/stage/commit only P6 files; publish reviewed result under standing authorization, verify exact remote SHA and clean tree, update canonical/private handoffs, stop before P7.

## Execution ledger

- Start: published P5 `1b43094`, fresh 342 tests in 19 files; task branch `p6/color-palettes`.
- Builder check resolved: palette-only edits require resolved-color lock checks in raw structural replay; mixed history transactions need root-patch promotion; automatic visible remaps cannot erase into zero; exact validator/types and bounded PNG strips are shared contracts above.
- Dependency: main installed exact `fast-png` 8.0.0. Three bounded workers own disjoint color/palette, image, and commands directories. Main owns docs, independent checks, review and publication; workers do not commit/publish or advance to P7.
- Tasks 1–3 complete: focused reports record actual test-first stages, interfaces and limits. Main's fresh integrated checks pass 524 tests in 25 files, lint (92 files), all typechecks and all five builds.
- Main independent built probes pass 2,259 color/command checks, 80 all-filter PNG strips plus CRCs/86 truncations, standard text fixtures/five owned starter sets, 640 nearest/dither/count cases and 6,144 exhaustive 3×3 effect cases. ES-only production boundary and docs integrity pass. Whole-P6 review and publication closeout remain pending.
- Final review found incomplete/extra inflated PNG layouts accepted by the codec and a false lock rejection for transparent zero's hidden RGB. Main reproduced 30 PNG and five command/root/field/history regressions RED, fixed both root causes, and verified GREEN. Promote existing fflate 0.8.3 to a direct pin for exact filtered-length validation (D-028); canonical zero expansion governs both command and replay lock comparisons. No finding remains open or deferred.
- Final main checks pass 559 tests/25 files, lint92, full typecheck, all five builds and frozen install. Rebuilt independent probes pass 2,261 color/command checks (fixed timestamp digest in [[TESTING]]), 80 PNG strips/86 truncations/30 malformed layouts, text fixtures, 640 indexed/dither/count cases, 6,144 effects and unchanged ES-only boundary. Reviewed commit/publication closeout is next, then stop before P7.
- Published reviewed code `fda3b45ea3557465585b121ea254f900fd80acfa` after fast-forward into `main`; integrated tests pass 559/559. Local Git, remote Git and GitHub API match exactly, with a clean code publication boundary. Canonical/private memory records completion; P7 remains gated and unstarted.

Related: [[HANDOFF]], [[TASKS]], [[PROMPT_PACK]], [[TESTING]].
