import { expect, type Page, test } from "@playwright/test";

async function pixelPosition(page: Page, x: number, y: number) {
  return page.getByTestId("sprite-canvas").evaluate(
    (canvas: HTMLCanvasElement, p) => {
      const r = canvas.getBoundingClientRect(),
        scale = Number(canvas.dataset.pixelScale),
        dpr = Number(canvas.dataset.dpr);
      return {
        x: r.x + (Number(canvas.dataset.originX) + (p.x + 0.5) * scale) / dpr,
        y: r.y + (Number(canvas.dataset.originY) + (p.y + 0.5) * scale) / dpr,
      };
    },
    { x, y },
  );
}
async function displayedPixel(page: Page, x: number, y: number) {
  return page.getByTestId("sprite-canvas").evaluate(
    (canvas: HTMLCanvasElement, p) => {
      const scale = Number(canvas.dataset.pixelScale);
      return [
        ...(canvas
          .getContext("2d")
          ?.getImageData(
            Number(canvas.dataset.originX) + Math.floor((p.x + 0.5) * scale),
            Number(canvas.dataset.originY) + Math.floor((p.y + 0.5) * scale),
            1,
            1,
          ).data ?? []),
      ];
    },
    { x, y },
  );
}

test("indexed palette edits recolor every use and reordering preserves displayed colors", async ({
  page,
}) => {
  await page.goto("/?fixture=indexed&zoom=16");
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  for (const n of [2, 4]) {
    const p = await pixelPosition(page, n, n);
    await page.mouse.click(p.x, p.y);
  }
  await page.getByRole("button", { name: /^Palette color 1:/ }).click();
  await page.getByLabel("Palette entry hex", { exact: true }).fill("#0000ffff");
  await page.getByLabel("Palette entry hex", { exact: true }).press("Enter");
  for (const n of [2, 4])
    await expect.poll(() => displayedPixel(page, n, n)).toEqual([0, 0, 255, 255]);
  await page.getByRole("button", { name: "Move palette color later", exact: true }).click();
  for (const n of [2, 4])
    await expect.poll(() => displayedPixel(page, n, n)).toEqual([0, 0, 255, 255]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  for (const n of [2, 4])
    await expect.poll(() => displayedPixel(page, n, n)).toEqual([54, 90, 90, 255]);
});

test("palette import and color mode conversion each undo in one step", async ({ page }) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByLabel("Import palette", { exact: true }).setInputFiles({
    name: "colors.hex",
    mimeType: "text/plain",
    buffer: Buffer.from("#00000000\n#ff0000ff\n#00ff00ff\n"),
  });
  await expect(page.getByRole("button", { name: /^Palette color 1:/ })).toHaveAttribute(
    "aria-label",
    "Palette color 1: #ff0000ff",
  );
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  await page.getByLabel("Palette color mode", { exact: true }).selectOption("indexed");
  await expect(page.getByLabel("Sprite color mode", { exact: true })).toHaveValue("indexed");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByLabel("Sprite color mode", { exact: true })).toHaveValue("rgba");
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});

test("layer opacity drafts commit once and a locked indexed layer rejects recoloring", async ({
  page,
}) => {
  await page.goto("/?fixture=indexed&zoom=16");
  await page.getByLabel("Layer opacity", { exact: true }).fill("127");
  await page.getByLabel("Layer opacity", { exact: true }).press("Tab");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByLabel("Layer opacity", { exact: true })).toHaveValue("255");
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  const point = await pixelPosition(page, 2, 2);
  await page.mouse.click(point.x, point.y);
  await page.getByRole("button", { name: "Lock Artwork", exact: true }).click();
  await page.getByRole("button", { name: /^Palette color 1:/ }).click();
  await page.getByLabel("Palette entry hex", { exact: true }).fill("#0000ffff");
  await page.getByLabel("Palette entry hex", { exact: true }).press("Enter");
  await expect(page.locator(".drawing-error")).toContainText("locked");
  await expect.poll(() => displayedPixel(page, 2, 2)).toEqual([54, 90, 90, 255]);
});

for (const format of ["hex", "gpl", "pal", "png", "json"])
  test(`native ${format} palette download contains bytes`, async ({ page }) => {
    await page.goto("/?fixture=drawing&zoom=16");
    await page.getByLabel("Palette format", { exact: true }).selectOption(format);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export palette", exact: true }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(new RegExp(`\\.${format}$`));
    const stream = await file.createReadStream();
    let length = 0;
    for await (const part of stream) length += part.length;
    expect(length).toBeGreaterThan(10);
  });

test("sprite properties and size commit through undo and redo", async ({ page }) => {
  await page.goto("/?fixture=drawing&zoom=16");
  const name = page.getByRole("textbox", { name: "Sprite name", exact: true });
  await name.fill("Panel study");
  await name.press("Enter");
  await expect(page.locator(".document-tab")).toContainText("Panel study");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(name).not.toHaveValue("Panel study");
  await page.getByLabel("Sprite width", { exact: true }).fill("20");
  await page.getByRole("button", { name: "Resize canvas", exact: true }).click();
  await expect(page.locator(".document-meta")).toHaveText("20 × 16 px");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".document-meta")).toHaveText("16 × 16 px");
});

test("scrolling to inspector controls keeps the editor chrome in the viewport", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page
    .getByLabel("Sprite name", { exact: true })
    .evaluate((element) => element.scrollIntoView());
  expect(
    await page.locator(".menu-bar").evaluate((element) => element.getBoundingClientRect().top),
  ).toBe(0);
});

test("layers select groups without enabling drawing and newly added layers are editable", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByRole("button", { name: "Add group", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pencil", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Add image layer", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pencil", exact: true })).toBeEnabled();
  await expect(page.getByLabel("Parent group", { exact: true })).not.toHaveValue("");
  await expect(page.locator(".drawing-error")).toHaveCount(0);
  await page.getByRole("button", { name: "Rename layer", exact: true }).click();
  await page.getByLabel("Layer name", { exact: true }).fill("Highlights");
  await page.getByRole("button", { name: "Save name", exact: true }).click();
  await expect(page.getByRole("button", { name: "Select Highlights", exact: true })).toBeVisible();
});

test("color channels, recent choices and ramp use the integrated panels", async ({ page }) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByLabel("Color hex", { exact: true }).fill("#ff0000ff");
  await page.getByLabel("Color hex", { exact: true }).press("Enter");
  await expect(page.getByLabel("Primary color", { exact: true })).toHaveValue("#ff0000ff");
  await expect(
    page.getByRole("button", { name: "Use recent color #ff0000ff", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add ramp to palette", exact: true }).click();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});

test("undoing an active layer addition requires explicit selection before drawing", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByRole("button", { name: "Add image layer", exact: true }).click();
  await page.getByRole("button", { name: "Duplicate layer", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pencil", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Select Artwork", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pencil", exact: true })).toBeEnabled();
  await expect(page.locator(".drawing-error")).toHaveCount(0);
});

test("indexed palette editing and undo keep drawing colors valid", async ({ page }) => {
  await page.goto("/?fixture=indexed&zoom=16");
  await page.getByRole("button", { name: /^Palette color 1:/ }).click();
  await page.getByLabel("Palette entry hex", { exact: true }).fill("#0000ffff");
  await page.getByLabel("Palette entry hex", { exact: true }).press("Enter");
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  const point = await pixelPosition(page, 2, 2);
  await page.mouse.click(point.x, point.y);
  await expect(page.locator(".drawing-error")).toHaveCount(0);
  await page.mouse.move(3, 3);
  await expect.poll(() => displayedPixel(page, 2, 2)).toEqual([0, 0, 255, 255]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.mouse.click(point.x, point.y);
  await page.mouse.move(3, 3);
  await expect(page.locator(".drawing-error")).toHaveCount(0);
  await expect.poll(() => displayedPixel(page, 2, 2)).toEqual([54, 90, 90, 255]);
});

test("Fit content resets a native panel resize", async ({ page }) => {
  await page.goto("/?fixture=drawing&zoom=16");
  const content = page.locator("[data-panel=layers] .dock-panel-content");
  await content.scrollIntoViewIfNeeded();
  // Native CSS resize writes the element's inline height outside React.
  await content.evaluate((element: HTMLElement) => {
    element.style.height = "600px";
  });
  await page.getByLabel("Resize Layers panel", { exact: true }).click();
  await page
    .locator("[data-panel=layers]")
    .getByRole("button", { name: "Fit content", exact: true })
    .click();
  await expect(content).not.toHaveCSS("height", "600px");
});

test("dock side, panel order and width work with keyboard controls at narrow sizes", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByLabel("Dock side", { exact: true }).selectOption("left");
  await expect(page.locator(".editor-shell")).toHaveAttribute("data-dock", "left");
  await page.getByRole("button", { name: "Move Color panel up", exact: true }).click();
  await page.getByLabel("Inspector width", { exact: true }).fill("300");
  await expect(page.locator("#view-inspector")).toHaveCSS("width", "300px");
  await page.setViewportSize({ width: 375, height: 740 });
  await page.getByRole("button", { name: "View panels", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Sprite name", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath("p12-narrow.png") });
});
