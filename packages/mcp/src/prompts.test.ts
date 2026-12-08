import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  serializeProject,
} from "@dottery/core";
import { type DaemonHandle, startDaemon } from "@dottery/daemon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createMcpServer } from "./server.js";

let daemon: DaemonHandle;
let client: Client;
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "dottery-p21-"));
  const configPath = join(directory, "daemon.json");
  daemon = await startDaemon({ port: 0, configPath });
  const palette = createPalette({
    id: "palette",
    name: "Test palette",
    colors: [
      { r: 0, g: 0, b: 0, a: 0 },
      { r: 220, g: 40, b: 30, a: 255, name: "Warm red" },
    ],
  });
  const sprite = createSprite({ id: "sprite", width: 4, height: 4, paletteId: palette.id });
  const layer = sprite.layers[0];
  if (!layer) throw new Error("Missing fixture layer");
  layer.id = "ink";
  sprite.cels = [createCel({ layerId: layer.id, frameIndex: 0, buffer: createRgbaBuffer(4, 4) })];
  await fetch(`${daemon.url}/api/projects`, {
    method: "POST",
    headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
    body: JSON.stringify({
      snapshot: serializeProject(
        createProject({
          id: "project",
          palettes: [palette, createPalette({ id: "other-palette" })],
          sprites: [
            sprite,
            createSprite({ id: "sprite one", width: 1, height: 1, paletteId: "palette" }),
            createSprite({ id: "sprite%20one", width: 1, height: 1, paletteId: "other-palette" }),
          ],
        }),
      ),
    }),
  });
  const server = await createMcpServer({
    daemonUrl: daemon.url,
    configPath,
    clientName: "p21-test",
  });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "p21-test-client", version: "1" });
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client?.close();
  await daemon?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test("playbook is complete and shipped as an identical loadable skill", async () => {
  const playbook = await readFile(new URL("../../../docs/AI_PLAYBOOK.md", import.meta.url), "utf8");
  const skill = await readFile(new URL("../SKILL.md", import.meta.url), "utf8");
  expect(skill).toBe(playbook);
  for (const phrase of [
    "get_sprite_info",
    "sketch",
    "base colors",
    "shading",
    "outline",
    "highlights",
    "limited palette",
    "render_preview",
    "get_region_text",
    "apply_operations",
    "pillow shading",
    "banding",
    "key poses",
    "undo",
    "begin_batch",
    "end_batch",
  ])
    expect(playbook.toLowerCase()).toContain(phrase.toLowerCase());
});

test("registers four actionable MCP prompt templates with bounded explicit arguments", async () => {
  const { prompts } = await client.listPrompts();
  expect(prompts.map((prompt) => prompt.name).sort()).toEqual([
    "animate_walk_cycle",
    "draw_character",
    "draw_tile",
    "fix_my_sprite",
  ]);
  const request = 'Keep the quote "red" and preserve the 8×8 grid.';
  for (const name of ["draw_character", "draw_tile", "animate_walk_cycle", "fix_my_sprite"]) {
    const prompt = await client.getPrompt({
      name,
      arguments: { project_id: "project", sprite_id: "sprite", request },
    });
    const text = prompt.messages
      .map((message) => (message.content.type === "text" ? message.content.text : ""))
      .join("\n");
    expect(text).toContain("get_sprite_info");
    expect(text).toContain("render_preview");
    expect(text).toContain("get_region_text");
    expect(text).toContain("apply_operations");
    expect(text).toContain(request);
    expect(text).toContain("dottery://projects/project/sprites/sprite/palette");
  }
  await expect(
    client.getPrompt({
      name: "draw_tile",
      arguments: { project_id: "project", sprite_id: "sprite", request: "x".repeat(4097) },
    }),
  ).rejects.toThrow();
});

test("serves canonical playbook and current sprite palette as read-only resources", async () => {
  const resources = await client.listResources();
  expect(resources.resources.map((resource) => resource.uri)).toContain("dottery://playbook");
  const templates = await client.listResourceTemplates();
  expect(templates.resourceTemplates.map((template) => template.uriTemplate)).toContain(
    "dottery://projects/{project_id}/sprites/{sprite_id}/palette",
  );
  const guide = await client.readResource({ uri: "dottery://playbook" });
  const skill = await readFile(new URL("../SKILL.md", import.meta.url), "utf8");
  expect(guide.contents).toEqual([
    { uri: "dottery://playbook", mimeType: "text/markdown", text: skill },
  ]);
  const palette = await client.readResource({
    uri: "dottery://projects/project/sprites/sprite/palette",
  });
  expect(JSON.parse((palette.contents[0] as { text: string }).text)).toMatchObject({
    project_id: "project",
    sprite_id: "sprite",
    revision: 0,
    palette: {
      id: "palette",
      name: "Test palette",
      colors: [
        { r: 0, g: 0, b: 0, a: 0 },
        { r: 220, g: 40, b: 30, a: 255, name: "Warm red" },
      ],
    },
  });
  await expect(
    client.readResource({ uri: "dottery://projects/missing/sprites/sprite/palette" }),
  ).rejects.toThrow();
});

test("palette resources reflect staged and committed edits without adding history", async () => {
  const uri = "dottery://projects/project/sprites/sprite/palette";
  const palette = async () => {
    const value = await client.readResource({ uri });
    return JSON.parse((value.contents[0] as { text: string }).text);
  };
  const snapshot = async () => {
    const response = await fetch(`${daemon.url}/api/projects/project`, {
      headers: { authorization: `Bearer ${daemon.token}` },
    });
    return response.json();
  };
  const before = await snapshot();
  await client.callTool({
    name: "dottery_begin_batch",
    arguments: { project_id: "project", label: "Palette" },
  });
  const edited = await client.callTool({
    name: "dottery_set_palette",
    arguments: { project_id: "project", palette_id: "palette", colors: ["#0000", "#00ff00"] },
  });
  expect(edited.isError).not.toBe(true);
  expect(await palette()).toMatchObject({
    pending: true,
    revision: 0,
    palette: { colors: [{ a: 0 }, { r: 0, g: 255, b: 0, a: 255 }] },
  });
  expect(await snapshot()).toEqual(before);
  await client.callTool({ name: "dottery_end_batch", arguments: { project_id: "project" } });
  const committed = await snapshot();
  expect(await palette()).toMatchObject({ pending: false, revision: 1 });
  expect(await snapshot()).toEqual(committed);
  await expect(
    client.readResource({ uri: "dottery://projects/project/sprites/missing/palette" }),
  ).rejects.toThrow(/Sprite does not exist/);
});

test("encoded resource IDs decode once without colliding with literal percent names", async () => {
  for (const [spriteId, paletteId] of [
    ["sprite one", "palette"],
    ["sprite%20one", "other-palette"],
  ]) {
    const value = await client.readResource({
      uri: `dottery://projects/project/sprites/${encodeURIComponent(spriteId as string)}/palette`,
    });
    expect(JSON.parse((value.contents[0] as { text: string }).text)).toMatchObject({
      sprite_id: spriteId,
      palette: { id: paletteId },
    });
  }
});

test.each(["prompt", "resource"])(
  "oversized unknown %s errors remain compact and protocol-correct",
  async (kind) => {
    try {
      if (kind === "prompt") await client.getPrompt({ name: "x".repeat(1_100_000) });
      else await client.readResource({ uri: `dottery://unknown/${"x".repeat(1_100_000)}` });
      throw new Error("Expected an MCP error");
    } catch (error) {
      expect(error).toHaveProperty("code");
      expect(Buffer.byteLength(String(error))).toBeLessThan(4096);
    }
    expect((await client.listTools()).tools).toHaveLength(72);
  },
);
