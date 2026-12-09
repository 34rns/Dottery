---
name: pixel-fundamentals
description: Build readable clusters, even contours, and deliberate pixel transitions
tags: [dottery, pixel-art, fundamentals]
updated: 2026-12-09
---
# Pixel fundamentals

Start with one flat silhouette at native size. Give each cluster of neighboring pixels a job: a plane, an overlap, a feature, or a gap. If three scattered flecks are meant to describe one fold, join them into a small wedge and see which version reads at 1×. Keep isolated pixels that have a clear job, such as a pupil or a spark.

## Contour rhythm

Count horizontal runs between single-row steps. A straight shallow slope should repeat a run length; on a curve, shorten the runs gradually, for example `4, 3, 2, 1`, then count vertical runs on the steep part. On an intended 1 px contour, inspect turns for an extra pixel that thickens the elbow. Preserve a thick turn when it describes a deliberate corner or weight.

This 8 × 5 slope has runs of 2 pixels, rising 1 row between runs. At cel-local origin `(0, 0)`, it is ready for `dottery_draw_from_text`: pass the five lines as `rows` and use `{"#":"#283143",".":"#0000"}` as `legend` on an RGBA practice cel. The dots clear pixels. On an indexed cel, use the matching palette index and `0` instead.

```text
......##
....##..
..##....
##......
........
```

## Edges and texture

- **Selective outline:** Keep dark ink where surfaces overlap and along the contact edge. On a lit shoulder, try replacing a run of 3 dark pixels with a midtone from the shoulder ramp. Check that the shoulder still reads against both light and dark backgrounds.
- **Hand anti-aliasing:** Where the approved style allows it, place a single opaque intermediate ramp pixel just inside the long side of a stair step and compare the curve at 1×. Keep the same silhouette and hard pixel grid. Use the fewest pixels that smooth the transition; a 1 px gap, a crisp corner, and a tiny icon may read better untouched. Use existing palette colors and avoid generated smoothing or partial-alpha fringes.
- **Dithering:** Try a 4 × 4 patch with rows `abab`, `baba`, `abab`, `baba` between two solid areas of `a` and `b`. Keep the pattern inside the transition or textured plane. If the checker attracts attention before the form, narrow the patch or return to a solid cluster. Keep the pattern phase consistent across a repeated tile.
- **Banding:** Two neighboring rows of different colors that start, end, and bend together can read as one thick stripe. At a bend, end the inner row sooner and turn it into a wedge following the plane. Keep parallel edges when they describe a real strip, such as the brim of a hat.

## Verify in Dottery

Get explicit targets with `dottery_get_sprite_info`. Compare `color`, `silhouette`, `clusters`, and `alpha` with `dottery_render_views` at 1× and an integer zoom. Check problem pixels against `dottery_get_region_text` on the addressed cel; subtract the cel offset from a composite position before editing. Run `dottery_check_jaggies` or the `line`, `clusters`, and `anti_aliasing` categories of `dottery_critique_sprite`, and inspect the finding before removing a deliberate pixel. The 8 × 5 exercise should return the same contour runs and exactly 8 opaque pixels; use the returned legend to interpret its symbols.

Related: [[color]], [[lighting-and-form]], [[AI_PLAYBOOK]], [[MCP_TOOLS]].
