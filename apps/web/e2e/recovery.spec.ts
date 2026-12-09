import { expect, type Page, test } from "@playwright/test";

async function recovery(page: Page) {
  return page.evaluate(async () => {
    const path = "/src/recovery/storage.ts";
    const { readRecoveryRecord } = await import(path);
    const record = await readRecoveryRecord();
    return record ? { id: record.id, revision: record.revision, bytes: record.file.size } : null;
  });
}

async function paint(page: Page) {
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  const point = await page.getByTestId("sprite-canvas").evaluate((canvas: HTMLCanvasElement) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x:
        rect.x +
        (Number(canvas.dataset.originX) + 2.5 * Number(canvas.dataset.pixelScale)) /
          Number(canvas.dataset.dpr),
      y:
        rect.y +
        (Number(canvas.dataset.originY) + 2.5 * Number(canvas.dataset.pixelScale)) /
          Number(canvas.dataset.dpr),
    };
  });
  await page.mouse.click(point.x, point.y);
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();
}

test("committed app edits autosave a native file, restart restores fresh history, and discard clears recovery", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.getByLabel("Recovery interval (seconds)", { exact: true }).fill("10");
  await settings.getByRole("button", { name: "Save", exact: true }).click();
  await paint(page);
  await page.clock.runFor(10_100);
  await expect.poll(() => recovery(page)).toMatchObject({ revision: 1 });
  const saved = await recovery(page);
  expect(saved?.bytes).toBeGreaterThan(0);
  await page.reload();
  const prompt = page.getByRole("dialog", { name: "Recover your project" });
  await expect(prompt).toBeVisible();
  await expect(page.getByTestId("sprite-canvas")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(prompt).toBeVisible();
  await page.screenshot({ path: "test-results/p16-recovery-desktop.png" });
  await prompt.getByRole("button", { name: "Restore project", exact: true }).click();
  await expect(page.getByTestId("sprite-canvas")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  const restored = await page.evaluate(async () => {
    const storagePath = "/src/recovery/storage.ts",
      formatsPath = "/src/recovery/codec.ts";
    const { readRecoveryRecord } = await import(storagePath);
    const { decodeRecoveryRecord } = await import(formatsPath);
    const record = await readRecoveryRecord();
    const project = await decodeRecoveryRecord(record);
    return {
      pixel: [
        ...project.sprites[0].cels[0].buffer.data.slice((2 * 16 + 2) * 4, (2 * 16 + 2) * 4 + 4),
      ],
      audit: project.audit?.entries.map(
        ({ revision, origin }: { revision: number; origin: string }) => [revision, origin],
      ),
    };
  });
  expect(restored).toEqual({ pixel: [54, 90, 90, 255], audit: [[1, "user"]] });
  let confirmation = "";
  page.once("dialog", async (dialog) => {
    confirmation = dialog.message();
    await dialog.dismiss();
  });
  await page.getByText("File", { exact: true }).click();
  await page.getByRole("button", { name: "Open project", exact: true }).click();
  expect(confirmation).toContain("Replace this local project");
  expect((await recovery(page))?.id).toBe(saved?.id);
  await page.reload();
  await page.setViewportSize({ width: 375, height: 801 });
  await expect(prompt).toBeVisible();
  await page.screenshot({ path: "test-results/p16-recovery-375.png" });
  const bounds = await prompt.boundingBox();
  expect(bounds?.x).toBeGreaterThanOrEqual(0);
  expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(375);
  await prompt.getByRole("button", { name: "Discard recovery", exact: true }).click();
  await expect(page.getByTestId("sprite-canvas")).toBeVisible();
  expect(await recovery(page)).toBeNull();
});

test("startup storage errors offer a working editor with recovery disabled", async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, "indexedDB", {
      get() {
        throw new DOMException("Storage denied", "SecurityError");
      },
    }),
  );
  await page.goto("/?fixture=drawing&zoom=16");
  const prompt = page.getByRole("dialog", { name: "Recover your project" });
  await expect(prompt.getByRole("alert")).toContainText("Storage denied");
  await prompt.getByRole("button", { name: "Continue without recovery", exact: true }).click();
  await paint(page);
});

test("the app uploads cropped committed edits and history instead of a full sprite", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await expect(page.getByTestId("sprite-canvas")).toHaveAttribute("data-zoom", "16");
  await page.evaluate(() => {
    const original = CanvasRenderingContext2D.prototype.putImageData;
    (window as unknown as { uploads: number[][] }).uploads = [];
    CanvasRenderingContext2D.prototype.putImageData = function (
      image: ImageData,
      dx: number,
      dy: number,
      ...dirty: number[]
    ) {
      (window as unknown as { uploads: number[][] }).uploads.push([
        image.width,
        image.height,
        dx,
        dy,
        ...dirty,
      ]);
      return Reflect.apply(original, this, [image, dx, dy, ...dirty]);
    };
  });
  await paint(page);
  const settle = () =>
    page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
  await settle();
  const committedUploads = await page.evaluate(() =>
    (window as unknown as { uploads: number[][] }).uploads.splice(0),
  );
  expect(committedUploads.at(-1)?.slice(0, 2)).toEqual([1, 1]);
  const canvas = page.getByTestId("sprite-canvas");
  await canvas.focus();
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  await settle();
  await page.keyboard.press("Control+Shift+z");
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();
  await settle();
  const uploads = await page.evaluate(() => (window as unknown as { uploads: number[][] }).uploads);
  expect(uploads.length).toBe(2);
  expect(uploads.every((upload) => upload[0] === 1 && upload[1] === 1)).toBe(true);
});
