import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const coreUrl = `/@fs/${fileURLToPath(new URL("../../../packages/core/src/index.ts", import.meta.url)).replaceAll("\\", "/")}`;
const commandsUrl = coreUrl.replace("/src/index.ts", "/src/commands/index.ts");

for (const fixture of [
  { side: 512, linked: false },
  { side: 2048, linked: false },
  { side: 2048, linked: true },
]) {
  test(`${fixture.side} ${fixture.linked ? "linked" : "sparse"} real pointer preview/commit/upload/paint records frame budget and exact bytes`, async ({
    page,
  }, testInfo) => {
    await page.route("**/p16-performance", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html><body style="margin:0"><div id="root"></div></body></html>',
      }),
    );
    await page.goto("/p16-performance");
    await page.evaluate(
      async ({ coreUrl, commandsUrl, fixture }) => {
        const load = (url: string) => import(/* @vite-ignore */ url);
        const core = (await load(coreUrl)) as typeof import("@dottery/core");
        const { History } = (await load(commandsUrl)) as typeof import("@dottery/core/commands");
        const { default: refresh } = await load("/@react-refresh");
        refresh.injectIntoGlobalHook(window);
        Object.assign(window, {
          $RefreshReg$: () => {},
          $RefreshSig$: () => (type: unknown) => type,
          __vite_plugin_react_preamble_installed__: true,
        });
        const { createDrawingTool } = (await load(
          "/src/tools/drawing.ts",
        )) as typeof import("../src/tools/drawing.js");
        const { EditorCompositor } = (await load(
          "/src/canvas/composite.ts",
        )) as typeof import("../src/canvas/composite.js");
        const { CanvasView } = (await load(
          "/src/canvas/CanvasView.tsx",
        )) as typeof import("../src/canvas/CanvasView.js");
        const React = (await load("/node_modules/.vite/deps/react.js"))
          .default as typeof import("react");
        const { createRoot } = (await load("/node_modules/.vite/deps/react-dom_client.js"))
          .default as typeof import("react-dom/client");
        const palette = core.createPalette();
        const side = fixture.side;
        const count = side === 512 ? 1 : 100;
        const offset = side === 512 ? 0 : 768;
        const owner = core.createCel({
          layerId: "ink-0",
          frameIndex: 0,
          x: offset,
          y: offset,
          buffer: core.createRgbaBuffer(side === 512 ? 512 : 64, side === 512 ? 512 : 64),
        });
        const cels = [owner];
        for (let i = 1; i < count; i++)
          cels.push(
            fixture.linked
              ? core.createLinkedCel(owner, { layerId: `ink-${i}`, frameIndex: i })
              : core.createCel({
                  layerId: `ink-${i}`,
                  frameIndex: i,
                  buffer: core.createRgbaBuffer(64, 64),
                }),
          );
        if (fixture.linked)
          cels.push(
            core.createLinkedCel(owner, {
              layerId: "ink-1",
              frameIndex: 0,
              x: offset + 128,
              y: offset,
            }),
          );
        const sprite = core.createSprite({
          id: "benchmark",
          width: side,
          height: side,
          paletteId: palette.id,
          layers: Array.from({ length: count }, (_, index) =>
            core.createLayer({ id: `ink-${index}` }),
          ),
          frames: Array.from({ length: count }, (_, index) => core.createFrame({ index })),
          cels,
        });
        const project = core.createProject({ palettes: [palette], sprites: [sprite] });
        const history = new History(project);
        const compositor = new EditorCompositor();
        const state = {
          rafCpu: [] as number[],
          latency: [] as number[],
          begin: [] as number[],
          uploadedPixels: [] as number[],
          commit: [] as number[],
          pending: 0,
          warm: true,
          downStart: 0,
          project,
          history,
        };
        Object.assign(window, { p16: state });
        const nativeRaf = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (callback) =>
          nativeRaf((timestamp) => {
            const start = performance.now();
            callback(timestamp);
            if (!state.warm && callback.name === "paint") {
              state.rafCpu.push(performance.now() - start);
              if (state.pending) {
                state.latency.push(performance.now() - state.pending);
                state.pending = 0;
              }
            }
          });
        const put = CanvasRenderingContext2D.prototype.putImageData;
        CanvasRenderingContext2D.prototype.putImageData = function (
          image: ImageData,
          x: number,
          y: number,
        ) {
          if (!state.warm) state.uploadedPixels.push(image.width * image.height);
          Reflect.apply(put, this, [image, x, y]);
        };
        const style = document.createElement("style");
        style.textContent =
          ".canvas-view{position:relative;width:800px;height:650px}.canvas-view canvas{position:absolute;image-rendering:pixelated;touch-action:none;outline:none}";
        document.head.append(style);
        // biome-ignore lint/correctness/noComponentHookFactories: This runs once in an isolated browser document, outside the Node test module.
        function Harness() {
          const [rendered, update] = React.useState(() =>
            compositor.render(project, "benchmark", 0),
          );
          const tool = React.useMemo(
            () =>
              createDrawingTool({
                project,
                target: { spriteId: "benchmark", layerId: "ink-0", frameIndex: 0 },
                getSettings: () => ({
                  name: "pencil",
                  size: 1,
                  shape: "square",
                  pixelPerfect: false,
                  pressure: false,
                  filled: false,
                  primary: { r: 73, g: 113, b: 157, a: 255 },
                  secondary: { r: 0, g: 0, b: 0, a: 0 },
                }),
                commit(command: Parameters<typeof history.execute>[0]) {
                  const start = performance.now();
                  const patch = history.execute(command);
                  update(compositor.render(project, "benchmark", 0, patch));
                  if (!state.warm) state.commit.push(performance.now() - start);
                },
                error(message: string) {
                  throw new Error(message);
                },
                pick() {},
              }),
            [],
          );
          return React.createElement(CanvasView, {
            image: rendered.image,
            dirty: rendered.dirty,
            initialZoom: 1,
            tool,
            pixelGrid: false,
            guide: { enabled: false, spacingX: 8, spacingY: 8, offsetX: 0, offsetY: 0 },
          });
        }
        createRoot(document.getElementById("root") as HTMLElement).render(
          React.createElement(Harness),
        );
        document.addEventListener(
          "pointermove",
          () => {
            state.pending = performance.now();
          },
          true,
        );
        document.addEventListener(
          "pointerdown",
          () => {
            state.downStart = performance.now();
          },
          true,
        );
        document.addEventListener("pointerdown", () => {
          if (!state.warm) state.begin.push(performance.now() - state.downStart);
        });
      },
      { coreUrl, commandsUrl, fixture },
    );
    const canvas = page.getByTestId("sprite-canvas");
    await expect(canvas).toHaveAttribute("data-zoom", "1");
    const origin = await canvas.evaluate((node, side) => {
      const rect = node.getBoundingClientRect();
      const offset = side === 512 ? 0 : 768;
      return {
        x: rect.x + Number(node.dataset.originX) + offset,
        y: rect.y + Number(node.dataset.originY) + offset,
      };
    }, fixture.side);
    for (let pass = 0; pass < 3; pass++) {
      if (pass === 1)
        await page.evaluate(() => {
          (window as unknown as { p16: { warm: boolean } }).p16.warm = false;
        });
      await page.mouse.move(origin.x + 1.5, origin.y + 20.5 + pass);
      await page.mouse.down();
      for (let x = 2; x <= 33; x++) {
        await page.mouse.move(origin.x + x + 0.5, origin.y + 20.5 + pass);
        // One real displayed preview per input; the target concerns work, not protocol pacing.
        await canvas.evaluate(
          () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
        );
      }
      await canvas.evaluate(
        (node: HTMLCanvasElement, { pass, side }) => {
          const state = (
            window as unknown as {
              p16: { project: { sprites: { cels: { buffer: { data: Uint8ClampedArray } }[] }[] } };
            }
          ).p16;
          const live = state.project.sprites[0]?.cels[0]?.buffer.data;
          const bufferWidth = side === 512 ? 512 : 64;
          const offset = side === 512 ? 0 : 768;
          if (live?.[((20 + pass) * bufferWidth + 5) * 4 + 3] !== 0)
            throw new Error("Preview mutated live document");
          const displayed = node
            .getContext("2d")
            ?.getImageData(
              Number(node.dataset.originX) + offset + 5,
              Number(node.dataset.originY) + offset + 20 + pass,
              1,
              1,
            ).data;
          if (String(displayed) !== "73,113,157,255")
            throw new Error("Literal native preview pixel mismatch");
        },
        { pass, side: fixture.side },
      );
      await page.mouse.up();
    }
    await canvas.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    const result = await page.evaluate(({ side, linked }) => {
      const state = (
        window as unknown as {
          p16: {
            rafCpu: number[];
            latency: number[];
            begin: number[];
            uploadedPixels: number[];
            commit: number[];
            project: { sprites: { cels: { buffer: { data: Uint8ClampedArray } }[] }[] };
            history: { undoCount: number };
          };
        }
      ).p16;
      const bufferWidth = side === 512 ? 512 : 64;
      const expected = new Uint8ClampedArray(bufferWidth * bufferWidth * 4);
      for (let y = 20; y <= 22; y++)
        for (let x = 1; x <= 33; x++) expected.set([73, 113, 157, 255], (y * bufferWidth + x) * 4);
      const actual = state.project.sprites[0]?.cels[0]?.buffer.data;
      if (
        !actual ||
        actual.length !== expected.length ||
        !expected.every((value, index) => actual[index] === value)
      )
        throw new Error("Literal committed RGBA mismatch");
      const stats = (values: number[]) => {
        const sorted = [...values].sort((a, b) => a - b);
        const lower = sorted[Math.floor((sorted.length - 1) / 2)];
        const upper = sorted[Math.floor(sorted.length / 2)];
        const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
        if (lower === undefined || upper === undefined || p95 === undefined)
          throw new Error("Missing benchmark samples");
        return {
          count: values.length,
          medianMs: (lower + upper) / 2,
          p95Ms: p95,
        };
      };
      return {
        fixture: `${side}x${side} RGBA ${linked ? "linked" : "sparse"}, ${side === 512 ? 1 : 100} layers/frames, 1 warmup and 2 measured 33-pixel gestures`,
        clock:
          "Named CanvasView paint callbacks only; pointer-to-paint includes frame wait. Inputs paced by real RAF; no inferred FPS.",
        userAgent: navigator.userAgent,
        targetMs: 16.67,
        rafCpu: stats(state.rafCpu),
        gestureBegin: stats(state.begin),
        pointerToPaint: stats(state.latency),
        commitAndComposite: stats(state.commit),
        regionUploads: state.uploadedPixels.filter((pixels) => pixels < side * side).length,
        fullUploads: state.uploadedPixels.filter((pixels) => pixels === side * side).length,
        uploadedBytes: state.uploadedPixels.reduce((sum, pixels) => sum + pixels * 4, 0),
        undoCount: state.history.undoCount,
        correctness:
          "literal full committed RGBA; native CanvasView pointer/preview/upload/paint path",
      };
    }, fixture);
    expect(result.undoCount).toBe(3);
    expect(result.regionUploads).toBeGreaterThanOrEqual(60);
    expect(result.fullUploads).toBe(2);
    expect(result.rafCpu.count).toBeGreaterThanOrEqual(60);
    console.log(`P16_BROWSER ${JSON.stringify(result)}`);
    await testInfo.attach("p16-browser-benchmark.json", {
      body: JSON.stringify(result, null, 2),
      contentType: "application/json",
    });
  });
}

test("dirty native paints equal full paints through shrinking previews, cancellation, overlays and fractional DPR", async ({
  page,
}) => {
  await page.route("**/p16-renderer", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><html><body></body></html>" }),
  );
  await page.goto("/p16-renderer");
  const comparisons = await page.evaluate(async () => {
    const rendererUrl = "/src/canvas/renderer.ts";
    const { createCanvasRenderer } = (await import(
      rendererUrl
    )) as typeof import("../src/canvas/renderer.js");
    let comparisons = 0;
    for (const dpr of [1, 1.25, 1.5, 1.75, 2]) {
      const canvas = document.createElement("canvas");
      canvas.width = 240;
      canvas.height = 220;
      const renderer = createCanvasRenderer(canvas);
      const source = { width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4) };
      for (let y = 0; y < 16; y++)
        for (let x = 0; x < 16; x++)
          source.data.set([x * 13, y * 11, 71, (x + y) % 3 === 0 ? 0 : 127], (y * 16 + x) * 4);
      let committed = source;
      let preview: typeof source | null = null;
      let view = { zoom: 6, panX: 45, panY: 47, devicePixelRatio: dpr };
      let options: import("../src/canvas/renderer.js").RenderOptions = {
        pixelGrid: true,
        guide: { enabled: true, spacingX: 3, spacingY: 4, offsetX: -1, offsetY: 1 },
        hover: null,
        symmetry: { mode: "both", axisX2: 15, axisY2: 15 },
      };
      renderer.setImage(committed);
      const compare = () => {
        renderer.paint(view, options);
        const fresh = document.createElement("canvas");
        fresh.width = 240;
        fresh.height = 220;
        const full = createCanvasRenderer(fresh);
        full.setImage(committed);
        full.setPreview(preview);
        full.paint(view, options);
        const a = canvas.getContext("2d")?.getImageData(0, 0, 240, 220).data;
        const b = fresh.getContext("2d")?.getImageData(0, 0, 240, 220).data;
        if (!a || !b || !a.every((byte, i) => byte === b[i]))
          throw new Error(`Dirty/native full mismatch at DPR ${dpr}, step ${comparisons}`);
        full.dispose();
        comparisons++;
      };
      compare();
      for (const hover of [{ x: 1, y: 2 }, { x: 4, y: 3 }, null]) {
        options = { ...options, hover };
        compare();
      }
      committed = { ...source, data: new Uint8ClampedArray(source.data) };
      committed.data.set([29, 71, 111, 0], (3 * 16 + 2) * 4);
      renderer.setImage(committed, { x: 2, y: 3, width: 1, height: 1 });
      compare();
      for (const size of [8, 2]) {
        preview = { ...source, data: new Uint8ClampedArray(committed.data) };
        for (let y = 1; y < size + 1; y++)
          for (let x = 1; x < size + 1; x++)
            preview.data.set([73, 113, 157, 255], (y * 16 + x) * 4);
        renderer.setPreview(preview, { x: 1, y: 1, width: 8, height: 8 });
        compare();
      }
      preview = null;
      renderer.setPreview(null);
      compare();
      options = {
        ...options,
        pixelGrid: false,
        guide: { ...options.guide, enabled: false },
        symmetry: { mode: "none" },
      };
      compare();
      view = { ...view, panX: -13, panY: 17 };
      compare();
      renderer.dispose();
    }
    return comparisons;
  });
  expect(comparisons).toBe(50);
});
