---
name: dottery-handoff
description: Current verified state and exact user-authorized resume point
tags: [dottery, handoff, continuity]
updated: 2026-12-07
---
# Handoff

State: P8 is complete, reviewed and published. Code `bbb08cc5f53f8710509d82277bc57a6d8abc42be` on `main` matches the remote Git ref and GitHub API exactly; the publication boundary was clean. Main and a clean staged export pass 984 tests/41 files, lint133files, typecheck, all five builds, frozen install, production/doc checks and independent built exports/CLI. This documentation-only follow-up records publication. See [[2026-12-07-p8-formats-export]].

**Authorization:** after P8 review, the user explicitly said to finish it and start the next prompt. P9 is now authorized after this P8 publication closeout. P10 and later remain gated. Reviewed project publication remains authorized.

## Verified state

- P8 implements exact deterministic native ZIP round trips/migration hooks, general PNG, shared integer export preparation, five sheet layouts/Aseprite array/hash metadata, slicing and40thcommand `ImportSpriteSheet`, sequences, GIF/APNG and a real Node export executable. Models/root API/apps/transports stay compatible. D-033–D-036 record format/boundary/dependency choices.
- D-036/KI-010–013 repairs all four observed codec defects: Buffer/view ownership/offsets, stored ZIP copy before bounds, invalid DEFLATE LEN/NLEN acceptance and maximum PNG self-import cap. Main and independent scoped reviewer accept regressions/strict stream probes/maxPNG; no finding is deferred. All implementation/scoped/final reviewers are finished; do not redispatch them.
- Independent built-full harness passes381groups including31import/history cases, plus257Pillow/ZIPartifact checks. Built CLI runs all formats/tag/scale and validates output conflicts/input preservation. Production core220inputs/120outputs exclude Node/DOM/tests/helpers;20docs/prompt/parity/path checks pass. [[TESTING]] records digests, exact evidence and the corrected repeat expectation in the external harness.
- Total heap/throughput, other platforms/engines, actual engine importers and future editor/daemon/MCP/package distribution remain unverified. GIF alpha/colors/timing and indexed conversions have documented loss; filesystem cleanup is best effort. MIT remains provisional (KI-002/P23).

## Exact next step

1. Publish this P8 publication-record follow-up and verify its exact local/remote/GitHub SHA and clean tree. P8 source/full/built/scoped/final verification is complete; no open finding or active agent remains. Do not restart P8 implementation.
2. Start authorized P9 only: follow the session-start protocol, inspect the web scaffold and P9 prompt, then plan/build/verify the app shell and pixel-exact canvas renderer. Stop before P10.

Commands: `pnpm install --frozen-lockfile --ignore-scripts`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`. CLI help: `node packages/cli/dist/main.js --help`. No preview server is needed for headless P8.

Related: [[TASKS]], [[TESTING]], [[DECISIONS]], [[KNOWN_ISSUES]].
