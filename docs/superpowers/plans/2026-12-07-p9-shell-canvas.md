---
name: dottery-p9-plan
description: P9 shell, device-aligned canvas, navigation and browser verification plan
tags: [dottery, plan, p9]
updated: 2026-12-07
---
# P9 Shell and Canvas Implementation Plan

> For agentic workers: execute bounded tasks with independent review. Preserve the existing task scope and source ownership; no worker commits or publishes.

**Goal:** Implement PROMPT9 only: a dark professional editor shell and exact integer-pixel canvas with navigation, grids, rulers and coordinate inspection.

**Architecture:** React owns the shell and view settings. A pure camera module maps CSS-local pointer coordinates to device-aligned pixels; a native Canvas2D painter draws a core-produced composite at1:1 through an offscreen canvas. CanvasView owns pointer/wheel/resize listeners and schedules imperative paints; it never edits a document.

**Tech stack:** Existing React19.3.1/TypeScript7/Vite8/Vitest5 and public `@dottery/core` / `@dottery/core/formats`; pin local dev-only Playwright1.65.2 and its free Chromium browser for required browser tests. No UI/motion library, services or remote assets.

**Spec:** [[PROMPT_PACK]] lines215–228. The user's latest instruction authorizes P8 completion followed by P9. P8 is published at `f5b794f526cdcae43e987e913b433f83f074da61`; fresh P9 baseline984tests/41files passes. P10 remains gated.

## Global constraints and design

- Work in `apps/web`; only dependency lock/configuration/test scripts and canonical memory may change outside it. Preserve all core/runtime/document/command APIs. Add web's workspace core dependency; use public imports and source aliases for clean checks/dev, built public formats for Node decoder checks.
- No drawing/editing, file operations, history UI or working timeline in P9. Initial original demo project and test fixture are factory-created owned data; live document bytes never change. Drawing controls are honestly disabled. Guide settings are transient view state.
- Desktop chrome: top menu/document strip, left tools, center canvas, right View/Document area, empty bottom timeline and status bar. Charcoal workspace `#17191d`, chrome `#24272d`, panels `#202329`, border `#3a3f49`, text `#e3e6ed`, warm muted accent `#d7a477`. Local Segoe UI/system sans, tabular numeric coordinates,3px control corners. No decorative animation, external fonts or marketing sections. Compact but keyboard-operable; secondary panels collapse on narrow screens without horizontal page overflow.
- The local UI catalog's first retro/hero result was rejected as incompatible with the professional tool brief. Its focused creative-tool result informs dense legible controls/semantic tokens/focus, not a new design-system dependency. Gesture tracking/keyboard navigation is immediate, with no momentum/springs.
- Pointer coordinates are CSS-local to the canvas. `View={zoom:number,panX:number,panY:number,devicePixelRatio:number}` stores integer zoom1..1024 and integer DEVICE-pixel origin; `pixelScale(view)=max(1,round(zoom*dpr))`. This compensates fractional DPR with uniform whole physical cells. Both mappings and all rendering use that scale; display labels distinguish nominal zoom from physical pixel size where needed. No fractional persisted document coordinates.
- Supported wheel/button stops:1,2,3,4,6,8,12,16,24,32,48,64,96,128,192,256,384,512,768,1024. Fit may choose any integer1..1024 so it really is the largest fitting integer; if even1cannot fit, use1and clip. Cursor-anchor rounding error is at most half a physical pixel.
- CanvasView measures its wrapper rectangle, snaps its desired inner edges to whole device coordinates (`ceil(left*dpr)`, `floor(right*dpr)`, likewise Y), uses their differences as backing dimensions, and sets canvas CSS offsets/size to those device values divided by DPR. Avoid arbitrary CSS transforms/stretching. Convert browser pointer positions through the measured canvas bounding rectangle into backing pixels, then divide by DPR before calling pure camera functions. This accounts for CSS layout precision while keeping the canonical camera units stable. Actual screenshots, not this calculation alone, establish displayed alignment.
- Main canvas is `image-rendering:pixelated`; disable smoothing after every reset. Sprite composite is drawn to an offscreen1:1canvas once per image. Draw visible source crops to integer device rectangles. Screen checker squares are8DEVICE pixels, anchored to viewport device origin and clipped to sprite bounds, independent of pan/zoom; surrounding workspace stays solid. Pixel/guide/hover lines are integer1DEVICE-pixel fills, never antialiased strokes. All camera rounding uses `Math.round` (ties toward positive infinity), normalize negative zero, and center the image inside the content rectangle after the ruler inset.
- Rulers are always present and consume20CSS pixels (rounded to device pixels) at top/left; content and input hit testing exclude them. Pixel grid draws only when enabled and nominal zoom>=6; guide grid has independently positive integer X/Y spacing1..2048, signed integer offsets and enabled state. Clip overlays to the sprite/content viewport; bound visible tick/grid work. No separate ruler-visibility feature is needed.
- Pointer capture for pan, cancellation/lost capture/blur cleanup; space+left and middle drag, hand tool/touch pan. Two-pointer pinch changes integer zoom around centroid with simultaneous pan, and reanchors cleanly when pointer count changes. Pinch rounds a continuous desired zoom to the nearest integer, preserving an arbitrary fitted integer when distance has not changed; wheel/buttons use preset stops. Mouse wheel zooms to cursor, ctrl-wheel handles trackpad pinch; pixel-mode small/horizontal wheel deltas or Shift-wheel pan. Retain fractional gesture/wheel totals in transient refs before quantizing View so repeated sub-device-pixel deltas accumulate. This explicit heuristic is testable, not a claim of hardware device identification.
- Keep fast move state in refs; coalesce paints/status to requestAnimationFrame, publish status only when changed. Resize/DPR changes keep the center image point stable; support ResizeObserver plus DPR-change observation and clean StrictMode/unmount disposal. No pointermove-driven whole-app render for every event.
- Canvas focus provides keyboard arrows to pan, +/-zoom,0fit and1actual size; never intercept text-field/system shortcuts. Visible focus and named controls; visible fit/zoom/pan alternatives. Finite invalid geometry rejects, zero-sized mounting is deferred, and excessive canvas allocations show a recoverable message rather than resampling a giant viewport.

## Shared interfaces

Task1 owns `apps/web/src/canvas/view.ts` and `renderer.ts` plus colocated tests:

```ts
type Point = {x:number;y:number};
type View = {zoom:number;panX:number;panY:number;devicePixelRatio:number};
type GuideGrid = {enabled:boolean;spacingX:number;spacingY:number;offsetX:number;offsetY:number};
const ZOOM_LEVELS: readonly number[];
const RULER_SIZE = 20;
function pixelScale(view:View):number;
function screenToPixel(screenX:number,screenY:number,view:View):Point;
function pixelToScreen(pixelX:number,pixelY:number,view:View):Point;
function zoomAt(view:View,zoom:number,screenX:number,screenY:number):View;
function panView(view:View,deltaX:number,deltaY:number):View; // CSS deltas
function fitView(imageWidth:number,imageHeight:number,width:number,height:number,dpr:number):View;
function resizeView(view:View,oldWidth:number,oldHeight:number,width:number,height:number,dpr:number):View;
function stepZoom(zoom:number,direction:-1|1):number;
function nearestZoom(zoom:number):number; // nearest clamped INTEGER, not preset stop
type RenderOptions={pixelGrid:boolean;guide:GuideGrid;hover:Point|null};
function createCanvasRenderer(canvas:HTMLCanvasElement):{
 setImage(image:RasterImage|null):void;
 paint(view:View,options:RenderOptions):void;
 dispose():void;
};
```

Task2 owns `apps/web/src/canvas/CanvasView.tsx` (and a private navigation hook if useful). It consumes only the exact Task1 API above and produces:

```ts
type CanvasStatus={x:number|null;y:number|null;color:{r:number;g:number;b:number;a:number}|null;zoom:number;pixelScale:number;devicePixelRatio:number};
type CanvasViewHandle={zoomIn():void;zoomOut():void;fit():void;setZoom(zoom:number):void;panBy(dx:number,dy:number):void};
type CanvasViewProps={image:RasterImage|null;initialZoom?:number;pixelGrid:boolean;guide:GuideGrid;onStatus?:(status:CanvasStatus)=>void;ref?:React.Ref<CanvasViewHandle>};
function CanvasView(props:CanvasViewProps):React.JSX.Element;
```

The visible canvas has `data-testid="sprite-canvas"`, `data-zoom`, `data-pixel-scale`, `data-origin-x`, `data-origin-y`, `data-dpr` for exact public-view inspection, no mutable window test API. Test fixtures enter App through explicit props; the e2e boot path selects the named4x4fixture only in Vite `mode=e2e`, never in normal production. Status reports out-of-sprite/ruler positions as null; color comes from exact composite RGBA bytes before overlays.

Main owns App/shell/CSS/icons/demo, web manifest/Vite/TS config/lock, Playwright config/specs, docs/memory and integration. No main edits to Task1/2 files until their handoffs. Initial zoom omitted means fit; provided zoom centers image at that integer.

## Task1 — exact camera and native painter

- [ ] Add pure coordinate/zoom/fit/resize tests before implementation: all stops, negative/edge coordinates, odd sizes, DPR1/1.25/1.5/2/3, round trips, cursor-anchor error, largest integer fit, invalid values and bounded extreme inputs. Distinguish missing-module RED from actual regressions.
- [ ] Implement exact shared signatures and documented rounding. Add painter tests for integer destination geometry, smoothing reset, zoom-independent checker, clipped pixel/guide/hover/ruler lines and source ownership. Browser screenshot pixels remain the final renderer reference.
- [ ] Run focused Vitest/Biome/web typecheck where integration exists, report exact results/limits externally. No manifest/config/shared/Task2 edits or commits. Independent scoped mathematical/painter review before final acceptance.

## Task2 — CanvasView navigation and lifecycle

- [ ] Implement shared props/ref/status against Task1 with native pointer capture, wheel/pinch/pan/keyboard, paint scheduling, ResizeObserver/DPR observation and cleanup. Preserve anchor/center and document bytes; nearest integer pinch only.
- [ ] Cover navigation helpers/lifecycle in focused tests where meaningful. Main browser tests exercise actual listeners/gestures/cancellation/StrictMode; report any unavailable integration honestly, not as passing.
- [ ] Report owned files/interfaces/scoped checks externally. No App/CSS/config/Task1 edits, children or commits. Independent integration review checks interactions and disposal.

## Task3 — shell, fixtures, configuration and browser tests (main)

- [ ] Write shell SSR assertions then implement dark layout with functioning view controls, coordinate/color status and guide configuration, accessible help/focus and narrow layout. Timeline empty, future drawing controls disabled. Create a small original demo and opaque/partial/transparent4x4color fixture through existing core factories/renderFrames. No source-model mutation path.
- [ ] Pin Playwright1.65.2, add workspace core dependency and test:e2e script, source/build aliases and typed e2e config. Install only the free Chromium browser required for testing. Exclude generated reports/artifacts using existing ignore patterns; keep screenshots external or ignored.
- [ ] Required real Playwright test: an opaque16-color4x4fixture atzoom16, exact screenshot device pixels at every cell center and COMPLETE boundary runs on both sides of each border, comparing independent literal colors; grid off for source-border checks. Independently derive expected cell width as `max(1,round(zoom*dpr))` and centered image origin from actual canvas physical extents/ruler inset; do not take expected scale/origin solely from data attributes or production mapping functions. Use a separate alpha/checker fixture and separate exact overlay tests. Test DPR1/1.25/1.5/2, odd/fractional canvas placement and viewport, low/high zoom; raw screenshot pixel checks via existing PNG decoder, not a canvas self-reported buffer alone.
- [ ] Browser navigation tests: cursor anchored wheel/ctrl-pinch, trackpad/space/middle/touch pan, two-pointer pinch, cancellation/blur, fit largest integer, resize/DPR reflow, negative hover and exact alpha/color status, guide edit validation, keyboard/forms, narrow/reduced-motion layout, no console errors. Compare source snapshot unchanged.

## Task4 — review, verification and publication

- [ ] Gather scoped reports/reviews; reproduce material findings with failing/passing regressions, preserve source ownership. Main full lint/native typecheck/tests/build/frozen install and e2e from fresh built/public data. Inspect actual browser screenshots at desktop/narrow sizes, clipping, focus, contrast and exact grids. Document hardware/browser/platform limits honestly.
- [ ] Fresh final whole-P9 review, actual docs/contracts/counts/agent parity/task/log/handoff/private memory. Review staged files and source hashes, commit/publish under standing authorization, verify exact local/remote/GitHub SHA/clean tree. Stop before P10.

## Review focus

1. Fractional DPR and odd canvas dimensions: identical physical cell widths, crisp borders and mapping agree after resize/pan/zoom.
2. Pinch/wheel/pointer transitions and cancellation: stable anchor, no stuck capture/space state, no page-scroll or form shortcut theft.
3. Overlay order: checker size does not scale; grids/rulers clip; hover/status reads original RGBA and does not corrupt source pixels.
4. Largest fit and extreme inputs: remain integer, never silently resample or allocate unbounded canvases/work.
5. Scope/claims: no simulated drawing/timeline/daemon; dependency public boundaries, source immutability, SSR and browser lifecycle remain correct.

## Execution ledger

- Startup protocol complete: published clean mainf5b794f, fresh984tests/41files, docs/decisions/conventions read. Created `p9/shell-canvas`. Public MDN canvas/DPR/crisp-pixel and Playwright documentation consulted; physical alignment choice above is an implementation decision, not a browser guarantee. No P9 product code or dependency install yet.
- Preflight simplification: rulers are always present as the brief requires; remove the unrequested visibility toggle from painter/CanvasView interfaces. Fit/hit-test/resize/painter therefore share the same fixed ruler inset without another state dimension.
- Builder check raised physical CSS/backing alignment/oracle independence and fractional gesture accumulation/rebasing. Main resolved both above: snap inner physical canvas edges and explicitly adapt measured event coordinates; retain continuous input totals and rebase pointer-count transitions. Pinch rounds to any integer while wheel/buttons use preset stops, avoiding an unchanged-distance jump from a fitted nonpreset zoom. These are implementation choices within the approved P9 brief, not new user requirements. Actual browser proof remains mandatory.
- Resumed from the named session after its provider turn limit. Task1 was delivered; Task2 had never started. User now explicitly authorizes P9 completion then P10, stopping before P11. Existing shell/config/fixtures/tests were preserved. CanvasView/navigation is delivered; 1081 unit tests, lint, web typecheck, builds and frozen install pass before repair.
- Real browser checks establish 13/17 passing cases and reproduce fractional CSS canvas placement drift. Independent review reproduces inverse-boundary floating error and intermediate native resize over-allocation. KI-014–016 are assigned for bounded repair; final browser/workspace verification and review remain pending. The earlier stop-before-P10 instruction is superseded only by the new explicit user authorization.
- Final implementation, repairs and all Task1–Task4 verification/review work are accepted. Fresh closeout passes1100unit/19browser tests, lint149, native typechecks, five builds and frozen installation. Both independent final source/repair review and documentation audit report no material findings; all35candidate hashes match. No workers remain active. Commit/publication is the remaining Task4 closeout action, followed by the already authorized P10; stop before P11.
- Task4 publication is complete: `74b8543850bee56d7ce0069818cf03347a837488` matches local/remote/GitHub main exactly with a clean publication boundary. All tasks are complete; P10 is authorized next and P11 remains gated.

Related: [[HANDOFF]], [[TASKS]], [[DECISIONS]], [[TESTING]].
