# Dottery

A local pixel art editor designed for both manual editing and AI control through MCP. Both interfaces edit the same live document with precise integer pixels and undoable commands.

**Status: P1–P18 are published. P19 implements exact text vision, capped labeled previews, measurements, diffs, filmstrips and revision summaries; recorded checks pass and publication is pending. See the handoff for current acceptance/publication status.**

The implementation follows the included [prompt pack](docs/PROMPT_PACK.md). The owner has authorized P19–P24 in order, with verification, review and publication after each prompt.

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

For shared editing, run `pnpm daemon` in another terminal before opening the editor. It listens on `http://127.0.0.1:7433`; the editor offers existing projects, a new shared project, or Work offline. To open a specific shared project use `?daemon=http%3A%2F%2F127.0.0.1%3A7433&project=<id>`. Initial unavailable default daemon starts standalone; connection loss in a shared project pauses edits until resync. Confirmed AI edits and revision appear in the status bar. Native downloads still work in either mode; periodic browser recovery applies to standalone mode.

`pnpm --filter @dottery/daemon start --port 7434 --origin http://127.0.0.1:5173` configures an already built daemon; supported flags are `--host`, `--port`, `--config`, and repeated `--origin`. Only loopback hosts and exact configured loopback browser origins are accepted. Non-browser clients use the random Bearer token in the platform configuration's `dottery/daemon.json`; never put it in a URL or publish it. HTTP APIs list/create/open/save/snapshot/command/undo/redo/export projects; native Open/Save use explicit local paths through the API. The browser keeps its download Save workflow. See [protocol and limits](docs/ARCHITECTURE.md#p17-daemon-and-live-sync).

After `pnpm build`, clients launch `node /path/to/Dottery/packages/mcp/dist/main.js --name pixel-agent` while the daemon runs separately. MCP reads its existing auth file; `--daemon-url` and `--config` select nondefault settings. [MCP tools and client setup](docs/MCP_TOOLS.md) documents the42-tool contract, exact coordinates/colors/vision, batching/output caps and Claude Desktop/Claude Code/OpenCode V2 snippets. SDK1.x uses classic MCP; OpenCode's snippet sets `protocol: legacy`. Isolated installed Codex calls and OpenCode connection/discovery were verified against the repaired P19 candidate; direct OpenCode tool execution remains unverified. See [testing](docs/TESTING.md). No client configuration is installed automatically.

```sh
pnpm test
pnpm lint
pnpm typecheck
pnpm build
pnpm --filter @dottery/web test:e2e
```

The four headless packages export a version constant and build ESM/declaration files. Core exports the model/snapshot API plus public `@dottery/core/{commands,raster,formats,selection,symmetry,transform,color,palette,compositor,timeline,tilemap,vision}` subpaths; image and structure retain local barrels under `src/`. Use commands for all live document edits; structure helpers are internal stage mutators. See [architecture](docs/ARCHITECTURE.md) for coordinates, sampling, locks, replay, caching and resource limits. Indexed merge/flatten can lose palette colors; merge bakes its pair in isolation. Palette PNG supports bounded noninterlaced 8-bit strips; GPL/JASC are RGB-only. Core production excludes DOM/Node ambient types, tests and test helpers. See [testing](docs/TESTING.md) for measured fixtures; aggregate peak process memory remains unmeasured.

Canvas navigation uses Pan, Space/middle drag, trackpad pan and wheel/pinch zoom. With canvas focus, arrows pan, +/- zoom, 0 fits, and Ctrl+Alt+0 selects actual size; 1–9 choose palette entries. See [shortcuts and recovery](docs/SHORTCUTS.md) for remapping and focus rules. Choose Pencil, Eraser, Line, Rectangle, Ellipse, Fill, Color picker or Gradient in the tool strip. Drag previews are isolated until release; Escape cancels. Left/right use primary/secondary colors; Alt-click temporarily picks the visible committed color. Shift constrains lines and squares/circles; Ctrl centers shapes. Drawing settings provide brush size/shape, pixel-perfect corners, optional pressure size, filled shapes and exact RGBA colors (or existing palette colors in indexed documents). Gradient dithers between the two colors across the cel. Undo/Redo buttons and default Ctrl+Z/Ctrl+Shift+Z/Ctrl+Y support one entry per gesture; shortcuts leave form controls and links alone. Use File → Save as .dottery to keep a full project download. Browser recovery periodically saves committed edits and offers Restore/Discard after reload; a general native-project Open dialog remains planned.

Pixel cells use uniform whole device pixels; exact canvas placement supports rational display scales with denominator at most 64. Unusual unsupported scaling or an undersized viewport shows a recoverable error. Browser tests use local Playwright Chromium; install it once with `pnpm --filter @dottery/web exec playwright install chromium`. Other browser engines, physical pen/touch/trackpad/display hardware and maximum-size interactive performance remain unverified.

Rectangle/Ellipse select, Lasso and Magic wand create transient masks; Shift adds, Ctrl subtracts and both intersect. Move drags or arrow keys preview selected pixels; release or Enter commits, Escape cancels. The Edit menu provides clipboard actions, flips, rotate 90°, integer scale, Rotsprite and shift/wrap previews, select all/none/invert, crop and trim. System PNG clipboard requires browser permission; Copy retains an internal fallback and Paste internal avoids system access. Internal data preserves mask holes and selected transparent pixels; PNG carries colors/alpha only. Paste as new layer/sprite is undoable. Symmetry and tile controls affect drawing destinations; doubled integer axes permit half-pixel centers. Transform output follows existing fixed-cel clipping, except whole-sprite integer scaling resizes the sprite.

The inspector adds HSV/hex/RGBA color controls, recent choices and ramps; palette import/export and built-in palettes; indexed recoloring and mode conversion; layer groups, thumbnails, reorder, locks, opacity and merge; and sprite size/grid/aspect metadata. Document actions use shared Undo/Redo. Dock left/right, move panels with their header buttons or drag, and resize them with native handles or Size controls. These layout/color-choice settings are transient. Indexed edits affect every shared use; locks still apply. Pixel aspect remains metadata in the square editing view.

The timeline selects layer/frame cells, scrubs, reorders frames by dragging or move buttons, and edits one or a Shift-selected range of durations. Create empty/copied frames, link/unlink cels, reverse the animation, expand ping-pong frames, and author named playback tags with direction/repeat. Tween offset interpolates the selected layer between two key cels, rounding with `floor(value + 0.5)`; existing interior pixels remain intact and empty cells copy the first key. Comma/period step frames and Enter toggles playback outside form controls. Loop off plays one cycle; loop on honors tag repeat (zero is unbounded). Speed, onion settings and the movable 1×/2×/4× preview are transient. Onion ghosts have per-layer exclusions and under/over placement; hover, picking, drawing and preview still use committed pixels. Opening edit dialogs, changing targets and Undo/Redo pause playback. Missing cels require New cel before drawing.

The Tileset panel creates blank tilemaps or deduplicates an image cel into reusable tiles, including exact flips and square rotations. Choose a tile, set flips/rotation, and drag with Tile stamp; right-drag erases. Numeric cell controls support keyboard stamping. Edit a tile pixel using the primary color to update every instance. Tilemaps share a static grid across animation frames. Download Tileset PNG and tilemap JSON/CSV or Tiled JSON together; cell numbers are unsigned Tiled GIDs with transform bits and zero for empty cells. Resize, scale, trim and flatten reject sprites containing tilemap payloads; remove those layers before those operations. Native headless save/load includes tile PNG assets.

File → Import sprite sheet previews a local PNG with a slice overlay. Choose exact cell dimensions/margins/spacing, rows/columns, or alpha-connected auto-detection. Append frames to an explicitly selected image layer or create separate RGBA sprites using the shared palette, with chosen frame durations. Import is one undo step; invalid inputs, Cancel and stale file reads preserve the document. Playback pauses before opening the dialog. Existing sprites stay available in the sprite selector.

File → Export artwork prepares PNG, horizontal/vertical/grid/packed/by-tag sprite sheets with JSON metadata, GIF, APNG or individual PNG image-sequence files. Choose the current frame, all frames or a named tag; tag direction and repeat are honored. Integer scale, trim, transparent padding, background color and `{sprite}_{tag}_{frame}` filename templates apply to the actual prepared-pixel preview. Frame numbers follow export order; unsafe path characters are replaced and duplicate basenames receive suffixes. Single-file exports download immediately; sheets/sequences offer individual download links. Copy PNG copies the previewed prepared image with visible permission errors. Export and Save preserve artwork/history. Background GIF/APNG prepared frames must fit 2048 × 2048; other existing core raster/work limits still apply.

Settings persists versioned, validated preferences in this browser: pixel/guide/checker colors, new-sprite dimensions/mode, recovery interval, central shortcuts and dark/light/system theme. Reset edits the draft; Save applies it, while Cancel preserves existing preferences. Invalid or unavailable storage is reported. Shortcuts support Ctrl (also Command on Mac), Alt, and Shift with letter keys; browser-reserved and duplicate bindings reject. File → New sprite uses those defaults and creates one undoable transparent sprite. Standalone recovery accepts 0 (off) or 10–3600 seconds, default 60, and stores an atomic native file in IndexedDB. Restore starts fresh undo history; errors preserve the last valid file. Browser storage can be cleared or unavailable, so keep native downloads. Daemon config stores authentication only; browser preferences are not written to the user config directory.

After building, export the first sprite from a `.dottery` project:

```sh
node packages/cli/dist/main.js export project.dottery --format sheet --scale 2 --tag walk --out atlas.png
```

Formats are `png`, `sheet`, `gif`, and `apng`. Sheet export writes the image plus adjacent Aseprite JSON; multi-frame PNG writes a sequence directory (or prefixed files when `--out` ends in `.png`). Existing destinations reject, and failed writes attempt cleanup of files created by that invocation. `--help` lists options. The workspace CLI declares the `dottery` executable; npm distribution remains planned for P23.

Import the headless format API through `@dottery/core/formats`: native save/load, general PNG import/export, frame preparation, sheets, slicing, image sequences and animation encoders. Slicing document edits use `ImportSpriteSheet` through the existing command/history barrel. PNG/APNG preserve RGBA; GIF uses binary alpha and may quantize colors and round timing to centiseconds. See [architecture](docs/ARCHITECTURE.md#p8-export-slicing-animation-and-cli) for format contracts and limits.

Licensing is provisional: [LICENSE](LICENSE) is an explicitly non-operative MIT-intent placeholder under D-009. All packages remain private and no release is claimed. Final license text and attribution are planned for P23.
