import type { EffectCallback } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import type { Tool, ToolSample } from "../tools/types.js";
import { CanvasView, type CanvasViewHandle, type CanvasViewProps } from "./CanvasView.js";

const hooks = vi.hoisted(() => ({
  refs: [] as unknown[],
  retained: [] as { current: unknown }[],
  refIndex: 0,
  effects: [] as EffectCallback[],
  state: vi.fn(),
  paint: vi.fn(),
  dispose: vi.fn(),
  setImage: vi.fn(),
  setPreview: vi.fn(),
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: (value: unknown) => {
    const index = hooks.refIndex++;
    hooks.retained[index] ??= { current: hooks.refs.length ? hooks.refs.shift() : value };
    return hooks.retained[index];
  },
  useEffect: (effect: EffectCallback) => hooks.effects.push(effect),
  useState: () => [null, hooks.state],
  useImperativeHandle: (ref: { current: unknown } | undefined, factory: () => unknown) => {
    if (ref) ref.current = factory();
  },
}));

vi.mock("./renderer.js", () => ({
  createCanvasRenderer: () => ({
    setImage: hooks.setImage,
    setPreview: hooks.setPreview,
    paint: hooks.paint,
    dispose: hooks.dispose,
  }),
}));

beforeEach(() => {
  hooks.refs.length = 0;
  hooks.retained.length = 0;
  hooks.refIndex = 0;
  hooks.effects.length = 0;
  vi.clearAllMocks();
});

function mount(width: number, height: number, options: Partial<CanvasViewProps> = {}) {
  let wrapperWidth = width;
  let wrapperHeight = height;
  let backingWidth = 0;
  let backingHeight = 0;
  let nextFrame: FrameRequestCallback | null = null;
  const allocations: [number, number][] = [];
  const captures = new Set<number>();
  const host = Object.assign(new EventTarget(), {
    devicePixelRatio: 1,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      nextFrame = callback;
      return 1;
    },
    cancelAnimationFrame: () => {
      nextFrame = null;
    },
    matchMedia: () => new EventTarget(),
  });
  const document = Object.assign(new EventTarget(), { defaultView: host });
  const canvas = Object.assign(new EventTarget(), {
    ownerDocument: document,
    style: {} as Record<string, string>,
    dataset: {} as Record<string, string>,
    focus: vi.fn(),
    setPointerCapture: vi.fn((id: number) => captures.add(id)),
    releasePointerCapture: vi.fn((id: number) => {
      captures.delete(id);
      canvas.dispatchEvent(Object.assign(new Event("lostpointercapture"), { pointerId: id }));
    }),
    hasPointerCapture: (id: number) => captures.has(id),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: backingWidth, height: backingHeight }),
  });
  Object.defineProperties(canvas, {
    width: {
      get: () => backingWidth,
      set: (value: number) => {
        backingWidth = value;
        allocations.push([backingWidth, backingHeight]);
      },
    },
    height: {
      get: () => backingHeight,
      set: (value: number) => {
        backingHeight = value;
        allocations.push([backingWidth, backingHeight]);
      },
    },
  });
  hooks.refs.push(
    {
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        right: wrapperWidth,
        bottom: wrapperHeight,
      }),
    },
    canvas,
  );
  let observeResize = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        observeResize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const ref = { current: null as CanvasViewHandle | null };
  let props: CanvasViewProps = {
    image: null,
    pixelGrid: false,
    guide: { enabled: false, spacingX: 8, spacingY: 8, offsetX: 0, offsetY: 0 },
    ref,
    ...options,
  };
  CanvasView(props);
  const dispose = hooks.effects[0]?.();
  hooks.effects[1]?.();
  const flush = () => {
    const callback = nextFrame;
    nextFrame = null;
    callback?.(0);
  };
  flush();
  return {
    allocations,
    host,
    document,
    canvas,
    captures,
    flush,
    ref,
    observeResize: () => observeResize(),
    update(next: Partial<CanvasViewProps>) {
      props = { ...props, ...next };
      hooks.refIndex = 0;
      hooks.effects.length = 0;
      CanvasView(props);
      hooks.effects[1]?.();
    },
    resize(w: number, h: number) {
      wrapperWidth = w;
      wrapperHeight = h;
      host.dispatchEvent(new Event("resize"));
      flush();
    },
    dispose() {
      if (typeof dispose === "function") dispose();
      vi.unstubAllGlobals();
    },
  };
}

test.each([
  [2880, 5120],
  [1024, 16384],
])("actual effect keeps every backing request bounded when rotating %s x %s", (width, height) => {
  const mounted = mount(width, height);
  try {
    mounted.resize(height, width);
    expect(mounted.canvas.dataset.dpr).toBe("1");
    expect(mounted.allocations.at(-1)).toEqual([height, width]);
    for (const [w, h] of mounted.allocations) {
      expect(w * h).toBeLessThanOrEqual(16_777_216);
      expect(Math.max(w, h)).toBeLessThanOrEqual(16384);
    }
  } finally {
    mounted.dispose();
  }
  expect(hooks.dispose).toHaveBeenCalledTimes(1);
});

test("saved canvas colors reach the renderer after a preference-only update", () => {
  const mounted = mount(800, 600, {
    image: { width: 1, height: 1, data: new Uint8ClampedArray(4) },
  });
  try {
    const colors = {
      pixelGridColor: "#112233",
      guideColor: "#334455",
      checkerLight: "#ddeeff",
      checkerDark: "#667788",
    };
    mounted.update({ colors });
    mounted.flush();
    expect(hooks.paint.mock.lastCall?.[1]).toMatchObject({ colors });
    expect(hooks.setImage).toHaveBeenCalledTimes(1);
  } finally {
    mounted.dispose();
  }
});

test("forwards dirty uploads and leaves managed navigation keys for the parent after contextual tools", () => {
  const drawing = tool();
  const mounted = mount(100, 100, {
    image: raster(),
    initialZoom: 2,
    tool: drawing,
    managedShortcuts: true,
  });
  try {
    const key = input(mounted.canvas, "keydown", { key: "1" });
    expect(key.defaultPrevented).toBe(false);
    mounted.flush();
    expect(mounted.canvas.dataset.zoom).toBe("2");
    drawing.onKey.mockImplementation((key) => key === "ArrowLeft");
    expect(input(mounted.canvas, "keydown", { key: "ArrowLeft" }).defaultPrevented).toBe(true);
    const dirty = { x: 1, y: 2, width: 1, height: 1 };
    const next = raster();
    mounted.update({ image: next, dirty });
    mounted.flush();
    expect(hooks.setImage.mock.lastCall).toEqual([next, dirty]);
  } finally {
    mounted.dispose();
  }
});

function tool() {
  let drawing = false;
  let preview: CanvasViewProps["image"] = null;
  const instance = {
    active: true,
    get drawing() {
      return drawing;
    },
    onPointerDown: vi.fn((_sample: ToolSample) => {
      drawing = true;
      preview = raster();
      return true;
    }),
    onPointerMove: vi.fn<(_sample: ToolSample) => void>(),
    onPointerUp: vi.fn((_sample: ToolSample) => {
      drawing = false;
      preview = null;
    }),
    onKey: vi.fn((_key: string) => false),
    drawOverlay: vi.fn(() => preview),
    cancel: vi.fn(() => {
      drawing = false;
      preview = null;
    }),
  } satisfies Tool;
  return instance;
}

function raster(size = 16) {
  return { width: size, height: size, data: new Uint8ClampedArray(size * size * 4) };
}

function input(target: EventTarget, type: string, fields: Record<string, unknown> = {}) {
  const event = Object.assign(new Event(type, { cancelable: true }), {
    pointerId: 1,
    pointerType: "mouse",
    button: 0,
    clientX: 45,
    clientY: 45,
    pressure: 0.5,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    ...fields,
  });
  target.dispatchEvent(event);
  return event;
}

test("maps coalesced samples before the dispatched move and sends the up endpoint exactly once", () => {
  const drawing = tool();
  const mounted = mount(100, 100, { image: raster(), initialZoom: 2, tool: drawing });
  try {
    input(mounted.canvas, "pointerdown", { button: 2, shiftKey: true, ctrlKey: true });
    expect(mounted.captures.has(1)).toBe(true);
    expect(drawing.onPointerDown).toHaveBeenCalledWith({
      x: 0,
      y: 0,
      button: 2,
      pressure: 0.5,
      shiftKey: true,
      ctrlKey: true,
      altKey: false,
    });
    input(mounted.canvas, "pointermove", {
      button: -1,
      clientX: 51,
      clientY: 51,
      getCoalescedEvents: () => [
        { pointerId: 1, clientX: 47, clientY: 47, pressure: 0.25, altKey: true },
        { pointerId: 1, clientX: 49, clientY: 49, pressure: 0.75, shiftKey: true },
        { pointerId: 7, clientX: 99, clientY: 99, pressure: 1 },
      ],
    });
    expect(drawing.onPointerMove.mock.calls.map(([sample]) => sample)).toMatchObject([
      { x: 1, y: 1, button: 2, pressure: 0.25, altKey: true },
      { x: 2, y: 2, button: 2, pressure: 0.75, shiftKey: true },
      { x: 3, y: 3, button: 2, pressure: 0.5 },
    ]);
    input(mounted.host, "pointerup", { pointerId: 7 });
    expect(drawing.onPointerUp).not.toHaveBeenCalled();
    const up = input(mounted.canvas, "pointerup", { clientX: 55, clientY: 53, button: 2 });
    mounted.host.dispatchEvent(up);
    input(mounted.canvas, "lostpointercapture");
    expect(drawing.onPointerUp).toHaveBeenCalledTimes(1);
    expect(drawing.onPointerUp).toHaveBeenCalledWith(
      expect.objectContaining({ x: 5, y: 4, button: 2 }),
    );
    expect(drawing.onPointerMove).toHaveBeenCalledTimes(3);
    expect(drawing.cancel).not.toHaveBeenCalled();
    expect(mounted.captures.size).toBe(0);
  } finally {
    mounted.dispose();
  }
});

test("coalesces preview paints, caches their identity and samples status from committed bytes", () => {
  const drawing = tool();
  const source = raster();
  source.data.set([11, 22, 33, 44]);
  const status = vi.fn();
  const mounted = mount(100, 100, {
    image: source,
    initialZoom: 2,
    tool: drawing,
    onStatus: status,
  });
  try {
    drawing.drawOverlay.mockClear();
    hooks.setPreview.mockClear();
    input(mounted.canvas, "pointerdown");
    input(mounted.canvas, "pointermove");
    input(mounted.canvas, "pointermove");
    expect(drawing.drawOverlay).not.toHaveBeenCalled();
    mounted.flush();
    expect(drawing.drawOverlay).toHaveBeenCalledTimes(1);
    expect(hooks.setPreview).toHaveBeenCalledTimes(1);
    expect(status.mock.lastCall?.[0]).toMatchObject({
      x: 0,
      y: 0,
      color: { r: 11, g: 22, b: 33, a: 44 },
    });
    input(mounted.canvas, "pointermove");
    mounted.flush();
    expect(drawing.drawOverlay).toHaveBeenCalledTimes(2);
    expect(hooks.setPreview).toHaveBeenCalledTimes(1);
    input(mounted.canvas, "pointerup");
    mounted.flush();
    expect(hooks.setPreview.mock.lastCall).toEqual([null]);
    expect(hooks.setImage).toHaveBeenCalledTimes(1);
  } finally {
    mounted.dispose();
  }
});

test("onion display stays separate from committed status and yields to gesture previews", () => {
  const source = raster();
  source.data.set([11, 22, 33, 44]);
  const display = raster();
  display.data.set([255, 0, 0, 255]);
  const drawing = tool(),
    status = vi.fn();
  const mounted = mount(100, 100, {
    image: source,
    displayImage: display,
    initialZoom: 2,
    tool: drawing,
    onStatus: status,
  });
  try {
    expect(hooks.setPreview.mock.lastCall).toEqual([display]);
    input(mounted.canvas, "pointermove");
    mounted.flush();
    expect(status.mock.lastCall?.[0].color).toEqual({ r: 11, g: 22, b: 33, a: 44 });
    input(mounted.canvas, "pointerdown");
    mounted.flush();
    expect(hooks.setPreview.mock.lastCall?.[0]).not.toBe(display);
    input(mounted.canvas, "pointerup");
    mounted.flush();
    expect(hooks.setPreview.mock.lastCall).toEqual([display]);
  } finally {
    mounted.dispose();
  }
});

test.each([
  "pointercancel",
  "lostpointercapture",
  "blur",
  "resize",
  "observer",
  "wheel",
  "wheel-alt",
  "Escape",
  "camera",
  "visibility",
  "commit",
])("%s discards pending input and releases capture before an up can commit", (reason) => {
  const drawing = tool();
  const mounted = mount(100, 100, { image: raster(), initialZoom: 2, tool: drawing });
  try {
    input(mounted.canvas, "pointerdown");
    mounted.flush();
    if (reason === "observer") mounted.observeResize();
    else if (reason === "camera") mounted.ref.current?.setZoom(4);
    else if (reason === "visibility") {
      Object.assign(mounted.document, { hidden: true });
      mounted.document.dispatchEvent(new Event("visibilitychange"));
    } else if (reason === "commit") mounted.update({ image: raster() });
    else if (reason === "Escape") input(mounted.canvas, "keydown", { key: "Escape" });
    else if (reason === "wheel" || reason === "wheel-alt")
      input(mounted.canvas, "wheel", {
        deltaX: 0,
        deltaY: 60,
        deltaMode: 0,
        altKey: reason === "wheel-alt",
      });
    else input(reason === "resize" ? mounted.host : mounted.canvas, reason);
    input(mounted.host, "pointerup");
    mounted.flush();
    expect(drawing.cancel).toHaveBeenCalledTimes(1);
    expect(drawing.onPointerUp).not.toHaveBeenCalled();
    expect(mounted.captures.size).toBe(0);
    expect(hooks.setPreview.mock.lastCall).toEqual([null]);
  } finally {
    mounted.dispose();
  }
});

test.each(["ctrlKey", "altKey", "metaKey"])(
  "Escape cancels a captured centered-shape gesture while %s remains held",
  (modifier) => {
    const drawing = tool();
    const mounted = mount(100, 100, { image: raster(), initialZoom: 2, tool: drawing });
    try {
      input(mounted.canvas, "pointerdown", { ctrlKey: true });
      input(mounted.canvas, "pointermove", { clientX: 53, clientY: 51, ctrlKey: true });
      mounted.flush();
      expect(drawing.drawing).toBe(true);
      expect(mounted.captures.has(1)).toBe(true);
      expect(hooks.setPreview.mock.lastCall?.[0]).not.toBeNull();
      const escapeEvent = input(mounted.canvas, "keydown", { key: "Escape", [modifier]: true });
      const up = input(mounted.canvas, "pointerup", { ctrlKey: true });
      mounted.host.dispatchEvent(up);
      mounted.flush();
      expect(drawing.onPointerUp).not.toHaveBeenCalled();
      expect(drawing.cancel).toHaveBeenCalledTimes(1);
      expect(drawing.onKey).toHaveBeenCalledWith("Escape");
      expect(drawing.drawing).toBe(false);
      expect(mounted.captures.size).toBe(0);
      expect(hooks.setPreview.mock.lastCall).toEqual([null]);
      expect(escapeEvent.defaultPrevented).toBe(true);
    } finally {
      mounted.dispose();
    }
  },
);

test.each(["ctrlKey", "altKey", "metaKey"])(
  "modified navigation with %s keeps the gesture and system shortcut untouched",
  (modifier) => {
    const drawing = tool();
    const mounted = mount(100, 100, { image: raster(), initialZoom: 2, tool: drawing });
    try {
      input(mounted.canvas, "pointerdown");
      mounted.flush();
      const camera = { ...mounted.canvas.dataset };
      for (const key of ["ArrowLeft", " ", "z"]) {
        const event = input(mounted.canvas, "keydown", { key, [modifier]: true });
        expect(event.defaultPrevented).toBe(false);
      }
      mounted.flush();
      expect(mounted.canvas.dataset).toEqual(camera);
      expect(drawing.cancel).not.toHaveBeenCalled();
      expect(drawing.onKey).not.toHaveBeenCalled();
      expect(mounted.captures.has(1)).toBe(true);
    } finally {
      mounted.dispose();
    }
  },
);

test.each(["prevented", "composition", "other-target"])(
  "Escape preserves the %s keyboard boundary even with Control held",
  (boundary) => {
    const drawing = tool();
    const mounted = mount(100, 100, { image: raster(), initialZoom: 2, tool: drawing });
    try {
      input(mounted.canvas, "pointerdown");
      const event = Object.assign(new Event("keydown", { cancelable: true }), {
        key: "Escape",
        ctrlKey: true,
        isComposing: boundary === "composition",
      });
      if (boundary === "prevented") event.preventDefault();
      if (boundary === "other-target")
        Object.defineProperty(event, "target", { value: new EventTarget() });
      mounted.canvas.dispatchEvent(event);
      expect(drawing.cancel).not.toHaveBeenCalled();
      expect(drawing.onKey).not.toHaveBeenCalled();
      expect(mounted.captures.has(1)).toBe(true);
      const up = input(mounted.canvas, "pointerup");
      mounted.host.dispatchEvent(up);
      expect(drawing.onPointerUp).toHaveBeenCalledTimes(1);
    } finally {
      mounted.dispose();
    }
  },
);

test("tool identity refresh cancels the previous tool immediately and routes new input", () => {
  const previous = tool();
  const next = tool();
  const mounted = mount(100, 100, { image: raster(), initialZoom: 2, tool: previous });
  try {
    input(mounted.canvas, "pointerdown");
    mounted.update({ tool: next });
    input(mounted.host, "pointerup");
    expect(previous.cancel).toHaveBeenCalledTimes(1);
    expect(previous.onPointerUp).not.toHaveBeenCalled();
    input(mounted.canvas, "pointerdown");
    expect(next.onPointerDown).toHaveBeenCalledTimes(1);
  } finally {
    mounted.dispose();
  }
});

test("unmount discards the preview, releases capture and removes native input listeners", () => {
  const drawing = tool();
  const mounted = mount(100, 100, { image: raster(), initialZoom: 2, tool: drawing });
  try {
    input(mounted.canvas, "pointerdown");
    mounted.flush();
  } finally {
    mounted.dispose();
  }
  expect(drawing.cancel).toHaveBeenCalledTimes(1);
  expect(mounted.captures.size).toBe(0);
  expect(hooks.dispose).toHaveBeenCalledTimes(1);
  expect(hooks.setPreview.mock.lastCall).toEqual([null]);
  input(mounted.host, "pointerup");
  input(mounted.canvas, "pointerdown");
  expect(drawing.onPointerUp).not.toHaveBeenCalled();
  expect(drawing.onPointerDown).toHaveBeenCalledTimes(1);
});

test("same-size committed image updates preserve pan and zoom; dimension changes can reinitialize", () => {
  const mounted = mount(100, 100, { image: raster(), initialZoom: 2 });
  try {
    mounted.ref.current?.setZoom(4);
    mounted.ref.current?.panBy(7, -3);
    mounted.flush();
    const camera = { ...mounted.canvas.dataset };
    mounted.update({ image: raster() });
    mounted.flush();
    expect(mounted.canvas.dataset).toEqual(camera);
    mounted.update({ image: raster(8) });
    mounted.flush();
    expect(mounted.canvas.dataset.zoom).toBe("2");
    expect(mounted.canvas.dataset.originX).not.toBe(camera.originX);
  } finally {
    mounted.dispose();
  }
});

test("Space/middle and an inactive tool keep pan precedence; refused tool input is not captured", () => {
  const drawing = tool();
  const mounted = mount(100, 100, { image: raster(), initialZoom: 2, tool: drawing });
  try {
    input(mounted.canvas, "keydown", { key: " " });
    input(mounted.canvas, "pointerdown");
    input(mounted.canvas, "pointermove", { clientX: 49 });
    input(mounted.canvas, "pointerup");
    input(mounted.host, "keyup", { key: " " });
    input(mounted.canvas, "pointerdown", { button: 1 });
    input(mounted.canvas, "pointerup", { button: 1 });
    expect(drawing.onPointerDown).not.toHaveBeenCalled();
    drawing.onPointerDown.mockReturnValueOnce(false);
    input(mounted.canvas, "pointerdown");
    expect(mounted.captures.size).toBe(0);
    mounted.update({ tool: { ...drawing, active: false } });
    input(mounted.canvas, "pointerdown");
    expect(mounted.captures.has(1)).toBe(true);
    expect(drawing.onPointerDown).toHaveBeenCalledTimes(1);
    input(mounted.canvas, "pointerup");
    input(mounted.canvas, "pointerdown", { altKey: true });
    expect(drawing.onPointerDown).toHaveBeenCalledTimes(2);
    expect(drawing.onPointerDown.mock.lastCall?.[0].altKey).toBe(true);
  } finally {
    mounted.dispose();
  }
});

test("second touch cancels drawing into navigation; remaining touch never commits the abandoned stroke", () => {
  const drawing = tool();
  const mounted = mount(100, 100, { image: raster(), initialZoom: 2, tool: drawing });
  try {
    input(mounted.canvas, "pointerdown", { pointerType: "touch" });
    input(mounted.canvas, "pointerdown", { pointerType: "touch", pointerId: 2, clientX: 61 });
    expect(drawing.cancel).toHaveBeenCalledTimes(1);
    expect(mounted.captures.size).toBe(2);
    input(mounted.canvas, "pointermove", { pointerType: "touch", pointerId: 2, clientX: 71 });
    mounted.flush();
    expect(mounted.canvas.dataset.zoom).not.toBe("2");
    input(mounted.canvas, "pointerup", { pointerType: "touch", pointerId: 2 });
    input(mounted.canvas, "pointermove", { pointerType: "touch", clientX: 51 });
    input(mounted.canvas, "pointerup", { pointerType: "touch" });
    expect(drawing.onPointerDown).toHaveBeenCalledTimes(1);
    expect(drawing.onPointerUp).not.toHaveBeenCalled();
    expect(mounted.captures.size).toBe(0);
  } finally {
    mounted.dispose();
  }
});

test("suppresses secondary drawing context menus only in the canvas content", () => {
  const drawing = tool();
  const mounted = mount(100, 100, { image: raster(), initialZoom: 2, tool: drawing });
  try {
    expect(input(mounted.canvas, "contextmenu", { button: 2 }).defaultPrevented).toBe(true);
    expect(input(mounted.canvas, "contextmenu", { button: 2, clientX: 5 }).defaultPrevented).toBe(
      false,
    );
    mounted.update({ tool: null });
    expect(input(mounted.canvas, "contextmenu", { button: 2 }).defaultPrevented).toBe(false);
  } finally {
    mounted.dispose();
  }
});
