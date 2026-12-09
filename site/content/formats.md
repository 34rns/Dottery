# File formats

Keep `.dottery` as your editable master. A compatible `.pforge` filename can open if its contents use the native project format; saving converts the name when possible. Aseprite import writes a native copy and preserves the source file.

| Task | Formats |
| --- | --- |
| Open/save editable art | `.dottery` |
| Import pixel artwork | Aseprite `.ase` / `.aseprite` via CLI, PNG sprite sheet slicing in the editor |
| Add a reference | PNG, JPEG, WebP, or GIF (first animated frame) |
| Export single images and animation | PNG, PNG sequence, GIF, APNG |
| Export game assets | PNG sprite sheets with metadata; tile PNG and JSON, CSV or Tiled JSON maps |
| Exchange palettes | PNG, JSON, HEX, GPL, PAL |

See the [Aseprite limitations](../../docs/ASEPRITE.md) before converting existing projects. Use [engine export](../../docs/SHEET_MAKER.md) to choose the right sidecar for Godot, Unity, Phaser, or GameMaker.
