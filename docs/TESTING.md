---
name: pixelforge-testing
description: Honest verification status and the planned pixel and integration test strategy
tags: [pixelforge, testing, quality]
updated: 2026-12-06
---
# Testing

## Historical P0 verification

At P0 the repository contained documentation only. Application lint/typecheck/tests/build were **unavailable**, not passing. P1 introduces the tooling; the historical bootstrap checks below do not substitute for current application checks.

P0 acceptance checks cover required file presence, frontmatter, local link targets, D-001 through D-010, all 24 unchecked task rows, identical `AGENTS.md`/`CLAUDE.md`, prompt-pack integrity, absence of application code and secrets, and clean Git whitespace/staging. Review the actual final files before committing.

On 2026-12-06, the external P0 verifier passed all of those document checks (12 docs, 15 project files); the credential/path scan was pattern-based, not an exhaustive security audit. Independent read-only review reported no findings. `git diff --cached --check` passed, and the bootstrap push was verified against the public GitHub branch SHA. See [[SESSION_LOG]] for the exact bootstrap commit.

## P1 verification

Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` from the root using the pinned package manager. Record exact outcomes in [[SESSION_LOG]]. A missing command is a failure or unavailable prerequisite, never a green check.

- `pnpm test`: six tests in six files pass. Five verify each package exposes a semantic version; one server-renders the actual React `App` and checks its PixelForge heading. All six were observed failing for missing exports/heading before implementation, then passing.
- `pnpm lint`: Biome passes without warnings after scoping checks to source/configuration and using its current recommended preset. Markdown/prompt text stays unchanged by formatting.
- `pnpm typecheck`: root tooling plus all five workspaces, including tests/configs, pass strict checks. Production headless configs use ES2022 with no DOM libraries or ambient Node globals.
- `pnpm build`: all five workspaces pass; each headless package emits only `index.js` and `index.d.ts`. Named plain-Node imports of all four built package exports return `0.0.0`.
- `pnpm format` succeeds; `pnpm install --frozen-lockfile` succeeds with the committed dependency resolutions.
- Live browser: the development page at `http://127.0.0.1:5173/` renders a single PixelForge heading with no console errors; its screenshot matches the requested blank-page scaffold.
- Clean-install regression: a staged Git export with no dependencies or build outputs installs from the frozen lockfile and passes lint, typecheck, six tests, and all builds. This caught and verified the D-013 LF policy under Windows `core.autocrlf=true`; see KI-003 in [[KNOWN_ISSUES]].

These are scaffold checks on Windows with Node 26.12.1, not evidence of pixel/editor/daemon/MCP functionality. No persistent Playwright suite or CI is claimed yet; those arrive in their assigned prompts.

## P2 verification

P2 passes 75 tests in eight files. Model tests cover creation/defaults, strict integer/range/graph validation, indexed palettes, link ownership, cloning, distinct typed-array views, and cross-sprite byte aliases. Independent review found shared-memory aliasing could bypass ownership; both new mode-specific rejection tests failed before the fix and passed afterward. Snapshot tests cover exact RGBA/indexed round trips, signed offsets, forward links and sharing, malformed JSON/base64, invalid graphs, wrong lengths, and future schema versions.

`pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm install --frozen-lockfile` pass. A plain Node smoke check imports the built ESM model functions and verifies a pixel-bearing project's snapshot round trip. The production TypeScript file list contains no DOM library, Node ambient types, or test source. This is model/snapshot evidence only; native files, commands, raster operations, and editor integration have not been tested or implemented at P2.

## Planned test layers

1. **Core units (Vitest):** factories, validation, serialization round trips, deterministic algorithms, masks, palettes, timeline, and compositor.
2. **Pixel goldens:** every drawing operation uses small ASCII fixtures; `.` means transparent and a fixture-local legend maps symbols to RGBA/palette entries. Assert dimensions and exact bytes as well as the readable grid. The actual helper is implemented and documented in P3.
3. **History/property checks:** apply/undo byte identity, redo, transaction grouping, memory bounds, replay/command serialization, shape symmetry, clipping, and fill containment.
4. **Formats:** save/load document hashes; decode exported images and compare dimensions, pixels, alpha, frame timing, palette, and metadata. Prefer byte stability where the format allows it.
5. **Renderer/input (Playwright):** exact 4x4 sprite cell centers and borders at integer zoom/device scales, coordinate round trips, coalesced fast-stroke interpolation, selections, timeline playback, and exported PNG equality.
6. **Daemon/MCP:** real SDK client against a test daemon; strict schemas, origins, batch undo, ordering, missing-revision resync, malformed/oversized payloads, and preview size caps.
7. **Hardening:** fuzz/property tests and CI arrive at P22. Performance benchmark workloads and actual numbers arrive at P16; no performance target is claimed measured now.

## Golden update policy

Treat changed pixels as behavior changes. Inspect old/new ASCII or PNG output, explain intentional differences, and review the affected algorithm before changing expectations. Never regenerate goldens merely to silence a failing test. Include 1x1, clipped shapes, reverse drag, zero-size handling, even/odd symmetry, and transparency cases.

## Completion evidence

Distinguish static checks, automated tests, live browser runs, and unverified targets. Give command/results, checked files, and relevant limitations in the log. Do not mark planned features complete based only on documentation. See [[ARCHITECTURE]], [[PROJECT_BRIEF]], and [[KNOWN_ISSUES]].
