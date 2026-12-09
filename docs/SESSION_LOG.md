---
name: dottery-session-log
description: Newest-first session history with explicit verification boundaries
tags: [dottery, sessions, continuity]
updated: 2026-12-09
---
# Session log

## 2026-12-09: GitHub 0.1.0 publication

- Fast-forwarded GitHub `main` and published `v0.1.0` at `69c7ec8`. Attached the CLI tarball, web ZIP, full 43-entry logo/screenshot kit and checksums. Checked all hosted asset digests and release screenshots. Updated About, 20 topics, the README and the repository website. Pages run 48301217494 passed; verified that the public browser demo opened Lantern Trail in Chromium.
- Local 2,955 tests, lint, typecheck, release build, 140 MCP contracts and 18 site routes passed. Main CI run 48301023580 hit coverage/daemon deadlines with four workers; rerun the same coverage checks serially on the hosted runner. npm publication remains off.

## 2026-12-09: E26 extension audit

- Audited E0–E25 in `docs/AUDIT_EXTENSION.md`; recorded DONE/PARTIAL/MISSING checks and ranked follow-up work in `docs/TASKS.md`. Reviewed all brand/media files and the fresh Beginner flow, reran the clean-clone install, and checked public metadata and Pages without changing them.
- Fresh lint, build, typecheck, 2,955 coverage tests (97.83% core lines), 156 Chromium checks, 140 MCP contracts and 18 local Pages routes passed. Installed output hashes matched in Watch/headless. Lighthouse mobile scored 100/100/100/100 on the home and MCP guide, 98/100/100/100 on the demo. `pnpm audit` returned zero advisories; the only redacted history scan hit was a browser preference key.
- This assistant used the packed MCP client to draw and review Sedge from an original CC0 reference. Idle/Walk exports passed size, distinct pose, timing and repeat checks. Artwork-only critique passed with zero high findings; the reference-inclusive gate retained 30 high source-background differences. No feature, release or deployment changes. E26 closes the extension pack locally.

## 2026-12-09: E25 prepared the 0.1.0 release locally

- Added stable-version checks, a gated tag workflow with npm provenance, release notes with screenshots, a headless Docker/Compose setup, and `dottery doctor`. Prepared the CLI tarball, web ZIP and checksums in `dist/release-assets/v0.1.0/`.
- Offline npm publish dry run, installed doctor and Watch/headless parity, byte-checked ZIP and Chromium startup, all 18 site routes, actionlint, Compose config, lint, typecheck, five builds, 140 MCP contracts, 2,955 coverage tests (97.83% core lines), and 156 Chromium cases passed. Docker runtime was unavailable locally; live release and deployment were not run. E26 remains unstarted at the user's stop boundary.

## 2026-12-09: E24 distribution and art gallery

- Prepared npm manifest metadata and `server.json`; added registry and curated-list instructions and launch drafts. Reddit blocked the two community rules pages; both drafts are explicitly on hold pending a live rules check. Added a folder-fed gallery, verified CC0 artwork, and documented submissions.
- `pnpm pack:local`, clean `npx` PNG export, offline installed Watch/headless/MCP smoke, official server schema, 140 MCP contracts, lint, typecheck, and 2,955 tests passed. `pnpm site:build` and `pnpm site:check` passed 18 routes and 32 internal links; the gallery was inspected in Chromium. Nothing was submitted. E25 is next.

## 2026-12-09: E23 docs site and local browser demo

- Built static Markdown docs with canonical MCP/playbook sources, individual metadata, sitemap, robots, assistant indexes and a manually gated Pages workflow. The standalone Vite build loads Lantern Trail and ignores daemon query parameters. Desktop and 375 px captures were inspected.
- `pnpm site:build` and `pnpm site:check` verified 17 routes, 30 internal links, private native download and no daemon requests. Final lint, build, typecheck, actionlint, 140 MCP contracts and 31 focused Chromium cases passed; 2,955 unit tests passed before the final frame-label markup. Lighthouse mobile scored at least 95 in every category, with both accessibility fixes verified. No deployment. E24 is next.

## 2026-12-09: E22 repository contributor kit

- Added support, security, changelog, citation, GitHub issue/PR/config files and ten scoped issue drafts. Kept the existing code of conduct, expanded the contribution guide, and recorded About, social card, labels, Discussions, reporting, releases and branch protection in `docs/GITHUB_SETUP.md`. CI runs the built MCP contract check.
- Verified the three forms, labels, CFF schema, 1280×640 social card, file links, 10 drafts and workflow syntax. `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test --maxWorkers=2` (2,955) and the 140-contract check passed. The published main CI was confirmed green; no GitHub settings were changed and the extension has no hosted run. E23 is next.

## 2026-12-09: E21 professional README

- Replaced `README.md` with the Dottery brand, real editor media, a tarball quick start, a reference walkthrough, three current MCP client configurations, a neutral editor comparison, and format, shortcut and FAQ references. The npm badge is omitted because `dottery` has no published registry version.
- A fresh clone passed the frozen install, five builds via `pnpm pack:local`, packaged Watch in Chromium and headless startup, all three README stdio invocations with live tool inventory, a 128×128 PNG export, the example JSON script, and a 32-path README check. Lint, typecheck and all 2,955 tests passed. Client UIs and hosted CI were not run. E22 is next.

## 2026-12-09: E20 original demo and regenerated media

- Drew Lantern Trail through the real CLI; its editable native file contains the original Tern sprite with ten distinct poses, four 16×16 terrain tiles, a scene, and a CC0 color study. Two regenerations matched the fixture bytes. Added `scripts/screenshots.mjs`, `pnpm screenshots`, and the CI media artifact step.
- Regenerated 18 lossless PNGs (2880×1800) and four animated GIFs (under 131 KB each) from production Chromium with fixed viewport, theme, locale, and seed. Reviewed all subjects and corrected the atlas framing; real stdio MCP drove the Watch cursor. Lint, typecheck, build, and 140 MCP schemas passed; the startup suite passed 2,955 tests. No hosted CI execution. E21 is next.

## 2026-12-09: E19 original brand and icons

- Drew the canonical 16×16 mark through the Dottery CLI and generated the pixel wordmark, icon sizes, favicons, manifest, and social cards from checked-in grids. Wired the header and packaged launcher and verified the exact pixels at 16, 32, and 128 px. `pnpm brand:build`, lint, typecheck, local packaging, MCP contract check, and fresh installed Watch/CLI smoke passed. E20 is next.

## 2026-12-09: E18 making-of replay and audit trail

- Added bounded native audit deltas from actual committed art revisions, including Undo/Redo, timestamps and AI rationale. Added desktop replay, revision restore, GIF/PNG sequence, and CLI making-of export. The workspace gate passed 2,947 tests at two workers after a transient browser-lifecycle failure passed on rerun. Two real Chromium replay cases passed. Independent review is active.
- Review repairs preserve audit history through offline editing, retain rolling metadata, validate both directions, require the restore revision fence, use recorded stage targets, and retain 256 colors in opaque GIF frames. A compiled daemon native-save probe rebuilt both frames byte-for-byte.
- Final workspace: 2,955 tests at two workers, three targeted Chromium tests, lint/typecheck, all five builds and 140 exact MCP schemas. The rolling-retention reader adjustment passed 11 targeted tests. E19 is next.

## 2026-12-09: E17 canvas pins and change proposals

- Added preset guide pins, a detached before/after and ghost proposal preview, and explicit editor-only approval. Review repaired empty-frame creation on pinned sprites and added captured revision checks for pin creation in the daemon queue. The initial gate passed 2,925 coverage tests, 153 Chromium cases and all 140 tool schemas.
- Final repaired source: `pnpm test:coverage --maxWorkers=2` passed 2,928 tests after two large-fixture timeouts at four workers; lint, typecheck, local packaging, 140 exact MCP schemas, and four targeted Chromium cases passed. Inspected the narrow proposal capture. E18 is next.

## 2026-12-09: E16 shared AI review and scope locks

- Added the chat-free AI Status panel, checkpoint decisions, named snapshot previews and independent variants, plus 13 MCP tools. Daemon review state protects exact scoped pixels and fences queued/detached edits on STOP. Restore and promotion enter shared History as undoable commands.
- Focused SDK and browser scenarios exercised checkpoint decisions, exact restores, stale Resume, stop during a detached batch, scope and reachable STOP with panels hidden. Inspected desktop and 375px Chromium captures.
- Review repairs fence edits waiting in the MCP dispatcher, restrict snapshot restore and promotion to explicit review routes, support exact checkpoint reversion of stage-added locks, and allow scoped paint on sparse frames. The reviewed build passed 2,896 coverage tests, all 151 Chromium cases, 135 exact MCP schemas, and the offline installed SDK smoke. The final preview refinement uses the painted frame for checkpoint thumbnails.
- Final: 2,897 coverage tests in 149 files (97.95% core lines), lint (459 files), typecheck, `pnpm pack:local` (five builds), and `node scripts/check-mcp-contract.mjs` (135 contracts) passed. `pnpm --filter @dottery/web exec playwright test e2e/ai-review.spec.ts e2e/live-sync.spec.ts --workers=2` passed all 11 targeted cases. `node scripts/check-headless.mjs` passed from a fresh offline Windows install, including named snapshot discovery. Other browser engines were not run; the Vite chunk warning persists. E17 awaits advancement.

## 2026-12-09: E15 art process library and style presets

- Added eight original guides under `docs/art-knowledge/`, validated presets in `packages/core/src/style-presets.ts`, and five staged MCP prompts in `packages/mcp/src/art-process.ts`. Packaged the discoverable guide resources and updated the playbook. Review clarified preset ID reuse, attaching the approved style to a winning concept, transition-tile checks, and short overlapping animation strips.
- Final: 2,849 tests in 144 files via `pnpm test --maxWorkers=4`, lint, typecheck, `pnpm pack:local`, 122 exact MCP schemas, and fresh offline Windows smoke via `node scripts/check-headless.mjs` passed. Installed stdio served eight exact guides, six valid presets and 13 prompts. The full Chromium suite and model-driven art execution were not run for E15. E16 awaits advancement.

## 2026-12-09: E14 art quality engine

- Added deterministic raster, palette, animation, aligned reference, and attached style checks with coordinate findings and a five-pass playbook gate. Added explicit, revision-guarded automatic repairs for narrow patterns through shared History. Main paths: `packages/core/src/quality*.ts` and `packages/mcp/src/quality-tools.ts`.
- Review reproduced potential tile seam damage on placed cel borders, a detached cluster escaping critique, and loop and high-color analysis gaps. A separate regression found an entirely blank sprite passing the readability gate. The initial compiled-SDK probe verified literal repair pixels and one shared Undo.
- Appearance-changing fixes now preserve all canvas border pixels. Detached art is reported even when a cel is locked, cyclic neighbors are checked across the starting frame, and animation palette checks use exact counts throughout the input budget. The SDK integration also checks that staged critiques cannot authorize repairs.
- `pnpm lint` (439 files), `pnpm typecheck`, `pnpm test:coverage --maxWorkers=4` (2,822 tests in 142 files, 98.00% core lines), `pnpm pack:local` (all five builds), and `node scripts/check-mcp-contract.mjs` (122 schemas and examples) passed. The reviewed compiled SDK stdio path verified a blank and detached finding, exact repaired bytes, and Undo restoring the original snapshot.
- `pnpm --filter @dottery/web exec playwright test` passed all 149 Chromium cases. `node scripts/check-headless.mjs` passed on a fresh offline Windows install. Other browser engines were not run; the Vite chunk warning persists. E15 awaits the user's next instruction.

## 2026-12-09: E13 diagnostic views and snapshot comparisons

- Added exact labeled inspection sheets, contextual backgrounds, ruler crops, isolated layers, color swatches and histograms, and optional animation overlays. Added a bounded daemon cache for committed frame comparisons and exposed eight new MCP tools. Updated the packaged playbook with guidance for choosing views.
- SDK regressions decode actual images and verify guide exclusion, raw state, erase-mask isolation, snapshot stability across edits, and exact replay of an automatic crop outside the source origin. Dedicated daemon tests cover bearer checks, queued capture order and eviction.
- Independent review identified aggregate layer and legacy filmstrip work, full-canvas rendering for tiny explicit crops, uneven scale between compared poses, and dropped canvas-coverage differences in cropped snapshot diffs. Retained the original plain filmstrip pixels, added bounded inspection paths and matching comparison scale, and added targeted regressions. The byte-budget eviction fixture compresses five high-entropy PNGs; its coverage timeout is now scoped to 15 seconds.
- Inspected a rendered eight-view contact sheet of the repository sample. It was 401×57 pixels and 1,763 bytes as PNG.
- `pnpm lint` (427 files), `pnpm typecheck`, `pnpm test:coverage --maxWorkers=4` (2,724 tests in 137 files; 97.97% core lines), `pnpm pack:local` (five builds), and `node scripts/check-mcp-contract.mjs` (120 exact live schemas and examples) passed. A compiled SDK stdio probe discovered all 120 tools and decoded exact before/after pixels at revisions 0 and 1.
- `pnpm --filter @dottery/web exec playwright test` passed all 149 Chromium cases. `node scripts/check-headless.mjs` passed on a fresh offline Windows install. Other browser engines were not run; the Vite chunk warning persists. E14 awaits the user's next instruction.

## 2026-12-09: E12 art brief and style bible

- Added project art direction to native files, two undoable core commands, the Brief panel, five MCP tools, and the before-drawing rule in the packaged playbook. Core style fixtures cover actual composited colors and reported coordinates.
- Independent review reproduced stale named brief writes, a mixed batch that could lose Undo, hidden drafts, and style-report coverage and work gaps. Added the expected-brief guard, mandatory Undo retention, mounted-but-hidden drafts, per-rule reports and tighter preflight. The shared browser test now deserializes the wire snapshot before checking its values. Inspected the rendered 375px inspector.
- Final source gates: `pnpm lint` (412 files), `pnpm typecheck`, and `pnpm test:coverage --maxWorkers=4` (2,671 tests in 131 files, 98.05% core lines) passed. `pnpm pack:local` built all five workspaces, and `node scripts/check-mcp-contract.mjs` verified 112 exact schemas and examples.
- `pnpm --filter @dottery/web exec playwright test` passed all 149 Chromium cases. Other browser engines were not run. E13 is authorized next.

## 2026-12-09: E11 MCP editing and safe editor control

- Added the web action registry, capability matrix, negotiated live browser controls, exact selection/transform/clipboard/tile tools, project and preset workflows, matching export formats, 10,000-leaf batch support and dry runs, and exact RLE pixels. No chat UI. Key paths: `apps/web/src/actions/`, `packages/core/src/editor-controls.ts`, `packages/daemon/src/session.ts`, and `packages/mcp/src/editor-*.ts` and `tools.ts`.
- Independent review led to a stale selection fence, cumulative bulk work accounting, staged previews that omit a misleading predicted revision, and alignment of sparse targets and onion ranges with the browser. A syntax-tree audit found action IDs on all 217 actionable buttons and menu controls; the disabled Sprite placeholder is the only exclusion. The parity test checks all 51 remappable shortcuts.
- The full coverage run exposed two 5-second timeouts for the 10,000-leaf SDK tests and a TCP reset during the oversized-body test. The large SDK fixtures have a scoped 20-second timeout, and the 413 test now sends only headers to prove early rejection. The compiled-MCP Chromium case also reproduced rejected guide offsets at ±1,000,000 and passes after sharing the core coordinate bound.
- Final: `pnpm lint` (404 files), `pnpm typecheck`, `pnpm test:coverage --maxWorkers=4` (2,630 tests in 128 files; 98.07% core lines), `pnpm pack:local` (five builds), `node scripts/check-mcp-contract.mjs` (107 exact schemas and examples), and `pnpm --filter @dottery/web exec playwright test` (146 Chromium cases) passed. `node scripts/check-headless.mjs` passed on a fresh offline Windows install. Other browser engines and destination-engine imports were not exercised; the Vite chunk warning remains. E12 awaits the user's next instruction.

## 2026-12-09: E10 animation and sprite sheets

- Added nine deterministic quick starts in `packages/core/src/timeline/quick-start.ts`, the wizard controls and onion-skin default, grouped timeline FPS and checks, the exact Sheet Maker workspace, and a playable reference-sheet import with explicit order and time per frame. Export schemas and engine import notes are in [[SHEET_MAKER]].
- Review repairs keep every preset frame drawable throughout its canvas, avoid inaccurate packed-preview limits, address stored PNG references by ID, and reject reference imports that cannot reserve Undo. Final: lint (393 files), native typecheck, five builds, 2,564 tests in 124 files (98.29% core lines), 145 Chromium cases, and all 74 MCP schemas/examples. Engine sidecars and actual downloaded pixels are verified; engine imports were not run. E11 is next.

## 2026-12-09: E9 Beginner mode

- Added a default Beginner workspace, optional Pro mode, Welcome and template dialogs, native Open, the seven-step tour, animated hints, and drawing and MCP setup help. Main paths: `apps/web/src/beginner/`, `apps/web/src/App.tsx`, `apps/web/src/document/BackendGate.tsx`, and `apps/web/e2e/beginner.spec.ts`.
- Independently reviewed the integration and reproduced four defects in Chromium: recovered work could be replaced with no confirmation, a duplicate shared native file did not offer a copy, a tour step was lost before its resync snapshot, and Pro preference was lost on a new loopback port. All four regressions passed after repair. The first root gate found two legacy Pro assertions using the new default; they now explicitly exercise Pro and a separate test asserts Beginner's default.
- Final: `pnpm lint` (382 files), `pnpm typecheck`, `pnpm test:coverage --maxWorkers=4` (2,496 tests in 121 files; 98.34% core lines), `pnpm pack:local` (five builds), `node scripts/check-mcp-contract.mjs` (74 exact schemas/examples), and all 142 Chromium cases passed. Inspected actual Welcome and 375px wizard captures. A fresh Windows install passed E8's byte parity and checked Pro preference on a second launcher port. Other browser engines were not run; the existing Vite chunk warning remains. E10 is next.

## 2026-12-08: E8 headless and Watch launcher

- Added `serve --headless` and `serve --watch`, bounded JSON/TypeScript scripts, native export aliases, and authenticated CLI Inbox/reference access. Main paths: `scripts/dottery.mjs`, `packages/cli/src/{export,run-script,daemon-actions}.ts`, `packages/daemon/src/client.ts`, and the MCP client compatibility export. The example workflow lives in `docs/examples/`.
- A real temporary installed package ran the same live script with and without Chromium, observed the Watch editor update, and matched PNG, sheet, metadata and GIF hashes. The expanded smoke also checks installed MCP export, typed scripts and CLI Inbox/reference access. Review reproduced a planned file/directory output collision and unbounded TypeScript loading. CLI preflight rejects conflicting outputs before any live commit; the loader terminates after five seconds. Both focused regressions passed. The user's latest instruction stops the run after E8.
- Final: `pnpm install --frozen-lockfile --ignore-scripts`, `pnpm lint` (367 files), `pnpm typecheck`, `pnpm test:coverage --maxWorkers=4` (2,485 tests in 119 files, 98.34% core lines), `pnpm pack:local` (all five builds) and `node scripts/check-mcp-contract.mjs` (74 exact schemas/examples) passed. `node scripts/check-headless.mjs <installed launcher>` passed on Windows/Node 26.12.1. The CI example ran locally from a copied fixture and produced `portrait.png`, `walk.png`, `walk.json` and `walk.gif`. The hosted CI example and other Node/OS versions were not executed. The editor source and emitted web assets match E7.

## 2026-12-08: E7 live Watch mode

- Added optional Watch metadata and negotiated sockets, a daemon-queued takeover control, and browser-only playback, cursor/trail, activity review, speed/step/skip, canvas lock and Follow AI. Key changes are `packages/daemon/src/{protocol,server,session}.ts`, `packages/mcp/src/tools.ts`, `apps/web/src/watch/`, and the App/CanvasView integration. Patch1 and ordinary saved projects retain their format.
- Reviewed daemon/MCP and the editor separately. Tests reproduced old clients seeing unrecognized metadata, historical preview return leaving stale canvas pixels, and recent stills disappearing when switching frames. Fixed each and verified cursor tracking as the same stroke moves offscreen. The first root suite also caught an extra optional argument on four existing preview lifecycle calls; the ordinary calls now retain their original shape. A focused Chromium/stdio flow matches the final committed export pixel for pixel and verifies shared takeover and Undo.
- Final lint (359 files), typecheck, `pnpm test:coverage --maxWorkers=4` (2,461 tests in 117 files, 98.34% core lines), five builds and the 74-tool MCP contract passed. The generated schema diff adds 42 optional Watch fields and preserves all other properties and schemas. Existing Vite main-chunk warning remains.
- `pnpm --filter @dottery/web exec playwright test`: all 132 Chromium cases passed. The real Watch panel capture was inspected. No other browser engine was tested. E8 headless mode is next.

## 2026-12-08: E6 make-from-reference workflows

- Added four MCP prompts, an executable read-only plan, original-pixel grid/auto sheet discovery, and append-only pose import. Main files: `packages/mcp/src/{prompts,reference-workflows}.ts`, `packages/core/src/references/sheet.ts`, `packages/core/src/commands/history.ts`, and the canonical/packaged playbook. Independent review led to a 16,384-pixel draft limit and first/last-frame comparison calls. Reference-sheet imports that cannot retain Undo reject before commit; regressions cover a direct edit, Batch and transaction.
- `pnpm lint` (352 files), `pnpm typecheck`, `pnpm test:coverage --maxWorkers=4` (2,419 tests in 115 files, 98.34% core lines), `pnpm build` (five workspaces), and `node scripts/check-mcp-contract.mjs` (74 exact schemas and examples) passed. Source SDK tests followed plans for all three output types, checked exact PNG/sheet pixels and GIF timing, and proved reference and guide exclusion. Browser UI was unchanged; the full Chromium suite was not rerun for E6. The existing Vite bundle warning remains.

## 2026-12-08: E5 MCP reference tools and Inbox

- Added four-format intake in the daemon and editor, 11 dedicated MCP tools and the `dottery://inbox` resource, and a watched Inbox tray that adopts into shared History. Updated the exact wire contract and intake configuration docs. Main files: `packages/daemon/src/{server,session,reference-image,reference-files,inbox}.ts`, `packages/mcp/src/reference-tools.ts`, `apps/web/src/reference/InboxDialog.tsx`, and `apps/web/src/document/{inbox,store}.ts`.
- Review repairs cap concurrent upload admission before body reads, keep path checks case-exact after canonicalization, recheck watched-directory identity across asynchronous work, and reject edits too large to retain for Undo. The real 2048 px HTTP case reproduced the Undo defect and passed after the repair, but exceeded its test timeout under V8 coverage. The retained regression exercises the same History guard with a smaller test budget. GIF import, original bytes, draft assist, and both Inbox adoption modes passed focused Chromium tests.
- `pnpm install --frozen-lockfile --ignore-scripts`, `pnpm lint` (350 files), `pnpm typecheck`, `pnpm test:coverage --maxWorkers=4` (2,394 tests in 114 files, 98.35% core lines), `pnpm pack:local` (all five builds), and `node scripts/check-mcp-contract.mjs` (72 exact schemas and examples) passed. A fresh installed Windows tarball served the production editor and used packaged MCP to list a GIF, adopt it through the native decoder, and Undo. The Vite main-chunk size warning remains.
- Full `pnpm --filter @dottery/web exec playwright test`: 131 Chromium cases passed on the same sources. Inspected the rendered Inbox tray. Other browser engines and installed-package platforms were not retested. E6 is the next prompt.

## 2026-12-08: E4 reference assist

- Added deterministic pixelation, OKLab swatches, guide-free difference tint, undoable draft/trace layers and Match Grid in the editor. Reviewed and repaired Undo and high-color sampling limits, untouched editing targets, color preservation and guide exclusion.
- Final: 2,346 coverage tests (98.35% core lines), four focused Chromium cases, 31 focused unit/panel cases, lint, typecheck, five builds and exact MCP schemas. Real desktop panel inspected. E5 is next.

## 2026-12-08: E3 reference UI

- Added bounded PNG chooser/drop/clipboard intake, command-backed reference controls and explicit move/scale handles, independent Side, split Compare, reference picking and palette swatches. `R` uses the shortcut registry and migrates older customized preferences.
- Reviews corrected reference/clipboard source routing, gesture isolation and cancellation, nonfatal draw/upload failures, preview placement, palette identity, digest cache, and reserved-key migration. Both external PNG paste and Cut→Ctrl+V editable-art restoration are verified. An intermediate full browser run had two failures while source changed; the unchanged-source rerun passed.
- Final: 2,319 coverage tests, 98.37% core lines, 125 full Chromium cases, lint (336), native typecheck, five builds and exact MCP schemas. Inspected real browser captures; E4 is next.

## 2026-12-08: E2 reference commands and compositing

- Registered eight undoable commands, compact reference/asset Patch1 updates, and pure fit, nearest/box/median, palette and grid helpers. The opt-in compositor exposes placements without modifying artwork or exports. Reviewed code and added five reproduced regressions for Undo budget, cover edges, known dimensions, asset cap and sparse palette sampling.
- Final coverage: 2,304 tests in 106 files, 98.37% core lines; 59 focused tests, lint/typecheck, all five builds, exact 61 MCP schemas and built raw-AddReference/PNG/Undo interoperability pass. E3 is the next prompt.

## 2026-12-08: E1 reference model and native v2 migration

- Implemented D-064 in core model/snapshot and native ZIP, with a bounded daemon PNG decoder. Genuine released `samples/courier.dottery` loads from v1; built CLI artwork bytes match E0. Visible references survive ordinary edits and Undo without affecting PNG, sheet, GIF or APNG exports.
- Two independent reviews found save/load limit drift, invalid link preflight, excess Undo payloads, digest mismatch acceptance, optional asset-store commit and a decoder limit issue. Fixed them with seven reproduced regressions. The scoped 16 MiB test has a 20-second validation budget under coverage; its assertions are unchanged.
- Final `pnpm test:coverage --maxWorkers=4`: 2,246 passed in 103 files, 98.34% core lines and 93.73% branches. Lint (320), native typecheck, all five builds, frozen install and the 61-tool wire check pass. The integrated build before review repairs passed 13 Chromium recovery/shared/export cases. Reference drawing commands and visible overlays follow in E2/E3.

## 2026-12-08: E0 extension registration and rename compatibility

- Baseline P24: 2,203 tests pass. Registered E0–E26 from [[EXTENSION_PROMPT_PACK]], kept both agent instruction files identical, and recorded identity and filename behavior in D-063.
- Confirmed by read-only review that the project was renamed before the native archive format shipped. The daemon now opens compatible `.pforge` files without changes and creates the canonical `.dottery` sibling exclusively on first implicit Save. Existing siblings reject safely. Built MCP reports the `dottery` server name. The two legacy regressions and SDK handshake failed before the fix.
- Review follow-up adds a deterministic competing writer and a simulated filesystem without hard links. Both preserve existing files and remove temporary output; the latter now suggests explicit Save As. Final `pnpm test --maxWorkers=4`: 2,207 pass; lint, typecheck, five builds and the 61-tool wire contract pass. Prior E0 coverage run: 2,205 pass, 98.39% core lines. Built CLI exports identical PNG bytes from both filename extensions. No browser code changed; no npm or public release action ran.

## 2026-12-08: P24 final audit and prompt-pack closeout

- Compared all 41 brief items to source/test evidence, checked the six grid rules and architecture boundaries, and recorded 29 done and 12 partial items. Missing subfeatures and unverified workflows are listed by priority in [[TASKS]]. No application code changed.
- Added `docs/AUDIT.md`, exact built `docs/MCP_SCHEMAS.json`, and `scripts/check-mcp-contract.mjs`; corrected tool summaries and architecture. Verified all 61 live schemas and all 61 examples. Native typecheck/build, lint (312 files), 2,203 coverage tests and documentation checks pass; the application matches P23's 113-case browser run. The packed install/MCP sample check is recorded in [[TESTING]].
- P23 is published at `184dd57851eb581fc001cc4d41ace466f098203d`. P24 ends the pack; follow-up backlog and npm publication await new authorization. See [[HANDOFF]].

## 2026-12-08: P23 read-only conversion and local package verified

- Source review covered Aseprite chunk/decoded bounds, palette/link behavior, the CLI no-overwrite boundary, the launcher's loopback and asset allowlist, the shared stdio entry and the installed package manifest. Documentation records unsupported Aseprite features and the Tauri/Electron comparison.
- Added original Courier Crossing sample, MIT license, contributor documents and the launcher. `pnpm pack:local`, the temporary npm install/`npx --help`, and the packaged production browser/MCP pixel smoke pass. The workspace passes 2,203 tests with coverage, 113 Chromium cases, lint, typecheck and builds. P22's published Ubuntu CI passed; [[HANDOFF]] records the latest verification/publication boundary.

## 2026-12-08: P22 quality and CI verified locally

- Confirmed P21 publication at `c51fe2315301b9fdc631203f608826f029e16fe4`. P22 adds seeded core properties, SDK input validation, browser drawing and MCP stdio flows, and the coverage/CI configuration. Review checked test oracles, the pinned workflow and clean-checkout order.
- Windows: 2,198 tests across 97 files, 113 Chromium cases, lint 304 files, native typecheck, five builds and document/built probes pass. Core coverage reached 98.80% lines and 94.57% branches. Hosted CI is not yet verified; it starts on push. See [[TESTING]] and [[HANDOFF]].

## 2026-12-08: P21 review and final checks complete

- Added one-pass resource ID decoding and bounded JSON-RPC errors in `packages/mcp/src/prompts.ts` and `server.ts`, plus regressions in `prompts.test.ts`. The independent reviewer accepted both repairs.
- Full checks: 2,192 tests in 96 files; lint 302 files; native root and package typechecks; five builds. Documentation/link and built MCP tool checks pass. The browser application is unchanged from P20. Desktop prompt/resource UI and skill installation remain unverified.

## 2026-12-08: P20 published; P21 guidance implemented and verified

- Reviewed44-fileP20commit07ee9e27d5d3ca0144bf04eadbc867aca247e82apushed to main. Exact local/remote/GitHub ref equality and clean boundary verified; P20's2185unit/111browser/lint300/typechecks/fivebuilds and installed Codex19helper results recorded above.
- P21 expands AI_PLAYBOOK and packaged identical SKILL.md, adds four MCP workflow prompts and read-only playbook/current-sprite-palette resources through the existing staged view. Tests first failed on missing file/methods, then pass4SDKcases plus built stdio prompt/resource assertions. Final2189unit/96files,lint302,nativealltypechecks/fivebuildsPASS. Web inputs unchanged;111P20Chromiumcases reused. Source review/publication pending; P22–P24 remain authorized.

## 2026-12-08: P20 implementation verified; publication pending

- Final repaired `pnpm test --maxWorkers=4` passes2185tests/95files, `pnpm lint` checks300files, native root/all-package `pnpm typecheck`, all five builds and full111-case web e2e PASS. `git diff --check` and focused115-case repair suites pass. The main748.95kBchunk retains Vite's warning.
- Repaired three source-review findings: destructive layer bakes now preserve guide/art separation by rejecting unsafe cases, selection/tile previews use the editing compositor, and two-frame animation presets have observable motion. Manual source re-read plus exact regressions pass; an independent postrepair rereview could not start due provider access failure, so no independent postrepair acceptance is claimed.
- Built installed Codex0.172.0discovers61tools, exercises all19P20 helpers with one-step Undo/read-only checks, exits0 and closes the temporary daemon. Prior OpenCode2.4.3runtime discovery of61tools is reused because registration was unchanged. Isolated documentation/build checks pass33metadata/link notes,44path/credential scans,61tools,44leaf commands and7helper exports. No GUI, direct OpenCode execution, aggregate heap, maximum-document latency, physical-hardware or other-engine claim.
- D-057 and KI-054–056 record repair boundaries/evidence. All P20 checks are complete; reviewed staging, source commit/publication and exact local/remote/GitHub SHA/clean-boundary verification remain. P21–P24 stay authorized in order.

## 2026-12-08: P19 publication verified; P20 authorized next

- Reviewed36filecandidate committed `8acf3630ea4e2354f6a3eda2b23d72b1c4df3e3a`, fast-forwarded main and pushed. Exact local/remote/GitHub SHA equality and a clean publication boundary verified; all36staged blobs matched accepted candidate hashes.
- Final documentation audit corrected9factual notes with no blockers; the first launcher failed before auditing and the corrected direct launcher produced the required spawned marker. All implementers/reviewer/auditor are finished. Parent reviews this status-only follow-up, reusing unchanged1953unit/89files/lint288/typecheck/fivebuilds/42tools/actualclient/2Chromium evidence.
- No package release, hosted deployment or client/global Git settings changes. Complete this receipt commit/push/exactSHA check, then begin authorized P20 without an advancement question.

## 2026-12-08: P19 review repairs and installed-client acceptance verified

- One whole-source review found two material P19 gaps; main reproduced both failing before repairing cropped isolated group reads and mandatory narrow-filmstrip labels. D-055/KI-052/KI-053 record behavior. No source finding deferred; no independent postrepair reacceptance claimed.
- Final1953unit/89files,lint288,nativealltypechecks,fivebuilds,32doc/34path/42tool/44leaf/10visionexport checks PASS. Two repaired-source Chromium live-sync cases PASS. Main748.67kBwarning remains.
- Actual installed Codex0.172.0discovers42tools and verifies all10new vision calls, exact PNG/text/measurements/journal and one-step text Undo; OpenCode2.4.3connects and discovers42tools. Hosts exit0and test daemons close. Initial Codex test-home startup error repaired before successful rerun. No model generation/global configuration changes; direct OpenCode calls/desktopGUIs/hardware/heap/deadline expiry remain unverified.
- Final bounded documentation audit, reviewed staging/commit/publication and exactSHA/clean-boundary check are next, then authorized P20.

## 2026-12-08: P19 resumed and integrated verification passes

- Resumed the named P19 parent and recovered the prior user's explicit P19–P24 authorization. The older parent was still writing; interrupted it and recovered both completed bounded implementers without duplicating their changes. Installed P18 Codex calls and OpenCode catalog results were recovered and documented.
- Startup tests correctly failed9suites on the then-missing vision module. After workers finished,97focused core/daemon/MCP cases pass. Added actual built-stdio text, exact PNG grid/label pixels and journal assertions; final1951tests/89files,lint288,nativefulltypecheck,fivebuilds and built42tool/44leaf/10visionexports/32doc/31path scans PASS.
- One whole-source review and isolated installed P19 clients/two live-sync browser cases are active. No P19 publication or completion claimed yet. Bundle748.59kBwarning and disclosed GUI/direct OpenCode execution/hardware/heap limits remain.

## 2026-12-08: Resumed remaining-prompt authorization; P19 active

- Recovered the referenced session's later instruction to test actual installed OpenCode/Codex clients and finish P19–P24, verifying/reviewing/publishing each before advancement. Older P19 stop notes are superseded by this explicit instruction.
- Reverified P18 receipt028b812 exact local/remote/GitHub SHA and clean tree; startup1870tests/84files PASS. Created p19/vision-tools and recorded D-054/P19 plan, agent parity, handoff and task status.
- Four new MCP vision cases observed expected missing-tool failures before implementation. Core vision and daemon revision summaries are delegated with disjoint ownership; parent integrates MCP and verification. P19 is not yet verified or published.

## 2026-12-08: P18 publication verified; P19 awaits advancement

- Reviewed30filecandidate committed `716b6728202566e64d2bb56b917041686de56f83`, fast-forwarded main and pushed. Exact local/remote/GitHub Git-ref equality and clean publication boundary verified. All30staged hashes matched the reviewed candidate.
- Final1870unit/84files,lint278,nativealltypechecks,fivebuilds/frozeninstall,31docs/32tools44leaves14outputs30pathscans PASS. All source findings repaired; final doc correction recheck accepted with unchanged coverage reused. Parent reviews this status-only follow-up; product/test/build/dependency bytes remain unchanged. All agents finished.
- Stop before P19 and await explicit instruction. No package release/hosted deploy/client-wide settings changes. Actual client UIs/deadline-expiry/heap/hardware remain unverified; bundle748.59kBwarning remains.

## 2026-12-08: P18 MCP bridge implemented and review repairs verified

- **Task:** resumed ses_dabec8a17ffe4WIqAsyLk16Jj2; P17publication was complete and P18had only a plan. User authorizes P18completion; stop P19. Existing branch/plan preserved.
- **Changed:** official SDK1.32.2stdio host, strict32tools, read-only existing-auth loopback client, core-command mappings, detached begin/end staging, atomic leaf apply_operations, capped PNG/sheet/GIF outputs, actual SDK stdio integration and full tool/client docs. Additive optional daemon expectedRevision prevents concurrent snapshot-derived overwrite; public core/Patch1/editor APIs remain.
- **Review/repairs:** one source review found2material bugs. Main reproduced both command races and639031byteSDKerror, then verified queue-atomic revision rejection and compact origin-tagged errors with working subsequent call. Opaque RGBA palette-zero mapping also observed RED then repaired. No finding deferred; no independent postrepair source reacceptance claimed.
- **Verified:** repaired1870unit/84files,lint278,native root/all-package typechecks,fivebuilds/frozeninstall PASS. Focused43MCP/daemon and builtSDKprocess/nativeOpen/exactPNG/Undo pass.31document metadata/link notes,32tool/44leaf/14output/29P18pathscans and unchanged core45factory/225ESinput130output probes PASS. Final doc audit/stagedreview/publication next. Reuse110Chromiumevidence for unchanged editor/core. No actual desktop-client UI, deadline-expiry/peak-heap/hardware claim;748.59kBwarning remains.
- **Documentation:** final correction recheck accepts the one factual correction (conditional command commits versus queue-ordered Undo/Redo), reusing unchanged prior audit coverage. Parent reviews final receipts; all agents finished. Final candidate scan covers30P18paths; reviewed staging/commit/publication next.

## 2026-12-08: P17 code publication verified; authorized P18 starting

- Reviewed46filecandidate committed `d4a00fa29119d19af0003ed2442fa0c6eb0a56ec`, fast-forwarded main and pushed. Exact local/remote/GitHub Git-ref SHA equality verified before this status-only closeout. The closeout doc commit/push is next, before P18 implementation. No package release/hosted deployment.
- User authorizes P18 next, stop P19. Branch `p18/mcp-core-tools` starts from published P17. Full P18 requirements read; a four-worker startup `pnpm test` passes1849/80. Source changes are not yet claimed.

## 2026-12-08: P17 recovered and review repair verified

- **Task:** resumed the named P17 session; user explicitly authorizes P18 after P17, stop before P19. Preserved completed daemon/DocumentStore work and current branch. No paid service or core algorithm change.
- **Changed:** completed daemon HTTP/WS ownership, native I/O and auth/config, public protocol, confirmed shared/standalone stores and BackendGate/App/main integration. Updated architecture/setup/conventions/testing/agent parity and linked recovery guide. Source review found a stale floating-transform dialog; main observed16→32pixel width before the shared-context dialog invalidation repair and both focused browser cases pass afterward.
- **Verified:** final1,849unit/80files,110Chromium,lint268,nativefulltypecheck,fivebuilds,frozeninstall and30doc/built checks pass. A native4096-cel5stimeout during concurrent checks resolves on an unchanged isolated full rerun. Built public-daemon probe covers IPv4/localhost/IPv6 ownership and unauthenticated HTTP/WS rejection. Actual desktop/375screens inspected. The separate in-app browser refused5173; no live in-app console claim. Main bundle748.59kBwarning remains; reviewed publication is next.
- **Review:** one general read-only whole-source review completed after the reviewer role failed authentication. All findings are addressed; no independent post-repair reacceptance claimed. Four documentation corrections are applied and final repair re-audit accepts all15listed paths; parent reviews subsequent factual receipts. All agents finished. No package release/hosted deployment, latency/aggregate-heap/hardware/power-loss claim.

## 2026-12-08: P17 explicitly authorized and started

- **Startup:** user said next prompt after verified P16 publication. Read handoff/tasks/decisions/conventions and full P17 requirements; clean main at `b418d3d`, fresh1,769tests/74filesPASS. Created `p17/daemon-live-sync`; stop before P18.
- **Plan:** D-048–050 and [[2026-12-08-p17-daemon-live-sync]] define command-owned loopback HTTP/WS projects, auth/token/native I/O and confirmed shared edits behind DocumentStore. Reuse core/Zod/native controls; pin maintained ws transport rather than writing a protocol parser. No paid services.
- **Ownership:** daemon worker owns packages/daemon/src; store worker owns apps/web/src/document. Parent owns manifests/lock/config aliases/App/main/browser acceptance/docs. No P17 feature or check beyond startup is claimed yet.
- **Advancement update:** during P17, the user explicitly instructed starting the next prompt after this one is done. Finish P17 verification/publication first, then start P18; stop before P19. Original bounded workers remain P17-only.

## 2026-12-08: P16 documentation accepted and publication verified

- **Task:** resumed the interrupted P16 closeout; no advancement beyond P16. Recovered the terminal documentation audit and corrected three factual claims in PROJECT_BRIEF, ARCHITECTURE and TESTING. No product/test/build/dependency input changed.
- **Documentation:** the one repair re-audit accepts all60candidate hashes, with three repaired documents fully read and unchanged audit coverage explicitly reused. All writers are stopped. Parent reviews this publication-status-only follow-up; no independent post-repair source reacceptance or follow-up audit is claimed.
- **Verified:** fresh `pnpm test` passes1,769tests/74files; `pnpm lint` checks249files; native root/all-package `pnpm typecheck` and all five `pnpm build` targets pass. Document/built verification passes29metadata/link records,60path/credential scans,45factories/native/tile/PNG probes and225ES-only inputs/130outputs. Prior108Chromiumcases and isolated Node benchmark are reused for unchanged consumed inputs. The734.48kBbundle warning,2048gesture-startup limit and hardware/other-engine/aggregate-heap limits remain.
- **Published:** reviewed60filecommit `2e28ab0bade52ed87a500cbd433a3058403f1330` was fast-forwarded into main and pushed. Local Git, remote main and GitHub Git-ref SHA match exactly; a clean publication boundary and every published candidate blob were verified. No package release or hosted deployment occurred.
- **Next:** this follow-up updates HANDOFF, TASKS, TESTING, SESSION_LOG and the P16 plan only. Stop before P17 and wait for explicit advancement.

## 2026-12-07: P16 resumed, integrated, reviewed and verified

- **Task:** resumed the named parent after its provider turn limit; P16 only, P17 gated. Preserved completed core/recovery workers and let the original canvas worker finish before owned edits. No dependency changes or paid services.
- **Changed:** central shortcut registry/version2 preference migration, Settings/App/CanvasView navigation, RecoveryGate/main/IndexedDB codecs/dirty revision autosave, touched-owner staging/compact16×16history, cropped compositor/drawing/upload/paint and reproducible benchmark. Updated README, agent parity, architecture/conventions/shortcuts/decisions/issues/testing/tasks/P16plan and handoff. Files span corecommands/compositor, webcanvas/tools/settings/shortcuts/recovery/main/App and e2e, plus scripts/benchmark-p16.mjs.
- **Repairs:** real App cropped-upload regression found duplicate Strict Mode memo advancement (KI-044). One whole-source reviewer covered28production files; main observed one registry/three Chromium failures for floatingMove, globalTab and stale hints before fixes (KI-045–047). Same cases pass;24reviewedproductionhashesmatch and four explicit repaired files are verified by tests. No finding deferred; no independent post-repair reacceptance claim.
- **Verified:** final1,769tests/74files,108Chromiumcases,lint249,native root/all-package typechecks,fivebuilds,frozenignore-scriptsinstall,29document/built45factory/native/tile/PNGchecks and225ES-onlyinputs/130outputsPASS. Browser runs use exclusive private output after an initial concurrent trace collision; skip-link readiness waits for the new startup gate, with focus assertions preserved. Desktop/375pxrenders and live console inspected. Main Node benchmark512previewp951.212ms/commit2.462ms;2048startup21.012/32.760msp95is disclosed. See [[TESTING]] for all fixtures/results.
- **Not verified:** physical devices/other browser engines, dense maximum-size/indexed latency, aggregate peak heap and forced OS-crash/browser-eviction durability. Main bundle734.48kBretains the Vite warning. Final documentation acceptance/reviewed commit/publication are next; no P16 publication claim yet.

## 2026-12-07: P15 published; authorized P16 started

- **Published:** reviewed P15 code `b65257b49887e1eca56151d41b6fb9dfbecb4951` committed, fast-forwarded main and pushed. LocalGit/remote main/GitHubGitref match exactly at a clean boundary. Final docaudit accepted37files/13changedMarkdown after three stale-line corrections; all37staged blobs matched the accepted candidate.
- **P16 startup:** explicit user instruction authorizes next prompt. Clean branch `p16/shortcuts-recovery-performance`, fresh1,696tests/68filesPASS; D-045–047/[[2026-12-07-p16-shortcuts-recovery-performance]] define registry/migration, atomic browser native-file recovery and measured dirty rendering/history. P17 remains gated.
- **Ownership:** bounded workerA owns corecommands/compositor, workerB owns drawing/canvas/benchmark, workerC owns recovery folder. Parent owns shortcuts/settings/App/main/browserintegration/docs. Do not duplicate active files. No P16 feature or performance result is claimed yet.

## 2026-12-07: P15 review repair and final checks complete

- **Authorization/recovery:** resumed named P15 parent and recovered its terminal source review. User explicitly authorizes finish P15 then start P16, stopping before P17. No implementation was duplicated and all source workers are finished.
- **Changed:** reject accepted-but-unmatchable Shift+punctuation/digit bindings in the shared settings parser (KI-043). Three model and one Chromium regression observed failing before repair, then passing. Updated README/agent parity/current architecture/conventions/tasks/testing/plan and private continuity notes.
- **Verified:** fresh1,696tests/68files,lint225,native root/all-package typechecks,fivebuilds,frozenignore-scriptsinstall,97Chromiumcases and27doc/built45factory/222ES-onlyinput124output probesPASS. Main inspected desktop/375pxrenders. First full browser playback interval was0.7mslate during concurrent unit/build checks; isolated and complete browser reruns pass without oracle/timing changes. Vite711.78kBwarning; hardware/other engines/max-document latency/heap unverified.
- **Next:** final documentation acceptance, explicitly reviewed staging/commit/publication and exact remoteSHA/clean boundary; then begin authorized P16. No P15 publication is claimed yet.

## 2026-12-07: P15 resumed and integration regressions repaired

- **Recovery:** restored the named Dottery15session after its provider turn limit. Both implementation workers had finished; existing files/branch were preserved. Startup1693tests/68filesPASS. P15 remains the sole authorized prompt; P16 is gated.
- **Changed:** corrected integration tests to actual native combobox/Save names; repaired App's CanvasColors boundary and compact header overflow after observing their browser regressions fail. Added every-layout/metadata/sequence/tag/GIF/APNG download acceptance and updated current user/architecture/convention/verification notes.
- **Verified:** final root1693tests/68files, lint225, native root/all-package typecheck, five builds, frozen install and96ChromiumcasesPASS. Exported PNG matches the core golden; nativeSave round-trip and every format/layout/tag/timing/settings workflow pass. Main inspected fresh desktop/375pxrenders. Reused document/built/ES-only probes pass; independent source review and final documentation audit remain pending. Vite711.70kBwarning, physical hardware/other engines/maximum speed/heap remain unverified. No P15 publication is claimed.
- **Next:** accept/repair source findings, audit final docs, record canonical/private closeout, review staged task files, commit/publish and verify exact remoteSHA/clean. Stop before P16.

## 2026-12-07: P15 explicitly authorized and started

- **Startup:** user said “next prompt”; read canonical handoff/tasks/decisions/conventions and P15 requirements. Clean main at `cf09547`; fresh `pnpm test` passes 1,605 tests/63 files. Created `p15/export-settings`; stop before P16.
- **Plan:** D-044 and [[2026-12-07-p15-export-settings]] reuse P8 encoders and versioned localStorage preferences. Two bounded workers own export and preference/dialog files; parent owns App/canvas/File actions/end-to-end tests/docs. No dependency or headless change is planned.
- **Evidence so far:** new canvas preference-color test observed failing before renderer changes; 62 focused renderer/lifecycle/File-action tests pass. New-sprite preferences apply through AddSprite/History; export/settings integration and full acceptance remain unverified. No P15 completion or publication claim.

## 2026-12-07: P14 publication verified

- **Published:** reviewed code `6454ba13b3b28240ae385cb456577cf408cd11f2` was committed, fast-forwarded to main and pushed. Local Git, remote main and GitHub's Git-ref API match exactly at a clean publication boundary; all 50 files match the audited candidate.
- **Documentation:** final read-only re-audit accepts all 13 changed Markdown files after the six factual corrections. Its 26 metadata records, 250 parser-scoped wikilinks, 12 local targets, two anchors, parity/prompt and 66 unique public-file path/credential scans pass. Main checks this subsequent audit/publication-status-only delta; product/test/build bytes remain unchanged.
- **Next:** stop before P15 and await explicit advancement. All implementers/reviewers are finished. No package release or hosted deployment occurred; the Vite warning and hardware/performance limits remain recorded in [[TESTING]].

## 2026-12-07: P14 recovered and verified after final import repairs

- **Recovery:** resumed the named P14 session at its provider turn limit. Both implementers, source reviewer and initial documentation auditor had finished; no implementation was duplicated. P14 remains the single authorized task; stop before P15.
- **Changed:** corrected README/architecture/conventions for tile rendering, combined native cel/tile budgets, compositor scratch, public API subpaths and historical counts/scopes; updated tasks/testing/handoff/known issues and the P14 plan. The recovered import worker's loading guard and private Vite cache remain intact.
- **Verified:** fresh1,605tests/63files,88Chromiumcases,lint207,native root/all-package typechecks,fivebuilds,frozenignore-scriptsinstall and built45factory/tile/native/PNG/Tiled probes pass.26document metadata/link checks, agent parity, prompt integrity,50path/credential scans and222ES-only production inputs/124outputs pass. Main inspected saved desktop/375px import renders; a narrow read-only final repair review finds no material issue. Vite retains a670.23kBchunk warning; physical hardware/other engines/maximum latency/heap remain unverified.
- **Next:** complete documentation re-audit, review staged task files, commit/fast-forward main/push, verify exact local/remote/GitHub SHA and clean tree, then stop. No P14 publication is yet claimed.

## 2026-12-07: P14 authorized and integrated; verification active

- **Recovery:** resumed the named P13 session after its provider turn limit. Its remaining publication recordbf8881dwas already committed; main reviewed/pushed it and verified exact remote/GitHub SHA. Current user explicitly authorizes P14; stop before P15.
- **Changed:** D-043/[[2026-12-07-p14-tilemap-import]], optional tilemaps,45commands, exact transforms/dedupe/PNG-GID exports, native/snapshot/compositor/color/layer integration, tileset panel/stamp Tool and PNG slice-preview import. Existing clipboard-to-sprite type annotation adapts to optional tilemap data. No new dependency.
- **Evidence so far:**1558startup tests pass;31focused import/stamp tests,sevennewChromiumworkflows,lint207,nativefulltypecheck,fivebuilds,built45factory/tile/native/PNG/Tiled imports and26documentchecks pass. Main observed/fixed strict RasterImage PNG export and unnecessary resize during frame append. Current full unit run1603passes/oneisolatedimportlifecycle timeout; worker diagnoses it. Full88browser and independent source review are active. No P14 completion/publication claim.
- **Next:** finish regression/whole-suite/review, inspect final renders, update canonical/private closeout, explicitly stage/review/commit/push P14 and verify exact remoteSHA/clean tree. Physical hardware/other engines/maximum latency/heap remain unverified.

## 2026-12-07: P13 publication verified

- **Published:** reviewed code `70f862a69cd57708ef6122fba0e54d7fdb657093`, including P12code2628c15, was fast-forwarded to main and pushed. Local Git, remote main and GitHub's Git-ref API match exactly; the publication boundary is clean. All39published candidate hashes match the final audit.
- **Documentation:** independent audit accepted13changed Markdown files and checked25metadata records,240wikilinks,12local targets,twoanchors,agent parity and unchanged prompt/headless implementations. No material factual correction was required. Main checks this publication-status-only follow-up; product/test/build bytes remain unchanged.
- **Next:** stop before P14 and await explicit authorization. No worker remains active. No package release or hosted deployment occurred; verified checks and hardware/performance limits remain in [[TESTING]].

## 2026-12-07: P13 integrated and review repairs verified

- **Recovery:** resumed the named parent at its provider turn limit; both bounded workers had completed. Preserved timeline/frame tools and playback/onion/preview implementations. No worker remains active.
- **Changed:** integrated frame-aware App/layers/CanvasView, public timeline aliases, native timeline/tag/duration tools, transient playback/onion/preview and charcoal responsive styles. No new dependency or core implementation change. Main reproduced then repaired edit-dialog target drift, stale removed playback tags and Enter intercepting links (KI-034–036).
- **Verified:**1558unit tests/59files,81Chromiumcases,lint191,native root/all-package typechecks,fivebuilds,frozeninstall and built timeline/42factory imports pass. Actual desktop/375pxrenders inspected; in-app console has no errors. Vite635.53kBchunk warning, physical devices/other engines/peak heap remain disclosed. Timing test now measures from actual Play rather than pre-click actionability delay, without relaxing tolerance.
- **Next:** final documentation audit, reviewed staging/commit and authorized publication. Stop before P14. No publication is yet claimed.

## 2026-12-07: P13 authorized and in progress

- **Startup:** P12 committed2628c15, clean Git status and fresh1491unit tests pass. Read handoff/tasks/decisions/conventions. Current user authorizes P13 after P12; stop before P14.
- **Plan/integration:** [[2026-12-07-p13-timeline-animation]] and D-042 reuse existing commands/playback/compositor. Two bounded workers own timeline tools and playback/onion/preview. Main exposes existing timeline helpers, integrates selected-frame document targets and shared History, and preserves committed hover/picking independently from onion display.
- **Evidence:** two main integration tests observedRED (onion display absent, layer addition wrongly frame0), then52focused lifecycle/layer tests pass. Two actual-browser animation cases observedRED before timeline integration. Full P13 feature/check/review evidence remains pending; no completion/publication is claimed.

## 2026-12-07: P12 complete after review repairs

- **Review/repairs:** independent review reproduced four integration defects. Main observed all four regression cases fail before repairing missing-target Undo fallback, stale indexed color choices, null-selection clearing on groups, and native resize Fit content reset. All four now pass; KI-030–033 record evidence. No finding is deferred and no worker remains active.
- **Final checks:**1491unit tests/54files,71Chromiumcases,lint177,native root/all-package typecheck,fivebuilds,frozeninstall,built public palette/compositor imports/42factories and24document checks pass. Desktop/narrow and in-app frames inspected. Vite chunk-size warning, physical hardware/other engines/peak heap limits remain disclosed.
- **Next:** review staged content and commit P12. P13 is explicitly authorized next; stop before P14. Publication status remains separate from implementation completion.

## 2026-12-07: P12 recovery and integration

- **Recovery/authorization:** named previous session stopped at its provider turn limit after launching two panel workers. Both workers finished; their six files and shared contracts were preserved. Current user authorizes completing/repairing P12 then P13; stop before P14.
- **Changed:** public palette/compositor exports/aliases, minimal SetSpriteProperties structural command/tests, integrated color/palette/layer/properties panels, recent colors, safe group targets and dock controls. No dependency or raster/model algorithm rewrite. Fixed root scrolling after a reproduced native browser failure.
- **Verified so far:**1491unit tests/54files,68Chromium tests, lint177, native typecheck, five builds, frozen install and built public imports/42factories pass. Actual desktop/narrow/color/layer renders inspected. Final independent review reproduced four additional integration defects; regression/repair work is active. P12 remains uncommitted; P13 has not started.

## 2026-12-07: P11 publication verified

- **Published:** reviewed code `48ec95feecc3be6401a81581d306bb90bc41633e` was committed, fast-forwarded into main and pushed to public `34rns/Dottery`. Local Git, remote main and GitHub's Git-ref API match exactly; the publication boundary is clean. All 42 published candidate files match the verified manifest; source/test/build bytes remain unchanged after final checks.
- **Scope/evidence:** 1443 unit tests/51 files, 55 Chromium cases, lint166, native typechecks, five builds, frozen install, built public imports and production/document boundary checks pass. Source findings and audit corrections are repaired as recorded; the resize-preview limit remains disclosed. This follow-up changes publication status only. No package release or hosted deployment occurred.
- **Next:** stop before P12 and wait for explicit advancement. No implementation, review or audit worker remains active.

## 2026-12-07: P11 documentation accepted and completion recorded

- **Audit:** independent read-only documentation audit accepts after correcting two stale handoff claims: selection workflows are implemented and AddSprite is the sole core behavior extension. It verifies 40 candidate hashes, 23 document metadata records, 223 actual wikilinks, local Markdown links, agent parity, unchanged prompt and 26 public Markdown path/credential scans. Main checks the subsequent status/ledger-only delta; no product bytes changed.
- **Completion:** P11 is checked complete with 1443 unit tests/51 files, 55 Chromium tests and all recorded workspace/build/import/boundary checks passing. KI-025–027 repairs are verified by main's observed regressions; KI-028's cropped resize preview is explicitly disclosed. No independent post-repair source acceptance is invented.
- **Next:** stage/review/commit and publish the verified files, verify exact local/remote/GitHub SHA and clean boundary, then record publication. P12 remains gated; no worker remains active.

## 2026-12-07: P11 review findings repaired and final suites pass

- **Review/repairs:** independent review reproduced a small pasted layer losing pixels during Move and transform previews surviving window blur. Main's browser regression found floating paste lost on opening a transform dialog; after a partial focus repair, cancellation tracing established Strict Mode effect cleanup as the remaining cause. All three regressions were observed failing before their final repairs and now pass. Scale-preview cropping is explicitly disclosed. See KI-025–028.
- **Final evidence:** 1443 tests/51 files, lint166 files, native root/all-package typecheck, all five builds and 55 Chromium tests pass. Frozen install, built public imports/41 factories, production220-input/120-output boundary and 23-document checks pass. Remote/main/current HEAD still equal the P10 publication record, so integration adds no unseen base changes. Main verified repaired source; independent source review predates the final repairs.
- **Next:** final documentation audit, private closeout and reviewed commit/publication; stop before P12. No source reviewer remains active. Current status is not yet a publication claim.

## 2026-12-07: P11 resumed and current checks pass

- **Recovery:** resumed the named parent after its provider100-turn limit. Its actual user message authorizes finishing repairs then P11; no P12 work is authorized. Recovered the completed adapter worker's pasted-shift and clipboard notification fixes without duplicating implementation.
- **Verified:** fresh 1442 unit tests/51 files, lint166 files, native root/all-package typecheck, all five builds, frozen ignore-scripts install, 41 built registry factories/new public imports and 53 Chromium browser tests pass. Fixed four test-only tuple inference errors after reproducing them. Actual desktop/narrow renders, dialog bounds/focus and console checks pass. Vite's chunk warning and unverified physical hardware/other engines/peak heap remain disclosed.
- **Review/next:** the reviewer role failed authentication before starting; a replacement bounded read-only source reviewer is active. Update canonical/private closeout, accept/fix review findings, review staged files and publish P11; then stop before P12. No P11 completion/publication is yet claimed.

## 2026-12-07: P11 authorized and planned

- **Authorization/startup:** user explicitly requested finishing repairs and starting the next prompt. P10 remains complete at published code072fe0e/publicationc0aea44; clean main and fresh1266tests/47files pass. Read canonical handoff/tasks/decisions/conventions; no remaining P10 defect is known. Created `p11/selection-transform`; stop before P12.
- **Plan:** [[2026-12-07-p11-selection-transform]] and D-040 define transient masks, isolated floating/transform previews, command-backed clipboard/structural edits and destination-mapped symmetry/tile drawing. A minimal AddSprite core command is required for undoable new-sprite paste. Reuse all other core algorithms. Existing UI/interaction guidance favors native focusable controls and numeric keyboard alternatives to dragging. Implementation/verification are pending.

## 2026-12-07: P10 publication verified

- **Published:** reviewed P10 code `072fe0ea55161fb84a2def5f292129d106c9b71e` was committed, fast-forwarded into main and pushed to public `34rns/Dottery`. Local Git, remote main and GitHub's Git-ref API match exactly; the publication boundary is clean. All 33 committed files match the verified candidate; source/test bytes match final review and fresh checks.
- **Scope/evidence:** 1266 unit tests/47 files, 41 Chromium tests, lint on 154 files, native root/all-package typechecks, five builds, frozen install, built public imports and 22-document checks pass. All five review findings are repaired and accepted. This follow-up records publication only; physical hardware, other engines and maximum-size performance remain unverified. Edits remain in memory until later save/autosave prompts.
- **Next:** stop before P11 and await explicit advancement. No implementer or reviewer remains active; no package release or hosted deployment occurred.

## 2026-12-07: P10 resumed after final combined-pressure repair

- **Recovery:** the referenced parent stopped at its provider 100-turn limit. Recovered completed documentation acceptance and source rereview, which accepted the original four repairs but found Shift plus pressure-sensitive Pencil shrinking on zero-pressure release. The worker completed a shared Line/Pencil/Eraser repair afterward; no implementation was duplicated.
- **Changed:** added a native Shift-Pencil release browser regression to the existing Line case, recorded KI-024, and refreshed testing/session handoff documentation. Headless implementations remain unchanged. Prior accepted manifest matches 29 of 32 files; the three differences are tools source/tests and the browser regression.
- **Verified:** fresh 1266 unit tests/47 files, 41 Chromium tests, lint on 154 files, native root/all-package typechecks, five builds, frozen ignore-scripts installation and built public commands/raster/formats imports pass. Current 1000×700 in-app render inspected with no overflow, alerts or console errors. Physical hardware, other engines and peak memory remain unverified.
- **Final acceptance:** bounded independent reviewer passes 136 focused tests and exact Line/Pencil/Eraser probes covering preview/commit equality, raw paths, changed endpoints/modifiers, malformed releases, no-ops and undo/redo. All five findings are accepted with no material concern. Updated README, architecture, decisions, project brief, testing, issues, tasks, plan and handoff status; source hashes remain frozen. Reviewed commit/publication and exact SHA/clean-tree verification are next. Stop before P11.

## 2026-12-07: P10 final review defects repaired and acceptance rerun

- **Review/repairs:** final reviewer reproduced pressure-Line zero-release shrink, modifier-held Escape rejection, named palette color rejection and Shift-pencil retained arms. All four are repaired at their shared tool/canvas boundaries. Worker regressions observed RED→GREEN:4Shift/2pressure/6named plus3modifier lifecycle cases. Main actual-browser cases observe Shift/Ctrl-Escape/named failures before the repaired pass. No headless implementation change or finding deferral.
- **Verified:** fresh1199unit tests/47files, lint154, native root/all-package typechecks, five builds,40Chromiumbrowser tests, frozen ignore-scripts install, builtpublicsubpathimports and strictcoreboundary220/120 pass. Browser acceptance contains21P10cases plus all19P9cases. [[TESTING]] records exact evidence types and limitations.
- **Docs/next:** initial independent documentation audit matched31originalcandidate hashes and requested two low-severity corrections; center-limit and project-brief status now corrected. Source bounded repair rereview and final documentation delta acceptance remain pending, followed by commit/publication. Stop beforeP11.

## 2026-12-07: P10 implementation and browser acceptance verified

- **Changed:** added tool interface/engine and51tests, native coalesced pointer routing/capture and isolated renderer previews, same-sized commit camera retention, App history/revision/undo shortcuts, accessible tool/brush/color controls, public commands/raster subpaths with aliases, e2e drawing fixture and16browser drawing checks. No headless algorithm/model/history implementation or dependency change.
- **Verified:** fresh1172unit tests/47files, lint154files, native root/all-package typechecks, all five builds, frozen ignore-scripts install and35Chromiumtests pass. Built public subpath imports and22document prompt/parity/link/path checks pass. Desktop/narrow screenshots inspected and in-app desktop console is clear. [[TESTING]] separates real browser output from synthetic lifecycle evidence and records the resource-contention test timeout/quantization-oracle correction.
- **Repairs:** Pan+Alt guard fixed after both button regressions failed; original exact65,536sample release regression fixed by tool worker. Inherited browser resize-test race was observed directly and now awaits painted zoom. Final source review is active; documentation audit and publication remain pending. Both implementers are finished. P11 remains gated.

## 2026-12-07: P10 authorized and implementation started

- **Startup:** P9 publication record `b0275af816cc55441e7a693172b1d3a9ab78009b` matches local/remote/GitHub. Re-read canonical handoff/tasks/decisions/conventions and Git state; fresh1100unit tests/46files pass. Created `p10/drawing-input`; one temporary handoff-only recovery note was preserved.
- **Plan/work:** [[2026-12-07-p10-drawing-input]] and D-039 define standalone raster previews, core-command commit-on-release and one gesture/undo entry. Two bounded workers own tools and canvas folders; main owns public subpaths/aliases, controls, browser acceptance and docs. Local UI guidance confirms visible/unobscured keyboard focus. No P10 test result or feature is yet claimed verified; P11 remains gated.

## 2026-12-07: P9 publication verified

- **Published:** reviewed P9 code `74b8543850bee56d7ce0069818cf03347a837488` was fast-forwarded into main and pushed to public `34rns/Dottery`. Local Git, remote main and GitHub Git-ref API match exactly; the publication boundary is clean. This follow-up records publication only.
- **Next:** P10 drawing input is explicitly authorized and begins under its startup protocol. Stop before P11. No P10 implementation or later feature is claimed by this P9 record.

## 2026-12-07: P9 final reviews recovered and closeout verified

- **Recovery:** the referenced session stopped at its provider 100-turn limit after both final reviews completed. Read its actual user instruction, final source/repair review and documentation audit. Both report no remaining material findings; all 35 reviewed candidate SHA-256 values still match. No implementation or review was duplicated.
- **Verified:** fresh `pnpm test` passes 1100 tests/46 files; `pnpm lint` checks149files; native root/all-package `pnpm typecheck`, all five `pnpm build` targets, `pnpm install --frozen-lockfile --ignore-scripts` and all19Chromiumbrowser tests pass. Independent reviewer evidence adds92focusedtests,14,560camera cases,52placement/52fit cases and synthetic lifecycle recovery/cleanup. Other engines, physical hardware and peak memory remain unverified.
- **Changed/next:** status-only updates to README, tasks, testing, plan, session log and handoff accept completed P9. Stage/review/commit and publish P9 next, verify exact Git/GitHub SHA and clean tree, then implement the already authorized P10. Stop before P11; no P10 code exists at this boundary.

## 2026-12-07: P9 browser integration and repairs verified

- **Changed:** completed CanvasView/navigation and the existing shell/fixtures/config integration; added lifecycle and real-browser tests. Repaired KI-014–017 with observed regressions: inverse boundaries, intermediate backing allocation, native fractional placement and narrow Help clipping. D-038 records both-grid placement and explicit unsupported-scale limits. No core/document mutation or P10 behavior added.
- **Verified:** fresh `pnpm test`1100tests/46files, `pnpm lint`149files, native `pnpm typecheck`root/allpackages, all five `pnpm build`targets and frozen ignore-scripts install pass. Full `pnpm --filter @dottery/web test:e2e` passes19tests, including unchanged literal screenshot oracles at six DPRs. Native placement comparison repairs9/30failures to30/30passes; actual desktop/narrow screenshots inspected with no page errors/overflow. Core production220inputs/120outputs and built imports pass.
- **Review/limits:** final bounded repair/source review and documentation audit are pending. Initial reviewer role failed provider authentication before review; replacement reviewer reproduced two real defects now repaired. Other browser engines, physical input/display-scale changes and peak heap remain unverified. P9 publication remains pending; P10 is authorized after P9 closeout, P11 remains gated.

## 2026-12-07: P9 resumed; P10 authorized after completion

- **Recovery/authorization:** read the named session's actual messages and canonical memory. Previous parent stopped at its provider100-turn limit. Task1 camera/painter completed; CanvasView had never started. Preserve all existing P9 work. User explicitly authorizes completing P9 then P10; stop before P11.
- **Baseline:** startup docs, Git status/log and `pnpm test` run:1068tests pass in43files; App suite fails importing missing CanvasView. This is a partial implementation failure, not a passing baseline.
- **In progress:** bounded worker owns CanvasView/navigation; read-only reviewer checks existing camera/painter. Main adds browser navigation/hover/fit/resize/guide/narrow/checker checks alongside the existing exact four-DPR screenshot test. P9 completion/publication and P10 implementation are not yet claimed.

## 2026-12-07: P9 authorized and planned

- **Authorization/baseline:** user explicitly requested finishing P8 then starting the next prompt. P8 final publication record `f5b794f526cdcae43e987e913b433f83f074da61` matches local/remote/GitHub exactly with a clean tree. Session-start docs/Git checks and984tests/41files pass; created `p9/shell-canvas`. P10 remains gated.
- **Plan:** [[2026-12-07-p9-shell-canvas]] defines a dense dark shell, uniform physical-pixel camera/painter, navigation/lifecycle and actual screenshot-pixel tests. D-037 records fractional-DPR mapping and view-only scope. Existing core public APIs supply a read-only composite; no drawing/timeline behavior or new document mutation boundary. No P9 product code or dependency install yet; builder check is next.

## 2026-12-07: P8 publication verified; P9 authorized next

- **Published:** reviewed code `bbb08cc5f53f8710509d82277bc57a6d8abc42be` (`P8: native formats sheets animation and CLI export`) was fast-forwarded into `main` and pushed to public `34rns/Dottery`. Local Git, remote Git ref and GitHub API match exactly; the publication boundary is clean. The first push stalled in Git Credential Manager; its owned process tree was terminated and a retry with the existing GitHub CLI credential helper succeeded without global setting changes.
- **Evidence/scope:** P8 verification and review remain as recorded below and in [[TESTING]], including the clean-candidate checks. This follow-up records publication only. No editor, daemon/MCP, npm release or hosted deployment is claimed.
- **New authorization:** the user explicitly requested finishing P8 and starting the next prompt. Finish this publication-record commit, then begin P9 shell/canvas renderer under its session-start protocol. P10 and later remain gated.

## 2026-12-07: P8 complete after final review

- **Review:** fresh whole-P8 read-only review and documentation audit pass with no material specification, code-quality, integration or documentation findings. The reviewer independently matches all44candidate file hashes, inspects both built receipts and checks source/contracts/tests/compatibility/P9 gate; accepts the two subsequent clean-verification documentation additions. No scoped finding is deferred and no agent remains active.
- **Verified candidate:** 984 tests/41 files,133-file lint, native root/all-package typechecks, all five builds, frozen install and independent381groups/257artifacts pass both in the main checkout and a clean staged export. Production/doc/prompt/parity/path checks pass. [[TESTING]] records exact evidence, hashes and unverified scope.
- **Closeout:** P8 task is checked complete; only current-status documentation changes follow the reviewed source freeze. Commit/publication and exact remote SHA/clean-tree verification are next under standing authorization. Stop before P9; no later prompt is authorized.

## 2026-12-07: P8 implementation and scoped repairs verified

- **Changed:** new core formats PNG/container/native/export/sheet/slicing/animation modules and tests; ImportSpriteSheet schema/registry/history integration (40factories); public formats subpath and pinned gifenc1.0.3/pako3.0.3; real Node CLI/bin/package wiring and9filesystem tests; current architecture/conventions/decisions/README/agent parity/verification/plan/handoff docs. Existing model/root API/apps/transports remain compatible.
- **Repairs:** all four codec review defects were observed failing then fixed under D-036/KI-010–013: Buffer view offsets/ownership, stored ZIP copy before bounds, invalid stored-DEFLATE LEN/NLEN acceptance and maximum PNG self-import cap. Main and scoped reviewer independently confirm strict rejection/actual allocation paths/exact maximum PNG round trip. CLI review requested lasting partial-write/race tests; both now pass. Other scoped reviewers report no material findings.
- **Verified:** main full lint133files, root/all-package typecheck,984tests/41files, all five builds and frozen ignore-scripts install pass. Built-only381independent groups (including31import/history) plus257Pillow/ZIPchecks pass. Production220inputs/120outputs exclude Node/DOM/tests/helpers; source/built imports/CLI shebang and20-document metadata/links/prompt/parity/path checks pass. [[TESTING]] records exact digests and scope. The first external built run had a repeat0oracle default for requested1/3; corrected harness expectations then passed, no product change.
- **Clean candidate:** exported44staged files without dependencies/dist; frozen install,133-file lint, native typechecks,984tests, all five fresh builds and strict production boundary pass. A second independent built-only run passes381groups/257artifacts from the clean copy. An offline cache miss preceded the successful normal frozen install; no scripts or resolution changes were needed.
- **Not verified/next:** final whole-P8 review and publication remain pending. Heap/throughput, other platforms/engine importers, future UI/daemon/MCP/npm distribution and final licensing remain unverified/later scope. No P8commit/push or P9work yet. Complete final review, closeout memory, reviewed publication and SHA/clean-tree verification, then stop before P9.

## 2026-12-07: P8 authorized and planned

- **Authorization/baseline:** user said “next prompt” after P7 publication, authorizing P8 only. Read startup docs, verified clean main/log at `79d18e0`, passed `pnpm test` (793/793 in 34 files), created `p8/formats-export`. Stop before P9.
- **Plan:** [[2026-12-07-p8-formats-export]] separates PNG/native persistence, render/sheets/command-backed slicing, GIF/APNG and main-owned CLI/package wiring. Reuse fast-png/fflate; pinned MIT gifenc is selected for GIF/LZW writing, with its old release age recorded honestly. Distinct export RasterImage bounds avoid widening document dimensions. Bounded builder check is active; no P8 implementation/verification is claimed yet.

## 2026-12-07: P7 publication verified

- **Published:** reviewed P7 code `04a3a9ce1121cd43d07cf8dd0ab1d4dac1dc0412` (`P7: structure editing compositor and playback`) was fast-forwarded into `main`, retested with `pnpm test` (793/793 in 34 files), and pushed to public `34rns/Dottery`. Local Git, remote Git ref and GitHub Git-ref API match the exact code SHA; the publication boundary was clean. This follow-up records publication in canonical/private memory.
- **Scope:** 24 new structural commands, nested compositor/onion/cache and pure playback are complete with all recorded fixes/checks/review. No UI deployment, package release, PR or P8 implementation is claimed. Maximum-size performance/heap, future adapters/formats and final license remain as documented.
- **Next:** stop before P8 and wait for explicit advancement. No agent remains active; P7 work must not be redispatched.

## 2026-12-07: P7 complete after scoped and final review

- **Changed:** new core structure/compositor/timeline modules and tests; 24 strict command factories (39 total), raw pixel revision hooks and integration tests; test-helper build exclusion and inherited P6 test-only typing correction. Updated actual contracts, README/agent parity, task/verification/plan/handoff records. Models, dependencies, package-root API, apps and transports stay compatible.
- **Repairs:** main observed the two timeline contract regressions fail before exact BigInt cycle/remainder handling and removal of the frame cap. Strict build-boundary validation then observed helper emission; production now excludes helpers and the two generated artifacts are removed. D-032/KI-007–KI-009 record these repairs. No review finding is deferred.
- **Verified:** main full lint (112 files), native typecheck, 793 tests/34 files, all five builds and frozen install pass. Rebuilt independent 588 structure/replay/undo, 2520 rational render and 72824 timing cases pass. Production inputs/artifacts exclude tests/helpers (207/98), source scans/four built imports and docs/prompt/parity/path checks pass. Fresh final reviewer reports specification compliance with no material findings and separately passes 30 targeted cases plus strict production boundary.
- **Not verified/next:** maximum-size throughput/aggregate heap, cumulative frame render work, other platforms and future UI/adapters/native formats; indexed bakes remain palette-lossy and pair merge isolates blend context. No agent remains active. Review/stage/commit/publication and final private memory are next under standing authorization, then stop before P8.

## 2026-12-07: P7 resumed implementation and review checkpoint

- **Recovery:** resumed the named session's actual records and preserved existing task work. Compositor and timeline existed; structure/command implementation had never started. Fresh baseline passed 646 tests in 28 files. Bounded agents implemented structure helpers and command/history/cache integration with disjoint ownership; all 24 commands and 39 registry factories now exist.
- **Verified:** main freshly passes `pnpm lint` (112 files), native `pnpm typecheck`, `pnpm test` (793/793 in 34 files), `pnpm build` (all five), frozen install, and rebuilt independent 588 structure/replay/undo, 2520 exact-rational render and 72824 timing references. Docs record D-029–D-032 and actual APIs/limits; no model/dependency/root-export/app changes.
- **Review/remaining:** scoped review found two timeline limits inconsistent with the plan/model; both observed RED then GREEN after exact BigInt time/cycle handling and removal of the frame cap. Whole-P7 review is active. A stricter production-boundary check observed a test helper emitted in production; bounded build exclusion repair is pending. Commit/publication and final memory remain unfinished. P8 is gated.

## 2026-12-07: P7 authorized and started

- **Authorization/baseline:** user said “next prompt” after verified P6 publication. P7 only; stop before P8. Startup handoff/tasks/decisions/conventions, clean Git/log at `fefbbcf` and `pnpm test` (559/559 in 25 files) pass. Created `p7/structure-compositor`.
- **Plan:** [[2026-12-07-p7-structure-compositor]] defines 24 undoable structure commands, isolated-group RGBA compositing with indexed expansion/onion skins and runtime revision cache, plus pure variable-duration/tag playback. Reuse root patches and integer blend/scale helpers, no persisted model/dependency/UI changes. Bounded builder check is active; no P7 behavior verified at this checkpoint.

## 2026-12-07: P6 publication verified

- **Published:** reviewed code `fda3b45ea3557465585b121ea254f900fd80acfa` (`P6: color palettes and indexed image tools`) was fast-forwarded into `main`, retested with `pnpm test` (559/559 in 25 files), and pushed to public `https://github.com/34rns/Dottery`. Local Git, remote Git ref and GitHub Git-ref API exactly match; the code publication boundary was clean. This follow-up records publication in handoff/tasks/testing/plan/log only.
- **Scope/evidence:** all P6 helpers/formats/commands and both review repairs are complete; full checks and independent references are recorded below and in [[TESTING]]. No UI, hosted deployment, package release, PR or P7 implementation is claimed.
- **Next:** stop and wait for explicit P7 authorization. Canonical/private memory reflects P6 completion; no agent remains active.

## 2026-12-07: P6 complete after review repairs

- **Changed:** color/palette/image helpers and tests; six commands plus schema/registry, palette-aware replay locks and mixed history; exact fast-png/fflate pins; README/agent parity and canonical P6 status/contracts/testing/decisions/plan. New behavior is headless core only; P7 is not started.
- **Review repairs:** fresh independent review reproduced complete zlib streams with short/extra filtered PNG scanlines that the codec padded/truncated, plus false locked-content rejection for changes only to index zero's hidden RGB. Main watched 30 PNG and five command/root/field/history regressions fail, fixed exact inflated-size validation and canonical zero lock comparison, then passed affected suites. D-028 promotes already resolved fflate 0.8.3 for validation. All review findings are addressed; none deferred.
- **Verified:** final `pnpm lint` (92 files), `pnpm typecheck` (root/all packages), `pnpm test` (559/559 in 25 files), `pnpm build` (all five), and `pnpm install --frozen-lockfile` pass. Rebuilt independent probes pass 2,261 color/command cases, 80 PNGs plus CRCs/86 truncations/30 invalid inflated layouts, standard text fixtures/starter ownership, 640 indexed/dither/count cases and 6,144 effects. Production boundary/package imports and document/prompt/parity/path/credential-pattern checks pass; [[TESTING]] records digests.
- **Not verified:** maximum-size throughput/aggregate heap, exact adversarial inflation peak memory, other platforms/engines, actual UI/daemon/MCP/CLI and general/native formats; GPL/JASC alpha is deliberately lost and PNG supports bounded noninterlaced 8-bit strips. MIT remains provisional.
- **Next:** stage/review only P6 files, commit/publish under existing authorization, verify exact remote SHA/clean tree, and stop before P7. No implementation/review agent remains active.

## 2026-12-07: P6 implementation and integration checks

- **Changed:** new core `color/`, `palette/`, and `image/` helpers/tests; six new commands and schema/registry integration; palette-resolved structural replay locks; mixed structural/pixel history transactions. Updated exact dependency manifest/lockfile for fast-png 8.0.0, P6 plan, decisions, architecture, conventions, testing and current handoff. Models, package-root API, apps and transports are unchanged.
- **Verified:** main freshly ran `pnpm lint` (92 files), `pnpm typecheck` (root/all packages), `pnpm test` (524/524 in 25 files), `pnpm build` (all five targets). Independent built programs pass 2,259 color/command/replay/history cases, 80 independently encoded PNG strips plus CRC/86 truncation checks and literal text fixtures, 640 nearest/dither/count cases, and 6,144 exhaustive small effect cases. ES-only production inputs (197), emitted output without tests (78), four built package imports, frozen lockfile install, document integrity, agent parity, prompt bytes, and path/credential-pattern scans pass. See [[TESTING]] for digests and actual limits.
- **Evidence boundaries:** workers distinguish missing-module RED from observed behavioral regressions; all three are finished without commits. Fresh whole-P6 review is active. Throughput/aggregate heap, exact adversarial inflate peak memory, other OS/Node engines, UI/daemon/MCP/CLI/native formats and final licensing remain unverified/later scope.
- **Next:** resolve genuine review findings with failing-then-passing regressions, finalize canonical/private status, commit/publish reviewed P6, verify exact remote SHA/clean tree, stop before P7.

## 2026-12-07: P5 publication verified; P6 started

- **Published:** reviewed P5 `1b4309456b7f555405a4e5a17094208ae88c1fb4` was fast-forwarded into `main` and pushed. Local Git, remote Git ref and GitHub Git-ref API exactly match; integrated `pnpm test` passes 342/342. The only remaining untracked file at that boundary was the explicitly authorized P6 plan, excluded from the P5 commit.
- **P6 authorization/start:** user explicitly authorized P5 completion then P6. Created `p6/color-palettes` from published P5. Builder check refined patch-level palette locks, structural history transactions, complete remaps, exact helper types and bounded PNG decoding; incorporated in [[2026-12-07-p6-color-palettes]].
- **Work split:** bounded workers own color/palette modules, image algorithms, and command/patch/history integration. Main owns docs/dependency installation, independent references, reviews and publication. Installed exact `fast-png` 8.0.0 with two pure JavaScript transitive dependencies. No P6 implementation or verification is claimed yet. Stop before P7.

## 2026-12-07: P5 completion after review repair

- **Changed:** P5 selection/transform/symmetry modules and tests, command/raster mapping integration, Transform registry/history context boundaries, and project documentation. Added coupled selection Rotsprite after recovered review; D-022–D-024 record actual APIs and limits.
- **Review evidence:** both sparse multicolor defects fail before the fix in indexed/RGBA; 18 regressions pass afterward. Fresh repair reviewer reports ready with no material findings. The prior broad review additionally matched 10,000 flood and 2,500 wand reference cases.
- **Verified:** fresh `pnpm lint`, `pnpm typecheck`, `pnpm test` (342/342 in 19 files), `pnpm build` (all five targets), 4,414 independent built probes, 180 ordinary rotations, and 240 coupled sparse rotations with exact JSON replay/inversion pass. ES-only production boundary, document metadata/links, matching agent files, prompt byte integrity and path/credential-pattern scans pass.
- **Not verified:** maximum-size throughput/process heap, other OS/Node engines, actual editor input/UI or future adapters/native formats; license remains provisional. Selection rotation uses a combined 64 MiB tuple scratch budget rather than independent passes.
- **Next:** commit and publish reviewed P5, verify remote SHA, then implement the explicitly authorized P6. Stop before P7.

## 2026-12-07: P5 resumed; P6 authorized

- **Authorization:** finish the named session's active P5, then start and complete P6. This supersedes the earlier P6 gate only; stop before P7.
- **Recovery:** prior session reached its provider turn limit. Recovered the completed read-only review rather than duplicating the original implementation. Fresh baseline passes `pnpm test` (324/324), `pnpm lint`, and `pnpm typecheck`.
- **Review finding:** sparse multicolor selection Rotsprite independently scales content and membership, losing transformed pixels and clearing unrelated destinations. A bounded worker owns the coupled-sampling fix and regression tests; closeout remains pending.

## 2026-12-07: P5 selection and symmetry (in progress)

- **Authorization:** the user's “next prompt” advances from completed P4 to P5 only. P6 remains gated.
- **Baseline:** clean `main` at `35043c7`; session-start Git/log and `pnpm test` confirm 228 tests in 14 files. Created `p5/selection-symmetry`.
- **Plan:** [[2026-12-07-p5-selection-symmetry]] specifies packed sprite-space selection masks, pure bounds-only movement, exact transforms and genuine 8x Scale2x-based arbitrary rotation, serialized draw context, command-level symmetry/wrapping, and a fixed-cel Transform command. Selection/settings remain explicit transient editor state captured by each descriptor; no hidden global or project snapshot change.
- **Work split:** one bounded worker owns new selection/transform/symmetry helpers/tests; another owns command/raster integration/tests. Main owns docs, independent built probes, fresh whole-P5 review, and publication closeout. Helpers/integration have explicit shared interfaces; workers do not stage/commit/publish or advance prompts.
- **Verified:** the 228-test starting baseline only. P5 behavior is not implemented/verified/claimed complete at this checkpoint. Main must collect actual APIs/results, run independent checks/review, fix material findings, and finish project memory/publication before stopping.

### P5 implementation and verification checkpoint

- Both workers completed within ownership with no staging/commits/publication. Main inspected actual APIs and passes `pnpm test` (324/324), lint, typecheck, all builds, ES-only production boundary, and documentation/source-boundary checks.
- Independent built verification passes 4,414 mask/mapping/transform/context/atomicity/compatibility probes plus 180 arbitrary Rotsprite comparisons. Compatibility uses separately compiled original public P4 `35043c7`; geometry uses that original raster. See [[TESTING]] for counts, scope, digest, and oracle self-check correction.
- D-022/D-023 and architecture describe implemented selection context, fixed-cel Transform vs resized helpers, addressed offsets, source geometry before wrapping/clipping, deterministic sampling, and conservative work limits. Fresh whole-P5 read-only review is running; review/fixes and final memory/commit/publication remain pending.

## 2026-12-06: P4 publication verified

- **Published:** reviewed P4 commit `4e6d8ed373f773e89d36aed47807d29129488d08` (`P4: serializable commands and bounded history`) was fast-forwarded into `main` and pushed to public `https://github.com/34rns/Dottery`. No PR/package release or hosted editor deployment was created.
- **Verified:** integrated `pnpm test` passes 228/228; the merged tree exactly matches the reviewed commit. `git ls-remote` and GitHub's Git-ref API independently match the full local SHA. GitHub confirms public visibility/default `main`; the worktree is clean after push. Earlier lint/typecheck/build, replay/hash, production-boundary, and document checks remain applicable to unchanged code. This follow-up records publication and closes the plan.
- **Memory/boundary:** canonical handoff/tasks/testing/plan and private local Brain are updated. Stop before P5; no new prompt is authorized. Large-document performance, future adapters, native persistence, and final licensing remain unverified/planned as recorded above and in [[KNOWN_ISSUES]].

## 2026-12-06: P4 commands and history completion (resumed)

- **Authorization:** resume the named prior session and finish P4 only. Recovered its completed worker report; the worker made no commit/push. P5 remains gated.
- **Changed:** seven production modules and two co-located test files under `packages/core/src/commands` implement all eight commands, frozen JSON registry, atomic sparse/structural patches, inversion/replay, linked ownership, labeled non-nesting transactions, explicit stroke merges, and count/retained-byte limits. No dependency, model/raster, package-root export, UI, or transport behavior changed.
- **Review/fix:** fresh read-only review identified one material lock bypass: an unlocked owner/sibling could modify locked linked content. Centralized shared-byte lock validation now protects every affected cel and group ancestor. All eight new RGBA/indexed × direct/group-lock × owner/sibling regressions failed before the fix and pass afterward, including command/raw replay/history and unchanged-byte/identity/stack/memory checks. No other actionable finding was established. D-021 supersedes selected/owner-only checks in D-020.
- **Verified:** fresh `pnpm lint`, `pnpm typecheck`, `pnpm test` (228/228 in 14 files, 83 P4 tests), and `pnpm build` (all five targets) pass. A scoped formatter check initially rejected two new test layouts; they were corrected before the final green lint. Independent built ESM probes pass 800 deterministic replay/inversion cases and all 272 nonempty undo/redo steps, with SHA-256 equality and preserved linked/buffer identities. ES-only/no-Node/no-tests production boundary, documentation metadata/links, matching agent files, original prompt byte integrity, and path/credential-pattern scans pass. See [[TESTING]] for hashes and limits.
- **Documentation:** updated README, matching agent summaries, project brief, architecture, conventions, D-020/D-021, testing, known issues, tasks, plan, session log, and handoff; local Brain stays outside the repository.
- **Not verified:** maximum-size performance/peak heap, other OS/Node versions, later structural commands, UI/daemon/MCP/CLI integration, native formats, or finalized license. None is claimed by P4; the history budget covers serialized retained entries only.
- **Next:** commit the reviewed P4 result, fast-forward/publish under existing authorization, verify the exact remote SHA and clean worktree, record publication, and stop before P5.

## 2026-12-06: P4 commands and history (in progress)

- **Authorization:** the user's “next prompt” explicitly advances from completed P3 to P4 only. P5 remains gated.
- **Baseline:** clean `main` at `1b59c8b`; `git status`, `git log -5 --oneline`, and `pnpm test` confirm 145 passing tests in 12 files. Created `p4/commands` for the task.
- **Plan:** [[2026-12-06-p4-commands]] fixes cel-local explicit targets, reusable raster operations, validated JSON command/patch boundaries, atomic replay/batches, before/after patches, locks/links, labeled transactions, explicit stroke merging, and entry/memory limits. Existing dependencies/package-root API/model/raster/app code stay unchanged.
- **Work split:** one bounded worker owns `packages/core/src/commands/**` and its tests; main owns docs, independent verification, fresh read-only review and integration. No P4 implementation result is verified yet.
- **Next:** collect worker evidence; run full checks and built replay/hash tests, review/fix material findings, then update this entry with actual completion results before committing/publishing. Do not mark P4 complete based on the P3 baseline.

## 2026-12-06: Dottery rename

- **Task:** apply the user's selected name after finishing P3 (`49aa1ab`), without advancing to P4.
- **Changed:** root package `dottery`; workspaces `@dottery/{core,daemon,mcp,cli,web}`; dev filter, visible heading, browser title, root error, provisional license notice, maintained docs/frontmatter, and matching agent instructions. D-019 maps old prompt-pack package/CLI/extension names to Dottery while preserving the original pack and historical records. No document schema, stored data, raster implementation, dependency version, or lockfile change.
- **GitHub/publication verified:** repository rename to `34rns/Dottery` succeeded; API confirms public visibility and default branch `main`. Local origin is `https://github.com/34rns/Dottery.git`; description reports the completed P3 core and planned editor/daemon work. Rename commit `cc1d484` follows P3 `49aa1ab` and P2 `d6bd51a`. `main` fast-forwarded to that reviewed history; integrated tests pass 145/145. Push succeeded and GitHub's exact `main` SHA matches local `cc1d48494c4198ff0e18a3142c8f5ccd411f0a94`; worktree was clean after push. This documentation follow-up records the verified publication.
- **Verified:** existing render regression failed with expected Dottery/received PixelForge, then passes after rename. Frozen-lockfile install, lint, typecheck, all 145 tests, and all five builds pass. All four built `@dottery/*` ESM package-name imports resolve; all six manifests and production HTML title are correct. Live browser heading/title and screenshot show Dottery with no console errors. An initial import smoke used inappropriate CommonJS resolution; the ESM correction passes without code changes. A documentation-link verifier initially matched the literal inline-code `[[wikilinks]]` example; excluding code spans/fences verifies the actual links.
- **Not verified:** the later editor/CLI/daemon/MCP implementations, native format, performance, other OS/Node versions, finalized license, or package-name/trademark availability. No package release is made or claimed.
- **Next:** stop before P4 and wait for the user's explicit advancement. Canonical and local Brain handoffs are updated. The temporary QA preview stopped after its tool timeout; no editor server is intentionally left running.

## 2026-12-06: P3 raster completion (resumed)

- **Task:** finish P3 from the named interrupted session, then apply the user's selected name, Dottery. P4 remains gated.
- **Changed:** completed standalone buffer primitives, seven-mode straight-alpha compositing, Bresenham lines/polylines, square/circle/custom stamps, rectangles, midpoint ellipses/circles, scanline/global flood fill, pixel-perfect filtering, Bayer/checker/custom masks, dithered linear gradients, and ASCII fixture helpers. Geometry, rounding, modes, work guards, and ownership are documented in D-016 through D-018.
- **Review:** recovered the prior read-only peer review, which covered all 11 production raster files and four test files and reported one material defect: primitives/arrays supplied as options silently applied default drawing. Added a shared non-null/non-array object guard at the four option entry points. All 14 new operation/mode regressions failed because no exception was thrown before the fix; afterward they pass, including unchanged-byte checks and valid default options.
- **Verified:** `pnpm test` passes 145 tests in 12 files. `pnpm lint`, `pnpm typecheck`, and all five `pnpm build` targets pass. An initial lint check identified import ordering in the new test; that was corrected and lint rerun successfully. Prior independent bounded probes and exact-alpha comparisons are summarized in [[TESTING]].
- **Files touched:** `packages/core/src/raster/` (11 production and four test files), README, matching agent files, architecture/conventions/decisions/testing/tasks/handoff, and the P3 plan/session log. P2 model and package-root API remain unchanged in the P3 commit.
- **Not verified:** other OS/Node versions, measured performance, exhaustive fuzzing, UI drawing/input, commands/history, native file export, actual daemon/CLI/MCP behavior, or final licensing. Those remain in later prompts.
- **Next:** commit P3, complete the authorized Dottery rename in a separate commit, publish the reviewed P2/P3/rename result, verify GitHub, and stop before P4.

## 2026-12-06: P2 data model (resumed)

- **Task:** recovered the named prior session and its uncommitted `p2/data-model` work. User explicitly authorized finishing P2 and then P3; P4 remains gated.
- **Changed:** completed headless strict Zod schemas/types, validated model/buffer factories, IDs, independent clones preserving explicit links, and version-1 JSON/base64 snapshots. Added D-014/D-015 and updated architecture, conventions, testing, README, tasks, plan, and handoff. Dependency changes are limited to pinned Zod 4.6.7 and its lockfile resolution.
- **Files touched:** `packages/core/package.json`, `src/index.ts`, `src/model/{schemas,factories,clone,base64,serialization}.ts`, model/serialization tests, `pnpm-lock.yaml`, README, and required project-memory docs/plan. No UI, daemon, MCP, commands, or raster implementation changed in P2.
- **Resume baseline:** 73 tests passed, including the previous session's overlapping-view fix. Remaining initial lint failures were formatting/import order and were corrected without changing behavior.
- **Independent review:** read-only peer review found one important issue: distinct shared backing objects can alias the same bytes and bypass identity-based ownership validation. Reproduced with two mode-specific tests (expected rejection received acceptance), then rejected shared-memory-backed arrays in both runtime schemas. No other important/critical findings were reported.
- **Verified:** fresh `pnpm test` passes 75 tests in eight files; `pnpm lint`, `pnpm typecheck`, and all five `pnpm build` targets pass. Frozen-lockfile install, named built-package import/model snapshot smoke, production no-DOM/no-Node/no-tests file boundary, unchanged prompt pack, matching agent files, and Git whitespace checks pass. One initial inline Node smoke command failed because PowerShell stripped quotes; piping the same script through stdin passed.
- **Not verified:** other OS/Node versions, performance or fuzzing, native file formats, UI integration, commands/history, raster drawing, daemon/MCP/CLI behavior, or finalized licensing. None are claimed by P2.
- **Next:** commit P2, implement P3 as authorized, then publish the separately reviewed commits together. Stop before P4.

## 2026-12-06: P1 monorepo scaffold

- **Task:** P1 only, explicitly authorized by "next prompt". P2 is not authorized.
- **Changed:** added root pnpm/strict TS/Biome/Vitest configuration, ignore/editor settings, the provisional MIT-intent license notice, four version-only headless packages with checked tests and build declarations, and a minimal React/Vite page. Updated project docs and the bounded implementation plan.
- **Files touched:** root manifests/configuration/lockfile/LICENSE/README and matching agent summaries; `packages/{core,daemon,mcp,cli}` manifests, check/build tsconfigs, version entries, smoke tests; `apps/web` manifest/config/HTML/React entries/tests; relevant `docs` notes and plan. Brain remains outside the public repo.
- **Test-first evidence:** all six smoke assertions failed on the missing version exports/heading, then passed after the minimal implementation. No pixel or data-model behavior was added.
- **Verified:** `pnpm test` (6/6), `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm format`, and `pnpm install --frozen-lockfile` pass. Plain Node imports resolve all four built package-name exports; each headless `dist` contains only public JS and declaration entries. Live browser shows the PixelForge heading with no console errors; screenshot inspected.
- **Implementation choices:** D-011 pins tooling and scopes Biome to source/configuration to preserve Markdown/frontmatter/prompt text; D-012 separates checked tests from production output; D-013 enforces LF in Git to match the formatter/editor policy. Work stays in the existing clean checkout on a P1 task branch. No dependencies between packages are invented before needed.
- **Fresh-copy regression check:** an isolated Git export installed correctly but lint exposed CRLF conversion under Windows `core.autocrlf=true`; bytes confirmed staged/worktree LF versus exported CRLF. After adding `.gitattributes`, fresh snapshot tree `54199e0ab36e8c401534e12ff38615725f5fbb7f` preserves LF and passes frozen install, lint, typecheck, all six tests, and all five builds. No global Git settings changed; KI-003 is resolved.
- **Independent review:** a fresh general-agent peer review reported PASS with no findings across the complete P1 tree and documentation, including the LF fix; it confirmed both Git whitespace checks and the unchanged prompt pack. The dedicated reviewer could not start because its provider authentication failed; the substitute review completed read-only and did not rerun the main session's execution checks.
- **Publication verified:** commit `44515537d94a6bf45aa0a380da1550892b2a4c1a` (`P1: monorepo scaffold`) was fast-forwarded into `main`; all six tests passed on the integrated result. The public push succeeded and GitHub's branch SHA exactly matched local HEAD, with `private: false` and default branch `main`. The worktree was clean after that push; this follow-up records the result.
- **Not verified:** other platforms/Node versions, editor/data-model/raster/daemon/MCP/CLI functionality, performance, persistent e2e/CI, and finalized licensing. Those remain assigned to later prompts.
- **Next:** stop before P2 and wait for the user's instruction. See [[HANDOFF]] and [[TESTING]].

## 2026-12-06: P0 memory system

- **Task:** PROMPT 0 only, plus the user's authorized local Brain setup and public GitHub publication.
- **Changed:** created project rules, full feature scope, target architecture, D-001 through D-010, conventions, testing strategy, known limitations, planned MCP contract, AI workflow, all 24 future tasks, and the current handoff. Added a short public README and retained the supplied prompt pack.
- **Files touched:** `AGENTS.md`, matching `CLAUDE.md`, `README.md`, and `docs/{PROJECT_BRIEF,ARCHITECTURE,DECISIONS,CONVENTIONS,TESTING,KNOWN_ISSUES,MCP_TOOLS,AI_PLAYBOOK,TASKS,HANDOFF,SESSION_LOG,PROMPT_PACK}.md`. Local Brain notes are outside this repo.
- **Verified at start:** project folder was empty; Git initialized on `main`; no application manifest, test runner, or prior commit existed.
- **Final documentation checks:** the temporary external Node P0 verifier passed: 12 docs, 15 total project files, 24 ordered unchecked future tasks with empty owners, 10 decisions, resolved local links, matching agent files, and source prompt text preserved apart from declared metadata/navigation. The content scan found no token/private-key patterns or absolute machine paths. An independent read-only reviewer reported PASS with no findings.
- **Git verification:** `git diff --cached --check` passed for the reviewed 15-file allowlist before the bootstrap commit. No application code, vault content, or authentication artifacts were staged.
- **Publication verified:** commit `0507d17ff6ac4fa5d9449a813dc92437573cec97` (`P0: memory system`) was pushed to `https://github.com/34rns/pixelforge`. GitHub API confirmed public visibility (`private: false`), default branch `main`, and an exact local/remote SHA match; the working tree was clean after that push. A P0 follow-up records these results.
- **Not verified:** application lint/typecheck/tests/build, UI behavior, formats, pixel algorithms, daemon/MCP, and performance. These do not exist at P0. MIT licensing remains provisional.
- **Next:** stop after P0; start P1 only when the user explicitly instructs it. See [[HANDOFF]].

Related: [[TASKS]], [[TESTING]], [[DECISIONS]], [[KNOWN_ISSUES]].
