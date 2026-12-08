import { expect, test } from "@playwright/test";

test("canvas shortcuts choose tools, resize brushes, pick palette colors and toggle panels without stealing forms", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  const canvas = page.getByTestId("sprite-canvas");
  await canvas.focus();
  for (const [key, name] of [
    ["b", "Pencil"],
    ["e", "Eraser"],
    ["g", "Fill"],
    ["i", "Color picker"],
    ["m", "Rectangle select"],
    ["l", "Line"],
    ["v", "Move"],
    ["h", "Pan"],
    ["d", "Gradient"],
    ["Shift+m", "Ellipse select"],
    ["q", "Lasso"],
    ["w", "Magic wand"],
    ["z", "Zoom tool"],
  ]) {
    await page.keyboard.press(key as string);
    await expect(page.getByRole("button", { name, exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  }
  await page.keyboard.press("u");
  await expect(page.getByRole("button", { name: "Rectangle", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("u");
  await expect(page.getByRole("button", { name: "Ellipse", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("b");
  await page.keyboard.press("]");
  await expect(page.getByLabel("Brush size", { exact: true })).toHaveValue("2");
  await page.keyboard.press("[");
  await page.keyboard.press("[");
  await expect(page.getByLabel("Brush size", { exact: true })).toHaveValue("1");
  await page.keyboard.press("1");
  await expect(page.getByLabel("Primary color", { exact: true })).toHaveValue("#00000000");
  await expect(canvas).toHaveAttribute("data-zoom", "16");
  await page.keyboard.press("Tab");
  await expect(page.locator(".editor-shell")).toHaveAttribute("data-panels-hidden", "true");
  await expect(canvas).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator(".editor-shell")).toHaveAttribute("data-panels-hidden", "false");
  await page.keyboard.press("Shift+Tab");
  await expect(canvas).not.toBeFocused();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  await dialog.getByLabel("Pencil shortcut", { exact: true }).fill("Alt+Q");
  await page.keyboard.press("b");
  await expect(dialog.getByLabel("Pencil shortcut", { exact: true })).toHaveValue("Alt+Qb");
  await dialog.getByLabel("Pencil shortcut", { exact: true }).fill("Alt+Q");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await page.reload();
  await canvas.focus();
  await page.keyboard.press("b");
  await expect(page.getByRole("button", { name: "Pan", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Alt+q");
  await expect(page.getByRole("button", { name: "Pencil", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Control+Alt+0");
  await expect(canvas).toHaveAttribute("data-zoom", "1");
  const download = page.waitForEvent("download");
  await page.keyboard.press("Control+s");
  expect((await download).suggestedFilename()).toMatch(/\.dottery$/);
});

test("custom Tab preserves initial focus navigation and menu hints follow remapped keys", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  await dialog.getByLabel("Hide / show panels shortcut", { exact: true }).fill("Alt+Q");
  await dialog.getByLabel("Undo shortcut", { exact: true }).fill("Tab");
  await dialog.getByLabel("Fit canvas shortcut", { exact: true }).fill("Alt+K");
  await dialog.getByLabel("Actual size shortcut", { exact: true }).fill("Alt+J");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await page.reload();
  const skip = page.getByRole("link", { name: "Skip to canvas" });
  await expect(skip).toBeAttached();
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await page
    .locator("summary")
    .filter({ hasText: /^View$/ })
    .click();
  await expect(page.getByRole("button", { name: "Fit canvas Alt+K", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Actual size Alt+J", exact: true })).toBeVisible();
  await expect(page.getByTestId("sprite-canvas")).not.toHaveAttribute("aria-keyshortcuts", /./);
});

test("View hints identify the actual size key without advertising palette quick-pick", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page
    .locator("summary")
    .filter({ hasText: /^View$/ })
    .click();
  await expect(
    page.getByRole("button", { name: "Actual size Ctrl+Alt+0", exact: true }),
  ).toBeVisible();
});
