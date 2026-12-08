import type { RefImage, RGBA } from "@dottery/core";
import { decodePng } from "@dottery/core/formats";
import { expect, type Locator, type Page, test } from "@playwright/test";
import type { CanvasViewHandle, CanvasViewProps } from "../src/canvas/CanvasView.js";
import type { Tool, ToolSample } from "../src/tools/types.js";

type ReferenceSpec = Partial<RefImage> & {
  id: string;
  width: number;
  height: number;
  bytes: number[];
};
type Transform = Parameters<NonNullable<CanvasViewProps["onReferenceTransform"]>>[1];
type CanvasFixture = {
  references: NonNullable<CanvasViewProps["references"]>;
  compare: number | null;
  selected: string | null;
  commits: { id: string; transform: Transform }[];
  picks: RGBA[];
  downs: ToolSample[];
  paintEnabled: boolean;
  cancelReferenceGesture: () => void;
  update: () => void;
};

async function mount(page: Page, references: ReferenceSpec[], selected: string | null = null) {
  await page.route("**/e3-reference-canvas", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><html><head><link rel="stylesheet" href="/src/App.css"></head><body><div id="root"></div></body></html>',
    }),
  );
  await page.goto("/e3-reference-canvas");
  await page.evaluate(
    async ({ references, selected }) => {
      const load = (url: string) => import(/* @vite-ignore */ url);
      const { default: refresh } = await load("/@react-refresh");
      refresh.injectIntoGlobalHook(window);
      Object.assign(window, {
        $RefreshReg$: () => {},
        $RefreshSig$: () => (type: unknown) => type,
        __vite_plugin_react_preamble_installed__: true,
      });
      const { CanvasView } = (await load(
        "/src/canvas/CanvasView.tsx",
      )) as typeof import("../src/canvas/CanvasView.js");
      const React = (await load("/node_modules/.vite/deps/react.js"))
        .default as typeof import("react");
      const { createRoot } = (await load("/node_modules/.vite/deps/react-dom_client.js"))
        .default as typeof import("react-dom/client");
      const assetId = "0".repeat(64);
      let art = { width: 8, height: 6, data: new Uint8ClampedArray(8 * 6 * 4) };
      art.data.set([70, 80, 90, 255, 70, 80, 90, 255]);
      art.data.set([70, 80, 90, 255, 70, 80, 90, 255], 16);
      const canvasApi = React.createRef<CanvasViewHandle>();
      const state: CanvasFixture = {
        references: references.map(({ width, height, bytes, id, ...override }) => ({
          reference: {
            id,
            name: id,
            assetId,
            sourceInfo: { width, height, mime: "image/png", hash: assetId },
            x: 0,
            y: 0,
            scale: 1,
            rotation: 0,
            flipH: false,
            flipV: false,
            opacity: 100,
            visible: true,
            locked: false,
            placement: "below",
            ...override,
          },
          raster: { width, height, data: Uint8ClampedArray.from(bytes) },
        })),
        selected,
        compare: null,
        commits: [],
        picks: [],
        downs: [],
        paintEnabled: false,
        cancelReferenceGesture: () => canvasApi.current?.cancelReferenceGesture(),
        update: () => {},
      };
      Object.assign(window, { referenceCanvas: state });
      const tool: Tool = {
        active: true,
        drawing: false,
        onPointerDown: (sample) => {
          state.downs.push(sample);
          return true;
        },
        onPointerMove: () => {},
        onPointerUp: ({ x, y }) => {
          if (!state.paintEnabled) return;
          const data = new Uint8ClampedArray(art.data);
          data.set([0, 255, 0, 255], (y * art.width + x) * 4);
          art = { ...art, data };
          state.update();
        },
        onKey: () => false,
        drawOverlay: () => null,
        cancel: () => {},
      };
      // biome-ignore lint/correctness/noComponentHookFactories: This component mounts inside the isolated browser fixture.
      function Fixture() {
        const [, update] = React.useState(0);
        state.update = () => update((version) => version + 1);
        return React.createElement(CanvasView, {
          ref: canvasApi,
          image: art,
          initialZoom: 8,
          pixelGrid: false,
          guide: { enabled: false, spacingX: 8, spacingY: 8, offsetX: 0, offsetY: 0 },
          colors: {
            pixelGridColor: "#000000",
            guideColor: "#000000",
            checkerLight: "#222222",
            checkerDark: "#222222",
          },
          tool,
          references: state.references,
          selectedReferenceId: state.selected,
          referenceCompare: state.compare,
          onReferencePick: (color) => state.picks.push(color),
          onReferenceTransform: (id, transform) => {
            state.commits.push({ id, transform });
            state.references = state.references.map((item) =>
              item.reference.id === id
                ? { ...item, reference: { ...item.reference, ...transform } }
                : item,
            );
            state.update();
          },
        });
      }
      createRoot(document.getElementById("root") as HTMLElement).render(
        React.createElement(Fixture),
      );
    },
    { references, selected },
  );
  await expect(page.getByTestId("sprite-canvas")).toHaveAttribute("data-zoom", "8");
}

function spritePoint(page: Page, x: number, y: number) {
  return page.getByTestId("sprite-canvas").evaluate(
    (canvas, { x, y }) => {
      const { left, top } = canvas.getBoundingClientRect();
      const { originX, originY, pixelScale, dpr } = canvas.dataset;
      return {
        x: left + (Number(originX) + x * Number(pixelScale)) / Number(dpr),
        y: top + (Number(originY) + y * Number(pixelScale)) / Number(dpr),
      };
    },
    { x, y },
  );
}

function pixel(page: Page, x: number, y: number) {
  return page.getByTestId("sprite-canvas").evaluate(
    (canvas: HTMLCanvasElement, { x, y }) => {
      const { originX, originY, pixelScale } = canvas.dataset;
      const scale = Number(pixelScale);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Missing canvas context");
      return Array.from(
        context.getImageData(
          Number(originX) + Math.floor(x * scale),
          Number(originY) + Math.floor(y * scale),
          1,
          1,
        ).data,
      );
    },
    { x, y },
  );
}

async function centerOf(handle: Locator) {
  const box = await handle.boundingBox();
  if (!box) throw new Error("Reference handle is hidden");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function pickAt(page: Page, x: number, y: number, reference = true) {
  const { x: clientX, y: clientY } = await spritePoint(page, x, y);
  await page.keyboard.down("Alt");
  if (reference) await page.keyboard.down("Shift");
  await page.mouse.click(clientX, clientY);
  if (reference) await page.keyboard.up("Shift");
  await page.keyboard.up("Alt");
}

test.use({ deviceScaleFactor: 1.25 });

test("clips and orders rotated, flipped, tinted references without resampling artwork", async ({
  page,
}) => {
  await mount(page, [
    { id: "below", width: 1, height: 1, scale: 4, x: -1, bytes: [255, 0, 0, 255] },
    {
      id: "above",
      width: 2,
      height: 1,
      x: 1,
      scale: 1.5,
      rotation: 90,
      flipV: true,
      opacity: 50,
      tintMode: "posterize",
      placement: "above",
      bytes: [248, 2, 5, 255, 2, 248, 5, 255],
    },
    {
      id: "hidden",
      width: 1,
      height: 1,
      scale: 8,
      visible: false,
      placement: "above",
      bytes: [255, 255, 255, 255],
    },
    { id: "side", width: 1, height: 1, scale: 8, placement: "side", bytes: [255, 255, 255, 255] },
  ]);
  const origin = await spritePoint(page, 0, 0);
  const screenshot = decodePng(await page.screenshot({ scale: "device" }));
  const rgba = (x: number, y: number) => {
    const offset = (y * screenshot.width + x) * 4;
    return Array.from(screenshot.data.subarray(offset, offset + 4));
  };
  const left = Math.round(origin.x * 1.25);
  const top = Math.round(origin.y * 1.25);
  expect(rgba(left - 1, top + 5)).toEqual([23, 25, 29, 255]);
  expect(rgba(left + 9, top + 5)).toEqual([70, 80, 90, 255]);
  expect(rgba(left + 10, top + 5)).toEqual([35, 168, 45, 255]);
  expect(rgba(left + 24, top + 5)).toEqual([127, 128, 0, 255]);
  expect(rgba(left + 25, top + 5)).toEqual([255, 0, 0, 255]);
  expect(rgba(left + 6, top + 15)).toEqual([255, 0, 0, 255]);
  expect(rgba(left + 32, top + 15)).toEqual([34, 34, 34, 255]);
});

test("Compare isolates each view and Alt+Shift picks intrinsic reference colors", async ({
  page,
}) => {
  await mount(page, [
    { id: "below", width: 1, height: 1, scale: 8, bytes: [0, 0, 255, 255] },
    {
      id: "above",
      width: 2,
      height: 1,
      x: 4,
      placement: "above",
      opacity: 50,
      bytes: [240, 0, 0, 128, 0, 255, 0, 0],
    },
  ]);
  await page.evaluate(() => {
    const state = (window as unknown as { referenceCanvas: CanvasFixture }).referenceCanvas;
    state.compare = 53;
    state.update();
  });
  await expect.poll(() => pixel(page, 3.5, 1.5)).toEqual([34, 34, 34, 255]);
  expect(await pixel(page, 0.5, 0.5)).toEqual([70, 80, 90, 255]);
  expect(await pixel(page, 3.9, 0.5)).toEqual([34, 34, 34, 255]);
  expect(await pixel(page, 4.1, 0.5)).toEqual([70, 80, 90, 255]);
  expect(await pixel(page, 4.2, 0.5)).toEqual([60, 0, 191, 255]);
  expect(await pixel(page, 5.5, 0.5)).toEqual([0, 0, 255, 255]);

  await pickAt(page, 0.5, 0.5);
  await pickAt(page, 4.5, 0.5);
  await pickAt(page, 5.5, 0.5);
  await pickAt(page, 0.5, 0.5, false);
  const { picks, downs } = await page.evaluate(() => {
    const { picks, downs } = (window as unknown as { referenceCanvas: CanvasFixture })
      .referenceCanvas;
    return { picks, downs };
  });
  expect(picks).toEqual([
    { r: 240, g: 0, b: 0, a: 128 },
    { r: 0, g: 0, b: 255, a: 255 },
  ]);
  expect(downs).toEqual([expect.objectContaining({ x: 0, y: 0, altKey: true, shiftKey: false })]);
});

test("a failed reference upload leaves other references and editable artwork visible", async ({
  page,
}) => {
  await mount(page, [
    { id: "broken", width: 1, height: 1, visible: false, bytes: [] },
    { id: "good", width: 1, height: 1, x: 3, y: 1, visible: false, bytes: [255, 0, 0, 255] },
  ]);
  await page.evaluate(() => {
    const state = (window as unknown as { referenceCanvas: CanvasFixture }).referenceCanvas;
    state.references = state.references.map((entry) => ({
      ...entry,
      reference: { ...entry.reference, visible: true },
    }));
    state.paintEnabled = true;
    state.update();
  });
  await expect.poll(() => pixel(page, 3.5, 1.5)).toEqual([255, 0, 0, 255]);
  expect(await pixel(page, 0.5, 0.5)).toEqual([70, 80, 90, 255]);
  const point = await spritePoint(page, 2.5, 2.5);
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => pixel(page, 2.5, 2.5)).toEqual([0, 255, 0, 255]);
  expect(await pixel(page, 3.5, 1.5)).toEqual([255, 0, 0, 255]);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a reference draw failure during a dirty paint clears its previous pixels without losing the artwork", async ({
  page,
}) => {
  await mount(page, [
    {
      id: "fails",
      width: 2,
      height: 1,
      scale: 4,
      placement: "above",
      bytes: [255, 0, 0, 255, 255, 0, 0, 255],
    },
    { id: "good", width: 1, height: 1, x: 3, y: 1, bytes: [0, 0, 255, 255] },
  ]);
  expect(await pixel(page, 0.5, 0.5)).toEqual([255, 0, 0, 255]);
  await page.evaluate(() => {
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (
      image: CanvasImageSource,
      ...args: number[]
    ) {
      if (image instanceof HTMLCanvasElement && image.width === 2 && image.height === 1)
        throw new DOMException("Reference backing is no longer drawable", "InvalidStateError");
      Reflect.apply(drawImage, this, [image, ...args]);
    };
  });
  const point = await spritePoint(page, 1.5, 2.5);
  await page.mouse.move(point.x, point.y);
  await expect.poll(() => pixel(page, 0.5, 0.5)).toEqual([70, 80, 90, 255]);
  expect(await pixel(page, 3.5, 1.5)).toEqual([0, 0, 255, 255]);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await pickAt(page, 0.5, 0.5);
  const picks = await page.evaluate(
    () => (window as unknown as { referenceCanvas: CanvasFixture }).referenceCanvas.picks,
  );
  expect(picks).toEqual([]);
});

test("a side-only reference appears on the reference half of Compare", async ({ page }) => {
  await mount(
    page,
    [{ id: "side", width: 1, height: 1, scale: 8, placement: "side", bytes: [255, 128, 0, 255] }],
    "side",
  );
  expect(await pixel(page, 5.5, 0.5)).toEqual([70, 80, 90, 255]);
  await page.evaluate(() => {
    const state = (window as unknown as { referenceCanvas: CanvasFixture }).referenceCanvas;
    state.compare = 50;
    state.update();
  });
  await expect.poll(() => pixel(page, 5.5, 0.5)).toEqual([255, 128, 0, 255]);
  expect(await pixel(page, 0.5, 0.5)).toEqual([70, 80, 90, 255]);
  expect(await pixel(page, 3.5, 1.5)).toEqual([34, 34, 34, 255]);
  await expect(page.getByRole("button", { name: "Move reference" })).toHaveCount(0);
  await pickAt(page, 0.5, 0.5);
  await pickAt(page, 5.5, 0.5);
  const picks = await page.evaluate(
    () => (window as unknown as { referenceCanvas: CanvasFixture }).referenceCanvas.picks,
  );
  expect(picks).toEqual([{ r: 255, g: 128, b: 0, a: 255 }]);
});

test("only explicit handles capture transforms and release commits once; Escape and lost capture cancel", async ({
  page,
}) => {
  await mount(
    page,
    [{ id: "ref", width: 1, height: 1, x: 2, y: 2, scale: 2, bytes: [255, 0, 0, 255] }],
    "ref",
  );
  const move = page.getByRole("button", { name: "Move reference" });
  const scale = page.getByRole("button", { name: "Scale reference" });
  await expect(move).toBeVisible();
  const readings = () =>
    page.evaluate(() => {
      const { commits, downs } = (window as unknown as { referenceCanvas: CanvasFixture })
        .referenceCanvas;
      return { commits, downs };
    });
  const inside = await spritePoint(page, 2.5, 2.5);
  await page.mouse.click(inside.x, inside.y);
  expect(await readings()).toMatchObject({ commits: [], downs: [{ x: 2, y: 2 }] });

  const from = await centerOf(move);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await expect(page.getByTestId("sprite-canvas")).toBeFocused();
  await page.mouse.move(from.x + 27.2, from.y);
  await expect.poll(() => pixel(page, 6.5, 2.5)).toEqual([255, 0, 0, 255]);
  expect(await pixel(page, 2.5, 2.5)).toEqual([34, 34, 34, 255]);
  expect((await readings()).commits).toEqual([]);
  await page.mouse.up();
  expect((await readings()).commits).toEqual([{ id: "ref", transform: { x: 6 } }]);

  await move.focus();
  await page.keyboard.press("ArrowLeft");
  expect((await readings()).commits.at(-1)).toEqual({ id: "ref", transform: { x: 5 } });
  await scale.focus();
  await page.keyboard.press("ArrowUp");
  expect((await readings()).commits.at(-1)).toEqual({ id: "ref", transform: { scale: 3 } });

  for (const cancel of ["Escape", "capture", "imperative"] as const) {
    const handle = await centerOf(scale);
    await page.mouse.move(handle.x, handle.y);
    await page.mouse.down();
    await page.mouse.move(handle.x + 24, handle.y + 24);
    await expect.poll(() => pixel(page, 7.5, 5.5)).toEqual([255, 0, 0, 255]);
    if (cancel === "Escape") await page.keyboard.press("Escape");
    else if (cancel === "capture")
      await page.getByTestId("sprite-canvas").evaluate((canvas) => canvas.releasePointerCapture(1));
    else {
      await page.evaluate(() => {
        const state = (window as unknown as { referenceCanvas: CanvasFixture }).referenceCanvas;
        state.cancelReferenceGesture();
      });
      expect(
        await page.getByTestId("sprite-canvas").evaluate((canvas) => canvas.hasPointerCapture(1)),
      ).toBe(false);
    }
    await page.mouse.move(5, 5);
    await page.mouse.up();
    await expect.poll(() => pixel(page, 7.5, 5.5)).toEqual([34, 34, 34, 255]);
  }
  expect((await readings()).commits).toHaveLength(3);

  const corner = await centerOf(scale);
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x + 5.6, corner.y + 5.6);
  await page.mouse.up();
  expect((await readings()).commits).toHaveLength(4);
  expect((await readings()).commits.at(-1)).toEqual({ id: "ref", transform: { scale: 4 } });
  await expect.poll(() => pixel(page, 7.5, 5.5)).toEqual([255, 0, 0, 255]);
});
