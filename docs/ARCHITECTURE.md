---
name: dottery-architecture
description: Target packages, command flow, and document model for Dottery
tags: [dottery, architecture, commands]
updated: 2026-12-07
---
# Architecture

**Design status:** P1 supplies the workspace; P2 adds the headless document model and JSON snapshots; P3 implements standalone raster algorithms and ASCII fixtures; P4 adds commands, patches, and bounded undo/redo. P5 selections/transforms/symmetry/wrapping and P6 color/palettes/indexed tools are complete; [[TESTING]] records 559 passing tests and review repairs. The web runtime currently renders a Dottery heading. Editor drawing integration, native file persistence, daemon, CLI, and MCP behavior remain planned. [[DECISIONS]] records the constraints; [[TASKS]] records when each part is implemented.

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

Value changes are `{kind:"value",path:(string|number)[],before,after}` on the P2 serialized JSON/base64 snapshot. Paths replace existing own members; replace a container to add/remove members, or use `[]` for the whole snapshot. Prototype-sensitive keys and wrong array-index types reject. The final project ID is stable. Structural application reconstructs and validates linked sharing, preserves the project root, and may replace all nested identities. Locked cel content is protected at both endpoints, so lock/unlock metadata alone is invertible while combined paint-and-lock/unlock-and-paint rejects. A mixed patch must restore a valid graph before a following pixel record. Palette and color-mode commands extend this contract in P6; other structural editing commands remain P7 work.

**History:** `new History(project, {maxEntries?,memoryBudgetBytes?})` exposes `execute(command,{label?,mergeKey?})`, `undo()`, `redo()`, `begin(label)`, `commit()`, `rollback()`, and getter-only counts, labels, and `memoryUsageBytes`. Batch is one entry. Only consecutive SetPixels/DrawLine operations with an explicit matching merge key and canonical owner/mode/dimensions merge, retaining the first label. Undo/redo, incompatible or unkeyed strokes, any non-stroke operation, and transaction boundaries end merging. Matching no-op strokes preserve a merge sequence; other no-ops end it while preserving redo and entry counts.

Transactions do not nest; pending edits are visible immediately. Commit retains one labeled net entry; rollback restores the previous pixels. Undo/redo during a transaction and unmatched boundaries reject. Rollback and empty commits preserve redo; nonempty ordinary edits/commits clear it. Returned patches are detached from retained history. Conflicts preserve stacks/pending state for recovery rather than silently overwriting external changes.

Default retention is 100 entries and 64 MiB. Limits are nonnegative safe integers. Memory counts UTF-8 serialized `{label,patch,stroke?}` entry bytes across undo and redo, excluding pending patches, working copies, strings, and runtime overhead. Oldest undo entries are evicted to satisfy both limits. Zero capacity or an individually oversized entry applies the edit but clears retained history. This is a retained-data budget, not a peak heap guarantee; staging currently clones the project and large-document performance is unmeasured. See D-020/D-021 and [[TESTING]].

## Selection, transforms, and mapped drawing (P5)

P5's local barrels are `selection/index.ts`, `transform/index.ts`, and `symmetry/index.ts`. D-022/D-023 record their contracts; [[2026-12-07-p5-selection-symmetry]] tracks verification and final review. P2 model/package-root exports and project snapshots remain unchanged.

**Selection:** `SelectionMask {width,height,data:Uint8Array}` is transient sprite-space state, with one row-major bit per pixel, LSB first, and zero unused tail bits. Sides are 1..2048, storage exactly `ceil(width*height/8)` bytes (at most 512 KiB). Validation rejects shared/resizable backing, invalid views, accessors, unknown members, dimensions, lengths, and nonzero tail bits. `SerializedSelection` has the same dimensions, `encoding:"base64"`, and canonical byte data. Helpers return owned storage:

- `createSelection`, `cloneSelection`, `validateSelection`, `serializeSelection`, `deserializeSelection`, `selectionContains`, and `selectionBounds` (undefined when empty).
- `rectangleSelection`, `ellipseSelection`, `polygonSelection`, `wandSelection`, and `colorRangeSelection`. Rectangles/ellipses reuse P3 signed extents/midpoint geometry; polygons use integer vertices and even/odd filling of pixel centers `(x+.5,y+.5)`, including boundary centers. Wand uses four-connected scanline or global matching; tolerance is inclusive maximum RGBA-channel distance including hidden RGB, or raw numeric index distance.
- `combineSelections(a,b,"add"|"subtract"|"intersect")`, `invertSelection`, `clearSelection`, and `moveSelection(mask,dx,dy,wrapX?,wrapY?)`. Boolean masks require matching dimensions. Moving bounds alone leaves content unchanged; translation clips or wraps selected axes over mask dimensions.

Polygon input caps at 4096 vertices and 8,388,608 row-edge visits, plus sorted crossings/output spans. Ellipse extents cap at 8192; coordinates/offsets use P3's magnitude 1,000,000 guard. Wand scratch is at most 20 MiB plus output at maximum dimensions. These are work/storage bounds, not measured performance targets.

**Drawing context:** every drawing command accepts optional `params.context:{selection?:SerializedSelection,symmetry?:Symmetry,tile?:TileMode}`; Batch children capture their own context. No context, an empty context, or explicit none/none without selection retains P4 behavior. A present empty selection allows no writes. Selection dimensions must match the sprite. Source geometry is emitted before clipping, then addressed-cel offset, symmetry, wrapping, sprite clipping, and destination selection apply before mapping back to owner bytes. This includes off-canvas/thick/custom stamps. Dither stays anchored to original local source samples. All shared-content locks remain enforced.

Symmetry modes are `{mode:"none"}`, horizontal with `axisX2`, vertical with `axisY2`, both with both axes, and radial with `centerX2,centerY2,count`. Horizontal mirrors x, vertical mirrors y. Doubled signed axes/centers (magnitude at most 2,000,000) support half-pixel centers. Radial count is 2..64, emitting increasing clockwise spokes; exact quarter turns use integer permutations, other angles use precomputed trig, and destination rounding is `floor(v+.5)`. `TileMode` is `none|x|y|both`. Symmetry precedes positive-modulo wrapping, then clipping/deduplication, so each source orbit composites an axis/center destination once. `mapDrawingPoint` validates directly; `prepareDrawingMapper` validates/owns configuration once for raster loops.

Context drawing shares a 16,777,216 conservative candidate-times-orbit budget across the whole command/Batch, including clipped/unselected candidates. Lines count center steps times brush area; rectangles/clear count full bounding area, filled ellipses area, ellipse outlines `4*(width+height)`, paste source area, and flood traversal area. Generated points after cel offsets still obey the 1,000,000 coordinate guard. Invalid/over-budget late children leave the live document/history unchanged. P3 shape/stroke/flood visitors share existing geometry. Flood reads immutable source pixels; selection filters writes without breaking connectivity. Tile fill traverses a sprite-sized zero-padded cel view with toroidal neighbors only on enabled axes.

**Transforms:** `transformBuffer(buffer,operation)` returns owned buffers; `validateTransformOperation` returns strict detached descriptors. Operations are flip (horizontal/vertical), clockwise rotate (90/180/270), scale (integer factor 1..2048), shift (`dx,dy,wrapX?,wrapY?`), and rotsprite (finite degrees). Final sides stay within 2048. Quarter turns swap dimensions; scale replicates exact pixels; shift retains dimensions with zero exposure and independent wrapping. Hidden RGBA and indexed values remain exact.

Rotsprite applies the [primary Scale2x neighborhood rules](https://www.scale2x.it/algorithm) three times, comparing exact packed colors and clamping missing border neighbors. It inverse-rotates the 8x result using nearest sampling, then takes high center samples `(8*x+4,8*y+4)`. Output sides are `ceil(abs(w*cos)+abs(h*sin))` and the corresponding swapped formula; both high-resolution grids rotate about `(size-1)/2`. Nearest ties use `floor(v+.5)`; void pixels are zero. Exact signed remainder multiples of 90 use exact fastpaths; nearly-quarter/tiny angles remain arbitrary. A preflight caps conservative scratch/output accounting at 64 MiB: `4*85*sourcePixels + 4*64*outputPixels + outputChannels*outputPixels`. This includes four packed source/Scale2x planes, a rotated plane, and final bytes; it is not an aggregate process heap guarantee. No antialiasing or intermediate colors occur.

`Transform` is the ninth registry factory: `{target,operation,scope?:"layer"|"selection",selection?:SerializedSelection}`. Layer is default and exact-replaces the existing cel canvas with transformed output, clipping enlarged output and zero-filling exposure. Selection scope requires a sprite mask, transforms the selected bounding-box content and membership, clears selected source pixels, then pastes only transformed members at the same anchor. Holes preserve unrelated pixels; transparent/hidden-RGB selected members replace destination bytes. A shift translates the original selected region outside its old bounds; wrap uses existing cel-local dimensions. Pure helpers retain full resized results. Sprite/cel structural resizing remains P7 and selection UI P11. Transform is one undo step; stroke merge compatibility now includes context and addressed offsets, preventing merges across changed settings.

`transformSelectedBuffer(buffer,membership,operation):{content,membership}` requires an equal-sized indexed membership buffer containing only zero/one. It returns owned buffers with unselected content zeroed. Arbitrary Rotsprite treats membership and exact color as one 33-bit integer (`2^32 + unsignedPackedColor` for members, zero for holes), stored exactly in Float64 planes. All Scale2x comparisons and rotation samples propagate that tuple, so selected transparent zero and holes cannot acquire inconsistent geometry. Its combined preflight uses eight-byte planes plus output color/membership: `(85*sourcePixels + 64*outputPixels)*8 + outputPixels*(contentChannels+1) <= 64 MiB`. Exact operations transform both planes with identical coordinates; ordinary `transformBuffer` keeps its original four-byte planes and results. See D-024.

## Color, palettes, indexed images (P6)

P6 uses local `color/index.ts`, `palette/index.ts`, and `image/index.ts` barrels; model snapshots and package-root exports stay compatible. Helpers own their results and do not mutate a live project. D-025–D-027 record codec, matching and command decisions; [[2026-12-07-p6-color-palettes]] tracks implementation and verification.

**Color/palettes:** RGBA bytes convert to optional-`#` 3/4/6/8-digit hex (canonical output `#rrggbbaa`), HSV/HSL (hue 0..360 exclusive; normalized components/alpha), and OKLab (L/alpha 0..1; a/b -0.5..0.5). Inverse conversion clips final gamut and rounds byte channels half upward. Distance is squared OKLab plus squared normalized alpha, treating fully transparent hidden RGB as black; nearest ties choose the first entry. Palette operations add/remove/reorder/rename/set/merge/sort and return complete old-to-new maps. Merge keeps first labels; sort is stable, fixes zero, and uses hue or OKLab lightness. Pure helpers allow general palettes; commands enforce indexed references and locks.

`generateRamp(base,count,options?)` spans HSL lightness, preserves saturation/alpha, and follows shortest hue arcs toward configurable cool shadows/warm highlights. Defaults are shadow 240°, highlight 50°, shift strength .25, lightness .1 through .95; count is 1..256, and count one returns the base. `starterPalettes()` owns five original nine-entry sets: Ember Orchard, Quiet Tide, Moss Lantern, Violet Rooftops, and Graphite Signal; each begins with transparent zero.

**Exchange:** `importPalette(input,format,id,name)` assigns caller-provided identity; `exportPalette(palette,format)` returns text or PNG bytes. Formats are `hex|gpl|pal|png|json`. JSON is strict `{version:1,colors:[RGBA+name?]}`. Hex/JSON/PNG preserve alpha; GPL/JASC are RGB-only, dropping alpha on export and assigning 255 on import. Text is bounded to 64 KiB UTF-8; line formats allow at most 1024 lines of 2048 characters. PNG accepts noninterlaced 8-bit gray/RGB/indexed/gray-alpha/RGBA strips with 1..256 pixels and optional transparency keys; output is horizontal RGBA8. The adapter checks strip dimensions, chunk order/bounds/CRCs, 64 KiB input and 8192 cumulative IDAT bytes, rejects animation/compressed ancillary chunks, and strips metadata before the codec. Pinned fflate checks the actual inflated filtered-data length equals `height * (1 + width * channels)` before fast-png unfilters it; short or extra scanlines reject rather than padding/truncating colors. General PNG/native persistence remains P8. See D-028.

**Images:** `rgbaToIndexed`, `indexedToRgba`, `remapIndexed`, `extractPalette`, and `quantize` return owned buffers/colors. Counts include transparent zero. Transparent pixels map to zero; positive-alpha pixels choose only positive-alpha nonzero entries. Zero expands to transparent black; other entries expand to exact palette RGBA. Complete explicit byte maps preserve zero and may deliberately erase other indices. Quantization reserves zero and uses weighted median cut over OKLab/alpha, selecting largest channel span, population, then box age; channel ties favor L/a/b/alpha and samples retain first-seen ties. Representatives are weighted means, with an own-box source-color fallback if byte rounding would collapse the requested distinct count. Extraction retains exact first-seen visible colors when they fit. Optional row-major Floyd–Steinberg diffuses all four components with 7/16, 3/16, 5/16, 1/16 weights; transparent pixels discard error. Conversion/quantization cap unique visible colors at 65,536 and nearest comparisons at 16,777,216 (unique colors without dither; visible pixels with dither, times candidate count). Two padded Float64 error rows use at most 131,200 bytes; these are work/scratch guards, not measured peak heap or speed.

`adjustBuffer` validates an owned `AdjustmentOperation` and returns a fixed-size copy reading immutable source throughout. HSB shifts hue -360..360 degrees and adds saturation/brightness -1..1; invert preserves alpha/hidden transparent RGB. Outline replaces inner/outer/both boundary pixels with exact RGBA using 4/8 neighbors; outside pixels are transparent. A hard shadow fills exposed transparent destinations at one-pixel dx/dy (-1..1, default 1,1; not both zero), preserving visible source pixels. Cleanup removes visible pixels lacking 4/8 visible neighbors. Effects clip at buffer bounds.

| Command | Parameters |
| --- | --- |
| `EditPalette` | `paletteId, operation` — update every indexed user using the complete helper map |
| `SetPalette` | `paletteId, colors, name?, remap?` — replace/import/ramp/extract path; omitted map preserves indices |
| `ConvertColorMode` | `spriteId, colorMode, paletteId?, dither?` — transform owners once, restore links |
| `RemapPalette` | `spriteId, paletteId, map?` — explicit complete map or nearest matching |
| `ReplaceColor` | `target, from, to, selection?` — exact addressed-cel replacement |
| `AdjustColors` | `target, operation, selection?` — copy effect, then exact destination writes |

Automatic maps cannot erase used positive-alpha colors; explicit maps must cover the old palette, stay in range, and preserve zero. Optional selections use sprite coordinates after addressed-cel offsets; empty masks allow no writes, and effects still read full source neighborhoods. Indexed effects expand and remap with the same palette. Shared owner/link/group locks protect all affected content, including hidden layers. Structural replay compares palette-resolved colors and bytes at both endpoints; labels and transparent index zero's hidden RGB do not change content, since zero resolves to transparent black. A Batch containing structural color changes emits a single net root snapshot. Mixed transactions recover the original by inverting their pending patch and retain a net root patch; pixel-only patches/transactions keep their prior identity guarantees. Structural operations may replace nested identities, retain the project root, preserve IDs/timestamps/offsets, and restore exact linked sharing.

## P7 structural editing

The local `structure/index.ts` barrel exports strict `structureParamSchemas`, their derived `StructureCommandData` union and `applyStructureCommand(project,command)`. These are internal stage helpers: they revalidate input/output graphs and mutate only the command engine's isolated working clone. They neither enforce live locks nor provide commit/rollback and must never be called directly by future adapters. The existing command parser/registry dispatches them before pixel-target resolution. Every document edit still commits through one atomic net root snapshot patch; mixed batches/transactions, raw replay, undo/redo and both-endpoint lock protection reuse P4/P6 behavior. Pixel-only commands preserve live buffer identities. The local command barrel exposes39factories including Batch, with24new structure types; exact parameter shapes are in [[2026-12-07-p7-structure-compositor]].

Layer commands add/remove/duplicate/rename/reorder and set visibility/lock/opacity/blend. Groups follow parent references, not contiguous array ranges. Reorder uses an absolute final array index and optional new parent; explicit null unparents. Removal includes the whole subtree; the final layer cannot be removed. Duplicate requires an exact source-to-new-ID map over the subtree, retains its relative array order, inserts after the last source member and optionally renames its root. New IDs are explicit and unique across project/palette/sprite/layer namespaces; no command generates random IDs.

Cel commands set/delete/link/unlink/move. Removing an owner promotes its first surviving dependent in cel order and retargets the others without changing bytes or individual offsets. SetCel on an owner rebinds dependents to the new buffer; SetCel on a link detaches only that addressed cel. LinkCel preserves a replaced owner's dependents before resolving the canonical new source; omitted offsets use the selected source's offsets. Unlink copies bytes. Duplicating layers/frames copies owners and materializes external links; links internal to the selected duplication share their copied owner. No chains are introduced.

Frame commands add/remove/duplicate/move/set-duration, preserving dense zero-based indices and remapping cels/link endpoints. The final frame cannot be removed. Tags create/edit/delete with unique names and inclusive frame ranges. Structural edits map surviving membership, use inclusive min/max when movement makes membership discontinuous, and remove empty tags. Insertion at a tag's start or interior joins it; insertion immediately after the end does not. DuplicateFrame follows insertion semantics with owned copied content. Default new frame duration is100ms; a duplicate keeps the source duration.

ResizeCanvas preserves cel source buffers and shifts all offsets by one of nine anchors, using `floor(delta/2)` for odd centered deltas. ScaleSprite accepts an integer factor1..2048, validates sprite and cel output dimensions separately, replicates each owner's exact bytes once, scales every cel's own offsets including links, and restores sharing. Trim uses positive rendered byte alpha across every frame, shifts to the union origin and preserves full source buffers; empty output becomes1×1 at origin with existing offsets retained.

MergeDown requires an image layer and immediately lower image sibling. It bakes the isolated pair for every frame, preserves outside linked survivors' old content through owner promotion, removes the upper layer, and retains lower ID/name/parent/lock while normalizing visibility/full opacity/normal blend. Flatten bakes the full visible sprite into a caller-ID image layer and independent frame owners at0,0. Indexed bakes use the current palette's nondithered nearest mapping and can lose colors. Locks protect removed/replaced/reindexed/offset/linked cel content at either patch endpoint; metadata locking does not authorize content changes in the same net patch.

Copied/materialized/scaled outputs preflight at most16,777,216pixels and64MiB output bytes per operation; internal links count once. Merge/flatten/trim conservatively preflight total frame canvas pixels/RGBA bytes, and each render separately enforces compositor work/scratch guards. These do not claim a cumulative render-visit budget across frames, aggregate process heap or maximum-size throughput. Duplicate subtree maps cap4096entries. Input offsets match command bounds−1,000,000..1,000,000; generated shifts/scales reject unsafe integers. Model sides remain1..2048.

## P7 compositing and playback

`compositor/index.ts` exposes `composite(sprite,frameIndex,options?)`, `compositeLayers(sprite,frameIndex,layerIds,options?)`, and reusable `Compositor` instances. Output is an owned sprite-sized RGBA buffer. Layers follow bottom-to-top sibling array order; parent IDs define nested groups even when descendants are not contiguous. Each group isolates its children on transparent RGBA before its own opacity/blend applies once. Hidden or zero-opacity parents omit descendants. Integer cel offsets clip to the sprite canvas; tilemap metadata contributes no pixels yet. Indexed input requires its matching palette, with index zero expanded to transparent black. All seven P3 blend modes retain exact final byte rounding.

`compositeLayers` selects sibling roots and their descendants, ignores external ancestors, preserves sibling array order, and rejects duplicate/missing/unrelated/overlapping roots. This is the isolated pair preview used for merge-down; external backdrop-dependent blend behavior is not generally preserved by that bake.

Options are strict `{palette?,onionSkin?:{previous,next,opacity,previousTint,nextTint}}`; previous/next counts are0..32 and opacities are bytes. Ghost frames render far-to-near, previous before next at equal distance, without wrapping, behind the untinted current frame. Tint replaces RGB and multiplies source/tint/option alpha with one half-up division by65025. An onion request with no in-range ghost returns the current frame's exact bytes, including hidden RGB produced by positive exact alpha rounding to zero.

`Compositor` caches intrinsic layer/group images before their own opacity/blend, plus completed frames/onions. Keys include sprite/byte identity, canvas/buffer dimensions, cel offsets, current metadata/palette, layer revision and descendant signatures. Runtime WeakMap counters in `compositor/versions.ts` never change snapshots. Standalone byte edits must call `touchLayer` or use a new sprite identity/clear; commands handle committed byte edits and their sharing layers. Structural patches replace nested sprite identities. `cacheBytes`, `cacheHits`, `cacheMisses` report retained pixel bytes/lifetime lookups; `clear()` releases entries without resetting lookup counts. Returned bytes/metadata cannot corrupt cached content.

Render calls validate model/graph/options/frame/index data before using cached pixels. Guards allow at most4096layers, parent depth128,16,777,216conservative pixel visits and64MiB live RGBA render scratch; retained LRU cache has its own64MiB pixel-byte bound. Visit accounting includes indexed validation, active node blends/copies, onion assembly and return copying even on hits. Scratch uses `(activeGroupDepth + (onion ? 4 : 3)) * width * height * 4`. Caller document storage, schema/string/JS metadata and process/GC overhead are outside these byte bounds. They are work/storage guards, not measured throughput/peak-heap guarantees.

`timeline/index.ts` exposes `frameAtTime`, `playbackState` and `playbackDuration` over dense frames and optional inclusive tags. Forward/reverse/pingpong use each visited frame's duration; pingpong omits duplicate turning endpoints and keeps singleton playback valid. Repeat is total cycles, zero means infinite. Exact boundaries advance; finite completion holds the final visited frame and final zero-based cycle. Only one cycle is materialized. Elapsed time must be finite/nonnegative; whole milliseconds use exact BigInt quotient/remainder, fractional milliseconds remain supported, and resolved cycles/finite total duration must be safe integers. No frame-count cap is added to the model contract. Playback has no timers or UI state. D-029–D-032 record P7 contracts; [[2026-12-07-p7-structure-compositor]] tracks remaining integration and verification.

## Persistence and safety

- Every committed mutation uses commands; overlays remain transient until commit. Future UI/CLI/daemon/MCP adapters must use the P4 command boundary.
- Native persistence is a versioned project manifest plus PNG assets, stored in a folder or ZIP container; P8 implements `.dottery` ZIP round trips and migration hooks.
- Network schemas, unknown-command errors, and revision recovery are explicit P17-P19 deliverables. Core algorithms remain transport-independent.
- The planned daemon binds to `127.0.0.1:7433`, checks browser origins, uses a random token for non-browser clients, and caps command sizes. No externally exposed service is part of P0.
- File paths and imports cross trust boundaries: validate input, reject malformed dimensions/buffers, and avoid writing outside explicit user destinations.

Related: [[PROJECT_BRIEF]], [[MCP_TOOLS]], [[CONVENTIONS]], [[KNOWN_ISSUES]].
