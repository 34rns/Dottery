---
name: dottery-decisions
description: Numbered architectural decisions and explicit supersession rules
tags: [dottery, decisions, architecture]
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

## D-016: Standalone raster geometry and mutation boundary

Accepted on 2026-12-06 in P3. Keep algorithms and a local barrel under `packages/core/src/raster`, consuming P2 buffers without changing project graphs. Mutators report net changed row-major indices; P4 will wrap these operations in document commands/history. `Rect` extents are signed pixel counts, with negative extents including the anchor pixel (`x=3,width=-3` covers 1..3), and zero extents empty. A radius-zero circle covers its center. Copy-region pads clipped areas with zero, owns its storage, and returns `undefined` for zero area.

Validate inputs before mutation, including requiring supplied options containers to be non-null, non-array objects. Coordinates and rectangle extent magnitudes are limited to 1,000,000; ellipse extents to 8192; circle radius to 0..4095; brush sizes to 0..2048. Output buffers retain P2's 2048-side limit. Polylines cap input at 65,536 points and conservative stamp-pixel visits at 16,777,216. Skip distant invisible Bresenham steps without changing raster phase. These are deterministic work guards, not measured performance guarantees. Brushes center at `center - floor(size/2)`. Custom stamps/blits snapshot overlapping byte views; different color modes reject rather than silently convert.

## D-017: Exact straight-alpha compositing and byte quantization

Accepted on 2026-12-06 in P3. RGBA blits/custom brushes use straight-alpha source-over; supported blend functions are normal, multiply, screen, overlay, saturated add, and backdrop-minus-source subtract. Erase uses destination-out. Opacity is a byte, default 255. Compute rational color/alpha intermediates without byte quantization and round half upward only at final division. Preserve straight RGB for positive exact alpha even if its final alpha byte rounds to zero. A transparent source is an exact no-op, including hidden destination RGB. Blend functions apply only to overlapping coverage, so transparent backdrops retain source colors. Primitive fills/shapes set exact supplied colors. Indexed blits/custom brushes skip index zero and require normal/full-opacity operation; palette-aware blending remains later work.

## D-018: Raster masks, tolerance, and dithered gradients

Accepted on 2026-12-06 in P3. Flood fill is four-connected scanline or global target matching. Tolerance is inclusive maximum RGBA-channel distance, including hidden RGB, or numeric index distance for indexed buffers; zero means exact matching. Write masks do not break traversal connectivity. Pattern coordinates are canvas-absolute, including negative coordinates; coverage includes equality at `(rank + 0.5) / levels`. Supply Bayer 2/4/8, checker, or custom rectangular integer rank matrices up to 64x64 covering ranks 0..max; repeated ranks are allowed. Gradients select exact endpoint colors using the projected linear position and a pattern (default Bayer 4); coincident direction endpoints select the start color. Both buffer modes work without intermediate color/index interpolation. ASCII fixtures use one Unicode code point per pixel and exact fixture-local color legends.

## D-019: Dottery project name

Accepted on 2026-12-06 from the user's explicit selection. The project is **Dottery**, root package `dottery`, workspace packages `@dottery/{core,daemon,mcp,cli,web}`, and GitHub repository `34rns/Dottery`. Apply the name to the visible app heading/title, error messages, maintained documentation metadata, and provisional license notice. The existing local checkout path can remain unchanged.

This supersedes the working name PixelForge throughout current and future work, and supersedes only D-007's `.pforge` extension with planned `.dottery` files. In the unchanged original [[PROMPT_PACK]], interpret `PixelForge`/`pixelforge` as `Dottery`/`dottery`, `@pixelforge/*` as `@dottery/*`, the `pforge` CLI as `dottery`, `.pforge` as `.dottery`, and `npx pixelforge` as `npx dottery`. Historical logs/plans/verification remain as recorded. Native files, the executable CLI, package publication, and a runnable `npx dottery` remain unimplemented; this decision reserves their names without claiming those features exist. Snapshot schema/data and exported model/raster symbols do not change.

## D-020: Atomic commands, snapshot patches, and retained history accounting

Accepted on 2026-12-06 in P4. Commands live behind the local `commands/index.ts` barrel and reuse P3 raster functions. Explicit existing image-cel targets use cel-local coordinates; linked targets canonicalize to their owner and selected/owner ancestor locks apply. Commands own frozen JSON params, validate before committed writes, and produce version-1 sparse net before/after patches with stable project IDs. Batch is atomic; timestamps and IDs are unchanged. Keep the package-root API compatible with P2, as for the P3 local barrel.

Pixel replay stages all old-value checks and final graph validation, then preserves live buffer identities. Generic structural value paths address existing members of the P2 snapshot JSON, with root replacement allowed and project identity fixed. Structural replay reconstructs sharing and may replace nested identities; locked cel content at either endpoint is protected. Mixed patches require a valid intermediate graph before a following pixel record. Structural commands remain P7.

History defaults to 100 entries and a 64 MiB budget of UTF-8 serialized retained entries across undo/redo. Pending patches, staging copies, and engine heap overhead are excluded. Evict oldest undo entries; zero retention or an oversized entry applies the edit and clears history. Merge only explicitly keyed consecutive SetPixels/DrawLine operations with the same owner/mode/dimensions. Transactions are labeled, visible immediately, and non-nesting; rollback and empty commits preserve redo. Failed operations preserve state; returned patches cannot mutate retained entries. [[ARCHITECTURE]] specifies no-op and merge boundaries. These limits guarantee bounded retained data, not measured throughput or peak memory.

## D-021: Locks protect every cel sharing edited bytes

Accepted on 2026-12-06 after P4 independent review. This supersedes D-020's selected/owner-only lock check: every cel sharing the owner's byte array, including sibling links and their ancestor groups, must be unlocked before pixel mutation. Selecting an unlocked owner or link must not change locked linked content. The shared target resolver enforces this for commands, raw patch replay, undo/redo, and transaction rollback. Eight mode/lock/target regressions failed before this fix and pass afterward, including unchanged snapshots, identities, stacks, and memory checks. The stricter rule may require unlocking another linked layer before editing shared content; that is intentional protection, consistent with structural patch locks.

Related: [[ARCHITECTURE]], [[CONVENTIONS]], [[TASKS]], [[HANDOFF]].
