import { encodePng } from "@dottery/core/formats";
import { expect, type Page, test } from "@playwright/test";

const data = new Uint8ClampedArray(6 * 2 * 4);
for (let y = 0; y < 2; y++)
  for (let x = 0; x < 6; x++)
    if (x < 2 || x >= 4) data.set(x < 2 ? [255, 0, 0, 255] : [0, 255, 0, 255], (y * 6 + x) * 4);
const sheet = {
  name: "two-sprites.png",
  mimeType: "image/png",
  buffer: Buffer.from(encodePng({ width: 6, height: 2, data })),
};
async function open(page: Page) {
  await page.getByText("File", { exact: true }).click();
  await page.getByRole("button", { name: "Import sprite sheet", exact: true }).click();
  return page.getByRole("dialog", { name: "Import sprite sheet", exact: true });
}
async function pixel(page: Page) {
  return page.getByTestId("sprite-canvas").evaluate((canvas: HTMLCanvasElement) => {
    const scale = Number(canvas.dataset.pixelScale),
      context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas2D unavailable");
    return [
      ...context.getImageData(
        Number(canvas.dataset.originX) + Math.floor(0.5 * scale),
        Number(canvas.dataset.originY) + Math.floor(0.5 * scale),
        1,
        1,
      ).data,
    ];
  });
}

test("sheet grid preview appends exact frames with chosen duration and one undo", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
  const dialog = await open(page);
  await dialog.getByLabel("PNG file", { exact: true }).setInputFiles(sheet);
  await dialog.getByLabel("Cell width", { exact: true }).fill("2");
  await dialog.getByLabel("Cell height", { exact: true }).fill("2");
  await dialog.getByLabel("Duration (ms)", { exact: true }).fill("175");
  await expect(dialog.locator("output")).toContainText("3 slices");
  await expect(dialog.locator("canvas")).toBeVisible();
  await page.screenshot({ path: "test-results/p14-import-desktop.png" });
  await dialog.getByRole("button", { name: "Import frames", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Current frame", { exact: true })).toContainText("/ 4");
  await expect(page.getByLabel("Current frame", { exact: true })).toContainText("175 ms");
  await expect.poll(() => pixel(page)).toEqual([255, 0, 0, 255]);
  await page.getByRole("button", { name: /^Select frame 4 / }).click();
  await expect.poll(() => pixel(page)).toEqual([0, 255, 0, 255]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByLabel("Current frame", { exact: true })).toContainText("/ 1");
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});

test("auto detected separate sprites remain editable and undo atomically", async ({ page }) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
  const dialog = await open(page);
  await dialog.getByLabel("PNG file", { exact: true }).setInputFiles(sheet);
  await dialog.getByRole("combobox", { name: "Slice mode", exact: true }).selectOption("auto");
  await dialog.getByRole("combobox", { name: "Import as", exact: true }).selectOption("sprites");
  await expect(dialog.locator("output")).toContainText("2 slices");
  await dialog.getByRole("button", { name: "Import sprites", exact: true }).click();
  await expect(page.getByLabel("Active sprite", { exact: true }).locator("option")).toHaveCount(3);
  await expect(page.locator(".document-meta")).toHaveText("2 × 2 px");
  await expect(page.getByRole("button", { name: "Pencil", exact: true })).toBeEnabled();
  const ids = await page
    .getByLabel("Active sprite", { exact: true })
    .locator("option")
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  await page.getByLabel("Active sprite", { exact: true }).selectOption(ids[2] as string);
  await expect(page.getByRole("button", { name: "Pencil", exact: true })).toBeEnabled();
  await expect.poll(() => pixel(page)).toEqual([0, 255, 0, 255]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByLabel("Active sprite", { exact: true })).toHaveCount(0);
  await expect(page.locator(".document-meta")).toHaveText("16 × 16 px");
});

test("invalid files, slice settings and cancel leave history unchanged and restore focus", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  const dialog = await open(page);
  await dialog
    .getByLabel("PNG file", { exact: true })
    .setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("broken") });
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Import frames", exact: true })).toBeDisabled();
  await dialog.getByLabel("PNG file", { exact: true }).setInputFiles(sheet);
  await dialog.getByRole("combobox", { name: "Slice mode", exact: true }).selectOption("rows-cols");
  await dialog.getByLabel("Columns", { exact: true }).fill("4");
  await expect(dialog.getByRole("button", { name: "Import frames", exact: true })).toBeDisabled();
  await dialog.getByLabel("Columns", { exact: true }).fill("3");
  await expect(dialog.locator("output")).toContainText("3 slices");
  await expect(dialog.getByRole("button", { name: "Import frames", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  await expect(page.locator(".application-menu details").first().locator("summary")).toBeFocused();
});

test("import dialog fits 375px and pauses animation before capturing its target", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByRole("button", { name: "New empty frame", exact: true }).click();
  await page.getByRole("button", { name: "Play animation", exact: true }).click();
  const dialog = await open(page);
  await expect(page.getByRole("button", { name: "Play animation", exact: true })).toBeAttached();
  await page.setViewportSize({ width: 375, height: 801 });
  await dialog.getByLabel("PNG file", { exact: true }).setInputFiles(sheet);
  await dialog.getByRole("combobox", { name: "Slice mode", exact: true }).selectOption("auto");
  const bounds = await dialog.boundingBox();
  if (!bounds) throw new Error("Missing dialog");
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(375);
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: "test-results/p14-import-narrow.png" });
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
});
