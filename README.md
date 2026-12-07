# Dottery

A local pixel art editor designed for both manual editing and AI control through MCP. Both interfaces will edit the same live document with precise integer pixels and undoable commands.

**Status: P13 timeline and animation are complete, reviewed and repaired. The editor provides manual drawing, selection/clipboard/transforms, symmetry/tiled drawing, inspector panels, frame/cel/tag editing, playback, onion skins and a floating pixel-accurate preview through shared command-backed history. Core provides models, pixel tools, 42 commands, history, compositing, playback and native/image export. File dialogs, daemon and MCP behavior remain planned.**

The implementation will proceed through the included [prompt pack](docs/PROMPT_PACK.md), one prompt at a time. Each prompt must finish and be verified before the project owner authorizes the next.

Dottery was originally called PixelForge. The original prompt pack and historical verification records retain that working name; [D-019](docs/DECISIONS.md#d-019-dottery-project-name) maps its package and future CLI/file-format names to Dottery.

- [Project brief and planned features](docs/PROJECT_BRIEF.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Task checklist](docs/TASKS.md)
- [Current handoff](docs/HANDOFF.md)
- [Recorded decisions](docs/DECISIONS.md)
- [Agent instructions](AGENTS.md)

To run the editor (verified with Node.js 26.12.1):

```sh
npm install --global pnpm@12.26.0 --allow-scripts=pnpm
pnpm install --frozen-lockfile
pnpm dev
```

The development page runs at `http://127.0.0.1:5173`. The install flag allows only pnpm's own setup scripts when npm blocks lifecycle scripts. The repository pins its package manager and direct dependencies; see [conventions](docs/CONVENTIONS.md) for all scripts and tooling details.

```sh
pnpm test
pnpm lint
pnpm typecheck
pnpm build
pnpm --filter @dottery/web test:e2e
```

The four headless packages export a version constant and build ESM/declaration files. Core exports the model/snapshot API plus public `@dottery/core/{commands,raster,formats,selection,symmetry,transform,color,palette,compositor,timeline}` subpaths; image and structure retain local barrels under `src/`. Use commands for all live document edits; structure helpers are internal stage mutators. See [architecture](docs/ARCHITECTURE.md) for coordinates, sampling, locks, replay, caching and resource limits. Indexed merge/flatten can lose palette colors; merge bakes its pair in isolation. Palette PNG supports bounded noninterlaced 8-bit strips; GPL/JASC are RGB-only. Core production excludes DOM/Node ambient types, tests and test helpers. Large-document performance and peak staging memory remain unmeasured.

Canvas navigation uses Pan, Space/middle drag, trackpad pan and wheel/pinch zoom. With canvas focus, arrows pan, +/- zoom, 0 fits, and 1 selects actual size. Choose Pencil, Eraser, Line, Rectangle, Ellipse, Fill, Color picker or Gradient in the tool strip. Drag previews are isolated until release; Escape cancels. Left/right use primary/secondary colors; Alt-click temporarily picks the visible committed color. Shift constrains lines and squares/circles; Ctrl centers shapes. Drawing settings provide brush size/shape, pixel-perfect corners, optional pressure size, filled shapes and exact RGBA colors (or existing palette colors in indexed documents). Gradient dithers between the two colors across the cel. Undo/Redo buttons and Ctrl+Z/Ctrl+Shift+Z/Ctrl+Y support one entry per gesture; shortcuts leave text fields alone. The local sample is editable in memory; saving and autosave arrive in later prompts, so reload discards edits.

Pixel cells use uniform whole device pixels; exact canvas placement supports rational display scales with denominator at most 64. Unusual unsupported scaling or an undersized viewport shows a recoverable error. Browser tests use local Playwright Chromium; install it once with `pnpm --filter @dottery/web exec playwright install chromium`. Other browser engines, physical pen/touch/trackpad/display hardware and maximum-size interactive performance remain unverified.

Rectangle/Ellipse select, Lasso and Magic wand create transient masks; Shift adds, Ctrl subtracts and both intersect. Move drags or arrow keys preview selected pixels; release or Enter commits, Escape cancels. The Edit menu provides clipboard actions, flips, rotate 90°, integer scale, Rotsprite and shift/wrap previews, select all/none/invert, crop and trim. System PNG clipboard requires browser permission; Copy retains an internal fallback and Paste internal avoids system access. Internal data preserves mask holes and selected transparent pixels; PNG carries colors/alpha only. Paste as new layer/sprite is undoable. Symmetry and tile controls affect drawing destinations; doubled integer axes permit half-pixel centers. Transform output follows existing fixed-cel clipping, except whole-sprite integer scaling resizes the sprite. Saving remains future work.

The inspector adds HSV/hex/RGBA color controls, recent choices and ramps; palette import/export and built-in palettes; indexed recoloring and mode conversion; layer groups, thumbnails, reorder, locks, opacity and merge; and sprite size/grid/aspect metadata. Document actions use shared Undo/Redo. Dock left/right, move panels with their header buttons or drag, and resize them with native handles or Size controls. These layout/color-choice settings are transient. Indexed edits affect every shared use; locks still apply. Pixel aspect remains metadata in the square editing view.

The timeline selects layer/frame cells, scrubs, reorders frames by dragging or move buttons, and edits one or a Shift-selected range of durations. Create empty/copied frames, link/unlink cels, reverse the animation, expand ping-pong frames, and author named playback tags with direction/repeat. Tween offset interpolates the selected layer between two key cels, rounding with `floor(value + 0.5)`; existing interior pixels remain intact and empty cells copy the first key. Comma/period step frames and Enter toggles playback outside form controls. Loop off plays one cycle; loop on honors tag repeat (zero is unbounded). Speed, onion settings and the movable 1×/2×/4× preview are transient. Onion ghosts have per-layer exclusions and under/over placement; hover, picking, drawing and preview still use committed pixels. Opening edit dialogs, changing targets and Undo/Redo pause playback. Missing cels require New cel before drawing.

After building, export the first sprite from a `.dottery` project:

```sh
node packages/cli/dist/main.js export project.dottery --format sheet --scale 2 --tag walk --out atlas.png
```

Formats are `png`, `sheet`, `gif`, and `apng`. Sheet export writes the image plus adjacent Aseprite JSON; multi-frame PNG writes a sequence directory (or prefixed files when `--out` ends in `.png`). Existing destinations reject, and failed writes attempt cleanup of files created by that invocation. `--help` lists options. The workspace CLI declares the `dottery` executable; npm distribution remains planned for P23.

Import the headless format API through `@dottery/core/formats`: native save/load, general PNG import/export, frame preparation, sheets, slicing, image sequences and animation encoders. Slicing document edits use `ImportSpriteSheet` through the existing command/history barrel. PNG/APNG preserve RGBA; GIF uses binary alpha and may quantize colors and round timing to centiseconds. See [architecture](docs/ARCHITECTURE.md#p8-export-slicing-animation-and-cli) for format contracts and limits.

Licensing is provisional: [LICENSE](LICENSE) is an explicitly non-operative MIT-intent placeholder under D-009. All packages remain private and no release is claimed. Final license text and attribution are planned for P23.
