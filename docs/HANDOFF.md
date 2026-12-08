---
name: dottery-handoff
description: P23 verified; P24 audit follows publication
tags: [dottery, handoff, continuity]
updated: 2026-12-08
---
# Handoff

The user authorizes finishing all remaining prompts in order, with verification, review and GitHub publication after each. P22 is published at `132528af53d883d8a186cf86c45ffc601c953072`; local/remote/GitHub refs matched at a clean boundary and [hosted Ubuntu CI](https://github.com/34rns/Dottery/actions/runs/48041299702) passed. P23–P24 remain authorized. GitHub source publication does not authorize publishing to the npm registry.

## Current state

P23 implements Aseprite decoding, non-overwriting CLI conversion, the local runtime tarball, MIT licensing and the reproducible Courier Crossing sample. Review covered decoder budgets, link/palette semantics, safe output, loopback origin/asset boundaries and packaging. [[ASEPRITE]] records import compatibility and D-061 compares desktop approaches.

P23 local verification passes 2,203 tests in 98 files with core coverage, 113 Chromium cases, lint, typecheck, five builds, frozen install, sample byte reproducibility and a clean npm tarball installation. Production Chromium received exact MCP pixels from the installed package. CI is configured to publish the tarball artifact after passing tests; the P23 hosted result is checked after push. See [[TESTING]].

## Next step

1. Verify the P23 commit on local/remote/GitHub `main` and confirm a clean tree.
2. Complete P24's audit and backlog without adding application features; verify the live MCP contract and grid rules. P24 is the final authorized prompt.

Run `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test:coverage --maxWorkers=4` and `pnpm --filter @dottery/web test:e2e`. Keep stdio builds and CPU-heavy browser/unit runs separate. P20 installed-host evidence and P21 prompt/resource evidence remain in [[TESTING]].

Related: [[TASKS]], [[DECISIONS]], [[CONVENTIONS]], [[MCP_TOOLS]], [[TESTING]], [[KNOWN_ISSUES]], [[2026-12-08-p21-ai-playbook-prompts]].
