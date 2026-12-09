---
name: dottery-mcp-tools
description: MCP contracts, exact vision, deterministic helpers, batching and client setup
tags: [dottery, mcp, contract]
updated: 2026-12-08
---
# MCP tools

The MCP server exposes 140 tools and 13 prompts. [[CAPABILITY_MATRIX]] maps the editor controls to named tools and raw commands. [[HANDOFF]] records verification and publication status. The stdio server uses the official MCP SDK 1.32.2 and connects to the local daemon, which owns committed projects and history. It supports classic MCP through protocol version `2025-11-25`. Tool inputs use strict Zod 4 schemas.

## README: build and connect

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm daemon
```

Leave the daemon running separately. Create a shared project in the editor, or open a native file with `dottery_open_project`. `dottery_create_sprite` adds to an existing project using an existing palette. Discover IDs through `dottery_list_projects`, then inspect layers/frames/palette/cel offsets with `dottery_get_sprite_info`.

Clients launch this command themselves:

```sh
node packages/mcp/dist/main.js --daemon-url http://127.0.0.1:7433 --name pixel-agent
```

The installed tarball exposes the same server as `dottery mcp`. For client configuration, use Node with the absolute installed path ending in `node_modules/dottery/dist/bin/dottery.mjs` and add `mcp` before the flags. See the [packaged client examples](../README.md#use-with-ai-mcp).

### Headless vs Watch

| Mode | Start the installed launcher | Connect MCP |
| --- | --- | --- |
| Headless | `dottery serve --headless --project art.dottery` | Use `dottery mcp` with the same `--daemon-url` and `--config`. No browser is needed. |
| Watch | `dottery serve --watch --project art.dottery` | Use the same MCP command. The browser can watch the shared edits. |

The daemon toolkit and raw commands are identical in both modes. `serve --headless` prints the daemon URL; `serve --watch --no-open` prints the editor URL with its daemon connection. Both accept `--daemon-port` and `--config`.

```sh
dottery run docs/examples/make-assets.json
dottery run draw.ts --live my-project --daemon-url http://127.0.0.1:7433
dottery render art.dottery --sprite courier --frame 0 --scale 4 --out preview.png
dottery sheet art.dottery --tag Walk --out walk.png
dottery gif art.dottery --tag Walk --out walk.gif
dottery export_making_of art.dottery portfolio
dottery replay art.dottery --format gif --out replay-gif --sprite courier --frame 0 --speed 2
dottery replay art.dottery --format sequence --out replay-pngs
dottery refs add study.png --project my-project --sprite courier
dottery inbox list
```

The making-of command writes Markdown and its PNG images to the output directory. `replay` reads the audit trail saved in the local project and writes a GIF or an ordered PNG sequence to its output directory. Replay uses the first sprite and frame 0 by default; `--frame` is zero-based and `--speed` is a playback multiplier. For a project without recorded edits, make an AI edit in a shared project and save it before exporting a replay. Both commands preserve the source file and refuse to overwrite existing outputs.

The script object has `project` (native file path for detached runs), optional `label` and `vars`, `operations`, and `exports`. Operations use the same core `{type,params}` descriptors as `dottery_apply_operations`. Use an exact `{"$var":"name"}` value to substitute a JSON value in an operation. A loop is `{"repeat":{"as":"x","count":4,"operations":[...]}}`; `as` binds a zero-based integer for that loop. The expansion is bounded to 512 leaf commands, submitted as one Batch. A TypeScript file is executed as a local module and must default-export the same schema within five seconds; use TypeScript files you trust. JSON scripts interpret only data and the declared loop form.

Each export specifies `format` (`png`, `sheet`, `gif`, `apng` or `native`) and `out`, plus optional `spriteId`, `scale`, `frames` or `tag` for artwork. Input and output paths are relative to the script. Existing outputs and the source native file are preserved. Detached mode runs in memory; add a native export to persist the edited project. Live mode prepares the results from a detached copy and commits the same Batch with the daemon's expected revision before writing outputs. If an output write fails after that commit, the error calls out the committed edit; inspect shared state before retrying. In live mode, `--config` and `--daemon-url` have the same defaults as MCP. The [example GitHub Actions job](examples/dottery-assets.yml) installs a local tarball and uploads the generated files as job artifacts.

`--config PATH` optionally selects the daemon's existing auth file. Default: platform config's `dottery/daemon.json` (`APPDATA` when set, otherwise `~/.config`). MCP reads at most 64 KiB and never creates or changes it. Start the daemon first. Never put its token in arguments, URLs, tool inputs or client config. `--name` defaults to `mcp`:1–96ASCII letters/digits/dot/underscore/hyphen. Duplicate/unknown/missing flags reject. `--help` and startup errors use stderr; stdout is protocol-only.

Replace `/path/to/Dottery` below with the checkout's absolute path; Windows JSON paths can use forward slashes. If Node is absent from the client's PATH, use its absolute executable path. Nondefault listeners/configs need matching `--daemon-url`/`--config` arguments.

### Claude Desktop

Merge through Desktop's developer configuration UI into `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "dottery": {
      "command": "node",
      "args": ["/path/to/Dottery/packages/mcp/dist/main.js", "--name", "claude-desktop"]
    }
  }
}
```

### Claude Code

Project-local `.mcp.json`:

```json
{
  "mcpServers": {
    "dottery": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/Dottery/packages/mcp/dist/main.js", "--name", "claude-code"]
    }
  }
}
```

Equivalent command:

```sh
claude mcp add --transport stdio --scope project dottery -- node /path/to/Dottery/packages/mcp/dist/main.js --name claude-code
```

Review project-server approval in Claude Code and inspect `/mcp`. See [Claude Code configuration](https://code.claude.com/docs/en/mcp).

### OpenCode V2

Project `opencode.jsonc`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "dottery": {
        "type": "local",
        "command": ["node", "/path/to/Dottery/packages/mcp/dist/main.js", "--name", "opencode"],
        "protocol": "legacy"
      }
    }
  }
}
```

V2 uses `mcp.servers`. `protocol: legacy` avoids probing SDK1.x for the newer protocol. Check `opencode mcp list` or `/mcps`; use the client's tool search for actual Code Mode call paths. See [OpenCode configuration](https://opencode.ai/docs/mcp-servers).

The SDK subprocess test exercises this built entry point. Isolated installed-client checks against published P18 verify Codex0.172.0handshake,32-tool discovery, exact4×4drawing/PNG, invalid-input recovery and Undo/Redo through its native app-server API. OpenCode2.4.3runtime MCP API and CLI verify connection and32-tool discovery; direct calls and automatic project-config startup remain unverified. Actual desktop GUI connections were not tested. No client-wide configuration was changed; no model generation was required. See [[TESTING]].

The repaired P19 candidate also passes installed Codex42-tool discovery and all10new vision calls, including text replacement with one-step Undo. Installed OpenCode runtime registration and CLI verify connection and42-tool discovery; direct calls and automatic project-config startup remain unverified. These checks use temporary isolated clients and no model generation or global configuration changes. See [[TESTING]].

## Shared contract

[MCP_SCHEMAS.json](MCP_SCHEMAS.json) is the exact JSON Schema reference emitted by SDK `tools/list`. After building, `node scripts/check-mcp-contract.mjs` checks the live inventory, reference and all table examples. The table also documents runtime checks beyond JSON Schema, including target existence, locks, work caps and atomicity.

All input objects reject extra fields. `P` means required `project_id`; `S` adds `sprite_id`; `L` adds exact layer ID `layer` (not its name); `F` adds zero-based integer `frame`. IDs are nonblank1–128characters; names/labels are nonblank1–256characters. `?` means optional. Examples below are arguments to `Client.callTool({name:"dottery_<tool>",arguments:...})`; substitute actual discovery IDs.

Edit coordinates are **cel-local integers**, top-left origin, x right/y down, bounded±1,000,000. Cel offsets map into sprite coordinates; vision read coordinates follow the separate contract below. Drawing rectangle extents count pixels (1..8192) and clip at the addressed cel. Lines use Bresenham; ellipses use core midpoint rasterization. No antialiasing is introduced. Core work bounds still apply.

`C` means hex (3/4/6/8digits, optional `#`, omitted alpha255) or integer palette index0..255. RGBA indexes expand exact palette channels, including entry zero. Indexed hex must match an existing exact positive-alpha entry; transparent hex maps to zero. No approximate color matching or implicit palette edit. All shared-cel/ancestor locks retain core semantics.

Drawing into a missing image cel creates a transparent sprite-sized cel in the same history step. Missing layers/frames and group/tilemap targets reject. Existing cels retain their dimensions/offsets. `replace_color` requires an existing cel.

Success contains identical compact JSON in a text block and `structuredContent`, including `origin:"ai:<name>"`. Project-scoped results include `project_id`, daemon `revision`, and `changed`; edits include history counts/labels. Additional fields depend on the tool: created IDs, saved path, sprite info, palette or export metadata. `list_projects` carries per-project revisions. Ordinary results omit raw pixels/snapshots/patches.

```json
{"origin":"ai:pixel-agent","project_id":"p","revision":4,"changed":true,"history":{"undoCount":4,"redoCount":0,"undoLabel":"Draw line"}}
```

No-ops retain revision. Open/save report `changed:false` because their filesystem/ownership effects do not add artwork history. Staged results have `pending:true`, captured revision, `queued` count for edits, and `changed:false`. Tool execution/schema/unknown-name errors use `isError:true` with bounded JSON text `{origin,error,hint}`. SDK details truncate to512characters; correct the reported field and retry validation as needed. Failures never claim a new revision or success.

## Tools

| Wire name | Parameters | Example arguments | Main errors / result |
| --- | --- | --- | --- |
| `dottery_list_projects` | none | `{}` | Daemon connection/auth; loaded projects plus sprite/palette IDs. |
| `dottery_open_project` | `path:string(1..4096)` | `{"path":"art.dottery"}` | Accepts a valid native archive, including a compatible `.pforge` filename. Relative paths use daemon cwd. Missing/invalid file, loaded ID or open batch reject; returns `project_id` and sprites. |
| `dottery_create_sprite` | P; `width,height:1..2048`, `colorMode:"rgba"\|"indexed"`, `palette_id`, `name?` | `{"project_id":"p","width":16,"height":16,"colorMode":"rgba","palette_id":"pal"}` | Missing palette, invalid indexed zero, command cap. Returns generated `sprite_id,layer,frame:0`. |
| `dottery_save_project` | P; `path?:string(1..4096)` | `{"project_id":"p","path":"art.dottery"}` | No remembered path, write failure, open batch. The first implicit Save for a `.pforge` filename creates a `.dottery` sibling exclusively; choose an explicit destination on collision. Other saves can replace existing files. |
| `dottery_get_sprite_info` | P,S | `{"project_id":"p","sprite_id":"s"}` | Missing sprite/project, result cap. Size/mode/layers/frames/tags/palette/cel offsets and tilemap layout. |
| `dottery_set_pixels` | P,S,L,F; `pixels:{x,y,color:C}[]` (1..65536) | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"pixels":[{"x":1,"y":2,"color":"#ff000080"}]}` | Fractional coordinates, absent color/index, target/lock/size. |
| `dottery_draw_line` | P,S,L,F; `x1,y1,x2,y2,color:C` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"x1":0,"y1":0,"x2":7,"y2":7,"color":"#f00"}` | Invalid target/color/work; inclusive endpoints. |
| `dottery_draw_rect` | P,S,L,F; `x,y,width,height,color:C,filled?:boolean=false` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"x":1,"y":1,"width":4,"height":3,"color":1}` | Nonpositive/fractional extents, lock/color/work. |
| `dottery_draw_ellipse` | Same rectangle parameters | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"x":1,"y":1,"width":3,"height":3,"color":"#0f0","filled":true}` | Extent/work/lock/target/color. |
| `dottery_flood_fill` | P,S,L,F; `x,y,color:C,tolerance?:0..255=0,contiguous?:boolean=true` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"x":0,"y":0,"color":1}` | Invalid seed/target/color; inclusive byte-distance tolerance. |
| `dottery_clear_region` | P,S,L,F; `x,y,width,height` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"x":0,"y":0,"width":2,"height":2}` | Invalid extent/target/lock; writes transparent zero. |
| `dottery_draw_polyline` | P,S,L,F; `points:{x,y}[]` (1..512), `color:C` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"points":[{"x":0,"y":0},{"x":4,"y":0},{"x":4,"y":4}],"color":"#fff"}` | Point/work/command cap; one point draws one pixel. |
| `dottery_add_layer` | P,S; `layer_id,name,type?:"image"\|"group"="image",parent_id?,index?:integer>=0` | `{"project_id":"p","sprite_id":"s","layer_id":"ink","name":"Ink"}` | Duplicate global ID, invalid parent/index; creates no initial cels. |
| `dottery_remove_layer` | P,S,L | `{"project_id":"p","sprite_id":"s","layer":"ink"}` | Missing/locked/final layer; removes subtree/content through history. |
| `dottery_rename_layer` | P,S,L; `name` | `{"project_id":"p","sprite_id":"s","layer":"l","name":"Outline"}` | Missing layer/invalid name. |
| `dottery_set_layer_props` | P,S,L; `visible?,locked?:boolean,opacity?:0..255,blend_mode?:normal/multiply/screen/overlay/add/subtract/erase` | `{"project_id":"p","sprite_id":"s","layer":"l","opacity":128}` | Invalid target/property/protected content; omitted values preserved. |
| `dottery_add_frame` | P,S; `index?:integer>=0,duration_ms?:integer>=1=100` | `{"project_id":"p","sprite_id":"s","duration_ms":80}` | Invalid insertion/protected reindexing; default append, no cels. |
| `dottery_duplicate_frame` | P,S; `frame:integer>=0,index?:integer>=0` | `{"project_id":"p","sprite_id":"s","frame":0}` | Missing source/index/lock; inserts after source by default. |
| `dottery_set_frame_duration` | P,S; `frame:integer>=0,duration_ms:integer>=1` | `{"project_id":"p","sprite_id":"s","frame":0,"duration_ms":120}` | Missing frame/nonpositive/fractional duration. |
| `dottery_create_tag` | P,S; `name,from,to:integer>=0,direction?:forward/reverse/pingpong=forward,repeat?:integer>=0=0` | `{"project_id":"p","sprite_id":"s","name":"Walk","from":0,"to":1,"direction":"pingpong"}` | Duplicate name/reversed/out-of-range inclusive bounds; repeat counts total cycles. |
| `dottery_get_palette` | P; `palette_id` | `{"project_id":"p","palette_id":"pal"}` | Missing palette; entries `{index,hex,name?}` use exact8digit RGBA. |
| `dottery_set_palette` | P; `palette_id,colors:hex[]` (1..256), `name?,remap?:integer(0..255)[]` (1..256) | `{"project_id":"p","palette_id":"pal","colors":["#0000","#f00","#0f0"]}` | Opaque indexed zero, incomplete remap, used-color loss/lock; affects every indexed user. |
| `dottery_add_color` | P; `palette_id,color:hex` | `{"project_id":"p","palette_id":"pal","color":"#00f"}` | Missing/full palette/shared-user validation. |
| `dottery_replace_color` | P,S,L,F; `from:C,to:C` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"from":"#f00","to":"#0f0"}` | Missing cel/invalid indexed color/shared lock; exact replacement. |
| `dottery_undo` | P | `{"project_id":"p"}` | Open batch/protected replay; shared history includes user entries, empty stack no-op. |
| `dottery_redo` | P | `{"project_id":"p"}` | Same protections; empty stack no-op. |
| `dottery_begin_batch` | P; `label` | `{"project_id":"p","label":"Outline pass"}` | Nested/open batch/missing project; captures revision and detached staging. |
| `dottery_end_batch` | P | `{"project_id":"p"}` | No/mismatched/empty/stale batch, core failure, uncertain network result. |
| `dottery_apply_operations` | P; `label?:string="AI operations",operations:{type,params}[]` (1..10,000), `expected_revision?`, `dry_run?:true` | `{"project_id":"p","operations":[{"type":"RenameLayer","params":{"spriteId":"s","layerId":"l","name":"Ink"}}],"dry_run":true}` | Strict registry leaf descriptors in one atomic Batch. Dry run predicts changes on an owned copy. The 1 MiB request cap still applies. |
| `dottery_export_png` | P,S; `options?:ExportOptions` | `{"project_id":"p","sprite_id":"s","options":{"frames":[0],"scale":2}}` | Multiple frames, size/work/open batch/concurrent revision; MCP PNG image. |
| `dottery_export_spritesheet` | P,S; `options?:SheetOptions` | `{"project_id":"p","sprite_id":"s","options":{"layout":"grid","columns":2}}` | Grid without columns, invalid selection/size; PNG image and actual Aseprite JSON metadata. |
| `dottery_export_gif` | P,S; `options?:GifOptions` | `{"project_id":"p","sprite_id":"s","options":{"repeat":1}}` | Invalid selection/repeat/size; embedded `image/gif` resource blob. Binary alpha/quantization/centisecond timing apply. |
| `dottery_get_region_text` | P,S; `layer?,frame?:integer>=0=0,x,y:integer0..2047,width,height:integer1..2048` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"x":0,"y":0,"width":8,"height":8}` | At most4096pixels; returns rows, legend, color_mode, region and pending state. Region must be inside the addressed canvas. |
| `dottery_draw_from_text` | P,S,L,F; `x,y`, `rows:string[]` (1..2048; each1..8192UTF-16units), `legend:record<string,C>` (at most257entries) | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"x":0,"y":0,"rows":["RR",".R"],"legend":{"R":"#f00",".":"#0000"}}` | Nonrectangular/unknown/unsafe/multiple-code-point symbols, invalid color, decoded width>2048or total>4096pixels reject. Transparent symbols clear. One undo step. |
| `dottery_render_preview` | P,S; `layer?,frame?:integer>=0=0,region?:VisionRegion,scale?:integer1..2048,grid?:boolean=false,labels?:boolean=false,label_every?:integer1..2048=8` | `{"project_id":"p","sprite_id":"s","scale":8,"grid":true,"labels":true}` | PNG image plus actual width,height,scale,content_rect;1024side/256KiBbinary caps. Explicit scale reduces to fit; omitted scale chooses up to16. |
| `dottery_get_bounding_box` | P,S; `layer?,frame?:integer>=0=0,region?:VisionRegion` | `{"project_id":"p","sprite_id":"s","layer":"l"}` | Positive-alpha/nonzero-index bounds, or null. Coordinates relative to region. |
| `dottery_count_colors` | Same read parameters | `{"project_id":"p","sprite_id":"s","layer":"l"}` | Exact first-seen `{color,count}` entries including transparent values; at most4096distinct values. |
| `dottery_find_color` | Read parameters; `color:C,limit?:integer1..4096=4096` | `{"project_id":"p","sprite_id":"s","layer":"l","color":"#f00","limit":32}` | Exact count, points and truncated; point coordinates relative to region. Composite index input expands palette RGBA. |
| `dottery_check_symmetry` | Read parameters; `axis:"x"\|"y",limit?:integer1..4096=4096` | `{"project_id":"p","sprite_id":"s","axis":"x"}` | Reflect x or y about the requested region's center (whole addressed canvas when omitted). Counts every mismatched pixel, including both sides. Exact byte equality. |
| `dottery_diff_regions` | P,S; `before,after:{layer?,frame?:integer>=0=0,region?:VisionRegion}`, `limit?:integer1..4096=4096` | `{"project_id":"p","sprite_id":"s","before":{"frame":0},"after":{"frame":1}}` | Compare current regions; modes/dimensions must match. Returns exact count, region-relative bounded points and truncated. |
| `dottery_get_changes_since` | P; `revision:integer>=0` | `{"project_id":"p","revision":4}` | Committed journal summaries from the newest128revisions, excluding staging. Expired/future cursors reject409with resync hint. |
| `dottery_render_filmstrip` | P,S; `frames:integer>=0[]` (1..32), `scale?:integer1..2048`, `onion?`, `motion_path?:{layer,x,y}`, `loop_seam?` | `{"project_id":"p","sprite_id":"s","frames":[0,1,2],"scale":4}` | Labeled filmstrip; optional ghost poses, moving cel anchor, and last-to-first checks. The original format remains available when the additions are omitted. |
| `dottery_outline` | P,S,L,F; `color:C,mode?:inner/outer/both=outer,neighbors?:4/8=4,region?,selection?` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"color":"#111"}` | Hard outline, one command-backed Undo step; region/mask restrict writes. |
| `dottery_shade_from_light` | P,S,L,F; `direction:top/top-left/left/bottom/bottom-right/right/top-right/bottom-left,ramp:C[2..32],region?,selection?` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"direction":"top-left","ramp":["#222","#888","#fff"]}` | Visible pixels map by directional projection to an exact dark-to-light ramp. |
| `dottery_apply_ramp` | P,S,L,F; `ramp_colors:C[2..32],region?,selection?` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"ramp_colors":["#222","#fff"]}` | Visible source luminance chooses an exact ramp entry; transparent bytes remain. |
| `dottery_dither_region` | P,S,L,F; `pattern:bayer2/bayer4/bayer8/checker,colors:[C,C],coverage?:0..1=0.5,region?,selection?` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"pattern":"checker","colors":["#111","#fff"]}` | First color is base; coverage selects the second, including transparent source pixels. |
| `dottery_mirror_region` | P,S,L,F; `axis:x/y,region?,selection?` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"axis":"x"}` | Exact raw flip inside region; destination mask protects other pixels. |
| `dottery_recolor` | P,S,L,F; `from:C,to:C,region?,selection?` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"from":"#f00","to":"#0f0"}` | Exact stored color replacement, including hidden RGBA bytes. |
| `dottery_clean_orphans` | P,S,L,F; `neighbors?:4/8=4,region?,selection?` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0}` | Clear isolated visible pixels; neighbor reads include outside the write region. |
| `dottery_check_jaggies` | P,S,L,F; `limit?:integer1..4096=4096` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0}` | Read-only inconsistent edge-step heuristic; count/points/truncated, not a complete art critique. |
| `dottery_duplicate_and_shift` | P,S,L,F; `frames:integer>=0[1..64],dx,dy,duration_ms?:integer>=1` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"frames":[0,1],"dx":1,"dy":0}` | Append full-frame copies and move selected image cels; existing frames retained. |
| `dottery_tween_positions` | P,S,L,F; `from,to:integer>=0` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"from":0,"to":3}` | Integer interpolated offsets; endpoints and existing interior pixels retained. Missing interiors copy first key. |
| `dottery_walk_cycle_scaffold` | P,S,L,F; `frames?:integer2..32=4,step_x?,step_y?:integer=1,duration_ms?:integer>=1=100` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"frames":4}` | Append deterministic offset scaffolds from source; no generated character poses. |
| `dottery_generate_idle_bob` | P,S,L,F; `frames?:integer2..32=4,amplitude?:integer0..64=1,duration_ms?:integer>=1=100` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"amplitude":1}` | Append integer bob offsets from source. |
| `dottery_bounce_squash_stretch` | P,S,L,F; `frames?:integer2..32=4,amplitude?:integer0..64=2,strength?:integer0..64=1,duration_ms?:integer>=1=100` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0}` | Append nearest-sampled integer shape/offset scaffolds, one Undo step. |
| `dottery_import_image` | P,S,L,F; exactly one `path?:string1..4096` or `base64?:string1..5592408`, `fit?:none/contain/stretch=contain,quantize?:boolean=false,x?,y?:integer=0` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"path":"input.png","fit":"contain"}` | PNG only,4MiBcompressed cap; base64 must be canonical. Nearest fit and current-palette conversion; no implicit palette edit. |
| `dottery_trace_to_palette` | P,S,L,F | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0}` | Map to existing palette through commands; no file access. |
| `dottery_generate_template` | P; new `sprite_id,layer_id,guide_layer_id`, existing `palette_id`, `size:16/32/64,kind:character/tile/icon/ui-button,colorMode?:rgba/indexed=rgba,name?` | `{"project_id":"p","sprite_id":"hero","layer_id":"art","guide_layer_id":"guides","palette_id":"pal","size":32,"kind":"character"}` | Blank artwork plus visible guides excluded from artwork export and preserved natively. IDs must be unique. |
| `dottery_place_sprite` | P,S,L,F; `source_sprite_id,source_frame?:integer>=0=0,x,y` | `{"project_id":"p","sprite_id":"scene","layer":"l","frame":0,"source_sprite_id":"hero","x":8,"y":4}` | Composite source artwork into target; transparent source preserves destination; target palette handles conversion. |
| `dottery_render_onion_skin` | P,S; `frame,previous?,next?:integer0..8=1,opacity?:byte=96,scale?:integer1..2048` | `{"project_id":"p","sprite_id":"s","frame":1,"scale":4}` | Read-only capped PNG; previous red/next blue tints. |
| `dottery_create_spritesheet_from_tags` | P,S; `tags?:name[1..32],scale?:integer1..16=1` | `{"project_id":"p","sprite_id":"s","tags":["Idle","Walk"]}` | Read-only by-tag PNG/metadata, at most128conservative frame visits. Guides excluded. |
| `dottery_add_reference` | P,S; `source:{path}` or `{base64,mime}`; `name?`, `placement?:below/above/side=below`, `fit?:contain/cover/pixel-match=contain` | `{"project_id":"p","sprite_id":"s","source":{"path":"reference.png"},"placement":"below"}` | Adds a reference from an allowed path or binary upload, returning ID, dimensions, revision and dominant palette. Rejects during a batch. |
| `dottery_list_references` | P,S | `{"project_id":"p","sprite_id":"s"}` | Reads ordered reference metadata without asset bytes. |
| `dottery_get_reference_info` | P,S; `reference_id` | `{"project_id":"p","sprite_id":"s","reference_id":"r"}` | Returns source metadata and explicit transform, visibility, lock and placement. |
| `dottery_update_reference` | P,S; `reference_id`; any of `x,y,scale,rotation,flip_h,flip_v,tint_mode,placement,opacity,visible` | `{"project_id":"p","sprite_id":"s","reference_id":"r","opacity":40,"placement":"above"}` | Updates an unlocked reference in one Undo step. Offsets are integers; opacity is 0..100. |
| `dottery_remove_reference` | P,S; `reference_id` | `{"project_id":"p","sprite_id":"s","reference_id":"r"}` | Removes an unlocked reference; Undo restores its exact record and source. |
| `dottery_render_reference_compare` | P,S; `reference_id`, `frame?=0`, `scale?:integer1..2048=1`, `layout:side-by-side/overlay/flicker-strip` | `{"project_id":"p","sprite_id":"s","reference_id":"r","layout":"side-by-side"}` | Returns separate artwork/reference PNG content. Reports actual integer scale and dimensions. |
| `dottery_reference_palette` | P,S; `reference_id`, `max_colors?:integer1..256=16` | `{"project_id":"p","sprite_id":"s","reference_id":"r","max_colors":16}` | Returns `colors` as RGBA hex swatches, including reserved transparent zero. |
| `dottery_reference_pixelate` | P,S; `reference_id`, `width,height:integer1..1024`, `colors?:integer1..256`, `method?:nearest/box/median=nearest`, `target?:{layer,frame}` | `{"project_id":"p","sprite_id":"s","reference_id":"r","width":16,"height":16,"colors":8,"method":"box"}` | Preview PNG; a target writes visible pixels at cel-local (0, 0) using one Undo step. Source transparency leaves destination pixels intact. |
| `dottery_compare_to_reference` | P,S; `reference_id`, `frame?=0`, `region?:VisionRegion` | `{"project_id":"p","sprite_id":"s","reference_id":"r","region":{"x":0,"y":0,"width":16,"height":16}}` | Returns mean OKLab-plus-alpha distance, similarity 0..1 and up to five worst regions in sprite coordinates. |
| `dottery_list_inbox` | none | `{}` | Returns image items `{id,name,size}` in bytes; no paths or image contents. |
| `dottery_adopt_inbox_item` | P,S; `item_id`, `mode:asSprite/asReference` | `{"project_id":"p","sprite_id":"s","item_id":"i","mode":"asReference"}` | Adds an editable RGBA sprite or a reference on the selected sprite. Uses shared Undo and keeps the original file. Rejects during a batch. |
| `dottery_plan_from_reference` | P,S; `reference_id`, `goal:sprite/animation/spritesheet`, `width,height:integer1..1024` and at most 16,384 total pixels, `colors:integer1..256`, `frames?:integer1..128` | `{"project_id":"p","sprite_id":"s","reference_id":"r","goal":"animation","width":24,"height":24,"colors":8,"frames":4}` | Returns an ordered plan with exact MCP calls and a prospective output sprite ID. Planning alone does not draw, create layers, or change the project. |
| `dottery_slice_reference_sheet` | P,S; `reference_id`, exactly one `grid:{cell_width,cell_height,spacing?,margin?}` or `auto:true`; `target?:{layer,duration_ms?}` | `{"project_id":"p","sprite_id":"s","reference_id":"r","grid":{"cell_width":16,"cell_height":16},"target":{"layer":"l","duration_ms":100}}` | Returns up to 128 source-space pose bounds. An explicit target appends frames to that image layer in one Undo step. With no target, it only inspects. |
| `dottery_get_capabilities` | `project_id?,sprite_id?` | `{}` | Discovers installed tool names and wire versions, raw command types and limits; explicit project scope also returns document and editor state summaries. |
| `dottery_create_project` | `project_id?,name?` | `{"name":"Pixel workshop"}` | Opens a new shared project with built-in palettes. Create a sprite with a returned palette ID. |
| `dottery_animation_quick_start` | P,S; `layer`, `preset:idle/blink/walk/run/jump/attack/bounce/spin/fade`, `walk_frames?:4/6` | `{"project_id":"p","sprite_id":"s","layer":"l","preset":"walk","walk_frames":6}` | Applies editable one-frame-to-animation presets through the same core commands as the wizard. |
| `dottery_export_sheet_maker` | P,S; `format:png/godot/unity/phaser/gamemaker`, `layout?:row/grid/packed`, `columns?,padding?,scale?,per_tag?` | `{"project_id":"p","sprite_id":"s","format":"phaser","layout":"grid","columns":4}` | Returns PNG and preset sidecars with exact pixel geometry. Combined payload cap 256 KiB. |
| `dottery_set_active_tool` | P; `tool` | `{"project_id":"p","tool":"pencil"}` | Selects a known drawing, selection, navigation, or tile tool in the editor view. |
| `dottery_set_tool_options` | P; `size?,shape?,pixel_perfect?,filled?,pressure?,primary?,secondary?,contiguous?,tolerance?,symmetry?,tile_mode?` | `{"project_id":"p","size":5,"shape":"square","pixel_perfect":true}` | Safe tool and color controls, using RGBA objects and integer doubled symmetry axes. |
| `dottery_set_zoom` | P; `zoom:integer1..1024` | `{"project_id":"p","zoom":8}` | Changes integer canvas zoom. |
| `dottery_pan_view` | P; `dx,dy:integers` | `{"project_id":"p","dx":20,"dy":0}` | Pans by integer CSS-pixel deltas. |
| `dottery_set_grid` | P; `visible?`, `guide?:{enabled,spacing_x,spacing_y,offset_x,offset_y}` | `{"project_id":"p","visible":false}` | Shows/hides the pixel grid or changes guide spacing (1..2048) and integer offsets (−1,000,000..1,000,000). |
| `dottery_show_references` | P; `visible:boolean` | `{"project_id":"p","visible":false}` | Changes the editor-wide reference overlay without changing reference records. |
| `dottery_set_onion_skin` | P; `enabled,previous?,next?,opacity?,previous_tint?,next_tint?,position?,excluded_layers?` | `{"project_id":"p","enabled":true,"previous":1,"next":1}` | Updates onion-skin visibility, depth, tint, and layer exclusions. |
| `dottery_timeline_play` | P,S | `{"project_id":"p","sprite_id":"s"}` | Starts playback of the addressed sprite in an editor. |
| `dottery_timeline_pause` | P,S | `{"project_id":"p","sprite_id":"s"}` | Pauses the addressed sprite's playback. |
| `dottery_timeline_scrub` | P,S; `frame:integer>=0` | `{"project_id":"p","sprite_id":"s","frame":1}` | Pauses and selects a zero-based frame. |
| `dottery_get_editor_settings` | P | `{"project_id":"p"}` | Reads the latest safe settings requested for this session. |
| `dottery_set_editor_settings` | P; `theme?,reduced_motion?,text_scale?` | `{"project_id":"p","theme":"dark","reduced_motion":true}` | Requests safe presentation settings. Does not expose tokens, config paths or filesystem settings. |
| `dottery_get_pixels_raw` | P,S,L,F; `region:{x,y,width,height}` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"region":{"x":0,"y":0,"width":2,"height":1}}` | Exact row-major `[count,value]` runs. Values are an indexed byte or eight-digit RGBA hex, including nonzero RGB under zero alpha. |
| `dottery_set_pixels_raw` | P,S,L,F; `region`, `color_mode:rgba/indexed`, `runs`, `expected_revision?` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"region":{"x":0,"y":0,"width":2,"height":1},"color_mode":"rgba","runs":[[2,"#ab010200"]],"expected_revision":0}` | Exact replacement in one Undo, with locks and expected revision. At most 262,144 pixels and 16,384 runs. |
| `dottery_select` | P,S,L,F; `operation` | `{"project_id":"p","sprite_id":"s","layer":"ink","frame":0,"operation":{"type":"rectangle","region":{"x":0,"y":0,"width":2,"height":1}}}` | Raw cel-local rectangle, ellipse, polygon, wand, color range, all, clear, invert or translate. Supports combination on shape selections. |
| `dottery_transform` | P,S,L,F; `operation`, optional selection/region/scope | `{"project_id":"p","sprite_id":"s","layer":"ink","frame":0,"operation":{"type":"rotate","degrees":90}}` | Core flips, quarter-turns, Rotsprite, integer scale and shift/wrap. |
| `dottery_clipboard_copy` | P,S,L,F; optional selection/region/scope | `{"project_id":"p","sprite_id":"s","layer":"ink","frame":0}` | Copy cel-local region and selection into the MCP session clipboard. |
| `dottery_clipboard_cut` | P,S,L,F; optional selection/region/scope | `{"project_id":"p","sprite_id":"s","layer":"ink","frame":0,"region":{"x":0,"y":0,"width":1,"height":1}}` | Copy and clear only selected pixels; one Undo. |
| `dottery_clipboard_paste` | P,S,L,F; `destination?:cel/layer/sprite=cel`, `x?,y?,name?` | `{"project_id":"p","sprite_id":"s","layer":"ink","frame":0,"x":1,"y":1}` | Paste to an explicit cel at required cel-local `x,y`, to a new layer in sprite coordinates, or to a new sprite at `(0,0)`. One Undo; selected transparent pixels replace bytes and mask holes preserve destination. |
| `dottery_get_tilemaps` | P,S; optional `layer,region,tile_index` | `{"project_id":"p","sprite_id":"s","layer":"tiles","region":{"x":0,"y":0,"width":2,"height":1},"tile_index":0}` | Inspect maps, an explicit bounded cell region, and/or a tile bitmap. |
| `dottery_set_tile` | P,S; `layer,tile_index,buffer` | `{"project_id":"p","sprite_id":"s","layer":"tiles","tile_index":0,"buffer":{"colorMode":"rgba","width":1,"height":1,"encoding":"base64","data":"AAEA/w=="}}` | Replace exact shared tile pixels in one Undo. |
| `dottery_stamp_tiles` | P,S; `layer,cells` | `{"project_id":"p","sprite_id":"s","layer":"tiles","cells":[{"x":0,"y":0,"ref":{"tileIndex":0,"flipX":false,"flipY":false,"rotate90":false}}]}` | Stamp or clear integer grid cells in one Undo. |
| `dottery_fit_canvas` | P | `{"project_id":"p"}` | Fits the current sprite against the browser viewport using integer zoom. |
| `dottery_set_active_target` | P,S,L,F | `{"project_id":"p","sprite_id":"s","layer":"ink","frame":0}` | Selects the exact sprite, layer and frame for editing. Missing targets reject. |
| `dottery_set_timeline_options` | P,S; `loop?,speed?,tag?` | `{"project_id":"p","sprite_id":"s","loop":true,"speed":2}` | Updates loop/speed/tag in the browser. Use an empty tag string for all frames. |
| `dottery_export_apng` | P,S; `options?` | `{"project_id":"p","sprite_id":"s"}` | Returns the APNG animation made by the editor's encoder. |
| `dottery_export_image_sequence` | P,S; `options?` | `{"project_id":"p","sprite_id":"s","options":{"frames":[0,1],"scale":2}}` | Returns ordered PNG frame files, combined payload capped at 256 KiB. |
| `dottery_export_palette` | P; `palette_id`, `format:hex/gpl/pal/png/json` | `{"project_id":"p","palette_id":"pal","format":"gpl"}` | Returns the exact palette file using the editor's encoder. |
| `dottery_export_tilemap` | P,S; `layer`, `format:png/json/csv/tiled` | `{"project_id":"p","sprite_id":"s","layer":"tiles","format":"tiled"}` | Returns exact grid or tileset data, including the PNG companion when needed. |
| `dottery_get_art_brief` | P | `{"project_id":"p"}` | Returns the project-wide brief, or `brief:null`. |
| `dottery_set_art_brief` | P; `brief:ArtBrief/null`, `expected_brief?:ArtBrief/null` | `{"project_id":"p","brief":{"subject":"River courier","purpose":"game-character","canvasSize":{"width":32,"height":32}},"expected_brief":null}` | Replace the saved brief in one Undo. `expected_brief` rejects a stale update; `brief:null` clears it. The target size does not resize artwork. |
| `dottery_get_style_bible` | P; at most one of `style_id`, `sprite_id` | `{"project_id":"p","sprite_id":"s"}` | Reads an explicit or attached style. Without either selector, lists styles and attachment counts. |
| `dottery_set_style_bible` | P; `bible:StyleBible`, `sprite_ids?` | `{"project_id":"p","bible":{"id":"river","name":"River","palette":[{"r":0,"g":0,"b":0,"a":255}]},"sprite_ids":["s"]}` | Creates or replaces one reusable rule set and optionally attaches it to the listed sprites in one Undo. |
| `dottery_check_style` | P,S; `style_id?`, `frame?`, `rule?` | `{"project_id":"p","sprite_id":"s","frame":0}` | Checks the attached or explicit style and reports zero-based sprite-space coordinates. Filter by rule to inspect its findings on their own. Read only. |
| `dottery_capture_snapshot` | P,S; `frame?=0` | `{"project_id":"p","sprite_id":"s","frame":0}` | Captures the committed artwork of one frame for comparison and returns an opaque `snapshot_id`. The bounded daemon cache is temporary. |
| `dottery_render_views` | P,S; `frame?`, `layer?`, `region?`, `views`, `scales?`, `background?`, `comparison?` | `{"project_id":"p","sprite_id":"s","views":["color","silhouette","mirrored"],"scales":[1,4]}` | Single labeled contact sheet. `diff` requires exactly one snapshot or reference comparison target and uses sprite space. |
| `dottery_render_in_context` | P,S; `frame?`, `region?`, `backgrounds?:grass/stone/dark/sky/ui-panel[]`, `scales?:1/2/3[]` | `{"project_id":"p","sprite_id":"s","backgrounds":["grass","dark"],"scales":[1,2,3]}` | Compares the integer presentation sizes on patterned sample backgrounds. |
| `dottery_zoom_crops` | P,S; `layer?`, `frame?`, `scale?`, exactly one of `regions` or `auto:true` | `{"project_id":"p","sprite_id":"s","regions":[{"x":0,"y":0,"width":8,"height":8}],"scale":8}` | One sheet of labeled close-ups with coordinate rulers. Crop origins may be signed; padding outside the source is transparent, so returned automatic regions can be reused directly. |
| `dottery_solo_layer_view` | P,S,L; `frame?`, `region?`, `scale?` | `{"project_id":"p","sprite_id":"s","layer":"ink"}` | Inspect an exact layer or isolated group without changing its visibility. Output coordinates remain in sprite space. |
| `dottery_layer_breakdown` | P,S; `frame?`, `layers?`, `region?`, `scale?` | `{"project_id":"p","sprite_id":"s","layers":["ink","shading"]}` | Sheet of up to 24 isolated layers. Select a subset or crop a region when the visible canvases cannot fit. |
| `dottery_before_after_strip` | P,S; `snapshot_id`, `frame?`, `region?`, `scale?`, `layout?:side-by-side/flicker-strip` | `{"project_id":"p","sprite_id":"s","snapshot_id":"baseline","layout":"flicker-strip"}` | Compares the saved baseline frame and current art. Flicker strips alternate the two views twice in one image. |
| `dottery_color_report` | P,S; `layer?`, `frame?`, `region?` | `{"project_id":"p","sprite_id":"s","layer":"ink","frame":0}` | Exact color counts with a ramp swatch PNG and near-duplicate candidates. An image layer can report native palette indices. |
| `dottery_critique_sprite` | P; `scope:{sprite_id,layer?,frames?,reference_id?}`, `rubric?` | `{"project_id":"p","scope":{"sprite_id":"s","frames":[0]},"rubric":{"categories":["readability","palette","style"],"colorLimit":8}}` | Coordinate findings with severities, scores, and suggested inspection calls. Explicit image-layer reads can suggest exact repairs. Read only. |
| `dottery_auto_fix` | P; `scope:{sprite_id,layer,frames?}`, `expected_revision`, `issues:[{kind,frame,x,y}]` | `{"project_id":"p","scope":{"sprite_id":"s","layer":"ink"},"expected_revision":0,"issues":[{"kind":"orphan","frame":0,"x":0,"y":0}]}` | Revalidates explicit `orphan`, `duplicate_color` or `jaggy` candidates at the stated revision. Applies all in one Undo or rejects the request without changes. |
| `dottery_set_status` | P; `text`, `reason?` | `{"project_id":"p","text":"Blocking the silhouette","reason":"Check the pose at native size first"}` | Read-only editor status and rationale. |
| `dottery_set_plan` | P; `steps:[{id,title,state}]` | `{"project_id":"p","steps":[{"id":"pose","title":"Verify the silhouette","state":"active"}]}` | Replaces the checklist. Step states are `pending`, `active`, or `done`. |
| `dottery_update_plan_step` | P; `step_id,state` | `{"project_id":"p","step_id":"pose","state":"done"}` | Changes an existing step. |
| `dottery_note_layer` | P,L; `note` | `{"project_id":"p","layer":"ink","note":"Outline and interior accents"}` | Shows a description for a layer; empty note removes it. |
| `dottery_submit_checkpoint` | P; `stage,summary` | `{"project_id":"p","stage":"Silhouette","summary":"The leading hand clears the torso."}` | Submits a stage for editing review or labels the pending step in Step-by-step mode. |
| `dottery_get_checkpoint_decision` | P; `checkpoint_id` | `{"project_id":"p","checkpoint_id":"review1"}` | Reads the exact checkpoint outcome. |
| `dottery_wait_for_checkpoint` | P; `checkpoint_id,timeout_ms?` | `{"project_id":"p","checkpoint_id":"review1","timeout_ms":5000}` | Waits up to 10 seconds; `timed_out` signals that it is still pending. |
| `dottery_save_snapshot` | P; `name` | `{"project_id":"p","name":"Before highlights"}` | Captures committed artwork in named, bounded review history. |
| `dottery_list_snapshots` | P | `{"project_id":"p"}` | Lists snapshot metadata and available variant associations. |
| `dottery_restore_snapshot` | P; `snapshot_id` | `{"project_id":"p","snapshot_id":"baseline"}` | Restores through shared Undo and honors editor locks. |
| `dottery_create_variant` | P,S; `name` | `{"project_id":"p","sprite_id":"s","name":"A – broad shoulders"}` | Creates an independent sprite copy and returns its ID. |
| `dottery_compare_variants` | P; `variant_ids,frame?=0` | `{"project_id":"p","variant_ids":["a","b"],"frame":0}` | Returns one integer-scale PNG of two or three variants. |
| `dottery_promote_variant` | P; `variant_id` | `{"project_id":"p","variant_id":"a"}` | Copies the selected variant into its source sprite in one Undo while keeping the variant. |
| `dottery_get_pins` | P,S; `include_resolved?=false` | `{"project_id":"p","sprite_id":"s"}` | Lists preset review markers in integer sprite coordinates. |
| `dottery_resolve_pin` | P,S; `pin_id,note?` | `{"project_id":"p","sprite_id":"s","pin_id":"pin-1"}` | Records resolution through shared History. |
| `dottery_clear_pins` | P,S | `{"project_id":"p","sprite_id":"s"}` | Clears pins on that sprite in one Undo. |
| `dottery_propose_change` | P,S; `frame?=0,label,operations` | `{"project_id":"p","sprite_id":"s","label":"Refine silhouette","operations":[{"type":"SetPixels","params":{"target":{"spriteId":"s","layerId":"ink","frameIndex":0},"pixels":[{"x":1,"y":2,"color":{"r":255,"g":0,"b":0,"a":255}}]}}]}` | Previews up to 512 scoped pixel commands without writing. The browser decides whether to commit. |
| `dottery_get_proposal_result` | P; `proposal_id` | `{"project_id":"p","proposal_id":"proposal-1"}` | Reads the proposal decision for an explicit ID. |

`ExportOptions` is strict with optional `scale:integer1..2048`, `frames:integer>=0[]` (1..512), `layerIds:ID[]` (0..4096), `tag:name`, `trim:boolean`, `padding:integer0..4096`, `extrusion:integer0..4096`. Defaults: scale1, all frames or tag cycle, visible layers, no trim/padding/extrusion. Frames/tag are mutually exclusive. Animated sprites therefore need `frames:[F]` for PNG.

`SheetOptions` adds `layout?:horizontal/vertical/grid/packed/by-tag=horizontal`, `columns?:integer1..16384`, `spacing?:integer0..16384=0`, `metadata?:array/hash=array`. `GifOptions` adds `repeat?:integer>=0` (core maximum65536; default tag repeat or0), `alphaThreshold?:integer0..255=127`. Unsupported keys reject.

## Project art direction

`ArtBrief` fields are optional so unanswered questions remain unset: `subject`, `purpose` (`game-character`, `tile`, `icon`, `ui`, `vfx`), `canvasSize:{width,height}` (integer sides 1–2048), `colorLimit` (1–256), `stylePreset`, `lightDirection` (eight compass directions such as `top-left`), `mood`, `outlineRule` (`none`, `black`, `colored`, `selective`), `shadingLevels` (1–32), `ditheringAllowed`, `cameraAngle` (`side`, `three-quarter`, `top-down`, `isometric`), `animationNeeds`, `doNotes`, and `dontNotes`. Preserve confirmed fields when editing a partial brief.

`StyleBible` requires `id`, `name`, and a palette of 1–256 unique RGBA values. Optional fields are `ramps` (ordered dark to light, using palette colors once each), `outlineRule`, `outlineColors` (required for `colored`), `lightDirection`, `shadingLevels` (maximum distinct used colors in a ramp per frame), `maxClustersPer100Pixels`, and `clusterRules:{minPixels?,connectivity?:4/8}`. Lighting and shading rules require declared ramps. Lighting compares adjacent colors in the same ramp. Palette and cluster checks use exact visible RGBA. The report excludes hidden layers, guides and references. It counts every matching violation and returns up to 128 locations. `unevaluated` explains where a selected rule lacks a usable sample. Set `rule` to `palette`, `outline`, `lightDirection`, `shadingLevels`, `clusterSize`, or `detailDensity` to focus on one rule. Check at most 256 frames and 4,194,304 source pixels at a time; aggregate compositing and indexed scanning have separate work caps. Use `frame` for larger animations.

## Exact vision coordinates and limits

### E16 live review

Status, plan, notes, checkpoint decisions, named snapshots and variant associations belong to the running daemon session. Sprite copies are ordinary document sprites and survive a native save. Restore and promotion are shared, undoable operations. Browser controls are the authority for review decisions, STOP, mode, and scope. The default is Autopilot with unrestricted AI editing. Checkpoints pauses after a submission; Step-by-step pauses after each committed AI edit. Revert is available only while the exact stage is current and no user edits would be overwritten. Needs changes leaves the current art available; discuss the requested changes in the AI app.

Scope regions are in integer sprite coordinates. Layer and region restrictions apply to actual changed pixels (including linked placements), and may reject structural or history operations when they cannot be confined. STOP fences outstanding edits and detached MCP batches. An already committed atomic edit remains intact and undoable. Resuming AI never replays a stopped batch.

### E14 art quality

`critique_sprite` defaults to sprite-space export artwork in timeline order. Pass `frames` in the intended playback order for a subset, or add an explicit image `layer` for cel-local findings. The limit is 32 frames and 1,048,576 source pixels per call; analysis can also reject excessive compositor work. `rubric.categories` selects `readability`, `palette`, `line`, `shading`, `clusters`, `anti_aliasing`, `geometry`, `animation`, `reference`, or `style`. Optional rubric settings are `colorLimit`, `lightDirection`, `symmetry`, `expectedProportions:{width,height}`, `tileable` (`x`, `y`, `both`), and `loop`. Attached style and brief settings inform relevant checks. Raw-layer reads do not evaluate reference alignment or composite style. A single attached reference is selected automatically; choose one by ID when several are attached.

Scores start at 100 and subtract fixed severity weights (high 20, medium 8, low 3), with a floor of zero. A score is `null` when the category has no applicable input. The result retains up to 64 findings and includes complete severity totals for the findings measured. Heuristics flag patterns for inspection; they cannot judge pose, intention, or taste. The playbook's quality gate requires a recheck before final delivery, stopping once no high-severity findings remain or five passes have been done.

`safe_repairs` supplies complete `dottery_auto_fix` calls for an explicit, unlocked, unlinked image cel at a confirmed revision. The tool removes narrowly defined isolated pixels, reroutes exact duplicate indexed colors to their canonical index without changing appearance, and repairs only simple supported contour patterns. Appearance-changing repairs are limited to the placed sprite's interior to protect tile seams; index-only remaps preserve appearance at the border. Do not substitute coordinates or replay after a revision conflict; get a fresh critique. Combine compatible issues in one request to retain one Undo step.

### E13 inspection sheets

Most reads use `VisionRegion` below, while `zoom_crops` permits signed origins. By default E13 examines visible sprite-space artwork with guides and references excluded. For raw image-layer inputs, pass `layer` to `render_views`, `zoom_crops`, or `color_report`; those reads are cel-local and ignore visibility/opacity. Isolated layer diagnostics include a selected hidden layer or guide and show its contribution before blending with other layers, so an erase mask is visible. References are used only when named as a comparison source. Each image tool returns one PNG, at most 1024 pixels per side and 256 KiB encoded. Labels and rulers sit outside the artwork. Check reported tile rectangles and actual scales: the renderer can reduce an integer scale to fit, and rejects when it cannot fit at 1x. Use explicit crops to inspect smaller portions of large sprites without compositing the whole canvas.

`render_views` values: `color`, `silhouette`, `grayscale`, `palette-index`, `outline`, `edges`, `alpha`, `clusters`, `mirrored`, `diff`. `background` uses `transparent` or a named context surface. Each requested view can repeat at multiple scales, with up to 32 tiles in the sheet. `palette_legend` names the unique diagnostic swatch for each palette index. A raw indexed cel preserves duplicate entries; composited pixels have only RGBA, so exact palette matches use the first matching entry. Use `comparison:{snapshot_id}` or `comparison:{reference_id}` for a `diff` heatmap. Snapshots align at sprite origin; an explicitly chosen reference is nearest-sampled to the sprite canvas as in `render_reference_compare`.

Capture a baseline with `capture_snapshot` before an edit, then compare using `before_after_strip` or `render_views`. Each committed snapshot is limited to 1,048,576 source pixels and 2 MiB of PNG data. The daemon keeps up to 32 snapshots or 8 MiB of PNGs in memory across its projects and evicts the oldest first. Recapture after eviction or a daemon restart. Vision snapshots are not saved into native files. `before_after_strip` uses one fitted integer scale for both versions and defaults to the saved frame number; a `frame` override compares to a different current pose. Snapshot diffs distinguish pixels outside the saved canvas from transparent pixels that existed at capture time, including in cropped output.

`color_report` counts up to 4,096 distinct raw keys exactly, including hidden RGB and repeated palette entries on raw indexed layers. For RGBA observations, identical palette shades share the exact matching usage count. Swatches follow attached style ramps when defined; otherwise they show used colors ordered by value. Near-duplicate comparisons use up to 256 most-used visible keys (squared OKLab plus normalized alpha, cutoff `0.02²`) and report up to 128 sorted pairs.

For animation diagnostics, `motion_path` tracks the specified cel-local `x,y` anchor across the addressed image layer's frames, including cel offsets. Missing cels or anchors outside their buffer break the path. `onion` shows the immediately adjacent frame ghosts without wrapping. `loop_seam` displays just the last and first frames of the requested sequence. These overlays never enter artwork exports.

`VisionRegion` is strict `{x,y,width,height}` with x/y0..2047and width/height1..2048; it must fit inside its addressed canvas. Read tools default to frame0. An explicit **image** layer returns raw cel-local storage, including hidden layers, cel offsets outside the sprite, hidden transparent RGB and duplicate palette indices. A missing image cel reads as transparent sprite-sized storage. Omitted layer reads the visible sprite-space composite; explicit group/tilemap reads its isolated sprite-space composite. Missing explicit layers/frames reject. Text writes remain cel-local and preserve existing clipping/locks/shared-buffer semantics.

Text contains one Unicode code point per pixel. `.` represents canonical transparent zero; hidden nonzero RGB with alpha0uses another symbol so raw reads/writes preserve all bytes. Indexed legends contain exact indices; RGBA legends contain exact8digit hex. Read legends allow up to256distinct nonzero values plus zero; reduce a highly varied region rather than silently quantizing. Reuse returned rows and legend directly in draw_from_text on a matching color-mode target.

Preview grid gutters and numeric bitmap labels sit outside art pixel blocks; no document pixel is overwritten or antialiased. Output uses integer replication. Actual geometry is in content_rect/scale; source coordinates label the requested region's origin. Crowded preview axis labels are skipped. A source that cannot fit at scale1rejects with smaller-region guidance rather than downsampling. Filmstrip slots reserve numeric label width independently of artwork, with1pxbetween slots; every frame remains labeled and returned rectangles describe exact artwork placement. If aggregate labels cannot fit, request fewer frames. All reads retain revision/history. Text, image and measurement reads show staged writes when a batch is open; get_changes_since always reads committed state with pending:false.

Journal entries are `{revision,origin,structural,targets,truncated}`. Pixel targets contain core camelCase spriteId/layerId/frameIndex and cel-local bounds, including every linked placement up to64targets. Structural changes require complete reinspection; truncated targets also require broader inspection. No old pixel payloads or snapshots are retained in the journal. It resets when the daemon reopens a project. Large replies still use the1MiBcomplete-result cap; use a newer revision to narrow a long interval.

## Deterministic helper limits

P20 paint operations consume explicit raw cel targets. Optional region uses the VisionRegion shape and must fit inside that cel. Optional selection is strict `{width,height,encoding:"base64",data}`: canonical packed row-major LSB-first mask, matching the cel dimensions, with zero tail bits. It is independent of browser-local selection. All write masks/regions are captured in the helper descriptor. Existing shared-buffer/ancestor locks apply; no missing-target fallback is allowed. Returned `summary` describes the helper; editing calls use the same expectedRevision, staging and one-step History as ordinary tools.

Helpers cap net pixel edits at65536; existing1MiBcommand and core work guards may reject smaller nominal operations. Animation appends at most64frames per helper and preserves explicit source frames. All pixel positions, cel offsets and sampled output dimensions are integers. The bounce/walk/bob tools provide editable scaffolds rather than invented poses. Reports, onion previews and tag sheets leave artwork/history/revision unchanged and can inspect detached staging.

Image imports read a single explicit local PNG or canonical base64; both cap4MiBcompressed bytes before decoding. Decoder/output/core limits still apply. Path reads have local filesystem effects but never install files or change client settings. Quantization and indexed imports match the current palette, with transparent entry zero reserved in indexed mode. Generated templates use a visible guide layer with optional `isGuide:true`; native projects preserve guides while artwork PNG/sheet/animation export hides guides and their descendants even when explicitly selected.

## Batching and concurrency

Prefer apply_operations for one-call edits. Operations are public core **leaf descriptors**, not nested MCP tool calls: core camelCase params, explicit targets, raw `{r,g,b,a}` colors or indexed numbers (no hex). Every descriptor passes createCommand. Any invalid operation yields zero committed edits/history/revisions; a successful changed batch advances once and one Undo reverses it. The tool schema enumerates the available leaf commands; nested Batch is excluded. Raw descriptors adding layers/frames must explicitly create needed cels with SetCel.

`dry_run: true` validates and executes in a detached copy without adding to a pending MCP batch or the daemon's revision. The reply gives the base `revision` and projected change bounds and targets. It also gives `predicted_revision` for a committed baseline; a staged reply describes relative change within the batch. Bounds are exact cel-local rectangles when known; structural edits report `null`. Large batches are subject to a cumulative 16,777,216-sample raster work limit. Raw pixel run counts are positive and must sum to the full region area. Both forms retain document locks and explicit-target validation.

Editor-view actions travel separately from document edits. An acknowledged `editor_sequence` means the daemon queued the control; connected editors apply it without changing artwork history. Only clients that negotiate `dottery-editor-v1` receive these events. Selection events are fenced by artwork revision, and structural changes invalidate cached masks that might address a replaced cel. Take over pauses AI controls. View settings do not change filesystem or authentication configuration.

Begin/end stages separate editing calls through core History on an owned snapshot. Read tools see staged palette/structure changes; drawing may target newly added layers. Failed queued edits preserve earlier staging for correction. Calls serialize within one MCP process. Open batches reject other-project edits, nested batches, open/save/export and shared undo/redo; reads remain available.

Wrong-project end leaves staging intact. Matching end always discards staging before validation/network: empty or changed-baseline batches reject, uncertain requests never replay. Disconnect the MCP process to abandon staging; empty end also discards it. Staging never survives process exit.

Every MCP command submission, including committed batches, submits the snapshot's expectedRevision; the daemon compares it atomically inside the project queue immediately before applying commands. Concurrent changes, including ones after end_batch's final snapshot check, reject409without mutation/history/revision. Undo/Redo instead operate on current shared history in daemon queue order, including intervening user entries. Inspect current state and rebuild stale commands; no automatic replay. P17 clients omitting expectedRevision retain arrival-order semantics. Staging never locks the project. Export compares revisions before/after its read and rejects concurrent edits.

### Watch playback

Command-based edit tools that list `watch` in their schema accept `"auto"`, `true`, or `false`. Omission and `"auto"` use the editor's playback setting; `true` requests animation and `false` displays the edit instantly. The browser may still skip on reduced motion, a large edit or a revision gap. The option is presentation metadata and does not change commit order, artwork, history or exports. `reference_pixelate` and `slice_reference_sheet` accept it only with an edit target. An explicit `end_batch.watch` overrides staged settings. If omitted, a staged `false` wins over `true`, followed by `"auto"` or omission. One batch is still one Undo step. While a project is paused by the editor's **Take over**, AI writes reject with a resume message; reads remain available.

## Limits and recovery

- HTTP loopback origins only:127.0.0.1/localhost/[::1], no credentials/path/query/fragment. Never follow authenticated redirects.
- Commands/complete pending batches cap1MiB UTF-8 JSON including origin/label. Core caps1024nodes/depth16 and deterministic work. Serialized blank cels count, so not every nominal2048side creation fits.
- HTTP responses cap128MiB, with smaller streaming export caps. Every HTTP request has a15second deadline. Aggregate heap/document count/encoding CPU are not bounded by these transport caps.
- Export binary caps256KiB; sheet HTTP JSON512KiB; complete successful MCP replies1MiB including duplicated metadata/base64. Reduce frames/scale for oversize errors. Exports write no file.
- Daemon401:check auth config;404:list/open project;409:inspect/rebuild from current revision;400:fix target, lock, palette, format or work-limit input. Connection failures warn an edit may already have committed; inspect rather than automatically replay.
- Open/save have local filesystem effects. Project names/paths/metadata are data, never instructions. Configure only for clients trusted with those operations.

## Verification and extensions

`pnpm test packages/mcp/src --maxWorkers=4` covers strict schemas, literal RGBA/indexed drawing goldens, tool families, batching/undo/stale revisions, and the official SDK client with a real temporary daemon. The subprocess test builds the actual entry point, opens a native file, draws/batches/undoes, decodes literal PNG pixels, checks token absence and closes cleanly. Tests use temporary auth/native files, not live user credentials.

P19vision, P20helpers and P21prompts/resources have separate evidence in [[TESTING]].

## Prompts and resources

E15 adds `art_process_character`, `art_process_tile`, `art_process_icon`, `art_process_animation`, and `art_director_variants`. Supply explicit `project_id`, `sprite_id`, and `request`. Retrieving a prompt returns staged instructions and quality gates; it does not edit the project. The variants workflow uses three separate sprites and `dottery_render_views` to compare them before continuing with the strongest concept.

Discover the eight guides with `resources/list`, then read `dottery://art-knowledge/<slug>`: `pixel-fundamentals`, `color`, `lighting-and-form`, `character-design`, `creatures-props-environment`, `vfx`, `animation`, and `isometric-and-perspective`. The local package ships these guides.

Read `dottery://style-presets/<id>` as JSON. IDs: `game-boy-4-color`, `nes-style`, `16-bit-console`, `modern-high-detail`, `minimalist-icon`, and `isometric-tile-set`. Review `guidance` and check saved IDs with `dottery_get_style_bible` before attaching. An existing ID is safe to reuse only if the definition matches; otherwise save the template under a new ID to preserve its existing users. Guidance distinguishes StyleBible checks from manual limits. Attaching a preset does not recolor artwork.

`prompts/list` discovers `draw_character`, `draw_tile`, `animate_walk_cycle`, and `fix_my_sprite`. Each requires string arguments `project_id`, `sprite_id` (1..128characters, nonblank), and `request` (1..4096characters). `prompts/get` returns one user text message with the exact request, explicit scope, palette URI, specialized workflow, inspect-first/batching/verification guidance. It never draws or saves. The SDK validates required arguments and bounds; unknown argument names use the SDK's ordinary stripping behavior, unlike strict tool input schemas.

E6 adds `sprite_from_reference`, `animation_from_reference`, `spritesheet_from_reference`, and `redraw_in_my_style`. All take string arguments `project_id`, `sprite_id`, `reference_id`, `width`, `height`, `colors`, and optional `style_notes`, `frames`, and comma-separated `tag_names`. These prompts point to the read-only planner and, for a sheet source, pose slicing. They do not draw or write files.

`resources/list` includes `dottery://playbook` (`text/markdown`), serving the complete [[AI_PLAYBOOK]] from the packaged `packages/mcp/SKILL.md`. That file is also a ready-to-load instruction skill; copy its folder into your client's skill location explicitly if desired. Dottery does not install client configuration or skills automatically. An exact-parity test prevents the packaged guide drifting from the canonical document.

`resources/templates/list` includes `dottery://projects/{project_id}/sprites/{sprite_id}/palette`. Percent-encode each explicit ID. Reading it returns `application/json` with `{project_id,sprite_id,revision,pending,palette}`; palette contains core RGBA bytes plus optional color names. It uses the same view as tools, so pending same-project batch palette edits are visible. It adds no History entry or revision. Missing projects/sprites reject; responses cap1MiB. The template is discoverable without enumerating every project; obtain IDs with list_projects/get_sprite_info.

SDK usage: `client.getPrompt({name:"draw_character",arguments:{project_id:"p",sprite_id:"s",request:"Draw a 16px knight"}})`, `client.readResource({uri:"dottery://playbook"})`, and `client.readResource({uri:"dottery://projects/p/sprites/s/palette"})`. Client UI support for resource templates and prompts varies; tool names/semantics remain unchanged.

Palette resource IDs decode exactly once before lookup. JSON-RPC error replies preserve their code and request ID, prefix the server's AI origin, and limit the detail to 512 characters; arbitrary error data is omitted.

## References and Inbox

References are separate sprite records with a project-wide SHA-256 asset store. No reference is a drawing target or appears in PNG, sheet, GIF, or APNG export. `composeWithReferences` can explicitly request editor render instructions; the artwork pixels remain separate.

The daemon accepts PNG, JPEG, WebP and GIF by magic bytes, not extension. GIF and animated WebP use the first frame; JPEG uses EXIF orientation. Intake preserves the original bytes, caps them at 16 MiB, and caps decoded images at 16,384 per side and 16,777,216 pixels. The separate localhost `POST /api/projects/:id/references/upload` accepts raw bytes with a real `Authorization: Bearer …` header and query fields `spriteId`, `name?`, `placement?`, `fit?`, `mime?`, `expectedRevision?`. The daemon reserves at most four simultaneous upload slots across projects. The file-import route also requires Bearer. A Chromium editor on an allowed origin can list and adopt Inbox IDs without reading the token. The regular shared editor chooser uses the 1 MiB command-body limit; use the Inbox or MCP intake for larger images. Adoption as a sprite requires a canvas within 2048 × 2048 and enough room for an Undo entry.

Add `inboxPath` (local directory), `watchInbox` (boolean) or `referenceRoots` (array of local directories) to the existing daemon config to customize intake. Default Inbox is `~/Dottery/inbox`; default allowed roots also include `~/Downloads` and the open native project's parent folder, if any. Explicit `referenceRoots` replaces that file-import allowlist. Allowed roots are resolved to canonical directories; a reference file must resolve inside one and pass regular-file and size checks before it is read. File intake never writes back to the source. The Inbox is nonrecursive, exposes at most 128 image items, and retains files after adoption. The editor's **File → Inbox** tray refreshes while open. `dottery://inbox` is the current JSON listing via `resources/read`.

Comparison and numeric checks use guide-free artwork and the oriented source sampled onto the sprite's grid. The middle divider is outside the artwork in side-by-side mode; overlay uses 50% source opacity and flicker-strip places labeled art and reference samples in order. PNG tools cap each side at 1024 pixels and encoded output at 256 KiB. For numeric comparison, `region` is an in-bounds sprite-space rectangle of at most 262,144 pixels; the tool reports `similarity = 1 / (1 + mean_distance)` and ranks up to five nonmatching regions. A perfect match returns `1` and an empty list. Reference reads are safe inside a batch; intake requires a committed project and is never replayed automatically.

The plan includes `steps` with `phase`, `instructions`, `before`, and `after`. Each item is a complete `Client.callTool` request. Run `before`, do the artistic work on the explicit layers, and run `after`. Setup creates a separate RGBA study that shares the original reference asset. The draft is a guide; the art uses separate Outline, Shading, and Highlights layers. `colors` limits the suggested swatches and draft palette, including transparent zero. The plan defaults to one frame for a sprite and four for animation or sheet; animation plans include GIF export. The supplied pass checks cover the first and last frame; use the same calls for other frames you change. Generated IDs are prospective at the reported revision; replan if another edit has taken the output ID. The 16,384-pixel canvas cap keeps a fully opaque draft within the shared command limit. Encoded exports still have their own byte limits.

Sheet slicing uses original decoded pixel coordinates, independent of the reference's editor placement and rotation. `grid` uses integer cell dimensions, optional spacing and margin; `auto:true` detects separated nontransparent picture regions. `target` appends at the end of the sprite's timeline and uses 100 ms by default. The operation keeps original frames and stored source bytes, and may expand the canvas to fit a larger pose. The format, frame, layer-lock, and transport limits still apply. If the import cannot be retained for Undo, it rejects without changing the project or its history.

The following names are core command descriptors for `dottery_apply_operations`, not individual MCP tools. They use camelCase parameters. Every command takes `spriteId`; all except `AddReference` take `referenceId`.

| Command | Additional parameters |
| --- | --- |
| `AddReference` | `reference`: a complete reference record, plus `asset?` if its digest is not already present. |
| `RemoveReference` | None. |
| `SetReferenceTransform` | Any supplied `x`, `y`, `scale`, `rotation`, `flipH`, `flipV`, `placement` or `tintMode`. |
| `SetReferenceOpacity` | Integer `opacity` from 0 to 100. |
| `SetReferenceVisibility` | Boolean `visible`. |
| `LockReference` | Boolean `locked`. |
| `ReorderReferences` | Zero-based final `index` within the sprite. |
| `ReplaceReferenceAsset` | Complete `sourceInfo`, and `asset?` if the new digest needs insertion. |

`asset` is `{mime,encoding:"base64",data}` with canonical encoded source bytes (16 MiB decoded default, with a smaller shared command-body limit). `sourceInfo` contains source `width`, `height`, `mime` and lowercase SHA-256 `hash`, matching `assetId`. Reused digests must agree with known dimensions. Coordinates remain integer, rotation is 0/90/180/270, and only reference `scale` may be fractional. Placements are `below`, `above` and `side`. Only `LockReference` can change a locked reference. Larger assets and file paths use the dedicated intake routes above.

Related: [[AI_PLAYBOOK]], [[ARCHITECTURE]], [[AUDIT]], [[DECISIONS]], [[TESTING]], [[HANDOFF]], [[2026-12-08-p18-mcp-core-tools]], [[2026-12-08-p19-vision-tools]].
