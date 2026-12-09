import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  createCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  deserializeProject,
} from "@dottery/core";
import { decodePng, encodeNative } from "@dottery/core/formats";
import { startDaemon } from "@dottery/daemon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { beforeAll, expect, test } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const exec = promisify(execFile);
beforeAll(async () => {
  const compiler = join(root, "node_modules/typescript/bin/tsc");
  for (const packageName of ["core", "daemon", "mcp"])
    await exec(
      process.execPath,
      [compiler, "--project", `packages/${packageName}/tsconfig.build.json`],
      { cwd: root },
    );
}, 30000);

test("built SDK stdio client opens native file, observes AI revisions, atomic batch undo and exact PNG", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dottery-mcp-stdio-"));
  const configPath = join(dir, "daemon.json");
  const daemon = await startDaemon({ port: 0, configPath });
  const palette = createPalette({ id: "palette" });
  const sprite = createSprite({ id: "sprite", width: 3, height: 3, paletteId: palette.id });
  const layer = sprite.layers[0];
  if (!layer) throw new Error("Missing initial layer");
  layer.id = "ink";
  sprite.cels = [createCel({ layerId: "ink", frameIndex: 0, buffer: createRgbaBuffer(3, 3) })];
  const nativePath = join(dir, "source.dottery");
  await writeFile(
    nativePath,
    encodeNative(createProject({ id: "project", palettes: [palette], sprites: [sprite] })),
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      join(root, "packages/mcp/dist/main.js"),
      "--daemon-url",
      daemon.url,
      "--config",
      configPath,
      "--name",
      "stdio-test",
    ],
    stderr: "pipe",
    maxBufferSize: 1024 * 1024,
  });
  let stderr = "";
  transport.stderr?.on("data", (chunk) => {
    stderr += String(chunk);
  });
  const client = new Client({ name: "integration", version: "1" });
  const errors: unknown[] = [];
  client.onerror = (error) => errors.push(error);
  try {
    await client.connect(transport);
    expect(client.getServerVersion()?.name).toBe("dottery");
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(["dottery_apply_operations", "dottery_add_reference"]),
    );
    expect((await client.listPrompts()).prompts).toHaveLength(13);
    expect((await client.readResource({ uri: "dottery://playbook" })).contents[0]).toMatchObject({
      mimeType: "text/markdown",
      text: expect.stringContaining("Dottery AI playbook"),
    });
    const opened = await client.callTool({
      name: "dottery_open_project",
      arguments: { path: nativePath },
    });
    expect(opened.structuredContent).toMatchObject({
      project_id: "project",
      origin: "ai:stdio-test",
      revision: 0,
    });
    const target = { project_id: "project", sprite_id: "sprite", layer: "ink", frame: 0 };
    const largeInvalid = await client.callTool({
      name: "dottery_set_pixels",
      arguments: {
        ...target,
        pixels: Array.from({ length: 10000 }, () => ({ x: 0.5, y: 0, color: "#f00" })),
      },
    });
    expect(largeInvalid.isError).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(largeInvalid))).toBeLessThan(4096);
    expect(JSON.stringify(largeInvalid)).toContain("ai:stdio-test");
    expect(
      (
        await client.callTool({
          name: "dottery_get_sprite_info",
          arguments: { project_id: "project", sprite_id: "sprite" },
        })
      ).structuredContent,
    ).toMatchObject({ revision: 0 });
    expect(
      (
        await client.callTool({
          name: "dottery_set_pixels",
          arguments: { ...target, pixels: [{ x: 0.1, y: 1, color: "#f00" }] },
        })
      ).isError,
    ).toBe(true);
    const operation = {
      type: "DrawLine",
      params: {
        target: { spriteId: "sprite", layerId: "ink", frameIndex: 0 },
        from: { x: 0, y: 0 },
        to: { x: 2, y: 2 },
        color: { r: 255, g: 0, b: 0, a: 255 },
      },
    };
    const edited = await client.callTool({
      name: "dottery_apply_operations",
      arguments: { project_id: "project", label: "Diagonal", operations: [operation] },
    });
    expect(edited.structuredContent).toMatchObject({
      revision: 1,
      origin: "ai:stdio-test",
      history: { undoCount: 1 },
    });
    const text = await client.callTool({
      name: "dottery_get_region_text",
      arguments: { ...target, x: 0, y: 0, width: 3, height: 3 },
    });
    expect(text.structuredContent).toMatchObject({
      revision: 1,
      rows: ["A..", ".A.", "..A"],
      legend: { ".": "#00000000", A: "#ff0000ff" },
    });
    const preview = await client.callTool({
      name: "dottery_render_preview",
      arguments: { ...target, scale: 2, grid: true, labels: true },
    });
    expect(preview.structuredContent).toMatchObject({
      revision: 1,
      width: 32,
      height: 20,
      scale: 2,
      content_rect: { x: 24, y: 12, width: 8, height: 8 },
    });
    const previewImage = (preview.content as { type: string; data?: string }[]).find(
      (item) => item.type === "image",
    );
    if (!previewImage?.data) throw new Error("Preview did not return PNG data");
    const previewPixels = decodePng(Buffer.from(previewImage.data, "base64"));
    const at = (x: number, y: number) =>
      Array.from(previewPixels.data.slice((y * 32 + x) * 4, (y * 32 + x + 1) * 4));
    expect(at(24, 12)).toEqual([255, 0, 0, 255]);
    expect(at(26, 12)).toEqual([128, 128, 128, 255]);
    expect(at(27, 15)).toEqual([255, 0, 0, 255]);
    expect(at(24, 3)).toEqual([0, 0, 0, 255]);
    const changes = await client.callTool({
      name: "dottery_get_changes_since",
      arguments: { project_id: "project", revision: 0 },
    });
    expect(changes.structuredContent).toMatchObject({
      revision: 1,
      changes: [{ revision: 1, origin: "ai:stdio-test", structural: false }],
    });
    const exported = await client.callTool({
      name: "dottery_export_png",
      arguments: { project_id: "project", sprite_id: "sprite", options: { frames: [0] } },
    });
    const image = (exported.content as { type: string; data?: string }[]).find(
      (item) => item.type === "image",
    );
    if (!image?.data) throw new Error("Export did not return PNG data");
    const decoded = decodePng(Buffer.from(image.data, "base64"));
    expect(Array.from(decoded.data)).toEqual([
      255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 255, 0, 0, 255,
    ]);
    await client.callTool({ name: "dottery_undo", arguments: { project_id: "project" } });
    const response = await fetch(`${daemon.url}/api/projects/project`, {
      headers: { authorization: `Bearer ${daemon.token}` },
    });
    const state = (await response.json()) as { snapshot: string; revision: number };
    expect(state.revision).toBe(2);
    const restored = deserializeProject(state.snapshot).sprites[0]?.cels[0]?.buffer;
    if (!restored) throw new Error("Missing restored cel");
    expect(Array.from(restored.data)).toEqual(Array(36).fill(0));
    const helper = await client.callTool({
      name: "dottery_dither_region",
      arguments: {
        ...target,
        region: { x: 0, y: 0, width: 2, height: 2 },
        pattern: "checker",
        colors: ["#f00", "#0f0"],
      },
    });
    expect(helper.isError).not.toBe(true);
    expect(helper.structuredContent).toMatchObject({
      revision: 3,
      changed: true,
      history: { undoCount: 1 },
    });
    const helperImage = await client.callTool({
      name: "dottery_render_preview",
      arguments: { ...target, scale: 1 },
    });
    const helperPng = (helperImage.content as { type: string; data?: string }[]).find(
      (item) => item.type === "image",
    );
    if (!helperPng?.data) throw new Error("Helper preview missing");
    const helperPixels = decodePng(Buffer.from(helperPng.data, "base64"));
    expect(Array.from(helperPixels.data.slice(0, 8))).toEqual([0, 255, 0, 255, 255, 0, 0, 255]);
    await client.callTool({ name: "dottery_undo", arguments: { project_id: "project" } });
    const helperUndo = await fetch(`${daemon.url}/api/projects/project`, {
      headers: { authorization: `Bearer ${daemon.token}` },
    });
    const helperState = (await helperUndo.json()) as { snapshot: string; revision: number };
    expect(helperState.revision).toBe(4);
    expect(
      Array.from(deserializeProject(helperState.snapshot).sprites[0]?.cels[0]?.buffer.data ?? []),
    ).toEqual(Array(36).fill(0));
    const largeBase64 = await client.callTool({
      name: "dottery_add_reference",
      arguments: {
        project_id: "project",
        sprite_id: "sprite",
        source: { base64: "!".repeat(10 * 1024 * 1024), mime: "image/png" },
      },
    });
    expect(largeBase64.isError).toBe(true);
    expect(JSON.stringify(largeBase64.content)).toContain("canonical base64");
    expect((await client.listTools()).tools).toHaveLength(122);
    expect(
      JSON.stringify([opened, edited, text, preview, changes, exported, stderr]),
    ).not.toContain(daemon.token);
    expect(errors).toEqual([]);
  } finally {
    await client.close();
    await daemon.close();
    await rm(dir, { recursive: true, force: true });
  }
  expect(transport.pid).toBeNull();
}, 20000);
