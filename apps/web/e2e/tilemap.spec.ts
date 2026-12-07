import { expect, type Page, test } from "@playwright/test";

async function point(page: Page, x: number, y: number) {
  return page.getByTestId("sprite-canvas").evaluate(
    (canvas: HTMLCanvasElement, p) => {
      const rect = canvas.getBoundingClientRect(),
        dpr = Number(canvas.dataset.dpr),
        scale = Number(canvas.dataset.pixelScale);
      return {
        x: rect.x + (Number(canvas.dataset.originX) + (p.x + 0.5) * scale) / dpr,
        y: rect.y + (Number(canvas.dataset.originY) + (p.y + 0.5) * scale) / dpr,
      };
    },
    { x, y },
  );
}
async function pixel(page: Page, x: number, y: number) {
  return page.getByTestId("sprite-canvas").evaluate(
    (canvas: HTMLCanvasElement, p) => {
      const scale = Number(canvas.dataset.pixelScale);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas2D unavailable");
      return [
        ...context.getImageData(
          Number(canvas.dataset.originX) + Math.floor((p.x + 0.5) * scale),
          Number(canvas.dataset.originY) + Math.floor((p.y + 0.5) * scale),
          1,
          1,
        ).data,
      ];
    },
    { x, y },
  );
}
async function number(page: Page, name: string, value: number) {
  const input = page.getByRole("textbox", { name, exact: true });
  await input.fill(String(value));
  await input.press("Enter");
}
async function blank(page: Page) {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
  await number(page, "Tile width", 2);
  await number(page, "Tile height", 2);
  await page.getByRole("button", { name: "New blank tilemap", exact: true }).click();
}

test("tile drag preview, shared pixel edits, transforms and history are exact", async ({
  page,
}) => {
  await blank(page);
  await page.getByRole("button", { name: "Paint tile pixel", exact: true }).click();
  await page.getByRole("button", { name: "Use tile stamp", exact: true }).click();
  const a = await point(page, 0, 0),
    b = await point(page, 10, 0);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y);
  await expect.poll(() => pixel(page, 4, 0)).toEqual([54, 90, 90, 255]);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.mouse.move(3, 3);
  await expect.poll(() => pixel(page, 4, 0)).not.toEqual([54, 90, 90, 255]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y);
  await page.mouse.up();
  await page.mouse.move(3, 3);
  for (const x of [0, 2, 4, 6, 8, 10])
    await expect.poll(() => pixel(page, x, 0)).toEqual([54, 90, 90, 255]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => pixel(page, 4, 0)).not.toEqual([54, 90, 90, 255]);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await page.getByLabel("Color hex", { exact: true }).fill("#ff0000ff");
  await page.getByLabel("Color hex", { exact: true }).press("Enter");
  await page.getByRole("button", { name: "Paint tile pixel", exact: true }).click();
  for (const x of [0, 4, 10]) await expect.poll(() => pixel(page, x, 0)).toEqual([255, 0, 0, 255]);
  await page.getByLabel("Flip horizontal", { exact: true }).check();
  await number(page, "Cell column", 0);
  await number(page, "Cell row", 1);
  await page.getByRole("button", { name: "Stamp cell", exact: true }).click();
  await expect.poll(() => pixel(page, 1, 2)).toEqual([255, 0, 0, 255]);
  await expect(page.locator(".drawing-error")).toHaveCount(0);
});

test("drawn tiles deduplicate, edits respect locks and exports contain real bytes", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  const a = await point(page, 0, 0),
    b = await point(page, 2, 0);
  await page.mouse.click(a.x, a.y);
  await page.mouse.click(b.x, b.y);
  await number(page, "Tile width", 2);
  await number(page, "Tile height", 2);
  await page.getByRole("button", { name: "Tiles from image", exact: true }).click();
  await expect(page.getByRole("region", { name: "Tileset tools" })).toContainText("2 tiles");
  await page.getByRole("button", { name: "Lock Tilemap", exact: true }).click();
  await page.getByRole("button", { name: "Paint tile pixel", exact: true }).click();
  await expect(page.locator(".drawing-error")).toContainText(/locked/i);
  for (const [name, extension] of [
    ["Tileset PNG", "png"],
    ["Tilemap JSON", "json"],
    ["Tilemap CSV", "csv"],
    ["Tiled JSON", "tmj"],
  ] as const) {
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name, exact: true }).click();
    const file = await pending;
    expect(file.suggestedFilename()).toMatch(new RegExp(`\\.${extension}$`));
    let length = 0;
    for await (const chunk of await file.createReadStream()) length += chunk.length;
    expect(length).toBeGreaterThan(10);
  }
});

test("tileset tools fit narrow panels and removed targets do not draw elsewhere", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 801 });
  await page.goto("/?fixture=drawing&zoom=8");
  await page.getByRole("button", { name: "View panels", exact: true }).click();
  await page.getByRole("button", { name: "New blank tilemap", exact: true }).click();
  const panel = page.getByRole("region", { name: "Tileset tools" });
  await expect(panel).toBeVisible();
  const bounds = await panel.boundingBox();
  if (!bounds) throw new Error("Tileset panel is missing");
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("button", { name: "Tile stamp", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Pencil", exact: true })).toBeDisabled();
});
