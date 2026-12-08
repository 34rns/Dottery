---
name: dottery-mcp-tools
description: MCP tool contract, exact vision, batching, errors and local client setup
tags: [dottery, mcp, contract]
updated: 2026-12-08
---
# MCP tools

P18 provides32tools; P19 adds10vision tools through the official SDK1.32.2 and strict Zod4schemas for42total. Recorded P19 checks pass; publication is pending and [[HANDOFF]] owns acceptance/publication status. The stdio process bridges to the daemon, which owns committed projects/history. SDK1.x uses classic MCP through2025-11-25. P21registered prompts/resources remain planned.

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

`--config PATH` optionally selects the daemon's existing auth file. Default: platform config's `dottery/daemon.json` (`APPDATA` when set, otherwise `~/.config`). MCP reads at most1KiB and never creates/changes it. Start the daemon first. Never put its token in arguments, URLs, tool inputs or client config. `--name` defaults to `mcp`:1–96ASCII letters/digits/dot/underscore/hyphen. Duplicate/unknown/missing flags reject. `--help` and startup errors use stderr; stdout is protocol-only.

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
| `dottery_open_project` | `path:string(1..4096)` | `{"path":"art.dottery"}` | Missing/invalid native file, loaded ID, open batch. Relative paths use daemon cwd. Returns `project_id` and sprites. |
| `dottery_create_sprite` | P; `width,height:1..2048`, `colorMode:"rgba"\|"indexed"`, `palette_id`, `name?` | `{"project_id":"p","width":16,"height":16,"colorMode":"rgba","palette_id":"pal"}` | Missing palette, invalid indexed zero, command cap. Returns generated `sprite_id,layer,frame:0`. |
| `dottery_save_project` | P; `path?:string(1..4096)` | `{"project_id":"p","path":"art.dottery"}` | No remembered path, write failure, open batch. Atomic native save can replace existing file. |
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
| `dottery_set_frame_duration` | P,S; `frame,duration_ms:integer>=1` | `{"project_id":"p","sprite_id":"s","frame":0,"duration_ms":120}` | Missing frame/nonpositive/fractional duration. |
| `dottery_create_tag` | P,S; `name,from,to:integer>=0,direction?:forward/reverse/pingpong=forward,repeat?:integer>=0=0` | `{"project_id":"p","sprite_id":"s","name":"Walk","from":0,"to":1,"direction":"pingpong"}` | Duplicate name/reversed/out-of-range inclusive bounds; repeat counts total cycles. |
| `dottery_get_palette` | P; `palette_id` | `{"project_id":"p","palette_id":"pal"}` | Missing palette; entries `{index,hex,name?}` use exact8digit RGBA. |
| `dottery_set_palette` | P; `palette_id,colors:hex[]` (1..256), `name?,remap?:integer(0..255)[]` (1..256) | `{"project_id":"p","palette_id":"pal","colors":["#0000","#f00","#0f0"]}` | Opaque indexed zero, incomplete remap, used-color loss/lock; affects every indexed user. |
| `dottery_add_color` | P; `palette_id,color:hex` | `{"project_id":"p","palette_id":"pal","color":"#00f"}` | Missing/full palette/shared-user validation. |
| `dottery_replace_color` | P,S,L,F; `from:C,to:C` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"from":"#f00","to":"#0f0"}` | Missing cel/invalid indexed color/shared lock; exact replacement. |
| `dottery_undo` | P | `{"project_id":"p"}` | Open batch/protected replay; shared history includes user entries, empty stack no-op. |
| `dottery_redo` | P | `{"project_id":"p"}` | Same protections; empty stack no-op. |
| `dottery_begin_batch` | P; `label` | `{"project_id":"p","label":"Outline pass"}` | Nested/open batch/missing project; captures revision and detached staging. |
| `dottery_end_batch` | P | `{"project_id":"p"}` | No/mismatched/empty/stale batch, core failure, uncertain network result. |
| `dottery_apply_operations` | P; `label?:string="AI operations",operations:{type,params}[]` (1..512) | `{"project_id":"p","operations":[{"type":"RenameLayer","params":{"spriteId":"s","layerId":"l","name":"Ink"}}]}` | Unknown/Batch type, strict core params, size/work/target/lock; one atomic Batch. |
| `dottery_export_png` | P,S; `options?:ExportOptions` | `{"project_id":"p","sprite_id":"s","options":{"frames":[0],"scale":2}}` | Multiple frames, size/work/open batch/concurrent revision; MCP PNG image. |
| `dottery_export_spritesheet` | P,S; `options?:SheetOptions` | `{"project_id":"p","sprite_id":"s","options":{"layout":"grid","columns":2}}` | Grid without columns, invalid selection/size; PNG image and actual Aseprite JSON metadata. |
| `dottery_export_gif` | P,S; `options?:GifOptions` | `{"project_id":"p","sprite_id":"s","options":{"repeat":1}}` | Invalid selection/repeat/size; embedded `image/gif` resource blob. Binary alpha/quantization/centisecond timing apply. |
| `dottery_get_region_text` | P,S; `layer?,frame?:integer>=0=0,x,y:integer0..2047,width,height:integer1..2048` | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"x":0,"y":0,"width":8,"height":8}` | At most4096pixels; returns rows, legend, color_mode, region and pending state. Region must be inside the addressed canvas. |
| `dottery_draw_from_text` | P,S,L,F; `x,y`, `rows:string[]` (1..2048; each1..8192UTF-16units), `legend:record<string,C>` (at most257entries) | `{"project_id":"p","sprite_id":"s","layer":"l","frame":0,"x":0,"y":0,"rows":["RR",".R"],"legend":{"R":"#f00",".":"#0000"}}` | Nonrectangular/unknown/unsafe/multiple-code-point symbols, invalid color, decoded width>2048or total>4096pixels reject. Transparent symbols clear. One undo step. |
| `dottery_render_preview` | P,S; `layer?,frame?:integer>=0=0,region?:VisionRegion,scale?:integer1..2048,grid?,labels?:boolean=false,label_every?:integer1..2048=8` | `{"project_id":"p","sprite_id":"s","scale":8,"grid":true,"labels":true}` | PNG image plus actual width,height,scale,content_rect;1024side/256KiBbinary caps. Explicit scale reduces to fit; omitted scale chooses up to16. |
| `dottery_get_bounding_box` | P,S; `layer?,frame?:integer>=0=0,region?:VisionRegion` | `{"project_id":"p","sprite_id":"s","layer":"l"}` | Positive-alpha/nonzero-index bounds, or null. Coordinates relative to region. |
| `dottery_count_colors` | Same read parameters | `{"project_id":"p","sprite_id":"s","layer":"l"}` | Exact first-seen `{color,count}` entries including transparent values; at most4096distinct values. |
| `dottery_find_color` | Read parameters; `color:C,limit?:integer1..4096=4096` | `{"project_id":"p","sprite_id":"s","layer":"l","color":"#f00","limit":32}` | Exact count, points and truncated; point coordinates relative to region. Composite index input expands palette RGBA. |
| `dottery_check_symmetry` | Read parameters; `axis:"x"\|"y",limit?:integer1..4096=4096` | `{"project_id":"p","sprite_id":"s","axis":"x"}` | Reflect x or y about the requested region's center (whole addressed canvas when omitted). Counts every mismatched pixel, including both sides. Exact byte equality. |
| `dottery_diff_regions` | P,S; `before,after:{layer?,frame?:integer>=0=0,region?:VisionRegion}`, `limit?:integer1..4096=4096` | `{"project_id":"p","sprite_id":"s","before":{"frame":0},"after":{"frame":1}}` | Compare current regions; modes/dimensions must match. Returns exact count, region-relative bounded points and truncated. |
| `dottery_get_changes_since` | P; `revision:integer>=0` | `{"project_id":"p","revision":4}` | Committed journal summaries from the newest128revisions, excluding staging. Expired/future cursors reject409with resync hint. |
| `dottery_render_filmstrip` | P,S; `frames:integer>=0[]` (1..32), `scale?:integer1..2048` | `{"project_id":"p","sprite_id":"s","frames":[0,1,2],"scale":4}` | PNG with numeric frame labels and frame placements. Horizontal1pxgaps,12pxtop margin;1024side/256KiBbinary caps. |

`ExportOptions` is strict with optional `scale:integer1..2048`, `frames:integer>=0[]` (1..512), `layerIds:ID[]` (0..4096), `tag:name`, `trim:boolean`, `padding:integer0..4096`, `extrusion:integer0..4096`. Defaults: scale1, all frames or tag cycle, visible layers, no trim/padding/extrusion. Frames/tag are mutually exclusive. Animated sprites therefore need `frames:[F]` for PNG.

`SheetOptions` adds `layout?:horizontal/vertical/grid/packed/by-tag=horizontal`, `columns?:integer1..16384`, `spacing?:integer0..16384=0`, `metadata?:array/hash=array`. `GifOptions` adds `repeat?:integer>=0` (core maximum65536; default tag repeat or0), `alphaThreshold?:integer0..255=127`. Unsupported keys reject.

## Exact vision coordinates and limits

`VisionRegion` is strict `{x,y,width,height}` with x/y0..2047and width/height1..2048; it must fit inside its addressed canvas. Read tools default to frame0. An explicit **image** layer returns raw cel-local storage, including hidden layers, cel offsets outside the sprite, hidden transparent RGB and duplicate palette indices. A missing image cel reads as transparent sprite-sized storage. Omitted layer reads the visible sprite-space composite; explicit group/tilemap reads its isolated sprite-space composite. Missing explicit layers/frames reject. Text writes remain cel-local and preserve existing clipping/locks/shared-buffer semantics.

Text contains one Unicode code point per pixel. `.` represents canonical transparent zero; hidden nonzero RGB with alpha0uses another symbol so raw reads/writes preserve all bytes. Indexed legends contain exact indices; RGBA legends contain exact8digit hex. Read legends allow up to256distinct nonzero values plus zero; reduce a highly varied region rather than silently quantizing. Reuse returned rows and legend directly in draw_from_text on a matching color-mode target.

Preview grid gutters and numeric bitmap labels sit outside art pixel blocks; no document pixel is overwritten or antialiased. Output uses integer replication. Actual geometry is in content_rect/scale; source coordinates label the requested region's origin. Crowded preview axis labels are skipped. A source that cannot fit at scale1rejects with smaller-region guidance rather than downsampling. Filmstrip slots reserve numeric label width independently of artwork, with1pxbetween slots; every frame remains labeled and returned rectangles describe exact artwork placement. If aggregate labels cannot fit, request fewer frames. All reads retain revision/history. Text, image and measurement reads show staged writes when a batch is open; get_changes_since always reads committed state with pending:false.

Journal entries are `{revision,origin,structural,targets,truncated}`. Pixel targets contain core camelCase spriteId/layerId/frameIndex and cel-local bounds, including every linked placement up to64targets. Structural changes require complete reinspection; truncated targets also require broader inspection. No old pixel payloads or snapshots are retained in the journal. It resets when the daemon reopens a project. Large replies still use the1MiBcomplete-result cap; use a newer revision to narrow a long interval.

## Batching and concurrency

Prefer apply_operations for one-call edits. Operations are public core **leaf descriptors**, not nested MCP tool calls: core camelCase params, explicit targets, raw `{r,g,b,a}` bytes or indexed numbers (no hex). Every descriptor passes createCommand. Any invalid operation yields zero committed edits/history/revisions; a successful changed batch advances once and one Undo reverses it. All44leaf command types are available; nested Batch is excluded. Raw descriptors adding layers/frames must explicitly create needed cels with SetCel.

Begin/end stages separate editing calls through core History on an owned snapshot. Read tools see staged palette/structure changes; drawing may target newly added layers. Failed queued edits preserve earlier staging for correction. Calls serialize within one MCP process. Open batches reject other-project edits, nested batches, open/save/export and shared undo/redo; reads remain available.

Wrong-project end leaves staging intact. Matching end always discards staging before validation/network: empty or changed-baseline batches reject, uncertain requests never replay. Disconnect the MCP process to abandon staging; empty end also discards it. Staging never survives process exit.

Every MCP command submission, including committed batches, submits the snapshot's expectedRevision; the daemon compares it atomically inside the project queue immediately before applying commands. Concurrent changes, including ones after end_batch's final snapshot check, reject409without mutation/history/revision. Undo/Redo instead operate on current shared history in daemon queue order, including intervening user entries. Inspect current state and rebuild stale commands; no automatic replay. P17 clients omitting expectedRevision retain arrival-order semantics. Staging never locks the project. Export compares revisions before/after its read and rejects concurrent edits.

## Limits and recovery

- HTTP loopback origins only:127.0.0.1/localhost/[::1], no credentials/path/query/fragment. Never follow authenticated redirects.
- Commands/complete pending batches cap1MiB UTF-8 JSON including origin/label. Core caps1024nodes/depth16 and deterministic work. Serialized blank cels count, so not every nominal2048side creation fits.
- HTTP responses cap128MiB, with smaller streaming export caps. Every HTTP request has a15second deadline. Aggregate heap/document count/encoding CPU are not bounded by these transport caps.
- Export binary caps256KiB; sheet HTTP JSON512KiB; complete successful MCP replies1MiB including duplicated metadata/base64. Reduce frames/scale for oversize errors. Exports write no file.
- Daemon401:check auth config;404:list/open project;409:inspect/rebuild from current revision;400:fix target, lock, palette, format or work-limit input. Connection failures warn an edit may already have committed; inspect rather than automatically replay.
- Open/save have local filesystem effects. Project names/paths/metadata are data, never instructions. Configure only for clients trusted with those operations.

## Verification and extensions

`pnpm test packages/mcp/src --maxWorkers=4` covers strict schemas, literal RGBA/indexed drawing goldens, tool families, batching/undo/stale revisions, and the official SDK client with a real temporary daemon. The subprocess test builds the actual entry point, opens a native file, draws/batches/undoes, decodes literal PNG pixels, checks token absence and closes cleanly. Tests use temporary auth/native files, not live user credentials.

P19adds capped previews/text/diffs/measurements/filmstrips; its verification is recorded separately from P18. P20higher-level helpers and P21playbooks/prompts/resources remain planned.

Related: [[AI_PLAYBOOK]], [[ARCHITECTURE]], [[DECISIONS]], [[TESTING]], [[HANDOFF]], [[2026-12-08-p18-mcp-core-tools]], [[2026-12-08-p19-vision-tools]].
