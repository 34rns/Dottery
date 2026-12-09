import type { RGBA } from "@dottery/core";
import type { RasterImage } from "@dottery/core/formats";
import { type JSX, type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import { actionAttributes, actionButton } from "../actions/registry.js";
import type { Tool, ToolSample } from "../tools/types.js";
import type { WatchCursor } from "../watch/useWatchPlayback.js";
import type { DirtyRect } from "./composite.js";
import {
  alignViewport,
  type CanvasLayout,
  localPoint,
  NavigationDeltas,
  PointerNavigation,
} from "./navigation.js";
import {
  type CanvasReference,
  isCanvasReference,
  nudgeReference,
  pickReference,
  type ReferenceHandle,
  type ReferenceTransform,
  referenceBounds,
  referenceCompareEdge,
  sameReferenceDisplay,
  transformReference,
} from "./reference.js";
import { type CanvasColors, type CanvasOverlay, createCanvasRenderer } from "./renderer.js";
import {
  fitView,
  type GuideGrid,
  type Point,
  pixelScale,
  pixelToScreen,
  RULER_SIZE,
  resizeView,
  screenToPixel,
  stepZoom,
  type View,
  zoomAt,
} from "./view.js";
import "./reference.css";

export type CanvasStatus = {
  x: number | null;
  y: number | null;
  color: { r: number; g: number; b: number; a: number } | null;
  zoom: number;
  pixelScale: number;
  devicePixelRatio: number;
};

export type CanvasViewHandle = {
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
  setZoom(zoom: number): void;
  panBy(dx: number, dy: number): void;
  followPixel(x: number, y: number, centerAlways?: boolean): void;
  cancelReferenceGesture(): void;
};

export type CanvasViewProps = {
  image: RasterImage | null;
  dirty?: DirtyRect | null;
  managedShortcuts?: boolean;
  displayImage?: RasterImage | null;
  watchImage?: RasterImage | null;
  watchCursor?: WatchCursor | null;
  initialZoom?: number;
  pixelGrid: boolean;
  reducedMotion?: boolean;
  colors?: CanvasColors;
  guide: GuideGrid;
  tool?: Tool | null;
  overlay?: () => CanvasOverlay;
  onStatus?: (status: CanvasStatus) => void;
  references?: readonly CanvasReference[];
  selectedReferenceId?: string | null;
  referenceCompare?: number | null;
  onReferenceTransform?: (id: string, transform: ReferenceTransform) => void;
  onReferencePick?: (color: RGBA) => void;
  ref?: Ref<CanvasViewHandle>;
};

type Controller = CanvasViewHandle & {
  refresh(): void;
  retry(): void;
  startReference(event: PointerEvent, handle: ReferenceHandle): void;
  referenceKey(event: KeyboardEvent, handle: ReferenceHandle): void;
};
type ReferenceDrag = {
  pointerId: number;
  handle: ReferenceHandle;
  entry: CanvasReference;
  compare: number | null | undefined;
  start: Point;
  draft: ReferenceTransform | null;
};
const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

function sameStatus(a: CanvasStatus | null, b: CanvasStatus): boolean {
  return (
    a !== null &&
    a.x === b.x &&
    a.y === b.y &&
    a.zoom === b.zoom &&
    a.pixelScale === b.pixelScale &&
    a.devicePixelRatio === b.devicePixelRatio &&
    a.color?.r === b.color?.r &&
    a.color?.g === b.color?.g &&
    a.color?.b === b.color?.b &&
    a.color?.a === b.color?.a
  );
}

export function CanvasView({ ref, ...props }: CanvasViewProps): JSX.Element {
  const {
    image,
    dirty,
    managedShortcuts,
    displayImage,
    watchImage,
    watchCursor,
    initialZoom,
    pixelGrid,
    reducedMotion,
    colors,
    guide,
    tool,
    overlay,
    onStatus,
    references,
    selectedReferenceId,
    referenceCompare,
    onReferenceTransform,
    onReferencePick,
  } = props;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<Controller | null>(null);
  const current = useRef(props);
  const referenceControlsRef = useRef<HTMLDivElement>(null);
  const watchOverlayRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => controllerRef.current?.zoomIn(),
      zoomOut: () => controllerRef.current?.zoomOut(),
      fit: () => controllerRef.current?.fit(),
      setZoom: (zoom) => controllerRef.current?.setZoom(zoom),
      panBy: (dx, dy) => controllerRef.current?.panBy(dx, dy),
      followPixel: (x, y, centerAlways) => controllerRef.current?.followPixel(x, y, centerAlways),
      cancelReferenceGesture: () => controllerRef.current?.cancelReferenceGesture(),
    }),
    [],
  );

  useEffect(() => {
    const wrapperNode = wrapperRef.current;
    const canvasNode = canvasRef.current;
    const windowNode = canvasNode?.ownerDocument.defaultView;
    if (!wrapperNode || !canvasNode || !windowNode) return;
    const wrapper = wrapperNode;
    const canvas = canvasNode;
    const host = windowNode;
    const document = canvas.ownerDocument;
    const gesture = new PointerNavigation();
    const deltas = new NavigationDeltas();
    const pointerIds = new Set<number>();
    const touches = new Map<number, Point>();
    let activeTool = current.current.tool ?? null;
    let antsTimer: number | null = null;
    let toolPointer: { id: number; button: number } | null = null;
    let referenceDrag: ReferenceDrag | null = null;
    let space = false;
    let renderer: ReturnType<typeof createCanvasRenderer> | null = null;
    let loadedImage: RasterImage | null | undefined;
    let loadedPreview: RasterImage | null | undefined;
    let view: View = { zoom: 1, panX: 0, panY: 0, devicePixelRatio: 1 };
    let layout: (CanvasLayout & { dpr: number }) | null = null;
    let pointer: Point | null = null; // Latest client coordinates; hover is remapped after each camera change.
    let ready = false;
    let disposed = false;
    let frame: number | null = null;
    let lastStatus: CanvasStatus | null = null;
    let lastCallback = current.current.onStatus;
    let resolution: MediaQueryList | null = null;

    function schedule(): void {
      if (!disposed && frame === null) frame = host.requestAnimationFrame(paint);
    }

    function releasePointer(id: number): void {
      pointerIds.delete(id);
      try {
        if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
      } catch {
        // A cancelled/retired native pointer may already have lost capture.
      }
    }

    function cursor(): void {
      canvas.style.cursor =
        gesture.size > 0 || referenceDrag?.handle === "move"
          ? "grabbing"
          : referenceDrag
            ? "nwse-resize"
            : space || !activeTool?.active
              ? "grab"
              : "crosshair";
    }

    function clearPreview(): void {
      if (loadedPreview !== null) renderer?.setPreview(null);
      loadedPreview = null;
    }

    function cancelTool(release = true): void {
      const previous = toolPointer;
      toolPointer = null;
      if (previous || activeTool?.drawing) activeTool?.cancel();
      if (previous && release) {
        touches.delete(previous.id);
        releasePointer(previous.id);
      }
      clearPreview();
    }

    function cancelReference(): void {
      if (!referenceDrag) return;
      const { pointerId } = referenceDrag;
      referenceDrag = null;
      releasePointer(pointerId);
      cursor();
    }

    function cancelReferenceGesture(): void {
      if (!referenceDrag) return;
      cancelReference();
      pointer = null;
      schedule();
    }

    function clearPointers(): void {
      gesture.clear();
      cancelTool();
      cancelReference();
      touches.clear();
      for (const id of pointerIds) releasePointer(id);
      pointer = null;
      deltas.reset();
      cursor();
    }

    function clearViewport(): void {
      ready = false;
      canvas.width = 0;
      canvas.height = 0;
      canvas.style.width = "0px";
      canvas.style.height = "0px";
      if (referenceControlsRef.current) referenceControlsRef.current.hidden = true;
      if (watchOverlayRef.current) watchOverlayRef.current.hidden = true;
      clearPointers();
    }

    function center(): Point {
      const dpr = view.devicePixelRatio;
      const inset = Math.round(RULER_SIZE * dpr);
      return {
        x: (inset + Math.max(0, canvas.width - inset) / 2) / dpr,
        y: (inset + Math.max(0, canvas.height - inset) / 2) / dpr,
      };
    }

    function initialize(next: CanvasLayout, dpr: number): View {
      const { image, initialZoom } = current.current;
      const fitted = image
        ? fitView(image.width, image.height, next.width / dpr, next.height / dpr, dpr)
        : { zoom: 1, panX: 0, panY: 0, devicePixelRatio: dpr };
      if (initialZoom === undefined) return fitted;
      const scale = pixelScale({ ...fitted, zoom: initialZoom });
      const inset = Math.round(RULER_SIZE * dpr);
      const panX = Math.round(
        inset + (Math.max(0, next.width - inset) - (image?.width ?? 0) * scale) / 2,
      );
      const panY = Math.round(
        inset + (Math.max(0, next.height - inset) - (image?.height ?? 0) * scale) / 2,
      );
      return {
        zoom: initialZoom,
        panX: panX === 0 ? 0 : panX,
        panY: panY === 0 ? 0 : panY,
        devicePixelRatio: dpr,
      };
    }

    function measure(): void {
      const dpr = host.devicePixelRatio;
      const next = alignViewport(wrapper.getBoundingClientRect(), dpr);
      if (!next) {
        clearViewport();
        setError(null);
        return;
      }
      if (!renderer) renderer = createCanvasRenderer(canvas);
      const imageChanged = loadedImage !== current.current.image;
      const dimensionsChanged =
        loadedImage?.width !== current.current.image?.width ||
        loadedImage?.height !== current.current.image?.height;
      const resized =
        layout !== null &&
        (layout.width !== next.width || layout.height !== next.height || layout.dpr !== dpr);
      let nextView = view;
      if (dimensionsChanged || layout === null) nextView = initialize(next, dpr);
      else if (resized && layout) {
        nextView = resizeView(
          view,
          layout.width / layout.dpr,
          layout.height / layout.dpr,
          next.width / dpr,
          next.height / dpr,
          dpr,
        );
      }
      if (imageChanged) {
        renderer.setImage(current.current.image, current.current.dirty);
        loadedPreview = null;
        loadedImage = current.current.image;
      }
      view = nextView;
      if (dimensionsChanged || resized) clearPointers();
      else if (imageChanged) {
        cancelTool();
        cancelReference();
      }
      canvas.style.left = `${next.offsetX}px`;
      canvas.style.top = `${next.offsetY}px`;
      canvas.style.width = `${next.cssWidth}px`;
      canvas.style.height = `${next.cssHeight}px`;
      // Shrink before growing either axis so intermediate native allocations stay bounded too.
      if (next.height < canvas.height) canvas.height = next.height;
      if (canvas.width !== next.width) canvas.width = next.width;
      if (canvas.height !== next.height) canvas.height = next.height;
      layout = { ...next, dpr };
      ready = true;
    }

    function pointAt(client: Point): Point {
      return localPoint(
        client.x,
        client.y,
        canvas.getBoundingClientRect(),
        canvas.width,
        canvas.height,
        view.devicePixelRatio,
      );
    }

    function inContent(point: Point): boolean {
      const dpr = view.devicePixelRatio;
      const inset = Math.round(RULER_SIZE * dpr);
      return (
        point.x * dpr >= inset &&
        point.y * dpr >= inset &&
        point.x * dpr < canvas.width &&
        point.y * dpr < canvas.height
      );
    }

    function hoverPixel(): Point | null {
      if (!ready || !pointer || !loadedImage) return null;
      const point = pointAt(pointer);
      if (!inContent(point)) return null;
      const pixel = screenToPixel(point.x, point.y, view);
      return pixel.x >= 0 &&
        pixel.y >= 0 &&
        pixel.x < loadedImage.width &&
        pixel.y < loadedImage.height
        ? pixel
        : null;
    }

    function publish(hover: Point | null): void {
      let color: CanvasStatus["color"] = null;
      if (hover && loadedImage) {
        const offset = (hover.y * loadedImage.width + hover.x) * 4;
        const data = loadedImage.data;
        color = {
          r: data[offset] ?? 0,
          g: data[offset + 1] ?? 0,
          b: data[offset + 2] ?? 0,
          a: data[offset + 3] ?? 0,
        };
      }
      const status: CanvasStatus = {
        x: hover?.x ?? null,
        y: hover?.y ?? null,
        color,
        zoom: view.zoom,
        pixelScale: pixelScale(view),
        devicePixelRatio: view.devicePixelRatio,
      };
      const callback = current.current.onStatus;
      if (lastCallback !== callback || !sameStatus(lastStatus, status)) {
        lastStatus = status;
        lastCallback = callback;
        callback?.(status);
      }
    }

    function selectedReference(): CanvasReference | undefined {
      const { references, selectedReferenceId, onReferenceTransform } = current.current;
      if (!selectedReferenceId || !onReferenceTransform) return;
      return references?.find(
        (entry) =>
          entry.reference.id === selectedReferenceId &&
          !entry.reference.locked &&
          isCanvasReference(entry),
      );
    }

    function showReferenceControls(entry: CanvasReference | undefined): void {
      const controls = referenceControlsRef.current;
      if (!controls) return;
      if (!entry || !layout || !loadedImage) {
        controls.hidden = true;
        return;
      }
      const { dpr, offsetX, offsetY } = layout;
      const inset = Math.round(RULER_SIZE * dpr);
      const pixels = pixelScale(view);
      const bounds = referenceBounds(entry, view, pixels);
      const split = referenceCompareEdge(
        current.current.referenceCompare,
        view.panX,
        loadedImage.width * pixels,
      );
      const left = Math.max(inset, split ?? view.panX, bounds.left);
      const top = Math.max(inset, view.panY, bounds.top);
      const right = Math.min(canvas.width, view.panX + loadedImage.width * pixels, bounds.right);
      const bottom = Math.min(
        canvas.height,
        view.panY + loadedImage.height * pixels,
        bounds.bottom,
      );
      controls.hidden = right <= left || bottom <= top;
      if (controls.hidden) return;
      const { style } = controls;
      style.left = `${offsetX + inset / dpr}px`;
      style.top = `${offsetY + inset / dpr}px`;
      style.width = `${(canvas.width - inset) / dpr}px`;
      style.height = `${(canvas.height - inset) / dpr}px`;
      style.setProperty("--reference-left", `${(left - inset) / dpr}px`);
      style.setProperty("--reference-top", `${(top - inset) / dpr}px`);
      style.setProperty("--reference-right", `${(right - inset) / dpr}px`);
      style.setProperty("--reference-bottom", `${(bottom - inset) / dpr}px`);
    }

    function showWatchCursor(): void {
      const group = watchOverlayRef.current;
      const pointer = current.current.watchCursor;
      if (!group) return;
      group.hidden = !pointer || !layout;
      if (!pointer || !layout) return;
      const { offsetX, offsetY, dpr } = layout;
      const inset = Math.round(RULER_SIZE * dpr) / dpr;
      group.style.clipPath = `inset(${offsetY + inset}px 0 0 ${offsetX + inset}px)`;
      const place = (element: Element | undefined, point: Point, badge = false) => {
        if (!(element instanceof HTMLElement)) return;
        const { x, y } = pixelToScreen(point.x + 0.5, point.y + 0.5, view);
        const left = offsetX + x;
        const top = offsetY + y;
        element.hidden =
          x < inset || y < inset || x >= canvas.width / dpr || y >= canvas.height / dpr;
        const dx = badge
          ? Math.min(left + 7, offsetX + canvas.width / dpr - element.offsetWidth - 3)
          : left - 3;
        const dy = badge ? Math.max(offsetY + inset, top - 24) : top - 3;
        element.style.transform = `translate(${Math.round(dx)}px, ${Math.round(dy)}px)`;
      };
      for (const [index, point] of pointer.trail.entries()) place(group.children[index], point);
      place(group.lastElementChild ?? undefined, pointer, true);
    }

    function paint(timestamp = 0): void {
      frame = null;
      if (disposed) return;
      try {
        const backingReset = !ready;
        measure();
        const hover = hoverPixel();
        if (ready && renderer) {
          const watchImage = current.current.watchImage;
          const preview =
            activeTool?.drawOverlay() ?? watchImage ?? current.current.displayImage ?? null;
          if (loadedPreview !== preview) {
            // A historical composite can differ everywhere, regardless of its original dirty hint.
            if (preview && preview === watchImage) renderer.setPreview(preview, null);
            else renderer.setPreview(preview);
            loadedPreview = preview;
          }
          const overlay = current.current.overlay?.();
          const selected = selectedReference();
          const draft = referenceDrag?.draft;
          const referencePreview =
            selected && draft
              ? { ...selected, reference: { ...selected.reference, ...draft } }
              : selected;
          const references = current.current.references;
          const reduce =
            current.current.reducedMotion ||
            host.matchMedia("(prefers-reduced-motion: reduce)").matches;
          renderer.paint(view, {
            pixelGrid: current.current.pixelGrid,
            ...(current.current.colors ? { colors: current.current.colors } : {}),
            guide: current.current.guide,
            hover,
            ...overlay,
            antsPhase: reduce ? 0 : Math.floor(timestamp / 120) % 8,
            references:
              draft && referencePreview
                ? references?.map((entry) => (entry === selected ? referencePreview : entry))
                : references,
            referenceCompare: current.current.referenceCompare,
            backingReset,
          });
          if (referencePreview && renderer.isReferenceUnavailable(referencePreview.reference.id)) {
            showReferenceControls(undefined);
            cancelReferenceGesture();
          } else showReferenceControls(referencePreview);
          showWatchCursor();
          if (
            overlay?.selection &&
            !reduce &&
            document.visibilityState !== "hidden" &&
            antsTimer === null
          )
            antsTimer = host.setTimeout(() => {
              antsTimer = null;
              schedule();
            }, 120);
          canvas.dataset.zoom = String(view.zoom);
          canvas.dataset.pixelScale = String(pixelScale(view));
          canvas.dataset.originX = String(view.panX);
          canvas.dataset.originY = String(view.panY);
          canvas.dataset.dpr = String(view.devicePixelRatio);
          setError(null);
        }
        publish(hover);
      } catch (cause) {
        clearViewport();
        setError(
          cause instanceof Error
            ? cause.message
            : "Could not allocate canvas; try a smaller viewport",
        );
        publish(null);
      }
    }

    function change(next: View, resetDeltas = true): void {
      cancelTool();
      cancelReference();
      view = next;
      gesture.rebase(view);
      if (resetDeltas) deltas.reset();
      schedule();
    }

    function prepareCamera(): boolean {
      const image = current.current.image;
      if (!ready || loadedImage?.width !== image?.width || loadedImage?.height !== image?.height) {
        try {
          measure();
        } catch {
          schedule(); // The normal paint path reports canvas allocation and layout errors.
          return false;
        }
      }
      return ready;
    }

    function setZoom(zoom: number): void {
      pixelScale({ ...view, zoom });
      if (!prepareCamera()) return;
      const anchor = center();
      change(zoomAt(view, zoom, anchor.x, anchor.y));
    }

    function fit(): void {
      if (!prepareCamera() || !loadedImage) return;
      change(
        fitView(
          loadedImage.width,
          loadedImage.height,
          canvas.width / view.devicePixelRatio,
          canvas.height / view.devicePixelRatio,
          view.devicePixelRatio,
        ),
      );
    }

    function panBy(dx: number, dy: number): void {
      if (prepareCamera()) change(deltas.pan(view, dx, dy), false);
    }

    function followPixel(x: number, y: number, centerAlways = false): void {
      if (
        !ready ||
        !loadedImage ||
        x < 0 ||
        y < 0 ||
        x >= loadedImage.width ||
        y >= loadedImage.height
      )
        return;
      const zoom = Math.max(4, view.zoom);
      const dpr = view.devicePixelRatio;
      const inset = Math.round(RULER_SIZE * dpr) / dpr;
      const right = canvas.width / dpr;
      const bottom = canvas.height / dpr;
      const margin = Math.max(0, Math.min(48, (right - inset) / 4, (bottom - inset) / 4));
      const screen = pixelToScreen(x + 0.5, y + 0.5, view);
      if (
        !centerAlways &&
        zoom === view.zoom &&
        screen.x >= inset + margin &&
        screen.x <= right - margin &&
        screen.y >= inset + margin &&
        screen.y <= bottom - margin
      )
        return;
      const { x: centerX, y: centerY } = center();
      const scale = pixelScale({ ...view, zoom });
      change({
        ...view,
        zoom,
        panX: Math.round(centerX * view.devicePixelRatio - (x + 0.5) * scale),
        panY: Math.round(centerY * view.devicePixelRatio - (y + 0.5) * scale),
      });
    }

    function sample(event: PointerEvent, button: number): ToolSample {
      const point = pointAt({ x: event.clientX, y: event.clientY });
      return {
        ...screenToPixel(point.x, point.y, view),
        button,
        pressure: event.pressure,
        shiftKey: Boolean(event.shiftKey),
        ctrlKey: Boolean(event.ctrlKey),
        altKey: Boolean(event.altKey),
      };
    }

    function capture(event: PointerEvent): void {
      event.preventDefault();
      canvas.focus({ preventScroll: true });
      pointer = { x: event.clientX, y: event.clientY };
      pointerIds.add(event.pointerId);
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Native capture can race pointer cancellation; window up/cancel also retires it.
      }
    }

    function referenceDraft(drag: ReferenceDrag, event: PointerEvent): ReferenceTransform | null {
      if (!loadedImage) return null;
      const point = pointAt({ x: event.clientX, y: event.clientY });
      const units = view.devicePixelRatio / pixelScale(view);
      return transformReference(
        drag.entry,
        drag.handle,
        loadedImage,
        {
          x: (point.x - drag.start.x) * units,
          y: (point.y - drag.start.y) * units,
        },
        Math.min(2, 6 * units),
      );
    }

    function isCurrentReference(drag: ReferenceDrag): boolean {
      const entry = selectedReference();
      return (
        !!entry &&
        entry.reference.id === drag.entry.reference.id &&
        current.current.referenceCompare === drag.compare &&
        sameReferenceDisplay(entry, drag.entry)
      );
    }

    function pickCanvasReference(event: PointerEvent, point: Point): boolean {
      const { onReferencePick, references, referenceCompare } = current.current;
      if (
        !loadedImage ||
        !onReferencePick ||
        space ||
        event.button !== 0 ||
        !event.altKey ||
        !event.shiftKey ||
        event.ctrlKey
      )
        return false;
      event.preventDefault();
      canvas.focus({ preventScroll: true });
      pointer = { x: event.clientX, y: event.clientY };
      const available = references?.filter(
        (entry) => !renderer?.isReferenceUnavailable(entry.reference.id),
      );
      const color = pickReference(available ?? [], view, loadedImage, point, referenceCompare);
      if (color) onReferencePick(color);
      schedule();
      return true;
    }

    function startReference(event: PointerEvent, handle: ReferenceHandle): void {
      if (
        !ready ||
        !loadedImage ||
        referenceDrag ||
        toolPointer ||
        gesture.size > 0 ||
        space ||
        event.metaKey ||
        event.button !== 0
      )
        return;
      const point = pointAt({ x: event.clientX, y: event.clientY });
      if (!inContent(point) || pickCanvasReference(event, point) || event.altKey || event.ctrlKey)
        return;
      const entry = selectedReference();
      if (!entry || referenceControlsRef.current?.hidden) return;
      referenceDrag = {
        pointerId: event.pointerId,
        handle,
        entry,
        compare: current.current.referenceCompare,
        start: point,
        draft: null,
      };
      capture(event);
      cursor();
      schedule();
    }

    function referenceKey(event: KeyboardEvent, handle: ReferenceHandle): void {
      if (
        !ready ||
        !loadedImage ||
        referenceDrag ||
        event.defaultPrevented ||
        event.isComposing ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey
      )
        return;
      if (!Object.hasOwn(ARROWS, event.key)) return;
      const direction = ARROWS[event.key];
      const entry = selectedReference();
      if (!entry || !direction) return;
      event.preventDefault();
      const transform = nudgeReference(entry, handle, loadedImage, direction);
      if (transform) current.current.onReferenceTransform?.(entry.reference.id, transform);
    }

    function pointerDown(event: PointerEvent): void {
      if (
        !ready ||
        !loadedImage ||
        referenceDrag ||
        event.metaKey ||
        pointerIds.has(event.pointerId)
      )
        return;
      if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
      const client = { x: event.clientX, y: event.clientY };
      const point = pointAt(client);
      if (!inContent(point)) return;
      const touch = event.pointerType === "touch";
      if ((toolPointer || gesture.size > 0) && (!touch || touches.size === 0)) return;
      if (!toolPointer && gesture.size === 0 && pickCanvasReference(event, point)) return;
      if (touch) {
        if (touches.size >= 2) return;
        touches.set(event.pointerId, client);
        if (touches.size > 1) {
          // Keep the first touch captured while retiring its drawing gesture.
          cancelTool(false);
          for (const [id, position] of touches) gesture.start(id, pointAt(position), view);
          capture(event);
          deltas.reset();
          cursor();
          schedule();
          return;
        }
      }
      const pan =
        (!activeTool?.active && !(event.altKey && activeTool)) || space || event.button === 1;
      if (pan) {
        if (event.button === 2 || event.ctrlKey || event.altKey) {
          touches.delete(event.pointerId);
          return;
        }
        gesture.start(event.pointerId, point, view);
      } else {
        if (!activeTool?.onPointerDown(sample(event, event.button))) {
          touches.delete(event.pointerId);
          schedule();
          return;
        }
        toolPointer = { id: event.pointerId, button: event.button };
      }
      capture(event);
      deltas.reset();
      cursor();
      schedule();
    }

    function pointerMove(event: PointerEvent): void {
      if (!ready) return;
      if (referenceDrag) {
        if (referenceDrag.pointerId !== event.pointerId) return;
        event.preventDefault();
        referenceDrag.draft = referenceDraft(referenceDrag, event);
        schedule();
        return;
      }
      if (toolPointer && toolPointer.id !== event.pointerId) return;
      pointer = { x: event.clientX, y: event.clientY };
      if (touches.has(event.pointerId)) touches.set(event.pointerId, pointer);
      if (toolPointer) {
        event.preventDefault();
        for (const coalesced of event.getCoalescedEvents?.() ?? []) {
          if (coalesced.pointerId === toolPointer.id) {
            activeTool?.onPointerMove(sample(coalesced, toolPointer.button));
          }
        }
        activeTool?.onPointerMove(sample(event, toolPointer.button));
        schedule();
        return;
      }
      const next = gesture.move(event.pointerId, pointAt(pointer));
      if (next) {
        event.preventDefault();
        view = next;
      }
      schedule();
    }

    function pointerEnd(event: PointerEvent): void {
      if (referenceDrag?.pointerId === event.pointerId) {
        const drag = referenceDrag;
        const transform =
          event.type === "pointerup" && isCurrentReference(drag)
            ? referenceDraft(drag, event)
            : null;
        cancelReference();
        pointer = null;
        schedule();
        if (transform) current.current.onReferenceTransform?.(drag.entry.reference.id, transform);
        return;
      }
      if (toolPointer?.id === event.pointerId) {
        // Retire before callbacks/release: pointerup also bubbles to the window.
        const previous = toolPointer;
        toolPointer = null;
        if (event.type === "pointerup") activeTool?.onPointerUp(sample(event, previous.button));
        else activeTool?.cancel();
      } else if (gesture.has(event.pointerId)) gesture.end(event.pointerId, view);
      else return;
      touches.delete(event.pointerId);
      releasePointer(event.pointerId);
      if (event.pointerType === "touch" || event.type !== "pointerup") pointer = null;
      else pointer = { x: event.clientX, y: event.clientY };
      cursor();
      schedule();
    }

    function pointerLeave(): void {
      pointer = null;
      schedule();
    }

    function wheel(event: WheelEvent): void {
      if (!ready || !loadedImage) return;
      const client = { x: event.clientX, y: event.clientY };
      const point = pointAt(client);
      if (!inContent(point)) return;
      cancelTool();
      cancelReference();
      schedule();
      if (event.metaKey || event.altKey) return;
      event.preventDefault();
      pointer = client;
      change(deltas.wheel(view, event, canvas.height / view.devicePixelRatio, point), false);
    }

    function keyDown(event: KeyboardEvent): void {
      if (event.target !== canvas || event.defaultPrevented || event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (referenceDrag) cancelReferenceGesture();
        else {
          activeTool?.onKey(event.key);
          cancel();
        }
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === " ") {
        event.preventDefault();
        space = true;
        cancelTool();
        cancelReference();
        cursor();
        schedule();
        return;
      }
      if (activeTool?.onKey(event.key)) {
        event.preventDefault();
        schedule();
        return;
      }
      if (current.current.managedShortcuts) return;
      const actions: Record<string, () => void> = {
        ArrowLeft: () => panBy(-32, 0),
        ArrowRight: () => panBy(32, 0),
        ArrowUp: () => panBy(0, -32),
        ArrowDown: () => panBy(0, 32),
        "+": () => setZoom(stepZoom(view.zoom, 1)),
        "=": () => setZoom(stepZoom(view.zoom, 1)),
        "-": () => setZoom(stepZoom(view.zoom, -1)),
        "0": fit,
        "1": () => setZoom(1),
      };
      const action = actions[event.key];
      if (action) {
        event.preventDefault();
        action();
      }
    }

    function cancel(): void {
      space = false;
      clearPointers();
      schedule();
    }

    function canvasBlur(): void {
      if (toolPointer || referenceDrag || gesture.size > 0) cancel();
      else {
        // Idle floating edits must survive focus moving to editor menus and dialogs.
        space = false;
        pointer = null;
        schedule();
      }
    }

    function keyUp(event: KeyboardEvent): void {
      if (event.key !== " ") return;
      space = false;
      cursor();
    }

    function contextMenu(event: MouseEvent): void {
      if (
        ready &&
        loadedImage &&
        (activeTool?.active || (activeTool && event.altKey)) &&
        !space &&
        event.button === 2 &&
        inContent(pointAt({ x: event.clientX, y: event.clientY }))
      )
        event.preventDefault();
    }

    function viewportChanged(): void {
      clearPointers();
      schedule();
    }

    function visibility(): void {
      if (document.hidden) cancel();
    }

    function observeResolution(): void {
      resolution?.removeEventListener("change", resolutionChanged);
      resolution = host.matchMedia(`(resolution: ${host.devicePixelRatio}dppx)`);
      resolution.addEventListener("change", resolutionChanged);
    }

    function resolutionChanged(): void {
      observeResolution();
      viewportChanged();
    }

    const controller: Controller = {
      zoomIn: () => setZoom(stepZoom(view.zoom, 1)),
      zoomOut: () => setZoom(stepZoom(view.zoom, -1)),
      fit,
      setZoom,
      panBy,
      followPixel,
      cancelReferenceGesture,
      startReference,
      referenceKey,
      refresh: () => {
        const next = current.current.tool ?? null;
        if (activeTool !== next) {
          clearPointers();
          activeTool = next;
          cursor();
        } else if (loadedImage !== current.current.image) {
          cancelTool();
          cancelReference();
        } else if (referenceDrag && !isCurrentReference(referenceDrag)) cancelReference();
        schedule();
      },
      retry: () => {
        clearPointers();
        renderer?.dispose();
        renderer = null;
        loadedImage = undefined;
        loadedPreview = undefined;
        schedule();
      },
    };
    controllerRef.current = controller;
    const observer = new ResizeObserver(viewportChanged);
    observer.observe(wrapper);
    observeResolution();
    cursor();
    canvas.addEventListener("pointerdown", pointerDown);
    canvas.addEventListener("pointermove", pointerMove);
    canvas.addEventListener("pointerup", pointerEnd);
    canvas.addEventListener("pointercancel", pointerEnd);
    canvas.addEventListener("lostpointercapture", pointerEnd);
    canvas.addEventListener("pointerleave", pointerLeave);
    canvas.addEventListener("wheel", wheel, { passive: false });
    canvas.addEventListener("keydown", keyDown);
    canvas.addEventListener("contextmenu", contextMenu);
    canvas.addEventListener("blur", canvasBlur);
    host.addEventListener("pointerup", pointerEnd);
    host.addEventListener("pointercancel", pointerEnd);
    host.addEventListener("blur", cancel);
    host.addEventListener("keyup", keyUp);
    host.addEventListener("resize", viewportChanged);
    host.addEventListener("scroll", viewportChanged, true);
    document.addEventListener("visibilitychange", visibility);
    schedule();

    return () => {
      disposed = true;
      if (frame !== null) host.cancelAnimationFrame(frame);
      if (antsTimer !== null) host.clearTimeout(antsTimer);
      observer.disconnect();
      resolution?.removeEventListener("change", resolutionChanged);
      canvas.removeEventListener("pointerdown", pointerDown);
      canvas.removeEventListener("pointermove", pointerMove);
      canvas.removeEventListener("pointerup", pointerEnd);
      canvas.removeEventListener("pointercancel", pointerEnd);
      canvas.removeEventListener("lostpointercapture", pointerEnd);
      canvas.removeEventListener("pointerleave", pointerLeave);
      canvas.removeEventListener("wheel", wheel);
      canvas.removeEventListener("keydown", keyDown);
      canvas.removeEventListener("contextmenu", contextMenu);
      canvas.removeEventListener("blur", canvasBlur);
      host.removeEventListener("pointerup", pointerEnd);
      host.removeEventListener("pointercancel", pointerEnd);
      host.removeEventListener("blur", cancel);
      host.removeEventListener("keyup", keyUp);
      host.removeEventListener("resize", viewportChanged);
      host.removeEventListener("scroll", viewportChanged, true);
      document.removeEventListener("visibilitychange", visibility);
      clearViewport();
      renderer?.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    current.current = {
      image,
      dirty,
      managedShortcuts,
      displayImage,
      watchImage,
      watchCursor,
      initialZoom,
      pixelGrid,
      reducedMotion,
      colors,
      guide,
      tool,
      overlay,
      onStatus,
      references,
      selectedReferenceId,
      referenceCompare,
      onReferenceTransform,
      onReferencePick,
    };
    controllerRef.current?.refresh();
  }, [
    image,
    dirty,
    managedShortcuts,
    displayImage,
    watchImage,
    watchCursor,
    initialZoom,
    pixelGrid,
    reducedMotion,
    colors,
    guide,
    tool,
    overlay,
    onStatus,
    references,
    selectedReferenceId,
    referenceCompare,
    onReferenceTransform,
    onReferencePick,
  ]);

  return (
    <div ref={wrapperRef} className="canvas-view">
      <canvas
        {...actionAttributes("tool")}
        ref={canvasRef}
        width={0}
        height={0}
        tabIndex={0}
        aria-label="Sprite canvas"
        aria-keyshortcuts={
          props.managedShortcuts
            ? undefined
            : "ArrowLeft ArrowRight ArrowUp ArrowDown + - 0 1 Space"
        }
        data-testid="sprite-canvas"
        data-tour-action="draw"
        data-zoom={1}
        data-pixel-scale={1}
        data-origin-x={0}
        data-origin-y={0}
        data-dpr={1}
      >
        Pixel canvas. Focus the canvas to use shortcuts; change bindings in Settings. Space-drag
        pans and Escape cancels.
      </canvas>
      {watchCursor ? (
        <div ref={watchOverlayRef} className="canvas-watch-overlay" hidden aria-hidden="true">
          {watchCursor.trail.map(({ x, y, opacity }) => (
            <span key={`${x},${y}`} className="canvas-watch-dot" style={{ opacity }} />
          ))}
          <span className="canvas-watch-label" data-testid="ai-watch-cursor">
            {watchCursor.agent}: {watchCursor.label}
          </span>
        </div>
      ) : null}
      <div ref={referenceControlsRef} className="canvas-reference-controls" hidden>
        <div className="canvas-reference-outline" />
        <button
          {...actionAttributes("SetReferenceTransform")}
          className="canvas-reference-move"
          type="button"
          aria-label="Move reference"
          aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
          title="Move reference (drag or use arrow keys)"
          onPointerDown={(event) =>
            controllerRef.current?.startReference(event.nativeEvent, "move")
          }
          onKeyDown={(event) => controllerRef.current?.referenceKey(event.nativeEvent, "move")}
        >
          <svg
            viewBox="0 0 20 20"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path d="M10 2v16M2 10h16M7 5l3-3 3 3M7 15l3 3 3-3M5 7l-3 3 3 3m10-6 3 3-3 3" />
          </svg>
        </button>
        <button
          {...actionAttributes("SetReferenceTransform")}
          className="canvas-reference-scale"
          type="button"
          aria-label="Scale reference"
          aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
          title="Scale reference (drag or use arrow keys)"
          onPointerDown={(event) =>
            controllerRef.current?.startReference(event.nativeEvent, "scale")
          }
          onKeyDown={(event) => controllerRef.current?.referenceKey(event.nativeEvent, "scale")}
        >
          <svg
            viewBox="0 0 20 20"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path d="M4 4l12 12M4 10V4h6m6 6v6h-6" />
          </svg>
        </button>
      </div>
      {error ? (
        <div className="canvas-empty" role="alert">
          <strong>Canvas unavailable</strong>
          <p>{error}</p>
          <button
            type="button"
            style={{ pointerEvents: "auto" }}
            {...actionButton("preview", () => controllerRef.current?.retry())}
          >
            Retry canvas
          </button>
        </div>
      ) : null}
    </div>
  );
}
