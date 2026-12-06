---
name: dottery-architecture
description: Target packages, command flow, and document model for Dottery
tags: [dottery, architecture, commands]
updated: 2026-12-06
---
# Architecture

**Design status:** P1 supplies the workspace; P2 adds the headless document model and JSON snapshots; P3 implements standalone raster algorithms and ASCII fixtures; P4 adds commands, patches, and bounded undo/redo. The web runtime currently renders a Dottery heading. Editor drawing integration, native file persistence, daemon, CLI, and MCP behavior remain planned. [[DECISIONS]] records the constraints; [[TASKS]] records when each part is implemented.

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

P2 snapshots are version-1 JSON with canonical base64 byte payloads for owning cels; linked records omit buffers and restore sharing in a second pass, including forward references. Decoding validates encoding, byte counts, and the entire reconstructed graph. This is an in-memory snapshot boundary, not the `.dottery` ZIP/PNG format or daemon wire protocol planned for P8/P17. See D-014 and D-019.

## Coordinate and rendering boundary

Top-left is (0, 0), x grows right, y grows down. Dimensions, stored pixel coordinates, cel offsets, and raster indices are integers. Half-grid symmetry axes are encoded as doubled integers. Transient color/view/rotation calculations may be fractional; results are rounded by a documented deterministic rule before raster storage.

Canvas composite buffers stay at 1:1 resolution. Browser rendering uses integer zoom, `imageSmoothingEnabled = false`, CSS `image-rendering: pixelated`, and device-pixel-ratio handling. P9 must test exact cell centers and borders, including odd viewport sizes. See [[TESTING]].

## Standalone raster algorithms (P3)

`packages/core/src/raster/index.ts` is the local raster barrel. It exports buffer primitives (`getPixel`, `setPixel`, `clear`, `fillRect`, `copyRegion`, `blit`, `composite`), strokes/brushes (`stamp`, `line`, `polyline`, `pixelPerfect`), shapes (`rectangle`, `ellipse`, `circle`), fills (`floodFill`, `gradientFill`), Bayer/checker/custom patterns, and exact ASCII conversion. Package-root model exports remain compatible with P2; later core modules can consume the local raster barrel.

Operations mutate only the explicit standalone buffer and return net changed row-major indices (`y * width + x`) where useful. They do not edit project graphs or supply undo; P4 commands own committed document edits. Colors are an RGBA byte object or an indexed byte matching the buffer. Inputs validate before writes; clipping preserves line raster phase, and overlapping blits/custom stamps snapshot their sources.

Geometry uses `Point {x,y}` and `Rect {x,y,width,height}`. Signed extents count pixels: `x=3,width=-3` covers x=1..3. Zero extents draw nothing; radius-zero circles draw one pixel. `getPixel` outside the buffer returns `undefined`; out-of-bounds writes do nothing. `copyRegion` pads outside with zero, keeps requested dimensions in independent storage, and returns `undefined` for zero area. D-016 records bounds and work limits.

Lines use Bresenham; ellipses/circles use midpoint stepping with symmetric even/odd bounds. Square/circle brushes stamp around `center - floor(size/2)`; custom brushes carry their own colors. Solid tools replace colors exactly. RGBA custom stamps/blits composite source-over with normal/multiply/screen/overlay/add/subtract or destination-out erase; byte opacity and exact final half-up rounding are specified in D-017. Indexed blits/stamps treat zero as transparent and support normal/full-opacity copying.

Flood fill uses four-connected scanline traversal or global matching; tolerance is inclusive maximum RGBA-channel distance (including hidden RGB), or numeric index distance in indexed mode. Masks restrict writes while traversal follows connectivity. Bayer 2/4/8, checker, and custom rank matrices anchor to absolute canvas coordinates. Linear gradients dither between the exact two endpoint colors, including indexed endpoints; no intermediate palette conversion is implied. See D-018 and [[TESTING]] for pattern and fixture contracts.

## Commands and history (P4)

`packages/core/src/commands/index.ts` is the local command barrel; the package-root P2 exports remain unchanged. It exports `createCommand(input: unknown)`, `serializeCommand(input)`, `deserializeCommand(json: string)`, frozen `registry` factories keyed by type, `serializeBuffer(buffer)`, `applyPatch(project, patch)`, `invertPatch(patch)`, `History`, and their data types. Commands are owned, deeply frozen `{type, params, apply(project): Patch}` objects. Serialized descriptors contain only `{type, params}`; history and serialization recognize legitimate runtime commands without executing caller-provided callbacks.

Each pixel command targets an existing image cel with `{spriteId, layerId, frameIndex}`. Coordinates are cel-local, independent of cel offsets or sprite bounds. Linked targets resolve to their unlinked owner. Every cel sharing the affected bytes, including all links and their ancestor groups, must be unlocked; selecting an owner or another link cannot bypass a lock. No implicit cel creation or color-mode conversion occurs. Indexed input colors and every source index must exist in the destination palette, including clipped input. Commands do not generate IDs or change timestamps.

| Command | Params in addition to `target` |
| --- | --- |
| `SetPixels` | `pixels: {x,y,color}[]`, processed in order with last write winning |
| `DrawLine` | `from`, `to`, `color`, optional `options: {brush?,mask?}` |
| `DrawRect`, `DrawEllipse` | `rect`, `color`, optional `options: {filled?}` |
| `FloodFill` | `seed`, `color`, optional `options: {contiguous?,tolerance?,mask?}` |
| `ClearRegion` | Nonnegative-extent `rect`, optional `mask`; writes zero including hidden RGB |
| `PasteBuffer` | `buffer`, integer `x`,`y`, optional `options: {mode?,opacity?}` |
| `Batch` | Only `commands: CommandData[]`; recursively executes as one atomic net edit |

Drawing reuses P3's raster behavior, including signed draw-shape extents, zero-size no-ops, clipping, brushes, dither masks, exact RGBA blending, and transparent indexed paste. Paste/custom brushes carry `{colorMode,width,height,encoding:"base64",data}` from `serializeBuffer`; typed arrays are not command JSON. Masks here are P3 dither masks, not P5 selections. Strict schemas reject extra fields and lossy/non-JSON values. Optional fields are omitted, not explicitly `undefined`. Bounds include 1,024 total command nodes, depth 16, and 65,536 SetPixels samples, plus P2/P3 limits. Generic JSON caps depth at 64, arrays at 4,194,304 elements, and traversal at 67,108,864 nodes; transports still need outer payload caps.

**Patches:** `{version:1, projectId, changes}` contains ordered `pixels` or `value` changes. Pixel changes identify the canonical owner, mode/dimensions, and sorted unique row-major `{index,before,after}` pairs. Commands coalesce each owner's earliest-before/final-after values and omit net no-ops. Replay checks expected old values, locks, targets, and the final model on isolated working state before committing; late errors leave the project unchanged. Pixel-only commits retain live sprites, cels, buffers, typed arrays, and linked sharing. Inversion reverses change-record order and swaps before/after; ordinary JSON round trips preserve replay.

Value changes are `{kind:"value",path:(string|number)[],before,after}` on the P2 serialized JSON/base64 snapshot. Paths replace existing own members; replace a container to add/remove members, or use `[]` for the whole snapshot. Prototype-sensitive keys and wrong array-index types reject. The final project ID is stable. Structural application reconstructs and validates linked sharing, preserves the project root, and may replace all nested identities. Locked cel content is protected at both endpoints, so lock/unlock metadata alone is invertible while combined paint-and-lock/unlock-and-paint rejects. A mixed patch must restore a valid graph before a following pixel record. Structural editing commands remain P7 work.

**History:** `new History(project, {maxEntries?,memoryBudgetBytes?})` exposes `execute(command,{label?,mergeKey?})`, `undo()`, `redo()`, `begin(label)`, `commit()`, `rollback()`, and getter-only counts, labels, and `memoryUsageBytes`. Batch is one entry. Only consecutive SetPixels/DrawLine operations with an explicit matching merge key and canonical owner/mode/dimensions merge, retaining the first label. Undo/redo, incompatible or unkeyed strokes, any non-stroke operation, and transaction boundaries end merging. Matching no-op strokes preserve a merge sequence; other no-ops end it while preserving redo and entry counts.

Transactions do not nest; pending edits are visible immediately. Commit retains one labeled net entry; rollback restores the previous pixels. Undo/redo during a transaction and unmatched boundaries reject. Rollback and empty commits preserve redo; nonempty ordinary edits/commits clear it. Returned patches are detached from retained history. Conflicts preserve stacks/pending state for recovery rather than silently overwriting external changes.

Default retention is 100 entries and 64 MiB. Limits are nonnegative safe integers. Memory counts UTF-8 serialized `{label,patch,stroke?}` entry bytes across undo and redo, excluding pending patches, working copies, strings, and runtime overhead. Oldest undo entries are evicted to satisfy both limits. Zero capacity or an individually oversized entry applies the edit but clears retained history. This is a retained-data budget, not a peak heap guarantee; staging currently clones the project and large-document performance is unmeasured. See D-020/D-021 and [[TESTING]].

## Persistence and safety

- Every committed mutation uses commands; overlays remain transient until commit. Future UI/CLI/daemon/MCP adapters must use the P4 command boundary.
- Native persistence is a versioned project manifest plus PNG assets, stored in a folder or ZIP container; P8 implements `.dottery` ZIP round trips and migration hooks.
- Network schemas, unknown-command errors, and revision recovery are explicit P17-P19 deliverables. Core algorithms remain transport-independent.
- The planned daemon binds to `127.0.0.1:7433`, checks browser origins, uses a random token for non-browser clients, and caps command sizes. No externally exposed service is part of P0.
- File paths and imports cross trust boundaries: validate input, reject malformed dimensions/buffers, and avoid writing outside explicit user destinations.

Related: [[PROJECT_BRIEF]], [[MCP_TOOLS]], [[CONVENTIONS]], [[KNOWN_ISSUES]].
