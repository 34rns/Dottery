import type { RasterImage } from "@dottery/core/formats";
import { useEffect, useRef, useState } from "react";
import { previewGeometry } from "../animation/AnimationPreview.js";

type SliceRect = { x: number; y: number; width: number; height: number };

function resize(canvas: HTMLCanvasElement, width: number, height: number) {
  if (height < canvas.height) canvas.height = height;
  if (width !== canvas.width) canvas.width = width;
  if (height !== canvas.height) canvas.height = height;
}

export function SheetPreview({ image, slices }: { image: RasterImage; slices: SliceRect[] }) {
  const viewport = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(4);
  const [grid, setGrid] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ image, slices, zoom, grid });
  latest.current = { image, slices, zoom, grid };
  const paint = useRef(() => {});

  useEffect(() => {
    const target = canvas.current,
      scroller = viewport.current,
      content = stage.current;
    const host = target?.ownerDocument.defaultView;
    if (!target || !scroller || !content || !host) return;
    const source = target.ownerDocument.createElement("canvas");
    let loaded: RasterImage | null = null;
    let disposed = false;
    function draw() {
      if (disposed || !target || !scroller || !content || !host) return;
      try {
        const { image: current, slices: rects, zoom: currentZoom, grid: showGrid } = latest.current;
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
          scroller.scrollLeft = 0;
          scroller.scrollTop = 0;
          loaded = current;
        }
        const box = scroller.getBoundingClientRect();
        const left = box.left + scroller.clientLeft,
          top = box.top + scroller.clientTop;
        const geometry = previewGeometry(
          current.width,
          current.height,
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
        context.drawImage(
          source,
          geometry.panX,
          geometry.panY,
          current.width * geometry.scale,
          current.height * geometry.scale,
        );
        if (showGrid) {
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
    paint.current();
  }, [image, slices, zoom, grid]);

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
        <label className="sheet-grid-toggle">
          <input
            type="checkbox"
            checked={grid}
            onChange={(event) => setGrid(event.currentTarget.checked)}
          />
          Show slice grid
        </label>
      </div>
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
        <canvas ref={canvas} aria-label="Sprite sheet preview" />
      </div>
      {error ? (
        <p role="alert" className="sheet-error">
          {error}
        </p>
      ) : null}
    </section>
  );
}
