import { readFile } from "node:fs/promises";
import { decodeNative, decodePng, encodePng } from "@dottery/core/formats";
import { expect, test } from "@playwright/test";

test("Walk quick start creates six editable poses and applies the FPS slider in one Undo", async ({
  page,
}) => {
  await page.goto("/?beginner=1&fixture=drawing&zoom=16");
  await page.getByRole("button", { name: "New animation", exact: true }).click();
  const wizard = page.getByRole("dialog", { name: "New animation", exact: true });
  const preset = wizard.getByRole("combobox", { name: "Animation quick start", exact: true });
  await expect(preset).toBeVisible({ timeout: 3000 });
  await preset.selectOption("walk");
  await wizard.getByRole("combobox", { name: "Walk frames", exact: true }).selectOption("6");
  await wizard.getByRole("button", { name: "Create sprite", exact: true }).click();
  await expect(wizard).toBeHidden();
  await expect(page.getByLabel("Current frame", { exact: true })).toContainText("/ 6");
  const helper = page.getByRole("region", { name: "Frame helper", exact: true });
  await helper.getByLabel("Frames per second", { exact: true }).fill("20");
  await helper.getByRole("button", { name: "Apply FPS", exact: true }).click();
  await expect(page.getByLabel("Current frame", { exact: true })).toContainText("50 ms");
  await page.getByText("File", { exact: true }).click();
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Save as \.dottery/ }).click();
  const path = await (await saved).path();
  if (!path) throw new Error("Expected a native animation file");
  const project = decodeNative(await readFile(path));
  expect(project.sprites[0]?.frames.map(({ durationMs }) => durationMs)).toEqual(Array(6).fill(50));
  expect(project.sprites[0]?.tags).toEqual([
    expect.objectContaining({ name: "Walk", from: 0, to: 5 }),
  ]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByLabel("Current frame", { exact: true })).not.toContainText("50 ms");
});

const red = [255, 0, 0, 255];
const green = [0, 255, 0, 255];

test("Sheet Maker previews and downloads a matching PNG and Phaser atlas", async ({
  page,
}, info) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByText("File", { exact: true }).click();
  await page.getByRole("button", { name: "Sprite Sheet Maker", exact: true }).click();
  const maker = page.getByRole("dialog", { name: "Sprite Sheet Maker", exact: true });
  await maker.getByLabel("Add images", { exact: true }).setInputFiles([
    {
      name: "red.png",
      mimeType: "image/png",
      buffer: Buffer.from(encodePng({ width: 1, height: 1, data: new Uint8ClampedArray(red) })),
    },
    {
      name: "green.png",
      mimeType: "image/png",
      buffer: Buffer.from(encodePng({ width: 1, height: 1, data: new Uint8ClampedArray(green) })),
    },
  ]);
  await maker.getByRole("combobox", { name: "Engine", exact: true }).selectOption("phaser");
  await expect(maker.getByText(/load\.multiatlas/)).toBeVisible();
  const imageLink = maker.getByRole("link", { name: /Download .*\.png$/i });
  const image = page.waitForEvent("download");
  await imageLink.click();
  const imagePath = await (await image).path();
  if (!imagePath) throw new Error("Expected the sheet PNG");
  const raster = decodePng(await readFile(imagePath));
  expect({ width: raster.width, height: raster.height, pixels: [...raster.data] }).toEqual({
    width: 2,
    height: 1,
    pixels: [...red, ...green],
  });
  const metadata = page.waitForEvent("download");
  await maker.getByRole("link", { name: /Download .*\.phaser\.json/i }).click();
  const metadataPath = await (await metadata).path();
  if (!metadataPath) throw new Error("Expected the Phaser atlas");
  const atlas = JSON.parse(await readFile(metadataPath, "utf8"));
  expect(atlas.textures[0].frames.map(({ frame }: { frame: unknown }) => frame)).toEqual([
    { x: 0, y: 0, w: 1, h: 1 },
    { x: 1, y: 0, w: 1, h: 1 },
  ]);
  await maker.screenshot({ path: info.outputPath("sheet-maker.png") });
});

test("reference-sheet import saves the selected frame order and timings", async ({ page }) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByText("File", { exact: true }).click();
  const upload = page.waitForEvent("filechooser");
  await page
    .getByRole("navigation", { name: "Application menu" })
    .getByRole("button", { name: "Add reference", exact: true })
    .click();
  const data = new Uint8ClampedArray([...red, ...red, ...green, ...green]);
  await (await upload).setFiles({
    name: "Poses.png",
    mimeType: "image/png",
    buffer: Buffer.from(encodePng({ width: 4, height: 1, data })),
  });
  await expect(page.getByText("Poses", { exact: true })).toBeVisible();
  await page.getByText("File", { exact: true }).click();
  await page.getByRole("button", { name: "Import frames from reference", exact: true }).click();
  const wizard = page.getByRole("dialog", { name: "Import sprite sheet", exact: true });
  await wizard.getByLabel("Cell width", { exact: true }).fill("2");
  await wizard.getByRole("combobox", { name: "Frame to edit", exact: true }).selectOption("1");
  await wizard.getByRole("button", { name: "Move earlier", exact: true }).click();
  await wizard.getByLabel("Frame duration override (ms)", { exact: true }).fill("175");
  await wizard.getByRole("button", { name: "Import frames", exact: true }).click();
  await expect(wizard).toBeHidden();
  await page.getByText("File", { exact: true }).click();
  const save = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Save as \.dottery/ }).click();
  const path = await (await save).path();
  if (!path) throw new Error("Expected the native project");
  const sprite = decodeNative(await readFile(path)).sprites[0];
  expect(sprite?.frames.map(({ durationMs }) => durationMs)).toEqual([100, 175, 100]);
  const cel = sprite?.cels.find(({ frameIndex }) => frameIndex === 1);
  expect(Array.from(cel?.buffer.data ?? [])).toEqual([...green, ...green]);
});
