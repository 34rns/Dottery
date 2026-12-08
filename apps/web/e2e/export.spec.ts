import { readFile } from "node:fs/promises";
import { decodeNative, decodePng, renderFrames } from "@dottery/core/formats";
import { type Download, expect, type Page, test } from "@playwright/test";
import { createColorTestProject } from "../src/demo.js";

async function bytes(download: Download) {
  const path = await download.path();
  if (!path) throw new Error("Download missing");
  return readFile(path);
}

async function openExport(page: Page) {
  await page.getByText("File", { exact: true }).click();
  await page.getByRole("button", { name: /^Export artwork/ }).click();
  const dialog = page.getByRole("dialog", { name: "Export artwork", exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

test("create, draw, layer, animate and export a new sprite in one manual workflow", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByText("File", { exact: true }).click();
  await page.getByRole("button", { name: "New sprite", exact: true }).click();
  const create = page.getByRole("dialog", { name: "New sprite", exact: true });
  await create.getByLabel("Width", { exact: true }).fill("4");
  await create.getByLabel("Height", { exact: true }).fill("4");
  await create.getByRole("button", { name: "Create sprite", exact: true }).click();
  await expect(page.locator(".document-meta")).toHaveText("4 × 4 px");
  const canvas = page.getByTestId("sprite-canvas");
  const paint = async (x: number, hex: string) => {
    await page.getByLabel("Color hex", { exact: true }).fill(hex);
    await page.getByLabel("Color hex", { exact: true }).press("Enter");
    await page.getByRole("button", { name: "Pencil", exact: true }).click();
    const point = await canvas.evaluate((node: HTMLCanvasElement, x) => {
      const rect = node.getBoundingClientRect();
      const scale = Number(node.dataset.pixelScale);
      return {
        x:
          rect.left +
          ((Number(node.dataset.originX) + (x + 0.5) * scale) * rect.width) / node.width,
        y: rect.top + ((Number(node.dataset.originY) + 1.5 * scale) * rect.height) / node.height,
      };
    }, x);
    await page.mouse.click(point.x, point.y);
  };
  await paint(0, "#ff0000ff");
  await page.getByRole("button", { name: "Add image layer", exact: true }).click();
  await page.getByRole("button", { name: "Rename layer", exact: true }).click();
  await page.getByLabel("Layer name", { exact: true }).fill("Highlights");
  await page.getByRole("button", { name: "Save name", exact: true }).click();
  await paint(1, "#00ff00ff");
  await page.getByRole("button", { name: "New frame from copy", exact: true }).click();
  await expect(page.getByTestId("active-frame")).toHaveText("2");
  await paint(2, "#0000ffff");
  await page.getByRole("button", { name: /^Set duration/ }).click();
  await page.getByLabel("Frame duration milliseconds", { exact: true }).fill("175");
  await page.getByRole("button", { name: "Apply duration", exact: true }).click();

  const dialog = await openExport(page);
  await dialog.getByRole("combobox", { name: "Format", exact: true }).selectOption("sheet");
  await dialog.getByRole("combobox", { name: "Frames", exact: true }).selectOption("all");
  await dialog.getByRole("button", { name: "Prepare downloads", exact: true }).click();
  const links = dialog.getByRole("list", { name: "Export files" }).getByRole("link");
  const png = page.waitForEvent("download");
  await links.filter({ hasText: /\.png$/u }).click();
  const image = decodePng(await bytes(await png));
  expect([image.width, image.height]).toEqual([8, 4]);
  const expected = new Uint8ClampedArray(8 * 4 * 4);
  for (const x of [0, 4]) expected.set([255, 0, 0, 255], (8 + x) * 4);
  for (const x of [1, 5]) expected.set([0, 255, 0, 255], (8 + x) * 4);
  expected.set([0, 0, 255, 255], (8 + 6) * 4);
  expect(image.data).toEqual(expected);
  const json = page.waitForEvent("download");
  await links.filter({ hasText: /\.json$/u }).click();
  const metadata = JSON.parse((await bytes(await json)).toString("utf8"));
  expect(metadata.frames.map((frame: { duration: number }) => frame.duration)).toEqual([100, 175]);
});

async function taggedAnimation(page: Page) {
  await page.goto("/?fixture=4x4&zoom=16");
  await page.getByRole("button", { name: "New empty frame", exact: true }).click();
  await page.getByRole("button", { name: /^Set duration/ }).click();
  await page.getByLabel("Frame duration milliseconds", { exact: true }).fill("230");
  await page.getByRole("button", { name: "Apply duration", exact: true }).click();
  await page.getByText("Tags and tween offsets", { exact: true }).click();
  await page.getByLabel("Tag name", { exact: true }).fill("Back");
  await page.getByLabel("Tag from frame", { exact: true }).fill("1");
  await page.getByLabel("Tag to frame", { exact: true }).fill("2");
  await page.getByLabel("Tag direction", { exact: true }).selectOption("reverse");
  await page.getByLabel("Tag repeat", { exact: true }).fill("3");
  await page.getByRole("button", { name: "Create tag", exact: true }).click();
}

test("native Save preserves the full project and Export PNG matches every pixel of the core golden", async ({
  page,
}) => {
  await page.goto("/?fixture=4x4&zoom=16");
  await page.getByText("File", { exact: true }).click();
  const nativePending = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Save as \.dottery/ }).click();
  const native = await nativePending;
  expect(native.suggestedFilename()).toMatch(/\.dottery$/u);
  const nativePath = await native.path();
  if (!nativePath) throw new Error("Native download missing");
  const restored = decodeNative(await readFile(nativePath));
  expect(restored.sprites).toHaveLength(1);
  expect(restored.sprites[0]?.width).toBe(4);
  const golden = renderFrames(createColorTestProject(), "sample-sprite", { frames: [0] })[0]?.image;
  expect(renderFrames(restored, "sample-sprite", { frames: [0] })[0]?.image).toEqual(golden);
  await page.getByText("File", { exact: true }).click();
  await page.getByRole("button", { name: /^Export artwork/ }).click();
  const dialog = page.getByRole("dialog", { name: /Export/ });
  await expect(dialog).toBeVisible();
  const pending = page.waitForEvent("download");
  await dialog
    .getByRole("button", { name: /Download/ })
    .first()
    .click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/\.png$/u);
  const path = await download.path();
  if (!path) throw new Error("PNG download missing");
  expect(decodePng(await readFile(path))).toEqual(golden);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});

test("all five sheet layouts download matching pixels and truthful metadata", async ({ page }) => {
  await taggedAnimation(page);
  const dialog = await openExport(page);
  await dialog.getByRole("combobox", { name: "Format", exact: true }).selectOption("sheet");
  await dialog.getByRole("combobox", { name: "Frames", exact: true }).selectOption("all");
  const golden = renderFrames(createColorTestProject(), "sample-sprite")[0]?.image;
  if (!golden) throw new Error("Missing golden");
  for (const [layout, width, height] of [
    ["horizontal", 8, 4],
    ["vertical", 4, 8],
    ["grid", 8, 4],
    ["packed", 8, 4],
    ["by-tag", 8, 4],
  ] as const) {
    await dialog.getByRole("combobox", { name: "Layout", exact: true }).selectOption(layout);
    if (layout === "grid") await dialog.getByLabel("Columns", { exact: true }).fill("2");
    await dialog.getByRole("button", { name: "Prepare downloads", exact: true }).click();
    const links = dialog.getByRole("list", { name: "Export files" }).getByRole("link");
    await expect(links).toHaveCount(2);
    const pngPending = page.waitForEvent("download");
    await links.filter({ hasText: /\.png$/u }).click();
    const png = await pngPending;
    const image = decodePng(await bytes(png));
    expect([image.width, image.height]).toEqual([width, height]);
    const jsonPending = page.waitForEvent("download");
    await links.filter({ hasText: /\.json$/u }).click();
    const metadata = JSON.parse((await bytes(await jsonPending)).toString("utf8"));
    expect(metadata.meta.image).toBe(png.suggestedFilename());
    expect(metadata.frames).toHaveLength(2);
    for (let index = 0; index < 2; index++) {
      const rect = metadata.frames[index].frame;
      const actual: number[] = [];
      for (let y = 0; y < 4; y++) {
        const at = ((rect.y + y) * width + rect.x) * 4;
        actual.push(...image.data.slice(at, at + 16));
      }
      const colored = layout === "by-tag" ? index === 1 : index === 0;
      expect(actual).toEqual(colored ? [...golden.data] : Array(64).fill(0));
    }
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /^Select frame 2,/ })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("per-tag sequence applies reverse order, scale, padding, background and safe templates", async ({
  page,
}) => {
  await taggedAnimation(page);
  const dialog = await openExport(page);
  await dialog.getByRole("combobox", { name: "Format", exact: true }).selectOption("sequence");
  await dialog.getByRole("combobox", { name: "Frames", exact: true }).selectOption("tag");
  await dialog.getByRole("combobox", { name: "Tag", exact: true }).selectOption("Back");
  await dialog.getByLabel("Scale", { exact: true }).fill("2");
  await dialog.getByLabel("Padding", { exact: true }).fill("1");
  await dialog.getByRole("combobox", { name: "Background", exact: true }).selectOption("color");
  await dialog.getByLabel("Background color", { exact: true }).fill("#00ff00");
  await dialog
    .getByLabel("Filename template", { exact: true })
    .fill("bundle/{sprite}_{tag}_{frame}");
  await dialog.getByRole("button", { name: "Prepare downloads", exact: true }).click();
  const links = dialog.getByRole("list", { name: "Export files" }).getByRole("link");
  await expect(links).toHaveCount(2);
  for (let index = 0; index < 2; index++) {
    const pending = page.waitForEvent("download");
    await links.nth(index).click();
    const file = await pending;
    expect(file.suggestedFilename()).toBe(`bundle_Color reference_Back_000${index + 1}.png`);
    const image = decodePng(await bytes(file));
    expect([image.width, image.height]).toEqual([10, 10]);
    expect([...image.data.slice(0, 4)]).toEqual([0, 255, 0, 255]);
    expect([...image.data.slice(44, 48)]).toEqual(
      index === 0 ? [0, 255, 0, 255] : [255, 0, 0, 255],
    );
  }
  await dialog.getByLabel("Filename template", { exact: true }).fill("{unknown}");
  await expect(dialog.getByRole("alert")).toContainText("supports only");
  await expect(
    dialog.getByRole("button", { name: "Prepare downloads", exact: true }),
  ).toBeDisabled();
  await expect(dialog.getByRole("list", { name: "Export files" })).toHaveCount(0);
});

for (const format of ["gif", "apng"] as const) {
  test(`${format.toUpperCase()} export preserves selected reverse-tag timing and repeat`, async ({
    page,
  }) => {
    await taggedAnimation(page);
    const dialog = await openExport(page);
    await dialog.getByRole("combobox", { name: "Format", exact: true }).selectOption(format);
    await dialog.getByRole("combobox", { name: "Frames", exact: true }).selectOption("tag");
    await dialog.getByRole("combobox", { name: "Background", exact: true }).selectOption("color");
    const pending = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download", exact: true }).click();
    const file = await pending;
    expect(file.suggestedFilename()).toBe(`Color reference_Back_0001.${format}`);
    const data = await bytes(file);
    const durations: number[] = [];
    if (format === "gif") {
      expect(data.subarray(0, 6).toString("ascii")).toBe("GIF89a");
      for (let at = 0; at < data.length - 7; at++) {
        if (data[at] === 0x21 && data[at + 1] === 0xf9 && data[at + 2] === 4)
          durations.push(data.readUInt16LE(at + 4) * 10);
      }
      const loop = data.indexOf("NETSCAPE2.0");
      expect(loop).toBeGreaterThan(0);
      expect(data.readUInt16LE(loop + 13)).toBe(2);
    } else {
      for (let at = 8; at < data.length; ) {
        const size = data.readUInt32BE(at);
        const kind = data.subarray(at + 4, at + 8).toString("ascii");
        if (kind === "acTL") {
          expect(data.readUInt32BE(at + 8)).toBe(2);
          expect(data.readUInt32BE(at + 12)).toBe(3);
        }
        if (kind === "fcTL")
          durations.push((data.readUInt16BE(at + 28) / data.readUInt16BE(at + 30)) * 1000);
        at += size + 12;
      }
    }
    expect(durations).toEqual([230, 100]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
}
