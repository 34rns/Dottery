# Dottery

A local pixel art editor designed for both manual editing and AI control through MCP. Both interfaces will edit the same live document with precise integer pixels and undoable commands.

**Status: P6 complete, with 559 passing tests. Core provides typed models/snapshots, raster tools, selection-aware drawing, symmetry/wrapping, exact and Rotsprite transforms, color math, palettes and exchange formats, indexed conversion/quantization/dithering, copy adjustments, 15 serializable commands, atomic patches, and bounded undo/redo. The web app displays Dottery; editor input, daemon, and MCP behavior remain planned.**

The implementation will proceed through the included [prompt pack](docs/PROMPT_PACK.md), one prompt at a time. Each prompt must finish and be verified before the project owner authorizes the next.

Dottery was originally called PixelForge. The original prompt pack and historical verification records retain that working name; [D-019](docs/DECISIONS.md#d-019-dottery-project-name) maps its package and future CLI/file-format names to Dottery.

- [Project brief and planned features](docs/PROJECT_BRIEF.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Task checklist](docs/TASKS.md)
- [Current handoff](docs/HANDOFF.md)
- [Recorded decisions](docs/DECISIONS.md)
- [Agent instructions](AGENTS.md)

To run the scaffold (verified with Node.js 26.12.1):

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
```

The four headless packages export a version constant and build ESM/declaration files. Core also exports the model/snapshot API; raster, commands/history, selection, symmetry, transform, color, palette, and image APIs have local barrels under `src/`. See [architecture](docs/ARCHITECTURE.md) for coordinates, sampling, JSON commands, locks, replay, and memory limits. Palette PNG supports bounded noninterlaced 8-bit strips; GPL/JASC are RGB-only. The React/Vite app is deliberately minimal; the pixel editor is developed in later prompts. Core has no DOM libraries or ambient Node globals in its production TypeScript configuration. Large-document performance and peak staging memory remain unmeasured.

Licensing is provisional: [LICENSE](LICENSE) is an explicitly non-operative MIT-intent placeholder under D-009. All packages remain private and no release is claimed. Final license text and attribution are planned for P23.
