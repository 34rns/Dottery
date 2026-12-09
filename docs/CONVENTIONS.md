---
name: dottery-conventions
description: Code, documentation, package, and contribution conventions
tags: [dottery, conventions, workflow]
updated: 2026-12-08
---
# Conventions

## Scope and source of truth

Follow root `AGENTS.md`, [[HANDOFF]], [[TASKS]], and the active section of [[PROMPT_PACK]] or [[EXTENSION_PROMPT_PACK]]. The user authorized E0–E26 in order, with verification and review before each advance. Document a new decision before replacing an accepted one in [[DECISIONS]].

Use Dottery, `@dottery/*`, the `dottery` executable and `.dottery` projects. The original pack and historical records retain their original names. See D-019 and D-063 for the naming and compatible `.pforge` transition.

## Code conventions

- Strict TypeScript and explicit discriminated types at serialization boundaries. Use `unknown` for untrusted input and validated schemas before dispatch.
- `camelCase` for values/functions, `PascalCase` for types/React components, `SCREAMING_SNAKE_CASE` only for true shared constants. Follow the nearest existing file for filenames once code exists.
- Public package APIs come through `src/index.ts`; avoid deep imports between packages. Core cannot import DOM, React, daemon, or MCP code.
- Document integer units and rounding at the algorithm that owns them. Keep commands serializable and do not mutate document state through UI components or transport handlers.
- Prefer standard-library or existing helpers before dependencies. Record material dependency choices and reasons in [[DECISIONS]].
- Co-locate unit tests as `*.test.ts`; keep small ASCII expectations readable. Use fixtures for golden pixels and round trips, not screenshots as a substitute for core assertions.

## Tooling and scripts

P1 supplies a pnpm workspace for `packages/*` and `apps/*`. Install the pinned manager with `npm install --global pnpm@12.26.0 --allow-scripts=pnpm`, then run `pnpm install --frozen-lockfile` at the root. The scoped npm flag permits only pnpm's binary/shim setup if lifecycle scripts are blocked; do not enable scripts globally. Local verification used Node 26.12.1 and npm 12.2.3. The manifest records supported engine ranges from the selected tooling; other Node/OS combinations have not been tested here.

| Command | Actual behavior |
| --- | --- |
| `pnpm dev` | Start only `@dottery/web` on `127.0.0.1:5173`; fail if that port is occupied. Start the daemon separately. |
| `pnpm daemon` | Build core and daemon, then start the loopback HTTP/WebSocket backend; authentication config is created locally on first startup. |
| `pnpm build` | Run all five workspace builds: four ESM/declaration outputs and the Vite production bundle. |
| `pnpm test` | Run root Vitest: package/render smoke, all implemented core tools/history, codecs/export/slicing/animation and real-filesystem CLI tests. |
| `pnpm test:coverage --maxWorkers=4` | Run the same suite with V8 coverage for core; reports go in `coverage/`. |
| `pnpm --filter @dottery/web test:e2e` | Build core, daemon and MCP and run Chromium editor flows against an isolated Vite server. Install Chromium with `pnpm --filter @dottery/web exec playwright install chromium` first. |
| `pnpm pack:local` | Build all five workspaces and create `dottery-0.1.0.tgz` with the launcher, editor, MCP skill and sample. Run it with `npx --yes --package=./dottery-0.1.0.tgz -- dottery`. |
| `pnpm lint` | Run Biome checks on supported source/configuration files, excluding Markdown, dependency/build directories, the lockfile and generated MCP schemas. `node scripts/check-mcp-contract.mjs` checks the generated schemas against live discovery. |
| `pnpm typecheck` | Check root Vitest config, then all five packages, including tests and the web Vite config; emit nothing. |
| `pnpm format` | Format the same supported source/configuration scope without rewriting project prose or prompt text. |

Exact pins: pnpm 12.26.0; TypeScript 7.0.2; Biome 2.6.10; Vitest 5.1.2; Vite 8.4.1; React plugin 6.3.1; React/React DOM 19.3.1. The manifests also pin Node/React type packages, and `pnpm-lock.yaml` records transitive resolutions. See D-011 in [[DECISIONS]].

Use LF line endings. `.gitattributes` enforces this for detected text files even when a contributor's Git has `core.autocrlf=true`; `.editorconfig` guides editors to the same result. Do not change a user's global Git settings to make project lint pass. See D-013.

Headless packages export `version` from `src/index.ts`; core also exports the P2 model/snapshot API and the P8 `@dottery/core/formats` subpath. Core pins Zod4.6.7, fast-png8.0.0, fflate0.8.3, gifenc1.0.3 and pako3.0.3; daemon pins Zod4.6.7, ws8.23.1 and @types/ws8.18.2. Package exports resolve to built JavaScript/declarations; build before using them in plain Node. Production configs exclude tests/helpers, while check configs include tests. CLI and daemon depend on workspace core and have Node types; core remains ES-only. Checked-in source manifests remain private under MIT. The generated tarball has a separate release manifest. See D-060–062 and D-083 in [[DECISIONS]].

P3 raster functions are organized behind `packages/core/src/raster/index.ts`; their tests consume that local barrel/modules without changing the package-root export contract. Use explicit standalone buffers in algorithm fixtures; application document edits must use the P4 command boundary. See D-016 through D-018 and [[TESTING]] for signed extents, rounding, indexed behavior, work limits, and ASCII legends.

P4 commands/history use `packages/core/src/commands/index.ts`, also without changing package-root exports. Use plain `{type,params}` JSON descriptors or the frozen runtime objects returned by `createCommand`/registry factories; nested Batch children are descriptors. Omit optional JSON members rather than passing `undefined`. Existing image-cel targets use cel-local coordinates; source buffers use `serializeBuffer`. All layers sharing edited bytes and their ancestors must be unlocked. History callers supply explicit stroke merge keys and transaction labels, and must not mutate project state behind history. Generic structural patch paths refer to serialized snapshot JSON, not runtime typed arrays. See D-020/D-021 and [[ARCHITECTURE]] for locks, conflicts, identity guarantees, transactions, and retained-byte accounting.

## Documentation and commits

P20 helper builders return `{command,summary}` and never mutate input projects. MCP helper registrations use the same edit/staging/expectedRevision path as ordinary tools. Use caller IDs for templates and cel-local regions/explicit masks; no browser-state fallback or new pixel algorithm in MCP. Optional isGuide layers display during editing and survive native files; artwork frame preparation excludes them and descendants even when selected. Preserve whole-pixel sampling, exact Undo, net-change caps and temporary-only import/client tests.

P19 headless vision owns text/measurement/rendering math under `@dottery/core/vision`. Explicit image-layer vision reads are raw cel-local; omitted-layer and group/tilemap reads are sprite-space composites. Preserve hidden transparent RGB and duplicate indexed entries in text; transparent text writes clear through SetPixels. Read tools may inspect pending batch state; revision journal reads only committed state. Maintain1024side/4096textpixel/location caps and deterministic bitmap labels, never fractional resampling. Daemon `/changes` shares the existing authenticated project queue and retains128bounded summaries, not snapshots.

P18 MCP uses strict Zod input objects and the official SDK stdio server. Keep stdout protocol-only, diagnostics on stderr, local auth outside the repository, and daemon URLs loopback with redirects disabled. All mutations become core descriptors; begin/end previews use detached core History. Match [[MCP_TOOLS]] names/defaults/caps/examples to registration. Use the SDK client against a temporary real daemon, including the built subprocess; tests compile core/MCP before launching it. Never run competing production builds during those tests. Client configs are examples, not automatic global settings changes.

P17 App consumes DocumentStore through useSyncExternalStore, including history metadata and confirmed patches. Standalone owns core History; daemon mode never mutates optimistically or silently forks when disconnected. Gate owns store/socket cleanup; remote events cancel previews and invalidate async actions. Preserve explicit missing targets after remote structure changes and force full rendering on snapshot replacement. Browser recovery remains standalone-only. Public daemon protocol imports must remain browser-safe and avoid Node runtime modules.

Daemon tests use temporary config/native paths and ephemeral loopback ports; never create the real user token during tests or print credentials. HTTP/WS share project queues and core commands. Validate Origin, Host, Bearer, strict JSON and byte limits before accepting edits. Source checking aliases include core and protocol; production daemon compilation clears aliases and resolves built core. Browser acceptance builds core and daemon before Playwright; run full browser checks without competing unit/build work and use private output when multiple runs exist.

P16's registry owns shortcut actions/labels/defaults/parsing. Preferences migrate version1to2 under `dottery.preferences.v1`; Save applies validated drafts only. Shift bindings require letters because event.key reports shifted symbols for punctuation/digits. CanvasView's managed mode delegates registered keys to App while contextual gestures retain precedence. Tool/palette/navigation actions require canvas focus; forms/dialogs/links, IME and AltGraph remain protected. See [[SHORTCUTS]].

RecoveryGate must finish its IndexedDB read before App mounts. Restore supplies an owned native project to fresh History; autosave observes committed revisions only, with cancelable codecs and atomic expected-ID writes. Errors keep the previous file. Browser storage is a P16 fallback, not a daemon/filesystem/config-directory write. Keep dirty errors visible and preserve pending recovery choices.

P16 App passes command/history patches to EditorCompositor, caches each revision/target result across duplicate renders, and falls back to full composite after skipped revisions or structural/target changes. Canvas uploads use predecessor tokens to detect skipped images. Dirty bounds include every linked placement and old/new preview extents. Initial gesture setup and owned output-plane copies remain measured costs; never infer universal FPS or peak heap bounds. Internal history uses16×16typed tile diffs and counts raw payload plus UTF-8 metadata; public patches remain version1.

P15 keeps export preparation/encoders in the web adapter over public P8 APIs. Preview actual prepared pixels; preserve source/history, tag direction/timing and truthful sheet metadata. Native Save encodes the whole project. Pass only pixelGridColor/guideColor/checkerLight/checkerDark as CanvasColors; a whole preferences object fails strict validation. Compact header spacing keeps Settings and View panels reachable at375px. New sprite uses AddSprite/History.

P14 exposes `@dottery/core/tilemap` with matching package/Vite/Vitest/TypeScript aliases. Optional tilemap payloads live on sprites; tile refs use integer indices and boolean transforms, clockwise rotation before flips. Tile edits/stamps/imports share App History and both-endpoint structural locks. Never send a PixelBuffer's colorMode to strict RasterImage encoders: pass only width/height/data. Sheet dialog async reads capture revision/target and cancel on changes; pause playback before opening. Native select controls can be queried by their accessible combobox name in browser tests.

P13 exposes `@dottery/core/timeline` with matching package/Vite/Vitest/TypeScript aliases. App owns selected frame, explicit layer and shared History; layer creation/thumbnails use that frame. Timeline document actions use existing commands/Batch. Opening transform/duration dialogs pauses playback before capturing a target; history reconciles missing tags to All frames. Playback/onion/preview/layout settings are transient. CanvasView receives committed and display images separately; hover and picking always use committed bytes, while detached tool previews override onion display. Frame helpers use `floor(value + 0.5)` for integer tween offsets.

P12 exposes palette/compositor public subpaths with matching package, Vite, Vitest and TypeScript aliases. Panel document changes use the same App History callback and structural lock checks. SetSpriteProperties is factory42 and changes only existing validated sprite metadata. Layer rows show top siblings first; image-layer additions Batch AddLayer/SetCel as one history action. UI colors and layout do not enter document history. Imports must reject stale history/target results and reserve transparent zero for any shared indexed user.

P5 uses local `selection`, `transform`, and `symmetry` barrels. Selection helpers operate on owned packed masks; document edits use commands with explicit serialized drawing context or Transform. Capture the active mask/settings in the descriptor rather than consulting external mutable state during apply. Keep sprite-space mask/axes distinct from cel-local command inputs and dither phase. Use addressed cel offsets before canonicalizing shared pixels. Transform's resized helper output and fixed-cel command clipping are distinct contracts; later structural resizing must not silently change them. See D-022/D-023 and [[ARCHITECTURE]] for exact sampling and work limits.

P6 uses local `color`, `palette`, and `image` barrels. Helpers return owned colors/palettes/buffers; document adapters use the six color commands. Strip entry names before strict RGBA conversion. Indexed counts include transparent zero, and automatic positive-alpha matching excludes transparent entries. Palette imports assign explicit caller identity; GPL/JASC lose alpha, and PNG supports bounded noninterlaced 8-bit strips only. Use `SetPalette` for imported/generated/extracted colors. Structural color commands/transactions retain root snapshot patches and may replace nested identities; pixel-only edits keep sparse patches and identities. See D-025–D-027 and [[ARCHITECTURE]] for locks, formats, quantization, effects and work guards.

P7 adds local `structure`, `compositor`, and `timeline` barrels. Structure stage helpers are internal to the command engine's isolated clone; all live document edits use registry commands (39factories at P7,45at P14). Supply explicit new layer IDs and exact subtree maps; preserve link ownership and individual offsets. Raw both-endpoint locks intentionally reject protected reindexing/promotion/replacement. Reuse Compositor instances for cache retention; standalone byte edits require revision touches/new sprite identity/clear. Pixel patch commits automatically touch every sharing layer after validation. Groups isolate children before their own blend/opacity. Indexed merge/flatten maps back through the current palette and can be lossy; pair merges bake isolated context. Playback is pure elapsed-time lookup with no timers. See D-029–D-032 and [[ARCHITECTURE]] for exact boundary, resource and geometry contracts.

P8 format functions consume/return owned bytes and images, with export raster bounds separate from persisted document bounds. Imports become document edits only through factory40 `ImportSpriteSheet`. Keep format helpers Node/DOM-free and filesystem/process handling in CLI. Validate sizes before allocation and require strict complete compressed streams; byte subclasses must not change ownership/offset behavior. Gifenc's native Node CommonJS and bundler ESM entry points require the existing namespace normalization. Public package/CLI verification must use fresh built output as well as source tests. See [[ARCHITECTURE]] and [[TESTING]] for metadata, timing, migration, overwrite and resource contracts.

P9 camera helpers use CSS-local input/deltas and integer device-pixel origins. Use their exact uniform physical scale for both painting and hit testing; never add a CSS transform or a second rounding convention. D-038 aligns canvas origins/extents on both CSS/device grids and records unsupported-scale errors. Keep source composites at 1:1 and view settings outside the document. Pixel-fidelity tests decode real browser screenshots against literal colors, including fractional DPR and full cell borders. Run `pnpm --filter @dottery/web test:e2e` for browser acceptance; its fixture URLs work only in the explicit e2e Vite mode.

P10 exposes public `@dottery/core/commands` and `@dottery/core/raster` imports with matching Vite/Vitest/TypeScript aliases. Tools rasterize standalone copied buffers; preview project changes and live commits both use core commands. Never mutate live bytes from App/CanvasView. Keep pointer samples/previews outside React, commit once at release, cancel on lifecycle changes, and invalidate composites with the history revision. Use exact integer geometry and P9's shared input mapping. Preview/status sources remain separate. Browser tests compare drawing output with literal diagonal pixels and existing core goldens; wait for painted view attributes before measuring camera transitions.

P11 also exposes existing selection/symmetry/transform/color barrels with matching aliases. Selection masks and clipboard membership are transient owned bytes; document edits still use core commands. Capture sprite-space masks and mapped drawing context explicitly. AddSprite accepts a complete canonical snapshot sprite and validates the resulting project through the existing decoder; P11 reached41registryfactories and P14 reaches45. Keep floating deltas absolute, previews detached and canvas-sized, async clipboard results guarded against intervening edits, and system permission failures visible with internal fallback. Preserve whole physical-pixel outlines and reduced-motion behavior.

- Docs use YAML frontmatter (`name`, `description`, `tags`, `updated`) and related wikilinks. The original prompt text is retained in [[PROMPT_PACK]].
- Keep planned capabilities clearly separate from verified behavior. [[MCP_TOOLS]] becomes the tool contract only as schemas land.
- Append new numbered decisions; prepend session entries below the log heading; overwrite the current handoff at each milestone.
- Commit subjects follow `P<number>: <what>`. Review staged files explicitly before publication and use local Git author configuration if needed rather than changing the user's global identity.
- Never commit tokens, authentication logs, `.env` secrets, build outputs, local Brain notes, absolute machine paths, or personal data. `.gitignore` covers dependencies, build/test artifacts, environment files, and tool scratch directories. Stage reviewed task files explicitly.

See [[TESTING]] for checks and [[KNOWN_ISSUES]] for tracked limitations.
