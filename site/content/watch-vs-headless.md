# Watch vs Headless

Both modes use the same local daemon, project revision, command history, and optional MCP bridge. Choose by how you want to work:

| Mode | Use it for | Launch after installing the tarball |
| --- | --- | --- |
| Watch | Edit together, watch the assistant's cursor and steps, or review a change before applying it. | `dottery serve --watch --sample` |
| Headless | Run a repeatable edit script and export files without a browser. | `dottery serve --headless --project input.dottery` |

In Watch, pause or step through activity and use **Take over** when you want to edit manually. Changes accepted by the daemon enter the shared Undo history. Save the project explicitly to persist the latest shared revision.

Use the [MCP server guide](../../docs/MCP_TOOLS.md#headless-vs-watch) for command flags and configuration, and the [CLI reference](cli.md) for detached scripts that don't start a daemon.
