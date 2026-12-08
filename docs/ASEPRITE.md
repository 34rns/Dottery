---
name: dottery-aseprite-import
description: Aseprite conversion workflow and supported source data
tags: [dottery, formats, import]
updated: 2026-12-08
---
# Aseprite import

Run `dottery import input.aseprite --out converted.dottery` (also accepts `.ase`). This creates a new native project and refuses to overwrite an existing output. Open the result with `dottery --project converted.dottery`, or use the daemon's existing native Open endpoint. To use a checkout instead of the packaged command, run `node packages/cli/dist/main.js import input.aseprite --out converted.dottery` after building.

## Supported

- 32-bit RGBA, 16-bit grayscale and 8-bit indexed image files. The imported sprite is RGBA, with the final source palette (including modern palette entry names) available for editing. Per-frame palettes are applied while rendering each imported indexed cel, including the transparent index and background-layer exception.
- Image layers and groups, including hierarchy, visibility, editability, and supported opacity and blend metadata. Normal, Multiply, Screen, Overlay, Addition and Subtract map to Dottery blend modes. The compositor uses Dottery's own blend arithmetic.
- Raw and zlib-compressed cels, integer offsets and linked cels. Links share the imported buffer when they have the same cel opacity and active indexed palette; differences are materialized. Cel opacity is baked into alpha using nearest-byte rounding. Hidden RGBA bytes are retained at full opacity.
- Frame durations, with legacy header-speed fallback; forward, reverse and ping-pong tags; tag names, frame bounds and repeat values. Dottery interprets repeat as whole cycles, so finite ping-pong repeat values can play differently from Aseprite.
- Grid sizes/offsets and pixel-aspect metadata. File size is capped at 128 MiB, dimensions at 2,048 px per side, layers/frames/cels at 4,096 each, and raw and converted cel storage at 64 MiB each. Compression, chunk lengths and links must validate before a project is returned.

## Limits

- Rejects Aseprite tilemaps, reference layers, cel z-index overrides, precise/fractional cel bounds, reverse ping-pong tags, and blend modes outside the list above. Export these as a PNG/sprite sheet from Aseprite if the appearance must be preserved.
- ICC/custom gamma, slices/pivots, layer UUIDs, user data and external attachments are not imported. Group isolation and blend rounding can differ from Aseprite, especially in legacy groups. The original source remains untouched.
- Dottery writes native projects and PNG/sheet/GIF/APNG. It does not write binary `.ase`/`.aseprite` files. Sprite-sheet JSON can use Aseprite's layout.

Implementation follows the [Aseprite file specification](https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md). Related: [[ARCHITECTURE]], [[TESTING]], [[KNOWN_ISSUES]].
