---
name: dottery-tasks
description: Ordered one-prompt task checklist and explicit advancement boundary
tags: [dottery, tasks, progress]
updated: 2026-12-09
---
# Tasks

P0 is the documentation bootstrap. Complete and verify one task before moving on. [[PROMPT_PACK]] records P0–P24, and [[EXTENSION_PROMPT_PACK]] records E0–E26. Empty owner cells mean unassigned.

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
| [x] | P19 | AI vision loop tools | | Capped previews, exact text round trips, diffs, measurements, filmstrips and revision summaries. |
| [x] | P20 | AI high-level helpers | | Published07ee9e2: deterministic helpers, exact one-step Undo and non-exporting guides. |
| [x] | P21 | AI playbook and MCP prompts | | Drawing guide, four prompts, playbook/palette resources and packaged skill. |
| [x] | P22 | Test hardening and e2e | | Seeded properties/input validation, full manual/MCP flows, core coverage gate and GitHub Actions CI. |
| [x] | P23 | Aseprite import, packaging, license, README | | Read-only Aseprite conversion, local launcher tarball, MIT license and an original sample. |
| [x] | P24 | Final audit | | Evidence for every brief item, grid/architecture review, exact live MCP schemas and prioritized backlog. |

## Advancement boundary

E0–E26 are complete. The user advanced E26 after E25 verification and kept the extension on the local branch. Both backlogs are follow-up work and require separate authorization. [[HANDOFF]] records verification and publication status.

## Extension pack

| Status | Task | Title | Owner |
| --- | --- | --- | --- |
| [x] | E0 | Rename compatibility and extension registration | |
| [x] | E1 | Reference data model | |
| [x] | E2 | Reference commands and compositor rules | |
| [x] | E3 | Reference UI | |
| [x] | E4 | Reference assist tools | |
| [x] | E5 | MCP reference tools and inbox | |
| [x] | E6 | Make-from-reference workflows | |
| [x] | E7 | Watch mode (live AI drawing) | |
| [x] | E8 | Headless mode | |
| [x] | E9 | Beginner mode | |
| [x] | E10 | Easy animation and sheet maker | |
| [x] | E11 | Full AI control parity | |
| [x] | E12 | Art brief and style bible | |
| [x] | E13 | AI perception upgrade (better eyes) | |
| [x] | E14 | Art quality engine | |
| [x] | E15 | Pro art process library and style presets | |
| [x] | E16 | AI status panel (read-only), checkpoints, variants, scope locks | |
| [x] | E17 | Canvas pins and change proposals | |
| [x] | E18 | Making-of replay and audit trail | |
| [x] | E19 | Brand and icon | |
| [x] | E20 | Demo project and automated screenshots | |
| [x] | E21 | Professional README | |
| [x] | E22 | GitHub repo polish | |
| [x] | E23 | Docs site, SEO, live demo | |
| [x] | E24 | npm, MCP registries, distribution | |
| [x] | E25 | Release engineering | |
| [x] | E26 | Final audit | |

## Extension audit backlog

The [extension audit](AUDIT_EXTENSION.md) explains these gaps. P1 is highest priority. Public changes require owner approval.

| ID | Priority | Gap | Evidence needed to close |
| --- | --- | --- | --- |
| EB01 | P1 | Public repository metadata, Pages and release verification | After approval, compare GitHub About and topics with [GITHUB_SETUP.md](GITHUB_SETUP.md), deploy and smoke-test the hosted site and `/app/`, and verify hosted CI, live package/provenance and downloaded release checksums. Run the Linux container smoke with a Docker engine. |
| EB02 | P1 | The full art gate flags intentionally transparent margins on style studies | Define how reference purpose affects comparison, then verify on both the Sedge-style opaque-card case and a faithful tracing case. Preserve good warnings for real mismatches. Run the accepted workflow through a real MCP client and review both poses and the reported gate. |
| EB03 | P2 | Beginner guide/tour wording and blank playback | Match **New image** on Welcome and have the tour demonstrate two visible poses before Play. Run fresh desktop and narrow tours with a visibly changed loop and decoded export. |
| EB04 | P2 | Watch latency at larger scale | Extend B13 with a real long-running MCP stream and measure input and presentation timing on large sparse and linked projects. Confirm bounded replay and exact pixels during takeover, Undo and resync. |
| EB05 | P2 | Cross-client, browser and engine acceptance | Use B11/B12 to verify real desktop MCP hosts and additional engines, then import current sprite-sheet sidecars in the intended game engines. Keep OS permissions, local preferences and recovery exceptions explicit. |
| EB06 | P3 | Registry, community and launch verification | After release approval, check the registry listing and discovery instructions; verify the Reddit community rules before using either draft. Confirm gallery and Discussions links from the published site. |

## Backlog

P1 is the most important follow-up for ordinary use; P2 extends controls and compatibility; P3 is optional distribution work. The acceptance checks below correspond to the gaps in [[AUDIT]].

| ID | Priority | Gap | Evidence needed to close |
| --- | --- | --- | --- |
| B01 | P1 | Browser-native project Open, including a path for Aseprite conversion without a terminal | Open a native file from the browser, preserve current work on Cancel/error, and prove exact pixels and shared/local ownership after reopen. |
| B02 | P1 | Shared filesystem recovery and settings; stable browser origin for packaged offline sessions | Relaunch through the normal package entry and recover the intended project/preferences without cross-project leakage. Verify crash/retry behavior with bounded temporary files. An ephemeral launcher port currently changes the storage origin. |
| B13 | P1 | Maximum-document latency, aggregate heap and durability/deadline coverage | Measure 2048 px edit-start latency and peak memory with documented fixtures; verify expiry, resync and interrupted persistence without altering pixel/history guarantees. |
| B03 | P2 | Custom brush stamps, bucket mode/tolerance and dither pattern controls in the manual editor | Expose existing core options; verify revised inputs, exact pixels and one-step Undo for each exposed control. |
| B04 | P2 | Color-range selection, marquee-only translation and dedicated 180°/270° actions | Browser tests verify Boolean mask edges, unchanged content for marquee-only movement and exact integer rotations. |
| B05 | P2 | Direct cel offset and Flatten controls; safe compatible canvas edits for tilemaps and guides | Test predictable edit/undo, locks and export preservation. Keep rejecting combinations that cannot preserve data. |
| B06 | P2 | Manual palette sort/dedup/extraction and general adjustments/quantization | Use the existing core operations; test indexed shared users, exact Undo and explicit handling of lossy conversions. |
| B07 | P2 | Layer selection and edge extrusion in the browser export dialog | Compare the prepared preview and decoded export to literal expected bytes and metadata. |
| B08 | P2 | Live-edit command-line workflow | Only if needed, reuse the daemon queue and expected revisions; verify a CLI edit appears in the browser and shares one Undo step. The current CLI handles local files. |
| B09 | P2 | Broader Aseprite compatibility and binary export | Prioritize real fixtures for additional blends, tilemaps and tags; define per-feature import/export fidelity and reject unrepresentable documents. |
| B11 | P2 | Desktop client/prompt UI, project-config startup and direct OpenCode tool execution | Exercise real clients with temporary settings and no required paid model call. Verify discoverability, exact draw/Undo and bounded recovery behavior. |
| B12 | P2 | Other browser engines, physical input/display devices and accessibility interoperability | Exercise grid/zoom, touch/pen, keyboard and a representative screen-reader flow; record exact configurations and failures. |
| B10 | P3 | Bare npm invocation and optional desktop wrapper | Obtain registry authorization before publishing. If a wrapper is requested, test the packaged daemon lifecycle and pixel fidelity across target platforms. |

Related: [[AUDIT]], [[HANDOFF]], [[SESSION_LOG]], [[KNOWN_ISSUES]].
