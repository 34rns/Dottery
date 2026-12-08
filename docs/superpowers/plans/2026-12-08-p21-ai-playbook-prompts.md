---
name: dottery-p21-ai-playbook-prompts
description: AI drawing playbook and MCP prompts/resources
tags: [dottery, plan, p21]
updated: 2026-12-08
---
# P21 AI playbook and MCP prompts implementation plan

> **For agentic workers:** Use the existing repository patterns to implement this plan task-by-task.

**Goal:** Turn the P21 prompt-pack requirements into a complete AI drawing guide, a loadable `SKILL.md`, and discoverable MCP prompts/resources.

**Architecture:** Keep the playbook as the canonical Markdown source. The MCP server exposes it as a read-only resource, exposes the current palette through a bounded resource generated from the daemon's current project, and registers four prompt templates that point agents through the existing inspection, batch-edit, and verification workflow. No document mutation path or new dependency is added.

**Tech Stack:** TypeScript, `@modelcontextprotocol/sdk` 1.32.2, Zod, Vitest, Markdown.

**Spec:** `docs/PROMPT_PACK.md`, Prompt 21.

## Global Constraints

- Always inspect `get_sprite_info` first and use explicit project/sprite/layer/frame IDs.
- Use `render_preview` and `get_region_text` after every major step; prefer `apply_operations` for related edits.
- Keep all edits command-backed, deterministic, integer-grid, and undoable.
- Keep guides out of artwork exports; use named layers/tags and verify with previews, text, measurements, and filmstrips.
- MCP stdout remains protocol-only; resources and prompts are read-only descriptions/templates.

## Review Focus

- Resource reads must not expose credentials or mutate daemon state; test with a real temporary daemon.
- Prompt arguments must be bounded and escaped as MCP prompt messages; test all four templates and invalid IDs.
- Palette resource output must reflect the current project palette and remain bounded; test missing palette/project errors.
- `SKILL.md` must be a usable standalone copy of the playbook, not a pointer to a machine path; test file parity/content markers.
- Existing 61-tool discovery and stdio startup must remain unchanged; rerun the full MCP test suite and built subprocess check.

### Task 1: Canonical playbook and skill copy

**Files:**
- Modify: `docs/AI_PLAYBOOK.md`
- Create: `packages/mcp/SKILL.md`
- Test: `packages/mcp/src/prompts.test.ts`

- [x] Test required workflow terms and exact parity with the loadable skill copy; observe the missing-file failure first.
- [x] Replace the draft with the complete guide and copy it to `packages/mcp/SKILL.md`; focused tests pass.

### Task 2: MCP prompt/resource registration

**Files:**
- Modify: `packages/mcp/src/server.ts`
- Modify: `packages/mcp/src/tools.ts` or add a focused `packages/mcp/src/prompts.ts`
- Test: `packages/mcp/src/prompts.test.ts`

- [x] Test the four prompt names and two resources through the SDK; observe missing registration first.
- [x] Register bounded prompt arguments and both resource URIs, including explicit project/sprite palette selection.
- [x] Cap responses and verify staged/committed reads, missing targets, percent-encoded ID collisions and bounded protocol errors. All seven SDK tests pass.

### Task 3: Documentation and integration verification

**Files:**
- Modify: `docs/MCP_TOOLS.md`
- Modify: `docs/ARCHITECTURE.md`
- Modify: `docs/TESTING.md`
- Modify: `docs/TASKS.md`
- Modify: `docs/SESSION_LOG.md`
- Modify: `docs/HANDOFF.md`
- Modify: `docs/DECISIONS.md` only if the final resource URI/registration boundary requires a new decision

- [x] Document exact prompt/resource names, arguments, URI forms and client examples.
- [x] Run suite, lint, typecheck, build, built stdio and document checks; reuse unchanged browser evidence.
- [x] Record verification and independent repair-review acceptance. [[HANDOFF]] tracks publication and advancement.
