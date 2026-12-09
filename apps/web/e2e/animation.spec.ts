import { expect, type Page, test } from "@playwright/test";

async function frame(page: Page, index: number) {
  await page.getByRole("button", { name: new RegExp(`^Select frame ${index + 1} `) }).click();
  await expect(page.getByTestId("active-frame")).toHaveText(String(index + 1));
}
async function paint(page: Page, x: number) {
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  const p = await page.getByTestId("sprite-canvas").evaluate((canvas: HTMLCanvasElement, x) => {
    const r = canvas.getBoundingClientRect(),
      s = Number(canvas.dataset.pixelScale),
      d = Number(canvas.dataset.dpr);
    return {
      x: r.left + (Number(canvas.dataset.originX) + (x + 0.5) * s) / d,
      y: r.top + (Number(canvas.dataset.originY) + 2.5 * s) / d,
    };
  }, x);
  await page.mouse.click(p.x, p.y);
  await page.mouse.move(3, 3);
}

test("create four frames, paint each and play the displayed sequence with real timing", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
  await paint(page, 1);
  await setDuration(page, 180);
  for (let n = 1; n < 4; n++) {
    await page.getByRole("button", { name: "New empty frame", exact: true }).click();
    await expect(page.getByTestId("active-frame")).toHaveText(String(n + 1));
    await paint(page, n + 1);
    await setDuration(page, 180 + n * 60);
  }
  await frame(page, 0);
  await page.getByLabel("Loop", { exact: true }).uncheck();
  await page.evaluate(() => {
    const log: { frame: string; time: number; painted?: number[] }[] = [];
    const record = () => {
      const canvas = document.querySelector('[data-testid="sprite-canvas"]') as HTMLCanvasElement;
      const scale = Number(canvas.dataset.pixelScale),
        ox = Number(canvas.dataset.originX),
        oy = Number(canvas.dataset.originY);
      const painted = [1, 2, 3, 4].filter((x) => {
        const pixel = canvas
          .getContext("2d")
          ?.getImageData(
            ox + Math.floor((x + 0.5) * scale),
            oy + Math.floor(2.5 * scale),
            1,
            1,
          ).data;
        return pixel?.[0] === 54 && pixel[1] === 90 && pixel[2] === 90;
      });
      const value = painted.join(",");
      if (value && log.at(-1)?.frame !== value)
        log.push({ frame: value, painted, time: performance.now() });
      requestAnimationFrame(record);
    };
    // Start timing with the user's Play action, excluding locator/actionability delay.
    document
      .querySelector('[aria-label="Play animation"]')
      ?.addEventListener("click", record, { once: true });
    (window as unknown as { frameLog: typeof log }).frameLog = log;
  });
  await page.getByRole("button", { name: "Play animation", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause animation", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Play animation", exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { frameLog: { painted?: number[] }[] }).frameLog.at(-1)?.painted,
      ),
    )
    .toEqual([4]);
  const log = await page.evaluate(
    () =>
      (window as unknown as { frameLog: { frame: string; time: number; painted?: number[] }[] })
        .frameLog,
  );
  expect(log.map(({ frame }) => frame)).toEqual(["1", "2", "3", "4"]);
  expect(log.map(({ painted }) => painted)).toEqual([[1], [2], [3], [4]]);
  for (let i = 1; i < log.length; i++) {
    const elapsed = (log[i]?.time ?? 0) - (log[i - 1]?.time ?? 0);
    expect(elapsed).toBeGreaterThan(180 + (i - 1) * 60 - 90);
    expect(elapsed).toBeLessThan(180 + (i - 1) * 60 + 150);
  }
});

async function setDuration(page: Page, milliseconds: number) {
  await page.getByRole("button", { name: /^Set duration/ }).click();
  await page.getByLabel("Frame duration milliseconds", { exact: true }).fill(String(milliseconds));
  await page.getByRole("button", { name: "Apply duration", exact: true }).click();
}

test("frame durations, links, reorder and frame tools share undo history", async ({ page }) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await paint(page, 1);
  await page.getByRole("button", { name: "New frame from copy", exact: true }).click();
  await setDuration(page, 240);
  await expect(page.getByLabel("Current frame", { exact: true })).toContainText("240 ms");
  await page.getByRole("button", { name: "Link cel to previous", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Artwork, frame 2, linked", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Unlink cel", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Artwork, frame 2, linked", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await page.getByRole("button", { name: "New empty frame", exact: true }).click();
  await page.getByRole("button", { name: "Move frame earlier", exact: true }).click();
  await expect(page.getByTestId("active-frame")).toHaveText("2");
  await page.getByRole("button", { name: "Reverse frames", exact: true }).click();
  await page.getByRole("button", { name: "Ping-pong expand", exact: true }).click();
  await expect(page.getByLabel("Current frame", { exact: true })).toContainText("/ 4");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByLabel("Current frame", { exact: true })).toContainText("/ 3");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("range duration and tag direction/repeat controls persist through history", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  for (let i = 0; i < 3; i++)
    await page.getByRole("button", { name: "New empty frame", exact: true }).click();
  await frame(page, 0);
  await page.getByRole("button", { name: /^Select frame 4 / }).click({ modifiers: ["Shift"] });
  await setDuration(page, 180);
  await expect(page.getByRole("button", { name: /^Select frame \d+ 180 ms$/ })).toHaveCount(4);
  for (const header of await page.getByRole("button", { name: /^Select frame/ }).all())
    await expect(header).toHaveAccessibleName(/180 ms$/);
  await page.getByText("Tags and tween offsets", { exact: true }).click();
  await page.getByLabel("Tag name", { exact: true }).fill("Walk");
  await page.getByLabel("Tag from frame", { exact: true }).fill("1");
  await page.getByLabel("Tag to frame", { exact: true }).fill("4");
  await page.getByLabel("Tag direction", { exact: true }).selectOption("reverse");
  await page.getByLabel("Tag repeat", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Create tag", exact: true }).click();
  await expect(page.getByLabel("Playback tag", { exact: true })).toHaveValue("Walk");
  await expect(
    page.getByRole("button", { name: "Edit tag Walk, frames 1 to 4", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Tag direction", { exact: true })).toHaveValue("reverse");
  await expect(page.getByLabel("Tag repeat", { exact: true })).toHaveValue("2");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Edit tag Walk/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Edit tag Walk/ })).toBeVisible();
});

test("onion display does not change committed hover colors or the floating preview", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
  await paint(page, 1);
  await page.getByRole("button", { name: "New empty frame", exact: true }).click();
  await page.locator(".onion-controls summary").click();
  await page.getByLabel("Show onion skins when paused", { exact: true }).check();
  const canvas = page.getByTestId("sprite-canvas");
  const point = await canvas.evaluate((element: HTMLCanvasElement) => {
    const r = element.getBoundingClientRect();
    return {
      x:
        r.left +
        (Number(element.dataset.originX) + 1.5 * Number(element.dataset.pixelScale)) /
          Number(element.dataset.dpr),
      y:
        r.top +
        (Number(element.dataset.originY) + 2.5 * Number(element.dataset.pixelScale)) /
          Number(element.dataset.dpr),
    };
  });
  await page.mouse.move(point.x, point.y);
  await expect(page.getByTestId("pixel-color")).toHaveText("#00000000");
  await page.getByRole("button", { name: "Animation preview", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Animation preview", exact: true });
  await expect(preview).toBeVisible();
  await expect
    .poll(() =>
      preview
        .locator("canvas")
        .evaluate((element: HTMLCanvasElement) => [
          ...(element.getContext("2d")?.getImageData(1, 2, 1, 1).data ?? []),
        ]),
    )
    .toEqual([0, 0, 0, 0]);
  await page.getByRole("combobox", { name: "Ghost position", exact: true }).selectOption("over");
  await page.locator(".onion-layers").getByLabel("Artwork", { exact: true }).uncheck();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("preview stays usable and timeline scrolls within a narrow editor", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto("/?fixture=drawing&zoom=16");
  for (let i = 0; i < 7; i++)
    await page.getByRole("button", { name: "New empty frame", exact: true }).click();
  await page.getByRole("button", { name: "Animation preview", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Animation preview", exact: true });
  const bounds = await preview.boundingBox();
  expect(bounds).not.toBeNull();
  expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(375);
  expect(
    await page.locator(".timeline-grid").evaluate((element) => {
      element.scrollLeft = 120;
      return element.scrollLeft;
    }),
  ).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await page.screenshot({ path: "test-results/p13-narrow.png" });
});

test("frame scrubbing changes the drawing target and shortcuts leave text fields alone", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByRole("button", { name: "New empty frame", exact: true }).click();
  await paint(page, 4);
  await page.getByTestId("sprite-canvas").focus();
  await page.keyboard.press(",");
  await expect(page.getByTestId("active-frame")).toHaveText("1");
  await page.keyboard.press(".");
  await expect(page.getByTestId("active-frame")).toHaveText("2");
  const name = page.getByLabel("Sprite name", { exact: true });
  await name.fill("Frame text");
  await name.press(".");
  await expect(page.getByTestId("active-frame")).toHaveText("2");
  await expect(page.getByRole("button", { name: "Play animation", exact: true })).toBeVisible();
});

test("Enter toggles playback on the canvas and Undo pauses before changing frames", async ({
  page,
}) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByRole("button", { name: "New empty frame", exact: true }).click();
  await frame(page, 0);
  await page.getByTestId("sprite-canvas").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Pause animation", exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Play animation", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Play animation", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("button", { name: "Play animation", exact: true })).toBeVisible();
  await expect(page.getByLabel("Current frame", { exact: true })).toContainText("/ 1");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

for (const kind of ["transform", "duration"] as const) {
  test(`opening a ${kind} dialog pauses playback before capturing its frame`, async ({ page }) => {
    await page.goto("/?fixture=drawing&zoom=16");
    await paint(page, 2);
    for (let i = 0; i < 2; i++)
      await page.getByRole("button", { name: "New frame from copy", exact: true }).click();
    await frame(page, 0);
    await page.getByRole("button", { name: "Play animation", exact: true }).click();
    if (kind === "transform") {
      await page
        .locator("summary")
        .filter({ hasText: /^Edit$/ })
        .click();
      await page.getByRole("button", { name: "Shift / wrap…", exact: true }).click();
    } else {
      await page.getByRole("button", { name: /^Set duration/ }).click();
    }
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await page.getByRole("button", { name: "Pause animation", exact: true }).count()).toBe(
      0,
    );
    const selected = await page.getByTestId("active-frame").textContent();
    if (kind === "transform") {
      await page.getByRole("button", { name: "Apply transform", exact: true }).click();
    } else {
      await page.getByLabel("Frame duration milliseconds", { exact: true }).fill("777");
      await page.getByRole("button", { name: "Apply duration", exact: true }).click();
    }
    await expect(page.getByTestId("active-frame")).toHaveText(selected ?? "");
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
}

test("Undo of the selected tag reconciles playback to All frames", async ({ page }) => {
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByRole("button", { name: "New empty frame", exact: true }).click();
  await page.getByText("Tags and tween offsets", { exact: true }).click();
  await page.getByLabel("Tag name", { exact: true }).fill("Walk");
  await page.getByRole("button", { name: "Create tag", exact: true }).click();
  await expect(page.getByLabel("Playback tag", { exact: true })).toHaveValue("Walk");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("button", { name: "Play animation", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause animation", exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByLabel("Playback tag", { exact: true })).toHaveValue("");
});
