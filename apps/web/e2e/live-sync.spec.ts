import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCel,
  createFrame,
  createLayer,
  createProject,
  createRgbaBuffer,
  createSprite,
  deserializeProject,
  serializeProject,
} from "@dottery/core";
import { decodePng, encodeNative, encodePng } from "@dottery/core/formats";
import { type DaemonHandle, startDaemon } from "@dottery/daemon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, type Page, test } from "@playwright/test";
import { createDrawingTestProject } from "../src/demo.js";

let daemon: DaemonHandle, directory: string;
test.beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "dottery-p17-e2e-"));
  daemon = await startDaemon({
    port: 0,
    configPath: join(directory, "daemon.json"),
    allowedOrigins: ["http://127.0.0.1:4173"],
    inboxPath: join(directory, "inbox"),
    watchInbox: true,
  });
});
test.afterAll(async () => {
  await daemon?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function request(path: string, body?: unknown) {
  const response = await fetch(`${daemon.url}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  expect(response.ok).toBe(true);
  return response;
}

async function pixel(page: Page, x: number, y: number) {
  return page.getByTestId("sprite-canvas").evaluate(
    (canvas: HTMLCanvasElement, point) => {
      const scale = Number(canvas.dataset.pixelScale);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No canvas context");
      return [
        ...context.getImageData(
          Number(canvas.dataset.originX) + point.x * scale + Math.floor(scale / 2),
          Number(canvas.dataset.originY) + point.y * scale + Math.floor(scale / 2),
          1,
          1,
        ).data,
      ];
    },
    { x, y },
  );
}

async function point(page: Page, x: number, y: number) {
  const canvas = page.getByTestId("sprite-canvas");
  return canvas.evaluate(
    (node: HTMLCanvasElement, position) => {
      const bounds = node.getBoundingClientRect();
      const scale = Number(node.dataset.pixelScale);
      return {
        x:
          bounds.x +
          ((Number(node.dataset.originX) + (position.x + 0.5) * scale) * bounds.width) / node.width,
        y:
          bounds.y +
          ((Number(node.dataset.originY) + (position.y + 0.5) * scale) * bounds.height) /
            node.height,
      };
    },
    { x, y },
  );
}

test("MCP editor controls reach the browser without advancing artwork history", async ({
  page,
}) => {
  const base = createDrawingTestProject();
  const [source] = base.sprites;
  if (!source) throw new Error("Missing drawing fixture");
  const initial = createProject({
    ...base,
    id: "e11-editor-controls",
    sprites: [
      createSprite({ ...source, frames: [createFrame({ index: 0 }), createFrame({ index: 1 })] }),
    ],
  });
  await request("/api/projects", { snapshot: serializeProject(initial) });
  await page.goto(`/?daemon=${encodeURIComponent(daemon.url)}&project=${initial.id}&zoom=16`);
  await expect(page.getByRole("status", { name: "Document connection" })).toHaveText(
    "Shared document",
  );
  const client = new Client({ name: "editor-control-acceptance", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      "../../packages/mcp/dist/main.js",
      "--daemon-url",
      daemon.url,
      "--config",
      join(directory, "daemon.json"),
      "--name",
      "editor-control-test",
    ],
  });
  const target = { project_id: initial.id, sprite_id: source.id };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({
      name: `dottery_${name}`,
      arguments: { project_id: initial.id, ...args },
    });
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
    return result.structuredContent;
  };
  try {
    await client.connect(transport);
    const capabilities = await call("get_capabilities", { sprite_id: source.id });
    expect(capabilities).toMatchObject({
      limits: { max_batch_operations: 10000 },
      state: { revision: 0 },
    });
    await call("set_active_tool", { tool: "eraser" });
    await expect(page.getByRole("button", { name: "Eraser", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await call("set_tool_options", { size: 5, pixel_perfect: true });
    await expect(page.getByLabel("Brush size", { exact: true })).toHaveValue("5");
    const canvas = page.getByTestId("sprite-canvas");
    await call("set_zoom", { zoom: 8 });
    await expect(canvas).toHaveAttribute("data-zoom", "8");
    const origin = Number(await canvas.getAttribute("data-origin-x"));
    await call("pan_view", { dx: 20, dy: 0 });
    await expect
      .poll(async () => Number(await canvas.getAttribute("data-origin-x")))
      .toBeGreaterThan(origin);
    await call("set_grid", { visible: false });
    await expect(page.getByLabel("Pixel grid", { exact: true })).not.toBeChecked();
    await call("set_grid", {
      guide: {
        enabled: true,
        spacing_x: 8,
        spacing_y: 12,
        offset_x: -1_000_000,
        offset_y: 1_000_000,
      },
    });
    await expect(page.getByLabel("Guide grid", { exact: true })).toBeChecked();
    await expect(page.getByLabel("Guide offset X", { exact: true })).toHaveValue("-1000000");
    await expect(page.getByLabel("Guide offset Y", { exact: true })).toHaveValue("1000000");
    await call("timeline_scrub", { ...target, frame: 1 });
    await expect(page.getByTestId("active-frame")).toHaveText("2");
    await call("timeline_play", target);
    await expect(page.getByRole("button", { name: "Pause animation", exact: true })).toBeVisible();
    await call("timeline_pause", target);
    await expect(page.getByRole("button", { name: "Play animation", exact: true })).toBeVisible();
    await call("set_timeline_options", { ...target, loop: false, speed: 2 });
    const timeline = page.getByRole("region", { name: "Animation timeline", exact: true });
    await expect(timeline.getByLabel("Loop", { exact: true })).not.toBeChecked();
    await expect(timeline.getByLabel("Playback speed", { exact: true })).toHaveValue("2");
    await call("set_active_target", { ...target, layer: "sample-layer", frame: 0 });
    await expect(page.getByTestId("active-frame")).toHaveText("1");
    await call("set_active_target", { ...target, layer: "sample-layer", frame: 1 });
    await expect(page.getByTestId("active-frame")).toHaveText("2");
    await call("set_onion_skin", { enabled: true, previous: 32, next: 1, position: "under" });
    await call("fit_canvas");
    await expect(canvas).not.toHaveAttribute("data-zoom", "8");
    await call("set_editor_settings", { theme: "light", reduced_motion: true });
    await expect(page.locator(".editor-shell")).toHaveAttribute("data-theme", "light");
    expect(await call("get_editor_settings")).toMatchObject({
      settings: { theme: "light", reduced_motion: true },
    });
    const document = await (await request(`/api/projects/${initial.id}`)).json();
    expect(document).toMatchObject({ revision: 0, history: { undoCount: 0, redoCount: 0 } });
  } finally {
    await client.close();
  }
});

test("a native file already loaded in the daemon opens as an explicitly approved shared copy", async ({
  page,
}) => {
  const initial = createProject({ ...createDrawingTestProject(), id: "e9-shared-open" });
  await request("/api/projects", { snapshot: serializeProject(initial) });
  await page.goto(`/?beginner=1&daemon=${encodeURIComponent(daemon.url)}&project=${initial.id}`);
  await expect(page.getByRole("status", { name: "Document connection" })).toHaveText(
    "Shared document",
  );
  const file = page.waitForEvent("filechooser");
  await page.getByText("File", { exact: true }).click();
  await page.getByRole("button", { name: "Open project", exact: true }).click();
  let copyPrompt = "";
  page.once("dialog", async (dialog) => {
    copyPrompt = dialog.message();
    await dialog.accept();
  });
  await (await file).setFiles({
    name: "duplicate.dottery",
    mimeType: "application/zip",
    buffer: Buffer.from(encodeNative(initial)),
  });
  await expect.poll(() => copyPrompt, { timeout: 3500 }).toMatch(/open.*as a copy/i);
  await expect.poll(() => new URL(page.url()).searchParams.get("project")).not.toBe(initial.id);
  const copyId = new URL(page.url()).searchParams.get("project");
  if (!copyId) throw new Error("Missing copied shared project ID");
  const original = await (await request(`/api/projects/${initial.id}`)).json();
  const copied = await (await request(`/api/projects/${copyId}`)).json();
  expect(original.revision).toBe(0);
  expect(deserializeProject(copied.snapshot).sprites).toEqual(initial.sprites);
  await page.reload();
  await expect(page.getByRole("status", { name: "Document connection" })).toHaveText(
    "Shared document",
  );
  expect(new URL(page.url()).searchParams.get("project")).toBe(copyId);
});

test("the shared tour advances after an acknowledged edit receives its resync snapshot", async ({
  page,
}) => {
  const base = createDrawingTestProject();
  const [source] = base.sprites;
  if (!source) throw new Error("Missing tour sprite fixture");
  const initial = createProject({
    ...base,
    id: "e9-tour-resync",
    sprites: [
      createSprite({
        ...source,
        width: 384,
        height: 384,
        cels: [
          createCel({ layerId: "sample-layer", frameIndex: 0, buffer: createRgbaBuffer(384, 384) }),
        ],
      }),
    ],
  });
  await request("/api/projects", { snapshot: serializeProject(initial) });
  await page.addInitScript(() => {
    const NativeSocket = window.WebSocket;
    window.WebSocket = class extends NativeSocket {
      override set onmessage(handler: WebSocket["onmessage"]) {
        super.onmessage =
          handler &&
          ((event) => {
            const message = JSON.parse(event.data);
            if (message.type === "snapshot" && message.revision === 3)
              window.setTimeout(() => handler.call(this, event), 450);
            else handler.call(this, event);
          });
      }
    };
  });
  await page.goto(
    `/?beginner=1&daemon=${encodeURIComponent(daemon.url)}&project=${initial.id}&zoom=1`,
  );
  await expect(page.getByRole("status", { name: "Document connection" })).toHaveText(
    "Shared document",
  );
  await page.getByText("Help", { exact: true }).click();
  await page.getByRole("button", { name: "Take the tour", exact: true }).click();
  const sample = await point(page, 190, 190);
  await page.mouse.click(sample.x, sample.y);
  await expect(page.getByText(/Step 2 of 7/i)).toBeVisible();
  await page.getByLabel("Color hex", { exact: true }).fill("#ffffff");
  await page.getByLabel("Color hex", { exact: true }).press("Enter");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText(/Step 4 of 7/i)).toBeVisible();
  await page.getByRole("button", { name: "Add image layer", exact: true }).click();
  await expect(page.getByRole("status", { name: "Document connection" })).toHaveText(
    "Shared document",
  );
  expect((await (await request(`/api/projects/${initial.id}`)).json()).revision).toBe(3);
  await expect(page.getByText(/Step 5 of 7/i)).toBeVisible({ timeout: 3500 });
});

test("the open Inbox tray discovers a new file and adopts it through shared Undo", async ({
  page,
}, info) => {
  const initial = createProject({ ...createDrawingTestProject(), id: "e5-inbox" });
  await request("/api/projects", { snapshot: serializeProject(initial) });
  await page.goto(`/?daemon=${encodeURIComponent(daemon.url)}&project=${initial.id}&zoom=16`);
  await expect(page.getByRole("status", { name: "Document connection" })).toHaveText(
    "Shared document",
  );
  await page.getByText("File", { exact: true }).click();
  await page.getByRole("button", { name: "Inbox", exact: true }).click();
  const inbox = page.getByRole("dialog", { name: "Inbox", exact: true });
  await expect(inbox.getByText(/no images/i)).toBeVisible();
  const pixels = new Uint8ClampedArray([255, 0, 220, 255, 0, 190, 254, 255]);
  const bytes = encodePng({ width: 2, height: 1, data: pixels });
  const path = join(directory, "inbox", "Incoming study.png");
  await writeFile(path, bytes);
  await expect(inbox.getByRole("group", { name: "Incoming study.png", exact: true })).toBeVisible();
  await inbox.screenshot({ path: info.outputPath("inbox.png") });
  await inbox.getByRole("button", { name: "Add as reference" }).click();
  await expect(inbox).toBeHidden();
  await expect(page.getByText("Incoming study", { exact: true })).toBeVisible();
  expect(await readFile(path)).toEqual(Buffer.from(bytes));
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("Incoming study", { exact: true })).toHaveCount(0);
  await page.getByText("File", { exact: true }).click();
  await page.getByRole("button", { name: "Inbox", exact: true }).click();
  await inbox.getByRole("button", { name: "Add as sprite" }).click();
  await expect(inbox).toBeHidden();
  const snapshot = (await (await request(`/api/projects/${initial.id}`)).json()).snapshot;
  const imported = deserializeProject(snapshot).sprites[1];
  expect(imported).toMatchObject({ name: "Incoming study", width: 2, height: 1 });
  expect(imported?.cels[0]?.buffer.data).toEqual(pixels);
});

test("Watch shows intermediate MCP line and fill pixels, then matches the committed export", async ({
  page,
}, testInfo) => {
  const initial = createProject({ ...createDrawingTestProject(), id: "e7-watch" });
  await request("/api/projects", { snapshot: serializeProject(initial) });
  await page.goto(`/?daemon=${encodeURIComponent(daemon.url)}&project=${initial.id}&zoom=16`);
  await expect(page.getByRole("status", { name: "Document connection" })).toHaveText(
    "Shared document",
  );
  const canvas = page.getByTestId("sprite-canvas");
  await expect(canvas).toHaveAttribute("data-zoom", "16");
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
  const watch = page.getByRole("region", { name: "Watch dock", exact: true });
  await watch.getByLabel("Playback speed").selectOption("cinematic");
  await watch.getByLabel("Pixels per second", { exact: true }).fill("12");
  await watch.getByLabel("Lock canvas while AI works").check();

  const client = new Client({ name: "watch-browser-flow", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      "../../packages/mcp/dist/main.js",
      "--daemon-url",
      daemon.url,
      "--config",
      join(directory, "daemon.json"),
      "--name",
      "watch-test",
    ],
  });
  const scope = {
    project_id: initial.id,
    sprite_id: "sample-sprite",
    layer: "sample-layer",
    frame: 0,
  };
  const call = (name: string, args: Record<string, unknown>) =>
    client.callTool({ name: `dottery_${name}`, arguments: args });
  const red = [255, 0, 0, 255];
  const green = [0, 255, 0, 255];
  try {
    await client.connect(transport);
    const line = await call("draw_line", {
      ...scope,
      x1: 14,
      y1: 5,
      x2: 2,
      y2: 5,
      color: "#f00",
      watch: true,
    });
    expect(line.isError, JSON.stringify(line.content)).not.toBe(true);
    await expect.poll(() => pixel(page, 14, 5)).toEqual(red);
    expect(await pixel(page, 2, 5)).not.toEqual(red);
    await expect(page.getByTestId("ai-watch-cursor")).toContainText("watch-test");
    await watch.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(watch.getByRole("button", { name: "Step", exact: true })).toBeEnabled();
    await watch.getByRole("button", { name: "Step", exact: true }).click();
    const lockedPoint = await point(page, 4, 12);
    await page.mouse.click(lockedPoint.x, lockedPoint.y);
    await watch.screenshot({ path: testInfo.outputPath("watch-panel.png") });
    await watch.getByRole("button", { name: "Skip to end", exact: true }).click();
    await expect.poll(() => pixel(page, 2, 5)).toEqual(red);
    await watch.getByLabel("Pixels per second", { exact: true }).fill("48");

    const fillArgs = { ...scope, x: 0, y: 0, color: "#0f0", watch: true };
    await watch.getByRole("button", { name: "Take over", exact: true }).click();
    await expect(watch.getByRole("button", { name: "Resume AI edits", exact: true })).toBeEnabled();
    const rejected = await call("flood_fill", fillArgs);
    expect(rejected.isError).toBe(true);
    await watch.getByRole("button", { name: "Resume AI edits", exact: true }).click();
    await expect(watch.getByRole("button", { name: "Take over", exact: true })).toBeEnabled();
    const filled = await call("flood_fill", fillArgs);
    expect(filled.isError, JSON.stringify(filled.content)).not.toBe(true);
    await expect.poll(() => pixel(page, 0, 0)).toEqual(green);
    expect(await pixel(page, 15, 15)).not.toEqual(green);
    await watch.getByRole("button", { name: "Skip to end", exact: true }).click();
    await expect.poll(() => pixel(page, 15, 15)).toEqual(green);
    await watch.getByRole("button", { name: /watch-test.*draw line/i }).click();
    await expect.poll(() => pixel(page, 15, 15)).not.toEqual(green);
    await watch.getByRole("button", { name: "Skip to end", exact: true }).click();
    await expect.poll(() => pixel(page, 15, 15)).toEqual(green);

    const { project_id, sprite_id } = scope;
    const exported = await call("export_png", { project_id, sprite_id, options: { frames: [0] } });
    const png = (exported.content as Array<{ type: string; data?: string }>).find(
      ({ type }) => type === "image",
    )?.data;
    if (!png) throw new Error("Expected the committed PNG from MCP");
    const expected = decodePng(Buffer.from(png, "base64"));
    const displayed = await canvas.evaluate((node: HTMLCanvasElement) => {
      const context = node.getContext("2d");
      if (!context) throw new Error("No canvas context");
      const scale = Number(node.dataset.pixelScale);
      const x = Number(node.dataset.originX);
      const y = Number(node.dataset.originY);
      const image = context.getImageData(x, y, 16 * scale, 16 * scale);
      return Array.from({ length: 256 }, (_, i) => {
        const offset = ((Math.floor(i / 16) * scale + 1) * image.width + (i % 16) * scale + 1) * 4;
        return [...image.data.slice(offset, offset + 4)];
      }).flat();
    });
    expect(displayed).toEqual([...expected.data]);
    const shared = await (await request(`/api/projects/${initial.id}`)).json();
    expect(shared.history).toMatchObject({ undoCount: 2, undoLabel: "Flood fill" });
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(() => pixel(page, 15, 15)).not.toEqual(green);
    expect(await pixel(page, 2, 5)).toEqual(red);

    await page.getByRole("button", { name: "Fit canvas", exact: true }).click();
    await expect(canvas).not.toHaveAttribute("data-zoom", "16");
    await page.getByLabel("Zoom", { exact: true }).selectOption("64");
    await expect(canvas).toHaveAttribute("data-zoom", "64");
    await watch.getByLabel("Follow AI").check();
    await watch.getByLabel("Pixels per second", { exact: true }).fill("8");
    const originalOrigin = Number(await canvas.getAttribute("data-origin-x"));
    const followed = await call("draw_line", {
      ...scope,
      x1: 14,
      y1: 8,
      x2: 2,
      y2: 8,
      color: "#f00",
      watch: true,
    });
    expect(followed.isError, JSON.stringify(followed.content)).not.toBe(true);
    await expect
      .poll(async () => Number(await canvas.getAttribute("data-origin-x")))
      .toBeLessThan(originalOrigin);
    const firstFollow = Number(await canvas.getAttribute("data-origin-x"));
    await expect
      .poll(async () => Number(await canvas.getAttribute("data-origin-x")))
      .toBeGreaterThan(firstFollow);
  } finally {
    await client.close();
  }
});

test("real MCP stdio draws a sprite in the browser and shares one undo step", async ({ page }) => {
  const initial = createProject({ ...createDrawingTestProject(), id: "p22-mcp" });
  const original = serializeProject(initial);
  await request("/api/projects", { snapshot: original });
  await page.goto(`/?daemon=${encodeURIComponent(daemon.url)}&project=p22-mcp&zoom=16`);
  await expect(page.getByRole("status", { name: "Document connection" })).toHaveText(
    "Shared document",
  );
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
  const client = new Client({ name: "dottery-browser-flow", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      "../../packages/mcp/dist/main.js",
      "--daemon-url",
      daemon.url,
      "--config",
      join(directory, "daemon.json"),
      "--name",
      "browser-test",
    ],
  });
  const project = { project_id: initial.id, sprite_id: "sample-sprite" };
  try {
    await client.connect(transport);
    expect(
      (await client.callTool({ name: "dottery_get_sprite_info", arguments: project }))
        .structuredContent,
    ).toMatchObject({ revision: 0, sprite: { width: 16, height: 16 } });
    expect(
      (
        await client.callTool({
          name: "dottery_draw_from_text",
          arguments: {
            ...project,
            frame: 0,
            layer: "sample-layer",
            x: 2,
            y: 2,
            rows: [".R.", "RRR", ".R."],
            legend: { R: "#ff0000", ".": "#0000" },
          },
        })
      ).structuredContent,
    ).toMatchObject({ revision: 1, history: { undoCount: 1 } });
    await expect(page.getByTestId("sync-status")).toContainText(
      "AI edited · browser-test · revision 1",
    );
    for (const [x, y] of [
      [3, 2],
      [2, 3],
      [3, 3],
      [4, 3],
      [3, 4],
    ] as const)
      await expect.poll(() => pixel(page, x, y)).toEqual([255, 0, 0, 255]);
    expect(await pixel(page, 2, 2)).not.toEqual([255, 0, 0, 255]);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(() => pixel(page, 3, 3)).not.toEqual([255, 0, 0, 255]);
    const state = await (await request("/api/projects/p22-mcp")).json();
    expect(state).toMatchObject({
      revision: 2,
      history: { undoCount: 0, redoCount: 1 },
      snapshot: original,
    });
  } finally {
    await client.close();
  }
});

test("two editors share drawing, AI batches and undo, then resync after a missed revision", async ({
  browser,
}) => {
  const initial = createDrawingTestProject();
  const created = await request("/api/projects", { snapshot: serializeProject(initial) });
  expect((await created.json()).revision).toBe(0);
  const context = await browser.newContext();
  await context.addInitScript(() => {
    const NativeSocket = window.WebSocket;
    const control = { dropNext: false, sockets: [] as WebSocket[] };
    Object.assign(window, { syncControl: control });
    window.WebSocket = class extends NativeSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (String(url).includes("/api/projects/")) {
          control.sockets.push(this);
          this.addEventListener("message", (event) => {
            if (control.dropNext && JSON.parse(String(event.data)).type === "patch") {
              control.dropNext = false;
              event.stopImmediatePropagation();
            }
          });
        }
      }
    };
  });
  const first = await context.newPage(),
    second = await context.newPage();
  const errors: string[] = [];
  first.on("pageerror", (error) => errors.push(error.message));
  second.on("pageerror", (error) => errors.push(error.message));
  const path = `/?daemon=${encodeURIComponent(daemon.url)}&project=sample-project&zoom=16`;
  try {
    for (const page of [first, second]) {
      await page.goto(path);
      await expect(page.getByRole("status", { name: "Document connection" })).toHaveText(
        "Shared document",
      );
      await page.getByLabel("Pixel grid", { exact: true }).uncheck();
      await expect(page.getByTestId("sprite-canvas")).toHaveAttribute("data-zoom", "16");
    }
    await first.getByRole("button", { name: "Pencil", exact: true }).click();
    const position = await point(first, 2, 2);
    await first.mouse.click(position.x, position.y);
    await expect.poll(() => pixel(second, 2, 2)).toEqual([54, 90, 90, 255]);
    const set = (x: number, r: number) => ({
      type: "SetPixels",
      params: {
        target: { spriteId: "sample-sprite", layerId: "sample-layer", frameIndex: 0 },
        pixels: [{ x, y: 3, color: { r, g: 0, b: 0, a: 255 } }],
      },
    });
    await request("/api/projects/sample-project/commands", {
      origin: "ai:acceptance",
      label: "AI pair",
      command: { type: "Batch", params: { commands: [set(3, 255), set(4, 255)] } },
    });
    for (const page of [first, second]) {
      await expect.poll(() => pixel(page, 3, 3)).toEqual([255, 0, 0, 255]);
      await expect(page.getByTestId("sync-status")).toContainText(
        "AI edited · acceptance · revision 2",
      );
    }
    await second.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(() => pixel(first, 2, 2)).toEqual([54, 90, 90, 255]);
    await expect.poll(() => pixel(first, 3, 3)).not.toEqual([255, 0, 0, 255]);
    await second.evaluate("window.syncControl.dropNext=true");
    await request("/api/projects/sample-project/commands", {
      origin: "ai:acceptance",
      command: set(5, 128),
    });
    await request("/api/projects/sample-project/commands", {
      origin: "ai:acceptance",
      command: set(6, 192),
    });
    await expect.poll(() => pixel(second, 5, 3)).toEqual([128, 0, 0, 255]);
    await expect.poll(() => pixel(second, 6, 3)).toEqual([192, 0, 0, 255]);
    await expect(second.getByTestId("sync-status")).toContainText("revision 5");
    await second.evaluate("window.syncControl.sockets.at(-1).close()");
    await expect(second.getByRole("status", { name: "Document connection" })).toHaveText(
      "Shared document",
    );
    await second.reload();
    await expect.poll(() => pixel(second, 6, 3)).toEqual([192, 0, 0, 255]);
    await second.setViewportSize({ width: 375, height: 801 });
    await second.screenshot({ path: "test-results/p17-shared-375.png" });
    await first.screenshot({ path: "test-results/p17-shared-desktop.png" });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("a remote edit invalidates a floating transform dialog without scaling the sprite", async ({
  page,
}) => {
  const initial = createProject({ ...createDrawingTestProject(), id: "transform-project" });
  await request("/api/projects", { snapshot: serializeProject(initial) });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { write: async () => {} },
    }),
  );
  await page.goto(`/?daemon=${encodeURIComponent(daemon.url)}&project=transform-project&zoom=16`);
  await expect(page.getByRole("status", { name: "Document connection" })).toHaveText(
    "Shared document",
  );
  const edit = async (name: string) => {
    await page
      .locator("summary")
      .filter({ hasText: /^Edit$/ })
      .click();
    await page.getByRole("button", { name, exact: true }).click();
  };
  await edit("Select all");
  await edit("Copy");
  await edit("Select none");
  await edit("Paste internal");
  await edit("Integer scale…");
  const dialog = page.getByRole("dialog", { name: "Integer scale", exact: true });
  await expect(dialog).toBeVisible();
  await request("/api/projects/transform-project/commands", {
    origin: "ai:invalidate",
    command: {
      type: "SetPixels",
      params: {
        target: { spriteId: "sample-sprite", layerId: "sample-layer", frameIndex: 0 },
        pixels: [{ x: 1, y: 1, color: { r: 255, g: 0, b: 0, a: 255 } }],
      },
    },
  });
  await expect(page.getByTestId("sync-status")).toContainText("revision 1");
  if (await dialog.isVisible())
    await dialog.getByRole("button", { name: "Apply transform", exact: true }).click();
  const response = await request("/api/projects/transform-project");
  const state = await response.json();
  expect(deserializeProject(state.snapshot).sprites[0]?.width).toBe(16);
  expect(state.revision).toBe(1);
  await expect(dialog).toHaveCount(0);
});

test("visible guides remain on the exact canvas during a floating selection move", async ({
  page,
}, testInfo) => {
  const initial = createProject({ ...createDrawingTestProject(), id: "guide-preview-project" });
  const sprite = initial.sprites[0];
  const layer = sprite?.layers[0];
  const cel = sprite?.cels[0];
  if (!sprite || !layer || !cel || cel.buffer.colorMode !== "rgba")
    throw new Error("Missing guide fixture target");
  layer.name = "Artwork";
  cel.buffer.data.set([255, 0, 0, 255], (sprite.width + 1) * 4);
  sprite.layers.push(createLayer({ id: "preview-guide", name: "Guides", isGuide: true }));
  sprite.cels.push(
    createCel({
      layerId: "preview-guide",
      frameIndex: 0,
      x: 8,
      y: 8,
      buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([0, 0, 255, 255])),
    }),
  );
  await request("/api/projects", { snapshot: serializeProject(initial) });
  await page.goto(
    `/?daemon=${encodeURIComponent(daemon.url)}&project=guide-preview-project&zoom=16`,
  );
  await expect(page.getByRole("status", { name: "Document connection" })).toHaveText(
    "Shared document",
  );
  await page.getByLabel("Pixel grid", { exact: true }).uncheck();
  await page.getByRole("button", { name: "Select Artwork", exact: true }).click();
  await expect.poll(() => pixel(page, 8, 8)).toEqual([0, 0, 255, 255]);
  await page
    .locator("summary")
    .filter({ hasText: /^Edit$/ })
    .click();
  await page.getByRole("button", { name: "Select all", exact: true }).click();
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await page.getByTestId("sprite-canvas").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => pixel(page, 2, 1)).toEqual([255, 0, 0, 255]);
  await expect.poll(() => pixel(page, 8, 8)).toEqual([0, 0, 255, 255]);
  expect((await (await request("/api/projects/guide-preview-project")).json()).revision).toBe(0);
  await page.screenshot({ path: testInfo.outputPath("guide-preview.png") });
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("sync-status")).toContainText("revision 1");
  await expect.poll(() => pixel(page, 8, 8)).toEqual([0, 0, 255, 255]);
});
