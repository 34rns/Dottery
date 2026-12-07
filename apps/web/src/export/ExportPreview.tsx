import type { RasterImage } from "@dottery/core/formats";
import { useEffect, useRef, useState } from "react";
import { previewGeometry } from "../animation/AnimationPreview.js";

function resize(canvas: HTMLCanvasElement, width: number, height: number) {
  if (height < canvas.height) canvas.height = height;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
}

export function ExportPreview({ image }: { image: RasterImage }) {
  const viewport = useRef<HTMLElement>(null),
    stage = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(4),
    [error, setError] = useState<string | null>(null);
  const latest = useRef({ image, zoom }),
    paint = useRef(() => {});
  latest.current = { image, zoom };
  useEffect(() => {
    const target = canvas.current,
      scroller = viewport.current,
      content = stage.current;
    const host = target?.ownerDocument.defaultView;
    if (!target || !scroller || !content || !host) return;
    const source = target.ownerDocument.createElement("canvas");
    let loaded: RasterImage | null = null,
      disposed = false;
    function draw() {
      if (disposed || !target || !scroller || !content || !host) return;
      try {
        const current = latest.current;
        if (loaded !== current.image) {
          resize(source, current.image.width, current.image.height);
          const context = source.getContext("2d");
          if (!context)
            throw new Error("Canvas2D is unavailable. Export pixels can still be downloaded.");
          context.imageSmoothingEnabled = false;
          context.putImageData(
            new ImageData(
              new Uint8ClampedArray(current.image.data),
              current.image.width,
              current.image.height,
            ),
            0,
            0,
          );
          loaded = current.image;
          scroller.scrollLeft = 0;
          scroller.scrollTop = 0;
        }
        const rect = scroller.getBoundingClientRect(),
          left = rect.left + scroller.clientLeft,
          top = rect.top + scroller.clientTop;
        const geometry = previewGeometry(
          current.image.width,
          current.image.height,
          current.zoom,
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
          current.image.width * geometry.scale,
          current.image.height * geometry.scale,
        );
        target.dataset.scale = String(geometry.scale);
        setError(null);
      } catch (cause) {
        resize(target, 0, 0);
        setError(cause instanceof Error ? cause.message : "Could not paint the export preview.");
      }
    }
    paint.current = draw;
    const observer = new ResizeObserver(draw),
      media = host.matchMedia(`(resolution: ${host.devicePixelRatio}dppx)`);
    observer.observe(scroller);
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
    void zoom;
    paint.current();
  }, [image, zoom]);
  return (
    <section className="export-preview" aria-label="Export preview">
      <label className="export-zoom">
        Preview zoom
        <select value={zoom} onChange={(event) => setZoom(Number(event.currentTarget.value))}>
          {[1, 2, 4].map((value) => (
            <option key={value} value={value}>
              {value}×
            </option>
          ))}
        </select>
        <span>
          {image.width} × {image.height} px
        </span>
      </label>
      <div className="export-preview-surface">
        <section
          ref={viewport}
          className="export-preview-viewport"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: The exact image viewport must be keyboard-scrollable.
          tabIndex={0}
          aria-label="Scrollable export preview"
        >
          <div ref={stage} />
        </section>
        <canvas ref={canvas} aria-label="Export pixel preview" />
      </div>
      {error && (
        <p className="export-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
