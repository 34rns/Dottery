import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditTrail, deserializeProject, serializeProject } from "@dottery/core";
import { History } from "@dottery/core/commands";
import { decodeNative, decodePng, encodeNative, renderFrames } from "@dottery/core/formats";
import { startDaemon } from "@dottery/daemon";
import { test as browserTest, type Download, expect } from "@playwright/test";
import { createDrawingTestProject } from "../src/demo.js";

const test = browserTest.extend<{
  shared: {
    url: string;
    paint: (origin: string, label: string, x: number) => Promise<void>;
    read: () => Promise<{ revision: number; snapshot: string }>;
  };
}>({
  shared: async ({ baseURL }, use) => {
    if (!baseURL) throw new Error("Missing editor URL");
    const directory = await mkdtemp(join(tmpdir(), "dottery-replay-"));
    const daemon = await startDaemon({
      port: 0,
      configPath: join(directory, "daemon.json"),
      allowedOrigins: [new URL(baseURL).origin],
    });
    const project = createDrawingTestProject();
    const path = `/api/projects/${project.id}`;
    async function request(route: string, body?: unknown) {
      const reply = await fetch(`${daemon.url}${route}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          authorization: `Bearer ${daemon.token}`,
          "content-type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      expect(reply.ok).toBe(true);
      return reply.json();
    }
    try {
      await request("/api/projects", { snapshot: serializeProject(project) });
      await use({
        url: `/?daemon=${encodeURIComponent(daemon.url)}&project=${project.id}`,
        read: () => request(path),
        async paint(origin, label, x) {
          await request(`${path}/commands`, {
            origin,
            label,
            command: {
              type: "SetPixels",
              params: {
                target: { spriteId: "sample-sprite", layerId: "sample-layer", frameIndex: 0 },
                pixels: [{ x, y: 0, color: { r: 255, g: 0, b: 0, a: 255 } }],
              },
            },
          });
        },
      });
    } finally {
      await daemon.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
});

async function bytes(download: Download) {
  const path = await download.path();
  if (!path) throw new Error("Missing replay download");
  return readFile(path);
}

test("standalone Save continues an opened audit through drawing, Undo and Redo", async ({
  page,
}) => {
  const project = createDrawingTestProject();
  const sprite = project.sprites[0];
  if (!sprite) throw new Error("Missing test sprite");
  sprite.name = "Audited drawing";
  const audit = new AuditTrail(project);
  const patch = new History(project).execute({
    type: "SetPixels",
    params: {
      target: { spriteId: "sample-sprite", layerId: "sample-layer", frameIndex: 0 },
      pixels: [{ x: 0, y: 0, color: { r: 255, g: 0, b: 0, a: 255 } }],
    },
  });
  audit.append(project, patch, {
    revision: 1,
    timestamp: "2026-12-09T12:00:00.000Z",
    origin: "ai:brush",
    label: "Start the outline",
  });
  await page.goto("/?fixture=drawing&zoom=16");
  await page.getByText("File", { exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Open project", exact: true }).click();
  await (await chooser).setFiles({
    name: "audited.dottery",
    mimeType: "application/zip",
    buffer: Buffer.from(encodeNative({ ...project, audit: audit.data })),
  });
  await expect(page.locator(".document-tab")).toHaveText("Audited drawing");
  const canvas = page.getByTestId("sprite-canvas");
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeDisabled();
  await page.getByRole("button", { name: "Pencil", exact: true }).click();
  const point = await canvas.evaluate((node: HTMLCanvasElement) => {
    const rect = node.getBoundingClientRect();
    const offset = 2.5 * Number(node.dataset.pixelScale);
    const dpr = Number(node.dataset.dpr);
    return {
      x: rect.x + (Number(node.dataset.originX) + offset) / dpr,
      y: rect.y + (Number(node.dataset.originY) + offset) / dpr,
    };
  });
  await page.mouse.click(point.x, point.y);
  await undo.click();
  await page.getByRole("button", { name: "Redo", exact: true }).click();

  await page.getByText("File", { exact: true }).click();
  const native = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Save as \.dottery/ }).click();
  const saved = new AuditTrail(decodeNative(await bytes(await native)));
  expect(saved.entries.map(({ revision, origin }) => [revision, origin])).toEqual([
    [1, "ai:brush"],
    [2, "user"],
    [3, "user"],
    [4, "user"],
  ]);
  expect(saved.entries.slice(-2).map(({ label }) => label)).toEqual(["Undo", "Redo"]);
  const localPixel = (revision: number) => {
    const image = renderFrames(saved.projectAt(revision), "sample-sprite", { frames: [0] })[0]
      ?.image;
    const offset = (2 * sprite.width + 2) * 4;
    return [...(image?.data.slice(offset, offset + 4) ?? [])];
  };
  expect([1, 2, 3, 4].map(localPixel)).toEqual([
    [0, 0, 0, 0],
    [54, 90, 90, 255],
    [0, 0, 0, 0],
    [54, 90, 90, 255],
  ]);
});

test("browses exact AI and user revisions, plays them, and downloads the making-of", async ({
  page,
  shared,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await shared.paint("ai:brush", "Place the first pixel", 0);
  await page.goto(shared.url);
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Making-of replay" });
  const first = panel.getByRole("button", { name: /Revision 1.*AI.*Place the first pixel/i });
  await expect(first).toBeVisible();

  await shared.paint("user", "Place the second pixel", 1);
  const second = panel.getByRole("button", { name: /Revision 2.*User.*Place the second pixel/i });
  await expect(second).toBeVisible();
  await expect(first).toHaveAttribute("aria-current", "true");
  await first.click();
  const firstImage = panel.getByRole("img", { name: "Artwork at revision 1" });
  await expect(firstImage).toHaveCSS("image-rendering", "pixelated");
  const firstSrc = await firstImage.getAttribute("src");
  const firstPixels = decodePng(Buffer.from(firstSrc?.split(",")[1] ?? "", "base64"));
  expect([...firstPixels.data.slice(0, 8)]).toEqual([255, 0, 0, 255, 0, 0, 0, 0]);
  expect((await shared.read()).revision).toBe(2);

  await panel.getByRole("combobox", { name: "Replay speed" }).selectOption("2");
  await panel.getByRole("button", { name: "Play replay" }).click();
  await expect(second).toHaveAttribute("aria-current", "true");
  const finalImage = panel.getByRole("img", { name: "Artwork at revision 2" });
  const finalSrc = await finalImage.getAttribute("src");
  const current = await shared.read();
  const expected = renderFrames(deserializeProject(current.snapshot), "sample-sprite", {
    frames: [0],
  })[0]?.image;
  expect(decodePng(Buffer.from(finalSrc?.split(",")[1] ?? "", "base64"))).toEqual(expected);

  const gif = page.waitForEvent("download");
  const gifRequest = page.waitForRequest(
    (request) => request.method() === "POST" && request.url().endsWith("/audit"),
  );
  await panel.getByRole("button", { name: "Download GIF" }).click();
  expect((await gifRequest).postDataJSON()).toMatchObject({ format: "gif", speed: 2 });
  expect((await bytes(await gif)).toString("ascii", 0, 6)).toBe("GIF89a");

  await panel.getByRole("button", { name: "Download PNG sequence" }).click();
  const links = panel.getByRole("list", { name: "Replay files" }).getByRole("link", {
    name: /\.(png|zip)$/u,
  });
  await expect(links.last()).toBeVisible();
  const sequence = page.waitForEvent("download");
  await links.last().click();
  const file = await sequence;
  const data = await bytes(file);
  if (file.suggestedFilename().endsWith(".zip")) {
    expect(data.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  } else {
    expect(file.suggestedFilename()).toMatch(/\.png$/u);
    expect(decodePng(data)).toEqual(expected);
  }
  expect((await shared.read()).revision).toBe(2);

  await panel.getByRole("button", { name: "Close" }).click();
  await page.getByText("File", { exact: true }).click();
  const native = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Save as \.dottery/ }).click();
  const saved = decodeNative(await bytes(await native));
  expect(saved.audit?.entries.map(({ origin, label }) => [origin, label])).toEqual([
    ["ai:brush", "Place the first pixel"],
    ["user", "Place the second pixel"],
  ]);
});

test("requires restore confirmation, keeps it undoable, and leaves STOP visible at 280px", async ({
  page,
  shared,
}) => {
  await shared.paint("ai:brush", "First pixel", 0);
  await shared.paint("user", "Second pixel", 1);
  await page.setViewportSize({ width: 280, height: 760 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${shared.url}&beginner`);
  await page.getByTestId("sprite-canvas").focus();
  await page.keyboard.press("Tab");
  await expect(page.locator(".editor-shell")).toHaveAttribute("data-panels-hidden", "true");
  const opener = page.getByRole("button", { name: "Replay", exact: true });
  const stop = page.getByRole("button", { name: "STOP AI", exact: true });
  await expect(opener).toBeInViewport({ ratio: 1 });
  await opener.click();
  const panel = page.getByRole("complementary", { name: "Making-of replay" });
  await expect(stop).toBeInViewport({ ratio: 1 });
  await expect(panel.getByRole("button", { name: "Play replay" })).toBeDisabled();
  await panel.getByRole("button", { name: /Revision 1.*First pixel/i }).click();
  const restore = panel.getByRole("button", { name: "Restore revision 1", exact: true });

  page.once("dialog", (dialog) => void dialog.dismiss());
  await restore.click();
  expect((await shared.read()).revision).toBe(2);

  const restoreRequest = page.waitForRequest(
    (request) => request.method() === "POST" && request.url().endsWith("/audit"),
  );
  page.once("dialog", (dialog) => void dialog.accept());
  await restore.click();
  expect((await restoreRequest).postDataJSON()).toEqual({
    type: "restore",
    revision: 1,
    expectedRevision: 2,
  });
  await expect(panel.getByText("Restored revision 1.", { exact: true })).toBeVisible();
  const restored = await shared.read();
  expect(restored.revision).toBe(3);
  const pixels = renderFrames(deserializeProject(restored.snapshot), "sample-sprite", {
    frames: [0],
  })[0]?.image.data;
  expect([...(pixels?.slice(0, 8) ?? [])]).toEqual([255, 0, 0, 255, 0, 0, 0, 0]);
  await panel.getByRole("button", { name: "Close" }).focus();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(opener).toBeFocused();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => (await shared.read()).revision).toBe(4);
  const undone = await shared.read();
  const finalPixels = renderFrames(deserializeProject(undone.snapshot), "sample-sprite", {
    frames: [0],
  })[0]?.image.data;
  expect([...(finalPixels?.slice(0, 8) ?? [])]).toEqual([255, 0, 0, 255, 255, 0, 0, 255]);
  await stop.click();
  await expect(page.getByRole("button", { name: "Resume AI", exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(opener).toBeInViewport({ ratio: 1 });
});
