---
name: color
description: Choose a small palette, build useful color ramps, and test contrast at native size
tags: [dottery, pixel-art, color]
updated: 2026-12-09
---
# Color and palettes

Give swatches roles before drawing: separator or ink, shadow, local color (the object's base color), lit plane, and accent if there is room. Put the widest value gap where the viewer needs to distinguish a joint, icon opening, or face at 1×. Start with large flat patches so value grouping stays visible when detail is added.

## Build a ramp for the light

A ramp orders shades from dark to light. Change hue as well as value when the scene supports it. In warm light with cool ambient fill, a green kettle can use a blue-green shadow and a yellow-green lit plane. Under cool light, that direction can reverse. Check the ramp in grayscale: shifting hue or saturation alone can leave two flats indistinguishable. Give hard materials a larger value jump at the glint; use closer steps for a broad matte turn.

Group related hues for harmony. A blue-green object and a muted blue shadow can share cool dark ink; a small warm accent stands out because the rest of the area stays cool. Reuse the dark ink and a neutral light across different materials when those roles still read. If two near-identical swatches describe the same role, replace one on a practice cel and compare before changing a shared palette.

## Try a five-color ferry token

On a 12 × 12 practice sprite, block a 10 × 8 token with a 1 px side margin and a 2 px top and bottom margin. Start with these four ramp colors, then spend the optional accent on one mark:

| Role | Swatch | Place it |
| --- | --- | --- |
| Ink | `#25243B` | Underside and the opening around the raised mark |
| Shadow | `#32556A` | Lower-right plane |
| Local color | `#529480` | Broad stamp face |
| Lit plane | `#ECCF8D` | A short upper-left bevel |
| Accent | `#F0784E` | A 2 × 2 signal mark, bordered by ink where it needs contrast |

First try the signal against the teal face. If the mark fades in grayscale, give it a dark backing or drop the accent and use the light swatch. Under a four-visible-color limit, use the ramp alone. Under a four-entry indexed limit, reserve index `0` for transparency and drop one more role; use ink as the shadow so the local color and light can stay distinct.

## Verify in Dottery

Read the approved brief and palette (`dottery_get_art_brief`, `dottery_get_palette`) before picking or adding swatches. On indexed artwork, check `palette-index` in `dottery_render_views` on the image layer to see exact indices. Use sprite-space `color` and `grayscale` views at `scales: [1, 4]` to compare the ramp and focal mark, and `dottery_render_in_context` to check the intended light and dark surroundings. Read `dottery_color_report` for used colors and near-duplicates; count visible colors separately from transparent entries. If a Style Bible is attached, use `dottery_check_style` with `rule: "palette"` for exact membership in the composite artwork.

Related: [[pixel-fundamentals]], [[lighting-and-form]], [[AI_PLAYBOOK]], [[MCP_TOOLS]].
