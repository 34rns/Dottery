import { createRgbaBuffer } from "@dottery/core";
import { ellipse, gradientFill, line, type Point, rectangle } from "@dottery/core/raster";
import { expect, type Page, test } from "@playwright/test";

const PRIMARY = { r: 54, g: 90, b: 90, a: 255 };
const SECONDARY = { r: 207, g: 134, b: 68, a: 255 };
type Modifier = "Shift" | "Control";

async function ready(page: Page, fixture = "drawing") {
  await page.goto(`/?fixture=${fixture}&zoom=16`);
  await expect(page.getByTestId("sprite-canvas")).toHaveAttribute("data-zoom", "16");
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
}

async function location(page: Page, point: Point) {
  return page.getByTestId("sprite-canvas").evaluate((canvas: HTMLCanvasElement, point) => {
    const rect = canvas.getBoundingClientRect();
    const dpr = Number(canvas.dataset.dpr);
    const scale = Number(canvas.dataset.pixelScale);
    return {
      x: rect.x + (Number(canvas.dataset.originX) + (point.x + 0.5) * scale) / dpr,
      y: rect.y + (Number(canvas.dataset.originY) + (point.y + 0.5) * scale) / dpr,
    };
  }, point);
}

async function drag(
  page: Page,
  name: string,
  from: Point,
  to: Point,
  modifiers: Modifier[] = [],
  button: "left" | "right" = "left",
) {
  await page.getByRole("button", { name, exact: true }).click();
  const a = await location(page, from),
    b = await location(page, to);
  for (const modifier of modifiers) await page.keyboard.down(modifier);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down({ button });
  await page.mouse.move(b.x, b.y, { steps: 1 });
  await page.mouse.up({ button });
  for (const modifier of [...modifiers].reverse()) await page.keyboard.up(modifier);
  await page.mouse.move(3, 3);
}

async function displayed(page: Page): Promise<string> {
  return page.getByTestId("sprite-canvas").evaluate(async (canvas: HTMLCanvasElement) => {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas2D unavailable");
    const scale = Number(canvas.dataset.pixelScale),
      ox = Number(canvas.dataset.originX),
      oy = Number(canvas.dataset.originY);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    return Array.from({ length: 16 }, (_, y) =>
      Array.from({ length: 16 }, (_, x) => {
        const px = ox + Math.floor((x + 0.5) * scale),
          py = oy + Math.floor((y + 0.5) * scale);
        const i = (py * canvas.width + px) * 4;
        const rgb = `${data[i]},${data[i + 1]},${data[i + 2]}`;
        if (rgb === "54,90,90") return "#";
        if (rgb === "207,134,68") return "+";
        if (rgb === "48,52,60" || rgb === "60,65,74") return ".";
        return "?";
      }).join(""),
    ).join("\n");
  });
}

function golden(paint: (buffer: ReturnType<typeof createRgbaBuffer>) => void): string {
  const buffer = createRgbaBuffer(16, 16);
  paint(buffer);
  return Array.from({ length: 16 }, (_, y) =>
    Array.from({ length: 16 }, (_, x) => {
      const i = (y * 16 + x) * 4;
      return buffer.data[i + 3] === 0 ? "." : buffer.data[i] === PRIMARY.r ? "#" : "+";
    }).join(""),
  ).join("\n");
}
const EMPTY = Array(16).fill("................").join("\n");

test("fast diagonal has every pixel, one undo step and stable camera", async ({ page }) => {
  await ready(page);
  const origin = await location(page, { x: 0, y: 0 });
  await drag(page, "Pencil", { x: 1, y: 1 }, { x: 14, y: 14 });
  const expected = Array.from({ length: 16 }, (_, y) =>
    Array.from({ length: 16 }, (_, x) => (x === y && x >= 1 && x <= 14 ? "#" : ".")).join(""),
  ).join("\n");
  await expect.poll(() => displayed(page)).toBe(expected);
  expect(await location(page, { x: 0, y: 0 })).toEqual(origin);
  await page.getByTestId("sprite-canvas").focus();
  await page.keyboard.press("Control+z");
  await page.mouse.move(3, 3);
  await expect.poll(() => displayed(page)).toBe(EMPTY);
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(() => displayed(page)).toBe(expected);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+y");
  await expect.poll(() => displayed(page)).toBe(expected);
});

for (const name of ["Line", "Rectangle", "Ellipse"] as const) {
  for (const reverse of [false, true]) {
    test(`${name} ${reverse ? "reverse" : "forward"} matches core golden`, async ({ page }) => {
      await ready(page);
      const from = reverse ? { x: 12, y: 10 } : { x: 2, y: 3 };
      const to = reverse ? { x: 2, y: 3 } : { x: 12, y: 10 };
      await drag(page, name, from, to);
      const expected = golden((buffer) => {
        if (name === "Line") line(buffer, from, to, PRIMARY);
        else
          (name === "Rectangle" ? rectangle : ellipse)(
            buffer,
            { x: 2, y: 3, width: 11, height: 8 },
            PRIMARY,
          );
      });
      await expect.poll(() => displayed(page)).toBe(expected);
    });
  }
}

test("shape modifiers constrain inclusive squares and centered circles", async ({ page }) => {
  await ready(page);
  await drag(page, "Rectangle", { x: 4, y: 4 }, { x: 9, y: 6 }, ["Shift"]);
  await expect
    .poll(() => displayed(page))
    .toBe(golden((buffer) => rectangle(buffer, { x: 4, y: 4, width: 6, height: 6 }, PRIMARY)));
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByLabel("Filled shapes", { exact: true }).check();
  await drag(page, "Ellipse", { x: 8, y: 8 }, { x: 11, y: 10 }, ["Shift", "Control"]);
  await expect
    .poll(() => displayed(page))
    .toBe(
      golden((buffer) =>
        ellipse(buffer, { x: 5, y: 5, width: 7, height: 7 }, PRIMARY, { filled: true }),
      ),
    );
});

test("preview is visible before commit while hover reads original bytes and Escape cancels", async ({
  page,
}) => {
  await ready(page);
  await page.getByRole("button", { name: "Line", exact: true }).click();
  const a = await location(page, { x: 2, y: 2 }),
    b = await location(page, { x: 10, y: 10 });
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y);
  await expect(page.getByTestId("pixel-color")).toHaveText("#00000000");
  // Hover occupies the endpoint only; an interior preview pixel proves the detached overlay.
  await expect.poll(async () => (await displayed(page)).split("\n")[5]?.[5]).toBe("#");
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.mouse.move(3, 3);
  await expect.poll(() => displayed(page)).toBe(EMPTY);
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});

test("Escape cancels a centered shape while Control remains held", async ({ page }) => {
  await ready(page);
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  const a = await location(page, { x: 7, y: 7 }),
    b = await location(page, { x: 11, y: 10 });
  await page.keyboard.down("Control");
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.keyboard.up("Control");
  await page.mouse.move(3, 3);
  await expect.poll(() => displayed(page)).toBe(EMPTY);
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});

test("right button paints secondary, alt-click picks and erase/fill/gradient use core output", async ({
  page,
}) => {
  await ready(page);
  await drag(page, "Pencil", { x: 3, y: 3 }, { x: 3, y: 3 }, [], "right");
  await page.getByRole("button", { name: "Pan", exact: true }).click();
  const cell = await location(page, { x: 3, y: 3 });
  await page.keyboard.down("Alt");
  await page.mouse.click(cell.x, cell.y);
  await page.keyboard.up("Alt");
  await expect(page.getByLabel("Primary color", { exact: true })).toHaveValue("#cf8644ff");
  await drag(page, "Eraser", { x: 3, y: 3 }, { x: 3, y: 3 });
  await expect.poll(() => displayed(page)).toBe(EMPTY);
  await drag(page, "Fill", { x: 4, y: 4 }, { x: 4, y: 4 });
  await expect.poll(() => displayed(page)).toBe(Array(16).fill("++++++++++++++++").join("\n"));
  const primary = page.getByLabel("Primary color", { exact: true });
  await primary.fill("#365a5aff");
  await primary.press("Enter");
  await drag(page, "Gradient", { x: 0, y: 0 }, { x: 15, y: 0 });
  await expect
    .poll(() => displayed(page))
    .toBe(
      golden((buffer) =>
        gradientFill(
          buffer,
          { x: 0, y: 0, width: 16, height: 16 },
          { x: 0, y: 0 },
          { x: 15, y: 0 },
          PRIMARY,
          SECONDARY,
        ),
      ),
    );
});

test("brush controls validate values and form undo does not undo artwork", async ({ page }) => {
  await ready(page);
  const size = page.getByLabel("Brush size", { exact: true });
  await size.fill("1.5");
  await size.press("Enter");
  await expect(size).toHaveAttribute("aria-invalid", "true");
  await size.fill("3");
  await size.press("Enter");
  await page.getByLabel("Brush shape", { exact: true }).selectOption("circle");
  await drag(page, "Pencil", { x: 4, y: 4 }, { x: 11, y: 8 });
  const expected = golden((buffer) =>
    line(buffer, { x: 4, y: 4 }, { x: 11, y: 8 }, PRIMARY, { brush: { kind: "circle", size: 3 } }),
  );
  await expect.poll(() => displayed(page)).toBe(expected);
  await size.focus();
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();
});

for (const fixture of ["named", "indexed"]) {
  test(`${fixture} palette colors draw initially and after choosing a named swatch`, async ({
    page,
  }) => {
    await ready(page, fixture);
    await drag(page, "Pencil", { x: 1, y: 1 }, { x: 3, y: 3 });
    await expect
      .poll(() => displayed(page))
      .toBe(golden((buffer) => line(buffer, { x: 1, y: 1 }, { x: 3, y: 3 }, PRIMARY)));
    await page.getByRole("button", { name: "Use color 2: #cf8644ff", exact: true }).click();
    await drag(page, "Line", { x: 2, y: 10 }, { x: 12, y: 10 });
    await expect
      .poll(() => displayed(page))
      .toBe(
        golden((buffer) => {
          line(buffer, { x: 1, y: 1 }, { x: 3, y: 3 }, PRIMARY);
          line(buffer, { x: 2, y: 10 }, { x: 12, y: 10 }, SECONDARY);
        }),
      );
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
}

for (const tool of ["Line", "Pencil"]) {
  test(`a real pressure-sensitive ${tool} release retains the preview width`, async ({ page }) => {
    await ready(page);
    const size = page.getByLabel("Brush size", { exact: true });
    await size.fill("5");
    await size.press("Enter");
    await page.getByLabel("Pressure size", { exact: true }).check();
    await page.getByRole("button", { name: tool, exact: true }).click();
    if (tool === "Pencil") await page.keyboard.down("Shift");
    const a = await location(page, { x: 4, y: 8 }),
      b = await location(page, { x: 11, y: 8 });
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y);
    const expected = golden((buffer) =>
      line(buffer, { x: 4, y: 8 }, { x: 11, y: 8 }, PRIMARY, {
        brush: { kind: "square", size: 3 },
      }),
    );
    await expect
      .poll(async () => (await displayed(page)).split("\n")[7]?.slice(4, 10))
      .toBe("######");
    await page.mouse.up();
    if (tool === "Pencil") await page.keyboard.up("Shift");
    await page.mouse.move(3, 3);
    await expect.poll(() => displayed(page)).toBe(expected);
  });
}

test("coalesced samples preserve a bent stroke and cancellation is atomic", async ({ page }) => {
  await ready(page);
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  await page.getByTestId("sprite-canvas").evaluate((canvas: HTMLCanvasElement) => {
    const box = canvas.getBoundingClientRect(),
      dpr = Number(canvas.dataset.dpr),
      scale = Number(canvas.dataset.pixelScale);
    const sample = (type: string, x: number, y: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 41,
        pointerType: "pen",
        button: 0,
        buttons: type === "pointerup" ? 0 : 1,
        pressure: 0.5,
        clientX: box.x + (Number(canvas.dataset.originX) + (x + 0.5) * scale) / dpr,
        clientY: box.y + (Number(canvas.dataset.originY) + (y + 0.5) * scale) / dpr,
      });
    canvas.dispatchEvent(sample("pointerdown", 2, 2));
    const move = sample("pointermove", 10, 10);
    Object.defineProperty(move, "getCoalescedEvents", {
      value: () => [sample("pointermove", 10, 2), move],
    });
    canvas.dispatchEvent(move);
    canvas.dispatchEvent(sample("pointerup", 10, 10));
  });
  await page.mouse.move(3, 3);
  const expected = golden((buffer) => {
    line(buffer, { x: 2, y: 2 }, { x: 10, y: 2 }, PRIMARY);
    line(buffer, { x: 10, y: 2 }, { x: 10, y: 10 }, PRIMARY);
  });
  await expect.poll(() => displayed(page)).toBe(expected);
  const a = await location(page, { x: 5, y: 12 }),
    b = await location(page, { x: 12, y: 12 });
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.mouse.up();
  await page.mouse.move(3, 3);
  await expect.poll(() => displayed(page)).toBe(expected);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => displayed(page)).toBe(EMPTY);
});

test("pixel-perfect removes the orthogonal corner before committing", async ({ page }) => {
  await ready(page);
  await page.getByLabel("Pixel-perfect", { exact: true }).check();
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  const a = await location(page, { x: 2, y: 2 }),
    b = await location(page, { x: 3, y: 2 }),
    c = await location(page, { x: 3, y: 3 });
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y);
  await page.mouse.move(c.x, c.y);
  await page.mouse.up();
  await page.mouse.move(3, 3);
  await expect
    .poll(() => displayed(page))
    .toBe(golden((buffer) => line(buffer, { x: 2, y: 2 }, { x: 3, y: 3 }, PRIMARY)));
});

test("Shift pencil keeps a single straight line as the pointer changes direction", async ({
  page,
}) => {
  await ready(page);
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  const a = await location(page, { x: 2, y: 2 }),
    b = await location(page, { x: 10, y: 2 }),
    c = await location(page, { x: 10, y: 10 });
  await page.keyboard.down("Shift");
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y);
  await page.mouse.move(c.x, c.y);
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await page.mouse.move(3, 3);
  await expect
    .poll(() => displayed(page))
    .toBe(golden((buffer) => line(buffer, { x: 2, y: 2 }, { x: 10, y: 10 }, PRIMARY)));
});

test("pressure changes only integer brush size after explicit opt-in", async ({ page }) => {
  await ready(page);
  await page.getByLabel("Brush size", { exact: true }).fill("5");
  await page.getByLabel("Brush size", { exact: true }).press("Enter");
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  const dot = async () =>
    page.getByTestId("sprite-canvas").evaluate((canvas: HTMLCanvasElement) => {
      const box = canvas.getBoundingClientRect(),
        dpr = Number(canvas.dataset.dpr),
        scale = Number(canvas.dataset.pixelScale);
      for (const type of ["pointerdown", "pointerup"])
        canvas.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 73,
            pointerType: "pen",
            button: 0,
            pressure: 0.4,
            clientX: box.x + (Number(canvas.dataset.originX) + 8.5 * scale) / dpr,
            clientY: box.y + (Number(canvas.dataset.originY) + 8.5 * scale) / dpr,
          }),
        );
    });
  await dot();
  await page.mouse.move(3, 3);
  await expect
    .poll(() => displayed(page))
    .toBe(
      golden((buffer) =>
        line(buffer, { x: 8, y: 8 }, { x: 8, y: 8 }, PRIMARY, {
          brush: { kind: "square", size: 5 },
        }),
      ),
    );
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByLabel("Pressure size", { exact: true }).check();
  await dot();
  await expect
    .poll(() => displayed(page))
    .toBe(
      golden((buffer) =>
        line(buffer, { x: 8, y: 8 }, { x: 8, y: 8 }, PRIMARY, {
          brush: { kind: "square", size: 3 },
        }),
      ),
    );
});

test("fractional display scaling keeps drawing aligned to exact sprite cells", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 1101, height: 801 },
    deviceScaleFactor: 1.75,
  });
  try {
    const page = await context.newPage();
    await ready(page);
    await drag(page, "Line", { x: 1, y: 13 }, { x: 14, y: 2 });
    await expect
      .poll(() => displayed(page))
      .toBe(golden((buffer) => line(buffer, { x: 1, y: 13 }, { x: 14, y: 2 }, PRIMARY)));
  } finally {
    await context.close();
  }
});

test("desktop and narrow drawing controls remain visible without page overflow", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Pencil", exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("desktop.png") });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.getByRole("button", { name: "View panels", exact: true }).click();
  await expect(page.getByLabel("Primary color", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("narrow.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    await page.getByRole("button", { name: "Redo", exact: true }).evaluate((node) => {
      const box = node.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth;
    }),
  ).toBe(true);
  expect(errors).toEqual([]);
});
