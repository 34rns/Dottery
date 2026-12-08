import type { RasterImage } from "@dottery/core/formats";
import { type JSX, type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Tool, ToolSample } from "../tools/types.js";
import type { DirtyRect } from "./composite.js";
import {
  alignViewport,
  type CanvasLayout,
  localPoint,
  NavigationDeltas,
  PointerNavigation,
} from "./navigation.js";
import { type CanvasColors, type CanvasOverlay, createCanvasRenderer } from "./renderer.js";
import {
  fitView,
  type GuideGrid,
  type Point,
  pixelScale,
  RULER_SIZE,
  resizeView,
  screenToPixel,
  stepZoom,
  type View,
  zoomAt,
} from "./view.js";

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
};

export type CanvasViewProps = {
  image: RasterImage | null;
  dirty?: DirtyRect | null;
  managedShortcuts?: boolean;
  displayImage?: RasterImage | null;
  initialZoom?: number;
  pixelGrid: boolean;
  colors?: CanvasColors;
  guide: GuideGrid;
  tool?: Tool | null;
  overlay?: () => CanvasOverlay;
  onStatus?: (status: CanvasStatus) => void;
  ref?: Ref<CanvasViewHandle>;
};

type Controller = CanvasViewHandle & { refresh(): void; retry(): void };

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
    initialZoom,
    pixelGrid,
    colors,
    guide,
    tool,
    overlay,
    onStatus,
  } = props;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<Controller | null>(null);
  const current = useRef(props);
  const [error, setError] = useState<string | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => controllerRef.current?.zoomIn(),
      zoomOut: () => controllerRef.current?.zoomOut(),
      fit: () => controllerRef.current?.fit(),
      setZoom: (zoom) => controllerRef.current?.setZoom(zoom),
      panBy: (dx, dy) => controllerRef.current?.panBy(dx, dy),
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
        gesture.size > 0 ? "grabbing" : space || !activeTool?.active ? "grab" : "crosshair";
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

    function clearPointers(): void {
      gesture.clear();
      cancelTool();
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
      else if (imageChanged) cancelTool();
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

    function paint(timestamp = 0): void {
      frame = null;
      if (disposed) return;
      try {
        measure();
        const hover = hoverPixel();
        if (ready && renderer) {
          const preview = activeTool?.drawOverlay() ?? current.current.displayImage ?? null;
          if (loadedPreview !== preview) {
            renderer.setPreview(preview);
            loadedPreview = preview;
          }
          const overlay = current.current.overlay?.();
          const reducedMotion = host.matchMedia("(prefers-reduced-motion: reduce)").matches;
          renderer.paint(view, {
            pixelGrid: current.current.pixelGrid,
            ...(current.current.colors ? { colors: current.current.colors } : {}),
            guide: current.current.guide,
            hover,
            ...overlay,
            antsPhase: reducedMotion ? 0 : Math.floor(timestamp / 120) % 8,
          });
          if (
            overlay?.selection &&
            !reducedMotion &&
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
      view = next;
      gesture.rebase(view);
      if (resetDeltas) deltas.reset();
      schedule();
    }

    function setZoom(zoom: number): void {
      pixelScale({ ...view, zoom });
      if (!ready) return;
      const anchor = center();
      change(zoomAt(view, zoom, anchor.x, anchor.y));
    }

    function fit(): void {
      if (!ready || !loadedImage) return;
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
      const next = deltas.pan(view, dx, dy);
      if (ready) change(next, false);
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

    function pointerDown(event: PointerEvent): void {
      if (!ready || !loadedImage || event.metaKey || pointerIds.has(event.pointerId)) return;
      if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
      const client = { x: event.clientX, y: event.clientY };
      const point = pointAt(client);
      if (!inContent(point)) return;
      const touch = event.pointerType === "touch";
      if ((toolPointer || gesture.size > 0) && (!touch || touches.size === 0)) return;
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
        activeTool?.onKey(event.key);
        cancel();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === " ") {
        event.preventDefault();
        space = true;
        cancelTool();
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
      if (toolPointer || gesture.size > 0) cancel();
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
      refresh: () => {
        const next = current.current.tool ?? null;
        if (activeTool !== next) {
          clearPointers();
          activeTool = next;
          cursor();
        } else if (loadedImage !== current.current.image) cancelTool();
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
      initialZoom,
      pixelGrid,
      colors,
      guide,
      tool,
      overlay,
      onStatus,
    };
    controllerRef.current?.refresh();
  }, [
    image,
    dirty,
    managedShortcuts,
    displayImage,
    initialZoom,
    pixelGrid,
    colors,
    guide,
    tool,
    overlay,
    onStatus,
  ]);

  return (
    <div ref={wrapperRef} className="canvas-view">
      <canvas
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
        data-zoom={1}
        data-pixel-scale={1}
        data-origin-x={0}
        data-origin-y={0}
        data-dpr={1}
      >
        Pixel canvas. Focus the canvas to use shortcuts; change bindings in Settings. Space-drag
        pans and Escape cancels.
      </canvas>
      {error ? (
        <div className="canvas-empty" role="alert">
          <strong>Canvas unavailable</strong>
          <p>{error}</p>
          <button
            type="button"
            style={{ pointerEvents: "auto" }}
            onClick={() => controllerRef.current?.retry()}
          >
            Retry canvas
          </button>
        </div>
      ) : null}
    </div>
  );
}
