import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProject, deserializeProject, serializeProject } from "@dottery/core";
import { decodeNative, encodeNative } from "@dottery/core/formats";
import { startDaemon } from "@dottery/daemon";
import { expect, test } from "@playwright/test";
import { createDrawingTestProject } from "../src/demo.js";

test("a narrow Beginner inspector saves the full brief by keyboard and includes it in native files", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 820 });
  await page.goto("/?beginner=1&fixture=drawing");
  await page.getByRole("button", { name: "Continue to editor", exact: true }).click();
  await page.getByRole("button", { name: "View panels", exact: true }).click();
  const panel = page.getByRole("region", { name: "Brief dock", exact: true });
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect(panel.getByRole("status")).toContainText("No art brief yet");

  const subject = panel.getByLabel("Subject", { exact: true });
  const purpose = panel.getByRole("combobox", { name: "Purpose", exact: true });
  await subject.fill("  Courier beacon  ");
  await subject.press("Tab");
  await expect(purpose).toBeFocused();
  await purpose.press("End");
  await expect(purpose).toHaveValue("vfx");

  const width = panel.getByLabel("Canvas width", { exact: true });
  const height = panel.getByLabel("Canvas height", { exact: true });
  const save = panel.getByRole("button", { name: "Save brief", exact: true });
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await width.fill("24");
  await save.press("Enter");
  await expect(height).toBeFocused();
  await expect(undo).toBeDisabled();
  await height.fill("32");
  await panel.getByLabel("Style preset", { exact: true }).fill("  Handheld  ");
  await panel.getByLabel("Mood", { exact: true }).fill("Quiet");
  await panel.getByLabel("Color count limit", { exact: true }).fill("12");
  await panel
    .getByRole("combobox", { name: "Light direction", exact: true })
    .selectOption("top-left");
  await panel.getByRole("combobox", { name: "Outline rule", exact: true }).selectOption("colored");
  await panel.getByLabel("Shading levels", { exact: true }).fill("3");
  await panel
    .getByRole("combobox", { name: "Dithering allowed", exact: true })
    .selectOption("false");
  await panel
    .getByRole("combobox", { name: "Camera angle", exact: true })
    .selectOption("three-quarter");
  await panel.getByLabel("Animation needs", { exact: true }).fill("Pulse\nLoop four frames");
  await panel.getByLabel("Do", { exact: true }).fill("  Keep the antenna clear  ");
  await panel.getByLabel("Don’t", { exact: true }).fill("Use gradients");

  await expect
    .poll(() => panel.evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBe(0);
  await save.press("Enter");
  await expect(panel.getByRole("status")).toHaveText("Art brief saved.");
  await expect(subject).toHaveValue("Courier beacon");

  await page.getByText("File", { exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Save as \.dottery/ }).click();
  const path = await (await download).path();
  if (!path) throw new Error("Expected native project download");
  expect(decodeNative(await readFile(path)).artBrief).toEqual({
    subject: "Courier beacon",
    purpose: "vfx",
    canvasSize: { width: 24, height: 32 },
    colorLimit: 12,
    stylePreset: "Handheld",
    lightDirection: "top-left",
    mood: "Quiet",
    outlineRule: "colored",
    shadingLevels: 3,
    ditheringAllowed: false,
    cameraAngle: "three-quarter",
    animationNeeds: "Pulse\nLoop four frames",
    doNotes: "Keep the antenna clear",
    dontNotes: "Use gradients",
  });

  await subject.fill("Local edit");
  await subject.press("Enter");
  await page.getByRole("button", { name: "Close panels", exact: true }).click();
  await undo.click();
  await page.getByRole("button", { name: "View panels", exact: true }).click();
  await expect(subject).toHaveValue("Courier beacon");
  await subject.fill("Uncommitted draft");

  const replacement = createProject({
    ...createDrawingTestProject(),
    id: "brief-replacement",
    artBrief: { subject: "Imported brief" },
  });
  await page.getByText("File", { exact: true }).click();
  const file = page.waitForEvent("filechooser");
  await page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Open project", exact: true }).click();
  await (await file).setFiles({
    name: "replacement.dottery",
    mimeType: "application/zip",
    buffer: Buffer.from(encodeNative(replacement)),
  });
  await expect(page.getByRole("button", { name: "More", exact: true })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: "View panels", exact: true }).click();
  await expect(subject).toHaveValue("Imported brief");
});

test("Beginner More keeps a brief draft while hiding its controls", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 820 });
  await page.goto("/?beginner=1&fixture=drawing");
  await page.getByRole("button", { name: "Continue to editor", exact: true }).click();
  await page.getByRole("button", { name: "View panels", exact: true }).click();
  const more = page.getByRole("button", { name: "More", exact: true });
  await more.press("Enter");
  const panel = page.getByRole("region", { name: "Brief dock", exact: true });
  const subject = panel.getByRole("textbox", { name: "Subject", exact: true });
  await subject.fill("Courier in the rain");
  const input = await subject.elementHandle();

  await more.press("Enter");
  await expect(panel).toHaveCount(0);
  expect(
    await input.evaluate((element) => {
      element.focus();
      return element.matches(":focus");
    }),
  ).toBe(false);
  await expect(more).toBeFocused();
  await more.press("Enter");
  await expect(subject).toHaveValue("Courier in the rain");
  await expect(panel.getByRole("status")).toHaveText("Unsaved changes.");
  await panel.getByRole("button", { name: "Save brief", exact: true }).press("Enter");
  await expect(panel.getByRole("status")).toHaveText("Art brief saved.");
});

test("a shared brief preserves a dirty draft after an AI edit and syncs on reload and Undo", async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Expected the editor URL");
  const directory = await mkdtemp(join(tmpdir(), "dottery-e12-brief-"));
  const daemon = await startDaemon({
    port: 0,
    configPath: join(directory, "daemon.json"),
    allowedOrigins: [new URL(baseURL).origin],
  });
  try {
    const project = createProject({ ...createDrawingTestProject(), id: "editor-brief" });
    const projectPath = `/api/projects/${project.id}`;
    async function request(path: string, body?: unknown) {
      const response = await fetch(`${daemon.url}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      expect(response.ok).toBe(true);
      return response.json();
    }
    function update(command: unknown) {
      return request(`${projectPath}/commands`, { origin: "ai:brief-acceptance", command });
    }
    async function readBrief() {
      return deserializeProject((await request(projectPath)).snapshot).artBrief;
    }
    await request("/api/projects", { snapshot: serializeProject(project) });
    await page.addInitScript(() => {
      const send = WebSocket.prototype.send;
      let holdBrief = false;
      window.addEventListener("hold-brief-edit", () => {
        holdBrief = true;
      });
      WebSocket.prototype.send = function (data) {
        if (holdBrief && typeof data === "string" && data.includes('"type":"SetArtBrief"')) {
          holdBrief = false;
          window.addEventListener("release-brief-edit", () => send.call(this, data), {
            once: true,
          });
          return;
        }
        send.call(this, data);
      };
    });
    await page.goto(`/?daemon=${encodeURIComponent(daemon.url)}&project=${project.id}`);
    await expect(page.getByRole("status", { name: "Document connection" })).toHaveText(
      "Shared document",
    );
    const panel = page.getByRole("region", { name: "Brief dock", exact: true });
    const subject = panel.getByLabel("Subject", { exact: true });
    const save = panel.getByRole("button", { name: "Save brief", exact: true });
    const reload = panel.getByRole("button", { name: "Reload saved brief", exact: true });
    await update({ type: "SetArtBrief", params: { brief: { subject: "First AI brief" } } });
    await expect(subject).toHaveValue("First AI brief");

    await subject.fill("Keep my draft");
    await update({
      type: "SetSpriteProperties",
      params: { spriteId: "sample-sprite", name: "Unrelated sprite edit" },
    });
    await expect(page.locator(".document-tab")).toContainText("Unrelated sprite edit");
    await expect(subject).toHaveValue("Keep my draft");
    await expect(save).toBeEnabled();

    await update({ type: "SetArtBrief", params: { brief: { subject: "New AI brief" } } });
    await expect(panel.getByRole("status")).toContainText("saved brief changed");
    await expect(save).toBeDisabled();
    await expect(subject).toHaveValue("Keep my draft");
    await reload.press("Enter");
    await expect(subject).toHaveValue("New AI brief");

    // Delay the browser command at the transport boundary, after its local stale check.
    await subject.fill("In-flight draft");
    await page.evaluate(() => window.dispatchEvent(new Event("hold-brief-edit")));
    await save.click();
    await expect(panel.getByRole("status")).toContainText("Saving art brief");
    await update({ type: "SetArtBrief", params: { brief: { subject: "Later AI brief" } } });
    await page.evaluate(() => window.dispatchEvent(new Event("release-brief-edit")));
    await expect(panel.getByRole("status")).toContainText("saved brief changed");
    await expect(subject).toHaveValue("In-flight draft");
    expect(await readBrief()).toEqual({ subject: "Later AI brief" });
    await reload.press("Enter");
    await expect(subject).toHaveValue("Later AI brief");

    await subject.fill("");
    await save.click();
    await expect(panel.getByRole("status")).toContainText("No art brief yet");
    expect(await readBrief()).toBeUndefined();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(subject).toHaveValue("Later AI brief");
    expect(await readBrief()).toEqual({ subject: "Later AI brief" });
  } finally {
    await daemon.close();
    await rm(directory, { recursive: true, force: true });
  }
});
