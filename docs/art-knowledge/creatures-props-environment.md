---
name: creatures-props-environment
description: Draw distinct creatures, props, readable icons, and scenery that joins cleanly across tiles
tags: [dottery, pixel-art, creatures, props, environment, tiles]
updated: 2026-12-09
---
# Creatures, props, and environment

## Animals and monsters

Block the body, head, and supporting limbs before markings. Choose a pose that exposes a species cue: a long wader's neck above thin legs, or a hare's long ears above a large hind leg. A 16 × 16 wader can have a 2 × 1 beak pointing right and feet on row `y=14` near `x=6` and `x=10`. A small light patch on the breast can suggest its turn. If the neck merges with the beak, adjust the silhouette first.

For a monster, begin with one recognizable gait or weight distribution, then change one major feature. On a quadruped, try doubling the shoulder width while keeping the paws and joints legible. Leave a gap under the belly or between the forelegs. Repeat one secondary shape on the horns or tail so the unusual feature feels designed rather than pasted on.

## Items, icons, trees, and rocks

| Asset | Start here |
| --- | --- |
| Held item | Block the handle at the hand and check that the item extends along a different axis from the arm. Reserve the strongest contrast for the part that identifies its use. |
| UI icon | On 16 × 16, leave a 2 px margin on each side, then try a key with a 2 × 2 hole in its bow and a 2 px shaft. Keep the teeth as one clear step and check the hole at 1× on the UI panel. Match a set by apparent weight and common margins. |
| Tree | Start with a tapering trunk and 3 overlapping canopy masses. Put the deepest shadow where canopies overlap; leave a visible trunk-to-ground connection. Use individual leaf pixels sparingly. |
| Rock | Cut 2 or 3 unequal planes from an angular silhouette and ground it with a short contact shadow. Group a chip or fracture on one plane; keep long edge runs clear of speckle. |

## Plan tiles by their neighbors

For a terrain set, define the base fill, straight transitions, and inner and outer corners. Use the same edge width and transition colors throughout. Lay out a turn with four neighboring tiles so you can see whether a border meets its corner. Add variety inside repeating tiles while preserving the edge pattern that neighbors need.

For a 16 × 16 ground tile, try a 2 px-high band crossing the X seam: paint the same two edge colors on both `x=0` and `x=15`, at `y=7` and `y=8` respectively. Continue the band through the adjacent columns `x=1` and `x=14`. Keep the remaining edge background compatible. For repeating X and Y, build all four corners against both axes. Edge equality is useful for this particular band; a periodic texture can also join through compatible, unequal neighboring pixels. Inspect the join in placement.

## Verify in Dottery

For creatures, check `silhouette` and `grayscale` with `dottery_render_views`; for UI icons, use `dottery_render_in_context` on `ui-panel` at 1×. Read the tile's outer rows and columns with sprite-space `dottery_get_region_text`. If the asset calls for matching edges, use `dottery_critique_sprite` with `rubric: {categories: ["geometry"], tileable: "x"}` (or `"both"` for matching edges along both axes). It compares opposing edge pixels, so confirm the result by placing copies on a scratch sprite with `dottery_place_sprite`. For a 3 × 3 check, space 16 px tiles at `x,y` values `0, 16, 32` on a 48 × 48 canvas. At 1×, look for broken paths, a line at each tile boundary, and clusters that repeat into an obvious lattice.

Related: [[lighting-and-form]], [[isometric-and-perspective]], [[AI_PLAYBOOK]], [[MCP_TOOLS]].
