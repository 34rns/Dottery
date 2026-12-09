---
name: character-design
description: Block readable character silhouettes, proportions, faces, hands, feet, and costumes at three sprite sizes
tags: [dottery, pixel-art, characters]
updated: 2026-12-09
---
# Character design

Block the pose in one color at the target size. Give the head, torso, and legs different masses and leave a readable gap where an arm or leg needs to separate. The outer shape should show facing and attitude before any face or clothing details. Establish a ground row and a consistent root or foot anchor before making poses for the same character.

## Whole-pixel starting proportions

Each cell gives **head / torso / legs** in rows, including any hair or fitted headgear in the head, and hands and feet within the overall pose. The torso band runs from below the chin through the hips. These are standing blockouts; place accessories and action poses around a shared baseline.

| Canvas | Active height | Chibi | Stylized | Realistic |
| --- | ---: | --- | --- | --- |
| 16 × 16 | 14 rows, `y=1…14` | 6 / 4 / 4 | 4 / 5 / 5 | 2 / 5 / 7 |
| 32 × 32 | 28 rows, `y=2…29` | 12 / 8 / 8 | 7 / 10 / 11 | 4 / 10 / 14 |
| 64 × 64 | 56 rows, `y=4…59` | 24 / 16 / 16 | 14 / 20 / 22 | 8 / 20 / 28 |

At 16 px, the realistic head leaves room for facing and a light patch; let the body carry the expression. At 32 px, a single dark pixel can read as the near eye in profile or three-quarter view. For two visible eyes, leave at least 1 face pixel between them and check at 1×; use a shared brow or face plane if separate dots look noisy. At 64 px, let a small shadow under a brow or jaw show angle before adding a second eye shade or highlight.

- **Hands:** Use a mitten cluster and reserve a thumb notch for a grasp when it reads. At 16 px, a 2 × 2 hand differentiated by value often suffices. Keep the held prop's axis clear of the forearm so the grip is readable.
- **Feet:** Give each turned boot a toe projection of 1 px where space permits. Ground the intended planted foot on the common baseline; stagger the visible lengths or leave a gap to separate overlapping legs.
- **Costume:** Pick one large clothing shape and one signature detail. Separate overlapping garment masses by value. Turn repeated buttons, seams, and trim into a larger patch if they only read when zoomed.

## Try a 32 × 32 rain courier

Fill `y=2…8` with a 7-row hooded head, `y=9…18` with the torso, and `y=19…29` with legs and boots. Make the hood opening point right and put a 1 px air gap between the forward wrist and waist where they separate. Read the silhouette first; then add a 4 × 5 satchel at the hip in a value distinct from the coat. If the satchel disappears, adjust its value before drawing buckles. Keep the boot soles at `y=29` in the neutral pose.

## Verify in Dottery

Use `dottery_render_views` for `silhouette`, `color`, and `mirrored` at 1× before inspecting a larger scale. Use sprite-space `dottery_get_bounding_box` for the visible height and `dottery_get_region_text` at the boot row or face for precise placements. Check `dottery_render_in_context` on a sample close to the intended ground, such as `grass` or `stone`, and on `dark`. The face, prop, and distinct costume mass should remain readable at their intended contrast. Use the `readability` category of `dottery_critique_sprite` as a second look, then judge the pose and feature intent yourself.

Related: [[pixel-fundamentals]], [[color]], [[animation]], [[AI_PLAYBOOK]], [[MCP_TOOLS]].
