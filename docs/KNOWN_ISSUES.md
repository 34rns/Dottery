---
name: pixelforge-known-issues
description: Verified limitations, blockers, and explicitly tracked follow-up work
tags: [pixelforge, issues, verification]
updated: 2026-12-06
---
# Known issues

No application defects can be established at P0 because no application exists. The following bootstrap limitations are explicit; planned features remain in [[TASKS]]. New TODOs must link to an entry here with scope, impact, next action, and verification.

| ID | State | Limitation and impact | Next action / resolution evidence |
| --- | --- | --- | --- |
| KI-001 | Expected until P1 | Lint, typecheck, unit tests, and build are unavailable because tooling has not been scaffolded. | P1 adds the required root scripts and records successful runs in [[TESTING]] and [[SESSION_LOG]]. |
| KI-002 | Open until license work | MIT is provisional; this bootstrap has no effective license file. | Follow D-009 in [[DECISIONS]]; P1 adds the requested license placeholder, P23 finalizes valid text and attribution. |

Publication status and local authentication blockers belong in [[HANDOFF]] and the private Brain notes; never put credentials or machine-specific authentication output in this file.

Related: [[HANDOFF]], [[TESTING]], [[TASKS]].
