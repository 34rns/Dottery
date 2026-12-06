---
name: pixelforge-decisions
description: Numbered architectural decisions and explicit supersession rules
tags: [pixelforge, decisions, architecture]
updated: 2026-12-06
---
# Decisions

Recorded on 2026-12-06 from the supplied [[PROMPT_PACK]]. These are design commitments, not implementation claims. Add a new numbered decision to change one; retain the previous record and identify what supersedes it.

## D-001: Strict TypeScript

Accepted. Use strict TypeScript throughout. P1 adds `noUncheckedIndexedAccess`, ES2022, and bundler module resolution. Validate external input at runtime; types alone do not make file, HTTP, or MCP inputs safe.

## D-002: pnpm workspaces

Accepted. Use one pnpm workspace with `packages/*` and `apps/*`, a committed lockfile once dependencies exist, and root scripts for common checks. P1 selects and pins compatible tool versions.

## D-003: Headless core

Accepted. `packages/core` contains reusable document, raster, history, compositor, and format logic with no DOM APIs or React imports. Browser/Node adapters own environment-specific I/O.

## D-004: Integer pixel geometry

Accepted. Persist integer pixel positions, dimensions, offsets, and raster indices. Reject non-integer pixel coordinates. Represent half-grid symmetry axes with doubled integers so the later symmetry requirement preserves this rule. Intermediate view/rotation/color math may be fractional, but raster output has documented deterministic integer rounding.

## D-005: RGBA buffers with optional indexed mode

Accepted. RGBA cels use `Uint8ClampedArray`, four byte channels per pixel. Indexed cels use `Uint8Array`; index 0 is transparent. Validate dimensions and exact buffer length. P2 defines discriminated types and serialization; P6 implements indexed color operations.

## D-006: Commands for every edit

Accepted. All committed mutations use the command pattern and yield invertible patches. Commands have JSON-safe parameters; history supports grouping/transactions and memory bounds. This is the common foundation for undo, AI batching, deterministic replay, and daemon synchronization.

## D-007: Versioned native project container

Accepted. The native representation is a folder or single JSON-plus-PNG ZIP, with an explicit `schemaVersion` and migration boundary. P8 implements a `.pforge` ZIP containing `project.json`, per-cel PNG assets, and palette data. P2 must separately decide the JSON-safe in-memory snapshot encoding rather than pretending typed arrays serialize themselves.

## D-008: MCP is a thin bridge

Accepted. MCP schemas and tool handlers validate and forward to the local daemon. Pixel logic and high-level edit composition live in core, with one command/history path for UI and AI. MCP stdio output must remain protocol-safe; diagnostics belong on stderr.

## D-009: Provisional MIT licensing

Proposed; not finalized. MIT is the requested default, with the P1 license placeholder and final review/text planned at P23. Do not claim an effective MIT license or add a misleading badge before a valid license file and copyright choice exist. Public repository visibility alone does not grant an open-source license.

## D-010: Obsidian-friendly project memory

Accepted. Every Markdown file under `docs/` has YAML `name`, `description`, and `tags`, related `[[wikilinks]]`, and an `updated` date for maintained project notes. Repository docs are canonical; concise local Brain notes link to them. Private vault notes and authentication artifacts are never copied into the public repo.

## D-011: P1 tooling and dependency pins

Accepted on 2026-12-06. Use pnpm 12.26.0, TypeScript 7.0.2, Biome 2.6.10, Vitest 5.1.2, Vite 8.4.1 with React plugin 6.3.1, and React/React DOM 19.3.1. Exact direct dependency and type-package pins are in the manifests, with a committed pnpm lockfile. Versions and engine/peer requirements were checked against registry metadata; the scaffold is exercised locally on Node 26.12.1. Biome handles source/configuration formatting and lint; Markdown is excluded to preserve the supplied pack, YAML frontmatter, and existing note formatting. All workspace packages stay private while D-009 remains provisional.

## D-012: Separate checked sources and production library output

Accepted on 2026-12-06. Every headless package's `tsconfig.json` checks `src`, including tests; `tsconfig.build.json` emits only production entries to `dist` with declarations. Use explicit ES2022 libraries and an empty ambient `types` list for production, preserving D-003. Browser DOM/Vite types are scoped to web. Package `exports` reference built ESM/declaration paths, so smoke tests alone are supplemented by named Node imports of the built artifacts. There are no artificial cross-package dependencies before functionality needs them.

## D-013: Repository LF line endings

Accepted on 2026-12-06. `.gitattributes` enforces `* text=auto eol=lf`, matching `.editorconfig` and Biome. A clean Git export under Windows `core.autocrlf=true` initially converted staged LF source to CRLF and failed formatting checks. The repository policy prevents checkout/archive differences without changing the user's global Git settings; binary files retain automatic detection.

## D-014: Version-1 JSON/base64 snapshots

Accepted on 2026-12-06 in P2. Serialize model snapshots as JSON with `schemaVersion: 1` and canonical base64 bytes, using ES-only encoding/decoding without Node `Buffer`, browser globals, or a new codec dependency. Owning cel records contain the discriminated buffer, dimensions, `encoding: "base64"`, and data; linked records contain only their source reference and position. Restore owners before links and validate the complete graph. Reject malformed/noncanonical base64, wrong lengths, unknown fields, unsupported versions, and invalid references. This implements D-007's separate snapshot boundary; native ZIP/PNG persistence remains P8 work.

## D-015: Model ownership, limits, and graph validation

Accepted on 2026-12-06 in P2. Pin Zod 4.6.7 for the requested runtime schemas and derive public model types from them. Buffers and sprite sides are 1..2048 (at most 16 MiB per RGBA buffer); palettes contain 1..256 colors. Store cels on each sprite, keyed by layer/frame. Require dense zero-based frames, valid group parents, unique project/palette/sprite/layer IDs, and valid palette/tag references. Indexed entry zero must be transparent and indices must exist in the selected palette. Off-canvas cels and signed grid/cel offsets are valid; pixel aspects are positive integers. Tags use inclusive bounds and repeat zero means unbounded playback when P7 implements it.

Factories/clone copy caller-owned mutable values. Linked cels reference a different unlinked owner in the same sprite and share its exact buffer; no chains/cycles or independent duplicate payloads. Runtime validation deliberately borrows typed arrays and rejects overlapping bytes among unlinked owners (including separate views and cross-sprite aliases), while disjoint views are permitted. Shared-memory-backed arrays are rejected: different shared backing objects can alias the same bytes, defeating ownership checks based on object identity. These are model contracts; mutation commands and undo remain P4 work.

Related: [[ARCHITECTURE]], [[CONVENTIONS]], [[TASKS]], [[HANDOFF]].
