<div align="center">
  <img src="branding/logo-pixel-8x.png" width="96" height="96" alt="Dottery pixel D with a mint center dot">
  <h1>Dottery</h1>
  <p><strong>Pixel art, by hand or with AI.</strong></p>
  <a href="https://github.com/34rns/Dottery/actions/workflows/ci.yml"><img alt="Main branch CI" src="https://github.com/34rns/Dottery/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-377d87"></a>
  <a href="docs/MCP_TOOLS.md"><img alt="MCP stdio server" src="https://img.shields.io/badge/MCP-stdio-377d87"></a>
  <a href="CONTRIBUTING.md"><img alt="Pull requests welcome" src="https://img.shields.io/badge/PRs-welcome-377d87"></a>
  <a href="https://github.com/34rns/Dottery/commits/main/"><img alt="Last commit to main" src="https://img.shields.io/github/last-commit/34rns/Dottery/main"></a>
  <p><a href="https://34rns.github.io/Dottery/app/"><strong>Try in your browser</strong></a> · <a href="https://github.com/34rns/Dottery/releases/latest"><strong>Download Dottery</strong></a> · <a href="https://34rns.github.io/Dottery/">Read the docs</a></p>
</div>

![Dottery's Watch panel shows an MCP assistant drawing a stroke on Tern's sprite](docs/media/ai-draws-live.gif)

## What is Dottery?

Dottery is a local-first, open-source pixel art editor and sprite sheet maker. Draw in the browser, or connect an AI client through the Model Context Protocol (MCP) to work on the same project. Both paths edit the same integer pixel grid and use the same Undo history. Watch AI edits as they happen, or require approval for proposed changes.

The [Lantern Trail demo](examples/demo-hero/) is a small forest scene with an editable tileset, an original reference study, and a character with Idle and Walk animations.

## Editor at a glance

| Drawing and layers | Animation timeline | Sprite sheets |
| --- | --- | --- |
| ![Integer-zoom canvas with Lantern Trail and its layers](docs/media/editor-overview.png) | ![A character pose with Idle and Walk tags on the timeline](docs/media/timeline-animation.png) | ![Phaser preview showing ten poses arranged in a grid](docs/media/spritesheet-export.png) |
| Paint exact pixels, organize guides and layers, and undo a stroke in one step. | Edit cels, tags, durations, and onion skins; play at native size. | Lay out frames in rows, grids, or packed sheets; export engine-specific metadata. |

| Tilemaps | Palette tools | Reference images |
| --- | --- | --- |
| ![Forest tilemap with grass, path, stone, and water swatches](docs/media/tilemap.png) | ![Lantern Trail swatches and indexed color controls](docs/media/palette-tools.png) | ![Tern beside its original color study](docs/media/reference-layer.png) |
| Stamp, flip, or replace shared tiles in a scene. | Build ramps and palettes in RGBA or indexed mode. | Keep a study beside the canvas or create a [trace guide](docs/media/reference-trace.png) that stays out of exports. |

| Watch mode | Headless mode | Beginner mode |
| --- | --- | --- |
| ![An assistant cursor and its activity entry in Watch](docs/media/ai-watch-mode.png) | Run the same daemon and MCP tools without a browser. See [Headless / CI](#headless--ci). | ![Beginner wizard with the six-frame Walk starter selected](docs/media/beginner-wizard.png) |
| Follow edits, review checkpoints, and stop or limit AI writes. | Generate assets with JSON scripts and exact exports. | Start with a smaller toolset, an optional tour, and editable animation starters. |

## Quick start

With Node.js 26.12.1 installed, download `dottery-0.1.0.tgz` from the [GitHub release](https://github.com/34rns/Dottery/releases/latest). In the download directory, run:

```sh
npx --yes --package=./dottery-0.1.0.tgz -- dottery serve --watch --sample
```

To build from source instead, use Git and pnpm 12.26.0:

```sh
git clone https://github.com/34rns/Dottery.git && cd Dottery
pnpm install --frozen-lockfile --ignore-scripts && pnpm pack:local
npx --yes --package=./dottery-0.1.0.tgz -- dottery serve --watch --sample
```

The third command opens the bundled Courier Crossing sample and keeps the local daemon running. Ctrl+C stops it. To open Lantern Trail instead, replace `--sample` with `--project examples/demo-hero/demo.dottery` from this checkout. Add `--no-open` to print the editor URL. You can also download the `dottery-local` artifact from a [successful CI run](https://github.com/34rns/Dottery/actions/workflows/ci.yml) and run its tarball with the same `npx --package` form. Bare `npx dottery` requires a published npm version.

## Use manually

1. Choose **File → New sprite** or **Open project**. Use **Help** to switch between Beginner and Pro mode.
2. Draw on an image layer. The inspector holds palette tools, layers, and tilemaps. The timeline holds frames, tags, and playback.
3. Use **File → Save as .dottery** for a complete editable project, or **Export artwork** for a PNG, sprite sheet, GIF, APNG, or image sequence. Save shared projects explicitly before closing the daemon.

### Start from a reference image

Drag a PNG, JPEG, WebP, or GIF onto the canvas, or paste a PNG from the system clipboard. If a daemon Inbox folder is configured, put the file there and adopt it from **File → Inbox**. An MCP client can also use `dottery_add_reference` with a PNG/JPEG/WebP/GIF upload or an approved file path. Animated references use the first frame.

Put the reference **Beside** the canvas, lower its opacity, or choose **Trace guide** in Reference assist. Build your editable artwork on a separate layer. Export excludes references and guides; native Save keeps them. See the [reference workflow and API](docs/MCP_TOOLS.md#references-and-inbox).

## Use with AI (MCP)

Start Dottery with a shared project open. From the checkout, all five workspaces are built by `pnpm pack:local`. Replace `/absolute/path/to/Dottery` in the JSON below with your checkout path. Use forward slashes in Windows JSON paths, or the absolute Node executable if `node` is outside the client's PATH. Match the daemon's `--daemon-url` and `--config` if you chose nondefault settings. Keep the token in its config file.

For a tarball installed with npm instead of a checkout, point Node at the installed `node_modules/dottery/dist/bin/dottery.mjs` and insert `mcp` after that path. The [full MCP contract](docs/MCP_TOOLS.md) lists the tool schemas and example calls.

### Claude Desktop

Merge into `claude_desktop_config.json` from [Developer Settings](https://modelcontextprotocol.io/docs/develop/connect-local-servers), then quit and reopen the client.

```json
{
  "mcpServers": {
    "dottery": {
      "command": "node",
      "args": ["/absolute/path/to/Dottery/packages/mcp/dist/main.js", "--name", "claude-desktop"]
    }
  }
}
```

### Claude Code

Save as project-local `.mcp.json`. Review the project's connection request and inspect `/mcp`; see [Claude Code's MCP guide](https://code.claude.com/docs/en/mcp).

```json
{
  "mcpServers": {
    "dottery": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/Dottery/packages/mcp/dist/main.js", "--name", "claude-code"]
    }
  }
}
```

### OpenCode V2

Merge into project `opencode.jsonc`. Check **MCPS** with `/mcps`. The `legacy` setting selects the classic MCP handshake; see [OpenCode's MCP guide](https://opencode.ai/docs/mcp-servers).

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "dottery": {
        "type": "local",
        "command": ["node", "/absolute/path/to/Dottery/packages/mcp/dist/main.js", "--name", "opencode"],
        "protocol": "legacy"
      }
    }
  }
}
```

Ask the assistant to list shared projects, inspect a sprite, and draw on an explicit layer and frame. The [AI playbook](docs/AI_PLAYBOOK.md) covers brief writing, review pins, pixel-exact inspections, proposals, and the final art quality check.

## Headless / CI

Use `serve --headless` in place of `serve --watch` for the same daemon and MCP tools without the browser. For a detached export from the checkout after packing:

```sh
npx --yes --package=./dottery-0.1.0.tgz -- dottery render examples/demo-hero/demo.dottery --sprite hero --frame 0 --scale 4 --out lantern-preview.png
```

Use `dottery run` with the [example script](docs/examples/make-assets.json) to repeat edits and exports. The [CI example](docs/examples/dottery-assets.yml) installs a local tarball and collects generated files. The [CLI reference](docs/MCP_TOOLS.md#headless-vs-watch) also covers reference intake, audit replay, and making-of reports.

## Formats and engine export

| Format | Support |
| --- | --- |
| `.dottery` | Open and save complete editable projects. Compatible native ZIPs with a `.pforge` extension also open. |
| `.ase` / `.aseprite` | Import supported artwork via CLI. See [Aseprite import limits](docs/ASEPRITE.md) before converting a project. |
| PNG, JPEG, WebP, GIF | Add as references; PNG also supports artwork sheet slicing. |
| PNG, PNG sequence, GIF, APNG | Export artwork and animations without references or guide layers. |
| Sprite sheets | Export PNG with frame metadata, layouts, padding and integer scale. |
| Tilemaps and palettes | Export tile PNG, JSON, CSV and Tiled JSON; palettes in PNG, JSON, HEX, GPL and PAL. |

[Sprite Sheet Maker presets](docs/SHEET_MAKER.md) cover Godot, Unity, Phaser, GameMaker, and plain PNG.

## Other pixel editors

| Editor | Documented focus |
| --- | --- |
| Dottery | A local browser editor with shared, undoable MCP edits, reference studies, animation, and headless export. |
| [Aseprite](https://www.aseprite.org/docs/) | Sprite editing, animation, tilemaps, scripting, and a CLI. Dottery can import supported Aseprite files. |
| [Piskel](https://www.piskelapp.com/) | Browser-based sprite editing with live animation preview, GIF and sprite sheet export, and an offline edition. |

If you're looking for an Aseprite alternative, compare the formats and workflows you need. Use the import notes to check any projects you plan to move.

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `B` / `E` / `G` / `I` | Pencil / Eraser / Fill / Color picker |
| `M` / `L` / `T` | Rectangle select / Line / Tile stamp |
| `0` / `+` / `−` | Fit / Zoom in / Zoom out |
| `,` / `.` / `Enter` | Previous frame / Next frame / Play or pause |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / Redo |
| `Ctrl+S` / `Ctrl+E` | Save / Export |

Tool and navigation shortcuts apply when the canvas has focus. See the [full shortcuts list](docs/SHORTCUTS.md) for remapping and context-specific keys.

## FAQ

**Does Dottery upload my art?** Dottery itself stores projects locally and connects its editor and MCP bridge over loopback. An external AI client receives the tool results you ask it to read and may send data to its own model provider.

**Is it free?** Dottery is MIT licensed. An optional third-party AI client can have separate fees.

**Can I work offline?** Yes, after installing the runtime dependencies. Manual editing, saving, and headless export run locally. Any network access required by your AI client is separate.

## Project

- **Roadmap:** [tasks and open gaps](docs/TASKS.md#backlog), [tested capabilities](docs/CAPABILITY_MATRIX.md), and [current verification](docs/HANDOFF.md).
- **Contributing:** [build, test, and submit a change](CONTRIBUTING.md).
- **Support and security:** Find help in [SUPPORT.md](SUPPORT.md) and use the private reporting path in [SECURITY.md](SECURITY.md).
- **Changelog:** [Changes by version](CHANGELOG.md).
- **Docs site and browser demo:** [Build and preview locally](site/README.md).
- **Brand and screenshots:** [Browse the media gallery](docs/media/README.md) or download the complete kit from the [release](https://github.com/34rns/Dottery/releases/latest).
- **License and credits:** [MIT](LICENSE). Thanks to the Dottery contributors. See [example artwork licenses](examples/LICENSES.md), [brand assets](docs/BRAND.md), and [capture credits](docs/media/README.md).
