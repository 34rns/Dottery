---
name: dottery-p17-daemon-live-sync
description: Authorized P17 local daemon, shared DocumentStore and ordered live-sync implementation plan
tags: [dottery, plan, daemon, sync]
updated: 2026-12-08
---
# P17 daemon and live sync implementation plan

> **For agentic workers:** Use executing-plans for parent integration and the bounded owners below. Test before implementation, preserve ownership, and finish one whole-P17 source review. This plan covers only P17. The user additionally authorized P18 after P17 verification/publication; do not mix that implementation into this plan. Stop before P19.

**Goal:** Let the editor and authenticated local clients edit one daemon-owned project through the existing core command/history boundary, with exact pixels and recoverable synchronization.

**Architecture:** A loopback Node HTTP/WebSocket server owns each Project/History and orders committed operations synchronously. Browser-safe protocol types describe snapshots, patches, origin and history metadata. Standalone and daemon DocumentStores expose one subscription interface; shared mode applies only confirmed server patches and freezes after disconnect/gaps until a fresh snapshot arrives.

**Tech stack:** Existing TypeScript/core/Zod/React/Vitest/Playwright and Node HTTP/filesystem/crypto; pinned MIT ws8.23.1 and @types/ws8.18.2 for RFC6455 transport. No paid service, hand-written WebSocket implementation or core algorithm change.

**Spec:** [[PROMPT_PACK]] P17 and D-048–050 in [[DECISIONS]]. Published P16 base `b418d3d799bc339ec0ba824d8f665f6158a66774`; clean baseline1,769tests/74filesPASS. Keep the existing checkout and a dedicated `p17/daemon-live-sync` branch.

## Global constraints

- All committed document changes use core commands/History, including remote edits and undo/redo. Snapshot hydration initializes/replaces a replica outside its discarded local history; patch replay uses public applyPatch. No direct raster mutation path in daemon/web.
- Bind only127.0.0.1/::1/localhost; default127.0.0.1:7433. Accept exact configured loopback browser origins, validate Host, and require a random persisted Bearer token for requests/upgrades without an approved browser Origin. Reject null/unapproved Origin even with a token. Never put a token in a URL or print it.
- Strict JSON bodies,1MiB command envelopes, bounded128MiB native/snapshot transports and WebSocket inbound limits; reject malformed/unknown messages without changing revision/history. Avoid emitting enormous pixel patches: a large-patch resync event may require an HTTP snapshot instead.
- Server arrival order wins. Revision increases only for a nonempty committed edit/undo/redo. Batch is one history entry and carries one origin. Failures/no-ops do not advance revision; history metadata always describes the server.
- A shared session never silently becomes a writable standalone copy after connection loss. Clear/cancel transient previews on server updates, errors and resync; preserve explicit missing-target behavior. Keep P16 recovery/standalone and exact rendering intact.
- Preserve current charcoal/apricot/native controls, focus,375pxlayout and reduced-motion behavior. Connection choices/errors and the latest AI origin must be visible; no keyboard animation.

## Review focus

1. Evil/null origins, missing/invalid tokens, DNS rebinding/Host variants, oversized/chunked HTTP bodies, malformed WS messages and slow clients must not expose or mutate a project.
2. Two clients targeting the same pixel, own echoes, no-ops, Batch, undo/redo and gaps/reconnects must converge byte-for-byte with monotonically increasing server revisions.
3. Disconnects/late callbacks must not replay an uncertain command or discard artwork through an automatic local fallback; snapshot replacement invalidates previews and stale targets.
4. Native open/save/export must preserve exact hidden RGBA/index/link/tile data, existing files on failure, and read-only exports; config token creation must be atomic/reusable without credential output.
5. React Strict Mode, recovery choices, async initialization and pending commits must preserve standalone behavior and avoid duplicate commands/projects/resources.

## Shared protocol and browser store contract

Worker A owns browser-safe `packages/daemon/src/protocol.ts`. Export `Origin = "user" | \`ai:${string}\``, `HistoryState {undoCount,redoCount,undoLabel?,redoLabel?}`, `SnapshotMessage {type:"snapshot",projectId,revision,snapshot:string,history}`, `PatchMessage {type:"patch",projectId,revision,patch:Patch,origin,history}`, `ResyncMessage {type:"resync",projectId,revision,origin,history}`, `AckMessage {type:"ack",requestId,revision}`, `ErrorMessage {type:"error",requestId?,error:string}` and `ServerMessage` union. Optional metadata may be added compatibly by coordination. Commands: `{type:"command",requestId,origin,command:CommandData,label?}`, undo/redo equivalents without command, and `{type:"resync"}`. IDs/origins are bounded and validated, with no unknown keys.

HTTP: `GET /api/projects -> {projects:Array<{id,name,revision,path?:string}>}`; `POST /api/projects {snapshot:string} -> SnapshotMessage`; `POST /api/projects/open {path:string} -> SnapshotMessage`; `GET /api/projects/:id -> SnapshotMessage`; `POST /api/projects/:id/commands {origin,command,label?}`, `POST /api/projects/:id/undo|redo {origin}` return `{revision,history,patch:Patch|null,resync?:boolean}`; `POST /api/projects/:id/save {path?:string} -> {path,revision}`; `POST /api/projects/:id/export {format:"native"|"png"|"sheet"|"gif"|"apng",spriteId?,options?}` returns binary native/image or JSON sheet payload with actual metadata. Publish exact export details in architecture. WebSocket `/api/projects/:id/events` first sends SnapshotMessage, then broadcasts every committed PatchMessage/ResyncMessage in order; sender receives Ack only after its broadcast. Resync request sends a fresh snapshot. Lost pending commands are rejected, never automatically replayed.

Worker B owns `apps/web/src/document/` and exports `DocumentStore` with `getState():DocumentState`, `subscribe(listener:()=>void):()=>void`, `execute(command:CommandData,label:string):void`, `undo():void`, `redo():void`, `close():void`. `DocumentState` has stable `project:Project`, `revision:number`, `history:HistoryState`, `lastPatch:Patch|undefined`, `mode:"standalone"|"daemon"`, `status:"connecting"|"ready"|"disconnected"`, `pending:boolean`, `origin:Origin|null`, `error:string|null`. `getState` returns the same object until an observable change; snapshot resync may replace project identity. Exports `createStandaloneStore(project:Project):DocumentStore`, async `connectDaemonStore(baseUrl:string,projectId:string):Promise<DocumentStore>`, and `BackendGate({project?:Project,daemonUrl?:string,projectId?:string,children:(store:DocumentStore)=>ReactNode})`. All own input/snapshot buffers. Remote state only changes through applyPatch or validated snapshot replacement; no optimistic history.

BackendGate uses an explicit URL/project when requested, otherwise probes default loopback daemon; unavailable default permits initial standalone startup. Provided recovery/test project selects standalone unless daemon is explicit. An available daemon lists projects and offers explicit new shared project creation; user may explicitly choose standalone. Errors/loading/empty states use native controls and visible copy. No token is available to browser JavaScript.

## Task 1: Daemon ownership, HTTP/WS and native I/O (worker A)

**Own:** `packages/daemon/src/**` only, including protocol/types, server/config/project session/native file helpers, CLI entry and co-located tests. Parent owns package/tsconfig/alias/lock changes, web and docs.

**Produces:** `startDaemon({host?,port?,configPath?,allowedOrigins?}):Promise<{url:string,token:string,close():Promise<void>}>`; exports public server and protocol types. Port0 supports actual-network tests. CLI accepts bounded host/port/config/origin options and prints URL/config location but never token.

- [x] Add failing real-network/file tests for required APIs, two clients/same-pixel ordering, one-step AI Batch, no-op/failure revisions, reconnect snapshot, raw malformed/oversized requests, Origin/Host/Bearer enforcement, token reuse and failed save preservation.
- [x] Observe the missing behavior fail, implement with existing public core/format helpers and ws, and pass focused tests/native daemon typecheck. Keep any test helper out of production output.
- [x] Return exact APIs, JSON shapes, tests run, source paths, guard limits and any needed integration adjustment. No commits/publication or other agents.

## Task 2: Standalone/remote stores and connection gate (worker B)

**Own:** new `apps/web/src/document/**` only, including tests and native connection gate styles. Parent owns App/main/recovery/settings/root configs and end-to-end acceptance.

**Consumes/produces:** the shared contracts above. Prefer public protocol subpath type imports. Gate fetches lists/creates via HTTP; remote store uses native browser WebSocket and applies server events. Acknowledgments settle pending requests; server errors/close reject uncertain pending work and show actionable state. Reconnect/resync hydrates before allowing edits.

- [x] Add failing real-core standalone byte/history tests and controlled transport/browser lifecycle tests for server ordering/echo/gap/invalid patch, pending errors, disconnect/fresh snapshot, Strict Mode and provided standalone projects.
- [x] Observe failures, implement the smallest stores/gate with cancellation and loopback URL validation; run focused tests/native web typecheck. Coordinate protocol changes with parent; do not edit worker A files.
- [x] Report interfaces/results and any remaining limitations. No commits/publication or other agents.

## Task 3: Parent integration and end-to-end acceptance

**Own:** manifests/lock/tsconfigs/Vite/Vitest aliases; App/main, connected-state controls, tests in e2e and docs. Avoid owned worker files until they finish.

- [x] Pin reviewed ws/types, daemon core/Zod dependencies and browser-safe protocol subpath; keep packages private and the headless core ES-only. Add an explicit daemon script; preserve standalone `pnpm dev` behavior.
- [x] Write a failing app/two-page browser case. Replace direct App History with useSyncExternalStore over DocumentStore, route every commit/undo/redo through it, invalidate rendering on patches/snapshots, cancel stale previews/async work, and show connection/pending/AI origin/errors. Preserve P16 standalone downloads/recovery.
- [x] Integrate BackendGate and File native open/save/shared project controls as needed. A shared error/disconnect prevents commits; reconnect requests a snapshot before editing. Verify actual external `ai:<name>` edits appear in the canvas and shared undo changes all clients.
- [x] Run focused browser tests, whole lint/native typecheck/unit/build/frozen install, full Chromium without competing CPU work, built daemon/HTTP/WS probes, document parity/link/path checks and actual desktop/375px/console inspection (page-error tests; separate in-app connection unavailable).
- [x] One bounded whole-P17 source review; reproduce/fix material findings with meaningful regressions. Final factual documentation audit, canonical/private checkpoints, exact staged review, commit/publication under existing authorization and exact SHA/clean verification. P18 was separately authorized afterward.

Related: [[HANDOFF]], [[TASKS]], [[DECISIONS]], [[CONVENTIONS]], [[TESTING]].

Publication: reviewed46file code commit `d4a00fa29119d19af0003ed2442fa0c6eb0a56ec` matches local/remote/GitHub main. This final factual status-only record is being committed and published before P18 implementation. Parent reviews it; all agents finished. Authorized P18 follows, stop P19.

## Resumed acceptance ledger

2026-12-08: Original workers finished; tasks1/2focused checks are recorded in the private plan ledger. Final1849unit/80files,110Chromium,lint268,nativefulltypecheck,fivebuilds,frozeninstall and30document/built probes pass. One fallback general whole-source review found a stale floating-transform dialog; actual browser16→32width regression fails before shared invalidation remounts EditActions, then focused/final browser suites pass. No source finding deferred or independent post-repair source reacceptance claimed. Final documentation re-audit accepts all15listed paths; reviewed publication is next. Main reviewed actual desktop/375renders; in-app5173connection refused. No deterministic slow-client termination, deadline-expiration, daemon latency/heap or power-loss guarantee is claimed.
