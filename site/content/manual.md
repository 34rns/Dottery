# Manual editing

Dottery works on an integer grid. Zooming changes the view, so the exported sprite keeps its original dimensions and pixels. Start with the [sample project](getting-started.md) to try the tools on artwork you can freely edit.

## Draw and organize pixels

- Select an artwork layer in the inspector and the frame you want on the timeline. The Pencil and Eraser edit that cel. The bucket fills a contiguous color area.
- Use line, rectangle, and ellipse tools for shapes. A selection limits where drawing can land. Use Move to preview a selection before committing it.
- Use the palette swatches to pick colors or build a ramp. In indexed mode, palette entry changes affect every pixel using that index; index 0 is transparent.

## Use a tileset

Select the sample's Lantern Trail sprite, then choose its tilemap layer. Pick a tile in Tileset tools and use Tile stamp to place it. A transformed placement changes that cell's appearance; editing a shared tile changes each placement using it.

## Save and export

Save a native `.dottery` file for editable cels, tiles, references, and project settings. Use [artwork export and sprite sheets](../../docs/SHEET_MAKER.md) for game files. A single Undo reverses one committed stroke or batch. The [keyboard reference](../../docs/SHORTCUTS.md) lists tool and navigation bindings.
