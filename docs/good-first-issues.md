# Good first issue drafts

These are proposals for maintainers to review before opening an issue. Search for duplicates and pick one contribution per pull request.

## 1. Show the export preset alongside each sidecar filename

**Context:** Sprite Sheet Maker can download several engine formats. A beginner may have trouble matching the different JSON or metadata files to their import guide.

**Steps:** Open Lantern Trail, choose Sprite Sheet Maker, and try two engine presets. Add one short sentence to the preset guide that pairs each downloaded sidecar with the next action in the engine.

**Acceptance:** Every filename and extension matches the actual download. The five presets have a clear next step and documented limitations. No engine installation is required to verify the filenames.

**Files:** [`docs/SHEET_MAKER.md`](SHEET_MAKER.md), [`apps/web/src/export/SheetMaker.tsx`](../apps/web/src/export/SheetMaker.tsx).

## 2. Document three easy-to-confuse canvas shortcuts

**Context:** `0` fits the canvas, `Ctrl+Alt+0` restores actual size, and `1` selects the first palette entry. An example would make the focus and remapping rules easier to understand.

**Steps:** Try the three keys in order with the canvas focused, and try them again while editing a numeric input. Add a short practice sequence to the shortcut reference.

**Acceptance:** A reader can reproduce the three outcomes on default bindings. The example names the required focus and explains where to find customized bindings.

**Files:** [`docs/SHORTCUTS.md`](SHORTCUTS.md), [`apps/web/e2e/shortcuts.spec.ts`](../apps/web/e2e/shortcuts.spec.ts).

## 3. Add a regression fixture for palette names with spaces

**Context:** GIMP GPL and JASC PAL are common exchange formats. GPL includes optional color names; JASC PAL has no equivalent field.

**Steps:** Make a three-color ASCII GPL fixture with two multi-word names. Import and re-export it, then check how the same palette translates to JASC. Extend the existing format tests using literal expected values.

**Acceptance:** GPL preserves the names and exact RGB bytes. JASC preserves RGB while omitting names. The case uses original synthetic data and the assertions describe any documented loss.

**Files:** [`packages/core/src/palette/formats.ts`](../packages/core/src/palette/formats.ts), [`packages/core/src/palette/formats.test.ts`](../packages/core/src/palette/formats.test.ts).

## 4. Explain how to follow a reference without exporting it

**Context:** A person can place a reference beside the sprite or trace it. Both options keep the reference visible in the native project while omitting it from art exports.

**Steps:** Open the Lantern Trail demo, switch from Beside to trace, draw on an artwork layer, and export a PNG. Add the steps and link the existing reference screenshot from the demo guide.

**Acceptance:** A reader can identify the reference control, choose a writable layer, and produce an art-only PNG. The guide explains that the editable `.dottery` save keeps the reference.

**Files:** [`examples/demo-hero/README.md`](../examples/demo-hero/README.md), [`apps/web/e2e/references.spec.ts`](../apps/web/e2e/references.spec.ts).

## 5. Add an accessible description for first-time sheet users

**Context:** Beginners can start a new sprite sheet from Welcome, before they know what cells or padding mean.

**Steps:** Open the sheet wizard in a fresh Beginner browser profile. Locate the cell dimensions. Add one hint describing how frames share a cell size and check that a keyboard or screen reader user can reach the hint with the relevant controls.

**Acceptance:** The hint is visible or programmatically associated with the relevant control, remains legible at a 375 px viewport, and leaves all existing fields and behaviors intact.

**Files:** [`apps/web/src/beginner/SpriteWizard.tsx`](../apps/web/src/beginner/SpriteWizard.tsx), [`apps/web/e2e/beginner.spec.ts`](../apps/web/e2e/beginner.spec.ts).

## 6. Show a safe temporary MCP client check

**Context:** New MCP users sometimes need to distinguish a bad client configuration from a daemon that is not running.

**Steps:** Start the pinned app and use the existing SDK connectivity example to call project discovery. Add a small troubleshooting subsection covering an unavailable daemon and a mismatched config path. Keep credentials in the local config.

**Acceptance:** The two outcomes are reproducible with temporary state and lead to distinct corrective steps. The check only lists projects; it requires no model call or artwork upload.

**Files:** [`docs/MCP_TOOLS.md`](MCP_TOOLS.md), [`scripts/check-mcp-contract.mjs`](../scripts/check-mcp-contract.mjs).

## 7. Add a small fixture for input paths containing spaces

**Context:** The sample CLI script works on relative paths. Project and output names often contain spaces on real file systems.

**Steps:** Extend the temporary-file CLI script test with an original filename and export path that contain spaces. Run it as one argument per path.

**Acceptance:** The script creates exactly the named output inside the temporary directory, and the exported pixels match the existing tiny drawing fixture. No global filesystem paths are required.

**Files:** [`packages/cli/src/run-script.test.ts`](../packages/cli/src/run-script.test.ts), [`docs/examples/make-assets.json`](examples/make-assets.json).

## 8. Give the six-frame Walk starter a tiny verification guide

**Context:** The animation starter creates editable frames; users can change the timing and see the effects without drawing every pose first.

**Steps:** Choose a six-frame Walk starter and change playback timing. Write a short browser walkthrough that explains how to check the timeline and how to confirm all six frames in an export.

**Acceptance:** Each UI label matches the editor. The final file or sheet can be opened and counted without another tool, and the process identifies where to change individual frame durations.

**Files:** [`docs/SHEET_MAKER.md`](SHEET_MAKER.md), [`apps/web/e2e/animation-maker.spec.ts`](../apps/web/e2e/animation-maker.spec.ts).

## 9. Record the bundled sample's exact tile flip order with a drawing

**Context:** Tile transforms apply clockwise rotation before flips. This can be hard to see on symmetric tiles.

**Steps:** Use an existing asymmetric test tile or draw a small labeled corner grid. Show the source, a rotated and flipped placement, and the expected final pixel positions using an ASCII diagram.

**Acceptance:** The final diagram matches the editor's existing order and a literal test result. Explain the difference between stamping a transformation and modifying the shared tile image.

**Files:** [`docs/CONVENTIONS.md`](CONVENTIONS.md), [`apps/web/e2e/tilemap.spec.ts`](../apps/web/e2e/tilemap.spec.ts).

## 10. Explain which preferences survive closing the editor

**Context:** A standalone tab and a launcher on a new port have different browser-storage lifetimes. New users benefit from knowing how to reopen a saved native file without assuming recovery will appear.

**Steps:** Compare standalone refresh, a new launcher session, and a shared-project save. Add a short FAQ example using the same demo and a disposable browser profile.

**Acceptance:** The example distinguishes a downloaded `.dottery` file from browser recovery and shared daemon state. Every statement agrees with a reproducible check or a documented limit.

**Files:** [`docs/KNOWN_ISSUES.md`](KNOWN_ISSUES.md), [`apps/web/e2e/recovery.spec.ts`](../apps/web/e2e/recovery.spec.ts).
