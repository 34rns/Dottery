import type { RasterImage } from "@dottery/core/formats";
import { useEffect, useId, useRef, useState } from "react";
import { actionAttributes, actionButton, runAction } from "../actions/registry.js";
import { alignViewport } from "../canvas/navigation.js";
import { pixelScale } from "../canvas/view.js";

/** A bounded viewport over a scrollable image; scaled images are never allocated. */
export function previewGeometry(
  width: number,
  height: number,
  zoom: number,
  dpr: number,
  rect: { left: number; top: number; right: number; bottom: number },
  scrollLeft: number,
  scrollTop: number,
) {
  if (![1, 2, 4].includes(zoom)) throw new RangeError("Preview zoom must be 1, 2 or 4.");
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 16384 ||
    height > 16384 ||
    width * height > 16_777_216
  )
    throw new RangeError("Preview requires bounded positive integer raster dimensions.");
  if (![scrollLeft, scrollTop].every(Number.isFinite))
    throw new RangeError("Preview scroll must be finite.");
  const scale = pixelScale({ zoom, panX: 0, panY: 0, devicePixelRatio: dpr });
  const layout = alignViewport(rect, dpr);
  if (!layout) return null;
  return {
    ...layout,
    scale,
    panX: -Math.round(Math.max(0, scrollLeft) * dpr),
    panY: -Math.round(Math.max(0, scrollTop) * dpr),
    contentWidth: Math.max(
      layout.cssWidth + layout.offsetX,
      (width * scale) / dpr + layout.offsetX + 1,
    ),
    contentHeight: Math.max(
      layout.cssHeight + layout.offsetY,
      (height * scale) / dpr + layout.offsetY + 1,
    ),
  };
}

function validateImage(image: RasterImage) {
  if (
    !image ||
    Object.getPrototypeOf(image) !== Object.prototype ||
    Object.keys(image).length !== 3 ||
    !Object.hasOwn(image, "width") ||
    !Object.hasOwn(image, "height") ||
    !Object.hasOwn(image, "data") ||
    !Number.isInteger(image.width) ||
    !Number.isInteger(image.height) ||
    image.width < 1 ||
    image.height < 1 ||
    image.width > 16384 ||
    image.height > 16384 ||
    image.width * image.height > 16_777_216 ||
    !(image.data instanceof Uint8ClampedArray) ||
    !(image.data.buffer instanceof ArrayBuffer) ||
    image.data.length !== image.width * image.height * 4
  )
    throw new RangeError("Preview requires a bounded raster with exact non-shared RGBA bytes.");
}

function resize(canvas: HTMLCanvasElement, width: number, height: number) {
  if (height < canvas.height) canvas.height = height;
  if (width !== canvas.width) canvas.width = width;
  if (height !== canvas.height) canvas.height = height;
}

function boundedPosition(
  x: number,
  y: number,
  rect: { width: number; height: number },
  host: Window,
) {
  return {
    x: Math.round(Math.max(8, Math.min(Math.max(8, host.innerWidth - rect.width - 8), x))),
    y: Math.round(Math.max(8, Math.min(Math.max(8, host.innerHeight - rect.height - 8), y))),
  };
}

export function AnimationPreview({ image }: { image: RasterImage | null }) {
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [position, setPosition] = useState({ x: 24, y: 96 });
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const latestImage = useRef(image);
  latestImage.current = image;
  const paint = useRef<() => void>(() => {});
  const drag = useRef<{
    pointerId: number;
    x: number;
    y: number;
    left: number;
    top: number;
    target: HTMLButtonElement;
  } | null>(null);

  function stopDrag() {
    const active = drag.current;
    drag.current = null;
    if (active?.target.hasPointerCapture(active.pointerId))
      active.target.releasePointerCapture(active.pointerId);
  }
  function close() {
    stopDrag();
    setOpen(false);
    trigger.current?.focus();
  }
  function move(x: number, y: number) {
    const rect = panel.current?.getBoundingClientRect();
    const host = panel.current?.ownerDocument.defaultView;
    if (!rect || !host) return;
    const next = boundedPosition(x, y, rect, host);
    setPosition((old) => (old.x === next.x && old.y === next.y ? old : next));
  }

  useEffect(() => {
    if (!open) return;
    const target = panel.current;
    const host = target?.ownerDocument.defaultView;
    if (!target || !host) return;
    const contain = () => {
      const rect = target.getBoundingClientRect();
      setPosition((old) => {
        const next = boundedPosition(old.x, old.y, rect, host);
        return old.x === next.x && old.y === next.y ? old : next;
      });
    };
    contain();
    host.addEventListener("resize", contain);
    return () => host.removeEventListener("resize", contain);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const target = canvas.current;
    const scroller = viewport.current;
    const content = stage.current;
    const host = target?.ownerDocument.defaultView;
    if (!target || !scroller || !content || !host) return;
    const source = target.ownerDocument.createElement("canvas");
    let loaded: RasterImage | null = null;
    let disposed = false;
    function draw() {
      if (disposed || !target || !scroller || !content || !host) return;
      try {
        const current = latestImage.current;
        if (!current) {
          resize(target, 0, 0);
          resize(source, 0, 0);
          loaded = null;
          setError(null);
          return;
        }
        if (current !== loaded) {
          validateImage(current);
          if (current.width !== loaded?.width || current.height !== loaded?.height) {
            scroller.scrollLeft = 0;
            scroller.scrollTop = 0;
          }
          resize(source, current.width, current.height);
          const context = source.getContext("2d");
          if (!context)
            throw new Error("Canvas2D is unavailable; reopen the preview to try again.");
          context.imageSmoothingEnabled = false;
          context.putImageData(
            new ImageData(new Uint8ClampedArray(current.data), current.width, current.height),
            0,
            0,
          );
          loaded = current;
        }
        const rect = scroller.getBoundingClientRect();
        const left = rect.left + scroller.clientLeft;
        const top = rect.top + scroller.clientTop;
        const dpr = host.devicePixelRatio;
        const geometry = previewGeometry(
          current.width,
          current.height,
          zoom,
          dpr,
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
        target.style.left = `${scroller.scrollLeft + geometry.offsetX}px`;
        target.style.top = `${scroller.scrollTop + geometry.offsetY}px`;
        target.style.width = `${geometry.cssWidth}px`;
        target.style.height = `${geometry.cssHeight}px`;
        resize(target, geometry.width, geometry.height);
        const context = target.getContext("2d");
        if (!context) throw new Error("Canvas2D is unavailable; reopen the preview to try again.");
        context.imageSmoothingEnabled = false;
        context.clearRect(0, 0, target.width, target.height);
        context.drawImage(
          source,
          geometry.panX,
          geometry.panY,
          current.width * geometry.scale,
          current.height * geometry.scale,
        );
        target.dataset.zoom = String(zoom);
        target.dataset.scale = String(geometry.scale);
        target.dataset.dpr = String(dpr);
        setError(null);
      } catch (cause) {
        resize(target, 0, 0);
        setError(
          cause instanceof Error ? cause.message : "Could not render the animation preview.",
        );
      }
    }
    paint.current = draw;
    const observer = new ResizeObserver(draw);
    observer.observe(scroller);
    const media = host.matchMedia(`(resolution: ${host.devicePixelRatio}dppx)`);
    host.addEventListener("resize", draw);
    media.addEventListener("change", draw);
    scroller.addEventListener("scroll", draw);
    draw();
    return () => {
      disposed = true;
      paint.current = () => {};
      observer.disconnect();
      host.removeEventListener("resize", draw);
      media.removeEventListener("change", draw);
      scroller.removeEventListener("scroll", draw);
      resize(target, 0, 0);
      resize(source, 0, 0);
    };
  }, [open, zoom]);

  useEffect(() => {
    void image;
    void position;
    paint.current();
  }, [image, position]);

  useEffect(
    () => () => {
      const active = drag.current;
      drag.current = null;
      if (active?.target.hasPointerCapture(active.pointerId))
        active.target.releasePointerCapture(active.pointerId);
    },
    [],
  );

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        {...actionButton("preview", () => {
          if (open) close();
          else {
            setError(null);
            setOpen(true);
          }
        })}
      >
        Animation preview
      </button>
      {open ? (
        <section
          ref={panel}
          id={id}
          role="dialog"
          aria-label="Animation preview"
          className="animation-preview"
          style={{
            position: "fixed",
            left: position.x,
            top: position.y,
            maxWidth: "calc(100vw - 16px)",
            maxHeight: "calc(100vh - 16px)",
            overflow: "auto",
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.defaultPrevented) {
              event.preventDefault();
              close();
            }
          }}
        >
          <div className="preview-toolbar">
            <button
              {...actionAttributes("preview")}
              type="button"
              className="preview-handle"
              aria-label="Move animation preview; use arrow keys or Home"
              style={{ touchAction: "none" }}
              onKeyDown={(event) => {
                const delta = event.shiftKey ? 16 : 1;
                const directions: Record<string, [number, number]> = {
                  ArrowLeft: [-delta, 0],
                  ArrowRight: [delta, 0],
                  ArrowUp: [0, -delta],
                  ArrowDown: [0, delta],
                };
                const step = directions[event.key];
                if (step) {
                  event.preventDefault();
                  runAction("preview", () => move(position.x + step[0], position.y + step[1]));
                } else if (event.key === "Home") {
                  event.preventDefault();
                  runAction("preview", () => move(24, 96));
                }
              }}
              onPointerDown={(event) => {
                if (event.button !== 0 || drag.current) return;
                event.currentTarget.focus();
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = {
                  pointerId: event.pointerId,
                  x: event.clientX,
                  y: event.clientY,
                  left: position.x,
                  top: position.y,
                  target: event.currentTarget,
                };
              }}
              onPointerMove={(event) => {
                const active = drag.current;
                if (active?.pointerId === event.pointerId)
                  move(
                    active.left + event.clientX - active.x,
                    active.top + event.clientY - active.y,
                  );
              }}
              onPointerUp={(event) => {
                if (drag.current?.pointerId === event.pointerId) stopDrag();
              }}
              onPointerCancel={(event) => {
                if (drag.current?.pointerId === event.pointerId) stopDrag();
              }}
              onLostPointerCapture={(event) => {
                if (drag.current?.pointerId === event.pointerId) drag.current = null;
              }}
            >
              Preview · move
            </button>
            <label className="select-field">
              Preview scale
              <select
                {...actionAttributes("preview")}
                value={zoom}
                onChange={(event) =>
                  runAction("preview", () => setZoom(Number(event.currentTarget.value)))
                }
              >
                <option value={1}>1×</option>
                <option value={2}>2×</option>
                <option value={4}>4×</option>
              </select>
            </label>
            <button
              type="button"
              aria-label="Close animation preview"
              {...actionButton("preview", close)}
            >
              Close
            </button>
          </div>
          <section
            ref={viewport}
            className="preview-viewport"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: Native keyboard scrolling needs a focusable image viewport.
            tabIndex={0}
            aria-label="Preview image; scroll to see large frames"
            style={{ position: "relative", overflow: "auto", height: "min(320px, 50vh)" }}
          >
            <div ref={stage} style={{ position: "relative", minWidth: "100%", minHeight: "100%" }}>
              <canvas
                ref={canvas}
                aria-label="Current animation frame"
                role="img"
                style={{ position: "absolute", imageRendering: "pixelated", pointerEvents: "none" }}
              />
            </div>
          </section>
          {!image ? <p>No frame selected.</p> : null}
          {error ? (
            <p className="preview-error" role="alert">
              {error}
            </p>
          ) : null}
          <small className="preview-help">
            Drag the title or focus it and use arrow keys. Shift moves 16px; Home resets.
          </small>
        </section>
      ) : null}
    </>
  );
}
