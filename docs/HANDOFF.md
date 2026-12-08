---
name: dottery-handoff
description: Prompt pack complete; final audit and follow-up backlog
tags: [dottery, handoff, continuity]
updated: 2026-12-08
---
# Handoff

All implementation prompts P0–P23 are complete. P24 closes the prompt pack with [[AUDIT]], the [prioritized backlog](TASKS.md#backlog), the exact MCP wire schema reference, and corrected architecture/tool documentation. No application feature changes in P24. The backlog is not authorized work; await an explicit new request.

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
