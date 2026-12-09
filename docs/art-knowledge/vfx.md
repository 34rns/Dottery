---
name: vfx
description: Plan readable sparks, explosions, smoke, magic, and water splashes on a small animation grid
tags: [dottery, pixel-art, vfx, animation]
updated: 2026-12-09
---
# Pixel VFX

Mark the origin first: the point of contact, emitter, or caster's hand in sprite space. Leave transparent room for the widest pose. Draw the main event as one readable cluster, then let fragments separate as the effect loses energy. Use the brightest shade for the short peak and save the longer holds for aftermath. Make the effect readable on the intended scene without covering the nearby character or UI for longer than it needs to.

## Example one-shot frame plans

Each time is an integer hold in **milliseconds per frame**, in the same order as the beats. Start here and adjust in playback. Leave out a fully blank ending frame unless the recipient needs a held clear pose.

| Effect | Frames | Poses in order | Holds (ms) | Total (ms) |
| --- | ---: | --- | --- | ---: |
| Sparks | 4 | Flash; short rays; split into pixels; last dim flecks | 30, 40, 50, 60 | 180 |
| Explosion | 7 | Small glow; bright lobe; wide burst; broken lobes; dark center; two smoke clumps; last clump | 40, 30, 40, 50, 70, 90, 100 | 420 |
| Smoke puff | 6 | Compact puff; lift; expand; split; thin edges; drift away | 80, 100, 120, 140, 160, 180 | 780 |
| Magic pulse | 6 | Seed light; gather; narrow charge; release; ring expands; light breaks away | 70, 80, 90, 40, 60, 90 | 430 |
| Water splash | 6 | Contact; crown; droplets lift; apex; droplets return; ripple | 40, 50, 50, 60, 70, 90 | 360 |

Give each effect a different edge and value signature. Use a bright short line for a spark, uneven lobes and a value reversal for an explosion, and broad low-contrast shapes for smoke. In magic, repeat one readable gesture such as spokes or a ring; keep the shape coherent during the release. Water reads through a crown that breaks into arcs and a flatter ripple where it lands. Fade with a darker allowed swatch or fewer pixels, and check dim particles before opting for partial alpha.

## Try a 16 × 16 splash

Mark the contact at `(8, 12)` and keep the final ripple on row `y=12`. Number the frames from zero. On frames `1…4`, place the left droplet at `(7, 11)`, `(6, 8)`, `(4, 7)`, and `(3, 10)`. Reflect each x value as `16 - x` for the right droplet, with the same y. On frame `1`, connect the first droplets through a small crown. Keep the separated droplets strongest near the apex, then leave only broken runs along the surface on frame `5`.

## Verify in Dottery

Set each hold with `dottery_set_frame_duration` and confirm the values with `dottery_get_sprite_info`. Use `dottery_render_filmstrip` in playback order to check the burst and arc, then `dottery_render_onion_skin` on the peak to catch a stray change of direction. Look at the first, peak, and last poses at 1× with `dottery_render_in_context`, including a backdrop close to the intended scene. Check `alpha` with `dottery_render_views` if using RGBA blending. Play the effect once; the peak should register and the last visible frame should be quiet enough to cut away cleanly. If it must loop, check the seam as in [[animation]].

Related: [[animation]], [[color]], [[AI_PLAYBOOK]], [[MCP_TOOLS]].
