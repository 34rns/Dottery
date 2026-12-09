import type { RasterImage } from "@dottery/core/formats";
import { useEffect, useRef, useState } from "react";
import { actionButton } from "../actions/registry.js";
import { previewGeometry } from "../animation/AnimationPreview.js";

type SliceRect = { x: number; y: number; width: number; height: number };
type FrameTiming = { sliceIndex: number; durationMs: number | null };
type PreviewView = { slices: SliceRect[]; sliceIndex: number; playingFrames: FrameTiming[] | null };
const NO_FRAMES: FrameTiming[] = [];

function resize(canvas: HTMLCanvasElement, width: number, height: number) {
  if (height < canvas.height) canvas.height = height;
  if (width !== canvas.width) canvas.width = width;
  if (height !== canvas.height) canvas.height = height;
}

export function SheetPreview({
  image,
  slices,
  playback,
}: {
  image: RasterImage;
  slices: SliceRect[];
  playback?: {
    frames: FrameTiming[];
    frameCanvas: { width: number; height: number } | null;
    selectedSlice: number;
    canPlay: boolean;
  };
}) {
  const { frames = NO_FRAMES, frameCanvas, selectedSlice = 0, canPlay = false } = playback ?? {};
  const viewport = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(4);
  const [grid, setGrid] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<PreviewView | null>(null);
  const currentView = view?.slices === slices ? view : null;
  const frame = currentView ? slices[currentView.sliceIndex] : undefined;
  const frameIndex = frames.findIndex((entry) => entry.sliceIndex === currentView?.sliceIndex);
  const durationMs = frames[frameIndex]?.durationMs;
  const nextFrame = frames[(frameIndex + 1) % frames.length];
  const playing = canPlay && currentView?.playingFrames === frames;
  const width = frame ? (frameCanvas?.width ?? frame.width) : image.width;
  const height = frame ? (frameCanvas?.height ?? frame.height) : image.height;
  const latest = useRef({ image, slices, zoom, grid, frame, width, height });
  latest.current = { image, slices, zoom, grid, frame, width, height };
  const paint = useRef(() => {});

  useEffect(() => {
    if (!playing || !currentView || !durationMs || !nextFrame) return;
    const started = performance.now();
    // A browser timeout is limited to 32 bits; large valid durations need multiple waits.
    const maxDelay = 0x7fffffff;
    const advance = () => {
      const remaining = durationMs - (performance.now() - started);
      if (remaining > 0) timer = window.setTimeout(advance, Math.min(remaining, maxDelay));
      else
        setView((active) =>
          active === currentView ? { ...currentView, sliceIndex: nextFrame.sliceIndex } : active,
        );
    };
    let timer = window.setTimeout(advance, Math.min(durationMs, maxDelay));
    return () => window.clearTimeout(timer);
  }, [playing, currentView, durationMs, nextFrame]);

  useEffect(() => {
    const target = canvas.current,
      scroller = viewport.current,
      content = stage.current;
    const host = target?.ownerDocument.defaultView;
    if (!target || !scroller || !content || !host) return;
    const source = target.ownerDocument.createElement("canvas");
    let loaded: RasterImage | null = null;
    let showingFrame = false;
    let disposed = false;
    function draw() {
      if (disposed || !target || !scroller || !content || !host) return;
      try {
        const {
          image: current,
          slices: rects,
          zoom: currentZoom,
          grid: showGrid,
          frame: crop,
          width: viewWidth,
          height: viewHeight,
        } = latest.current;
        if (loaded !== current || showingFrame !== Boolean(crop)) {
          scroller.scrollLeft = 0;
          scroller.scrollTop = 0;
          showingFrame = Boolean(crop);
        }
        const box = scroller.getBoundingClientRect();
        const left = box.left + scroller.clientLeft,
          top = box.top + scroller.clientTop;
        const geometry = previewGeometry(
          viewWidth,
          viewHeight,
          currentZoom,
          host.devicePixelRatio,
          { left, top, right: left + scroller.clientWidth, bottom: top + scroller.clientHeight },
          scroller.scrollLeft,
          scroller.scrollTop,
        );
        if (!geometry) {
          resize(target, 0, 0);
          return;
        }
        if (loaded !== current) {
          resize(source, current.width, current.height);
          const context = source.getContext("2d");
          if (!context)
            throw new Error("Canvas2D is unavailable. Reopen the import dialog to try again.");
          context.imageSmoothingEnabled = false;
          context.putImageData(
            new ImageData(new Uint8ClampedArray(current.data), current.width, current.height),
            0,
            0,
          );
          loaded = current;
        }
        content.style.width = `${geometry.contentWidth}px`;
        content.style.height = `${geometry.contentHeight}px`;
        target.style.left = `${geometry.offsetX}px`;
        target.style.top = `${geometry.offsetY}px`;
        target.style.width = `${geometry.cssWidth}px`;
        target.style.height = `${geometry.cssHeight}px`;
        resize(target, geometry.width, geometry.height);
        const context = target.getContext("2d");
        if (!context) throw new Error("Canvas2D is unavailable.");
        context.imageSmoothingEnabled = false;
        context.clearRect(0, 0, target.width, target.height);
        const drawnWidth = crop?.width ?? current.width;
        const drawnHeight = crop?.height ?? current.height;
        context.drawImage(
          source,
          crop?.x ?? 0,
          crop?.y ?? 0,
          drawnWidth,
          drawnHeight,
          geometry.panX,
          geometry.panY,
          drawnWidth * geometry.scale,
          drawnHeight * geometry.scale,
        );
        if (showGrid && !crop) {
          context.fillStyle = "#d7a477";
          for (const rect of rects) {
            const x = geometry.panX + rect.x * geometry.scale,
              y = geometry.panY + rect.y * geometry.scale;
            const w = rect.width * geometry.scale,
              h = rect.height * geometry.scale;
            context.fillRect(x, y, w, 1);
            context.fillRect(x, y + h - 1, w, 1);
            context.fillRect(x, y, 1, h);
            context.fillRect(x + w - 1, y, 1, h);
          }
        }
        target.dataset.scale = String(geometry.scale);
        target.dataset.dpr = String(host.devicePixelRatio);
        setError(null);
      } catch (cause) {
        resize(target, 0, 0);
        setError(cause instanceof Error ? cause.message : "Could not paint the sheet preview.");
      }
    }
    paint.current = draw;
    const observer = new ResizeObserver(draw);
    observer.observe(scroller);
    const media = host.matchMedia(`(resolution: ${host.devicePixelRatio}dppx)`);
    // Ancestor scrolling also changes the canvas's CSS/device alignment.
    target.ownerDocument.addEventListener("scroll", draw, true);
    host.addEventListener("resize", draw);
    media.addEventListener("change", draw);
    draw();
    return () => {
      disposed = true;
      paint.current = () => {};
      observer.disconnect();
      target.ownerDocument.removeEventListener("scroll", draw, true);
      host.removeEventListener("resize", draw);
      media.removeEventListener("change", draw);
      resize(source, 0, 0);
      resize(target, 0, 0);
    };
  }, []);
  useEffect(() => {
    void image;
    void slices;
    void zoom;
    void grid;
    void frame;
    void width;
    void height;
    paint.current();
  }, [image, slices, zoom, grid, frame, width, height]);

  return (
    <section className="sheet-preview" aria-label="Slice preview">
      <div className="sheet-preview-tools">
        <label>
          Preview zoom
          <select value={zoom} onChange={(event) => setZoom(Number(event.currentTarget.value))}>
            {[1, 2, 4].map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>
        </label>
        {frame ? null : (
          <label className="sheet-grid-toggle">
            <input
              type="checkbox"
              checked={grid}
              onChange={(event) => setGrid(event.currentTarget.checked)}
            />
            Show slice grid
          </label>
        )}
        {frames.length ? (
          <div className="sheet-frame-actions">
            <button
              type="button"
              {...actionButton("preview", () =>
                setView({ slices, sliceIndex: selectedSlice, playingFrames: null }),
              )}
            >
              Preview frame
            </button>
            <button
              type="button"
              disabled={!canPlay || frames.length < 2}
              {...actionButton("preview", () => {
                setView({
                  slices,
                  sliceIndex: currentView?.sliceIndex ?? selectedSlice,
                  playingFrames: playing ? null : frames,
                });
              })}
            >
              {playing ? "Pause sliced frames" : "Play sliced frames"}
            </button>
            {frame ? (
              <button type="button" {...actionButton("preview", () => setView(null))}>
                Show sheet
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {frame ? (
        <p className="sheet-hint">
          Frame {frameIndex + 1} of {frames.length} · {width} × {height} px
        </p>
      ) : null}
      <div className="sheet-preview-surface">
        <section
          ref={viewport}
          className="sheet-preview-viewport"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users must be able to scroll the exact-size image.
          tabIndex={0}
          aria-label="Scrollable sheet preview"
        >
          <div ref={stage} className="sheet-preview-stage" />
        </section>
        <canvas ref={canvas} aria-label={frame ? "Sliced frame preview" : "Sprite sheet preview"} />
      </div>
      {error ? (
        <p role="alert" className="sheet-error">
          {error}
        </p>
      ) : null}
    </section>
  );
}
