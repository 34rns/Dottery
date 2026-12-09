# Dottery distribution kit

Prepared locally for review on 2026-12-09. The sources and examples below describe the intended first release; no registry listing, tag, submission, or announcement is implied. Use the [local tarball quick start](../README.md#quick-start) until npm actually serves `dottery@0.1.0`.

## npm

- **Package:** `dottery`, version `0.1.0`, MIT. **Executable:** `dottery`. **Repository:** `https://github.com/34rns/Dottery`.
- **Description:** Free local pixel art editor, sprite sheet maker, CLI, and MCP server for manual and AI-assisted editing.
- **Keywords:** `pixel-art`, `pixel-art-editor`, `sprite-editor`, `spritesheet`, `mcp`, `mcp-server`, `model-context-protocol`, `ai`, `gamedev`, `aseprite-alternative`.
- **Build:** `pnpm pack:local` creates the package manifest under `dist/release/` and packs it. The source workspace is private. The tarball contains one executable with the CLI, daemon, and MCP bridge, the production editor, licenses, the AI playbook and art guides, and Courier Crossing. Test it in an empty folder with `npx --yes --package=./dottery-0.1.0.tgz -- dottery serve --watch --sample`.
- **After separate approval:** Confirm name/ownership using `npm view dottery`, verify the version and archive contents, and follow the [npm publishing guide](https://docs.npmjs.com/creating-and-publishing-unscoped-public-packages) and the repository's release instructions. Only advertise `npx --yes dottery@0.1.0 serve --watch --sample` once a fresh npm install succeeds.

## Official MCP Registry

| Field | Value |
| --- | --- |
| Name | `io.github.34rns/dottery` |
| Display title | Dottery |
| Description | Draw and inspect pixel art with a local editor, shared Undo, sprite sheets, and live Watch mode. |
| Transport | Local stdio; the npm package starts the bridge via `mcp` |
| Daemon | Run `dottery serve --watch --sample` or use `--headless` first. The default daemon URL is `http://127.0.0.1:7433`. |
| Tool list | [All 140 tools and their JSON Schemas](MCP_SCHEMAS.json); [human-readable table, commands and examples](MCP_TOOLS.md#tools). |
| Prompts and resources | [13 prompts, art guides, style presets and playbook](MCP_TOOLS.md#prompts-and-resources). |

The complete submission is [`server.json`](../server.json). Once the approved npm release is live, this will be the stdio client command. See [client-specific examples](MCP_TOOLS.md#readme-build-and-connect) for the repository checkout and pre-release tarball.

```json
{
  "mcpServers": {
    "dottery": {
      "command": "npx",
      "args": ["--yes", "dottery@0.1.0", "mcp", "--name", "art-assistant"]
    }
  }
}
```

For a tarball installed in a directory, replace `npx` and its arguments with `node`, `/absolute/path/to/node_modules/dottery/dist/bin/dottery.mjs`, `mcp`, `--name`, `art-assistant`. Keep the daemon token in the daemon config. The bridge reads the same local config as `serve`.

**Submission steps for the owner:**

1. Recheck the [Registry quickstart](https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/quickstart.mdx), [npm package requirements](https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/package-types.mdx), and the [`server.json` schema](https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json). The registry verifies the npm package's `mcpName`; it must equal the manifest name under the `io.github.34rns` namespace.
2. After npm publication is authorized and verified, install the official `mcp-publisher` release and validate the schema again. From the repository root, the owner runs `mcp-publisher login github`, then `mcp-publisher publish`. Use the GitHub identity that controls `34rns`; keep the CLI credential store private.
3. Verify the result through the [Registry API](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.34rns%2Fdottery), then confirm tool discovery and a read-only project inspection in a clean client with the local daemon running.

## Directories and curated lists

- **Glama:** In the [MCP directory](https://glama.ai/mcp/servers), choose **Add Server**, enter `https://github.com/34rns/Dottery`, and review the resulting listing and ownership requirements. Use [Glama's inspector](https://glama.ai/mcp/inspector) to check stdio tool discovery when the approved listing can access the released package. Copy the real listing URL and badge; don't invent a slug or score.
- **Awesome MCP Servers:** Check the [contribution rules](https://github.com/punkpeye/awesome-mcp-servers/blob/main/CONTRIBUTING.md) and search for duplicates. The list requires a backlink to an actual Glama listing from the original project (website or README badge). After approval and a verified backlink, fork the list, add one entry to the closest current creative tools category using its platform markers and verified Glama badge, and open an individual PR.
- **Awesome Pixel Art:** Check the [guidelines](https://github.com/Siilwyn/awesome-pixel-art/blob/master/contributing.md), search issues and PRs for duplicates, and add one short entry to **Tools** using the list's ordering and tone.
- **Awesome Game Development:** Check the [contribution guide](https://github.com/Calinou/awesome-gamedev/blob/master/CONTRIBUTING.md), confirm the project fits **Graphics Tools → Spritesheet Tools**, and add one alphabetized MIT-licensed entry using the list's reference-link syntax.

### Draft PR text: Awesome MCP Servers

**Title:** Add Dottery, a local pixel art MCP server

> Dottery exposes a local stdio MCP server for drawing, animation, sprite sheets, and exact inspection. In Watch mode, artists can see tool edits in the same editor session and undo them as shared changes. MIT-licensed. [Tool and setup docs](https://github.com/34rns/Dottery/blob/main/docs/MCP_TOOLS.md). Replace this sentence with the verified Glama listing and original project backlink before sending.

### Draft PR text: Awesome Pixel Art

**Title:** Add Dottery to pixel art tools

> [Dottery](https://github.com/34rns/Dottery) is an MIT-licensed pixel editor with an integer grid, animated sprites, tilemaps, reference layers, and sprite sheet export. It can be used by hand or with a local MCP client.

### Draft PR text: Awesome Game Development

**Title:** Add Dottery to spritesheet tools

> [Dottery](https://github.com/34rns/Dottery) — Draw and animate sprites and export grids or packed PNG sheets with optional metadata for Godot, Unity, Phaser and GameMaker. Supports repeatable headless exports. MIT.
