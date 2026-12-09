---
name: dottery-handoff
description: Dottery 0.1.0 published on GitHub with live Pages and media kit
tags: [dottery, handoff, continuity]
updated: 2026-12-09
---
# Handoff

P0–P24 are published at `a69a309b66dede359f5095f335dd0ed0d82ec3d6`. The user authorized [[EXTENSION_PROMPT_PACK]] E0–E26 in order, with verification before each advance. Extension work is on `dottery-extension`. E0 is verified at `97bee64` (2,207 tests, lint, typecheck, five builds, exact 61-tool wire contract, and matching CLI PNG bytes for both filename extensions).

E1 is verified at `2d8c8ad`: version-2 model/snapshot/ZIP, deduplicated SHA-256 content, automatic v1 migration, injected PNG decoding, and 2,246 passing tests. Both E1 reviews are resolved. Keep `samples/courier.dottery` as the genuine migration fixture.

E2 is verified at `99ec3c1` (2,304 coverage tests, 98.37% core lines, lint, native typecheck, five builds, exact MCP schemas and built raw-AddReference/PNG/Undo). MCP has 61 tools and 52 raw leaf descriptors.

E3 is verified at `3aefc8d` (2,319 coverage tests, 125 Chromium, all root gates). E4 reference assist is verified at `f5a32d6`: 2,346 tests in 110 files (98.35% core lines), four focused Chromium flows, lint, typecheck, five builds and exact MCP schemas. E24 prohibits publishing distribution or posting announcements; do not trigger a release tag.

E5 `813d9a3` is verified: 2,394 coverage tests in 114 files (98.35% core lines), 131 Chromium tests, lint/typecheck/five builds, frozen install, 72 exact MCP schemas and a fresh installed Windows tarball with real GIF adoption and shared Undo. The desktop Inbox capture was inspected.

E6 `52e2625` is verified: 2,419 tests in 115 files, 98.34% core line coverage, lint, typecheck, five builds and 74 exact MCP schemas/examples. SDK flows verify PNG/sheet pixels, palette limits, GIF timing and Undo. The browser UI was unchanged. No additional approval is needed to advance in order.

E7 live Watch mode is reviewed and verified: 2,461 tests in 117 files, 98.34% core lines, 132 Chromium cases, lint/typecheck/five builds and 74 exact MCP schemas. The Chromium/stdio flow proves intermediate drawing, Take over, history/Undo, Follow AI and final RGBA equality with the native PNG export. The rendered panel was inspected. Legacy sockets keep their original envelopes; no Patch1 or saved-document change.

E8 `66ba622` is verified: 2,485 tests, 98.34% core lines, frozen install, lint/typecheck/five builds, 74 MCP schemas, installed Headless/Watch byte parity and a local CI example run.

E9 Beginner mode is reviewed and verified: 2,496 tests in 121 files (98.34% core lines), 142 Chromium cases, lint/typecheck/five builds, 74 exact MCP schemas and the installed Windows tarball. Chromium verified the full fresh-profile tour through PNG download, native and reference intake, the 375px wizard, safe recovery/shared copies, and confirmed tour progress after resync. The installed smoke also changed launcher port and checked that Pro mode persisted; E8 output parity remains byte-exact.

E10 `a01575c` is reviewed and verified: 2,564 tests in 124 files (98.29% core lines), 145 Chromium cases, lint/typecheck/five builds, and all 74 MCP schemas. Real browser checks covered editable Walk/FPS/Undo, exact Phaser atlas downloads and ordered reference-frame imports. Engine sidecars and supported import instructions are in [[SHEET_MAKER]]; destination engine imports were not run.

E11 `5a90076` is reviewed and verified locally: 107 MCP tools, a single UI action registry, separate negotiated editor controls, one-Undo batches up to 10,000 leaves with dry runs, and lossless raw pixel runs. Review repairs fence stale selections, bound bulk raster work, avoid misleading staged revision predictions, and align sparse targets, onion ranges and guide offsets with the browser. [[CAPABILITY_MATRIX]] describes the browser-local presentation exceptions.

- `pnpm lint` (404 files), `pnpm typecheck`, and `pnpm test:coverage --maxWorkers=4` (2,630 tests in 128 files; 98.07% core lines) passed.
- `pnpm pack:local` built all five workspaces. `node scripts/check-mcp-contract.mjs --write` and `node scripts/check-mcp-contract.mjs` verified all 107 live schemas and examples. All 74 E10 tool names remain; only `dottery_apply_operations` changed its existing schema.
- `pnpm --filter @dottery/web exec playwright test` passed all 146 Chromium cases. The compiled stdio bridge drove the browser without an artwork revision or Undo entry. A fresh offline Windows install of the tarball passed `node scripts/check-headless.mjs`, including byte-exact headless/Watch PNG, sheet and GIF exports, typed scripts, and reference/Inbox intake.
- The existing Vite main-chunk size warning persists. Other browser engines and destination-engine imports were not run.

E12 `881e2f5` is reviewed and verified locally: one saved project brief, reusable styles attached by ID, and exact style reports. Independent review led to guarded brief updates, Undo retention, rule-specific reports and work limits, and draft preservation. Final: `pnpm lint` (412 files), `pnpm typecheck`, `pnpm test:coverage --maxWorkers=4` (2,671 tests in 131 files; 98.05% core lines), `pnpm pack:local` (five builds), `node scripts/check-mcp-contract.mjs` (112 exact live schemas and examples), and all 149 Chromium cases passed. The 375px Brief panel was visually inspected; other browser engines were not run. The Vite main-chunk warning remains.

E13 is reviewed and verified locally: single-PNG diagnostic sheets, context, signed ruler crops, isolated layers, color reports, animation overlays and temporary exact snapshot comparisons. Independent review led to aggregate layer and filmstrip work guards, intersection-only crops, matching comparison scales, and exact cropped canvas differences.

- `pnpm lint` (427 files), `pnpm typecheck`, `pnpm test:coverage --maxWorkers=4` (2,724 tests in 137 files; 97.97% core lines), `pnpm pack:local` (five builds), and `node scripts/check-mcp-contract.mjs` (120 live schemas and examples) passed.
- `pnpm --filter @dottery/web exec playwright test` passed all 149 Chromium cases. A compiled MCP stdio probe verified exact before/after PNG pixels and revision identities. A fresh offline Windows install passed `node scripts/check-headless.mjs` for headless/Watch export equality and reference/Inbox intake. The packaged skill is byte-identical to [[AI_PLAYBOOK]].
- Vision snapshots expire on eviction or daemon restart. Other browser engines were not run; the Vite main-chunk warning persists.

E14 is reviewed and verified locally: deterministic art critique across all ten categories and revision-guarded auto-fix for narrow raw-cel repairs. Review repairs protect placed tile edges, report detached pixels even when no edit is available, and check cyclic poses and exact palette continuity. The compiled SDK verified exact repair pixels and a single Undo restoring the original snapshot.

- `pnpm lint` (439 files), `pnpm typecheck`, `pnpm test:coverage --maxWorkers=4` (2,822 tests in 142 files; 98.00% core lines), `pnpm pack:local` (five builds), and `node scripts/check-mcp-contract.mjs` (122 live schemas and examples) passed.
- `pnpm --filter @dottery/web exec playwright test` passed all 149 Chromium cases. A fresh offline Windows install passed `node scripts/check-headless.mjs`. The packaged skill matches [[AI_PLAYBOOK]], including the five-pass quality gate. Other browser engines were not run; the Vite main-chunk warning persists.

E15 is reviewed and verified: eight original MCP art guides, six validated StyleBible JSON templates, and five staged prompts (13 total). Review clarified shared style IDs, winner style attachment, transition-tile joins, and oversized filmstrips. The final `pnpm test --maxWorkers=4` passed 2,849 tests in 144 files. Lint, typecheck, `pnpm pack:local`, and all 122 existing tool schemas passed. A fresh offline Windows install verified the eight guides byte-for-byte, all six presets, and 13-prompt discovery. No browser suite was rerun; the installed Watch smoke passed. No model-driven art run was performed.

E16 is reviewed and verified: read-only AI status, checklist and layer notes; checkpoint decisions with before/after images; named snapshot history, independent variants and promotion; and editor-controlled scope and priority STOP. Review fixes fence queued and detached edits, protect scope including linked placements, allow narrowly scoped sparse cel creation, and undo exact stage-added locks without overwriting user edits. Review history and controls are daemon-session state; variant artwork is native document data.

- Final `pnpm test:coverage --maxWorkers=4`: 2,897 passing tests in 149 files, 97.95% core lines. `pnpm lint` (459 files), `pnpm typecheck`, `pnpm pack:local` (five builds), and `node scripts/check-mcp-contract.mjs` (135 exact schemas and examples) passed. E15's 122 tool schemas are unchanged.
- All 151 Chromium cases passed before the painted-frame thumbnail refinement; the final build passed all 11 AI review and live-sync cases. `node scripts/check-headless.mjs` passed on a fresh offline Windows install, including the installed named snapshot tools. Desktop and 375px screenshots were inspected. Other browser engines were not run; the existing Vite chunk warning persists.

E17 `4b259d3` is reviewed and verified: 2,928 coverage tests at two workers, lint/typecheck/five builds, 140 exact MCP schemas, and four final AI review Chromium cases. The initial full 153-case Chromium suite passed before review fixes. Pins persist on export-excluded guides, and detached proposals require editor approval.

E18 `490b45a` is reviewed and verified: 2,955 tests, three focused Chromium replay cases, lint, typecheck, local build and all 140 MCP schemas. The final audit-retention reader also passed 11 targeted tests. Native save/replay reconstitutes exact PNG pixels, standalone edits continue audited files, and restore checks the displayed revision. Earlier entries can become metadata-only as the bounded replay window advances.

E19 `b6d372c` brand assets are verified: `pnpm brand:build` draws the source mark with the local Dottery CLI; the generated SVG matches the raster grid at 16, 32, and 128 px. The final lint, typecheck, local pack, 140 MCP schemas, and installed Watch smoke passed. The packaged browser served the header SVG and manifest icons, and CLI help displayed the mark.

E20 `69f46ed` passed `pnpm screenshots`, lint, typecheck, 140 MCP schema checks, and the 2,955-test startup suite. The local CLI rebuilds Lantern Trail byte-for-byte. All 18 PNGs and four GIFs were inspected; atlas, tileset and wizard shots were recaptured after visual review. CI regenerates and uploads the media without committing; hosted CI has not run on this local branch.

E21 `d8f7c15` is verified locally. A clean local clone passed the frozen install, `pnpm pack:local`, both documented launch modes via the tarball, a detached PNG render and the sample JSON script. Chromium opened Courier Crossing as a shared project; all three README configurations connected via the MCP SDK and discovered 140 tools. All 32 relative paths resolved. `pnpm lint`, `pnpm typecheck`, and `pnpm test --maxWorkers=2` (2,955 tests) passed. The desktop clients themselves were not exercised.

E22 `d77bd94` adds the repository policies, issue and PR forms, citation, contributor drafts, label list, dependency updates, CI contract gate and maintainer setup instructions. Lint, build, typecheck, all 2,955 tests, 140 MCP contracts, actionlint, the CFF 1.2 schema, form checks, local links and social preview dimensions passed. Hosted settings, issues, Discussions, and workflows for the extension were not applied.

E23 `79992ca` is verified: 17 static Pages routes, 30 internal links and a real standalone Lantern Trail save with no daemon or upload requests. Lighthouse mobile performance/accessibility/best practices/SEO: home 100/100/100/100, MCP guide 99/100/100/100, demo 95/100/100/100. Heading and frame-label audits passed after repair. The workspace suite passed 2,955 tests before the final label markup; final lint, build, typecheck and all 31 focused Chromium cases passed. Actionlint and 140 MCP schemas passed. Pages was previewed locally.

E24 `4958634` is verified locally: the generated npm manifest includes distribution metadata and the matching MCP registry name, a clean `npx --package` render produced a 128 px PNG, and the fresh offline install passed `scripts/check-headless.mjs`. The official Registry schema, 140 MCP tools, lint/typecheck/five builds and 2,955 tests passed. The gallery renders original CC0 artwork and passed the updated 18-route/32-link browser gate. Distribution and launch materials are drafts; Reddit blocked community rule pages, so those drafts are held for live rule review.

E25 `8729abf` is verified locally. `pnpm release:prepare v0.1.0` generated the audited CLI tarball, web ZIP, release notes and `SHA256SUMS` under `dist/release-assets/v0.1.0/`. The npm offline dry run, fresh installed doctor and Watch/headless smoke, extracted web ZIP in Chromium, 18-route site, workflow lint and Compose config passed. Final root gates: lint, typecheck, all five builds, 2,955 coverage tests (97.83% core lines), 156 Chromium cases, and 140 exact MCP contracts. The Docker build context produced the tarball locally; container startup requires a Docker engine. [[RELEASING]] records the verification and remaining hosted checks.

E26 completes the extension pack. [[AUDIT_EXTENSION]] records each result and [[TASKS#Extension audit backlog]] ranks the remaining work. Fresh lint, typecheck, build, 2,955 coverage tests (97.83% core lines), 156 Chromium cases, 140 exact MCP contracts, clean-clone installs, installed Watch/headless export hashes, 18 site routes, local Lighthouse and dependency/credential review are recorded. The assistant's Sedge study uses real MCP and has verified Idle/Walk GIFs; the scoped artwork critique had zero high findings, while full reference comparison retained 30 high background-distance reports. Public About and Pages have not been applied.

**Publication:** The user approved the GitHub release and repository presentation. [GitHub v0.1.0](https://github.com/34rns/Dottery/releases/tag/v0.1.0) points to `69c7ec8`; all four hosted asset digests match the reviewed files. GitHub About now uses the approved description, topics and [docs homepage](https://34rns.github.io/Dottery/). [Pages run 48301217494](https://github.com/34rns/Dottery/actions/runs/48301217494) passed and Chromium opened the public [browser demo](https://34rns.github.io/Dottery/app/). npm and registry submissions remain separate. The first main CI ran four coverage workers and hit test/daemon deadlines; the follow-up serializes that coverage job. No extension prompts remain.

## Published product baseline

- P20 `07ee9e27d5d3ca0144bf04eadbc867aca247e82a`: 19 deterministic helpers and guide layers.
- P21 `c51fe2315301b9fdc631203f608826f029e16fe4`: playbook, four prompts and palette/playbook resources.
- P22 `132528af53d883d8a186cf86c45ffc601c953072`: quality gates, properties, manual/MCP browser workflows and [passing hosted Ubuntu CI](https://github.com/34rns/Dottery/actions/runs/48041299702).
- P23 `184dd57851eb581fc001cc4d41ace466f098203d`: Aseprite conversion, MIT license, `dottery-0.1.0.tgz`, and Courier Crossing sample. [Hosted Ubuntu CI](https://github.com/34rns/Dottery/actions/runs/48043280283) passed and uploaded `dottery-local` and `test-reports`. P24 uses these exact application/test inputs.

## Published baseline verification

- `pnpm test:coverage --maxWorkers=4`: 2,203 passing tests in 98 files; core 98.39% lines, 96.63% statements, 99.63% functions and 93.67% branches.
- `pnpm lint`: 312 checked files. `pnpm typecheck` and `pnpm build`: all five workspaces pass. The Vite main-chunk warning persists.
- `pnpm --filter @dottery/web test:e2e`: 113 Chromium tests pass on the P23 application inputs. P24 reuses that run. The P23 installed-tarball smoke separately exercises the production web bundle and packaged MCP edit path.
- `node scripts/check-mcp-contract.mjs`: all 61 built tool names, exact schemas and documented examples pass. The document/reference check confirms all 41 brief items are audited (29 DONE, 12 PARTIAL); missing subfeatures are called out in their rows and the backlog.

Run the checks above before a follow-up; build before checking the MCP contract and avoid concurrent builds while stdio tests write dist. See [[TESTING]] and [[ASEPRITE]] for release and compatibility details. Bare `npx dottery` is unavailable because the package is not on npm; use the local tarball command in the README. Browser-native Open, shared filesystem recovery, additional browser/host validation and unmeasured performance remain tracked in [[AUDIT]] and [[KNOWN_ISSUES]].

Related: [[AUDIT]], [[TASKS]], [[SESSION_LOG]], [[DECISIONS]], [[MCP_TOOLS]], [[TESTING]], [[KNOWN_ISSUES]].
