# Dottery agent instructions

## Project summary

Dottery is a local, open-source pixel art editor for manual and AI-assisted work.
The headless TypeScript core owns pixel math, document edits, history, and formats.
The React editor and MCP bridge work on the same live project through a local daemon.
Precise integer grids, deterministic commands, and verifiable output are mandatory.

P13 adds command-backed frame/cel/tag timeline editing, transient playback/onion skins and a floating exact preview. P12 provides native inspector panels and dock settings. Repository handoff owns current verification and explicit advancement; never silently fall back to another drawing layer when an explicit target disappears. Pause playback before edit dialogs capture a frame.
P14 integrates static tilemaps, shared tile commands, exact deduplication/exports and a PNG slice-preview import dialog. Tilemaps share one grid across frames; resize/scale/trim/flatten reject tilemap sprites explicitly.
P16 implements central shortcuts, browser crash recovery and measured dirty rendering/history performance. P17 adds loopback HTTP/WebSocket project ownership, shared command/history revisions and confirmed DocumentStores. Established shared sessions freeze on disconnect until resync; never silently fork. Browser recovery/preferences remain browser-local; daemon config holds authentication and optional intake settings. Preserve public Patch1 and exact grids. The user's later instruction authorizes completing P19–P24 in order, with verification, review and publication after each prompt. The handoff owns verification/publication status.
Repository documents are the project memory; P2–P8 implement the headless model, raster, commands/history, selection/symmetry, color, structure/compositor/playback and formats/CLI. P9 adds the exact canvas/navigation; P10 adds manual drawing with isolated previews and core-command history; P11 adds selection/clipboard/transforms and symmetry/tiled drawing UI. See docs/HANDOFF.md for verified status and authorization.

The MCP server exposes 140 tools, 13 prompts, and playbook, palette, Inbox, art knowledge and style preset resources. AI communication is through MCP; do not add an in-editor chat box. Read the saved project brief before drawing and use the quality gate in `docs/AI_PLAYBOOK.md` before final delivery. Reference uploads require Bearer and file intake stays inside configured roots. The browser adopts Inbox items by opaque ID through shared History. Reference study plans are read-only and generated drafts are guides excluded from artwork exports. Use explicit project/sprite/layer/frame IDs and integer cel-local edit coordinates. Vision reads follow the raw cel-local or sprite-space contract in `docs/MCP_TOOLS.md`; diagnostic snapshots are temporary and do not alter artwork. All committed edits and detached batch previews use core commands/History; never replay uncertain daemon requests. `docs/CAPABILITY_MATRIX.md` records control paths; `docs/AUDIT.md` and `docs/TASKS.md` record evidence and follow-up gaps.

Claude Code: read this entire file before working. `CLAUDE.md` is a copy of this file; keep them identical.

## Current authorization and prompt order

- Follow `docs/PROMPT_PACK.md` and then `docs/EXTENSION_PROMPT_PACK.md` in order. The user explicitly controls advancement.
- The original prompt pack retains the working name PixelForge. D-019 in `docs/DECISIONS.md` maps it to Dottery, `@dottery/*`, `.dottery` files, and the local `dottery` CLI. `pnpm pack:local` builds the local install tarball.
- Finish exactly one task per session unless the user explicitly authorizes more.
- P0 creates the memory system only. Do not scaffold packages, install dependencies, or write application code during P0.
- The user authorized E0–E26 in order, verifying each before advancing. Follow `docs/HANDOFF.md` for the active task. Backlog and registry submissions require their own authorization. A new chat or resume request grants no additional scope.
- The user authorized publishing this project to a public GitHub repository. Publish only reviewed project files; never publish local Brain notes, machine paths, credentials, or authentication output.
- Use relevant installed skills and agents when they help the active task. Keep delegated work bounded by the same one-prompt limit. Prefer free tools and local processing.

## THE GRID RULES

1. Integer pixel coordinates only. Persist dimensions, offsets, pixel positions, grid settings, and raster outputs as integers; reject invalid input at boundaries. Never store floating-point pixel coordinates in a document.
2. Canvas rendering must set `imageSmoothingEnabled = false`, use integer zoom only, apply CSS `image-rendering: pixelated`, and account for `devicePixelRatio`.
3. No anti-aliasing in drawing tools. Lines use Bresenham, ellipses use the midpoint algorithm, and flood fill uses scanline traversal.
4. Interpolate pointer samples, including coalesced events, so fast strokes leave no gaps.
5. Every drawing operation has golden-image tests. Small ASCII pixel fixtures are the default human-readable goldens.
6. Half-grid symmetry axes use doubled integer coordinates (for example, an axis at x = 7.5 is stored as axisX2 = 15). Fractional intermediate view/color/rotation math is allowed only with documented deterministic conversion to integer raster output. This does not permit floating-point stored pixel coordinates.

## SESSION START PROTOCOL

Before coding, in this order:

1. Read `docs/HANDOFF.md`.
2. Read `docs/TASKS.md`.
3. Read `docs/DECISIONS.md` and `docs/CONVENTIONS.md`.
4. Run `git status` and `git log -5 --oneline`. Preserve unfamiliar changes.
5. Run the test suite and report its actual result. Once P1 exists, use `pnpm test`.
6. State in exactly three lines: the current state, the single authorized task, and its verification plan. Do not code before completing these steps.

Bootstrap exception: before P1 there is no package manifest or test runner, and before the P0 commit there is no Git history. Report these as unavailable, never as passing; check the docs and Git state instead. Read the latest session log and known issues when resuming interrupted work.

## WORK RULES

- Complete and verify exactly one task from `docs/TASKS.md` at a time. Use the corresponding prompt pack for its requirements.
- Never silently change a decision. Add a new numbered entry to `docs/DECISIONS.md` identifying the decision it supersedes and why.
- No fake or placeholder implementations. Planned contracts must be labeled as planned and cannot be reported as implemented.
- No TODO without an entry in `docs/KNOWN_ISSUES.md`. Planned P1-P24 scope belongs in `docs/TASKS.md`, not an invented bug list.
- ALL document edits must pass through core commands. UI, CLI, daemon, and MCP must not introduce direct mutation paths.
- Keep the core free of DOM APIs. MCP is a thin validated bridge, not an alternative implementation of drawing logic.
- Use small commits with subject format `P<number>: <what>` or `E<number>: <what>`; the original bootstrap commit is exactly `P0: memory system`.
- If context gets long or the same error occurs three times, STOP, record the exact problem and attempts, and write `docs/HANDOFF.md` before more changes.
- Never discard changes made by others or expose credentials. Keep authentication outside the repository.

## SESSION END PROTOCOL

1. Run lint, typecheck, and tests; also build when tooling exists or the task requires it. Record exact commands and real results. Before P1 mark tooling checks unavailable.
2. Tick only completed tasks in `docs/TASKS.md`; mark partial work explicitly. Leave the owner empty when unassigned.
3. Prepend a dated entry below the heading in `docs/SESSION_LOG.md` with the task, what changed, files touched, verified results, and what is NOT verified.
4. Overwrite `docs/HANDOFF.md` with current state, exact next step, open problems, and commands to run. State whether advancement awaits the user.
5. Review staged content, update the project's local Brain status/handoff when available, and commit. Do not commit secrets, local vault content, or unrelated files.

See `docs/PROJECT_BRIEF.md`, `docs/ARCHITECTURE.md`, and `docs/TESTING.md` for scope and acceptance criteria.
