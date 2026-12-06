---
name: pixelforge-handoff
description: Current verified state and the exact user-gated resume point
tags: [pixelforge, handoff, continuity]
updated: 2026-12-06
---
# Handoff

State: P2 data model complete, with 75 passing tests, required checks green, and the independent review finding fixed. Next: P3, already authorized.

**Authorization: the user explicitly instructed this session to finish P2 and then start P3. P4 and later are not authorized.**

## Current state

- P0/P1 are committed; P2 is ready for its reviewed commit on `p2/data-model`. Publication will include the separate P2 and P3 commits after both stages pass. The original [[PROMPT_PACK]] is unchanged.
- pnpm workspace: `packages/{core,daemon,mcp,cli}` and `apps/web`, with exact dependency pins, lockfile, strict TS, Biome, Vitest, ignore/editor config, and a provisional license notice.
- Core now provides strict Zod schemas/types, validated factories, IDs, deep cloning, and JSON/base64 snapshots with linked-cel sharing. Other headless packages remain version-only; web renders a PixelForge heading.
- Raster tools, history, actual daemon, CLI commands, and MCP behavior remain unimplemented. [[ARCHITECTURE]] separates current state from target design; D-014/D-015 record P2 contracts.
- P1 passed independent peer review with no findings, was committed as `4451553` (`P1: monorepo scaffold`), and was fast-forwarded into `main`. All six tests passed on the integrated result; GitHub confirmed the exact SHA and public visibility at `https://github.com/34rns/pixelforge`. This follow-up records that verified publication.

## Verification and open problems

- Fresh P2 checks pass: `pnpm test` (75/75), `pnpm lint`, `pnpm typecheck`, `pnpm build`, frozen-lockfile install, named built ESM model roundtrip smoke, and production no-DOM/no-Node/no-tests type boundary. Independent review found only shared-memory aliasing; two new regressions failed before rejecting shared backing and the full suite passed afterward. See [[TESTING]].
- The development page was checked live and visually; PixelForge heading present, no browser console errors. The temporary preview was stopped after QA; start it with `pnpm dev` when needed.
- KI-001 is resolved. MIT remains provisional (D-009 / KI-002). Tests cover the scaffold/model/snapshot boundary, not future editor behavior; cross-platform/other-Node checks are unverified.

## Exact next step

1. Commit the reviewed P2 allowlist and retain its verification evidence.
2. Execute P3 as already authorized. Keep P2 and P3 commits distinct; publish the reviewed results together.
3. P3 implements only `packages/core/src/raster` plus required memory docs. No UI, commands, or P4 work. Stop after P3 and await new authorization.

Setup: `pnpm install --frozen-lockfile`. Required end checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build`. Root script details are in [[CONVENTIONS]].

Related: [[PROJECT_BRIEF]], [[TESTING]], [[KNOWN_ISSUES]].
