import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aiReviewStateSchema, createProject, serializeProject } from "@dottery/core";
import { startDaemon } from "@dottery/daemon";
import { test as browserTest, expect, type Locator } from "@playwright/test";
import { createDrawingTestProject } from "../src/demo.js";

type ReviewProject = {
  url: string;
  read: () => Promise<{ snapshot: string; revision: number }>;
  state: () => Promise<ReturnType<typeof aiReviewStateSchema.parse>>;
  ai: (body: unknown) => Promise<unknown>;
  paint: (x: number, expectedStatus?: number) => Promise<unknown>;
};

const test = browserTest.extend<{ reviewProject: ReviewProject }>({
  reviewProject: async ({ baseURL }, use) => {
    if (!baseURL) throw new Error("Missing editor URL");
    const directory = await mkdtemp(join(tmpdir(), "dottery-e16-review-"));
    const daemon = await startDaemon({
      port: 0,
      configPath: join(directory, "daemon.json"),
      allowedOrigins: [new URL(baseURL).origin],
    });
    try {
      const project = createProject({ ...createDrawingTestProject(), id: "e16-review" });
      const path = `/api/projects/${project.id}`;
      async function request(
        route: string,
        body?: unknown,
        expectedStatus = 200,
      ): Promise<unknown> {
        const response = await fetch(`${daemon.url}${route}`, {
          method: body === undefined ? "GET" : "POST",
          headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const reply: unknown = await response.json();
        expect(response.status, JSON.stringify(reply)).toBe(expectedStatus);
        return reply;
      }
      await request("/api/projects", { snapshot: serializeProject(project) });
      await use({
        url: `/?daemon=${encodeURIComponent(daemon.url)}&project=${project.id}`,
        read: async () => (await request(path)) as { snapshot: string; revision: number },
        state: async () => aiReviewStateSchema.parse(await request(`${path}/ai`)),
        ai: (body) => request(`${path}/ai`, body),
        paint: (x, expectedStatus) =>
          request(
            `${path}/commands`,
            {
              origin: "ai:review-acceptance",
              label: "Paint a red pixel",
              command: {
                type: "SetPixels",
                params: {
                  target: { spriteId: "sample-sprite", layerId: "sample-layer", frameIndex: 0 },
                  pixels: [{ x, y: 0, color: { r: 255, g: 0, b: 0, a: 255 } }],
                },
              },
            },
            expectedStatus,
          ),
      });
    } finally {
      await daemon.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
});

async function expectPreview(image: Locator) {
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0))
    .toBe(true);
}

test("reads simulated AI updates and reviews checkpoints, variants and snapshot history", async ({
  page,
  reviewProject,
}) => {
  const { ai, paint, read, state, url } = reviewProject;
  const initial = await read();
  await page.goto(url);
  await page.getByRole("button", { name: "AI status", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "AI status", exact: true });
  await expect(panel.getByRole("status")).toHaveText("No AI work reported yet.");
  await expect(panel.getByRole("textbox")).toHaveCount(0);
  await expect(panel.locator("textarea, [contenteditable]")).toHaveCount(0);
  const mode = panel.getByRole("combobox", { name: "AI mode" });
  await mode.selectOption("checkpoints");
  await expect(mode).toHaveValue("checkpoints");
  await ai({ type: "status", text: "Blocking in", reason: "Check the silhouette" });
  await ai({
    type: "plan",
    steps: [
      { id: "outline", title: "Outline", state: "active" },
      { id: "colors", title: "Flat colors", state: "pending" },
    ],
  });
  await ai({ type: "step", id: "outline", state: "done" });
  await ai({ type: "note", layerId: "sample-layer", note: "Keep the base silhouette here." });
  await ai({ type: "save", name: "Clean canvas" });
  await expect(panel.getByRole("status")).toHaveText("Blocking in");
  await expect(panel.getByText("Why: Check the silhouette")).toBeVisible();
  await expect(panel.getByRole("region", { name: "AI plan" })).toContainText("OutlineDone");
  await expect(panel.getByRole("region", { name: "AI plan" })).toContainText("Flat colorsPending");
  await expect(panel.getByRole("region", { name: "Layer notes" })).toContainText(
    "Keep the base silhouette here.",
  );
  await expectPreview(panel.getByRole("img", { name: "Artwork in Clean canvas" }));

  await paint(0);
  await ai({ type: "submit", stage: "Outline", summary: "First pixel placed" });
  const checkpoint = panel.getByRole("region", { name: "AI checkpoint" });
  const before = checkpoint.getByRole("img", { name: "Artwork before the checkpoint" });
  const after = checkpoint.getByRole("img", { name: "Artwork after the checkpoint" });
  await expectPreview(before);
  await expectPreview(after);
  expect(await before.getAttribute("src")).not.toBe(await after.getAttribute("src"));
  await checkpoint.getByRole("button", { name: "Needs changes" }).click();
  await expect(checkpoint).toContainText("Explain what to change in your AI app.");
  expect((await state()).checkpoint?.decision).toBe("needs-changes");

  const firstPass = await read();
  await paint(1);
  await ai({ type: "submit", stage: "Colors", summary: "Another pixel placed" });
  await checkpoint.getByRole("button", { name: "Revert to before" }).click();
  await expect(checkpoint).toContainText("Reverted");
  expect((await read()).snapshot).toBe(firstPass.snapshot);
  await ai({ type: "submit", stage: "Ready", summary: "Review the restored outline" });
  await checkpoint.getByRole("button", { name: "Approve" }).click();
  await expect(checkpoint).toContainText("Approved");
  expect((await state()).checkpoint?.decision).toBe("approved");

  const variant = (await ai({ type: "variant", spriteId: "sample-sprite", name: "Outline B" })) as {
    variant: { id: string };
    revision: number;
  };
  await panel.getByRole("combobox", { name: "View variant" }).selectOption(variant.variant.id);
  await expect(page.locator(".document-tab")).toContainText("Outline B");
  expect((await read()).revision).toBe(variant.revision);

  await panel.getByText("Scope locks", { exact: true }).click();
  const protect = panel.getByRole("checkbox", { name: "Protect layer" });
  await protect.click();
  await expect(protect).toBeChecked();

  const restore = panel.getByRole("button", { name: "Restore Clean canvas" });
  page.once("dialog", (dialog) => void dialog.dismiss());
  await restore.click();
  expect((await read()).revision).toBe(variant.revision);
  page.once("dialog", (dialog) => void dialog.accept());
  await restore.click();
  await expect.poll(async () => (await read()).snapshot).toBe(initial.snapshot);
  const clearMissing = panel.getByRole("button", { name: "Clear unavailable restrictions" });
  await clearMissing.click();
  await expect(clearMissing).toHaveCount(0);
  expect((await state()).scope.protectedLayers).toEqual([]);
});

test("STOP AI stays reachable with narrow hidden panels and scope settings use the current sprite", async ({
  page,
  reviewProject,
}) => {
  const { paint, read, state, url } = reviewProject;
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto(`${url}&beginner`);
  const stop = page.getByRole("button", { name: "STOP AI", exact: true });
  await expect(stop).toBeEnabled();
  await page.getByTestId("sprite-canvas").focus();
  await page.keyboard.press("Tab");
  await expect(page.locator(".editor-shell")).toHaveAttribute("data-panels-hidden", "true");
  await expect(stop).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 280, height: 760 });
  await expect(stop).toBeInViewport({ ratio: 1 });
  const toolbar = await page.getByRole("banner").boundingBox();
  const stopBounds = await stop.boundingBox();
  if (!toolbar || !stopBounds) throw new Error("Missing shared editor toolbar");
  expect(stopBounds.y + stopBounds.height).toBeLessThanOrEqual(toolbar.y + toolbar.height);
  await stop.click();
  const resume = page.getByRole("button", { name: "Resume AI", exact: true });
  await expect(resume).toBeEnabled();
  await expect(stop).toBeInViewport({ ratio: 1 });
  await paint(0, 409);
  expect((await read()).revision).toBe(0);
  await resume.click();
  await expect(resume).toHaveCount(0);
  await paint(0);
  await page.setViewportSize({ width: 375, height: 760 });

  await page.getByRole("button", { name: "AI status", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "AI status", exact: true });
  await expect(stop).toBeInViewport({ ratio: 1 });
  await panel.getByText("Scope locks", { exact: true }).click();
  const scope = panel.getByRole("group", { name: "AI scope locks" });
  const readOnly = scope.getByRole("checkbox", { name: "AI read-only" });
  await readOnly.click();
  await expect(readOnly).toBeChecked();
  await paint(1, 409);
  await readOnly.click();
  await expect(readOnly).not.toBeChecked();
  const protect = scope.getByRole("checkbox", { name: "Protect layer" });
  await protect.click();
  await expect(protect).toBeChecked();
  expect((await state()).scope.protectedLayers).toEqual(["sample-layer"]);
  await protect.click();
  await expect(protect).not.toBeChecked();
  const restrict = scope.getByRole("checkbox", { name: "Restrict to allowed layers" });
  await restrict.click();
  await expect(restrict).toBeChecked();
  const allow = scope.getByRole("checkbox", { name: "Allow layer" });
  await allow.click();
  await expect(allow).toBeChecked();
  expect((await state()).scope.allowedLayers).toEqual(["sample-layer"]);
  await restrict.click();
  await expect(restrict).not.toBeChecked();
  expect((await state()).scope.allowedLayers).toBeNull();

  await scope.getByRole("spinbutton", { name: "X", exact: true }).fill("1");
  await scope.getByRole("spinbutton", { name: "Width" }).fill("2");
  await scope.getByRole("spinbutton", { name: "Height" }).fill("1");
  await scope.getByRole("button", { name: "Apply region" }).click();
  await expect(scope.getByRole("button", { name: "Clear region" })).toBeEnabled();
  expect((await state()).scope.region).toEqual({
    spriteId: "sample-sprite",
    x: 1,
    y: 0,
    width: 2,
    height: 1,
  });
  await expect(panel.getByRole("textbox")).toHaveCount(0);
  await paint(3, 409);
  await paint(1);
});
