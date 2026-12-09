# CLI reference

Use `dottery` after installing the package or prefix the commands with `npx --yes --package=./dottery-0.1.0.tgz --`. Run a command with `--help` for its available options.

| Command | Example |
| --- | --- |
| Launch | `dottery serve --watch --sample` |
| Headless | `dottery serve --headless --project input.dottery` |
| MCP stdio | `dottery mcp --name editor-assistant` |
| Diagnose setup | `dottery doctor --daemon-port 7433` |
| Render one frame | `dottery render input.dottery --frame 0 --scale 4 --out hero.png` |
| Export a sprite sheet | `dottery sheet input.dottery --tag Walk --out walk.png` |
| Export animation | `dottery export input.dottery --format apng --tag Walk --out walk.png` |
| Import | `dottery import source.aseprite --out source.dottery` |
| Repeat an edit and export | `dottery run docs/examples/make-assets.json` |
| Replay | `dottery replay input.dottery --format sequence --out replay/` |

Files are protected from accidental overwrite by the CLI. The [script example](../../docs/examples/make-assets.json) uses native file paths relative to its JSON file and has literal drawing commands. See the [live script and reference setup](../../docs/MCP_TOOLS.md#headless-vs-watch) for daemon arguments and Inbox intake.
