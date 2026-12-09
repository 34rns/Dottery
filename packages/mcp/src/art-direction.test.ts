import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startDaemon } from "@dottery/daemon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { expect, test } from "vitest";
import { createMcpServer } from "./server.js";

test("SDK reads and changes shared art direction and reports exact violations without editing pixels", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dottery-art-direction-"));
  const configPath = join(directory, "daemon.json");
  const daemon = await startDaemon({ configPath, port: 0 });
  const client = new Client({ name: "art-direction-test", version: "1" });
  try {
    const mcp = await createMcpServer({ daemonUrl: daemon.url, configPath });
    const [server, transport] = InMemoryTransport.createLinkedPair();
    await mcp.connect(server);
    await client.connect(transport);
    const project_id = "art-direction";
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const response = await client.callTool({
        name: `dottery_${name}`,
        arguments: { project_id, ...args },
      });
      if (response.isError) throw new Error(JSON.stringify(response.content));
      return (response as CallToolResult).structuredContent;
    };
    const created = await call("create_project");
    const palettes = created?.palettes as { id: string }[];
    const spriteOptions = { palette_id: palettes[0]?.id, width: 3, height: 3, colorMode: "rgba" };
    const first = await call("create_sprite", spriteOptions);
    const second = await call("create_sprite", spriteOptions);
    const { sprite_id, layer } = first ?? {};
    expect(await call("get_art_brief")).toMatchObject({ revision: 2, brief: null, changed: false });
    await call("begin_batch", { label: "Brief and shared style" });
    const brief = { subject: "River courier", purpose: "game-character" };
    expect(await call("set_art_brief", { brief, expected_brief: null })).toMatchObject({
      pending: true,
      changed: false,
    });
    expect(await call("get_art_brief")).toMatchObject({ brief, revision: 2, pending: true });
    const bible = { id: "river", name: "River", palette: [{ r: 8, g: 9, b: 10, a: 255 }] };
    await call("set_style_bible", { bible, sprite_ids: [sprite_id, second?.sprite_id] });
    expect(await call("end_batch")).toMatchObject({ revision: 3, history: { undoCount: 3 } });
    await expect(
      call("set_art_brief", { brief: { subject: "Old answer" }, expected_brief: null }),
    ).rejects.toThrow(/brief changed/i);
    expect(await call("get_art_brief")).toMatchObject({ revision: 3, brief });
    expect(await call("get_style_bible", { sprite_id })).toMatchObject({ style_bible: bible });
    expect(await call("get_style_bible", { sprite_id: second?.sprite_id })).toMatchObject({
      style_bible: bible,
    });
    expect(await call("get_style_bible")).toMatchObject({
      style_bibles: [{ id: "river", name: "River", sprite_count: 2 }],
    });
    await expect(call("check_style", { sprite_id, style_id: "missing" })).rejects.toThrow(
      /style bible.*exist/i,
    );
    await call("set_pixels", {
      sprite_id,
      layer,
      frame: 0,
      pixels: [{ x: 2, y: 1, color: "#ff00ffff" }],
    });
    expect(await call("check_style", { sprite_id, frame: 0 })).toMatchObject({
      revision: 4,
      changed: false,
      style_id: bible.id,
      violations: [expect.objectContaining({ rule: "palette", x: 2, y: 1, frame: 0 })],
    });
    expect(await call("check_style", { sprite_id, frame: 0, rule: "palette" })).toMatchObject({
      violations: [expect.objectContaining({ rule: "palette", x: 2, y: 1, frame: 0 })],
    });
    await call("undo");
    await call("undo");
    expect(await call("get_art_brief")).toMatchObject({ brief: null });
    expect(await call("get_style_bible", { sprite_id })).toMatchObject({ style_bible: null });
  } finally {
    await client.close();
    await daemon.close();
    await rm(directory, { recursive: true, force: true });
  }
});
