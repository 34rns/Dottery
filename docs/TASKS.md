---
name: dottery-tasks
description: Ordered one-prompt task checklist and explicit advancement boundary
tags: [dottery, tasks, progress]
updated: 2026-12-08
---
# Tasks

P0 is the documentation bootstrap. Complete and verify one task before moving on within the user's explicit authorization. D-054 authorizes P19–P24 in order, with verification, review and publication after each; outside that authorization, wait for the user to advance. Full acceptance requirements live in [[PROMPT_PACK]]. Empty owner cells mean unassigned.

## Bootstrap

- [x] P0: Bootstrap the memory system. Documentation only; application checks unavailable until P1.

## Implementation sequence

| Status | Task | Title | Owner | One-line goal |
| --- | --- | --- | --- | --- |
| [x] | P1 | Monorepo scaffold | | Create strict pnpm packages, a minimal Vite/React shell, and passing root checks. |
| [x] | P2 | Data model | | Implement headless typed models, factories, Zod validation, cloning, and serialization. |
| [x] | P3 | Pixel primitives and shape algorithms | | Implement deterministic integer raster tools with readable ASCII golden tests. |
| [x] | P4 | Commands and undo/redo | | Add serializable commands, invertible patches, registry, transactions, and bounded history. |
| [x] | P5 | Selection and symmetry | | Add masks, selection-aware commands, transforms, symmetry, and wrap drawing. |
| [x] | P6 | Color, palettes, indexed mode | | Add color math, palettes, indexed conversion, quantization, dithering, and adjustments. |
| [x] | P7 | Layers, frames, cels, tags | | Add undoable structure editing, deterministic compositing, and playback timing. |
| [x] | P8 | File formats and export | | Add native/PNG/sheet/GIF/APNG formats, round trips, slicing, and CLI export. |
| [x] | P9 | Web app shell and canvas renderer | | Build the editor shell and exact integer-zoom Canvas 2D renderer. |
| [x] | P10 | Drawing tools input | | Wire pointer tools and previews through core commands with gap-free strokes. |
| [x] | P11 | Selection and transform tools UI | | Add selection/move/clipboard/transform tools, symmetry controls, and tiled drawing. |
| [x] | P12 | Color, layers, palette panels | | Build editable color/palette/layer/properties panels with command-backed state. |
| [x] | P13 | Timeline and animation playback | | Build cel timeline, tags, frame editing, onion skins, playback, and previews. |
| [x] | P14 | Tilemap and sprite-sheet import | | Add tilesets/tilemaps, deduplication/export, and a slice-preview import dialog. |
| [x] | P15 | Export dialog and settings | | Expose encoders, export previews, native save, clipboard, and persistent settings. |
| [x] | P16 | Shortcuts, autosave, performance | | Add remappable shortcuts, crash recovery, dirty updates, and measured benchmarks. |
| [x] | P17 | Daemon and live sync | | Implement localhost project ownership, HTTP/WebSocket commands, revisions, and resync. |
| [x] | P18 | MCP server core tools | | Implement validated stdio tools, batching, SDK integration, and real client setup. |
| [ ] | P19 | AI vision loop tools | | Active: capped previews, exact text round trips, diffs, measurements, filmstrips and revision summaries. |
| [ ] | P20 | AI high-level helpers | | Compose deterministic drawing/animation/import/template helpers as single undo steps. |
| [ ] | P21 | AI playbook and MCP prompts | | Finalize the drawing guide and expose MCP prompts/resources and instructions. |
| [ ] | P22 | Test hardening and e2e | | Add properties/fuzzing, complete manual/AI flows, coverage, and GitHub Actions CI. |
| [ ] | P23 | Aseprite import, packaging, license, README | | Add practical Aseprite import, local packaging, final license/docs, and samples. |
| [ ] | P24 | Final audit | | Compare every claimed feature/contract to evidence and prioritize remaining gaps. |

## Advancement boundary

P18 code `716b6728202566e64d2bb56b917041686de56f83` and receipt `028b812` are reviewed/verified/published with exact local/remote/GitHub SHA equality. Startup1870tests/84files pass. The resumed session's later user instruction explicitly authorizes P19–P24 sequentially, with testing/review/publication after each. P19 is active; [[HANDOFF]] owns current state. No package release or hosted deployment is claimed.

Related: [[HANDOFF]], [[SESSION_LOG]], [[KNOWN_ISSUES]].
