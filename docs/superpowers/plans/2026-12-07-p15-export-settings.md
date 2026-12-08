---
name: dottery-p15-export-settings
description: Authorized P15 export and settings implementation and verification plan
tags: [dottery, plan, export, settings]
updated: 2026-12-07
---
# P15 export dialog and settings implementation plan

> **For agentic workers:** Use executing-plans or subagent-driven-development for the bounded tasks below. Original authorization was P15 only. On resume the user explicitly authorized finishing P15, then starting P16; finish the P15 publication boundary before advancing. P17 remains gated.

**Goal:** Export exact artwork and native projects, preview export layouts, and persist editor preferences.

**Architecture:** Reuse P8 formats behind a web export adapter and native dialog. Keep preferences separate from document History in validated versioned JSON/localStorage, the specified fallback while P17 daemon remains unimplemented. Parent integrates settings with the exact canvas and existing keyboard actions. No codec or geometry reimplementation and no new dependency.

**Tech stack:** Existing strict TypeScript, React, core formats/commands, Canvas2D, Vitest and Playwright.

**Spec:** [[PROMPT_PACK]] P15, interpreted with D-019 naming (`.dottery`), and D-044 in [[DECISIONS]].

## Global constraints

- Work in apps/web; keep headless core unchanged. All live document edits use commands/History. Export/settings do not mutate the project or add history entries.
- Pause playback and cancel gestures before opening dialogs. Preserve native focus/Escape behavior and reject stale target/revision work.
- PNG, all five sheet layouts with live preview, GIF, APNG, image sequence, per-tag selection, integer scale, trim, padding, background and `{sprite}_{tag}_{frame}` naming are required. Clipboard uses PNG; native save includes the entire project.
- Settings include grid/guide/checker colors, default new-sprite dimensions/mode, recovery interval, editable available shortcuts and dark/light/system theme. Recovery interval persists with explicit unavailable-recovery guidance; P16 recovery loop stays gated. New-sprite defaults apply through a minimal command-backed File action.
- Retain Segoe UI, current charcoal/apricot tokens and native forms. Dialog settings scroll with visible action buttons/preview at375px. No decorative animation.
- Validate persisted JSON, dimensions, colors, duplicate/reserved shortcuts and export input. Storage/clipboard/encoding errors remain visible; no silent success. No daemon/settings file claim before a daemon exists.

## Review focus

1. Exports and previews have identical pixel preparation, preserve source bytes/history and honor selected tag timing/direction.
2. Filename collisions/path characters and unsupported template tokens reject or sanitize predictably; sheet metadata names actual image outputs.
3. Clipboard failures, large encoder guards, closed/stale dialogs and invalid settings cannot produce stale downloads or unhandled errors.
4. Storage corruption/unavailability preserves current settings; Save applies only validated drafts and Cancel preserves the live preferences.
5. Customized shortcuts leave forms/dialogs/native links alone; defaults preserve existing browser pixel/navigation oracles.

## Task 1: Export adapter and dialog

**Files:** new `apps/web/src/export/` helpers, dialog, CSS and unit/lifecycle tests only. Parent owns App and end-to-end integration.

**Interface:** `ExportDialog({project,spriteId,frameIndex,revision,onClose})`. Public helper types/functions may be exported from this folder for browser tests. Native save is a separate File action using existing encodeNative.

- [x] Write/run failing decoded PNG, sheet layouts/metadata, sequence/template, tag/timing/background and source/history preservation tests.
- [x] Implement validated export preparation using existing codecs; integer nearest preview uses actual prepared images. Native dialog captures target/revision, offers named options, accessible errors/loading, downloads and Copy PNG.
- [x] Exercise clipboard failure, invalid inputs, native modal focus/Escape, desktop/narrow renders and exact screenshot preview pixels with isolated Vite cache.
- [x] Run focused tests, web typecheck/lint and report exact API/files/evidence. No worker commits or pushes.

## Task 2: Validated preferences and Settings dialog

**Files:** new `apps/web/src/settings/` model/storage, dialog, CSS and tests only. Parent owns App/canvas/theme application.

**Interface:** `EditorPreferences {version:1,pixelGridColor:string,guideColor:string,checkerLight:string,checkerDark:string,newWidth:number,newHeight:number,newColorMode:'rgba'|'indexed',autosaveSeconds:number,theme:'dark'|'light'|'system',shortcuts:Record<ShortcutAction,string>}`. `ShortcutAction` is undo,redo,copy,cut,paste,all,none,invert,export,save,settings. `defaultPreferences()`, `parsePreferences(unknown)`, `loadPreferences(storage?) -> {preferences,error:string|null}`, `savePreferences(preferences,storage?)`. `SettingsDialog({preferences,onSave,onClose})`, onSave may throw a visible storage error. Export `matchesShortcut(event,binding)` for parent dispatch; support Ctrl-or-Meta modifier, Shift/Alt with exact modifier matching, no duplicate/reserved bindings.

- [x] Write/run failing validation, corrupt/unavailable storage, round-trip, duplicate/reserved shortcuts and matching tests.
- [x] Implement complete validated draft dialog with labels, Reset defaults, Save/Cancel and persisted recovery-interval guidance. No live draft application on Cancel.
- [x] Test focus/Escape/invalid Save and narrow layout; run owned checks and return exact API/evidence. No App/canvas/renderer changes and no commits/pushes.

## Task 3: Parent integration and browser acceptance

**Files:** `apps/web/src/App.tsx`, App.css, CanvasView/renderer and tests; new file action helpers/dialog as needed; new e2e/export and settings cases.

- [x] Integrate File Export/Save .dottery/New sprite and Settings menu; pause before captures. Use core AddSprite through existing History for new sprites with preference defaults, current shared palette and transparent cel.
- [x] Apply preference colors to renderer without changing default screenshot bytes, preserve8physical-pixel checker/integer grid. Apply theme tokens and persist settings with errors; wire edited shortcuts to existing actions, remove conflicting fixed handlers.
- [x] Write/run failing actual-browser download case comparing decoded exported PNG to a literal/core golden; cover every format, all sheet layouts/tag/template/background, native round-trip, settings reload/cancel/custom shortcut/new defaults and375px.
- [x] Inspect actual desktop/narrow render and console; repair observed failures without weakening pixel oracles.

## Task 4: Verification and closeout

- [x] Run `pnpm lint`, native `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm --filter @dottery/web test:e2e`; frozen install/built public imports/document parity/link/path checks.
- [x] Bounded independent source review, reproduce/fix material findings and recheck affected inputs; final documentation audit.
- [x] Update canonical tasks/testing/log/handoff/conventions and private Brain status/handoff; review explicit staging and commit. Publish under established project authorization, verify exact remote SHA/clean tree, then begin the explicitly authorized P16 startup and plan. Stop before P17.

## Resumed review repair

Recovered the terminal whole-P15 source review after the previous session reached its provider turn limit. KI-043 was its only material finding: accepted Shift+punctuation/digit bindings never matched browser event.key. Main observed three model-validation and one real browser Save/reload/custom-dispatch regression fail, then added the shared validation guard; all four pass. Rejecting these bindings is the smallest complete fix and avoids layout-dependent shifted-symbol guessing. No other finding was deferred and no source worker remains active.

Fresh resumed checks pass1,696tests/68files, lint225, native root/all-package typechecks, five builds and frozen install. A full browser run passed96cases but the existing playback timing assertion was0.7mslate during concurrent checks; its isolated run and full97case rerun without competing unit/build work pass unchanged. Final documentation acceptance covers37candidate files/13changed Markdown notes; exact staged hashes match. Published code `b65257b49887e1eca56151d41b6fb9dfbecb4951` matches local/remote/GitHub SHA at a clean boundary. Vite reports711.78kB; hardware, other engines and maximum-document performance remain unverified.

Related: [[HANDOFF]], [[TASKS]], [[DECISIONS]], [[TESTING]].
