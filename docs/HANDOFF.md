---
name: dottery-handoff
description: P21 verified and reviewed; P22 follows publication
tags: [dottery, handoff, continuity]
updated: 2026-12-08
---
# Handoff

The user explicitly authorizes finishing all remaining prompts in order, with verification, review and public GitHub publication after each. P20 code `07ee9e27d5d3ca0144bf04eadbc867aca247e82a` is published; local/remote/GitHub main equality and a clean boundary were verified. P21–P24 remain authorized; do not ask for advancement again. No paid services, global client settings, or npm publication is authorized by the GitHub publication workflow.

## Current state

P21 is implemented on `p21/playbook-prompts`. Canonical [[AI_PLAYBOOK]] and packaged `packages/mcp/SKILL.md` are identical. Four MCP prompts (`draw_character`, `draw_tile`, `animate_walk_cycle`, `fix_my_sprite`), static playbook resource and explicit project/sprite current-palette resource are registered. Palette reads use the same staged/current view as tools. Tool count remains61. [[MCP_TOOLS]] owns exact arguments/URIs; D-058 records packaging/scope.

Final unit suite: 2,192 tests in 96 files, including seven P21 SDK cases and built stdio discovery/guide reads. Lint (302 files), native root/all-package typechecks and all five builds pass. P20's 111 Chromium cases cover the unchanged web inputs. The independent reviewer accepted both repairs: decode resource IDs once and cap JSON-RPC error details while preserving the request ID and error code.

## Next step

1. Verify the P21 commit on local and remote `main` and check the worktree is clean before advancing.
2. Complete P22 property tests, input fuzzing, complete browser workflows, coverage and CI; then P23 Aseprite import, local packaging, licensing and samples; then P24 audit/backlog without adding features.

The P20review repaired destructive guide bakes, editing previews hiding guides, and degenerate two-frame presets. An attempted independent postrepair P20rereview failed at provider access before reviewing; main re-read repairs and exact regressions pass, with no independent postrepair acceptance claim. P21review uses a general read-only agent.

## Verification and limitations

Run `pnpm test --maxWorkers=4`, `pnpm lint`, `pnpm typecheck`, `pnpm build`. Do not compete with the built stdio test using simultaneous builds. P20's installed Codex0.172.0calls all19helpers/oneUndo, OpenCode2.4.3discovery61tools, and full111Chromiumcases remain recorded in [[TESTING]]. P21extends built SDKstdio checks; actual desktop prompt/resource UI, real model generation, automatic skill installation/direct OpenCode execution, aggregate heap, physical hardware/other engines and power-loss durability remain unverified. Credentials/native fixtures stay temporary.

Related: [[TASKS]], [[DECISIONS]], [[CONVENTIONS]], [[MCP_TOOLS]], [[TESTING]], [[KNOWN_ISSUES]], [[2026-12-08-p21-ai-playbook-prompts]].
