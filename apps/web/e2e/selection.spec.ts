import { expect, type Page, test } from "@playwright/test";

async function ready(page: Page) {
  await page.goto("/?fixture=drawing&zoom=16");
  await expect(page.getByTestId("sprite-canvas")).toHaveAttribute("data-zoom", "16");
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
}
async function point(page: Page, x: number, y: number) {
  return page.getByTestId("sprite-canvas").evaluate(
    (canvas: HTMLCanvasElement, p) => {
      const box = canvas.getBoundingClientRect(),
        scale = Number(canvas.dataset.pixelScale),
        dpr = Number(canvas.dataset.dpr);
      return {
        x: box.x + (Number(canvas.dataset.originX) + (p.x + 0.5) * scale) / dpr,
        y: box.y + (Number(canvas.dataset.originY) + (p.y + 0.5) * scale) / dpr,
      };
    },
    { x, y },
  );
}
async function drag(
  page: Page,
  tool: string,
  x: number,
  y: number,
  tx: number,
  ty: number,
  end = true,
) {
  await page.getByRole("button", { name: tool, exact: true }).click();
  const a = await point(page, x, y),
    b = await point(page, tx, ty);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y);
  if (end) {
    await page.mouse.up();
    await page.mouse.move(3, 3);
  }
}
async function cells(page: Page) {
  return page.getByTestId("sprite-canvas").evaluate(async (canvas: HTMLCanvasElement) => {
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    );
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas2D unavailable");
    const scale = Number(canvas.dataset.pixelScale),
      ox = Number(canvas.dataset.originX),
      oy = Number(canvas.dataset.originY);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    return Array.from({ length: 16 }, (_, y) =>
      Array.from({ length: 16 }, (_, x) => {
        const i =
          ((oy + Math.floor((y + 0.5) * scale)) * canvas.width +
            ox +
            Math.floor((x + 0.5) * scale)) *
          4;
        const rgb = `${data[i]},${data[i + 1]},${data[i + 2]}`;
        return rgb === "54,90,90"
          ? "#"
          : rgb === "207,134,68"
            ? "+"
            : rgb === "48,52,60" || rgb === "60,65,74"
              ? "."
              : "?";
      }).join(""),
    ).join("\n");
  });
}
function block(x: number, y: number, w: number, h: number) {
  return Array.from({ length: 16 }, (_, py) =>
    Array.from({ length: 16 }, (_, px) =>
      px >= x && px < x + w && py >= y && py < y + h ? "#" : ".",
    ).join(""),
  ).join("\n");
}
async function edit(page: Page, action: string) {
  await page
    .locator("summary")
    .filter({ hasText: /^Edit$/ })
    .click();
  await page.getByRole("button", { name: action, exact: true }).click();
}
async function paintedBlock(page: Page) {
  await page.getByLabel("Filled shapes", { exact: true }).check();
  await drag(page, "Rectangle", 2, 2, 4, 4);
  await expect.poll(() => cells(page)).toBe(block(2, 2, 3, 3));
}

test("rectangle selection moves isolated pixels, release commits once and undo restores", async ({
  page,
}) => {
  await ready(page);
  await paintedBlock(page);
  await drag(page, "Rectangle select", 2, 2, 4, 4);
  await drag(page, "Move", 3, 3, 8, 7);
  await expect.poll(() => cells(page)).toBe(block(7, 6, 3, 3));
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => cells(page)).toBe(block(2, 2, 3, 3));
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect.poll(() => cells(page)).toBe(block(7, 6, 3, 3));
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("floating move cancels with Escape and Enter does not double commit on release", async ({
  page,
}) => {
  await ready(page);
  await paintedBlock(page);
  await drag(page, "Rectangle select", 2, 2, 4, 4);
  await drag(page, "Move", 3, 3, 8, 7, false);
  await expect.poll(() => cells(page)).toBe(block(7, 6, 3, 3));
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.mouse.move(3, 3);
  await expect.poll(() => cells(page)).toBe(block(2, 2, 3, 3));
  await drag(page, "Move", 3, 3, 8, 7, false);
  await page.keyboard.press("Enter");
  await page.mouse.up();
  await page.mouse.move(3, 3);
  await expect.poll(() => cells(page)).toBe(block(7, 6, 3, 3));
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => cells(page)).toBe(block(2, 2, 3, 3));
});

test("selection restricts drawing and invert changes destination membership", async ({ page }) => {
  await ready(page);
  await drag(page, "Rectangle select", 4, 4, 7, 7);
  await drag(page, "Line", 0, 5, 15, 5);
  await expect.poll(() => cells(page)).toBe(block(4, 5, 4, 1));
  await edit(page, "Invert selection");
  await drag(page, "Line", 0, 6, 15, 6);
  const expected = block(4, 5, 4, 1).split("\n");
  expected[6] = "####....########";
  await expect.poll(() => cells(page)).toBe(expected.join("\n"));
});

test("horizontal both radial symmetry and tiled edge brushes use mapped pixels", async ({
  page,
}) => {
  await ready(page);
  await page.getByLabel("Symmetry mode", { exact: true }).selectOption("horizontal");
  await drag(page, "Pencil", 2, 4, 2, 4);
  const expected = block(2, 4, 1, 1).split("\n");
  expected[4] = "..#..........#..";
  await expect.poll(() => cells(page)).toBe(expected.join("\n"));
  await page.getByLabel("Symmetry mode", { exact: true }).selectOption("both");
  await drag(page, "Pencil", 3, 5, 3, 5);
  expected[5] = "...#........#...";
  expected[10] = "...#........#...";
  await expect.poll(() => cells(page)).toBe(expected.join("\n"));
  await page.getByLabel("Symmetry mode", { exact: true }).selectOption("radial");
  await drag(page, "Pencil", 5, 4, 5, 4);
  for (const [x, y] of [
    [5, 4],
    [11, 5],
    [10, 11],
    [4, 10],
  ] as const) {
    const row = (expected[y] as string).split("");
    row[x] = "#";
    expected[y] = row.join("");
  }
  await expect.poll(() => cells(page)).toBe(expected.join("\n"));
  await page.getByLabel("Symmetry mode", { exact: true }).selectOption("none");
  await page.getByLabel("Tiled drawing", { exact: true }).selectOption("both");
  await page.getByLabel("Brush size", { exact: true }).fill("3");
  await page.getByLabel("Brush size", { exact: true }).press("Enter");
  await drag(page, "Pencil", 0, 0, 0, 0);
  const output = await cells(page);
  expect(output.split("\n")[15]?.[15]).toBe("#");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("keyboard move and symmetry guide drag retain integer geometry", async ({ page }) => {
  await ready(page);
  await paintedBlock(page);
  await drag(page, "Rectangle select", 2, 2, 4, 4);
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await page.getByTestId("sprite-canvas").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.mouse.move(3, 3);
  await expect.poll(() => cells(page)).toBe(block(3, 3, 3, 3));
  await page.getByLabel("Symmetry mode", { exact: true }).selectOption("horizontal");
  await drag(page, "Drag symmetry axis", 7, 7, 9, 7);
  await expect(page.getByLabel("Symmetry axis X doubled", { exact: true })).toHaveValue("19");
});

test("Rotsprite live preview cancels without history and transform applies once", async ({
  page,
}) => {
  await ready(page);
  await paintedBlock(page);
  await drag(page, "Rectangle select", 2, 2, 4, 4);
  await edit(page, "Rotsprite rotate…");
  await expect(page.getByRole("dialog", { name: "Rotsprite rotate", exact: true })).toBeVisible();
  await page.getByLabel("Rotation degrees", { exact: true }).fill("90");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator("summary").filter({ hasText: /^Edit$/ })).toBeFocused();
  await expect.poll(() => cells(page)).toBe(block(2, 2, 3, 3));
  await edit(page, "Shift / wrap…");
  await page.getByLabel("Shift X", { exact: true }).fill("3");
  await page.getByRole("button", { name: "Apply transform", exact: true }).click();
  await expect.poll(() => cells(page)).toBe(block(5, 2, 3, 3));
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => cells(page)).toBe(block(2, 2, 3, 3));
});

test("internal clipboard survives PNG permission denial and pastes as layer or sprite", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        write: async () => {
          throw new DOMException("Blocked", "NotAllowedError");
        },
        read: async () => {
          throw new DOMException("Blocked", "NotAllowedError");
        },
      },
      configurable: true,
    });
  });
  await ready(page);
  await paintedBlock(page);
  await drag(page, "Rectangle select", 2, 2, 4, 4);
  await edit(page, "Copy");
  await expect(page.getByRole("alert")).toContainText("Copied internally");
  await page.getByRole("button", { name: "Dismiss drawing error", exact: true }).click();
  await edit(page, "Paste internal");
  await page.getByTestId("sprite-canvas").focus();
  await page.keyboard.press("Enter");
  await edit(page, "Paste as new layer");
  await expect(page.getByLabel("Active layer", { exact: true })).toBeVisible();
  await edit(page, "Paste as new sprite");
  await expect(page.getByLabel("Active sprite", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByLabel("Active sprite", { exact: true })).toHaveCount(0);
});

test("transforming a floating paste preserves pasted pixels and commits once", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { write: async () => {} },
    });
  });
  await ready(page);
  await paintedBlock(page);
  await drag(page, "Rectangle select", 2, 2, 4, 4);
  await edit(page, "Cut");
  await expect.poll(() => cells(page)).toBe(block(0, 0, 0, 0));
  await edit(page, "Paste internal");
  await expect.poll(() => cells(page)).toBe(block(2, 2, 3, 3));
  await page
    .locator("summary")
    .filter({ hasText: /^Edit$/ })
    .click();
  await expect.poll(() => cells(page)).toBe(block(2, 2, 3, 3));
  await page.getByRole("button", { name: "Shift / wrap…", exact: true }).click();
  await page.getByLabel("Shift X", { exact: true }).fill("3");
  await expect.poll(() => cells(page)).toBe(block(5, 2, 3, 3));
  await page.getByRole("button", { name: "Apply transform", exact: true }).click();
  await expect.poll(() => cells(page)).toBe(block(5, 2, 3, 3));
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => cells(page)).toBe(block(0, 0, 0, 0));
});

test("window blur cancels a transform-dialog preview without editing history", async ({ page }) => {
  await ready(page);
  await paintedBlock(page);
  await drag(page, "Rectangle select", 2, 2, 4, 4);
  await edit(page, "Shift / wrap…");
  await page.getByLabel("Shift X", { exact: true }).fill("3");
  await expect.poll(() => cells(page)).toBe(block(5, 2, 3, 3));
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect.poll(() => cells(page)).toBe(block(2, 2, 3, 3));
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => cells(page)).toBe(block(0, 0, 0, 0));
});

test("floating paste keeps its pixels and displacement through the Move shortcut", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { write: async () => {} },
    }),
  );
  await ready(page);
  await paintedBlock(page);
  await drag(page, "Rectangle select", 2, 2, 4, 4);
  await edit(page, "Cut");
  await edit(page, "Paste internal");
  await page.getByTestId("sprite-canvas").focus();
  await page.keyboard.press("v");
  await expect.poll(() => cells(page)).toBe(block(2, 2, 3, 3));
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => cells(page)).toBe(block(3, 2, 3, 3));
  await page.keyboard.press("v");
  await expect.poll(() => cells(page)).toBe(block(3, 2, 3, 3));
  await page.keyboard.press("Enter");
  await expect.poll(() => cells(page)).toBe(block(3, 2, 3, 3));
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => cells(page)).toBe(block(0, 0, 0, 0));
});

test("native PNG clipboard round trip preserves selected pixels and dimensions", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await ready(page);
  await paintedBlock(page);
  await drag(page, "Rectangle select", 2, 2, 4, 4);
  await edit(page, "Copy");
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const items = await navigator.clipboard.read();
        const item = items.find((entry) => entry.types.includes("image/png"));
        if (!item) return null;
        const bitmap = await createImageBitmap(await item.getType("image/png"));
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas2D unavailable");
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        return [canvas.width, canvas.height, ...context.getImageData(1, 1, 1, 1).data];
      }),
    )
    .toEqual([3, 3, 54, 90, 90, 255]);
  await edit(page, "Paste as new sprite");
  await expect(page.getByLabel("Active sprite", { exact: true })).toBeVisible();
  await expect(page.locator(".document-meta")).toHaveText("3 × 3 px");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("async PNG paste is canceled after another document edit", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        read: () =>
          new Promise((resolve) => {
            Object.assign(window, {
              finishClipboardRead: async () => {
                const canvas = document.createElement("canvas");
                canvas.width = 2;
                canvas.height = 2;
                const context = canvas.getContext("2d");
                if (!context) throw new Error("Canvas2D unavailable");
                context.fillStyle = "#cf8644";
                context.fillRect(0, 0, 2, 2);
                const blob = await new Promise<Blob>((done) =>
                  canvas.toBlob((blob) => {
                    if (blob) done(blob);
                  }, "image/png"),
                );
                resolve([{ types: ["image/png"], getType: async () => blob }]);
              },
            });
          }),
      },
    });
  });
  await ready(page);
  await edit(page, "Paste");
  await drag(page, "Line", 1, 1, 8, 1);
  await page.evaluate(async () => {
    await (window as unknown as { finishClipboardRead: () => Promise<void> }).finishClipboardRead();
  });
  await expect(page.getByRole("alert")).toContainText("Paste canceled");
  await expect.poll(() => cells(page)).toBe(block(1, 1, 8, 1));
});

test("lasso selection and ellipse selection constrain core-backed drawing", async ({ page }) => {
  await ready(page);
  await page.getByRole("button", { name: "Lasso", exact: true }).click();
  const start = await point(page, 2, 2);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (const [x, y] of [
    [6, 2],
    [6, 6],
    [2, 6],
    [2, 2],
  ] as const) {
    const p = await point(page, x, y);
    await page.mouse.move(p.x, p.y);
  }
  await page.mouse.up();
  await drag(page, "Line", 0, 3, 15, 3);
  await expect.poll(() => cells(page)).toBe(block(2, 3, 4, 1));
  await drag(page, "Ellipse select", 8, 8, 12, 12);
  await drag(page, "Line", 0, 10, 15, 10);
  const expected = block(2, 3, 4, 1).split("\n");
  expected[10] = "........#####...";
  await expect.poll(() => cells(page)).toBe(expected.join("\n"));
});

test("wand contiguous and global modes select disconnected matching regions", async ({ page }) => {
  await ready(page);
  await page.getByLabel("Filled shapes", { exact: true }).check();
  await drag(page, "Rectangle", 2, 2, 3, 3);
  await drag(page, "Rectangle", 8, 2, 9, 3);
  await drag(page, "Magic wand", 2, 2, 2, 2);
  await page.getByLabel("Primary color", { exact: true }).fill("#cf8644ff");
  await page.getByLabel("Primary color", { exact: true }).press("Enter");
  await drag(page, "Line", 0, 2, 15, 2);
  let result = (await cells(page)).split("\n");
  expect(result[2]).toBe("..++....##......");
  await edit(page, "Select none");
  await page.getByLabel("Contiguous wand", { exact: true }).uncheck();
  await drag(page, "Magic wand", 2, 3, 2, 3);
  await drag(page, "Line", 0, 3, 15, 3);
  result = (await cells(page)).split("\n");
  expect(result[3]).toBe("..++....++......");
});

test("selection outline uses exact physical pixel edges at fractional DPR", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 1101, height: 801 },
    deviceScaleFactor: 1.75,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await ready(page);
  await drag(page, "Rectangle select", 4, 4, 7, 7);
  const pixels = await page.getByTestId("sprite-canvas").evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas2D unavailable");
    const ox = Number(canvas.dataset.originX),
      oy = Number(canvas.dataset.originY),
      scale = Number(canvas.dataset.pixelScale);
    const x = ox + 4 * scale,
      y = oy + 4 * scale;
    const values = context.getImageData(x, y - 1, 4 * scale, 3).data;
    return { width: 4 * scale, pixels: [...values] };
  });
  for (let x = 0; x < pixels.width; x++) {
    const i = (pixels.width + x) * 4;
    expect([0, 255]).toContain(pixels.pixels[i]);
    expect(pixels.pixels.slice(i, i + 3)).toEqual([
      pixels.pixels[i],
      pixels.pixels[i],
      pixels.pixels[i],
    ]);
  }
  await context.close();
});
