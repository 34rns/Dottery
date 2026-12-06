---
name: pixelforge-architecture
description: Target packages, command flow, and document model for PixelForge
tags: [pixelforge, architecture, commands]
updated: 2026-12-06
---
# Architecture

**Design status:** P1 supplies the workspace; P2 adds the headless document model and JSON snapshots; P3 implements standalone raster algorithms and ASCII fixtures. The web runtime currently renders a PixelForge heading. Commands, editor drawing integration, native file persistence, daemon, CLI, and MCP behavior remain planned. [[DECISIONS]] records the constraints; [[TASKS]] records when each part is implemented.

## Package layout

| Path | Responsibility | Runtime boundary |
| --- | --- | --- |
| `packages/core` | Types, validation, pixel buffers, raster algorithms, commands, patches, history, selections, compositor, timeline, format logic | Headless TypeScript; no DOM or UI framework |
| `apps/web` | Vite + React shell, Canvas 2D rendering, input tools, panels, dialogs, timeline | Browser; uses core and a DocumentStore boundary |
| `packages/daemon` | Own open projects, serialize edits, persist data, HTTP + WebSocket API, revision stream | Node; localhost only by default |
| `packages/mcp` | MCP stdio transport, schemas, error translation, compact responses, client origin | Node; thin bridge to daemon, no duplicate pixel logic |
| `packages/cli` | Optional local export and batch entry points | Node; reuses core and daemon APIs as appropriate |
| `docs` | Project memory, decisions, contracts, test procedures, handoffs | Markdown with frontmatter and wikilinks |

These package directories now exist. Core builds its version and model API to ESM/declarations; the other headless packages still export only their versions. No editing adapters exist. `apps/web` uses Vite + React and a separate DOM-enabled TypeScript configuration. Production headless configs exclude tests and expose no DOM libraries or ambient Node globals; check configs include unit tests.

## Shared live document flow

1. The manual UI or MCP client expresses an intent as a validated, serializable command. MCP routes through the daemon; it never edits a separate hidden canvas.
2. The daemon owns the live project, validates bounds/authentication/size, and orders commands. Every command carries a user or `ai:<client-name>` origin.
3. Core applies the command deterministically and returns an invertible patch. A labeled batch creates one logical history entry.
4. The daemon increments a monotonically increasing revision and broadcasts the patch to all WebSocket clients.
5. The UI applies patches and redraws dirty regions. A revision gap triggers a snapshot resync; the server's order is authoritative.
6. Undo/redo also goes through the same owner and patch stream, so AI and manual edits stay consistent.

Offline standalone mode uses core directly behind the same DocumentStore interface. In daemon-connected mode the server owns history; do not maintain divergent authoritative copies. DocumentStore and wire schemas are specified and tested at P17, not assumed implemented now.

## Document model (P2)

- **Project:** schema version, stable ID/name, sprites, palettes, created/updated timestamps.
- **Sprite:** integer dimensions, RGBA/indexed color mode, layers, frames, cels, tags, palette reference, pixel aspect, and guide grid settings.
- **Layer:** ID/name/type, array order, optional parent group, visibility, lock, byte opacity, blend mode. Tilemap data arrives at P14.
- **Frame:** integer index and positive integer duration in milliseconds.
- **Cel:** stored in `sprite.cels`, unique by layer/frame; signed integer offset, pixel buffer, optional linked source identified by layer/frame. A link references an unlinked owner in the same sprite and shares its exact runtime buffer. Chains, cycles, missing owners, and duplicate payloads are rejected.
- **Pixel buffer:** RGBA `Uint8ClampedArray` with four bytes per pixel; indexed `Uint8Array` with palette index 0 transparent. Buffer lengths must match dimensions.
- **Palette:** stable ID/name and RGBA entries with optional labels. **Tag:** inclusive frame interval, direction, and repeat behavior.

`src/index.ts` exports the model types, strict Zod schemas, factories, clone helpers, and `serializeProject`/`deserializeProject`. Integer fields reject fractions, unsafe values, and invalid ranges. Buffer sides are 1..2048; exact byte lengths, dense frame indices, valid group parents, tag bounds, unique IDs, and palette references are checked. Indexed palettes require transparent entry zero and all stored indices in range. Group/tilemap layers are metadata only; P2 cels attach to image layers.

Factories and deep clones own independent mutable data while retaining explicit sharing among linked cels inside the copy. Validation borrows typed arrays; it rejects shared-memory backing and overlapping bytes among unlinked owners, including different typed-array views and cross-sprite aliases. Disjoint non-shared views remain valid. See D-015.

P2 snapshots are version-1 JSON with canonical base64 byte payloads for owning cels; linked records omit buffers and restore sharing in a second pass, including forward references. Decoding validates encoding, byte counts, and the entire reconstructed graph. This is an in-memory snapshot boundary, not the `.pforge` ZIP/PNG format or daemon wire protocol planned for P8/P17. See D-014.

## Coordinate and rendering boundary

Top-left is (0, 0), x grows right, y grows down. Dimensions, stored pixel coordinates, cel offsets, and raster indices are integers. Half-grid symmetry axes are encoded as doubled integers. Transient color/view/rotation calculations may be fractional; results are rounded by a documented deterministic rule before raster storage.

Canvas composite buffers stay at 1:1 resolution. Browser rendering uses integer zoom, `imageSmoothingEnabled = false`, CSS `image-rendering: pixelated`, and device-pixel-ratio handling. P9 must test exact cell centers and borders, including odd viewport sizes. See [[TESTING]].

## Standalone raster algorithms (P3)

`packages/core/src/raster/index.ts` is the local raster barrel. It exports buffer primitives (`getPixel`, `setPixel`, `clear`, `fillRect`, `copyRegion`, `blit`, `composite`), strokes/brushes (`stamp`, `line`, `polyline`, `pixelPerfect`), shapes (`rectangle`, `ellipse`, `circle`), fills (`floodFill`, `gradientFill`), Bayer/checker/custom patterns, and exact ASCII conversion. Package-root model exports remain compatible with P2; later core modules can consume the local raster barrel.

Operations mutate only the explicit standalone buffer and return net changed row-major indices (`y * width + x`) where useful. They do not edit project graphs or supply undo; P4 commands will own committed document edits. Colors are an RGBA byte object or an indexed byte matching the buffer. Inputs validate before writes; clipping preserves line raster phase, and overlapping blits/custom stamps snapshot their sources.

Geometry uses `Point {x,y}` and `Rect {x,y,width,height}`. Signed extents count pixels: `x=3,width=-3` covers x=1..3. Zero extents draw nothing; radius-zero circles draw one pixel. `getPixel` outside the buffer returns `undefined`; out-of-bounds writes do nothing. `copyRegion` pads outside with zero, keeps requested dimensions in independent storage, and returns `undefined` for zero area. D-016 records bounds and work limits.

Lines use Bresenham; ellipses/circles use midpoint stepping with symmetric even/odd bounds. Square/circle brushes stamp around `center - floor(size/2)`; custom brushes carry their own colors. Solid tools replace colors exactly. RGBA custom stamps/blits composite source-over with normal/multiply/screen/overlay/add/subtract or destination-out erase; byte opacity and exact final half-up rounding are specified in D-017. Indexed blits/stamps treat zero as transparent and support normal/full-opacity copying.

Flood fill uses four-connected scanline traversal or global matching; tolerance is inclusive maximum RGBA-channel distance (including hidden RGB), or numeric index distance in indexed mode. Masks restrict writes while traversal follows connectivity. Bayer 2/4/8, checker, and custom rank matrices anchor to absolute canvas coordinates. Linear gradients dither between the exact two endpoint colors, including indexed endpoints; no intermediate palette conversion is implied. See D-018 and [[TESTING]] for pattern and fixture contracts.

## Commands, persistence, and safety

- Every committed mutation uses commands; overlays remain transient until commit. P4 defines registry/history/patch schemas, inversion, grouping, merge policy, and memory limits.
- Native persistence is a versioned project manifest plus PNG assets, stored in a folder or ZIP container; P8 implements `.pforge` ZIP round trips and migration hooks.
- Network schemas, unknown-command errors, and revision recovery are explicit P17-P19 deliverables. Core algorithms remain transport-independent.
- The planned daemon binds to `127.0.0.1:7433`, checks browser origins, uses a random token for non-browser clients, and caps command sizes. No externally exposed service is part of P0.
- File paths and imports cross trust boundaries: validate input, reject malformed dimensions/buffers, and avoid writing outside explicit user destinations.

Related: [[PROJECT_BRIEF]], [[MCP_TOOLS]], [[CONVENTIONS]], [[KNOWN_ISSUES]].
