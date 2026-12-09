import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  aiReviewStateSchema,
  createProject,
  deserializeProject,
  type RGBA,
  serializeProject,
} from "@dottery/core";
import { renderFrames } from "@dottery/core/formats";
import { startDaemon } from "@dottery/daemon";
import { test as browserTest, expect, type Locator } from "@playwright/test";
import { createDrawingTestProject } from "../src/demo.js";

type ReviewProject = {
  url: string;
  read: () => Promise<{ snapshot: string; revision: number }>;
  state: () => Promise<ReturnType<typeof aiReviewStateSchema.parse>>;
  ai: (body: unknown) => Promise<unknown>;
  paint: (x: number, expectedStatus?: number) => Promise<unknown>;
  propose: (label: string, pixels: { x: number; y: number; color: RGBA }[]) => Promise<unknown>;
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
        propose: (label, pixels) =>
          request(`${path}/proposals`, {
            type: "propose",
            spriteId: "sample-sprite",
            frame: 0,
            label,
            expectedAiEpoch: 0,
            operations: [
              {
                type: "SetPixels",
                params: {
                  target: { spriteId: "sample-sprite", layerId: "sample-layer", frameIndex: 0 },
                  pixels,
                },
              },
            ],
          }),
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

function canvasLocation(canvas: Locator, x: number, y: number) {
  return canvas.evaluate(
    (node: HTMLCanvasElement, { x, y }) => {
      const rect = node.getBoundingClientRect();
      const scale = Number(node.dataset.pixelScale);
      const dpr = Number(node.dataset.dpr);
      return {
        x: rect.x + (Number(node.dataset.originX) + (x + 0.5) * scale) / dpr,
        y: rect.y + (Number(node.dataset.originY) + (y + 0.5) * scale) / dpr,
      };
    },
    { x, y },
  );
}

function canvasColor(canvas: Locator, x: number, y: number, offset = 0.5) {
  return canvas.evaluate(
    (node: HTMLCanvasElement, { x, y, offset }) => {
      const scale = Number(node.dataset.pixelScale);
      const left = Number(node.dataset.originX) + Math.floor((x + offset) * scale);
      const top = Number(node.dataset.originY) + Math.floor((y + offset) * scale);
      const pixel = node.getContext("2d")?.getImageData(left, top, 1, 1).data;
      return pixel && [...pixel];
    },
    { x, y, offset },
  );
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

test("places a pixel pin and reverse-dragged area in the guide, then resolves and clears pins", async ({
  page,
  reviewProject,
}, info) => {
  const { read, url } = reviewProject;
  const initial = await read();
  const pinRevisions: unknown[] = [];
  page.on("websocket", (socket) =>
    socket.on("framesent", ({ payload }) => {
      if (typeof payload !== "string") return;
      const request = JSON.parse(payload) as {
        command?: { type: string };
        expectedRevision?: number;
      };
      if (request.command?.type === "AddCanvasPin") pinRevisions.push(request.expectedRevision);
    }),
  );
  await page.goto(`${url}&zoom=16`);
  const canvas = page.getByTestId("sprite-canvas");
  await expect(canvas).toHaveAttribute("data-zoom", "16");
  await page.getByRole("button", { name: "Pin tool" }).click();
  const pixel = await canvasLocation(canvas, 2, 3);
  await page.mouse.click(pixel.x, pixel.y);
  const add = page.getByRole("dialog", { name: "Add canvas pin" });
  await expect(add.getByRole("spinbutton", { name: "X", exact: true })).toHaveValue("2");
  await expect(add.getByRole("spinbutton", { name: "Y", exact: true })).toHaveValue("3");
  await add.getByRole("combobox", { name: "Preset label" }).selectOption("wrong-color");
  const tag = add.getByRole("textbox", { name: "Short tag (optional)" });
  await expect(tag).toHaveAttribute("maxlength", "40");
  await tag.fill("Jacket");
  await page.screenshot({ path: info.outputPath("e17-pin-form.png") });
  await add.getByRole("button", { name: "Add pin" }).click();
  await expect(add).toHaveCount(0);
  await expect.poll(async () => (await read()).revision).toBe(initial.revision + 1);
  const first = deserializeProject((await read()).snapshot);
  const guide = first.sprites[0]?.layers.find((layer) => layer.pins?.length);
  expect(guide).toMatchObject({
    isGuide: true,
    pins: [{ label: "wrong-color", frame: 0, x: 2, y: 3, width: 1, height: 1, tag: "Jacket" }],
  });

  const from = await canvasLocation(canvas, 10, 10);
  const to = await canvasLocation(canvas, 5, 7);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y);
  await page.mouse.up();
  await expect(add.getByRole("spinbutton", { name: "Width" })).toHaveValue("6");
  await expect(add.getByRole("spinbutton", { name: "Height" })).toHaveValue("4");
  await add.getByRole("combobox", { name: "Preset label" }).selectOption("fix-shape");
  await add.getByRole("button", { name: "Add pin" }).click();
  await expect.poll(async () => (await read()).revision).toBe(initial.revision + 2);
  expect(pinRevisions).toEqual([initial.revision, initial.revision + 1]);
  await page.mouse.move(0, 0);
  await expect.poll(() => canvasColor(canvas, 5, 7, 0)).toEqual([239, 191, 130, 255]);
  await page.screenshot({ path: info.outputPath("e17-canvas-pins.png") });

  const saved = deserializeProject((await read()).snapshot);
  expect(saved.sprites[0]?.layers.find(({ id }) => id === guide?.id)?.pins).toMatchObject([
    { label: "wrong-color", frame: 0, x: 2, y: 3, width: 1, height: 1, resolved: false },
    { label: "fix-shape", frame: 0, x: 5, y: 7, width: 6, height: 4, resolved: false },
  ]);
  expect(renderFrames(saved, "sample-sprite")[0]?.image).toEqual(
    renderFrames(deserializeProject(initial.snapshot), "sample-sprite")[0]?.image,
  );

  await page.mouse.click(pixel.x, pixel.y);
  const details = page.getByRole("dialog", { name: "Canvas pins" });
  await expect(details.getByText("Wrong color")).toBeVisible();
  await details
    .getByRole("listitem")
    .filter({ hasText: "Wrong color" })
    .getByRole("button", { name: "Mark resolved" })
    .click();
  await expect(details.getByText("Resolved", { exact: true })).toBeVisible();
  await details.getByRole("button", { name: "Clear all pins" }).click();
  await expect(details.getByText("No pins on this sprite.")).toBeVisible();
  await details.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect
    .poll(async () => {
      const project = deserializeProject((await read()).snapshot);
      return project.sprites[0]?.layers
        .find(({ id }) => id === guide?.id)
        ?.pins?.map((pin) => pin.resolved);
    })
    .toEqual([true, false]);
});

test("compares an exact ghost on the canvas, accepts once, and rejects without applying", async ({
  page,
  reviewProject,
}, info) => {
  const { paint, propose, read, state, url } = reviewProject;
  await paint(1);
  const committed = await read();
  const red = [255, 0, 0, 255];
  const blue = [0, 0, 255, 255];
  await page.goto(`${url}&zoom=12`);
  const canvas = page.getByTestId("sprite-canvas");
  await expect(canvas).toHaveAttribute("data-zoom", "12");
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  await expect.poll(() => canvasColor(canvas, 1, 0)).toEqual(red);
  const clearColor = await canvasColor(canvas, 3, 1);
  await propose("Recolor the sprite", [
    { x: 1, y: 0, color: { r: 0, g: 0, b: 0, a: 0 } },
    { x: 3, y: 1, color: { r: 0, g: 0, b: 255, a: 255 } },
  ]);

  const card = page.getByRole("region", { name: "AI change proposal" });
  await expect(card.getByRole("button", { name: "Ghost" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => canvasColor(canvas, 1, 0)).not.toEqual(red);
  await expect.poll(() => canvasColor(canvas, 3, 1)).not.toEqual(clearColor);
  expect(await canvasColor(canvas, 3, 1)).not.toEqual(blue);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: info.outputPath("e17-proposal-ghost.png") });
  await page.setViewportSize({ width: 375, height: 760 });
  await expect(card.getByRole("button", { name: "Accept" })).toBeInViewport({ ratio: 1 });
  await expect
    .poll(async () => {
      const art = await canvas.boundingBox();
      const controls = await card.boundingBox();
      return !!art && !!controls && art.y + art.height <= controls.y + 1;
    })
    .toBe(true);
  await page.screenshot({ path: info.outputPath("e17-proposal-narrow.png") });
  await page.setViewportSize({ width: 1101, height: 801 });

  await card.getByRole("button", { name: "Before" }).click();
  await expect.poll(() => canvasColor(canvas, 1, 0)).toEqual(red);
  await card.getByRole("button", { name: "After" }).click();
  await expect.poll(() => canvasColor(canvas, 3, 1)).toEqual(blue);
  const untouched = await canvasLocation(canvas, 8, 8);
  await page.mouse.click(untouched.x, untouched.y);
  expect(await read()).toEqual(committed);
  await card.getByRole("button", { name: "Accept" }).click();
  await expect(card).toHaveCount(0);
  await expect.poll(async () => (await read()).revision).toBe(committed.revision + 1);
  expect((await state()).proposal?.decision).toBe("accepted");
  await expect.poll(() => canvasColor(canvas, 3, 1)).toEqual(blue);

  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.click();
  await expect.poll(async () => (await read()).snapshot).toBe(committed.snapshot);
  await expect.poll(() => canvasColor(canvas, 1, 0)).toEqual(red);
  const restored = await read();
  await propose("Try another color", [{ x: 1, y: 0, color: { r: 0, g: 255, b: 0, a: 255 } }]);
  await card.getByRole("button", { name: "Reject" }).click();
  await expect(card).toHaveCount(0);
  expect((await state()).proposal?.decision).toBe("rejected");
  expect(await read()).toEqual(restored);
  await expect.poll(() => canvasColor(canvas, 1, 0)).toEqual(red);
});
