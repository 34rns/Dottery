---
name: isometric-and-perspective
description: Construct pixel-aligned isometric tiles, shared object anchors, and simple perspective guides
tags: [dottery, pixel-art, isometric, perspective, tiles]
updated: 2026-12-09
---
# Isometric and perspective

## Work on two ground axes

The common 2:1 pixel-art diamond is a dimetric projection often called isometric. Its ground lines step 2 pixels horizontally per 1 pixel vertically. In screen coordinates, where x goes right and y goes down, choose the same two integer grid steps across the scene. For a nominal 32 × 16 ground tile, those steps can be `(16, 8)` and `(-16, 8)`; height moves by `(0, -1)` per pixel. Parallel edges keep the same slope and phase. Preserve vertical edges and shared corner positions as you add height.

The following 8 × 4 mask uses smaller placement steps `(4, 2)` and `(-4, 2)`. Draw `#` as one opaque color and `.` as transparent. The mirrored row widths are `2, 6, 6, 2`. For the 32 × 16 version, use widths `2, 6, 10, 14, 18, 22, 26, 30` followed by those eight widths in reverse. Center each row; the adjacent tiles fill the unused pixels along shared edges.

```text
...##...
.######.
.######.
...##...
```

When placing a tall crate, start with its ground footprint, then copy the footprint corners straight up by a whole height, such as 8 px, to make its top. Join matching corners vertically. Keep the front ground corner or feet as the object's placement anchor; taller art needs headroom above that point. Shade the top and two side faces as separate planes under one fixed light direction. Keep shared joins one line wide; two dark borders drawn independently can show up as a seam.

## Switch to vanishing points when depth needs convergence

For a side or top-down orthographic view, keep corresponding edges parallel; identical objects retain their size at different positions. For one-point perspective, set a horizon and send depth edges toward one point on it. On a 32 × 24 practice canvas, place the vanishing point at `(16, 8)` and the front rectangle from `(4, 12)` to `(28, 22)`. For this box, put the back rectangle from `(10, 10)` to `(22, 15)` and join matching corners as construction guides. The front rectangle hides lower back corners in this view; ink only the visible edges.

In two-point perspective, the two horizontal world axes converge to separate points on the same horizon; vertical edges stay vertical for a level camera. Pick shared points for the scene before drawing details. At small sizes, keep deliberate stair-step rhythms close to the guides and use larger plane clusters to clarify depth.

## Verify in Dottery

Copy the 8 × 4 mask into a blank 24 × 12 scratch sprite with `dottery_place_sprite` at `(8, 0)`, `(12, 2)`, `(4, 2)`, and `(8, 4)`. There should be 64 opaque pixels total, with no interior holes or overlaps at the intended joins. Check with `dottery_count_colors` and a grid-on `dottery_render_preview`; read back a shared row with `dottery_get_region_text` if the seam looks wrong. Adjacent diamonds meet on sloped rows, so compare actual placements. For a raised object, use `dottery_render_views` in `grayscale` and `edges` to check plane separation and overlap at native size, then use a grid preview to confirm shared corners and contact anchors.

Related: [[pixel-fundamentals]], [[lighting-and-form]], [[creatures-props-environment]], [[AI_PLAYBOOK]], [[MCP_TOOLS]].
