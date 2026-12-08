---
name: dottery-handoff
description: Extension pack E0 verified; E1 reference data model next
tags: [dottery, handoff, continuity]
updated: 2026-12-08
---
# Handoff

P0–P24 are published at `a69a309b66dede359f5095f335dd0ed0d82ec3d6`. The user authorized [[EXTENSION_PROMPT_PACK]] E0–E26 in order, with verification before each advance. Extension work is on `dottery-extension`. E0 is complete: safe legacy filename migration, canonical MCP identity, and pack registration. Source review identified the need for race coverage and Save As guidance on filesystems without hard links; both are addressed. Final checks: 2,207 tests, lint, native typechecks, five builds, 61-tool wire contract, and identical built CLI PNG bytes from compatible `.pforge` and `.dottery` names. Next: E1 headless reference model, native migration, and injected image decoding. E24 prohibits publishing distribution or posting announcements; do not trigger a release tag.

## Published product baseline

- P20 `07ee9e27d5d3ca0144bf04eadbc867aca247e82a`: 19 deterministic helpers and guide layers.
- P21 `c51fe2315301b9fdc631203f608826f029e16fe4`: playbook, four prompts and palette/playbook resources.
- P22 `132528af53d883d8a186cf86c45ffc601c953072`: quality gates, properties, manual/MCP browser workflows and [passing hosted Ubuntu CI](https://github.com/34rns/Dottery/actions/runs/48041299702).
- P23 `184dd57851eb581fc001cc4d41ace466f098203d`: Aseprite conversion, MIT license, `dottery-0.1.0.tgz`, and Courier Crossing sample. [Hosted Ubuntu CI](https://github.com/34rns/Dottery/actions/runs/48043280283) passed and uploaded `dottery-local` and `test-reports`. P24 uses these exact application/test inputs.

## Verification

- `pnpm test:coverage --maxWorkers=4`: 2,203 passing tests in 98 files; core 98.39% lines, 96.63% statements, 99.63% functions and 93.67% branches.
- `pnpm lint`: 312 checked files. `pnpm typecheck` and `pnpm build`: all five workspaces pass. The Vite main-chunk warning persists.
- `pnpm --filter @dottery/web test:e2e`: 113 Chromium tests pass on the P23 application inputs. P24 reuses that run. The P23 installed-tarball smoke separately exercises the production web bundle and packaged MCP edit path.
- `node scripts/check-mcp-contract.mjs`: all 61 built tool names, exact schemas and documented examples pass. The document/reference check confirms all 41 brief items are audited (29 DONE, 12 PARTIAL); missing subfeatures are called out in their rows and the backlog.

Run the checks above before a follow-up; build before checking the MCP contract and avoid concurrent builds while stdio tests write dist. See [[TESTING]] and [[ASEPRITE]] for release and compatibility details. Bare `npx dottery` is unavailable because the package is not on npm; use the local tarball command in the README. Browser-native Open, shared filesystem recovery, additional browser/host validation and unmeasured performance remain tracked in [[AUDIT]] and [[KNOWN_ISSUES]].

Related: [[AUDIT]], [[TASKS]], [[SESSION_LOG]], [[DECISIONS]], [[MCP_TOOLS]], [[TESTING]], [[KNOWN_ISSUES]].
