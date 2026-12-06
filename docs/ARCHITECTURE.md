---
name: pixelforge-architecture
description: Target packages, command flow, and document model for PixelForge
tags: [pixelforge, architecture, commands]
updated: 2026-12-06
---
# Architecture

**Design status:** target architecture recorded in P0; P1 supplies the workspace/configuration and version-only package entries. The web runtime currently renders a PixelForge heading. Pixel editing, persistence, daemon, CLI, and MCP behavior remain planned. [[DECISIONS]] records the constraints; [[TASKS]] records when each part is implemented.

## Package layout

| Path | Responsibility | Runtime boundary |
| --- | --- | --- |
| `packages/core` | Types, validation, pixel buffers, raster algorithms, commands, patches, history, selections, compositor, timeline, format logic | Headless TypeScript; no DOM or UI framework |
| `apps/web` | Vite + React shell, Canvas 2D rendering, input tools, panels, dialogs, timeline | Browser; uses core and a DocumentStore boundary |
| `packages/daemon` | Own open projects, serialize edits, persist data, HTTP + WebSocket API, revision stream | Node; localhost only by default |
| `packages/mcp` | MCP stdio transport, schemas, error translation, compact responses, client origin | Node; thin bridge to daemon, no duplicate pixel logic |
| `packages/cli` | Optional local export and batch entry points | Node; reuses core and daemon APIs as appropriate |
| `docs` | Project memory, decisions, contracts, test procedures, handoffs | Markdown with frontmatter and wikilinks |

These package directories now exist. Each headless package builds `dist/index.js` and `dist/index.d.ts` from a version export; no adapters or document engine have been implemented. `apps/web` uses Vite + React and a separate DOM-enabled TypeScript configuration. Production headless configs exclude tests and expose no DOM libraries or ambient Node globals; check configs include smoke tests.

## Shared live document flow

1. The manual UI or MCP client expresses an intent as a validated, serializable command. MCP routes through the daemon; it never edits a separate hidden canvas.
2. The daemon owns the live project, validates bounds/authentication/size, and orders commands. Every command carries a user or `ai:<client-name>` origin.
3. Core applies the command deterministically and returns an invertible patch. A labeled batch creates one logical history entry.
4. The daemon increments a monotonically increasing revision and broadcasts the patch to all WebSocket clients.
5. The UI applies patches and redraws dirty regions. A revision gap triggers a snapshot resync; the server's order is authoritative.
6. Undo/redo also goes through the same owner and patch stream, so AI and manual edits stay consistent.

Offline standalone mode uses core directly behind the same DocumentStore interface. In daemon-connected mode the server owns history; do not maintain divergent authoritative copies. DocumentStore and wire schemas are specified and tested at P17, not assumed implemented now.

## Planned document model

- **Project:** schema version, stable ID/name, sprites, palettes, created/updated timestamps.
- **Sprite:** integer dimensions, RGBA/indexed color mode, layers, frames, cels, tags, palette reference, pixel aspect, and guide grid settings.
- **Layer:** ID/name/type, order, parent group, visibility, lock, byte opacity, blend mode. Tilemap data arrives at P14.
- **Frame:** integer index and positive integer duration in milliseconds.
- **Cel:** layer/frame association, integer offset, pixel buffer, optional linked source. Linked ownership and serialization must be explicit in P2/P7.
- **Pixel buffer:** RGBA `Uint8ClampedArray` with four bytes per pixel; indexed `Uint8Array` with palette index 0 transparent. Buffer lengths must match dimensions.
- **Palette:** stable ID/name and RGBA entries with optional labels. **Tag:** inclusive frame interval, direction, and repeat behavior.

P2 must supply factory functions, Zod validation, deep clone, and a JSON-safe serialization choice recorded as a new decision. This outline is not a published TypeScript or wire schema.

## Coordinate and rendering boundary

Top-left is (0, 0), x grows right, y grows down. Dimensions, stored pixel coordinates, cel offsets, and raster indices are integers. Half-grid symmetry axes are encoded as doubled integers. Transient color/view/rotation calculations may be fractional; results are rounded by a documented deterministic rule before raster storage.

Canvas composite buffers stay at 1:1 resolution. Browser rendering uses integer zoom, `imageSmoothingEnabled = false`, CSS `image-rendering: pixelated`, and device-pixel-ratio handling. P9 must test exact cell centers and borders, including odd viewport sizes. See [[TESTING]].

## Commands, persistence, and safety

- Every committed mutation uses commands; overlays remain transient until commit. P4 defines registry/history/patch schemas, inversion, grouping, merge policy, and memory limits.
- Native persistence is a versioned project manifest plus PNG assets, stored in a folder or ZIP container; P8 implements `.pforge` ZIP round trips and migration hooks.
- Network schemas, unknown-command errors, and revision recovery are explicit P17-P19 deliverables. Core algorithms remain transport-independent.
- The planned daemon binds to `127.0.0.1:7433`, checks browser origins, uses a random token for non-browser clients, and caps command sizes. No externally exposed service is part of P0.
- File paths and imports cross trust boundaries: validate input, reject malformed dimensions/buffers, and avoid writing outside explicit user destinations.

Related: [[PROJECT_BRIEF]], [[MCP_TOOLS]], [[CONVENTIONS]], [[KNOWN_ISSUES]].
