---
name: dottery-testing
description: Honest verification status and the planned pixel and integration test strategy
tags: [dottery, testing, quality]
updated: 2026-12-07
---
# Testing

## P9 verification

Fresh repaired-candidate `pnpm test` passes 1100 tests in 46 files, `pnpm lint` checks 149 files, native root/all-package `pnpm typecheck` passes, and `pnpm build` completes all five builds. Frozen ignore-scripts installation passes. Resumed startup had 1068 passing tests plus one failed App suite because CanvasView had never been implemented; that missing import and the recovered React/TypeScript App-props overload issue are resolved. The resumed closeout freshly reruns all of these checks and the 19-test browser suite on the identical reviewed candidate.

`pnpm --filter @dottery/web test:e2e` passes all 19 real Chromium tests. Eight compare every displayed pixel of an opaque 4×4 fixture against independent literal colors, including complete borders, fractional CSS placement, DPR 1/1.25/1.5/1.75/2/1.1, zoom 1 and zoom 64. Expected scale and centered origin derive independently from measured canvas extents and the literal ruler contract. Eleven navigation/overlay cases cover exact source/alpha hover, rulers/outside positions, wheel/ctrl-wheel anchors and fractional accumulation, space/middle/keyboard/visible pan, blur cleanup, real CDP touch pinch/cancel/new pan, largest integer fit, resize center, guide validation/form keys, skip-link focus, narrow/reduced-motion layout and Help bounds, screen checker cells across zoom/pan, allocation-error recovery, combined DPR/viewport change and exact guide/hover edges. The suite uses the dedicated e2e boot mode and no mutable window test API.

Observed failing regressions precede repairs for exact inverse-camera boundaries and transient backing over-allocation. Tests execute the actual CanvasView effect with recording setters: both 2880×5120 → 5120×2880 and 1024×16384 → 16384×1024 previously exceeded the viewport area cap during width-first assignment; every intermediate size now passes. DPR 1.75's exact inverse reconstruction and sampled 1.1/1.2/2.2 boundaries now round-trip while measurably earlier coordinates retain the preceding cell. KI-014/015 and D-038 record these contracts.

The literal browser oracle reproduced the placement defect at DPR 1.5/2; the fix aligns both CSS and device grids rather than relaxing expected colors or shifting the camera. An isolated native-canvas probe independently compares original and repaired helper geometry over 10 DPR values and 3 sizes: original geometry fails 9/30 screenshots, repaired geometry passes 30/30. The full app then passes all 19 checks. Unsupported scale periods (denominator greater than 64), undersized periods and zero-size deferral have explicit unit coverage. KI-016 documents the recoverable-error limitation.

The first browser runs also exposed test assumptions, corrected without product changes: centering after an intentional resize, missing synthetic wheel client coordinates, and reading a pan dataset before rAF publication. A standalone probe confirms DPR-only CDP emulation emits no resolution/resize event; the passing DPR transition test includes a real viewport change. It does not establish physical display notification behavior. Main observed the narrow Help bound fail at x=-21.796875, fixed its viewport anchoring, then passed the same assertion (KI-017).

Main inspected actual 1280×900 and 375×667 screenshots after repair; no horizontal overflow or page errors. Core's production boundary remains 220 inputs/120 outputs without DOM/Node ambient types, tests or helpers; built imports/formats/CLI shebang checks pass. Other browser engines, physical touch/trackpad/display hardware, unsupported-ratio UX on real hardware and peak process memory remain unverified.

Final independent repair/source review accepts KI-014–016 with no material source findings. It independently passes 92 focused tests, 14,560 camera cases, 52 placement cases, 52 largest-fit cases and synthetic lifecycle recovery/cleanup probes. A separate final documentation audit finds no material inaccuracies or coverage gaps. All 35 candidate SHA-256 values match its reviewed manifest during resumed closeout; subsequent changes only record completion and publication. No review worker remains active.

Reviewed P9 code `74b8543850bee56d7ce0069818cf03347a837488` is published on main, with exact local Git/remote ref/GitHub API equality and a clean publication boundary. P10 is authorized separately; the evidence above establishes P9 only.

## Historical P0 verification

At P0 the repository contained documentation only. Application lint/typecheck/tests/build were **unavailable**, not passing. P1 introduces the tooling; the historical bootstrap checks below do not substitute for current application checks.

P0 acceptance checks cover required file presence, frontmatter, local link targets, D-001 through D-010, all 24 unchecked task rows, identical `AGENTS.md`/`CLAUDE.md`, prompt-pack integrity, absence of application code and secrets, and clean Git whitespace/staging. Review the actual final files before committing.

On 2026-12-06, the external P0 verifier passed all of those document checks (12 docs, 15 project files); the credential/path scan was pattern-based, not an exhaustive security audit. Independent read-only review reported no findings. `git diff --cached --check` passed, and the bootstrap push was verified against the public GitHub branch SHA. See [[SESSION_LOG]] for the exact bootstrap commit.

## P1 verification

Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` from the root using the pinned package manager. Record exact outcomes in [[SESSION_LOG]]. A missing command is a failure or unavailable prerequisite, never a green check.

- `pnpm test`: six tests in six files pass. Five verify each package exposes a semantic version; one server-renders the actual React `App` and checks its PixelForge heading. All six were observed failing for missing exports/heading before implementation, then passing.
- `pnpm lint`: Biome passes without warnings after scoping checks to source/configuration and using its current recommended preset. Markdown/prompt text stays unchanged by formatting.
- `pnpm typecheck`: root tooling plus all five workspaces, including tests/configs, pass strict checks. Production headless configs use ES2022 with no DOM libraries or ambient Node globals.
- `pnpm build`: all five workspaces pass; each headless package emits only `index.js` and `index.d.ts`. Named plain-Node imports of all four built package exports return `0.0.0`.
- `pnpm format` succeeds; `pnpm install --frozen-lockfile` succeeds with the committed dependency resolutions.
- Live browser: the development page at `http://127.0.0.1:5173/` renders a single PixelForge heading with no console errors; its screenshot matches the requested blank-page scaffold.
- Clean-install regression: a staged Git export with no dependencies or build outputs installs from the frozen lockfile and passes lint, typecheck, six tests, and all builds. This caught and verified the D-013 LF policy under Windows `core.autocrlf=true`; see KI-003 in [[KNOWN_ISSUES]].

These are scaffold checks on Windows with Node 26.12.1, not evidence of pixel/editor/daemon/MCP functionality. No persistent Playwright suite or CI is claimed yet; those arrive in their assigned prompts.

## P2 verification

P2 passes 75 tests in eight files. Model tests cover creation/defaults, strict integer/range/graph validation, indexed palettes, link ownership, cloning, distinct typed-array views, and cross-sprite byte aliases. Independent review found shared-memory aliasing could bypass ownership; both new mode-specific rejection tests failed before the fix and passed afterward. Snapshot tests cover exact RGBA/indexed round trips, signed offsets, forward links and sharing, malformed JSON/base64, invalid graphs, wrong lengths, and future schema versions.

`pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm install --frozen-lockfile` pass. A plain Node smoke check imports the built ESM model functions and verifies a pixel-bearing project's snapshot round trip. The production TypeScript file list contains no DOM library, Node ambient types, or test source. This is model/snapshot evidence only; native files, commands, raster operations, and editor integration have not been tested or implemented at P2.

## P3 verification and ASCII helper

The completed P3 suite passes 70 raster tests (145 repository tests across 12 files). Fresh workspace `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` all pass. Built raster-barrel imports and a real ASCII line smoke pass. An independent BigInt rational oracle matches all seven composite modes for partially transparent source/backdrop colors. Core's production file list still excludes DOM, Node ambient types, and test sources; P2 model/package exports and the original prompt pack remain unchanged during P3.

Independent read-only review covered all 11 production raster files, four raster test files, the P3 acceptance requirements, and relevant P2 code. Its probes covered 3,500 exact alpha comparisons, 13,122 ellipse cases, 2,000 reference flood fills, 1,200 clipped/reversed thick strokes, 600 aliased custom paths, 600 overlapping blits, and 162 gradients. It found one defect: malformed options containers could silently draw with defaults. Four shared validation entry points now reject null, primitives, functions, and arrays before writes. All 14 new operation/mode regressions were observed failing before the fix and passing afterward; they also verify unchanged destination bytes and valid omitted/empty options. No other material finding was reported. These bounded probes are not exhaustive fuzzing or performance measurements.

`src/raster/ascii.ts` provides `fromAscii(text, legend, mode = "indexed")` and `toAscii(buffer, legend)`. Each Unicode code point is one pixel; rows must be rectangular and no whitespace is trimmed. Legends map symbols to exact indexed bytes or RGBA objects, matching the mode. Unknown symbols/colors reject. By convention `.` is transparent, but the legend defines its exact value. For example, from a test in `core/src`:

```ts
import { fromAscii, line, toAscii } from "./raster/index.js";

const legend = { ".": 0, "#": 1 };
const buffer = fromAscii(".....\n.....\n.....", legend);
line(buffer, { x: 0, y: 0 }, { x: 4, y: 2 }, 1);
expect(toAscii(buffer, legend)).toBe("#....\n.##..\n...##");
```

Goldens cover primitive buffers/copies, every blend mode, brush stamps, all line octants, reverse drags, outline/filled shapes, even/odd and degenerate ellipses, contiguous/global flood fill, patterns/masks, gradients, and pixel-perfect corners. Edge cases include 1x1, zero extents, clipping, distant endpoints, overlapping storage, indexed transparency, malformed late options, exact tolerances, hidden RGB, and net changed-pixel reporting. Shape tests assert both reflection symmetries across a range of sizes. The worker observed behavioral failures before fixing blending/erase and later regressions; missing-module failures during initial setup are not counted as behavioral test-first evidence.

Performance/fuzzing, UI rendering and input, command undo, and actual file exports remain unverified and assigned to later prompts.

## Dottery rename verification

The existing app render test was updated to require Dottery and was observed failing against the PixelForge heading before the app change. After renaming, `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm test` (145/145 in 12 files), and all five `pnpm build` targets pass. All six manifest names use `dottery`/`@dottery/*`; plain Node ESM package-name imports of all four built headless packages resolve, including core's model functions. Production HTML has the Dottery title.

Live browser inspection and a screenshot confirm the unchanged minimal page layout with a Dottery heading/browser title and no console errors. The original [[PROMPT_PACK]] is byte-unchanged; D-019 maps its old names. No model/snapshot data, schema version, or raster exports changed for the rename. An initial built-import verification mistakenly used CommonJS resolution for import-only packages; the corrected ESM verification passes without a package API change.

The reviewed P2/P3/rename commits were fast-forwarded into `main`, retested (145/145), and pushed. GitHub confirms public `34rns/Dottery`, default branch `main`, and the exact local code SHA `cc1d48494c4198ff0e18a3142c8f5ccd411f0a94`. The publication-only documentation follow-up does not change application behavior.

## P4 verification

P4 passes 228 tests in 14 files, including 83 command/patch/history tests. The resumed baseline was 220 tests before independent review fixes. Fresh `pnpm lint`, `pnpm typecheck`, `pnpm test`, and all five `pnpm build` targets pass. P4 tests exercise all eight command types, literal ASCII pixels, cel-local geometry, links/locks, sparse net diffs, exact snapshot inversion, replay, JSON command round trips, custom buffers/masks, malformed input, atomic late failures, generic structural values, history branching/merging/groups, rollback/conflicts, retention, and defensive result ownership.

The implementation report records initial absent-module/constructor failures separately from behavioral test-first evidence. Later behavioral regressions failed before fixes for structural lock bypasses, incompatible no-op stroke merging, dither masks, nonwritable root partial commits, and coercing command JSON input. The resumed main session reran actual code/checks rather than treating the report as independent review.

An independent plain-Node program imports built model and command barrels and checks 800 deterministic command/patch replay cases (400 per color mode). It mixes all eight operations, linked targets, clipping, signed/empty shapes, brushes, palette colors, and RGBA alpha/blend modes. Every command replay and JSON patch replay matches the resulting snapshot; inversion restores the exact prior snapshot. All 272 nonempty history entries (164 indexed, 108 RGBA) undo and redo against stored snapshots. Live buffer/typed-array identities and linked sharing remain intact. SHA-256 snapshot hashes:

| Mode | Before and after undo | After and after redo |
| --- | --- | --- |
| Indexed | `5ec3114377f30b422058e3d73244d9081f14dccb75e6607f29ec1820ab0696d3` | `f29a9e3fb3b2c8db406bcebffe169297c1f439ad7aedd14f82a045637cfb8d98` |
| RGBA | `92f577c0ed7b1f57e46dc0562e4cb29de2beaac9877a7299fcca6c51d4bcbc7d` | `3160d93ceadf189e16b3aa24a3a7d3c82a3191fa261c58b8995dcfcefd9b5a8b` |

Independent review read all seven production modules and both test files, reran the 220-test baseline, and reported one material defect: editing an unlocked owner/sibling could change a locked linked cel. Eight new mode/lock/target regressions were observed failing before the shared resolver fix, then passing. They check commands, raw patches, execute/undo/redo, unchanged snapshots, linked identities, stack counts, and retained bytes for direct and ancestor locks. The full suite now passes 228/228; no other actionable review finding was established. D-021 records the stricter shared-byte lock rule. The reviewer also passed 50 randomized linked-owner stroke sequences and focused malformed-input/atomicity probes; these are supplementary evidence, not extra Vitest tests.

These supplementary cases are separate from the Vitest count, not exhaustive fuzzing or performance measurements. Production core's TypeScript file list excludes DOM libraries, Node ambient types, and test sources. Existing model/raster/package-root exports, dependency pins, and original prompt text are unchanged. Document frontmatter/wikilinks, agent-file parity, prompt byte integrity, and path/credential-pattern checks pass. Publication closeout is recorded separately in [[HANDOFF]] and [[SESSION_LOG]].

Large-document throughput/peak heap, other platforms/Node versions, UI input, daemon/MCP/CLI integration, native formats, and licensing remain unverified or assigned to later prompts. The history memory budget measures serialized retained entries, not total runtime heap.

Reviewed code commit `4e6d8ed373f773e89d36aed47807d29129488d08` was fast-forwarded into `main`, retested (228/228), and pushed. The exact local SHA matches both the remote Git ref and GitHub Git-ref API; the post-push worktree was clean. The publication follow-up changes documentation only.

## P5 verification

Fresh resumed `pnpm test` passes 342 tests in 19 files, including 114 new P5 cases over the 228-test P4 baseline. `pnpm lint`, `pnpm typecheck`, and all five `pnpm build` targets pass. Original raster tests remain green after extracting shared source-sample visitors. The workers separately recorded missing-module/feature RED stages and behavioral RED-to-GREEN fixes for resizable/invalid mask views and nearly-quarter/tiny Rotsprite angles; initial missing-module errors are not behavioral assertion evidence.

Pure ASCII goldens cover rectangle/ellipse/polygon selections, contiguous/global/tolerance color matching, boolean/invert/clear/bounds movement, flips, each exact quarter turn, integer scaling, independent-axis shifts, true 8x Scale2x rotations, every symmetry mode, half-pixel axes, and wrapping. Context tests cover all seven draw commands with absent/empty/sparse masks, offset/linked cels, source geometry before mapping, dither, custom alpha/deduplication, toroidal flood connectivity, sparse/transparent/overlapping content movement, Transform clipping, invalid/over-budget late Batch children, sharing/locks, replay/inversion, and history context boundaries.

Independent main-session plain-Node checks import built modules and compare against separate array/queue/coordinate references:

- 1,561 mask cases: all packed tail sizes over 1..9-side masks, boolean combinations, inversion, codec ownership, translated clipping/wrapping, queue-reference wand connectivity, and numeric color ranges.
- 800 point-mapping cases: mirror axes, both axes, exact radial quarter spokes, each tile mode, outside samples, orbit deduplication.
- 965 exact-transform cases: literal RGBA order/hidden-channel fixtures and independently indexed flips, quarter turns, scale, wrapped/unwrapped shifts, and exact Rotsprite quarter fastpaths.
- 288 command cases: sprite-space SetPixels through offset owner/link targets, selection/destination mapping, JSON command/patch replay, SHA-256 apply/undo/redo equality, stable buffer/link identities, all empty-selection draw commands, 100 shape/stroke source-geometry probes, transparent selection shifts, radial-center alpha, toroidal fills, and invalid/over-budget atomicity.
- 800 compatibility cases: compile the original P4 core from public `35043c7` in an isolated local folder, then compare every original command's patch and full snapshot with P5 for no context/empty context, both modes, original off-canvas/linked cel behavior, custom stamps, blends, and nested Batch.

These 4,414 checks are supplementary, not extra Vitest tests or exhaustive fuzzing. An independent [primary-spec Scale2x](https://www.scale2x.it/algorithm) reference also matches 180 arbitrary-angle indexed/RGBA rotations with exact output bytes and repeat determinism. Combined rotation output SHA-256 is `b9ed0773cbd9c767ad577276e52d4a240c33847f1e535420881a35ba648c4d2e`. An initial oracle self-check used an incorrect literal for matching right/down neighbors; the expectation was corrected from the primary rule before running product comparisons, without a product change.

Recovered independent review found sparse multicolor selection rotation could clear unrelated destinations and drop selected colors. Both reported fixtures failed in indexed/RGBA before the coupled-membership correction (D-024); 18 added regressions now cover complete ASCII output, selected transparency, hidden RGB, JSON replay/inversion/history, ownership and atomic scratch rejection. Main independently observed a failing sparse case against the original built code, then all 240 sparse indexed/RGBA rotations match a separate string-tuple Scale2x/rotation reference after rebuild, including exact JSON replay/inversion. Output SHA-256 is `fe4c458c724f5ca994e80be36735848cff64c4b0ae2ac073c15e2331b14cf7e1`. The 4,414 earlier probes and 180 ordinary Rotsprite cases were rerun successfully with the same rotation digest.

Production file-list validation excludes DOM libraries, Node ambient types, and tests. Document metadata/wikilinks, agent parity, source prompt byte integrity, path/credential-pattern scans, and unchanged model/package-root/dependency/app boundaries pass. A fresh read-only reviewer verifies the repair with no material findings. Reviewed P5 `1b4309456b7f555405a4e5a17094208ae88c1fb4` was fast-forwarded into `main`, retested (342/342), and published with exact Git/GitHub SHA agreement. Large-document performance/aggregate heap, other platforms/Node versions, actual selection UI/editor input, future adapters/native persistence, and final licensing remain unverified/later work.

## P6 verification

Main's final fresh `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` pass: 559 tests in 25 files, 92 linted files, all five workspace builds. This adds 217 tests over published P5; the initial integrated P6 run passed 524 before review repairs. The three workers report focused helper/command checks and test-first missing-feature failures separately from behavioral regressions. Actual observed assertion failures preceded fixes for palette-resolved lock bypasses, opaque centroid alpha drift, operation/color accessor validation, full-size compact JSON parsing, half-byte rounding, and 256-entry ramp count validation. Incorrect initial reference expectations were corrected from specified alpha distance or explicit color math, not counted as product defects.

ASCII/hex fixtures cover conversions, nearest ties/alpha, owned palette operations/remaps/labels, original starter sets and hue-shifted ramps, all five exchange formats and malformed/oversized inputs, indexed round trips/transparency, weighted median cut/extraction/dithering, HSB/invert, every outline/cleanup neighborhood, and hard shadow clipping without cascades. Command tests cover all 15 registry factories, shared palettes/links/ancestor locks/hidden layers, palette-only recoloring, explicit/automatic maps, selected offset targets, atomic mixed Batch, JSON command/patch replay and exact inversion, root identity/sharing, and mixed transaction order/rollback/net-empty redo/conflict/retention behavior.

Independent main-session programs import freshly built modules:

- 2,261 color/command checks include an 8×8×8 RGB lattice through HSV/HSL/OKLab/hex, known OKLab primaries, alpha-preserving formats, indexed conversion, deterministic quantization, 40 linked-sprite command/history sequences, raw locked recoloring/label-only patches, mixed transaction/late-failure checks, and transparent-zero hidden-RGB command/replay/undo behind locks. Fixed-timestamp snapshot digest: `390d2ba432ae0f790d7ab8d909e904440a94f6b53772c8d0f48e3d8330ce0d04`.
- 80 PNG strips are independently encoded with all five filters, both axes, RGB/RGBA, split IDAT and 1/3/17/256 pixels. Exact RGBA matches; CRC corruptions and every one of 86 truncation lengths reject. Thirty complete zlib streams containing short/extra filtered layouts also reject, across all five supported color types and horizontal/vertical/tiny strips; exact-size controls pass. Literal Lospec HEX, GIMP GPL, and JASC PAL fixtures, malformed counts/channels, all five starter sets, ownership, and alpha-preserving format round trips also pass.
- 640 seeded image cases match a separate full-grid OKLab nearest/Floyd–Steinberg reference and verify quantized distinct counts, transparent barriers, partial alpha, labeled entries, repeat determinism and unchanged source bytes.
- All 512 possible 3×3 visibility masks produce 6,144 exact reference effect outputs across inner/outer/both 4/8 outlines, 4/8 cleanup, three shadow directions and invert, with partial alpha, hidden RGB and independent storage. Output digest: `b872254e9066a4df6251cd3f4f374941b4d83afef9b209f76c966d1105063497`.

Fresh whole-P6 read-only review found two defects: the decoder manufactured pixels from short filtered PNG data/ignored extra bytes, and raw palette RGB comparisons falsely rejected hidden-RGB changes at transparent zero behind locks. Main independently observed 30 PNG cases and five command/replay cases fail, fixed the root causes, then passed the affected suites and all 559 tests. PNG container tests use independently authored stored-DEFLATE/zlib bytes with valid CRCs/termination; independent built probes use a separate encoder. D-028 promotes existing fflate 0.8.3 to a direct dependency for exact inflated length checks. Canonical zero resolution now applies to command/replay locks without weakening positive-alpha/index-byte protection. All reported findings are addressed; no review finding is deferred.

These supplementary cases are separate from the Vitest count and do not establish exhaustive fuzzing or performance. Production checks inspect 197 TypeScript inputs with no DOM/Node ambient/test sources and 78 emitted files without tests; source platform-global/import scans and four built package-version imports pass. Model/package-root/tooling/app boundaries remain unchanged; the intentional dependency additions are pinned fast-png 8.0.0 and fflate 0.8.3. Frozen-lockfile install, docs metadata/links, prompt byte integrity, agent parity and path/credential-pattern scans pass.

Reviewed P6 code `fda3b45ea3557465585b121ea254f900fd80acfa` was fast-forwarded into `main`, retested (559/559) and published. Local Git, remote Git ref and GitHub Git-ref API exactly match; the code publication boundary was clean. The publication-record follow-up changes documentation only.

Limitations: GPL/JASC are opaque RGB only; PNG import accepts noninterlaced 8-bit 1..256-pixel strips with 64 KiB input/8192 IDAT-byte bounds. Conversion/quantization allow at most 65,536 unique visible colors and 16,777,216 nearest comparisons; dither uses at most 131,200 bytes for error rows. Limits bound work/scratch, not aggregate heap. Maximum-size throughput/peak heap, adversarial inflate peak memory, other platforms/Node versions, UI, daemon/MCP/CLI/native formats and final licensing remain unverified/later scope.

## P7 verification

P7 implementation/integration checks pass 793 tests in 34 files: 56 compositor/cache, 32 timeline, 89 structure helpers and 57 additional command cases beyond P6's 559. Main freshly runs `pnpm lint` (112 files), native/unfiltered `pnpm typecheck` (root/all five packages), `pnpm test` and `pnpm build` (all five targets), all passing. `pnpm install --frozen-lockfile` passes without resolution changes. Fresh whole-P7 review finds no material issues and independently passes 30 targeted built-runtime checks plus the stricter production boundary.

Compositor goldens cover RGBA/indexed order/offsets, all seven blend modes, isolated nested opacity, hidden groups, onion ordering/tint/alpha and no-ghost hidden RGB. Cache cases observe real hits, owned outputs, metadata/palette/descendant/owner revisions, eviction/clear and committed command/raw-patch/undo invalidation. Timeline literals cover unequal durations, subranges, singleton/two-frame pingpong, reverse order, exact cycle/end boundaries and invalid/unsafe input. Structure tests cover24strict schemas, dense frames/tag membership, owner promotion/replacement/relinking, exact duplicate ownership/sharing, groups, all anchor positions, scale/trim/merge/flatten and limits. Command tests exercise all39factories, all24new command effects with JSON replay/inversion/undo/redo, hidden/shared/group/palette locks, late mixed failures, transaction rollback/redo preservation and warmed compositor output.

The initial timeline/structure/render suites recorded missing-module RED separately from executed assertions. Cache tests observed actual stale-output/revision failures before the hook;24new command cases observed real unknown-command rejection and the exhaustive factory case observed15rather than39factories. The scoped review found two playback contract mismatches: large finite elapsed times with safe results were rejected, and a4096-frame cap was unrelated to the model. Main reproduced both behavioral failures before correcting finite-time validation, exact BigInt quotient/remainder and safe-cycle rejection, and removing the frame cap. Both regressions and the32-case timeline suite pass; D-032/KI-008 record the correction. No finding from that scoped review is deferred. The inherited P6 PNG test-helper type annotation is also corrected and full native typecheck passes (KI-007).

Freshly rebuilt supplementary references:

| Check | Cases and independent reference |
| --- | --- |
| Render/group/onion/cache | 2,520 comparisons using independent BigInt rational compositing, every blend mode, nested isolated groups, clipped offsets, indexed alpha, tint/onion order, owned returns and edits/metadata invalidation. SHA-256 `0051274e3480a7ba01c0bb12d51f30dcec3adc3e27aa7d5aa038c5eba9378ef8`. |
| Structure/history | 588 cases over both color modes, 3..8 frames, every insertion/removal/movement, independently mapped duration/tag/cel labels, owner promotion/rebinding/relinking, all nine anchor literals, linked scale offsets, isolated merge/flatten/outside-survivor content and independently cropped trim. Every case validates graph plus JSON command/patch replay, inversion and exact undo/redo. SHA-256 `d698b070a8e586f0efcb3a453338c50465deec1dea407f4b5ed0738f2ab3fe3b`. |
| Playback | 72,824 expanded-millisecond/BigInt references over 1..7 frames, all subranges/directions, unequal durations, repeat 0/1/2/3, large finite times/safe cycles and 4,097 frames. |
| Production boundary | The initial weaker check missed test-helper emission (208 inputs/100 outputs). After observed failure and build-exclusion repair, 207 TypeScript inputs/98 emitted files exclude DOM/Node ambient types, tests and helpers. Main and independent final review confirm the result; source platform-global/import scans and four built package imports pass. |

These are bounded independent correctness checks, not exhaustive fuzzing or performance evidence. An initial structure-oracle expectation incorrectly shifted a tag start on insertion exactly at that start; it was corrected against the already documented inclusive insertion rule before the passing run. No production change was made for that oracle error. Repository docs/prompt/parity/path/API/dependency checks pass; models, root package API, dependency pins and apps/transports are unchanged. No live browser run is needed for headless P7; the existing web heading remains the P1 shell.

Reviewed P7 code `04a3a9ce1121cd43d07cf8dd0ab1d4dac1dc0412` was fast-forwarded into main, retested (793/793 in 34 files) and published. Local Git, remote Git ref and GitHub API exactly match the code SHA; the publication boundary was clean. The publication-record follow-up changes documentation only.

Limits: output/cache/render byte and visit guards are described in [[ARCHITECTURE]]; aggregate staging/process/GC heap, maximum-size throughput, cumulative render visits across frames, other platforms/Node versions, actual UI/daemon/MCP/CLI, native persistence and final licensing remain unverified/later scope. Indexed bakes can lose palette colors and pair merging bakes isolated blend context.

## P8 verification

Main's fresh `pnpm lint` passes133files, `pnpm typecheck` passes root/all five workspaces, `pnpm test` passes984tests in41files, `pnpm build` passes all five targets and `pnpm install --frozen-lockfile --ignore-scripts` passes without resolution changes. This adds191tests over published P7. The source suite includes real-filesystem CLI reads, exclusive-output conflict handling and fault-injected partial second-file/racing-destination cleanup with unchanged input/sentinels. The initial main lint run found one formatting location in those added tests; it was fixed and the fresh lint run passes. No product behavior changed for that formatting fix.

Codecs cover legal packed/8/16-bit and Adam7 PNGs, exact/hidden RGBA, strict CRC/order/filtered-size/termination/consumption checks, ownership, deterministic native snapshots/ZIP, raw indexed planes, duplicate palette colors, links, multiple sprites, explicit migration, unsupported versions, paths/headers/UTF8/ZIP64/symlink and allocation bounds. Export/import goldens cover layer ancestors, common trim/registration, integer scale, extrusion/gutters, all five sheet layouts and both Aseprite JSON shapes, remapped tags, exact grid/rows-cols/4/8component slices, palette conversion, append/replace, atomic Batch and one-step replay/inversion/undo/redo/locks. Animation tests decode pixels/delays/repeats/disposal, palette/alpha limits, quantization, long-hold splitting and native Node interoperability. Initial missing-module failures are recorded separately from actual behavioral regressions.

Fresh main built-only independent checks use Node26.12.1, Python/Pillow13.0.0 and Python zipfile:

| Check | Actual evidence |
| --- | --- |
| Built public formats and real CLI |381assertion groups pass,0failures; real CLI all four formats/tag/scale/help/sequences/conflicts/invalid inputs, read-only source snapshots, deterministic bytes and literal sheet RGBA/metadata. |
| PNG reference corpus |210legal raw fixtures across every supported depth/color type, all five filters and Adam7;94CRC-valid malformed fixtures reject. Original sample math supplies16-bit expectations; Pillow independently checks154original<=8-bit inputs. |
| Independent emitted artifacts |257Pillow/ZIP checks pass,0failures: exact PNG/native/sheet/representable GIF/APNG pixels, alpha/disposal/delays/loops, APNG CRC/control sequences and long-hold splitting. Quantized GIF output is measured as lossy rather than claimed exact. |
| Native SHA-256 |Exact restored snapshot `f8ecfb640d92d2137a5a9517eb57ef6fe893b4b363221619bf64f177c9603dcb`; deterministic archive `38c577bb2b14cbb8309be8a81dd9a5383a38841ef1269bbabd2da344e568fcf6`. Three sprites/six cels include hidden RGBA/raw indices/link sharing and distinct same-byte owners. |
| Import/history |31bounded built-command groups (included in381above) pass across both color modes/grid/rows-cols/auto/append/replace, literal expected snapshots, JSON command/patch replay, inversion, undo/redo, both-endpoint locks and late-Batch atomicity. |
| Strict inflater repair |Main reruns1071independent Node-zlib stream cases plus actual Buffer/subview/native transports;0failures. An8MiB stream declared as1byte rejects with largest intercepted numeric typed-array allocation32768bytes. This is an allocation-path probe, not a peak-heap measurement. |
| Maximum PNG |4096×4096RGBA (67108864raw bytes) encodes to67126628bytes and decodes exactly under128MiB input/64MiBdecoded limits; automated full-word comparison and independent review confirm. |
| Production boundary |220core TypeScript inputs/120emitted files exclude DOM/Node ambient types/tests/helpers; source platform scans, four built package imports,12public format functions and CLI shebang pass. |

The first built independent run failed four repeat checks because its fixture job writer left expected repeat at0while requesting1/3. Inspection of jobs, literal encoded GIF loops and APNG controls identified the harness error. Passing the intended repeat explicitly fixes the oracle; the fresh built run passes all381groups and257artifacts with no product change. Output mode was verified as `built-full`, with real package resolution for CLI and no source-loader fallback.

Clean-candidate verification exports the44staged files into a separate directory without dependencies or build output. The offline frozen install fails because a fast-png tarball is absent from the local cache; the normal frozen `--ignore-scripts` install then succeeds without resolution changes. In that clean copy, lint133files, native root/all-package typecheck,984tests/41files, all five fresh builds and the220input/120output production boundary pass. Its independent built-only run also passes381groups and257Pillow/ZIPchecks with the same native snapshot/archive digests. This confirms CLI build ordering, declarations and runtime package resolution without relying on stale artifacts in the main checkout.

Scoped reviews accept PNG/native repairs, sheets/slicing/commands and animation with no remaining material findings. The codec reviewer separately passes2591stream cases,36transport checks, both stored-ZIP precopy checks and maximum PNG round trip; the export reviewer passes691independent cases. CLI review passes25isolated control-flow/filesystem probes and requested two lasting cleanup/race regressions; both are now checked in and passing. Fresh whole-P8 review independently inspects all44candidate hashes, source/contracts/tests/docs and both built receipts, and reports specification/code-quality/documentation PASS with no material finding. It does not claim to rerun main's suites. Final status-only docs preserve this source boundary and the P9 gate; publication closeout is next.

D-036/KI-010–013 record four observed RED-to-GREEN defects: Buffer slices/DataView offsets/ownership, stored ZIP copy before size rejection, invalid DEFLATE LEN/NLEN accepted by the old inflater, and maximum PNG self-import cap. The new16-case codec regression suite plus earlier41codec tests pass57cases; old CLI Buffer-read failures now pass unchanged. No scoped review defect is deferred. gifenc uses namespace normalization because bundler ESM and native Node select different codec exports.

These are bounded correctness checks, not exhaustive fuzzing, a total process-heap guarantee or throughput benchmarks. Adam7 still allocates/recompresses passes. Migration callbacks are trusted and their CPU/memory are unbounded. GIF uses binary alpha, possible RGB quantization and centisecond timing; indexed imports may lose colors. Filesystem rollback is best effort, retains created directories and is not an atomic multi-file transaction. Other platforms/Node versions, actual Godot/Unity/Phaser imports, browser playback heuristics, editor/daemon/MCP and npm distribution remain unverified/later scope. P9 requires explicit user advancement. Final licensing remains KI-002/P23.

Reviewed P8 code `bbb08cc5f53f8710509d82277bc57a6d8abc42be` was fast-forwarded into `main` and published. Exact local Git, remote Git ref and GitHub API SHA agreement and a clean worktree were verified. The original push stalled in Git Credential Manager and was terminated; the retry used the already authenticated GitHub CLI as a command-scoped helper, without changing global credential settings. No package release, hosted deployment or later-prompt implementation is claimed. The publication-record follow-up changes documentation only; the user has separately authorized P9 next.

## Planned test layers

1. **Core units (Vitest):** factories, validation, serialization round trips, deterministic algorithms, masks, palettes, timeline, and compositor.
2. **Pixel goldens:** P3 drawing operations use the ASCII helper documented above; continue the same fixture convention for later commands, transformations, compositing, and formats. Assert dimensions and exact bytes as well as the readable grid.
3. **History/property checks:** apply/undo byte identity, redo, transaction grouping, memory bounds, replay/command serialization, shape symmetry, clipping, and fill containment.
4. **Formats:** save/load document hashes; decode exported images and compare dimensions, pixels, alpha, frame timing, palette, and metadata. Prefer byte stability where the format allows it.
5. **Renderer/input (Playwright):** exact 4x4 sprite cell centers and borders at integer zoom/device scales, coordinate round trips, coalesced fast-stroke interpolation, selections, timeline playback, and exported PNG equality.
6. **Daemon/MCP:** real SDK client against a test daemon; strict schemas, origins, batch undo, ordering, missing-revision resync, malformed/oversized payloads, and preview size caps.
7. **Hardening:** fuzz/property tests and CI arrive at P22. Performance benchmark workloads and actual numbers arrive at P16; no performance target is claimed measured now.

## Golden update policy

Treat changed pixels as behavior changes. Inspect old/new ASCII or PNG output, explain intentional differences, and review the affected algorithm before changing expectations. Never regenerate goldens merely to silence a failing test. Include 1x1, clipped shapes, reverse drag, zero-size handling, even/odd symmetry, and transparency cases.

## Completion evidence

Distinguish static checks, automated tests, live browser runs, and unverified targets. Give command/results, checked files, and relevant limitations in the log. Do not mark planned features complete based only on documentation. See [[ARCHITECTURE]], [[PROJECT_BRIEF]], and [[KNOWN_ISSUES]].
