---
name: dottery-project-brief
description: Product goals and planned feature scope for the Dottery editor
tags: [dottery, product, scope]
updated: 2026-12-08
---
# Project brief

Dottery is a local, open-source pixel art editor usable manually and through AI tools using MCP. A person and an AI work on the same live document, see each other's changes, and can undo a logical operation in one step. Precise, testable pixel output takes priority over visual effects or broad but incomplete features.

## Current status and boundaries

The lists below describe the target scope. [[AUDIT]] rates each item against the finished prompt pack, with evidence and links to the backlog in [[TASKS]]. No remote AI service, paid dependency, cloud account, desktop wrapper, or hosted editor is required.

P14 tilemaps and sprite-sheet import are implemented and verified. Tilemaps use a static grid across frames; tile pixel edits update every instance. Resize/scale/trim/flatten of tilemap sprites reject explicitly. Sheet import supports appended frames on an explicit image layer and separate RGBA sprites. P15 provides artwork export, native Save and browser preferences; P16 adds shortcuts, browser IndexedDB recovery, cropped rendering and compact history. P17 provides loopback daemon ownership and ordered shared editing. P18 adds 32 validated stdio MCP tools; P19 adds 10 exact vision tools and bounded revision summaries; P20 adds 19 deterministic helpers and non-exporting guides. P21 supplies a drawing playbook, four MCP prompts, and playbook and palette resources. See [[HANDOFF]] for status. A general native-project Open dialog and filesystem autosave remain unimplemented.

## Drawing

- Pencil, eraser, eyedropper, pixel-perfect freehand strokes, integer square/circle/custom stamp brushes, and optional pressure mapped to integer brush sizes.
- Bresenham lines and polylines; outlined/filled rectangles, ellipses, and circles; drag-direction, square/circle, and fixed-center constraints.
- Contiguous/global scanline fill, exact matching and configurable tolerance; selections honored by every operation.
- Linear dither gradients; checker, Bayer 2x2/4x4/8x8, and custom dither matrices.
- Horizontal, vertical, combined, and radial symmetry; configurable axes; wrap-around tiled drawing.
- Integer pan/zoom raster presentation, cursor-centered zoom, guides, rulers, exact hovered pixel/color, and transparency checkerboard.

## Selection

- Rectangle, ellipse, polygon lasso, magic wand, and color-range masks; add, subtract, intersect, invert, clear, and bounding boxes.
- Move selection bounds separately from content; floating moves; cut/copy/paste and paste as new layer or sprite.
- Horizontal/vertical flip; 90/180/270-degree rotation; nearest-neighbor integer scale; arbitrary-angle Rotsprite-style rotation; shift with optional wrap; crop and trim.
- Pixel-edge marching ants and preview overlays, with all committed edits undoable.

## Layers

- Image, group, and tilemap layers; nested groups, order, names, visibility, locks, opacity, and blend modes.
- Offset cels, linked cels, duplicate, merge down, flatten, canvas resize with anchors, sprite scale, and trim-to-content.
- Deterministic compositor, thumbnails, dirty regions, and version-keyed caching.

## Animation

- Frame create/delete/duplicate/reorder, per-frame duration, multi-selection, and a layer-by-frame timeline.
- Named tags with forward/reverse/pingpong direction and repeat counts; play/pause/loop, speed, scrubbing, and pixel-accurate preview.
- Configurable previous/next onion skins with tint/opacity and layer controls.
- Reverse and ping-pong expansion, integer-rounded cel-position tweening, idle bob, walk-cycle scaffolds, and bounce/squash-stretch helpers.

## Color/Palette

- RGBA and indexed modes; index 0 is transparent. HSV/HSL/OKLab conversion, hex input, RGBA sliders, primary/secondary swatches, and recent colors.
- Palette add/remove/reorder/rename/sort/deduplicate, nearest color, image extraction, merging/remapping, and hue-shifted ramps.
- HEX, GPL, JASC PAL, PNG-strip, and JSON palette import/export; five original starter palettes.
- Quantization with optional dithering; replace-color and live indexed recoloring; brightness/hue/saturation/invert adjustments, hard outlines/shadows, and orphan cleanup.

## Tiles

- Fixed-size tilesets, tilemap reference grids with flip/rotation flags, stamping, shared tile edits, and identical/flipped tile deduplication.
- Seamless drawing modes; tileset PNG, tilemap JSON/CSV, and Tiled-compatible JSON export.
- Sprite-sheet slicing by cell size, rows/columns, or separated-sprite detection with a preview before import.

## Import/Export

- Versioned native `.dottery` ZIP with project metadata, per-cel PNGs, palettes, round-trip equality, and migration hooks.
- PNG import/export with integer scale, frame/layer selection, trim, padding, and extrusion; clipboard PNG where supported.
- Horizontal/vertical/grid/packed/per-tag sprite sheets with Aseprite-shaped JSON metadata.
- Animated GIF, APNG, image sequences, filename templates, and command-line batch export.
- Aseprite read-only import to a new native project; [[ASEPRITE]] documents unsupported fields and the binary export boundary.
- Local one-command launcher from an installable tarball; desktop wrapper evaluation in [[DECISIONS]].

## AI/MCP

- Local daemon owns the live project; manual editor, CLI, and validated MCP bridge use the same commands and revision stream.
- Compact drawing, structure, palette, history, and export tools; batched operations with one undo step and origin labels.
- Integer-scaled previews with optional labeled grid, ASCII region read/write, diffs, bounding boxes, color counts, symmetry checks, and filmstrips.
- Deterministic high-level drawing/animation helpers built from core commands, imports quantized to palette, guide templates, and sprite placement.
- Drawing playbook, MCP prompts/resources, client setup examples, and size limits for inputs and previews. See [[MCP_TOOLS]] and [[AI_PLAYBOOK]].

## Quality

- Strict TypeScript, headless core, explicit validation, deterministic rounding, and no anti-aliased tool output.
- Command-only edits, reversible patches, history memory limits, serializable commands, and stable project migrations.
- Golden pixels, property tests, import/export round trips, MCP integration tests, and manual/AI Playwright flows.
- Remappable shortcuts, autosave/crash recovery, local settings, accessible controls, responsive panels, and performance benchmarks.
- Localhost-bound daemon, client authentication, origin checks, command size caps, and recovery after missed revisions.
- Final evidence-based audit against this brief; unfinished features stay visibly marked. See [[TESTING]], [[KNOWN_ISSUES]], and [[ARCHITECTURE]].

## Reference studies (extension)

The editor accepts PNG, JPEG, WebP and GIF as independent references from file selection, drop, or paste when the browser supplies an image. Animated images use their first frame. Move, scale, rotate, flip, lock or hide a reference; place it below or above the art or in the side viewer. Use `R` to hide all references, Compare for a split view, and Alt+Shift to pick a displayed reference color. Native projects retain original files; PNG, sprite sheet, GIF, and APNG artwork exports exclude references.

E4 adds a reference-assist workflow: a live resampled preview, a separate editable draft or non-exporting trace guide, grid suggestions, palette swatches, and a visual difference tint. Previews are not artwork edits. Applying a tool uses commands and can be undone.

E5 adds the shared **File → Inbox** tray. It lists supported images in the daemon's watched folder and can adopt one as a reference or as an editable sprite with shared Undo. MCP can also manage references, generate comparison previews and compare regions against the original source. [[MCP_TOOLS]] documents limits, allowed folders and configuration; [[HANDOFF]] records verification.
