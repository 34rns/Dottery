---
name: dottery-handoff
description: P22 quality gates verified; P23 follows publication
tags: [dottery, handoff, continuity]
updated: 2026-12-08
---
# Handoff

The user authorizes finishing all remaining prompts in order, with verification, review and GitHub publication after each. P21 is published at `c51fe2315301b9fdc631203f608826f029e16fe4`. P23–P24 remain authorized. GitHub source publication does not authorize publishing to the npm registry.

## Current state

P22 adds seeded property and input-validation tests, complete manual and real MCP stdio browser flows, a core V8 coverage gate, and GitHub Actions CI. The review checked test oracles, pinned dependencies/actions, test isolation and clean-checkout build order. [[TESTING]] records commands and the two test infrastructure corrections.

Local checks pass: 2,198 unit tests in 97 files with coverage, 113 Chromium cases, lint (304 files), native root and package typechecks, all five builds, documentation and built 61-tool inventory. Core coverage: 98.80% lines, 97.26% statements, 99.74% functions and 94.57% branches. Hosted CI starts on push; verify its actual result before making a hosted-CI claim.

## Next step

1. Verify P22 on local and remote `main` with a clean worktree.
2. Implement P23 Aseprite import, local packaging, license and samples. Then complete P24's audit and backlog without adding features.

Run `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test:coverage --maxWorkers=4` and `pnpm --filter @dottery/web test:e2e`. Keep stdio builds and CPU-heavy browser/unit runs separate. P20 installed-host evidence and P21 prompt/resource evidence remain in [[TESTING]].

Related: [[TASKS]], [[DECISIONS]], [[CONVENTIONS]], [[MCP_TOOLS]], [[TESTING]], [[KNOWN_ISSUES]], [[2026-12-08-p21-ai-playbook-prompts]].
