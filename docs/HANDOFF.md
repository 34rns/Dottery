---
name: dottery-handoff
description: E7 verified; E8 headless mode next
tags: [dottery, handoff, continuity]
updated: 2026-12-08
---
# Handoff

P0–P24 are published at `a69a309b66dede359f5095f335dd0ed0d82ec3d6`. The user authorized [[EXTENSION_PROMPT_PACK]] E0–E26 in order, with verification before each advance. Extension work is on `dottery-extension`. E0 is verified at `97bee64` (2,207 tests, lint, typecheck, five builds, exact 61-tool wire contract, and matching CLI PNG bytes for both filename extensions).

E1 is verified at `2d8c8ad`: version-2 model/snapshot/ZIP, deduplicated SHA-256 content, automatic v1 migration, injected PNG decoding, and 2,246 passing tests. Both E1 reviews are resolved. Keep `samples/courier.dottery` as the genuine migration fixture.

E2 is verified at `99ec3c1` (2,304 coverage tests, 98.37% core lines, lint, native typecheck, five builds, exact MCP schemas and built raw-AddReference/PNG/Undo). MCP has 61 tools and 52 raw leaf descriptors.

E3 is verified at `3aefc8d` (2,319 coverage tests, 125 Chromium, all root gates). E4 reference assist is verified at `f5a32d6`: 2,346 tests in 110 files (98.35% core lines), four focused Chromium flows, lint, typecheck, five builds and exact MCP schemas. E24 prohibits publishing distribution or posting announcements; do not trigger a release tag.

E5 `813d9a3` is verified: 2,394 coverage tests in 114 files (98.35% core lines), 131 Chromium tests, lint/typecheck/five builds, frozen install, 72 exact MCP schemas and a fresh installed Windows tarball with real GIF adoption and shared Undo. The desktop Inbox capture was inspected.

E6 `52e2625` is verified: 2,419 tests in 115 files, 98.34% core line coverage, lint, typecheck, five builds and 74 exact MCP schemas/examples. SDK flows verify PNG/sheet pixels, palette limits, GIF timing and Undo. The browser UI was unchanged. No additional approval is needed to advance in order.

E7 live Watch mode is reviewed and verified: 2,461 tests in 117 files, 98.34% core lines, 132 Chromium cases, lint/typecheck/five builds and 74 exact MCP schemas. The Chromium/stdio flow proves intermediate drawing, Take over, history/Undo, Follow AI and final RGBA equality with the native PNG export. The rendered panel was inspected. Legacy sockets keep their original envelopes; no Patch1 or saved-document change.

Next is E8 alone, the headless prompt in [[EXTENSION_PROMPT_PACK]]. Start from the verified E7 commit. Add the packaged `serve --headless` / `serve --watch` entry, bounded `run` scripts with leaf commands, CLI render/sheet/GIF/refs/inbox access and the headless/Watch comparison. Reuse the existing loopback daemon and command boundaries. Test true headless versus an open UI on the same script and compare output bytes; check pure Node imports, the installed package entry and root gates before E9. End this long context at the verified E7 boundary; E8 implementation has not started.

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
