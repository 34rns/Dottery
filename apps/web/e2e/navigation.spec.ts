import { decodePng } from "@dottery/core/formats";
import { expect, type Page, test } from "@playwright/test";

async function geometry(page: Page) {
  return page.getByTestId("sprite-canvas").evaluate((canvas: HTMLCanvasElement) => {
    const box = canvas.getBoundingClientRect();
    return {
      x: box.x,
      y: box.y,
      width: canvas.width,
      height: canvas.height,
      cssWidth: box.width,
      cssHeight: box.height,
      originX: Number(canvas.dataset.originX),
      originY: Number(canvas.dataset.originY),
      zoom: Number(canvas.dataset.zoom),
      scale: Number(canvas.dataset.pixelScale),
      dpr: Number(canvas.dataset.dpr),
    };
  });
}

async function ready(page: Page, fixture = "4x4") {
  await page.goto(`/?fixture=${fixture}&zoom=16`);
  await expect(page.getByTestId("sprite-canvas")).toHaveAttribute("data-zoom", "16");
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
}

test("skip link moves keyboard focus directly to the canvas workspace", async ({ page }) => {
  await page.goto("/?fixture=4x4&zoom=16");
  // Startup now checks IndexedDB before mounting the editor.
  await expect(page.getByRole("link", { name: "Skip to canvas" })).toBeAttached();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to canvas" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main", { name: "Canvas workspace" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("sprite-canvas")).toBeFocused();
});

test("hover reads exact source colors, excludes rulers and clears outside the sprite", async ({
  page,
}) => {
  await ready(page, "alpha");
  const g = await geometry(page);
  await page.mouse.move(
    g.x + (g.originX + g.scale * 1.5) / g.dpr,
    g.y + (g.originY + g.scale * 0.5) / g.dpr,
  );
  await expect(page.getByTestId("pixel-x")).toHaveText("1");
  await expect(page.getByTestId("pixel-y")).toHaveText("0");
  await expect(page.getByTestId("pixel-color")).toHaveText("#ff000080");
  await page.mouse.move(
    g.x + (g.originX + g.scale * 0.5) / g.dpr,
    g.y + (g.originY + g.scale * 0.5) / g.dpr,
  );
  await expect(page.getByTestId("pixel-color")).toHaveText("#00000000");
  await page.mouse.move(g.x + (g.originX - 1) / g.dpr, g.y + (g.originY + 2) / g.dpr);
  await expect(page.getByTestId("pixel-color")).toHaveText("No pixel");
  await page.mouse.move(g.x + 2, g.y + 2);
  await expect(page.getByTestId("pixel-x")).toHaveText("—");
});

test("wheel preserves cursor anchor and small trackpad deltas accumulate", async ({ page }) => {
  await ready(page);
  const canvas = page.getByTestId("sprite-canvas");
  const before = await geometry(page);
  const local = { x: before.originX + 21, y: before.originY + 13 };
  await page.mouse.move(before.x + local.x / before.dpr, before.y + local.y / before.dpr);
  await page.mouse.wheel(0, -120);
  await expect(canvas).toHaveAttribute("data-zoom", "24");
  const after = await geometry(page);
  expect(
    Math.abs(after.originX + ((local.x - before.originX) / before.scale) * after.scale - local.x),
  ).toBeLessThanOrEqual(0.5);
  expect(
    Math.abs(after.originY + ((local.y - before.originY) / before.scale) * after.scale - local.y),
  ).toBeLessThanOrEqual(0.5);
  await canvas.evaluate((element) => {
    const box = element.getBoundingClientRect();
    for (let i = 0; i < 10; i++)
      element.dispatchEvent(
        new WheelEvent("wheel", {
          clientX: box.x + box.width / 2,
          clientY: box.y + box.height / 2,
          deltaX: 0.2,
          deltaY: 0.2,
          bubbles: true,
          cancelable: true,
        }),
      );
  });
  await expect.poll(async () => (await geometry(page)).originX).toBe(after.originX - 2);
  await expect(canvas).toHaveAttribute("data-zoom", "24");
  const fractional = await geometry(page);
  await canvas.evaluate((element) => {
    const box = element.getBoundingClientRect();
    element.dispatchEvent(
      new WheelEvent("wheel", {
        clientX: box.x + box.width / 2,
        clientY: box.y + box.height / 2,
        ctrlKey: true,
        deltaY: -40,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(canvas).toHaveAttribute("data-zoom", "32");
  expect((await geometry(page)).scale).toBeGreaterThan(fractional.scale);
});

test("space, middle, keyboard and visible controls pan; blur releases the gesture", async ({
  page,
}) => {
  await ready(page);
  const canvas = page.getByTestId("sprite-canvas");
  const start = await geometry(page);
  const x = start.x + start.cssWidth / 2;
  const y = start.y + start.cssHeight / 2;
  await page.mouse.move(x, y);
  await page.keyboard.down("Space");
  await page.mouse.down();
  await page.mouse.move(x + 30, y + 20);
  await page.mouse.up();
  await page.keyboard.up("Space");
  await expect.poll(async () => (await geometry(page)).originX).toBe(start.originX + 30);
  const spaced = await geometry(page);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(x + 40, y + 30);
  await page.mouse.up({ button: "middle" });
  await expect.poll(async () => (await geometry(page)).originX).toBe(spaced.originX + 10);
  await canvas.focus();
  const middle = await geometry(page);
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await geometry(page)).originX).not.toBe(middle.originX);
  await page.getByRole("button", { name: "Pan right", exact: true }).click();
  await expect.poll(async () => (await geometry(page)).originX).toBe(middle.originX + 64);
  const visible = await geometry(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.mouse.move(x + 60, y + 60);
  await page.mouse.up();
  expect((await geometry(page)).originX).toBe(visible.originX);
});

test("fit uses the largest integer and resize preserves the content center", async ({ page }) => {
  await ready(page);
  await page.getByRole("button", { name: "Fit canvas", exact: true }).first().click();
  const fitted = await geometry(page);
  const ruler = Math.round(20 * fitted.dpr);
  const expected =
    Array.from({ length: 1024 }, (_, i) => i + 1)
      .filter((zoom) => {
        const scale = Math.max(1, Math.round(zoom * fitted.dpr));
        return 4 * scale <= fitted.width - ruler && 4 * scale <= fitted.height - ruler;
      })
      .at(-1) ?? 1;
  await expect(page.getByTestId("sprite-canvas")).toHaveAttribute("data-zoom", String(expected));
  await page.getByLabel("Zoom", { exact: true }).selectOption("16");
  await expect(page.getByTestId("sprite-canvas")).toHaveAttribute("data-zoom", "16");
  const before = await geometry(page);
  await page.setViewportSize({ width: 1253, height: 853 });
  await expect.poll(async () => (await geometry(page)).width).not.toBe(before.width);
  const after = await geometry(page);
  for (const axis of ["X", "Y"] as const) {
    const dimension = axis === "X" ? "width" : "height";
    const origin = axis === "X" ? "originX" : "originY";
    const oldCenter = (before[dimension] + ruler) / 2;
    const newCenter = (after[dimension] + ruler) / 2;
    expect(Math.abs(oldCenter - before[origin] - (newCenter - after[origin]))).toBeLessThanOrEqual(
      0.5,
    );
  }
});

test("guide validation does not steal form keys; narrow layout stays within the viewport", async ({
  page,
}) => {
  await ready(page);
  await page.getByLabel("Guide grid", { exact: true }).check();
  const field = page.getByLabel("Guide spacing X", { exact: true });
  await field.fill("1.5");
  await field.press("Enter");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await field.fill("16");
  await field.press("Enter");
  await expect(field).toHaveAttribute("aria-invalid", "false");
  await field.focus();
  const before = await geometry(page);
  await field.press("1");
  await field.press("ArrowLeft");
  expect((await geometry(page)).zoom).toBe(before.zoom);
  expect((await geometry(page)).originX).toBe(before.originX);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.getByRole("button", { name: "View panels", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "View panels", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "View settings" })).toBeVisible();
  await page.getByRole("button", { name: "Close panels", exact: true }).click();
  await expect(page.getByRole("button", { name: "View panels", exact: true })).toBeFocused();
  await page.getByText("Help", { exact: true }).click();
  const help = await page.locator(".shortcut-help").boundingBox();
  expect(help).not.toBeNull();
  expect(help?.x).toBeGreaterThanOrEqual(0);
  expect((help?.x ?? 0) + (help?.width ?? 0)).toBeLessThanOrEqual(375);
});

test("transparent checker remains eight physical pixels across zoom and pan", async ({ page }) => {
  await ready(page, "alpha");
  for (const zoom of [16, 24, 32]) {
    await page.getByLabel("Zoom", { exact: true }).selectOption(String(zoom));
    await expect(page.getByTestId("sprite-canvas")).toHaveAttribute("data-zoom", String(zoom));
    await page.getByRole("button", { name: "Pan right", exact: true }).click();
    await page.mouse.move(5, 5);
    const before = await geometry(page);
    const screenshot = decodePng(await page.screenshot({ scale: "device" }));
    for (let y = 1; y < before.scale - 1; y++) {
      for (let x = 1; x < before.scale - 1; x++) {
        const localX = before.originX + x;
        const localY = before.originY + y;
        const expected =
          (Math.floor(localX / 8) + Math.floor(localY / 8)) % 2 === 0
            ? [60, 65, 74, 255]
            : [48, 52, 60, 255];
        const offset =
          ((Math.round(before.y * before.dpr) + localY) * screenshot.width +
            Math.round(before.x * before.dpr) +
            localX) *
          4;
        expect([...screenshot.data.subarray(offset, offset + 4)]).toEqual(expected);
      }
    }
  }
});

test("real touch pinch preserves centroid and cancellation permits another pan", async ({
  browser,
}) => {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 1101, height: 801 },
  });
  try {
    const page = await context.newPage();
    await ready(page);
    const g = await geometry(page);
    const x = Math.round(g.x + (g.originX + g.scale * 2) / g.dpr);
    const y = Math.round(g.y + (g.originY + g.scale * 2) / g.dpr);
    const cdp = await context.newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        { x: x - 20, y, id: 1 },
        { x: x + 20, y, id: 2 },
      ],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        { x: x - 40, y, id: 1 },
        { x: x + 40, y, id: 2 },
      ],
    });
    await expect(page.getByTestId("sprite-canvas")).toHaveAttribute("data-zoom", "32");
    await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    const pinched = await geometry(page);
    expect(
      Math.abs(pinched.originX + ((x - g.x) * g.dpr - g.originX) * 2 - (x - g.x) * g.dpr),
    ).toBeLessThanOrEqual(0.5);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y, id: 3 }],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + 25, y: y + 10, id: 3 }],
    });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(async () => (await geometry(page)).originX).toBe(pinched.originX + 25);
  } finally {
    await context.close();
  }
});

test("oversized viewport fails before allocation and recovers after resize", async ({ page }) => {
  await ready(page);
  await page.locator(".canvas-view").evaluate((element: HTMLElement) => {
    element.style.width = "5000px";
    element.style.height = "5000px";
  });
  await expect(page.getByRole("alert")).toBeVisible();
  await page.locator(".canvas-view").evaluate((element: HTMLElement) => {
    element.style.width = "100%";
    element.style.height = "100%";
  });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByTestId("sprite-canvas")).toBeVisible();
});

test("display-scale and viewport change keep integer cells and exact pointer mapping", async ({
  page,
  context,
}) => {
  await ready(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    // CDP alone changes DPR without emitting Chromium's resolution/resize events.
    // A real viewport change exercises the browser resize notification as well.
    width: 1103,
    height: 801,
    deviceScaleFactor: 1.5,
    mobile: false,
  });
  await expect(page.getByTestId("sprite-canvas")).toHaveAttribute("data-dpr", "1.5");
  const g = await geometry(page);
  expect(g.scale).toBe(24);
  expect(Math.abs(g.cssWidth * g.dpr - g.width)).toBeLessThan(0.025);
  await page.mouse.move(
    g.x + (g.originX + 2.5 * g.scale) / g.dpr,
    g.y + (g.originY + 2.5 * g.scale) / g.dpr,
  );
  await expect(page.getByTestId("pixel-x")).toHaveText("2");
  await expect(page.getByTestId("pixel-y")).toHaveText("2");
  await expect(page.getByTestId("pixel-color")).toHaveText("#008080ff");
});

test("guide and hover outlines occupy exact physical pixel edges", async ({ page }) => {
  await ready(page);
  await page.getByLabel("Guide grid", { exact: true }).check();
  for (const name of ["Guide spacing X", "Guide spacing Y"]) {
    const field = page.getByLabel(name, { exact: true });
    await field.fill("2");
    await field.press("Enter");
  }
  for (const name of ["Guide offset X", "Guide offset Y"]) {
    const field = page.getByLabel(name, { exact: true });
    await field.fill("1");
    await field.press("Enter");
  }
  await page.mouse.move(5, 5);
  const g = await geometry(page);
  const read = (image: ReturnType<typeof decodePng>, x: number, y: number) => {
    const offset = ((Math.round(g.y * g.dpr) + y) * image.width + Math.round(g.x * g.dpr) + x) * 4;
    return [...image.data.subarray(offset, offset + 4)];
  };
  const image = decodePng(await page.screenshot({ scale: "device" }));
  const x = g.originX + g.scale;
  const y = g.originY + Math.floor(g.scale / 2);
  expect(read(image, x, y)).toEqual([215, 164, 119, 255]);
  expect(read(image, x - 1, y)).toEqual([255, 0, 0, 255]);
  expect(read(image, x + 1, y)).toEqual([0, 255, 0, 255]);
  await page.mouse.move(
    g.x + (g.originX + g.scale * 1.5) / g.dpr,
    g.y + (g.originY + g.scale * 1.5) / g.dpr,
  );
  await expect(page.getByTestId("pixel-color")).toHaveText("#ff00ffff");
  const hover = decodePng(await page.screenshot({ scale: "device" }));
  expect(read(hover, x, g.originY + g.scale + 4)).toEqual([227, 230, 237, 255]);
  expect(read(hover, x + 1, g.originY + g.scale + 4)).toEqual([255, 0, 255, 255]);
});
