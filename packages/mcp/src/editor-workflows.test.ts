import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startDaemon } from "@dottery/daemon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { expect, test } from "vitest";
import { createMcpServer } from "./server.js";

test("MCP can create an animation project, apply a real preset, and export the same engine assets as the editor", async () => {
  const folder = await mkdtemp(join(tmpdir(), "dottery-e11-workflows-"));
  const configPath = join(folder, "daemon.json");
  const daemon = await startDaemon({ configPath, port: 0 });
  const client = new Client({ name: "editor-workflow-test", version: "1" });
  try {
    const server = await createMcpServer({ daemonUrl: daemon.url, configPath });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const call = async (name: string, args: Record<string, unknown>) => {
      const output = await client.callTool({ name: `dottery_${name}`, arguments: args });
      expect(output.isError, JSON.stringify(output.content)).not.toBe(true);
      return output as CallToolResult;
    };
    const project_id = "e11-animation";
    const created = await call("create_project", { project_id, name: "Animation workshop" });
    const palettes = created.structuredContent?.palettes as { id: string }[];
    expect(palettes.length).toBeGreaterThan(1);
    const sprite = await call("create_sprite", {
      project_id,
      palette_id: palettes[0]?.id,
      width: 16,
      height: 16,
      colorMode: "rgba",
    });
    const { sprite_id, layer } = sprite.structuredContent ?? {};
    const quick = await call("animation_quick_start", {
      project_id,
      sprite_id,
      layer,
      preset: "walk",
      walk_frames: 4,
    });
    expect(quick.structuredContent).toMatchObject({
      tag: "Walk",
      frames: 4,
      changed: true,
      revision: 2,
    });
    const output = await call("export_sheet_maker", {
      project_id,
      sprite_id,
      format: "phaser",
      layout: "grid",
      columns: 2,
    });
    expect(output.structuredContent).toMatchObject({
      changed: false,
      revision: 2,
      sheets: [expect.objectContaining({ width: 32, height: 32, frames: 4 })],
    });
    const files = output.content as {
      type: string;
      resource?: { blob: string; mimeType: string };
    }[];
    const atlas = files.find((item) => item.resource?.mimeType === "application/json");
    const data = JSON.parse(Buffer.from(atlas?.resource?.blob ?? "", "base64").toString("utf8"));
    expect(data.textures[0].frames.map(({ frame }: { frame: unknown }) => frame)).toEqual([
      { x: 0, y: 0, w: 16, h: 16 },
      { x: 16, y: 0, w: 16, h: 16 },
      { x: 0, y: 16, w: 16, h: 16 },
      { x: 16, y: 16, w: 16, h: 16 },
    ]);
    const apng = await call("export_apng", { project_id, sprite_id });
    expect(apng.structuredContent).toMatchObject({
      revision: 2,
      files: [expect.objectContaining({ mime: "image/apng" })],
    });
    const sequence = await call("export_image_sequence", {
      project_id,
      sprite_id,
      options: { frames: [1, 0] },
    });
    expect(sequence.structuredContent).toMatchObject({
      revision: 2,
      files: [
        expect.objectContaining({ mime: "image/png" }),
        expect.objectContaining({ mime: "image/png" }),
      ],
    });
    const swatches = await call("export_palette", {
      project_id,
      palette_id: palettes[0]?.id,
      format: "json",
    });
    expect(swatches.structuredContent).toMatchObject({
      revision: 2,
      files: [expect.objectContaining({ filename: "palette.json", mime: "application/json" })],
    });
    await call("undo", { project_id });
    const restored = await call("get_sprite_info", { project_id, sprite_id });
    const restoredSprite = restored.structuredContent?.sprite as { frames: unknown[] } | undefined;
    expect(restoredSprite?.frames).toHaveLength(1);
  } finally {
    await client.close();
    await daemon.close();
    await rm(folder, { recursive: true, force: true });
  }
});
