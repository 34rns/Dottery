---
name: animation
description: Build pixel animation from key poses, integer spacing, frame holds, and verifiable loops
tags: [dottery, pixel-art, animation, timing]
updated: 2026-12-09
---
# Pixel animation

## Build keys, then motion between them

Draw the key poses first: what changes, which foot bears the weight, and where the eye needs to land. Test their silhouettes at 1×. Draw breakdown poses that decide the path and overlap, such as the swinging knee crossing in front during a walk. Then add in-betweens only where the action needs more information. Draw from the same canvas origin and track a stable landmark so copying cels does not add a wobble.

- **Spacing and easing:** At equal 60 ms holds, try a landmark at `x=4, 5, 7, 11, 13, 14`. The distances are `1, 2, 4, 2, 1` pixels: the middle travels fastest. If you lengthen a hold, account for how it changes the perceived speed. Animate slow movement with holds or selected 1 px shifts.
- **Anticipation and follow-through:** Add a brief crouch before a jump or a lean back before a lunge. After the body stops, let the scarf overshoot by 1 or 2 px and settle a pose later. Offset that secondary motion from the body timing; keep the main action readable by itself.
- **Squash and stretch:** For a simple soft block, `6 × 8`, `8 × 6`, and `4 × 12` each cover 48 pixels. Try the wide pose on compression and the tall pose on release. For drawn characters, keep apparent mass and the planted contact as the silhouette changes.
- **Smears:** For a fast crossing, use one connected shape along the motion path for a short hold. Follow it with a crisp destination pose; the smear should describe direction and speed during playback.

## Starting frame counts and exact example holds

The examples give one hold in **milliseconds per listed frame**. Split the timing differently when a pose needs emphasis; the ranges are useful starting budgets, not requirements.

| Action | Typical frames | Example pose order | Holds (ms) | Total (ms) |
| --- | ---: | --- | --- | ---: |
| Idle | 4–6 | Settle; lift; crest; lower | 180, 100, 140, 100 | 520 |
| Walk | 6–8 | Left contact, down, pass, up; repeat on right | 90, 80, 70, 60, 90, 80, 70, 60 | 600 |
| Run | 6–8 | Left land/compress, push, flight; repeat on right | 60, 50, 40, 60, 50, 40 | 300 |
| Jump | 5–8 | Crouch; launch; rise; apex; fall; land; recover | 100, 60, 60, 100, 60, 90, 110 | 580 |
| Attack | 5–8 | Wind-up; release smear; impact; overshoot; recoil; ready | 120, 40, 60, 50, 80, 100 | 450 |

For walk and run, the world-space contact foot should stay put until lift-off. For an in-place sprite advanced by the game, draw that foot moving backward relative to the root to counter the game's forward travel. Check a jump or attack as one shot unless the brief calls for a cycle; match its recovery pose and ground anchor to the action it returns to.

## Verify in Dottery

1. Use `dottery_set_frame_duration` for the per-frame holds and `dottery_create_tag` for the action's inclusive range, direction, and repeat. In Dottery, repeat `0` loops indefinitely and `1` plays one cycle. Confirm the range and durations with `dottery_get_sprite_info`.
2. Call `dottery_render_filmstrip` with frames in actual playback order, using `onion` for pose spacing and `loop_seam: true` to see last-to-first on a looping action. `motion_path` tracks a chosen cel-local anchor plus cel offsets; for a moving foot drawn inside a fixed cel, inspect the pixels in the filmstrip. Check planted feet and timing in live playback at 1×. For ping-pong, avoid manually duplicating the turning endpoints.
3. Run `dottery_critique_sprite` with `animation` in its categories and `loop: true` for a loop, and inspect surprising jumps. A natural seam should continue the expected step and direction; the last drawing need not copy the first. For delivery, open the GIF or inspect sheet metadata and check order and holds. GIF quantizes timing to 10 ms; the example holds are already on that grid.

Related: [[character-design]], [[vfx]], [[SHEET_MAKER]], [[AI_PLAYBOOK]], [[MCP_TOOLS]].
