---
name: dottery-p19-vision-tools
description: Exact text vision, capped labeled images and revision summaries
tags: [dottery, plan, p19]
updated: 2026-12-08
---
# P19 vision tools implementation plan

**Goal:** Let MCP clients inspect exact pixels, write reversible text blocks, measure artwork and verify committed changes.

**Spec:** [[PROMPT_PACK]], P19. The resumed user's later instruction authorizes P19–P24 in order, with verification/review/publication after each prompt. This supersedes the older stop-at-P19 handoff; it does not authorize paid services or client-wide configuration changes.

**Architecture:** Pure headless vision helpers consume owned pixel buffers. MCP reads the existing daemon snapshot, uses the existing compositor for whole-frame views, preserves raw indexed values for explicit image-cel text reads, and commits text edits through existing SetPixels/History. A bounded daemon revision journal returns change summaries, never replayable edits. Existing commands and wire patches remain compatible.

**Tech stack:** Existing TypeScript/Zod/SDK/PNG codec; no added dependency.

## Constraints and decisions

- Explicit project/sprite IDs; explicit layers and frames for writes. Reads default to frame zero and composite; an explicit image layer reads raw cel-local bytes (including hidden colors and duplicate indices). Missing layers/frames reject; missing image cels read transparent sprite-sized buffers.
- Text regions contain at most 4096 pixels, with one Unicode code point per pixel and `.` for canonical transparent zero. Distinct noncanonical transparent RGBA values retain separate symbols for exact byte round trips. Legends contain exact hex RGBA or existing palette indices.
- Previews/filmstrips use integer replication, optional one-pixel grid gutters and deterministic bitmap numeric labels. Both output sides cap at 1024; oversized scale reduces to a fitting integer, and a source that cannot fit at scale one rejects with a smaller-region hint. No fractional resampling.
- Measurements/diffs scan exact bytes, return counts plus at most 4096 locations, and report truncation. All read tools preserve document/history/revision. Output remains within existing MCP byte caps.
- Journal retains the newest 128 revisions as bounded summaries; expired/future revisions reject with resync guidance. Undo/redo and edits from every client appear. A structural change explicitly requires full inspection.

## Review focus

Transparent hidden RGB, duplicate indexed entries, cropped/offset cel coordinate systems, invalid Unicode/legends, and worst-case preview/journal allocations must be covered by behavioral tests.

## Tasks

- [x] Core: add `packages/core/src/vision` helpers and golden tests for exact text, measurements/diffs, preview grid/labels/filmstrip caps. Initial missing-module failures observed by worker; parent verified exact output.
- [x] Daemon: add bounded change summaries and queued authenticated `/changes` endpoint with tests for user/AI/undo/redo, retention and invalid requests.
- [x] MCP: add strict vision tools through existing registration/serialization/edit path; integrate new core subpath in package/test/compiler aliases. Test actual SDK calls against a temporary daemon, one-step text Undo, staged reads, PNG pixels and malformed input.
- [x] Verify lint/typecheck/tests/build; inspect built stdio integration, review final changes, repair findings, update docs and publish reviewed P19 before P20.

## Review and verification ledger

- One whole-source read-only review found group-region full-canvas work and missing narrow-filmstrip labels. Parent reproduced both failures before repairs, then verified the same regressions pass. D-055 records the additive cropped compositeLayers option and label-sized slots.
- Final repaired1953tests/89files,lint288,native root/all-package typechecks and fivebuilds pass. Built stdio verifies exact text/art/grid/label/journal output. Installed Codex executes all10new vision tools, OpenCode connects/discovers42tools and both repaired-source live-sync Chromium cases pass. Final documentation audit accepted9factual corrections with no blockers. Reviewed36filecode `8acf3630ea4e2354f6a3eda2b23d72b1c4df3e3a` is published with exact local/remote/GitHub SHA equality and clean boundary; parent owns status-only receipts in [[HANDOFF]].
- No source finding deferred; no independent postrepair source reacceptance claimed. Existing limits in [[TESTING]] remain. P19 publication is verified; P20 is authorized next after the status receipt.

Related: [[HANDOFF]], [[DECISIONS]], [[MCP_TOOLS]], [[TESTING]].
