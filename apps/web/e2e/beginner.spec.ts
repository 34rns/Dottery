import { readFile } from "node:fs/promises";
import { decodeNative, decodePng, encodePng } from "@dottery/core/formats";
import { expect, type Page, test } from "@playwright/test";

const entry = "/?beginner=1&fixture=drawing&zoom=16";

async function draw(page: Page) {
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  const canvas = page.getByTestId("sprite-canvas");
  await expect(canvas).toHaveAttribute("data-zoom", "16");
  const point = await canvas.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const { dpr, pixelScale, originX, originY } = element.dataset;
    const center = 2.5 * Number(pixelScale);
    return {
      x: box.x + (Number(originX) + center) / Number(dpr),
      y: box.y + (Number(originY) + center) / Number(dpr),
    };
  });
  await page.mouse.click(point.x, point.y);
}

test("a fresh Beginner profile follows the seven-step tour and exports a PNG", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(entry);
  const welcome = page.getByRole("dialog", { name: "Welcome to Dottery" });
  await expect(welcome).toBeVisible({ timeout: 4000 });
  await page.screenshot({ path: info.outputPath("beginner-welcome.png") });
  await welcome.getByRole("button", { name: "Take the tour", exact: true }).click();
  await expect(page.getByText(/Step 1 of 7/i)).toBeVisible();
  await draw(page);
  await expect(page.getByText(/Step 2 of 7/i)).toBeVisible();
  await page.getByLabel("Color hex", { exact: true }).fill("#ffffff");
  await page.getByLabel("Color hex", { exact: true }).press("Enter");
  await expect(page.getByText(/Step 3 of 7/i)).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText(/Step 4 of 7/i)).toBeVisible();
  await page.getByRole("button", { name: "Add image layer", exact: true }).click();
  await expect(page.getByText(/Step 5 of 7/i)).toBeVisible();
  await page.getByRole("button", { name: "New empty frame", exact: true }).click();
  await expect(page.getByText(/Step 6 of 7/i)).toBeVisible();
  await page.getByRole("button", { name: "Play animation", exact: true }).click();
  await expect(page.getByText(/Step 7 of 7/i)).toBeVisible();
  await page.getByText("File", { exact: true }).click();
  await page.getByRole("button", { name: /Export artwork/ }).click();
  const dialog = page.getByRole("dialog", { name: "Export artwork" });
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download", exact: true }).click();
  const file = await (await download).path();
  if (!file) throw new Error("Expected the PNG download");
  expect(decodePng(await readFile(file))).toMatchObject({ width: 16, height: 16 });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByText(/tour complete/i)).toBeVisible();
  expect(errors).toEqual([]);
});

test("Beginner keeps extra tools under More and remembers switching to Pro", async ({ page }) => {
  await page.goto(entry);
  await page.getByRole("button", { name: "Continue to editor", exact: true }).click();
  const gradient = page.getByRole("button", { name: "Gradient", exact: true });
  await expect(gradient).toHaveCount(0);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect(gradient).toBeVisible();
  await page.getByText("Help", { exact: true }).click();
  await page.getByRole("button", { name: "Switch to Pro mode", exact: true }).click();
  await page.reload();
  await expect(page.getByRole("dialog", { name: "Welcome to Dottery" })).toHaveCount(0);
  await expect(gradient).toBeVisible();
  await page.getByText("Help", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Switch to Beginner mode", exact: true }),
  ).toBeVisible();

  const original = new URL(page.url());
  const reopened = new URL(original);
  reopened.port = "4174";
  await page.context().route(`${reopened.origin}/**`, async (route) => {
    const resource = new URL(route.request().url());
    resource.port = original.port;
    await route.fulfill({ response: await route.fetch({ url: resource.href }) });
  });
  await page.goto(reopened.href);
  await expect(page.locator(".editor-shell")).toHaveAttribute("data-editor-mode", "pro", {
    timeout: 3000,
  });
  await expect(page.getByRole("dialog", { name: "Welcome to Dottery" })).toHaveCount(0);
});

test("the narrow sprite wizard creates the chosen size, palette and guide", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 820 });
  await page.goto(entry);
  await page.getByRole("button", { name: "New image", exact: true }).click();
  const wizard = page.getByRole("dialog", { name: "New sprite" });
  await expect(wizard).toBeVisible();
  await wizard.getByLabel("Template", { exact: true }).selectOption("ui-button");
  await wizard.getByLabel("Name", { exact: true }).fill("Menu button study");
  const palette = wizard.getByLabel("Starter palette", { exact: true });
  await palette.selectOption({ index: 1 });
  const paletteId = await palette.inputValue();
  await wizard.getByLabel("Add guide layer", { exact: true }).check();
  await wizard.screenshot({ path: info.outputPath("beginner-wizard.png") });
  const box = await wizard.boundingBox();
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(375);
  await wizard.getByRole("button", { name: "Create sprite", exact: true }).click();
  await expect(wizard).toHaveCount(0);
  await page.getByText("File", { exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Save as \.dottery/ }).click();
  const path = await (await pending).path();
  if (!path) throw new Error("Expected a native project download");
  const project = decodeNative(await readFile(path));
  expect(project.name).toBe("Menu button study");
  expect(project.sprites[0]).toMatchObject({ width: 32, height: 16, paletteId });
  expect(project.sprites[0]?.layers.some(({ isGuide }) => isGuide)).toBe(true);
});

test("Open project preserves the canvas on invalid input and opens a genuine native file", async ({
  page,
}) => {
  await page.goto(entry);
  const picked = page.waitForEvent("filechooser");
  await page
    .getByRole("dialog", { name: "Welcome to Dottery" })
    .getByRole("button", { name: "Open project", exact: true })
    .click();
  await (await picked).setFiles({
    name: "broken.dottery",
    mimeType: "application/zip",
    buffer: Buffer.from("invalid"),
  });
  await expect(
    page.getByRole("alert").filter({ hasText: "Could not open the project" }),
  ).toBeVisible();
  await expect(page.getByText("Drawing reference", { exact: true })).toBeVisible();
  await page.getByText("File", { exact: true }).click();
  const file = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Open project", exact: true }).click();
  const courier = await readFile(new URL("../../../samples/courier.dottery", import.meta.url));
  await (await file).setFiles({
    name: "courier.dottery",
    mimeType: "application/zip",
    buffer: courier,
  });
  await expect(page.getByLabel("Active sprite", { exact: true })).toHaveValue("courier");
});

test("the reference welcome action opens the existing intake on the active sprite", async ({
  page,
}) => {
  await page.goto(entry);
  const chosen = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Start from a reference image", exact: true }).click();
  const bytes = encodePng({
    width: 1,
    height: 1,
    data: new Uint8ClampedArray([120, 55, 220, 255]),
  });
  await (await chosen).setFiles({
    name: "Drawing inspiration.png",
    mimeType: "image/png",
    buffer: Buffer.from(bytes),
  });
  await expect(page.getByText("Drawing inspiration", { exact: true })).toBeVisible();
});
