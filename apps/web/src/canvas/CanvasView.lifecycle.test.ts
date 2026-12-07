import type { EffectCallback } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { CanvasView } from "./CanvasView.js";

const hooks = vi.hoisted(() => ({
  refs: [] as unknown[],
  effects: [] as EffectCallback[],
  state: vi.fn(),
  paint: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: (value: unknown) => ({ current: hooks.refs.length ? hooks.refs.shift() : value }),
  useEffect: (effect: EffectCallback) => hooks.effects.push(effect),
  useState: () => [null, hooks.state],
  useImperativeHandle: () => {},
}));

vi.mock("./renderer.js", () => ({
  createCanvasRenderer: () => ({ setImage: vi.fn(), paint: hooks.paint, dispose: hooks.dispose }),
}));

beforeEach(() => {
  hooks.refs.length = 0;
  hooks.effects.length = 0;
  vi.clearAllMocks();
});

function mount(width: number, height: number) {
  let wrapperWidth = width;
  let wrapperHeight = height;
  let backingWidth = 0;
  let backingHeight = 0;
  let nextFrame: FrameRequestCallback | null = null;
  const allocations: [number, number][] = [];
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
    hasPointerCapture: () => false,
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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  CanvasView({
    image: null,
    pixelGrid: false,
    guide: { enabled: false, spacingX: 8, spacingY: 8, offsetX: 0, offsetY: 0 },
  });
  const dispose = hooks.effects[0]?.();
  const flush = () => {
    const callback = nextFrame;
    nextFrame = null;
    callback?.(0);
  };
  flush();
  return {
    allocations,
    host,
    canvas,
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
