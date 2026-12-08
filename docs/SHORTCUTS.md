---
name: dottery-shortcuts
description: Remappable editor shortcuts, focus rules and recovery controls
tags: [dottery, shortcuts, recovery, reference]
updated: 2026-12-08
---
# Shortcuts and recovery

Settings → Keyboard shortcuts edits the central registry. Save applies validated bindings; Cancel leaves them unchanged. Ctrl also matches Command on Mac. Shift bindings require a letter. Duplicate and reserved browser bindings reject. Version-1 preferences migrate to version 2 while retaining existing choices; the browser storage key remains `dottery.preferences.v1`.

Tool, palette, panel, playback and navigation keys apply with the canvas focused. File/edit keys leave links, native controls, editable content and dialogs alone. IME composition and AltGraph do not dispatch shortcuts. Shift+Tab retains native backward focus navigation. Repeated brush/navigation keys repeat; other actions dispatch once per press.

| Default | Action |
| --- | --- |
| B / E / G / I | Pencil / Eraser / Fill / Color picker |
| M / Shift+M / Q / W | Rectangle select / Ellipse select / Lasso / Magic wand |
| L / U / D | Line / cycle Rectangle–Ellipse / Gradient |
| V / H / T / Z | Move / Pan / Tile stamp / Zoom tool |
| X | Swap primary and secondary colors |
| [ / ] | Decrease / increase brush size, within 1–64 |
| 1–9 | Choose palette entries 1–9, including transparent entry 1 |
| Tab | Hide / show tool rail, inspector and timeline |
| Arrow keys | Pan 32 CSS pixels; active Move/axis gestures use arrows first |
| = or + / − | Zoom in / out |
| 0 / Ctrl+Alt+0 | Fit canvas / Actual size |
| , / . / Enter | Previous frame / next frame / play–pause |
| Ctrl+Z / Ctrl+Shift+Z | Undo / Redo |
| Ctrl+C / Ctrl+X / Ctrl+V | Copy / Cut / Paste |
| Ctrl+A / Ctrl+D / Ctrl+Shift+I | Select all / Deselect / Invert selection |
| Ctrl+S / Ctrl+E / Ctrl+, | Save native project / Export artwork / Settings |

Ctrl+Y aliases Redo while Redo retains its default; the plus-key alias follows the default Zoom in binding. Explicit bindings take precedence over aliases. Actual size moved from plain 1 in P16 to allow palette quick-pick. Toolbar controls remain available when the canvas is unfocused.

Space-drag and middle drag pan; Alt-click temporarily picks a committed color. Escape cancels pending drawing/selection gestures; Enter accepts a floating move before playback. These contextual gestures are separate from remappable actions.

Settings → Recovery interval accepts 0 (off) or 10–3600 seconds (default 60). In standalone mode, after committed edits a worker encodes a native project file and stores it atomically in this browser's IndexedDB. Shared daemon sessions do not write browser recovery. Idle documents and transient previews do not trigger saves. A restart checks recovery before mounting the editor and offers Restore or Discard. Restore opens exact project data with fresh standalone undo history; Escape keeps the choice and stored file open. Discard removes the recovery file and opens the normal initial document.

Storage/encoding errors keep the last valid file and provide a visible error. A startup failure offers Retry or Continue without recovery; continuing preserves stored recovery and disables automatic writes for that session. Concurrent tabs cannot overwrite an unanswered/newer file silently. Browser recovery depends on retained browser storage, is capped at 128 MiB encoded bytes, and does not replace a native download via Save project. P17 supports explicit native Open/Save through the daemon API and stores daemon authentication in a config file. Filesystem autosave and preference-file migration remain unimplemented.

Related: [[DECISIONS]], [[ARCHITECTURE]], [[TESTING]], [[HANDOFF]].
