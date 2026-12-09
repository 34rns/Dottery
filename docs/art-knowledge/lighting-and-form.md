---
name: lighting-and-form
description: Place light and shadow by form and distinguish seven materials with exact pixel clusters
tags: [dottery, pixel-art, lighting, materials]
updated: 2026-12-09
---
# Lighting and form

Pick a light direction in screen space and name it before shading. With light from the top left, top-left-facing planes get the lit color; surfaces turning away cross the terminator, the boundary between lit and shadowed form. Keep the core shadow on that away-facing side. Reflected light from the ground may lift a few pixels there; keep it darker than the directly lit plane so the surfaces still read as one volume. If the scene has backlight, use a narrow rim on the edge facing it. For a grounded object, make the cast shadow darkest under the footprint and extend it away from the key light.

## Shade one form before adding texture

On an 8 × 8 patch, use `.` for transparent, deep `D #43323D`, bounced `R #684D54`, turn `B #886345`, lit `L #C99B68`, and glint `H #F6DCAD`. The left-biased glint and the dark right mass should remain legible in grayscale. Try removing `R` first; then restore it and judge whether it shows the lower turn or steals attention.

```text
..LLL...
.LHLLB..
.LLLBBD.
.LLBBDD.
.BBBDDD.
.BBDDDR.
..BDRR..
...DR...
```

## Make the material recognizable

Keep the same light direction and vary the shape and contrast of the lit clusters. At 16 × 16, start with one cue per material:

| Material | Paint this cue | If it reads wrong |
| --- | --- | --- |
| Metal | Put a 2 × 1 bright strip beside a deep band on the curved or beveled face. | A long chain of evenly spaced middle shades can make the surface look matte. Use a harder value break. |
| Cloth | Make one broad lit fold and narrow it into a dark wedge where the cloth bunches. | If it looks metallic, soften the value jump and remove the glint. |
| Skin | Group a cheek or knuckle into one warm lit patch; use a quieter intermediate tone around the turn. | If it looks plastic, shrink the highlight and give the lit patch an uneven edge that follows the form. |
| Stone | Cut an angular silhouette and give the main crack one small broken cluster on the shadow plane. | If it looks gravelly, group scattered flecks into one fracture or a single chip. |
| Wood | Add two short grain runs along the main face, offset by 1 row; bend or end them at a knot. | If it looks striped, shorten the parallel runs and keep the end grain distinct from the long grain. |
| Water | Place two broken, nearly horizontal reflection bands with clear dark space between them for a level surface. Match the angle to the water plane in perspective. | If it looks like solid bands, interrupt one reflection and make one band narrower as it recedes. |
| Glass | Give the near rim a sharp 1 px glint and describe the far rim with a dimmer, broken contour. Leave the center quiet or clear as the brief allows. | If it looks like metal, shrink the opaque highlights and test what reads through the center on different backgrounds. |

## Verify in Dottery

View the composite in `color` and `grayscale` using `dottery_render_views` at 1×. Use `dottery_render_in_context` on `sky` and `dark` to check highlights and silhouette, especially for glass and water. Use `dottery_get_region_text` to confirm an individual shadow cluster. If a Style Bible declares ramps, run `dottery_check_style` for `lightDirection` and `shadingLevels`; the lighting check compares neighboring colors in the same ramp. Judge actual planes and reflection placement in the image; a directional fill alone cannot describe them.

Related: [[color]], [[pixel-fundamentals]], [[creatures-props-environment]], [[AI_PLAYBOOK]], [[MCP_TOOLS]].
