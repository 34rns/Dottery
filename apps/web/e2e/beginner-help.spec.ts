import { expect, type Page, test } from "@playwright/test";

async function openEditor(page: Page) {
  await page.goto("/?beginner=1&fixture=drawing");
  const continueButton = page.getByRole("button", { name: "Continue to editor", exact: true });
  await expect(continueButton).toBeVisible();
  await continueButton.click();
}

async function openHelp(page: Page) {
  await page.getByText("Help", { exact: true }).click();
  const helpButton = page.getByRole("button", { name: "Drawing help", exact: true });
  await expect(helpButton).toBeVisible();
  await helpButton.click();
  return page.getByRole("dialog", { name: "Drawing help", exact: true });
}

test("tool hints stay visible on hover or keyboard focus, then stop when dismissed", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openEditor(page);
  const pencil = page.getByRole("button", { name: "Pencil", exact: true });
  const pencilHint = pencil.locator('[role="tooltip"]');
  await expect(pencilHint).toBeHidden();
  await expect(pencil).toHaveAccessibleDescription(/drag.*pixels/i);
  await pencil.hover();
  await expect(pencilHint).toBeVisible();
  const strip = pencilHint.locator(".beginner-tool-hint-strip");
  await expect(strip).toHaveCSS("animation-name", "beginner-tool-hint-frames");
  expect(
    await strip.evaluate((node) => {
      const [animation] = node.getAnimations();
      if (!animation) throw new Error("Missing pixel demo animation");
      animation.pause();
      return [100, 450, 750].map((time) => {
        animation.currentTime = time;
        return new DOMMatrixReadOnly(getComputedStyle(node).transform).m41;
      });
    }),
  ).toEqual([0, -32, -64]);
  await pencilHint.hover();
  await expect(pencilHint).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pencilHint).toBeHidden();
  expect(await strip.evaluate((node) => node.getAnimations())).toEqual([]);

  await pencil.focus();
  await page.keyboard.press("Tab");
  const eraser = page.getByRole("button", { name: "Eraser", exact: true });
  await expect(eraser).toBeFocused();
  const eraserHint = eraser.getByRole("tooltip");
  await expect(eraserHint).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(eraserHint).toHaveCount(0);
  await expect(eraser).toBeFocused();
});

test("the expanded tool rail has distinct pixel demos and follows system reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openEditor(page);
  await page.getByRole("button", { name: "More", exact: true }).click();
  const tools = page.getByRole("complementary", { name: "Tools", exact: true });
  const demos = tools.locator(".tool-button[aria-describedby]");
  expect(await demos.count()).toBeGreaterThanOrEqual(17);
  const frames = await demos.evaluateAll((buttons) =>
    buttons.map((button) => {
      const hint = document.getElementById(button.getAttribute("aria-describedby") ?? "");
      return Array.from(hint?.querySelectorAll("svg") ?? [], (step) => step.innerHTML);
    }),
  );
  expect(frames.every((steps) => steps.length === 3 && new Set(steps).size === 3)).toBe(true);
  expect(new Set(frames.map((steps) => steps.join("\n"))).size).toBe(frames.length);
  const gradient = tools.getByRole("button", { name: "Gradient", exact: true });
  await gradient.hover();
  await expect(gradient.getByRole("tooltip")).toBeVisible();
  await expect(gradient.locator(".beginner-tool-hint-strip")).toHaveCSS("animation-name", "none");
  const stamp = tools.getByRole("button", { name: "Tile stamp", exact: true });
  await expect(stamp).toBeDisabled();
  await stamp.hover();
  await expect(stamp.getByRole("tooltip")).toBeVisible();
});

test("Drawing help fits 375px, applies text and motion settings, and copies local MCP setup", async ({
  page,
  context,
}, info) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openEditor(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: new URL(page.url()).origin,
  });
  const dialog = await openHelp(page);
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("heading", { name: "Why does my line look wrong?" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.screenshot({ path: info.outputPath("drawing-help-375.png") });
  const originalFontSize = await dialog.evaluate((node) => getComputedStyle(node).fontSize);
  await dialog.getByRole("slider", { name: "Text size", exact: true }).press("End");
  expect(
    await dialog.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize)),
  ).toBeGreaterThan(Number.parseFloat(originalFontSize));
  await dialog.getByLabel("Reduce motion", { exact: true }).check();
  await dialog.getByText("AI coach (optional)", { exact: true }).click();
  await expect(dialog.getByText(/Help me draw a 32x32 sword from my reference/)).toBeVisible();
  const copy = dialog.getByRole("button", { name: "Copy MCP setup", exact: true });
  await copy.click();
  await expect(dialog.getByRole("status")).toHaveText(/copied/i);
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(JSON.parse(clipboard)).toEqual({
    mcpServers: {
      dottery: {
        command: "node",
        args: [
          "/absolute/path/to/dottery-runtime/node_modules/dottery/dist/bin/dottery.mjs",
          "mcp",
        ],
      },
    },
  });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  const setup = dialog.getByRole("textbox", { name: "MCP setup JSON", exact: true });
  expect(await setup.evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(
    await setup.evaluate((node) => node.clientWidth),
  );
  await page.screenshot({ path: info.outputPath("drawing-help-scaled-375.png") });
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: () => Promise.reject(new DOMException("Permission denied", "NotAllowedError")),
    });
  });
  await copy.click();
  await expect(dialog.getByRole("status")).toHaveText(/copy the JSON/i);
  await expect(setup).toHaveValue(clipboard.replaceAll("\r\n", "\n"));
  await setup.press("ControlOrMeta+a");
  expect(
    await setup.evaluate((node: HTMLTextAreaElement) =>
      node.value.slice(node.selectionStart, node.selectionEnd),
    ),
  ).toBe(clipboard.replaceAll("\r\n", "\n"));
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Help", { exact: true })).toBeFocused();
  const pencil = page.getByRole("button", { name: "Pencil", exact: true });
  await pencil.hover();
  await expect(pencil.getByRole("tooltip")).toBeVisible();
  await expect(pencil.locator(".beginner-tool-hint-strip")).toHaveCSS("animation-name", "none");
});
