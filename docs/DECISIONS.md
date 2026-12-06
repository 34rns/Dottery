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

Related: [[ARCHITECTURE]], [[CONVENTIONS]], [[TASKS]], [[HANDOFF]].
