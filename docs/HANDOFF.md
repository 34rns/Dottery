---
name: pixelforge-handoff
description: Current verified state and the exact user-gated resume point
tags: [pixelforge, handoff, continuity]
updated: 2026-12-06
---
# Handoff

State: P2 is committed as `d6bd51a`; P3 is complete with 145 tests and all required workspace checks passing on `p3/raster`. The independent review's one material finding is fixed.

**Authorization: on 2026-12-06 the user explicitly instructed this session to finish P3 and rename the project to Dottery. P4 and later are not authorized.**

**Naming follow-up:** Dottery is selected and the rename is authorized. Apply it after the separate P3 completion commit; no additional name selection is needed.

## Current state

- P0/P1 are public and P2 is committed locally as `d6bd51a` (`P2: validated document model and snapshots`). Publication will include the separate P2 and P3 commits after both stages pass. The original [[PROMPT_PACK]] is unchanged.
- pnpm workspace: `packages/{core,daemon,mcp,cli}` and `apps/web`, with exact dependency pins, lockfile, strict TS, Biome, Vitest, ignore/editor config, and a provisional license notice.
- Core now provides strict Zod schemas/types, validated factories, IDs, deep cloning, and JSON/base64 snapshots with linked-cel sharing. Other headless packages remain version-only; web renders a PixelForge heading.
- The bounded P3 implementation agent completed `packages/core/src/raster`; main verified 145 tests, lint, typecheck, all builds, built raster imports and a seven-mode independent compositing oracle. Recovered read-only peer review found malformed options could draw; 14 new regressions failed before the fix and pass afterward. No other material finding was reported. History, actual daemon, CLI commands, and MCP behavior remain unimplemented. [[ARCHITECTURE]] separates current state from target design; D-014 through D-018 record core contracts.
- P1 passed independent peer review with no findings, was committed as `4451553` (`P1: monorepo scaffold`), and was fast-forwarded into `main`. All six tests passed on the integrated result; GitHub confirmed the exact SHA and public visibility at `https://github.com/34rns/pixelforge`. This follow-up records that verified publication.

## Verification and open problems

- Fresh P2 checks pass: `pnpm test` (75/75), `pnpm lint`, `pnpm typecheck`, `pnpm build`, frozen-lockfile install, named built ESM model roundtrip smoke, and production no-DOM/no-Node/no-tests type boundary. Independent review found only shared-memory aliasing; two new regressions failed before rejecting shared backing and the full suite passed afterward. See [[TESTING]].
- The development page was checked live and visually; PixelForge heading present, no browser console errors. The temporary preview was stopped after QA; start it with `pnpm dev` when needed.
- KI-001 is resolved. MIT remains provisional (D-009 / KI-002). Tests cover the scaffold/model/snapshot boundary, not future editor behavior; cross-platform/other-Node checks are unverified.

## Exact next step

1. Commit the completed, reviewed P3 raster work separately from P2.
2. Apply the authorized Dottery name across the app, packages, maintained docs, and GitHub repository; preserve the original prompt pack and historical records with an explicit naming decision.
3. Verify the renamed result, finish docs/Brain, publish reviewed commits, verify remote state, and stop before P4.

Setup: `pnpm install --frozen-lockfile`. Required end checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build`. Root script details are in [[CONVENTIONS]].

Related: [[PROJECT_BRIEF]], [[TESTING]], [[KNOWN_ISSUES]].
