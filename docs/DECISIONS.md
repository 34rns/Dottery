---
name: dottery-decisions
description: Numbered architectural decisions and explicit supersession rules
tags: [dottery, decisions, architecture]
updated: 2026-12-09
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

## D-022: Explicit selection context and sprite-space mapping

Accepted on 2026-12-07 as the P5 implementation contract; verification is tracked in [[2026-12-07-p5-selection-symmetry]]. Selection is transient editor state represented by a packed row-major LSB-first 1-bit mask over the sprite. It is not added to persisted Project snapshots. Pure selection operations return owned masks; selection-only movement does not edit pixels. To make drawing replay independent of mutable editor state, each drawing descriptor captures its active mask, symmetry, and tile settings in optional JSON `params.context`. An absent mask is unrestricted; a present empty mask allows no writes. Serialized masks use canonical base64, exact length, and zero unused tail bits.

Commands keep their cel-local input coordinates. Mapping first adds the addressed cel's sprite offset, reflects/rotates using doubled integer axes/centers, wraps enabled axes, clips to sprite bounds, tests the destination selection, then maps back to the addressed cel's shared owner bytes. D-021 locks still protect all affected links. Ordinary P4 commands without context retain their prior behavior. Stroke merging must distinguish changes in drawing context and addressed offsets. This extends D-020's merge compatibility; other history/patch guarantees remain in force. UI state ownership and interaction are later prompts.

## D-023: P5 exact transforms, Rotsprite sampling, and mapped-work bounds

Accepted on 2026-12-07 in P5. Standalone transforms return owned buffers with final sides at most 2048; clockwise quarter turns swap dimensions, integer scale replicates pixels, shifts zero-fill or wrap, and colors/hidden RGBA channels remain exact. Arbitrary Rotsprite uses three canonical Scale2x passes to 8x, inverse nearest rotation around geometric centers, and the higher center sample `(8*x+4,8*y+4)`. Round ties toward positive infinity with `floor(v+.5)`; document framing and the conservative per-call 64 MiB scratch/output preflight in [[ARCHITECTURE]]. Only exact degree-remainder multiples of 90 bypass supersampling.

The Transform command keeps the existing cel canvas, clipping enlarged output; pure helpers return full transformed dimensions. Selection scope moves content plus membership, including transparent pixels, while unselected holes remain untouched. Selection shifts translate beyond their old bounds and optionally wrap in cel-local dimensions. Structural sprite/cel resizing remains P7. Mapped drawing emits unclipped P3 source geometry and caps conservative candidates times symmetry orbit at 16,777,216 over the entire command/Batch. Dither uses original local source coordinates; toroidal flood connectivity uses the sprite-space view. These are explicit operation limits, not throughput/heap benchmarks. This extends D-016/D-020 for P5 context without changing no-context P4 behavior.

## D-024: Selection rotation carries membership with color

Accepted on 2026-12-07 after recovered P5 review. This supersedes D-023's independently transformed selection membership for arbitrary Rotsprite: color-sensitive Scale2x can choose different geometry for a binary mask and multicolor content, erasing unrelated pixels or discarding valid colors. `transformSelectedBuffer` carries an exact 33-bit membership/color tuple through the same neighbor choices, rotation, and downsampling. Selected transparent zero is distinct from an unselected hole; hidden RGBA bits remain exact. Exact operations share coordinate mapping; command shifts retain translation beyond the old bounds.

Tuple planes use Float64 storage and preserve all 33 integer bits exactly. The conservative 64 MiB selected-rotation preflight is `(85*sourcePixels + 64*outputPixels)*8 + outputPixels*(contentChannels+1)`, including final membership. Ordinary color-only transform output and its four-byte-plane budget remain unchanged. Both reported defects were observed failing before the fix; 18 regressions and an independent 240-case tuple reference pass afterward. The stricter combined budget can reject selection rotations previously admitted by separate per-plane checks; caller-owned document/staging memory remains outside this scratch limit.

## D-025: Pure JavaScript PNG palette-strip codec

Accepted on 2026-12-07 for P6. Pin `fast-png` 8.0.0 in core; the lockfile resolves its `fflate` 0.8.3 and `iobuffer` 6.0.1 dependencies. This free MIT-licensed JavaScript codec avoids adding Node/DOM APIs to the headless core or implementing PNG filters/compression again. Its published API supports typed arrays and CRC validation.

P6's adapter validates strip shape (one side equals one, 1..256 colors), chunks and input limits before decoding: at most 64 KiB total bytes and 8192 compressed image bytes; reject duplicate headers, animation and compressed ancillary chunks. The inspected decoder accumulates decompressed IDAT and decompresses ICC profiles without a header-sized output cap, so dimensions alone are insufficient. Metadata is removed before decoding and transparency applied locally. These are bounded noninterlaced 8-bit palette-strip imports, not P8 general image/native persistence. Installation, adapter tests, production boundary and independent all-filter strip/CRC/truncation checks pass; exact adversarial inflater peak heap remains unmeasured. See [[TESTING]] and [[2026-12-07-p6-color-palettes]].

## D-026: Deterministic color math and transparent indexed conversion

Accepted on 2026-12-07 for P6, extending D-015/D-017. Keep byte RGBA storage and normalized HSV/HSL/OKLab intermediates. Matching uses squared Euclidean OKLab plus squared normalized alpha difference, normalizing hidden RGB of fully transparent colors. Stable ties choose the earlier entry. Inverse conversion clips final RGB gamut and rounds final bytes half upward; no intermediate raster colors persist.

Indexed conversion reserves transparent entry zero within the requested palette size. Transparent source pixels become zero; positive-alpha pixels match only nonzero positive-alpha entries. Expanding zero returns transparent black, so unmatched colors and hidden transparent RGB are intentionally lossy. Quantization uses weighted median cut in OKLab/alpha with deterministic box/channel/sample ordering and optional row-major Floyd–Steinberg diffusion. Extraction keeps first-seen exact colors when they fit. A visible image needs at least two entries including zero. Verification is tracked in [[2026-12-07-p6-color-palettes]].

## D-027: Palette commands and structural color history

Accepted on 2026-12-07 for P6. This supersedes only D-020's deferral of every structural command to P7: palette edits and color-mode/remap commands now use the existing version-1 structural patch contract. A Batch containing one emits a single net before/after root snapshot; ordinary pixel-only commands retain sparse patches and buffer identities. Structural changes preserve the project root and may replace nested identities. Palette labels alone do not change content.

Palette edits update every indexed sprite using that palette and transform each owning cel once before restoring links. Automatic maps preserve transparent zero and cannot erase used positive-alpha colors; explicit complete maps may deliberately map nonzero entries to zero. Patch replay protects locked indexed colors resolved through the palette as well as stored bytes, including hidden/group/linked users and both endpoints. Mixed history transactions promote to net root snapshots by inverting the pending patch to recover the original state. Pixel-only transactions retain their earlier behavior. Non-palette structure editing remains P7; verification is tracked in [[2026-12-07-p6-color-palettes]].

## D-028: Validate inflated PNG scanline length before color decoding

Accepted on 2026-12-07 after P6 independent review. This extends D-025: fast-png allocates header-sized output, padding short filtered scanlines and ignoring extra bytes. Its output length cannot establish that a CRC-valid compressed stream contains complete pixels. After container/size preflight, inflate cumulative IDAT and require exact `height * (1 + width * channels)` bytes for supported noninterlaced 8-bit strips before decoding colors.

Promote the already installed codec dependency fflate 0.8.3 to a pinned direct dependency and use its synchronous inflater; no new package resolution or custom DEFLATE implementation is needed. The 8192-byte compressed cap remains in force before inflation. This adds one bounded validation inflation, with exact adversarial peak heap still unmeasured. Thirty short/extra scanline cases with valid zlib termination and chunk CRCs failed before the check and pass afterward; valid exact-size controls remain green. See [[TESTING]] and [[KNOWN_ISSUES]].

## D-029: Structural commands preserve linked ownership and frame membership

Accepted on 2026-12-07 for P7. Extend D-020/D-027 with 24 layer/frame/cel/tag/canvas commands through the same clone, validate, root-patch, replay and history boundary. Keep snapshot models, root API and timestamps unchanged. New layer IDs are explicit and globally unique. Stage helpers are internal command implementation, not a live document mutation API. Existing both-endpoint cel locks remain in force; unlocking and reindexing protected content must be separate committed edits.

Removing an owner promotes the first surviving link in cel order and retargets other links. Duplicates own copied data with internal links remapped; external references materialize. SetCel replaces owner bytes for all dependents while preserving individual offsets; replacing a link detaches it. LinkCel first preserves surviving dependents of a replaced owner. Merge-down preserves old content in links outside the baked pair. Dense frame edits remap cels, links and surviving tag membership atomically; discontinuous membership becomes its inclusive minimum/maximum range. Insertions at a tag's start or interior join that tag; insertions immediately after its end do not. Verification is tracked in [[2026-12-07-p7-structure-compositor]].

## D-030: Isolated compositing and runtime render revisions

Accepted on 2026-12-07 for P7, extending D-017. Layers are bottom-to-top; parent references define the tree independently of array contiguity. Groups composite children onto transparent RGBA before applying their own opacity/blend once against siblings. Hidden groups omit descendants; tilemap metadata has no raster content yet. Indexed entry zero expands to transparent black. Merge-down renders only its two image siblings in isolation, then normalizes the retained lower layer; backdrop-dependent blend interactions outside the pair can change. Flatten bakes visible completed frames. Indexed bakes map back through the current palette and may be lossy.

Onion ghosts render far-to-near, previous then next at equal distance, without wrapping, behind the current frame. Tint replaces RGB; ghost alpha rounds half upward once from `sourceAlpha * tintAlpha * opacity / 65025`. WeakMap layer revisions stay outside snapshots; committed pixel patches touch every sharing layer, including undo/redo. Structural patches replace nested identities. Cache intrinsic leaf/group images before their own blend/opacity and key descendants, revisions, dimensions, offsets, metadata, palette values and byte identities. Owned output prevents caller corruption. Retained RGBA cache and conservative render scratch each have separate 64 MiB guards; calls also cap depth128, layers4096 and conservative visits16,777,216. These are work/storage guards, not measured process-heap or throughput guarantees.

## D-031: Pure elapsed-time playback and integer structure geometry

Accepted on 2026-12-07 for P7. Playback uses each visited frame's duration and supports forward, reverse and pingpong without repeated turning endpoints; singleton pingpong visits its one frame. Repeat counts total cycles, with zero unbounded. Exact boundaries advance; a finished finite animation holds its final visited frame. Lookups allocate at most one cycle, never time/repeat-proportional arrays; reject unsafe elapsed/accumulated millisecond values. UI timers and playback controls remain later scope.

Canvas resizing shifts cel offsets by nine-position anchors, with centered odd deltas rounded using `floor(delta/2)` and off-canvas source data preserved. Trim uses the union of positive rendered alpha over all frames; an empty sprite becomes1×1 at origin. Integer scale replicates owner bytes once and scales each cel's own offsets, including links, before restoring sharing. All persisted dimensions/offsets remain validated integers. See [[ARCHITECTURE]] and [[TESTING]] for implementation evidence and resource limits.

## D-032: Playback accepts finite elapsed time when its resolved cycle is safe

Accepted on 2026-12-07 after scoped P7 review. This supersedes only D-031's elapsed-time upper-bound wording: accept any finite nonnegative elapsed milliseconds, honor finished finite playback first, and reject an unsafe resolved cycle. Use exact BigInt quotient/remainder of the represented whole milliseconds, then restore the fractional remainder, so large finite time does not suffer rounded cycle boundaries. Safe total finite duration remains required. Remove the unrelated4096-frame cap; the model permits larger dense frame arrays. Two behavioral regressions failed before these fixes and the32-case timeline suite passes afterward. See KI-008 and [[2026-12-07-p7-structure-compositor]].

## D-033: Separate export images from document buffer bounds

Accepted on 2026-12-07 for P8. Keep D-015's document/cel sides at 1..2048. Add a distinct `RasterImage` transport shape for imported/exported PNG, prepared frames and sheets, with integer sides 1..16384 and at most 16,777,216 RGBA pixels/64 MiB. It is not a persisted model buffer. Scale, trim, edge extrusion, transparent padding and sheet placement preserve integer grids; preflight aggregate prepared image bytes before allocation. Core stays free of Node/DOM APIs; CLI owns filesystem/process access. Add a `@dottery/core/formats` subpath rather than changing existing root exports. Implemented and verified through source/built checks in [[TESTING]] and [[2026-12-07-p8-formats-export]].

## D-034: Version-1 native ZIP and explicit indexed pixel planes

Accepted on 2026-12-07 for P8, implementing D-007/D-019. `.dottery` is a deterministic ZIP containing `project.json`, palettes/model metadata and one numerically named PNG per cel. Preserve linked references while validating each asset, restoring exact sharing and canonical snapshot equality. Native RGBA assets preserve all bytes including hidden transparent RGB. Native indexed assets explicitly store raw index bytes as an opaque grayscale RGBA plane, separate from the document palette; this preserves duplicate palette colors and transparent entry-zero metadata without nearest-color ambiguity. No base64 pixel copy duplicates PNG payloads in the manifest. ZIP dates/order are fixed; unsupported future versions reject and bounded caller-supplied older-version migration hooks are explicit. Input/container/path/CRC/actual-inflate/aggregate limits apply before acceptance. Round trips, supplied migration, hostile containers and independent ZIP/PNG inspection pass; [[TESTING]] records evidence and limits.

## D-035: Reuse PNG/ZIP codecs and add a small GIF writer

Accepted on 2026-12-07 for P8. Reuse pinned fast-png 8.0.0 and fflate 0.8.3 for general PNG, PNG/APNG payloads and native ZIP compression; preserve the stricter actual filtered-size checks learned in D-028. Pin MIT gifenc 1.0.3 for GIF/LZW output instead of writing a compressor. Registry/package/source inspection confirms no runtime dependencies and 172,516 unpacked bytes; its release dates to 2021, so no recent-maintenance claim is made. Installed with lifecycle scripts disabled. GIF uses exact colors when possible, binary alpha, bounded RGB quantization otherwise, disposal and explicit centisecond/repeat conversion. APNG retains RGBA and exact rational timing, splitting durations when required. Independent decoded pixel/timing checks are required before completion. See [[TESTING]] and the P8 plan for actual results once implemented.

## D-036: Strict bounded inflation and PNG container headroom

Accepted on 2026-12-07 after reproduced P8 codec review. This supersedes D-035's use of fflate for validation inflation and D-033/P8-plan's64MiB PNG input cap. Keep fast-png/fflate for PNG decoding and deterministic compression/ZIP output, but add pinned pure-JavaScript pako3.0.3 for strict streaming DEFLATE validation: fflate accepted invalid stored-block LEN/NLEN complements despite exact output, consumption, Adler and CRC checks. Reusing a strict inflater avoids maintaining another DEFLATE parser. Registry metadata reports bundled types, no runtime dependencies, MIT/Zlib licensing and a2026-11-27modified date. Installed code and ES-only production checks pass; low-level inflation also works with text codecs unavailable. Exact prevalidated output plus a one-byte overflow probe bounds decompression writes; typed public APIs replace the old private-state inspection.

Raise the static PNG container/compressed-input cap to128MiB while keeping64MiB decoded RGBA and existing exact filtered-size/work guards. An accepted4096×4096 high-entropy image emitted67,126,628bytes, exceeding the old cap by17,764bytes and defeating its own encode/decode round trip. The higher input bound permits format overhead without widening document or raster dimensions. Also copy byte views without relying on subclass `slice` semantics, honor DataView offsets and reject stored ZIP compressed/uncompressed size disagreement during header preflight. All four defects were observed failing, then pass regression/probe checks and independent scoped repair review; [[TESTING]] records the exact evidence. Aggregate process heap and throughput are not claimed bounded or measured.

## D-037: Device-aligned P9 camera and view-only shell

Accepted on 2026-12-07 for authorized P9. Keep document pixels unchanged; introduce pure web camera transforms with integer nominal zoom and an integer device-pixel origin. Use `max(1,round(zoom*devicePixelRatio))` uniform device pixels per sprite pixel so fractional display scaling cannot give neighboring pixels unequal widths. CSS-local pointer mapping uses exactly that scale and origin. Fit chooses the largest fitting integer zoom, with1as the minimum when no integer fits; cursor anchors round within half a physical pixel. Offscreen composite storage stays1:1; checker/grid/rulers/hover render separately on the physical grid, without smoothing or CSS camera transforms. Implement/test evidence remains pending in [[2026-12-07-p9-shell-canvas]].

P9 adds only view/navigation/settings and a factory-created original sample. It consumes existing public core/model/formats APIs and never directly mutates a live document. Guide settings are transient view state; drawing controls and timeline behavior remain later prompts. Pin dev-only Playwright1.65.2 and its free local Chromium for the required screenshot-pixel test; no UI/motion library or external asset service is needed. Actual fractional-DPR pixels, pointer mapping and lifecycle must pass browser verification before claiming accuracy.

## D-038: Align the canvas to both CSS and device grids

Accepted on 2026-12-07 after reproduced P9 browser failures. This supersedes only D-037's physical-edge-only canvas placement. Chromium's pixelated canvas can shift content by one device pixel at fractional CSS origins or extents even when the measured edge appears physically aligned. For DPR `p/q`, align both CSS edges inward to multiples of `q` and use corresponding integer backing dimensions in multiples of `p`. Recover the first denominator from 1 through 64 within relative tolerance `1e-7 * max(1,DPR)` for browser float32 exposure. Assign integer CSS extents directly; retain actual DPR in the camera and use measured client/backing dimensions for input.

The viewport can lose less than two CSS periods per axis. A nonzero viewport smaller than a period, or a scale without an admitted rational period, produces a recoverable error with guidance; zero-size mounting defers. No camera offset hides a displayed-pixel disagreement. Original geometry fails 9 of 30 independent native-browser comparisons; repaired geometry passes all 30. The full application passes literal cell/border screenshots at DPR 1, 1.25, 1.5, 1.75, 2 and 1.1, including low/high zoom and fractional CSS placement. Other browser engines and physical display changes remain unverified.

Exact inverse mapping tolerates only four relative epsilon units, capped at `1e-7` device pixels, at a reconstructed pixel boundary. Measurably earlier positions still floor to the preceding pixel. Resize shrinks a decreasing backing height before width growth so every intermediate allocation stays within the final viewport bounds. Both defects were observed failing before their regression fixes. See KI-014–016 and [[TESTING]].

## D-039: Isolated gesture previews and one command-backed commit

Accepted on 2026-12-07 for P10. Expose existing headless `commands` and `raster` barrels as public package subpaths without changing the root/formats API or core algorithms. The editor owns a cloned project and its History. Tools rasterize copied standalone cel buffers with the existing algorithms, derive net SetPixels descriptors (bounded chunks/Batch), apply them through commands to an isolated preview project, and commit once through live History on pointer-up. Cancellation discards the detached preview; it never edits live bytes or history. The preview composite renders in the sprite overlay slot; hover reads committed source colors. Same-sized committed composites retain the camera.

P10 brush sizes are1..64 with square/circle shapes. Optional pressure maps0..1 to integer1..configuredsize with `1 + round(pressure * (size - 1))`; default ignores pressure. Shift constrains lines to nearest45degrees and shapes to equal inclusive sides; Ctrl centers rectangles/ellipses. Gradient uses the existing Bayer4 endpoint fill across the cel, primary to secondary (right button reverses). Filled shapes and pixel-perfect corners are explicit settings. Indexed painting maps colors to existing palette entries; palette editing remains P12. Source paths cap65536samples; core coordinate/work limits still apply. Implementation and all five review repairs are verified by 1266 unit tests, 41 Chromium tests and final bounded independent acceptance; [[2026-12-07-p10-drawing-input]] and [[TESTING]] record evidence and unverified hardware/performance limits.

## D-040: P11 transient selection and command-backed floating edits

Accepted on 2026-12-07 for explicitly authorized P11. Preserve D-006/D-022/D-039: selection masks and symmetry/tile settings are transient, captured in drawing descriptors; preview edits use isolated clones and release/Enter commits once through core History. Null selection is unrestricted, an empty selection blocks writes. Clipboard retains an owned internal mask/buffer and exports/imports PNG through the native browser clipboard, with visible fallback errors and stale-async guards. Paste-as-new-sprite needs a minimal validated AddSprite core command because the existing registry cannot create a sprite; this necessary extension preserves the common mutation/history boundary rather than adding a UI mutation path. All other geometry/selection/transform math reuses existing core helpers. The current style, exact canvas and manual history remain; later panels/saving/timeline are outside P11. [[2026-12-07-p11-selection-transform]] records implementation calls and pending verification.

## D-041: P12 native editor panels and sprite metadata command

Accepted on 2026-12-07 for explicitly authorized P12. Extend the existing inspector with native color/palette/layers/properties sections, lightweight dock side/order/resize controls and keyboard alternatives. No layout library or new dependency. Color choices/recent colors and dock settings are transient; persisted edits use existing core commands and shared History. Expose existing palette/compositor helpers as public subpaths. Add minimal SetSpriteProperties for name/gridSettings/pixelAspect using existing sprite schemas because current commands cannot edit those fields; retain schema version and existing pixel/format algorithms. Pixel-aspect metadata does not stretch the exact square raster view. P13 timeline remains gated. [[2026-12-07-p12-editor-panels]] owns execution evidence.

## D-042: P13 command-backed timeline and transient playback

Accepted on 2026-12-07 for explicitly authorized P13, superseding D-041's historical P13 gate. Reuse frame/cel/tag commands and existing playback/compositor code; expose the timeline barrel without changing algorithms/schema. Frame-aware UI shares History. RAF playback, loop/speed, onion per-layer exclusions and floating nearest preview remain transient. Loop off plays one cycle; loop on honors tag repeat. Stop playback before structural edits/history/target switches. Onion display never becomes the committed hover/picker/tool source. Tween offset rounding is floor(value+.5), with existing content retained and missing interior cels copied through SetCel. [[2026-12-07-p13-timeline-animation]] owns verification; P14 remains gated.

## D-043: P14 tilemap payloads and shared tile commands

Accepted on 2026-12-07 for explicitly authorized P14. Extend sprites with optional tilemaps referencing tilemap layers; existing image cels and documents remain compatible. Each static grid stores fixed-size owned tile buffers and row-major nullable references with rotation/flip flags. Rotation is clockwise90degrees before flips and requires square tiles. Deduplication retains the first exact row-major representative, including hidden RGBA/index bytes. All edits, imports, undo/redo and lock enforcement use the shared command boundary. Snapshot/native persistence and compositing include tilemaps; unsupported legacy operations must reject atomically rather than lose tile content. Reuse existing PNG/slice/import and AddSprite commands for the sheet dialog. No dependency is added. [[2026-12-07-p14-tilemap-import]] owns implementation evidence; P15 remains gated.

## D-044: P15 web export and versioned local preferences

Accepted on 2026-12-07 for explicitly authorized P15, superseding D-043's historical P15 gate. Reuse P8 encoders through a read-only web export adapter and native dialog with actual prepared-pixel previews; native Save writes the complete `.dottery` project. No headless implementation or dependency change is required. Preferences are validated version-1 JSON in browser localStorage, the requested fallback while the P17 daemon is absent; no user-config-file write is claimed. Apply grid/checker colors, theme, available keyboard bindings and new-sprite defaults. Persist the recovery interval with explicit guidance that automatic recovery remains P16. File New sprite uses AddSprite and the shared History; preference edits/export do not mutate document history. [[2026-12-07-p15-export-settings]] owns verification. P16 remains gated.

## D-045: P16 central keyboard actions and preference migration

Accepted on2026-12-07for explicitly authorized P16 after P15 publication. Define action/default/label/validation centrally, preserving browser/form/dialog/IME safety and P15 custom settings through explicit version1to2migration. Add the P16 tool/palette/brush/panel shortcuts. This supersedes only P9's plain1Actual-size default with1–9palette quick-pick; Actual size becomesCtrl+Alt+0. Tab hides panels only with canvas focus; Shift+Tab retains native focus navigation. Contextual temporary pointer modifiers and Escape cancellation remain gestures. Existing layout/tokens remain. [[2026-12-07-p16-shortcuts-recovery-performance]] owns implementation evidence.

## D-046: Standalone browser recovery uses an atomic native file in IndexedDB

Accepted on2026-12-07for P16. Reuse native encode/decode, storing a bounded versioned recovery file in IndexedDB until P17 owns filesystem persistence. A restart offers Restore/Discard before editor initialization; restored projects start a fresh History. Persist committed revisions on the validated interval, retain the last valid file on failure, reject stale/canceled work and surface errors. This extends D-044's saved interval into actual browser recovery; it does not claim a daemon or config-directory write. No new dependency.

## D-047: P16 dirty rendering and internal history optimization preserve public commands

Accepted on2026-12-07for P16. Optimize pixel staging to touched owners, add exact cropped compositing and carry pixel-patch regions through preview/committed canvas uploads and paints. All linked placements/frames and old preview extents must invalidate; structural changes fall back to full rendering. Public version1 Patch and atomic/lock/ownership semantics remain. Tile-based history retention is internal, with the count/64MiBlimit measured against its retained representation; detailed changed guards and measured results must be recorded before completion. Benchmarks exercise real512drawing and2048sparse/linked100layer/100framefixtures, without promising an unbounded dense Cartesian allocation or universal60fps. [[TESTING]] will distinguish measured performance from unverified hardware/heap.

Implementation detail: sparse16×16tile offsets and exact before/after typed bytes replace retained pixel JSON internally. Accounting is UTF-8 metadata plus raw payload, superseding only D-020's serialized-only retention measure. Public Patch1, count/64MiBdefaults, eviction/atomic/lock/alias contracts remain. Compositor numerical guards are unchanged; cropped scratch/direct tile sampling avoid full raster copies. Editor output snapshots retain one full native byte copy; gesture setup still builds a full target-frame baseline. Duplicate/abandoned React renders must not hide dirty changes; revision caching and predecessor-token fallback preserve exact uploads. See [[TESTING]] for actual measurements.

## D-048: P17 daemon owns ordered project commands and shared history

Accepted on2026-12-08for explicitly authorized P17, superseding the historical P17 advancement gate. Reuse public core commands/History, snapshot/native formats and exact raster behavior behind a loopback Node HTTP/WebSocket daemon. Each nonempty committed operation advances its project's revision; server arrival order wins. Commands carry user or bounded ai:name origin; a Batch is one undo step. New/open snapshots initialize ownership, exports remain read-only, and native saves replace files atomically. No MCP implementation is authorized until P18. [[2026-12-08-p17-daemon-live-sync]] owns the exact protocol and verification.

## D-049: P17 loopback authentication and maintained WebSocket transport

Accepted on2026-12-08. Bind only loopback hosts, validate Host and exact configured loopback browser Origins, reject null/unapproved origins, and require a random config-file Bearer token for non-browser HTTP/WS clients. Never publish/print the token or place it in URLs. Pin MIT ws8.23.1 and dev types8.18.2 instead of writing an RFC6455 server. Registry inspection reports Node>=10,154754unpacked bytes and2026-11-27modified date; actual install/runtime/security checks remain to be recorded. Core/Zod are workspace/existing pinned dependencies. Bound inbound commands and snapshot/native input; large changes may trigger snapshot resync rather than an oversized patch message. This config file stores daemon authentication, not a claim that browser preferences moved to the filesystem.

## D-050: One subscribed DocumentStore preserves standalone and confirmed shared edits

Accepted on2026-12-08. App uses one DocumentStore interface for standalone History and daemon-confirmed patches/snapshots. Remote edits do not optimistically mutate document/history; gaps/disconnects freeze shared editing until snapshot resync, with no automatic replay of uncertain commands or silent writable local fork. Initial daemon unavailability may select standalone; explicit recovered projects and user offline choices remain standalone. Keep browser recovery and native download paths, preserve exact dirty rendering, and invalidate transient previews on remote changes. Connection/error/pending and AI-origin feedback use existing native controls without new motion or a UI library.

## D-051: Reject edits whose committed project cannot be resynchronized

Accepted on2026-12-08 after P17 capacity testing. Before committing a nonempty daemon command, apply it through core History on an owned project clone and validate that the resulting snapshot message fits the configured transport bound. If it does not fit, reject before touching live project bytes, History/redo, or revision. This is distinct from D-049's oversized patch fallback: a patch may use a small `resync` event only when its resulting snapshot can be sent. Undo/redo return to states already admitted by this preflight. The preflight repeats command staging and increases edit CPU/memory; no daemon performance benchmark or aggregate heap claim is made.

## D-052: P18 stdio MCP tools use explicit projects and daemon history

Accepted on2026-12-08 for authorized P18. Use the planned `dottery_` tool prefix, explicit project IDs, process-level `ai:<name>` origin, and existing project palettes for new sprites. Pin MIT `@modelcontextprotocol/sdk`1.32.2 (Node>=18, maintained v1 compatibility line) and existing Zod4.6.7. The supplied prompt explicitly requests this SDK package; no current-v2-protocol claim is made. MCP reads existing local daemon credentials without creating or modifying them, validates loopback origins, refuses redirects, and bounds HTTP and MCP output. Commands, including detached batch previews, use public core command APIs; the daemon owns committed history. Begin/end batches reject changed baseline revisions before submission, with final ordering still owned by the daemon. P19 remains gated.

## D-053: Conditional MCP commits and bounded SDK errors

Accepted on2026-12-08 after P18 review, superseding D-052's baseline-check-only submission. The HTTP command envelope accepts optional expectedRevision, compared inside the existing project queue immediately before applying a command. Omission preserves P17 ordering. Every MCP command submission includes its source revision;409rejects stale work without replay/document/history changes. Undo/Redo operate on current shared history in queue order, including intervening user entries. This prevents missing-cel initialization or staged edits overwriting concurrent user pixels between snapshot and POST. Public Patch1/core/WS formats are unchanged.

SDK validation precedes tool callbacks and can emit megabyte-scale errors. A small McpServer subclass bounds outgoing tool errors through the public Transport send method, preserving SDK registration/validation/framing/lifecycle. Errors include AI origin, a512character message and recovery hint. No private SDK state or custom dispatcher is used. Main reproduced both concurrency interleavings and oversized validation output before repair; focused cases pass afterward. [[TESTING]] owns final evidence.

## D-054: P19 exact vision and recovered multi-prompt authorization

Accepted on2026-12-08. The resumed user's later instruction authorizes completing P19–P24 in order, verifying/reviewing/publishing each before advancing; it supersedes the older P19 gate in D-052 and the handoff. P19 uses owned headless pixel helpers, existing compositor/SetPixels/History, capped integer previews and exact text legends. Explicit image-layer reads are cel-local/raw; omitted-layer reads are sprite-space composites. Preserve duplicate indexed entries and hidden transparent RGBA in text round trips. The daemon retains128bounded change summaries; expired requests require resync. [[2026-12-08-p19-vision-tools]] defines implementation and verification.

## D-055: P19 cropped isolated reads and mandatory filmstrip labels

Accepted on2026-12-08 after the P19 source review. Extend existing compositeLayers options with an optional validated region, applying it to the isolated render plan before work/allocation guards. This preserves full-canvas callers and avoids rejecting tiny group reads on sparse2048sprites. Filmstrip slots reserve the larger of integer-scaled art width and bitmap frame-label width; returned frame rectangles still describe artwork exactly. Every filmstrip frame has a readable numeric label, including at scale1. Aggregate slot width and12pxheader remain within1024sides; reject when even scale1cannot fit. Main reproduced both gaps before repairs; [[TESTING]] records verification.

## D-056: P20 deterministic builders and non-exporting guide layers

Accepted on2026-12-08 for authorized P20. Headless helper builders produce validated existing commands plus compact summaries, never direct document writes. MCP keeps the existing expectedRevision/edit/staging path and one-step shared History. Raw colors, cel-local regions/explicit masks and caller-derived IDs make replay independent of browser state and randomness. Reuse existing raster/palette/compositor/format code; no new dependency. Presets create deterministic offset/shape scaffolds, not synthetic character poses.

Add optional Layer.isGuide (omission preserves old documents) so templates can display guide layers while artwork export preparation excludes them, including explicit layer selections. Native files/snapshots retain guide data. This additive model/command contract is necessary to meet P20's guide-export requirement; it does not change stored integer geometry or public Patch1. [[2026-12-08-p20-high-level-helpers]] owns interfaces and verification.

Related: [[ARCHITECTURE]], [[CONVENTIONS]], [[TASKS]], [[HANDOFF]].

## D-057: Preserve guide separation in destructive layer bakes

Accepted on2026-12-08after P20 review, extending D-056. Flatten rejects sprites containing guide layers, and MergeDown rejects guide/artwork pairs before mutation. Same-kind image merges remain supported. The restriction avoids baking guide pixels into artwork or marking artwork as a non-exporting guide; exact export, unchanged-state and History tests cover each rejected case.

Related: [[ARCHITECTURE]], [[KNOWN_ISSUES]], [[TESTING]], [[HANDOFF]].

## D-058: P21 packaged guide and explicit sprite palette resource

Accepted on2026-12-08. Canonical AI_PLAYBOOK.md is packaged byte-identically as MCP/SKILL.md and served at dottery://playbook. The current-palette resource includes both explicit project and sprite IDs because a project may contain multiple palettes. It reuses the tool view, including staged batch changes, rather than inferring a browser selection. Four SDK prompt templates return task guidance only; prompts/resources never mutate artwork. Tool discovery remains61and no dependency/client configuration changes are needed.

Related: [[AI_PLAYBOOK]], [[MCP_TOOLS]], [[TESTING]], [[HANDOFF]].

## D-059: Seeded quality gates for core and the shared editor

Accepted on 2026-12-08 for P22. Pin fast-check 4.11.0 and the matching Vitest V8 coverage provider 5.1.2 as dev dependencies. Gate core production source at 85% lines, statements and functions, and 75% branches. CI installs Chromium before the Vitest lifecycle cases or Playwright and runs builds before typecheck so runtime workspace exports resolve on a clean checkout. The AI browser flow uses the existing SDK against built stdio and a temporary daemon; it does not invoke a model.

Related: [[TESTING]], [[TASKS]], [[CONVENTIONS]].

## D-060: MIT license for Dottery

Accepted on 2026-12-08 for P23, superseding D-009's provisional notice. The repository and original sample use the MIT License with copyright attributed to Dottery contributors. Source workspace manifests remain private. The local distribution includes the full license and Vite's bundled dependency notices; external runtime libraries ship with their respective npm licenses.

## D-061: Local npm tarball and desktop wrapper evaluation

Accepted on 2026-12-08 for P23. Build one local npm tarball using the installed Rolldown 1.3.4 (also used by Vite), the production web build and the existing CLI/daemon/MCP workspace entry points. Keep externally installed runtime dependencies pinned. The launcher uses loopback HTTP, serves only packaged assets, allows its exact browser origin at the daemon, and uses the system default browser. The `mcp` subcommand runs the existing SDK transport in-process. CI uploads the tarball as a build artifact. Package manifests remain private; npm registry publication requires separate authorization. See [[CONVENTIONS]].

| Wrapper | Fit |
| --- | --- |
| Tauri | Usually smaller because it uses the OS webview. Would need Rust toolchains, per-platform WebView validation and a packaged Node sidecar for the current daemon. Pixel fidelity would need rechecking across webview engines. |
| Electron | Bundles Chromium and Node; closer to the existing Chromium tests and daemon, at the cost of a larger install and a bundled browser that needs security updates. |

Keep the browser launcher for this release. If a desktop wrapper becomes a goal, prototype Tauri first and compare exact pixel behavior and daemon lifecycle before choosing. Neither wrapper is a build dependency.

## D-062: Aseprite import into a new RGBA project

Accepted on 2026-12-08 for P23. Keep the parser headless and reuse strict bounded zlib inflation. Translate each indexed cel using its frame palette and transparent-index semantics. Preserve linked byte sharing when conversion inputs agree, materialize when they differ, and keep offsets as integers. Bake per-cel opacity into alpha; retain supported per-layer modes as editable metadata. CLI converts to a fresh native file using the existing no-overwrite output path. Unsupported pixel/layout features are documented in [[ASEPRITE]]. Binary export is deferred because the model does not retain the full Aseprite format, including tilemap animation, per-frame palettes and z-order metadata.

## D-063: Dottery identity and legacy filename migration

Accepted on 2026-12-08 for E0. The Dottery package names, executable, config directory, UI and `.dottery` extension from D-019 remain canonical; the MCP handshake now identifies the server as `dottery`. P3 was renamed before P8 shipped the native codec, so `.pforge` compatibility covers filenames containing a supported native ZIP rather than an undocumented archive format. Open validates contents without changing the source. The first implicit daemon Save from that extension atomically creates the `.dottery` sibling and adopts it only on success. A collision leaves both files intact and requires an explicit Save As destination. Existing tool IDs and explicit Save paths retain their behavior.

[[EXTENSION_PROMPT_PACK]] is the source for E0–E26; [[TASKS]] tracks their order. Review and verify each prompt before advancing. E24 prepares distribution for user review, without publishing or submitting packages/posts.

## D-064: Reference metadata, original asset bytes and version 2

Accepted on 2026-12-08 for E1. Reference images are separate from layers and cels. Their offsets, source dimensions, opacity and quarter-turn rotation are integers; only their display scale may be fractional so a photograph can fit a small canvas without resampling the stored asset. Omitted `references` and `assets` mean empty. Artwork commands, compositing and exports continue to use their integer-grid inputs.

Store one owned original byte payload per SHA-256 digest. Use the pure JavaScript MIT `@noble/hashes` 2.5.0 implementation; it needs no DOM, browser crypto or Node APIs in core. Use a 16 MiB default per asset, configurable up to a 64 MiB hard cap, with a 64 MiB total and at most 64 assets. Validate address and byte limits at the input boundaries before storage or inflation. Snapshot JSON uses base64 for transport; the version-2 native ZIP stores separate `references/<sha256>.bin` entries. Version-1 data migrates as reference-free data. Image decoding is injected through `ReferenceImageDecoder`; the E1 Node adapter uses the existing checked PNG decoder. Other reference formats arrive under E5.

Native Save and Open honor the same per-asset limit; callers opt into a larger limit for both directions. Unchanged reference payloads do not count toward retained Undo for artwork-only structural edits: their patches use existing Patch1 field changes. Whole-project patches can atomically install or delete the optional asset store. The existing transport caps still apply.

## D-065: Keep reference display out of artwork rasters

Accepted on 2026-12-08 for E2. Reference commands use the existing staged structural command boundary and Undo history. Only `LockReference` can edit a locked reference. Reuse the same digest across sprites; removing a reference or replacing its source may remove that payload only when no references still use it. Only opt-in compositing returns separate render instructions for below, above and side placement, retaining each visibility flag. Art pixels are computed by the normal compositor for both modes. Resampling and palette helpers return separate, deterministic buffers; subsequent prompts decide whether to place their output in an editable draft layer.

## D-066: Reference input and transient canvas presentation

Accepted on 2026-12-08 for E3. Use the existing bounded PNG decoder for the editor's reference intake; additional formats belong to E5. Drop images onto the canvas, use File or the References panel chooser, or paste a PNG. Native canvas paste compares the current image with the most recent Dottery Copy/Cut: matching visible pixels restore editable art, while a different image becomes a reference. Browser re-encoding may discard RGB under zero alpha, so comparison ignores those hidden bytes. The no-image fallback and explicit artwork clipboard controls retain internal paste. Imports fit below the art at 50% opacity and keep the original bytes. Reference handles are enabled by an explicit canvas edit mode, and failed reference uploads/draws leave artwork usable. Comparison, side zoom and hide-all are editor state; the side viewer remains alongside the canvas when its inspector dock closes. Extracted swatches append without remapping existing entries. Default hide/show key is `R`; migration preserves existing user bindings. Shared uploads obey the existing command cap until E5.

## D-067: Reference assist previews and explicit edits

Accepted on 2026-12-08 for E4. Draft and difference previews use the artwork buffer without references or guide layers and stay in transient editor view state. Creating a draft or trace uses a single existing structural Batch; trace is an `isGuide` layer. Creating from the suggested grid adds a separate sprite and sets its grid in the same Undo step. These actions keep the current painting target selected. Swatches append without changing existing indices. Palette limits and previews use deterministic bounded OKLab calculations; the difference overlay is a visual aid and does not rate the artwork.

Reference-only palette extraction keeps exact colors if they fit; otherwise it refines median-cut seeds with bounded weighted OKLab k-means, using deterministic sampling and bounded matching for high-color inputs. The general P6 quantizer is unchanged. Draft/trace rejects an edit estimated to exceed the default Undo budget before creating its serialized cel.

## D-068: Reference intake and watched Inbox

Accepted on 2026-12-08 for E5. Keep original PNG, JPEG, WebP and GIF bytes, while decoding the first frame and applying orientation to the working raster. The daemon continues using the strict core PNG decoder and pins Apache-2.0 Sharp 0.35.6 for other formats. The browser uses MIT image-size 2.3.0 for dimension/type preflight before native bitmap decoding; PNG keeps its exact core path. Neither adapter adds a platform dependency to core.

Explicit path reads and binary uploads require Bearer authorization. The Inbox is available to the editor's existing allowed origins using opaque IDs; the browser never receives the token. Relative paths resolve from the daemon working directory and canonical reads stay within allowed roots. Dedicated intake has its own bounds and stages changes through existing History with expected revisions and Undo retention. The shared editor chooser still uses the normal command envelope; the Inbox accepts larger sources. Adopting an image does not consume the source or move the current paint target. Dedicated MCP previews remain separate from artwork export.

## D-069: Guided reference workflows and pose sheets

Accepted on 2026-12-08 for E6. The read-only plan assembles exact tool requests. It proposes a separate RGBA sprite with the existing asset and a guide-only draft, leaving the source sprite and palette intact. Outline, shading, and highlights are explicit drawing targets. The plan exposes the chosen swatch limit and an ordered comparison/export workflow. Comparison calls use E5's preview and region limits.

Sheet discovery runs against the original decoded raster. It returns exact source rectangles without materializing per-pose buffers for previews. Import reuses the command-backed sheet append with one explicit image layer, current palette conversion for indexed targets, up to 128 poses and the normal command/geometry limits. The reference builder marks its import descriptor `requireUndo`; History rejects unretainable edits before committing, including grouped edits. No commands run on an inspection or prompt request.

## D-070: Transient Watch playback and shared takeover

Accepted on 2026-12-08 for E7. Preserve one committed patch and Undo label for every AI edit group. Watch metadata travels outside Patch1; the web editor replays a bounded visible composite and can discard it any time in favor of the confirmed pixels. Browser Watch preferences are separate from the project. Takeover pauses AI writes in the live daemon's project queue until an approved editor explicitly resumes; it does not change the project revision or save a persistent lock. See [[ARCHITECTURE]] and [[MCP_TOOLS]].

## D-071: One daemon for headless and Watch

Accepted on 2026-12-08 for E8. The launcher starts the same loopback daemon in either mode. Headless needs no web assets or default browser; Watch serves production assets on a separately authorized loopback origin. Desktop availability or CI chooses the omitted mode. CLI references and Inbox use the same authenticated client and daemon limits as MCP.

`run` expands bounded JSON values and loops into one validated core Batch and uses the existing codecs and exclusive CLI outputs. TypeScript default exports use Node's local module runtime with a five-second loading deadline. Detached mode preserves the input project file, while live mode stages results at the confirmed revision and submits a single conditional command. Live artwork and filesystem outputs cannot share a transaction; after an acknowledged commit, a failed output is reported as a post-commit failure instead of silently retrying the edit.

## D-072: Beginner presentation and project opening

Accepted on 2026-12-09 for E9. First-run editing defaults to Beginner. An explicit shared project link or restored document opens directly in the editor. A host-only loopback cookie stores only the Beginner UI choice, Welcome dismissal, text size and reduced-motion preference so they survive new launcher ports; local storage is the per-origin fallback. Help is the entry point for switching and replay. More reveals existing advanced controls. Templates build a new project with the selected starter palette and normal command-backed cels and guides. The tour recognizes real actions and advances shared edits after confirmation or resync.

Native Open uses a bounded decoder worker and leaves the active document in place until its replacement is valid and ready. Replacing edited or restored standalone work requires confirmation. A shared duplicate ID can open as a copy only after approval, with a new ID and a reloadable project URL. Clear lossless loading remains subject to the daemon's existing project and transport limits.

## D-073: Editable animation starters and sheet exports

Accepted on 2026-12-09 for E10. Quick starts create editable full-canvas poses through one core batch. An empty canvas gets a palette-colored example pose; the generated timing tag and onion-skin default make the animation easy to inspect. The FPS control edits all frame durations in one history step. Animation checks can pad cels without shifting pixels, align visible bounds where there is no clipping, and separate overlaps on explicit request. Nonpositive timing is rejected by the model and can be reset before accepting an import.

Sprite Sheet Maker uses one core layout for both the preview and downloaded art. Engine sidecars describe integer atlas geometry and timings in the documented formats; see [[SHEET_MAKER]]. Reference-sheet import previews a detached image and commits order and durations through one undoable command. Stored PNG references can be addressed by ID to avoid retransmitting the decoded raster.

## D-074: External AI communication through MCP

Accepted on 2026-12-09 for E11. Dottery has no chat box; AI communication is MCP only. Use the AI app of your choice and connect it to Dottery's local MCP bridge. Document edits from every client use the same command registry, history and revision checks. Browser view actions have a separate, sanitized control path and do not create artwork revisions.

## D-075: Art direction is saved project metadata

Accepted on 2026-12-09 for E12. A project has one optional, editable art brief. Optional fields identify questions that have yet to be answered. Its canvas size is a target, separate from the current sprite geometry. A project holds reusable style definitions by ID, and a sprite can point to one. A pair of shared History commands changes the brief, definitions and attachments. The browser and MCP can require the previously read brief in the same command. Mixed batches that cannot retain Undo reject before committing. Old documents omit these fields and continue to load; native and snapshot version 2 and Patch1 remain in use.

Style checks read exported artwork in sprite space. They report exact palette membership and explicit outline and cluster rules. Lighting is a local check between colors of the same declared ramp. Narrative brief fields and artistic intent are for the artist and the AI in the external chat. [[MCP_TOOLS]] records the data and wire contracts.

## D-076: Deterministic inspection views and temporary vision snapshots

Accepted on 2026-12-09 for E13. The diagnostic tools return an integer-scale, labeled PNG and structured geometry. They inspect confirmed or staged artwork without editing it. Raw image-layer observations keep cel coordinates and duplicate palette indices. Sprite-space inspection excludes reference overlays and guides by default; isolated layer tools can show an explicitly addressed hidden or guide layer.

Vision snapshots are immutable PNGs of one committed sprite frame, stored in a bounded, Bearer-only daemon cache. They have opaque IDs, do not create project revisions or Undo entries, and expire on eviction or daemon restart. Snapshot and reference comparisons are exact on their aligned images; measured differences and overlays are visual evidence, not judgments of taste.

## D-077: Measured art critique and revision-guarded pixel repairs

Accepted on 2026-12-09 for E14. Scene context, declared style rules, and reproducible pixel patterns provide evidence for manual review. Scores are deterministic severity tallies; they do not judge taste. Coordinates are explicit and follow the selected sprite or raw image cel. Repairs require explicit coordinates and a confirmed revision. They recheck narrow patterns against current bytes and enter shared History as one atomic, undoable batch.

## D-078: Read-only art knowledge, preset templates, and process prompts

Accepted on 2026-12-09 for E15. Canonical Markdown guides are packaged as discoverable MCP resources. Preset JSON includes a validated StyleBible and separate guidance for technical limits that require manual checks. Prompts return staged instructions with quality gates; edits still use existing tools and shared History. Concept exploration uses ordinary sprites with independent IDs.

## D-079: Shared editor review and stop fences

Accepted on 2026-12-09 for E16. The daemon owns review state, stage decisions and bounded named snapshots. Existing History owns each artwork mutation, including checkpoint reverts, snapshot restores, and variant promotion. Only the approved editor may decide, set scope, or resume AI. STOP moves the project epoch forward; staged or queued edits from a prior epoch cannot commit after Resume. Art batches remain atomic.

## D-080: Guide pins and detached proposal review

Accepted on 2026-12-09 for E17. Pins are integer frame annotations on a metadata-only guide layer, saved with the document and excluded from artwork output. Proposal previews are isolated from committed state, bounded to visible changes in one sprite frame, and tied to the base revision and STOP epoch. Only the approved editor can decide; acceptance enters shared History as one Undo.

## D-081: Native audit deltas and exact replay

Accepted on 2026-12-09 for E18. The daemon records committed patches with revision, origin, time, label, and available AI rationale. User edits and Undo/Redo are recorded so reconstruction preserves the actual artwork. The bounded log is stored in native saves and kept out of the live artwork patch stream. Replay uses confirmed revision frames. PNG sequence preserves exact RGBA; GIF uses the existing encoder's palette and alpha constraints. Exporting making-of material is a local CLI action.

## D-082: Static documentation and an isolated Pages demo

Accepted on 2026-12-09 for E23. Use Markdown-it 15.0.3 as a build-only renderer and static HTML/CSS in `site/`. This keeps existing Markdown canonical and delivers docs without a client-side router or a UI runtime. Canonicals and the sitemap target the `/Dottery/` GitHub Pages project. Pages deploys from a manually dispatched workflow on `main` when publication is authorized. The separate Vite `site-demo` build loads the native Lantern Trail fixture and ignores daemon URL query parameters; the packaged editor retains its normal startup path.

## D-083: One prepared npm package and local MCP Registry metadata

Accepted on 2026-12-09 for E24, superseding D-061's private-manifest convention for the generated tarball only. Keep all checked-in source workspace manifests private. The staged `dottery` package is publication-ready and carries `mcpName` from `server.json`. Packing and local testing require no release credentials. Registry publication, submissions, and announcement posts remain separate owner-approved actions.

## D-084: Verified stable tags and loopback-only headless containers

Accepted on 2026-12-09 for E25. Use the root SemVer, a matching changelog/registry manifest, and a verified `v<version>` tag on `main` as the release boundary. Release jobs consume the exact checked tarball and web ZIP; npm uses OIDC provenance where available and requires an enabled, protected environment. Docker runs the same headless launcher as an unprivileged user and keeps daemon loopback inside the container. CLI and stdio MCP can join through Compose without exposing the daemon port.
