---
name: pixelforge-ai-playbook
description: Planned AI drawing workflow and verification principles
tags: [pixelforge, ai, pixel-art]
updated: 2026-12-06
---
# AI playbook

This is the initial workflow design. Tool names below are **planned for P18-P21**, not callable at P0. [[MCP_TOOLS]] tracks the implementation contract; P21 expands and exposes this playbook through the server.

## Before drawing

1. Read sprite information before choosing coordinates: dimensions, layers, current frame, palette, and color mode.
2. Confirm the requested subject, canvas size, animation needs, and destination layer. Choose a small coherent palette and a consistent light direction.
3. Use named layers for sketch/guides, base color, shade, outline, and highlights as useful. Keep guides out of final exports.

## Work in verifiable steps

- Start with the silhouette at 1x and a limited palette. Keep clusters readable; avoid stray isolated pixels unless intentional.
- Send related edits as a labeled batch. Every helper must be composed from core commands and be undoable as one step.
- Inspect an integer-scaled grid preview and an ASCII region after every major step. A successful tool response alone does not prove the artwork looks right.
- Check symmetry when intended, light direction, clean line step lengths, palette use, outlines, and transparent bounds. Avoid anti-aliasing, pillow shading, and banding.
- Correct with small commands or undo the logical batch; never hide a failed edit by reporting it complete.

## Animation

Plan key poses first, then in-betweens. Name tags, set durations deliberately, and inspect a labeled filmstrip plus the loop at native size. Verify first/last-frame continuity, silhouette readability, consistent volume, and intended forward/reverse/pingpong timing.

## Before reporting done

- Render and inspect the final result at native and integer zoom.
- Check dimensions, layer/frame/tag names, palette, unwanted orphan pixels, and transparency.
- Verify the requested export by decoding or opening it and checking dimensions, frames, timing, and file destination.
- Report what changed, what was verified, and any remaining limitations. Never claim a tool, format, or art quality check that was not actually run.

Related: [[PROJECT_BRIEF]], [[TESTING]], [[HANDOFF]].
