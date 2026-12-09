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
  styleBibleSchema,
} from "@dottery/core";
import { type DaemonHandle, startDaemon } from "@dottery/daemon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createMcpServer } from "./server.js";

let daemon: DaemonHandle;
let client: Client;
let directory: string;

test("discovers the original manuals and serves their exact repository bytes", async () => {
  const guides = [
    "pixel-fundamentals",
    "color",
    "lighting-and-form",
    "character-design",
    "creatures-props-environment",
    "vfx",
    "animation",
    "isometric-and-perspective",
  ];
  const { resources } = await client.listResources();
  expect(
    resources
      .filter(({ uri }) => uri.startsWith("dottery://art-knowledge/"))
      .map(({ uri }) => uri)
      .sort(),
  ).toEqual(guides.map((slug) => `dottery://art-knowledge/${slug}`).sort());
  for (const slug of guides) {
    const uri = `dottery://art-knowledge/${slug}`;
    const text = await readFile(
      new URL(`../../../docs/art-knowledge/${slug}.md`, import.meta.url),
      "utf8",
    );
    expect((await client.readResource({ uri })).contents).toEqual([
      { uri, mimeType: "text/markdown", text },
    ]);
  }
  await expect(client.readResource({ uri: "dottery://art-knowledge/unknown" })).rejects.toThrow();
});

test("serves six usable StyleBible templates over the SDK", async () => {
  const ids = [
    "game-boy-4-color",
    "nes-style",
    "16-bit-console",
    "modern-high-detail",
    "minimalist-icon",
    "isometric-tile-set",
  ];
  const { resources } = await client.listResources();
  expect(
    resources
      .filter(({ uri }) => uri.startsWith("dottery://style-presets/"))
      .map(({ uri }) => uri)
      .sort(),
  ).toEqual(ids.map((id) => `dottery://style-presets/${id}`).sort());
  for (const id of ids) {
    const { contents } = await client.readResource({ uri: `dottery://style-presets/${id}` });
    const resource = contents[0];
    if (!resource || !("text" in resource)) throw new Error("Missing preset JSON");
    const { bible, guidance } = JSON.parse(resource.text);
    const validated = styleBibleSchema.parse(bible);
    expect(validated.id).toBe(id);
    expect(guidance).toBeDefined();
    const attached = await client.callTool({
      name: "dottery_set_style_bible",
      arguments: { project_id: "project", bible: validated, sprite_ids: ["sprite"] },
    });
    expect(attached.isError, JSON.stringify(attached.content)).not.toBe(true);
    expect(attached.structuredContent).toMatchObject({ style_id: id, assigned_sprites: 1 });
  }
});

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

test("keeps the four original MCP prompt templates actionable", async () => {
  const originalPrompts = ["animate_walk_cycle", "draw_character", "draw_tile", "fix_my_sprite"];
  const { prompts } = await client.listPrompts();
  expect(prompts.map((prompt) => prompt.name)).toEqual(expect.arrayContaining(originalPrompts));
  const request = 'Keep the quote "red" and preserve the 8×8 grid.';
  for (const name of originalPrompts) {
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

const referenceCases = [
  ["sprite_from_reference", "sprite", "dottery_export_png"],
  ["animation_from_reference", "animation", "dottery_export_gif"],
  ["spritesheet_from_reference", "spritesheet", "dottery_export_spritesheet"],
  ["redraw_in_my_style", "sprite", "dottery_export_png"],
] as const;
const requiredReferenceArgs = {
  project_id: "project",
  sprite_id: "sprite",
  reference_id: 'ref "poses"',
  width: "1024",
  height: "16",
  colors: "256",
};

test("discovers the four reference workflows with their exact required and optional arguments", async () => {
  const { prompts } = await client.listPrompts();
  const referencePrompts = prompts.filter(({ name }) =>
    referenceCases.some(([expected]) => name === expected),
  );
  expect(referencePrompts).toHaveLength(4);
  for (const prompt of referencePrompts) {
    expect(prompt.description).toBeTruthy();
    expect(
      Object.fromEntries((prompt.arguments ?? []).map(({ name, required }) => [name, required])),
    ).toEqual({
      project_id: true,
      sprite_id: true,
      reference_id: true,
      width: true,
      height: true,
      colors: true,
      style_notes: false,
      frames: false,
      tag_names: false,
    });
  }
});

test.each(referenceCases)(
  "%s points to the exact reference, plan, and export",
  async (name, goal, exportTool) => {
    const frames = goal === "sprite" ? 1 : 128;
    const prompt = await client.getPrompt({
      name,
      arguments: {
        ...requiredReferenceArgs,
        frames: String(frames),
        style_notes: 'Use a "warm" outline.',
        tag_names: "Idle, Walk Cycle",
      },
    });
    const content = prompt.messages[0]?.content;
    const text = content?.type === "text" ? content.text : "";
    const source = { project_id: "project", sprite_id: "sprite", reference_id: 'ref "poses"' };
    const inspect = text.match(/dottery_get_reference_info (\{[^\n]+\})/)?.[1];
    expect(JSON.parse(inspect ?? "null")).toEqual(source);
    const plan = text.match(/dottery_plan_from_reference (\{[^\n]+\})/)?.[1];
    expect(JSON.parse(plan ?? "null")).toEqual({
      ...source,
      goal,
      width: 1024,
      height: 16,
      colors: 256,
      frames,
    });
    const slice = text.match(/dottery_slice_reference_sheet (\{[^\n]+\})/)?.[1];
    expect(JSON.parse(slice ?? "null")).toEqual({ ...source, auto: true });
    for (const phrase of [
      'Use a "warm" outline.',
      '["Idle","Walk Cycle"]',
      exportTool,
      "grid: {cell_width, cell_height, spacing?, margin?}",
      "target: {layer, duration_ms?}",
      "dottery_render_reference_compare before and after each pass",
      "dottery_compare_to_reference",
      "three passes",
      "Planning does not draw or edit",
      "direct conversion",
      "approximated",
    ])
      expect(text).toContain(phrase);
  },
);

test("reference prompts accept minimum values and omit the optional frame count from the plan", async () => {
  const prompt = await client.getPrompt({
    name: "sprite_from_reference",
    arguments: { ...requiredReferenceArgs, width: "1", height: "1", colors: "1" },
  });
  const content = prompt.messages[0]?.content;
  const plan =
    content?.type === "text"
      ? content.text.match(/dottery_plan_from_reference (\{[^\n]+\})/)?.[1]
      : undefined;
  expect(JSON.parse(plan ?? "null")).toEqual({
    project_id: "project",
    sprite_id: "sprite",
    reference_id: 'ref "poses"',
    goal: "sprite",
    width: 1,
    height: 1,
    colors: 1,
  });
});

test("a multi-frame request in a single-sprite prompt directs the user to a compatible workflow", async () => {
  const prompt = await client.getPrompt({
    name: "sprite_from_reference",
    arguments: { ...requiredReferenceArgs, frames: "2" },
  });
  const content = prompt.messages[0]?.content;
  expect(content).toMatchObject({ type: "text", text: expect.stringContaining("uses one frame") });
  if (content?.type === "text") {
    expect(content.text).toContain("animation_from_reference or spritesheet_from_reference");
    expect(content.text).not.toMatch(/dottery_plan_from_reference \{/);
  }
});

test("reference prompts reject missing, unknown, and invalid wire arguments", async () => {
  const missing = Object.keys(requiredReferenceArgs).map((key) =>
    Object.fromEntries(Object.entries(requiredReferenceArgs).filter(([name]) => name !== key)),
  );
  const invalid: Array<Record<string, string>> = [
    { unknown: "extra" },
    { reference_id: " " },
    { width: 16 as unknown as string },
    { width: "0" },
    { width: "1025" },
    { height: "1025" },
    { width: "016" },
    { width: "16.0" },
    { width: "1e2" },
    { width: "+16" },
    { width: "0x10" },
    { width: "16\n" },
    { colors: "257" },
    { frames: "129" },
    { frames: "0" },
    { tag_names: "Idle,,Walk" },
  ];
  for (const args of [
    ...missing,
    ...invalid.map((values) => ({ ...requiredReferenceArgs, ...values })),
  ]) {
    await expect(
      client.getPrompt({ name: "animation_from_reference", arguments: args }),
    ).rejects.toThrow();
  }
});

test("reference prompts reject a canvas above the enclosed draft's area limit", async () => {
  await expect(
    client.getPrompt({
      name: "animation_from_reference",
      arguments: { ...requiredReferenceArgs, height: "17" },
    }),
  ).rejects.toThrow(/16,384 pixels/);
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
    expect((await client.listTools()).tools).toHaveLength(140);
  },
);
