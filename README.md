# Dottery

Dottery is a local pixel-art editor. Draw by hand in your browser, or connect an MCP client and edit the same project together. Pixel edits use integer coordinates, and a stroke or batch takes one Undo step.

![The four-frame courier walk at 6×](samples/courier-walk.gif)

Try the [Courier Crossing sample](samples/courier.dottery): a character, a walk loop and four editable courtyard tiles.

## Install

Use Node.js 26.12.1 to match CI. Download and extract the `dottery-local` artifact from a [successful CI run](https://github.com/34rns/Dottery/actions/workflows/ci.yml), or build the same npm tarball from a checkout:

```sh
npm install --global pnpm@12.26.0 --allow-scripts=pnpm
pnpm install --frozen-lockfile --ignore-scripts
pnpm pack:local
```

Run directly from the tarball:

```sh
npx --yes --package=./dottery-0.1.0.tgz -- dottery
```

On a desktop, this starts the daemon on `127.0.0.1:7433`, serves the built editor on another loopback port and opens your browser. Add `--sample` to open Courier Crossing, `--project PATH` to open a saved `.dottery` project, or `--no-open` to print the URL only. Keep the terminal running; Ctrl+C stops the listeners. `--daemon-port` and `--config` override the daemon port and auth-file path. The tarball works without pnpm at runtime. Dottery is not currently published on the npm registry, so bare `npx dottery` cannot resolve the package.

For development, use `pnpm dev` and, for shared editing, `pnpm daemon` in a separate terminal. The development editor runs on `127.0.0.1:5173`.

## Headless vs Watch

| Mode | Installed command | What runs |
| --- | --- | --- |
| Headless | `dottery serve --headless` | Loopback daemon and Inbox, without the web editor. Use it for CI, scripting and MCP. |
| Watch | `dottery serve --watch` | The same daemon and MCP features plus the browser editor and live AI playback. Use `--no-open` to print the editor URL without opening it. |

`dottery run script.json` runs an atomic batch on a local project and writes explicit exports. A `.ts` script can default-export the same schema. Use `--live PROJECT_ID` to edit a project loaded in either mode. `dottery render`, `dottery sheet` and `dottery gif` export an existing project on disk. See the [script example](docs/examples/make-assets.json), [CI workflow example](docs/examples/dottery-assets.yml), and [CLI syntax](docs/MCP_TOOLS.md#headless-vs-watch).

## Use manually

1. Choose **New shared project** or **Work offline** when the editor opens. Use **File → New sprite** to create a transparent sprite.
2. Draw with pencil, shapes, fill, dither or selection tools. The inspector manages layers, palettes and tilemaps; the timeline manages frames, tags, onion skins and playback.
3. Use **File → Save as .dottery** for a complete editable project. **File → Export artwork** produces PNG, sheets with JSON, GIF, APNG and PNG sequences. Shared edits stay in the running daemon until saved; periodic browser recovery applies to standalone editing.

Import an Aseprite file into a new project, then open it. The commands below assume `dottery` is on your `PATH`; when using the tarball directly, prefix each with `npx --yes --package=./dottery-0.1.0.tgz --`.

```sh
dottery import character.aseprite --out character.dottery
dottery --project character.dottery
dottery export character.dottery --format sheet --out sheet.png
```

The import preserves supported layers, groups, cels, placements, palettes, timing and tags. Indexed and grayscale images become editable RGBA. See [import compatibility and limits](https://github.com/34rns/Dottery/blob/main/docs/ASEPRITE.md), including unsupported Aseprite tilemaps and `.aseprite` export. The current CLI exports the first sprite and refuses to overwrite existing files.

Compatible native ZIPs named `.pforge` also open with `dottery --project`. The first pathless daemon Save creates a `.dottery` sibling without overwriting either file. If the sibling exists or the filesystem does not support hard links, choose an explicit Save As path.

## Use with AI (MCP)

Start the launcher and open/create a **shared** project. For a stable path that clients can launch, install the same tarball into a local directory:

```sh
npm install --prefix ./dottery-runtime ./dottery-0.1.0.tgz
```

Use the absolute path to `dottery-runtime/node_modules/dottery/dist/bin/dottery.mjs` in the snippets below. Users of a source checkout can instead use `node /absolute/path/to/Dottery/packages/mcp/dist/main.js` after `pnpm build`, omitting the `mcp` argument. If you pass `--config` or a nondefault port to the daemon, give the MCP client the matching `--config` and `--daemon-url`. The token stays in its config file.

### Claude Desktop

```json
{
  "mcpServers": {
    "dottery": {
      "command": "node",
      "args": ["/absolute/path/to/dottery-runtime/node_modules/dottery/dist/bin/dottery.mjs", "mcp", "--name", "claude-desktop"]
    }
  }
}
```

### Claude Code

Run from your project, then approve the project server in Claude Code:

```sh
claude mcp add --transport stdio --scope project dottery -- node /absolute/path/to/dottery-runtime/node_modules/dottery/dist/bin/dottery.mjs mcp --name claude-code
```

### OpenCode V2

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "dottery": {
        "type": "local",
        "command": ["node", "/absolute/path/to/dottery-runtime/node_modules/dottery/dist/bin/dottery.mjs", "mcp", "--name", "opencode"],
        "protocol": "legacy"
      }
    }
  }
}
```

Ask your assistant to list projects, inspect an explicit sprite, draw into a named layer and verify using region text and a grid preview. The [MCP contract](https://github.com/34rns/Dottery/blob/main/docs/MCP_TOOLS.md) covers all tools, prompts, and resources. The [packaged skill](https://github.com/34rns/Dottery/blob/main/packages/mcp/SKILL.md) provides the drawing workflow.

## Project

[Contribute](https://github.com/34rns/Dottery/blob/main/CONTRIBUTING.md) · [Architecture](https://github.com/34rns/Dottery/blob/main/docs/ARCHITECTURE.md) · [Testing](https://github.com/34rns/Dottery/blob/main/docs/TESTING.md) · [Tasks](https://github.com/34rns/Dottery/blob/main/docs/TASKS.md) · [MIT License](LICENSE)
