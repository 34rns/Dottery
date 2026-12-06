---
name: pixelforge-p2-plan
description: P2 headless document model and strict snapshot implementation plan
tags: [pixelforge, plan, p2]
updated: 2026-12-06
---
# P2 data model plan

**Goal:** Implement only PROMPT 2 from [[PROMPT_PACK]] in `packages/core`, with the dependency lockfile and project memory updated as required.

**Architecture:** Zod-derived types and strict structural/graph schemas; constructors with explicit ownership; typed-array-preserving clone; versioned JSON/base64 snapshots. The existing version export remains. No raster algorithms, commands, UI, or daemon behavior.

## Files and interfaces

- `src/model/schemas.ts`: runtime schemas/types for RGBA, palettes, buffers, layers, frames, cels, tags, sprites, and projects; schema version and bounds.
- `src/model/factories.ts`: IDs and `createProject`, `createSprite`, `createLayer`, `createFrame`, `createTag`, `createPalette`, buffer/cel factories; copy supplied mutable data.
- `src/model/clone.ts`: `cloneBuffer`, `cloneSprite`, `cloneProject`; preserve explicit link sharing inside independent copies.
- `src/model/base64.ts` and `serialization.ts`: ES-only strict encoding/decoding; `serializeProject`, `deserializeProject`, and snapshot schema.
- `src/index.ts`: public exports. Co-located model and serialization tests exercise actual outputs and failure cases.

## Constraints and review focus

- Strict ES2022, no DOM/Node globals, exact byte lengths, safe integers; reject rather than coerce.
- Canvas/cel sides 1..2048, at most 16 MiB per RGBA buffer; palette 1..256 entries. Signed cel/grid offsets and out-of-canvas cels remain valid.
- Sprite owns cels unique by layer/frame. Cels attach to image layers; group/tilemap are metadata only in P2. Dense frame indices and inclusive tag bounds.
- Linked cels target an unlinked owner in the same sprite, sharing its buffer; no chains, cycles, missing sources, or payload conflicts. Serialized links omit duplicate bytes and support forward references.
- Indexed projects require transparent palette entry 0 and in-range indices. Factories/clone must not alias caller bytes; runtime validation borrows bytes deliberately.

## Checklist

- [x] Pin Zod; recover the prior session's model/snapshot tests and implementation. Historical test-first failures were reported in the prior session, not rerun against absent exports here.
- [x] Implement schemas, factories, clone, and serialization, then pass creation/invalid-input/ownership/round-trip tests.
- [x] Run full lint/typecheck/test/build, frozen install, built package imports, core production type-boundary checks, and independent review. Review's shared-memory bug has two observed RED-to-GREEN regressions; full suite is 75/75.
- [x] Update [[ARCHITECTURE]], [[DECISIONS]], [[TESTING]], [[TASKS]], [[HANDOFF]], [[SESSION_LOG]], README and Brain notes for P2.

Ruling: the user's resume instruction explicitly authorizes P3 after P2, superseding this plan's original stop-before-P3 boundary. Commit P2 separately, complete P3, and publish the reviewed commits together. This changes publication timing only, not P2 scope.

Related: [[CONVENTIONS]], [[KNOWN_ISSUES]]. Actual outcomes and any resolved ambiguities are recorded in [[SESSION_LOG]] and [[DECISIONS]].
