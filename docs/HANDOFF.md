---
name: dottery-handoff
description: Current verified state and exact user-authorized resume point
tags: [dottery, handoff, continuity]
updated: 2026-12-07
---
# Handoff

State: P7 is complete, reviewed and published as `04a3a9ce1121cd43d07cf8dd0ab1d4dac1dc0412` on public `34rns/Dottery`/`main`, after fast-forward from `p7/structure-compositor`. Integrated main tests pass 793/793; local Git, remote Git ref and GitHub API match the exact code SHA with a clean publication boundary. This documentation follow-up records publication. See [[2026-12-07-p7-structure-compositor]].

**Authorization:** the user's “next prompt” advances from complete P6 to P7 only. Stop before P8. Reviewed project publication remains authorized.

## Verified state

- P1–P6 remain implemented/published. P7 adds 24 structural commands (39 total factories), owner/link preservation, dense frames/tags, canvas resize/scale/trim, isolated merge/flatten, nested-group compositing, tinted onion skins, runtime revision cache and pure playback. Models/dependencies/root exports/apps remain unchanged. D-029–D-032 and [[ARCHITECTURE]] record actual contracts.
- Scoped review found safe large elapsed times and arrays beyond 4096 frames were rejected. Both regressions were observed failing, fixed, and the 32-case timeline suite plus independent large-time checks pass. A stricter production boundary observed helper emission; build exclusion now fixes it. No finding is deferred, and no implementation/review agent remains active. Do not redispatch completed work.
- Main fresh `pnpm lint` (112 files), native root/all-package typecheck, tests (793/34 files), all five builds and frozen install pass. Independent rebuilt references pass 588 structure/replay/inversion/undo cases, 2520 exact-rational render cases and 72824 timing cases; [[TESTING]] records digests and scope. Production inputs/artifacts exclude tests/helpers (207 inputs/98 outputs); source scans/four built imports pass. Fresh final reviewer separately passes 30 targeted cases and confirms the strict build boundary.
- Maximum-size throughput/aggregate heap, cumulative render work across frames, other platforms/engines, actual UI/daemon/MCP/CLI and native formats remain unverified/later scope. Indexed bakes can lose palette colors and merge isolates pair blend context. MIT stays provisional (KI-002).

## Exact next step

1. Wait for the user's explicit instruction before P8. Resume/new chat alone does not authorize advancement; P7 implementation, reviews and publication are finished and must not be redispatched.
2. Once authorized, follow startup protocol and P8 in [[PROMPT_PACK]] for native/general image formats, exports and CLI work. No P8 implementation has started.

Commands: `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`. No preview server is needed for headless P7.

Related: [[TASKS]], [[TESTING]], [[DECISIONS]], [[KNOWN_ISSUES]].
