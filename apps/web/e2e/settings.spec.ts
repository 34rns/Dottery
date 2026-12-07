import { expect, type Page, test } from "@playwright/test";

async function openSettings(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  return page.getByRole("dialog", { name: "Settings", exact: true });
}

test("saved preferences repaint exact canvas colors, survive reload and drive new-sprite defaults", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
  await page.getByRole("button", { name: "Settings", exact: true }).focus();
  const dialog = await openSettings(page);
  await dialog.getByLabel("Dark checker color", { exact: true }).fill("#112233");
  await dialog.getByLabel("Light checker color", { exact: true }).fill("#445566");
  await dialog.getByLabel("Default width", { exact: true }).fill("7");
  await dialog.getByLabel("Default height", { exact: true }).fill("5");
  await dialog
    .getByRole("combobox", { name: "Default color mode", exact: true })
    .selectOption("indexed");
  await dialog.getByRole("combobox", { name: "Theme", exact: true }).selectOption("light");
  await dialog.getByLabel("Undo shortcut", { exact: true }).fill("Ctrl+B");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".editor-shell")).toHaveAttribute("data-theme", "light");
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  const readPixel = () =>
    page.getByTestId("sprite-canvas").evaluate((canvas: HTMLCanvasElement) => {
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No canvas context");
      return [
        ...context.getImageData(
          Number(canvas.dataset.originX) + 2,
          Number(canvas.dataset.originY) + 2,
          1,
          1,
        ).data,
      ];
    });
  await expect.poll(readPixel).toContain(255);
  expect([
    [17, 34, 51, 255],
    [68, 85, 102, 255],
  ]).toContainEqual(await readPixel());
  await page.reload();
  await expect(page.locator(".editor-shell")).toHaveAttribute("data-theme", "light");
  await page.getByText("File", { exact: true }).click();
  await page.getByRole("button", { name: "New sprite", exact: true }).click();
  const create = page.getByRole("dialog", { name: "New sprite", exact: true });
  await expect(create.getByLabel("Width", { exact: true })).toHaveValue("7");
  await expect(create.getByLabel("Height", { exact: true })).toHaveValue("5");
  await expect(create.getByRole("combobox", { name: "Color mode", exact: true })).toHaveValue(
    "indexed",
  );
  await create.getByRole("button", { name: "Create sprite", exact: true }).click();
  await expect(page.locator(".document-meta")).toHaveText("7 × 5 px");
  const canvas = page.getByTestId("sprite-canvas");
  await canvas.focus();
  await page.keyboard.press("Control+z");
  await expect(page.locator(".document-meta")).toHaveText("7 × 5 px");
  await page.keyboard.press("Control+b");
  await expect(page.locator(".document-meta")).toHaveText("16 × 16 px");
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});

test("settings Cancel, storage failure, reserved shortcuts and invalid input preserve current preferences", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing");
  await page.getByRole("button", { name: "Settings", exact: true }).focus();
  let dialog = await openSettings(page);
  await dialog.getByRole("combobox", { name: "Theme", exact: true }).selectOption("light");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator(".editor-shell")).toHaveAttribute("data-theme", "dark");
  dialog = await openSettings(page);
  await dialog.getByLabel("Undo shortcut", { exact: true }).fill("Ctrl+R");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("reserved");
  await dialog.getByLabel("Undo shortcut", { exact: true }).fill("Ctrl+Z");
  await dialog.getByLabel("Default width", { exact: true }).fill("1.5");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("integer");
  await dialog.getByLabel("Default width", { exact: true }).fill("32");
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error("Storage denied");
    };
  });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Storage denied");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeFocused();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});

test("settings and New sprite fit 375px with keyboard focus and system theme", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 801 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/?fixture=drawing");
  await page.getByRole("button", { name: "Settings", exact: true }).focus();
  const dialog = await openSettings(page);
  await dialog.getByRole("combobox", { name: "Theme", exact: true }).selectOption("system");
  await page.screenshot({ path: "test-results/p15-settings-375.png" });
  const bounds = await dialog.boundingBox();
  expect(bounds?.x).toBeGreaterThanOrEqual(0);
  expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(375);
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeInViewport();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".editor-shell")).toHaveAttribute("data-theme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator(".editor-shell")).toHaveAttribute("data-theme", "dark");
  await page.getByText("File", { exact: true }).click();
  await page.getByRole("button", { name: "New sprite", exact: true }).click();
  const create = page.getByRole("dialog", { name: "New sprite", exact: true });
  await expect(create).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("shifted punctuation is rejected and an accepted custom export shortcut works after reload", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing");
  const dialog = await openSettings(page);
  await dialog.getByLabel("Export shortcut", { exact: true }).fill("Ctrl+Shift+;");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Shift");
  await dialog.getByLabel("Export shortcut", { exact: true }).fill("Ctrl+Alt+E");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await page.reload();
  await page.getByTestId("sprite-canvas").focus();
  await page.keyboard.press("Control+Alt+e");
  await expect(page.getByRole("dialog", { name: "Export artwork", exact: true })).toBeVisible();
});
