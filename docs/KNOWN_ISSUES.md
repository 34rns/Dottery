---
name: dottery-known-issues
description: Verified limitations, blockers, and explicitly tracked follow-up work
tags: [dottery, issues, verification]
updated: 2026-12-07
---
# Known issues

No known defect remains in the implemented P1–P6 scope after the recorded checks and review fixes. Planned editor features remain in [[TASKS]] rather than being presented as implemented. New TODOs must link to an entry here with scope, impact, next action, and verification.

| ID | State | Limitation and impact | Next action / resolution evidence |
| --- | --- | --- | --- |
| KI-001 | Resolved in P1 | P0 lacked executable lint, typecheck, tests, and build. | P1 supplies and passes all required root checks; see [[TESTING]] and [[SESSION_LOG]]. |
| KI-002 | Open until P23 | MIT remains provisional; `LICENSE` is explicitly a non-operative intent placeholder. | Follow D-009 in [[DECISIONS]]; keep packages private/UNLICENSED until valid final text and attribution are chosen at P23. |
| KI-003 | Resolved in P1 | Windows Git CRLF conversion made lint fail in a fresh exported copy despite a green LF worktree. | `.gitattributes` enforces LF; a new clean export preserves LF and passes frozen install, lint, typecheck, 6 tests, and all five builds with `core.autocrlf=true`. See D-013. |
| KI-004 | Resolved in P5 | Separate multicolor/membership Rotsprite passes could clear unrelated pixels or discard rotated selection colors. | D-024 couples membership/color sampling. Both defects observed RED then GREEN; 18 regressions and 240 independent sparse rotation/replay cases pass. Fresh read-only repair review reports no material findings. |
| KI-005 | Resolved in P6 | PNG codec padded incomplete inflated scanlines and ignored extra bytes, silently manufacturing/truncating palette colors despite valid chunks/CRCs. | D-028 validates actual filtered length before decoding. Thirty short/extra gray/RGB/indexed/gray-alpha/RGBA strip regressions observed RED then GREEN; independent malformed-layout probes pass. |
| KI-006 | Resolved in P6 | Changing only transparent index zero's hidden RGB falsely rejected palette commands/raw replay behind locks. | Command/replay checks now honor canonical zero expansion. Five command/root/field/history regressions observed RED then GREEN; used positive-alpha recoloring still rejects. |

Publication status and local authentication blockers belong in [[HANDOFF]] and the private Brain notes; never put credentials or machine-specific authentication output in this file.

Related: [[HANDOFF]], [[TESTING]], [[TASKS]].
