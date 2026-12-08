---
name: dottery-p18-mcp-core-tools
description: P18 stdio MCP bridge, validated core tools, batching, SDK integration and client setup plan
tags: [dottery, plan, mcp, tools]
updated: 2026-12-08
---
# P18 MCP server core tools implementation plan

> **For agentic workers:** use `superpowers:executing-plans` to implement this plan task by task. Steps use checkbox syntax for tracking. P18 only; stop before P19.

**Goal:** Expose Dottery's P17 local daemon through a validated MCP stdio server with useful core editing tools and one-step batch operations.

**Architecture:** `packages/mcp` owns the stdio process, strict Zod tool schemas, request-to-core-command mapping, local daemon HTTP client, and temporary batch assembly. The daemon remains authoritative; all edits use its existing command/history endpoints and `ai:<client-name>` origins. SDK client integration tests spawn the built MCP server against a temporary real daemon.

**Tech Stack:** Existing strict TypeScript, Zod 4.6.7, pinned MIT `@modelcontextprotocol/sdk` 1.32.2, Node stdio, existing `@dottery/core` and `@dottery/daemon` package APIs, Vitest.

**Spec:** `docs/PROMPT_PACK.md` P18, `docs/MCP_TOOLS.md`, P17 daemon contract in `docs/ARCHITECTURE.md` and D-048–051 in `docs/DECISIONS.md`.

## Global Constraints

- MCP uses stdio; stdout is reserved for protocol messages and diagnostics go to stderr.
- The MCP server is a thin bridge. Every document mutation is a validated core command sent to P17; do not mutate snapshots directly or duplicate pixel logic.
- Tool inputs are strict, integers use top-left origin with x right/y down, and failures explain what the caller can fix.
- Every mutation origin is `ai:<client-name>`; server arrival order and history remain authoritative.
- A Batch or `apply_operations` call is one undo step; never replay uncertain edits or silently switch projects.
- Never pass daemon tokens in command-line args or URLs, print them, or commit them. Read the existing daemon auth config locally and send Bearer auth only to a validated loopback daemon URL.
- Keep packages private, do not alter the prompt pack, do not add a remote service, and do not start P19.

## Review Focus

1. Malformed/extra fields, fractional coordinates, invalid palette indices, oversized arrays, unknown commands, and invalid batch nesting must fail before daemon revision/history changes.
2. A disconnected daemon or rejected/timed-out request must not fabricate success, switch projects, or replay an uncertain edit.
3. Native open paths, daemon URL validation, auth config, and stdio output must not leak credentials or permit non-loopback requests.
4. Batch size/operation failure must be atomic: no partial command reaches history and one successful batch increments revision once.
5. Export payload limits and sheet metadata must be truthful; failed/oversized exports must return actionable errors without a document mutation.

## Planned files

- `packages/mcp/src/server.ts`: SDK server construction and tool registration.
- `packages/mcp/src/daemon-client.ts`: loopback URL, config token and bounded HTTP transport helpers.
- `packages/mcp/src/tools.ts`: strict schemas, command mapping, project/sprite summary and local batch state.
- `packages/mcp/src/main.ts`: stdio CLI startup/shutdown and stderr-only diagnostics.
- `packages/mcp/src/index.ts`: public package API and version.
- `packages/mcp/src/*.test.ts`: unit/schema/tool tests and an SDK stdio client integration test with a real temporary daemon.
- `packages/mcp/package.json`, `pnpm-lock.yaml`, workspace Vitest aliases: pinned SDK/runtime/test wiring.
- `docs/MCP_TOOLS.md`, `README.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/TASKS.md`, `docs/TESTING.md`, `docs/SESSION_LOG.md`, `docs/HANDOFF.md`: exact public contract and verified closeout.

## Implemented API choices

- Prefix public tool names with `dottery_` to avoid collisions with other MCP servers.
- Every project-scoped tool takes an explicit `project_id`; `open_project` returns the ID and does not create hidden process-wide project selection.
- `create_sprite` takes dimensions, mode and an existing `palette_id`; it rejects projects without a palette rather than introducing an unrequested AddPalette core command.
- The MCP origin name is configured once per process (`--name`, default `mcp`) and validated against P17's origin bounds.
- `apply_operations` accepts a bounded array of public core command descriptors and forwards one core Batch. `begin_batch`/`end_batch` are a separate bounded in-process convenience; nested/empty batches reject.
- Export returns compact JSON metadata plus bounded standard MCP image/resource content. Cap encoded MCP output below the SDK's stdio message limit; report the cap in the tool contract.
- Pin SDK 1.32.2 after inspecting its current registry metadata and v1 TypeScript docs; use its maintained v1 API rather than writing JSON-RPC or stdio framing.

## Task 1: MCP stdio host and authenticated daemon client

**Files:** MCP package manifest/lock, `src/daemon-client.ts`, `src/main.ts`, `src/server.ts`, and focused tests.

**Interfaces:**
- `createMcpServer(options?: McpOptions): Promise<McpServer>` loads existing auth and registers tools; options have optional daemonUrl/configPath/clientName.
- `main.ts` parses arguments and connects the official SDK StdioServerTransport; no separate startMcpServer API is introduced.
- Daemon client exposes bounded typed JSON/binary requests to P17 list/open/snapshot/command/history/save/export routes.

- [x] Add validation/transport tests plus a real temporary-daemon SDK stdio handshake. Token authorization also retains P17's daemon tests.
- [x] Observe missing host/tool exports as RED assertions, then green transport/tool tests; no import-error acceptance used.
- [x] Add pinned SDK, read-only auth loader, bounded loopback HTTP and stderr-only process diagnostics.
- [x] Run focused tests and native MCP typecheck/build.
- [x] Keep transport/tool changes together for one coherent reviewed P18 commit; publication is tracked below.

## Task 2: Strict project, drawing, structure, palette, history and export tools

**Files:** `src/tools.ts`, focused co-located tests, and server registration tests.

**Interfaces:**
- Register documented `dottery_*` tools for P18's project, drawing, structure, palette, history and export families.
- Every mutation resolves into `CommandData` via public core command factories/parsers and POSTs one descriptor with origin `ai:<client-name>`.
- `dottery_apply_operations` validates a bounded command array and submits exactly one Batch.
- `dottery_begin_batch`/`dottery_end_batch` buffer validated commands per MCP process, label them, and submit one Batch only on end; reject nesting, project mismatch, empty commit, or overflow.

- [x] Add literal drawing goldens, invalid schema/target/lock and RGBA/indexed tests, atomic/staged batches, history and read-only export checks.
- [x] Implement descriptions, strict schemas, core mappings, compact results/errors and conservative annotations.
- [x] Cover all32tools, including explicit IDs, palettes, layers/frames/tags and PNG/sheet/GIF.
- [x] Run complete MCP tests/typecheck/build; invalid calls preserve daemon state.
- [x] Consolidate the reviewed tool contract with its transport/tests in the final P18 commit.

## Task 3: Real SDK client integration and public setup documentation

**Files:** MCP integration tests; `docs/MCP_TOOLS.md`, README and P18 status docs.

**Interfaces:** The integration test launches the built stdio process with a temporary daemon config and uses the official SDK `Client`/`StdioClientTransport` to list/call tools.

- [x] Add SDK client/actual-daemon and built stdio tests for discovery/native open/exact pixels/invalid input/origin/revision/one-step undo/export.
- [x] Assert protocol parses, tokens are absent, large invalid-input errors stay compact and the subprocess closes cleanly.
- [x] Document all32names/inputs/examples/errors/results/batches/caps and real entry-point configs for the three clients. Actual client UIs remain unverified.
- [x] Run `pnpm test --maxWorkers=4`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, frozen install, MCP integration test, docs/path/credential checks, and inspect built package imports.
- [x] Perform one read-only P18 source review; reproduce/fix material findings with RED→GREEN tests, then rerun final checks and full docs audit. Final correction recheck accepts command-versus-Undo/Redo wording, reusing unchanged coverage. No independent source reacceptance claimed.
- [x] Update task/session/handoff/Brain records, review all30staged hashes and publish code716b672on main. Exact local/remote/GitHub SHA/clean boundary verified. This status-only receipt is parent-reviewed; stop before P19.

## Execution record

Source review completed once; main observed two race regressions and639031byteSDKvalidation output RED, then repaired with optional daemon expectedRevision checked in queue and bounded public Transport output. D-053/KI-050/051 record the necessary additive daemon scope. Both races reject without overwriting user content; compact stdio errors retain origin and subsequent calls work. The RGBA-only opaque palette-zero case was also observed RED then repaired. Final repaired root1870tests/84files,lint278,nativealltypechecks,fivebuilds/frozeninstall and built/docs checks PASS. Code716b672is published; this follow-up records the verified receipt. No independent postrepair source reacceptance or actual desktop-client connection claim.

Related: [[PROMPT_PACK]], [[MCP_TOOLS]], [[ARCHITECTURE]], [[DECISIONS]], [[HANDOFF]], [[TESTING]].
