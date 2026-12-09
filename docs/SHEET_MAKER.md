---
name: dottery-sprite-sheet-maker
description: Sprite Sheet Maker layouts, engine import settings, and sidecar schemas
tags: [dottery, sprite-sheets, export, animation]
updated: 2026-12-09
---
# Sprite Sheet Maker

Use the current animation or supply individual frame images in playback order. Supplied images retain their natural dimensions and bytes in a temporary RGBA sprite. Frames share a top-left origin and a canvas as wide and tall as the largest input extents; smaller images have transparent space on the right or bottom. Their default duration is 100 ms. The current document is unchanged. Export uses the artwork composite, so guide layers and reference overlays are excluded.

- **Row** places frames left to right. **Grid** wraps at the chosen column count (default 4). **Packed** chooses a compact grid based on the aspect of the uniform frame cells. Grid and Packed can have empty slots in the last row. All three preserve frame order and registration.
- **Scale** replicates pixels by an integer factor. **Padding** adds that many transparent output pixels to each side of each cell; two neighboring art regions have twice that gap. The preview is the exported PNG, with frame-region outlines shown separately.
- **Per tag** produces one sheet per tag in tag order. Each sheet bakes one cycle in playback order, including reverse playback and the return leg of ping-pong animations. Overlapping tags each get their own copy of shared frames. Untagged frames are included in a whole-animation sheet; if there are no tags, Per tag also produces a whole-animation sheet.
- Supplied frames are limited to 2048 pixels per side. Output sheets are limited to 16,384 pixels per side, with at most 128 sheets and 4096 frame entries across them. A source sprite may have up to 4096 tags. Aligned/prepared frame pixels and final atlas pixels each have a separate aggregate 64 MiB RGBA limit; the atlas limit includes empty cells. Download files have an aggregate 128 MiB limit.

Each sheet has one PNG and, depending on the preset, a sidecar. File stems use safe lowercase ASCII names derived from the sprite and tag, with numeric suffixes for collisions. Coordinates are measured from the top left of the PNG. Rectangles identify the scaled frame canvas, excluding the extra export padding.

## PNG

The plain preset writes only the RGBA PNG. Slice it in the destination using the frame size and padding from the maker.

## Godot

Import the PNG as a texture. Make a `SpriteFrames` resource for an `AnimatedSprite2D`, set the node's texture filter to **Nearest**, and add one `AtlasTexture` per JSON frame with the PNG as `atlas` and its pixel rectangle as `region`. At 10 FPS in `SpriteFrames`, set each frame's relative duration to `durationMs / 100` to reproduce its timing. `AtlasTexture.filter_clip` can prevent sampling adjacent pixels.

The `.godot.json` file is Dottery metadata for manual setup or a custom importer. It is not a native Godot resource. In a whole-animation sheet, use each tag's inclusive range and direction; if there are no tags, use all frames in order. `pingpong` traverses the range forward then backward without duplicating endpoints. A per-tag file's range already covers the baked sequence, so its direction is `forward`. `repeat` is total cycles (`0` means forever); to match a finite count greater than one, count loops in game code.

Strict JSON shape (no extra fields):

```ts
type Size = { width: number; height: number };
type Rect = Size & { x: number; y: number };
type GodotSidecar = {
  version: 1;
  image: string;
  size: Size;
  frames: (Rect & { durationMs: number })[];
  tags: {
    name: string;
    from: number;
    to: number;
    direction: "forward" | "reverse" | "pingpong";
    repeat: number;
  }[];
};
```

Widths, heights and durations are positive integers. Coordinates, indices and repeat counts are nonnegative integers. Each `image` names the companion PNG; `size` matches its dimensions and each rectangle lies within it. `frames` is nonempty, and every tag range satisfies `from <= to < frames.length`.

## Unity

Import the PNG as **Sprite (2D and UI)** with **Sprite Mode: Multiple**, **Filter Mode: Point (no filter)** and **Compression: None**. Set **Max Size** high enough to keep the PNG at its exported dimensions. In **Sprite Editor → Slice → Grid By Cell Size**, enter the sidecar's **Pixel Size**, **Offset**, **Padding**, and use the center pivot. Keep the sprites for the listed rectangles only. If an empty frame was skipped, create its sprite rectangle manually. For a bottom-left pixel rectangle, use `size.height - y - height` as its Y coordinate.

The `.unity.json` file describes the settings to apply in the editor. It does not modify Unity's importer or create a `.meta` file.

```ts
type Pair = { x: number; y: number };
type UnitySidecar = {
  version: 1;
  image: string;
  size: Size;
  textureType: "Sprite (2D and UI)";
  spriteMode: "Multiple";
  filterMode: "Point (no filter)";
  compression: "None";
  pivot: { x: 0.5; y: 0.5 };
  slice: { pixelSize: Pair; offset: Pair; padding: Pair };
  frames: Rect[];
};
```

This is a strict JSON object with the same size and frame rules as the Godot sidecar. `pixelSize` contains positive integer content dimensions; `offset` and `padding` contain nonnegative integers. `offset` is the chosen maker padding and `slice.padding` is twice that amount, per axis.

## Phaser

Keep the PNG and `.phaser.json` together. Load them using Phaser 3's Multi Atlas loader, for example:

```js
this.load.multiatlas("hero", "assets/hero.phaser.json", "assets/");
```

Use the listed `filename` values as atlas frame keys (for example, `frame-0000.png`); these are keys, not separate images. Create animations from those keys in array order. Use `pixelArt: true` in your game config for nearest sampling. Each per-tag sheet is its own atlas and needs its own key.

```ts
type AtlasSize = { w: number; h: number };
type AtlasRect = AtlasSize & { x: number; y: number };
type PhaserMultiAtlas = {
  textures: [{
    image: string;
    format: "RGBA8888";
    size: AtlasSize;
    scale: 1;
    frames: {
      filename: string;
      frame: AtlasRect;
      rotated: false;
      trimmed: false;
      spriteSourceSize: AtlasRect;
      sourceSize: AtlasSize;
    }[];
  }];
};
```

The emitted shape has one texture per file and no extra fields. Dimensions are positive integers and coordinates are nonnegative integers. `spriteSourceSize` starts at `(0, 0)`; it and `sourceSize` match the frame's scaled content dimensions. `scale` is `1` because scaling is already baked into the PNG. Frame keys are zero-based, sequential four-digit names. The atlas supplies geometry and order; set playback timing in Phaser.

## GameMaker

For **Row**, import `<name>_stripN.png` as a horizontal sprite strip, where `N` is the number of equal-sized images. The cell sizes in the `.gamemaker.txt` note include transparent padding. Use a consistent sprite origin and set the playback speed in GameMaker.

For **Grid** or **Packed**, use the note's top-left content rectangles to slice manually in the Image Editor, or crop the PNG to individual images before importing. Add frames in the listed order and skip unused grid slots. The note lists exact durations in milliseconds for reference. This preset does not generate a GameMaker project resource.

Related: [[EXTENSION_PROMPT_PACK]], [[TESTING]].
