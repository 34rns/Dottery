---
name: dottery-handoff
description: Current verified state and the exact user-gated resume point
tags: [dottery, handoff, continuity]
updated: 2026-12-06
---
# Handoff

State: Dottery's P2 model is committed as `d6bd51a` and P3 raster algorithms as `49aa1ab`. The Dottery rename is applied locally and the public GitHub repository is now `34rns/Dottery`. All 145 tests and required workspace checks pass; integration/publication of these commits is the remaining closeout step.

**Authorization: on 2026-12-06 the user explicitly instructed this session to finish P3 and rename the project to Dottery. P4 and later are not authorized.**

**Naming:** app heading/browser title, root/workspace package names, maintained documentation, and provisional license notice use Dottery. D-019 maps the unchanged original prompt pack's working name to Dottery, `@dottery/*`, planned `.dottery` files, and the planned `dottery` CLI. Historical records retain their original names.

## Current state

- P0/P1 are public; P2 (`d6bd51a`) and P3 (`49aa1ab`) are reviewed and committed locally. Publication will include the separate P2, P3, and rename commits. The original [[PROMPT_PACK]] is unchanged.
- pnpm workspace: `packages/{core,daemon,mcp,cli}` and `apps/web`, with exact dependency pins, lockfile, strict TS, Biome, Vitest, ignore/editor config, and a provisional license notice.
- Core provides strict Zod schemas/types, validated factories, IDs, deep cloning, JSON/base64 snapshots with linked-cel sharing, and standalone raster algorithms. Other headless packages remain version-only; web renders a Dottery heading.
- The bounded P3 implementation agent completed `packages/core/src/raster`; main verified 145 tests, lint, typecheck, all builds, built raster imports and a seven-mode independent compositing oracle. Recovered read-only peer review found malformed options could draw; 14 new regressions failed before the fix and pass afterward. No other material finding was reported. History, actual daemon, CLI commands, and MCP behavior remain unimplemented. [[ARCHITECTURE]] separates current state from target design; D-014 through D-018 record core contracts.
- P1 passed independent peer review and was published on `main` as scaffold commit `4451553` plus publication follow-up `a6087ef`. The repository has now been renamed to `https://github.com/34rns/Dottery`; GitHub confirms public visibility and local origin uses the new URL.

## Verification and open problems

- Fresh P2 checks pass: `pnpm test` (75/75), `pnpm lint`, `pnpm typecheck`, `pnpm build`, frozen-lockfile install, named built ESM model roundtrip smoke, and production no-DOM/no-Node/no-tests type boundary. Independent review found only shared-memory aliasing; two new regressions failed before rejecting shared backing and the full suite passed afterward. See [[TESTING]].
- Renamed workspace checks pass: `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm test` (145/145), and `pnpm build`. All four built `@dottery/*` package-name ESM imports resolve and production HTML has the Dottery title. Live browser/screenshot confirms the Dottery heading/title with no console errors.
- KI-001 is resolved. MIT remains provisional (D-009 / KI-002). Tests cover the scaffold/model/snapshot boundary, not future editor behavior; cross-platform/other-Node checks are unverified.

## Exact next step

1. Commit the verified Dottery rename separately from P3.
2. Fast-forward `main` to the reviewed task branch, publish it, and verify exact remote SHA/public name and visibility. Complete the publication record and local Brain handoff.
3. Stop before P4. Only start P4 (commands and undo/redo) after the user's explicit authorization.

Setup: `pnpm install --frozen-lockfile`. Required end checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build`. Root script details are in [[CONVENTIONS]].

Related: [[PROJECT_BRIEF]], [[TESTING]], [[KNOWN_ISSUES]].
