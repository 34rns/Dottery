---
name: dottery-known-issues
description: Verified limitations, blockers, and explicitly tracked follow-up work
tags: [dottery, issues, verification]
updated: 2026-12-07
---
# Known issues

No known defect remains in the implemented P1–P7 scope after the recorded checks and review fixes. Planned editor features remain in [[TASKS]] rather than being presented as implemented. New TODOs must link to an entry here with scope, impact, next action, and verification.

| ID | State | Limitation and impact | Next action / resolution evidence |
| --- | --- | --- | --- |
| KI-001 | Resolved in P1 | P0 lacked executable lint, typecheck, tests, and build. | P1 supplies and passes all required root checks; see [[TESTING]] and [[SESSION_LOG]]. |
| KI-002 | Open until P23 | MIT remains provisional; `LICENSE` is explicitly a non-operative intent placeholder. | Follow D-009 in [[DECISIONS]]; keep packages private/UNLICENSED until valid final text and attribution are chosen at P23. |
| KI-003 | Resolved in P1 | Windows Git CRLF conversion made lint fail in a fresh exported copy despite a green LF worktree. | `.gitattributes` enforces LF; a new clean export preserves LF and passes frozen install, lint, typecheck, 6 tests, and all five builds with `core.autocrlf=true`. See D-013. |
| KI-004 | Resolved in P5 | Separate multicolor/membership Rotsprite passes could clear unrelated pixels or discard rotated selection colors. | D-024 couples membership/color sampling. Both defects observed RED then GREEN; 18 regressions and 240 independent sparse rotation/replay cases pass. Fresh read-only repair review reports no material findings. |
| KI-005 | Resolved in P6 | PNG codec padded incomplete inflated scanlines and ignored extra bytes, silently manufacturing/truncating palette colors despite valid chunks/CRCs. | D-028 validates actual filtered length before decoding. Thirty short/extra gray/RGB/indexed/gray-alpha/RGBA strip regressions observed RED then GREEN; independent malformed-layout probes pass. |
| KI-006 | Resolved in P6 | Changing only transparent index zero's hidden RGB falsely rejected palette commands/raw replay behind locks. | Command/replay checks now honor canonical zero expansion. Five command/root/field/history regressions observed RED then GREEN; used positive-alpha recoloring still rejects. |
| KI-007 | Resolved during P7 startup | P6's PNG test chunk default inferred a narrower ArrayBuffer-backed argument than its stored-zlib helper's Uint8Array return; native typecheck failed despite earlier compressed output reporting success. | Explicit Uint8Array parameter annotation fixes the test-only mismatch. Native full `pnpm typecheck` now passes; P7 typechecks use native output. |
| KI-008 | Resolved in P7 | Playback rejected finite large times even when the finished state/cycle was safe, and imposed an unrelated 4096-frame cap absent from the model/plan. | Both regressions observed failing; finite-time validation, exact BigInt whole-millisecond division, safe-cycle checks and larger dense arrays now pass. Full 793-test suite, 72,824 independent timing cases and fresh review pass. D-032 records the corrected contract. |
| KI-009 | Resolved in P7 | New structure test helpers were included in production compiler inputs/emitted artifacts. | Strict boundary check observed the helper leak; production excludes `src/**/test-utils.ts`, while normal typechecking still includes it. Two stale generated artifacts removed; rebuilt 207 inputs/98 outputs exclude tests/helpers. Main and independent review confirm the repair; all builds pass. |

Publication status and local authentication blockers belong in [[HANDOFF]] and the private Brain notes; never put credentials or machine-specific authentication output in this file.

Related: [[HANDOFF]], [[TESTING]], [[TASKS]].
