import { readFile } from "node:fs/promises";
import { decodePng, encodePng } from "@dottery/core/formats";
import { expect, type Page, test } from "@playwright/test";

const rgba = [255, 0, 220, 255];
const data = Buffer.from(
  encodePng({
    width: 2,
    height: 2,
    data: new Uint8ClampedArray([...rgba, ...rgba, ...rgba, ...rgba]),
  }),
).toString("base64");

async function sendImage(page: Page, event: "drop" | "paste", name: string) {
  await page.getByTestId("sprite-canvas").evaluate(
    (canvas, args) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([Uint8Array.from(atob(args.data), (c) => c.charCodeAt(0))], args.name, {
          type: "image/png",
        }),
      );
      canvas.dispatchEvent(
        args.event === "drop"
          ? new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer })
          : new ClipboardEvent("paste", {
              bubbles: true,
              cancelable: true,
              clipboardData: transfer,
            }),
      );
    },
    { event, data, name },
  );
}

async function referencePixel(page: Page, x = 8.5, y = 8.5) {
  return page.getByTestId("sprite-canvas").evaluate(
    (canvas: HTMLCanvasElement, point) => {
      const { originX, originY, pixelScale } = canvas.dataset;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas2D unavailable");
      return context.getImageData(
        Number(originX) + Math.floor(point.x * Number(pixelScale)),
        Number(originY) + Math.floor(point.y * Number(pixelScale)),
        1,
        1,
      ).data[0];
    },
    { x, y },
  );
}

test("drop and paste create references, numeric transforms and R work, and artwork export stays transparent", async ({
  page,
}, testInfo) => {
  await page.goto("/?fixture=drawing&zoom=16");
  const canvas = page.getByTestId("sprite-canvas");
  await expect(canvas).toHaveAttribute("data-zoom", "16");
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
  await sendImage(page, "drop", "Dropped study.png");
  await expect(page.getByText("Dropped study", { exact: true })).toBeVisible();
  await sendImage(page, "paste", "Pasted study.png");
  await expect(page.getByText("Pasted study", { exact: true })).toBeVisible();
  const panel = page.getByRole("region", { name: "References dock", exact: true });
  const position = panel.getByLabel(/^(Reference )?X$/i);
  await position.fill("1");
  await position.press("Enter");
  await expect(position).toHaveValue("1");
  await expect.poll(() => referencePixel(page)).toBeGreaterThan(100);
  await canvas.focus();
  await page.keyboard.press("r");
  await expect.poll(() => referencePixel(page)).toBeLessThan(100);
  await page.keyboard.press("r");
  await expect.poll(() => referencePixel(page)).toBeGreaterThan(100);
  await page.screenshot({ path: testInfo.outputPath("reference-editor.png") });
  const heading = page.getByText("File", { exact: true });
  await heading.click();
  await page.getByRole("button", { name: /^Export artwork/ }).click();
  const dialog = page.getByRole("dialog", { name: "Export artwork", exact: true });
  const pending = page.waitForEvent("download");
  await dialog
    .getByRole("button", { name: /Download/ })
    .first()
    .click();
  const path = await (await pending).path();
  if (!path) throw new Error("Download not written");
  expect(decodePng(await readFile(path)).data.every((byte) => byte === 0)).toBe(true);
});

test("File and panel controls both open the reference file chooser", async ({ page }) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await expect(page.getByTestId("sprite-canvas")).toHaveAttribute("data-zoom", "16");
  const menu = page.getByRole("navigation", { name: "Application menu" });
  const panel = page.getByRole("region", { name: "References dock", exact: true });
  const choose = async (action: ReturnType<Page["getByRole"]>, name: string) => {
    const opened = page.waitForEvent("filechooser");
    await action.click();
    await (await opened).setFiles({
      name: `${name}.png`,
      mimeType: "image/png",
      buffer: Buffer.from(data, "base64"),
    });
    await expect(panel.getByText(name, { exact: true })).toBeVisible();
  };
  await menu.getByText("File", { exact: true }).click();
  await choose(menu.getByRole("button", { name: "Add reference", exact: true }), "File study");
  await choose(panel.getByRole("button", { name: "Add reference", exact: true }), "Panel study");
});

test("Ctrl+V uses the native image even after Copy and without async clipboard reads", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/?fixture=drawing&zoom=16");
  const canvas = page.getByTestId("sprite-canvas");
  await expect(canvas).toHaveAttribute("data-zoom", "16");
  await canvas.focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+c");
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const items = await navigator.clipboard.read();
        const png = items.find((item) => item.types.includes("image/png"));
        if (!png) return 0;
        const blob = await png.getType("image/png");
        return new DataView(await blob.arrayBuffer()).getUint32(16);
      }),
    )
    .toBe(16);
  await page.evaluate(async (encoded) => {
    const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
    const image = new Blob([bytes], { type: "image/png" });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
    Object.defineProperty(navigator.clipboard, "read", { configurable: true, value: undefined });
  }, data);
  await canvas.focus();
  await page.keyboard.press("Control+v");
  await expect(
    page
      .getByRole("region", { name: "References dock", exact: true })
      .getByText("Clipboard reference", { exact: true }),
  ).toBeVisible();
});

test("reference handles move the reference, Alt+Shift picks its color, and drawing leaves it fixed", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  const canvas = page.getByTestId("sprite-canvas");
  await expect(canvas).toHaveAttribute("data-zoom", "16");
  await sendImage(page, "drop", "Study.png");
  const panel = page.getByRole("region", { name: "References dock", exact: true });
  const position = panel.getByLabel(/^(Reference )?X$/i);
  await expect(position).toHaveValue("0");
  const move = page
    .locator("#canvas-workspace")
    .getByRole("button", { name: /^move .*reference$/i });
  await expect(move).toHaveCount(0);
  await panel.getByRole("button", { name: "Edit on canvas", exact: true }).click();
  const handle = await move.boundingBox();
  if (!handle) throw new Error("Reference move handle missing");
  const from = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 48, from.y + 32);
  await page.mouse.up();
  await expect(position).toHaveValue("3");
  await panel.getByRole("button", { name: "Done editing reference", exact: true }).click();
  const scale = panel.getByLabel(/^(Reference )?Scale$/i);
  await scale.fill("4");
  await scale.press("Enter");
  await expect(scale).toHaveValue("4");
  const point = await canvas.evaluate((element: HTMLCanvasElement) => {
    const bounds = element.getBoundingClientRect();
    const { originX, originY, pixelScale } = element.dataset;
    return {
      x:
        bounds.left + ((Number(originX) + 8.5 * Number(pixelScale)) * bounds.width) / element.width,
      y:
        bounds.top +
        ((Number(originY) + 8.5 * Number(pixelScale)) * bounds.height) / element.height,
    };
  });
  await page.keyboard.down("Alt");
  await page.keyboard.down("Shift");
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up("Shift");
  await page.keyboard.up("Alt");
  await expect(page.getByLabel("Primary color", { exact: true })).toHaveValue("#ff00dcff");
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  await page.mouse.click(point.x, point.y);
  await expect(position).toHaveValue("3");
});

test("Cut then Ctrl+V restores editable art rather than creating a reference", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/?fixture=drawing&zoom=16");
  const canvas = page.getByTestId("sprite-canvas");
  await expect(canvas).toHaveAttribute("data-zoom", "16");
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  const point = await canvas.evaluate((element: HTMLCanvasElement) => {
    const bounds = element.getBoundingClientRect();
    const { originX, originY, pixelScale } = element.dataset;
    return {
      x:
        bounds.left + ((Number(originX) + 5.5 * Number(pixelScale)) * bounds.width) / element.width,
      y:
        bounds.top +
        ((Number(originY) + 5.5 * Number(pixelScale)) * bounds.height) / element.height,
    };
  });
  await page.mouse.click(point.x, point.y);
  await canvas.focus();
  await page.keyboard.press("Control+a");
  await page.evaluate(() => {
    const write = navigator.clipboard.write.bind(navigator.clipboard);
    navigator.clipboard.write = async (...args) => {
      await write(...args);
      document.body.dataset.testArtworkClipboard = "written";
    };
  });
  await page.keyboard.press("Control+x");
  await expect(page.locator("body")).toHaveAttribute("data-test-artwork-clipboard", "written");
  await page.keyboard.press("Control+v");
  await expect.poll(() => referencePixel(page, 5.5, 5.5)).toBe(54);
  await page.keyboard.press("Enter");
  await expect(
    page
      .getByRole("region", { name: "References dock", exact: true })
      .getByText("Clipboard reference", { exact: true }),
  ).toHaveCount(0);
  await page.getByText("File", { exact: true }).click();
  await page.getByRole("button", { name: /^Export artwork/ }).click();
  const dialog = page.getByRole("dialog", { name: "Export artwork", exact: true });
  const pending = page.waitForEvent("download");
  await dialog
    .getByRole("button", { name: /Download/ })
    .first()
    .click();
  const path = await (await pending).path();
  if (!path) throw new Error("Download not written");
  const art = decodePng(await readFile(path));
  expect(Array.from(art.data.subarray((5 * art.width + 5) * 4, (5 * art.width + 6) * 4))).toEqual([
    54, 90, 90, 255,
  ]);
});

test("Side stays beside artwork with its dock closed and remains available in Compare", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  const canvas = page.getByTestId("sprite-canvas");
  await expect(canvas).toHaveAttribute("data-zoom", "16");
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
  await sendImage(page, "drop", "Side study.png");
  const panel = page.getByRole("region", { name: "References dock", exact: true });
  await panel.getByLabel("Reference placement", { exact: true }).selectOption("side");
  const viewer = page.getByRole("region", { name: "Side reference", exact: true });
  await expect(viewer).toBeVisible();
  const toggle = page.getByRole("button", { name: "Toggle References panel", exact: true });
  await toggle.click();
  await expect(viewer).toBeVisible();
  const artBounds = await canvas.boundingBox();
  const viewerBounds = await viewer.boundingBox();
  if (!artBounds || !viewerBounds) throw new Error("Missing canvas or side viewer bounds");
  expect(viewerBounds.x).toBeGreaterThanOrEqual(artBounds.x + artBounds.width);
  await expect.poll(() => referencePixel(page, 12.5)).toBeLessThan(100);
  await toggle.click();
  await panel.getByRole("button", { name: "Compare", exact: true }).click();
  await expect.poll(() => referencePixel(page, 12.5)).toBeGreaterThan(100);
  expect(await referencePixel(page, 3.5)).toBeLessThan(100);
});
