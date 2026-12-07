# Dottery

A local pixel art editor designed for both manual editing and AI control through MCP. Both interfaces will edit the same live document with precise integer pixels and undoable commands.

**Status: P9 is complete and reviewed: editor shell, exact pixel canvas, pan/zoom, guides, rulers and color inspection. Fresh checks pass 1100 unit tests and 19 Chromium browser tests. Core provides models, pixel tools, 40 commands, history, compositing, playback and native/image export. Drawing input, daemon and MCP behavior remain planned.**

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

The four headless packages export a version constant and build ESM/declaration files. Core also exports the model/snapshot API; raster, commands/history, selection, symmetry, transform, color, palette, image, structure, compositor, and timeline APIs have local barrels under `src/`. Use commands for all live document edits; structure helpers are internal stage mutators. See [architecture](docs/ARCHITECTURE.md) for coordinates, sampling, locks, replay, caching and resource limits. Indexed merge/flatten can lose palette colors; merge bakes its pair in isolation. Palette PNG supports bounded noninterlaced 8-bit strips; GPL/JASC are RGB-only. Core production excludes DOM/Node ambient types, tests and test helpers. Large-document performance and peak staging memory remain unmeasured.

Canvas navigation uses the hand tool, Space/middle drag, trackpad pan and wheel/pinch zoom. With canvas focus, arrows pan, +/- zoom, 0 fits, and 1 selects actual size. Drawing and timeline controls are disabled until their assigned prompts. Pixel cells use uniform whole device pixels; exact canvas placement supports rational display scales with denominator at most 64. Unusual unsupported scaling or an undersized viewport shows a recoverable error. Browser tests use local Playwright Chromium; install it once with `pnpm --filter @dottery/web exec playwright install chromium`. Other browser engines and physical input/display hardware remain unverified.

After building, export the first sprite from a `.dottery` project:

```sh
node packages/cli/dist/main.js export project.dottery --format sheet --scale 2 --tag walk --out atlas.png
```

Formats are `png`, `sheet`, `gif`, and `apng`. Sheet export writes the image plus adjacent Aseprite JSON; multi-frame PNG writes a sequence directory (or prefixed files when `--out` ends in `.png`). Existing destinations reject, and failed writes attempt cleanup of files created by that invocation. `--help` lists options. The workspace CLI declares the `dottery` executable; npm distribution remains planned for P23.

Import the headless format API through `@dottery/core/formats`: native save/load, general PNG import/export, frame preparation, sheets, slicing, image sequences and animation encoders. Slicing document edits use `ImportSpriteSheet` through the existing command/history barrel. PNG/APNG preserve RGBA; GIF uses binary alpha and may quantize colors and round timing to centiseconds. See [architecture](docs/ARCHITECTURE.md#p8-export-slicing-animation-and-cli) for format contracts and limits.

Licensing is provisional: [LICENSE](LICENSE) is an explicitly non-operative MIT-intent placeholder under D-009. All packages remain private and no release is claimed. Final license text and attribution are planned for P23.
