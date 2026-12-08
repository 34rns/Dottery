import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCel,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "@dottery/core";
import { decodePng, encodeNative, encodePng } from "@dottery/core/formats";
import { type DaemonHandle, startDaemon } from "@dottery/daemon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createMcpServer } from "./server.js";

const scope = { project_id: "project", sprite_id: "sprite" };
const target = { layer: "ink", frame: 0 };
const black = [0, 0, 0, 255];
const white = [255, 255, 255, 255];
const clear = [0, 0, 0, 0];
const png = encodePng({
  width: 2,
  height: 2,
  data: new Uint8ClampedArray([...black, ...black, ...black, ...white]),
});
const upload = { source: { base64: Buffer.from(png).toString("base64"), mime: "image/png" } };
let directory: string;
let daemon: DaemonHandle;
let client: Client;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "dottery-mcp-references-"));
  const configPath = join(directory, "daemon.json");
  await writeFile(
    configPath,
    JSON.stringify({
      token: "a".repeat(64),
      watchInbox: true,
      inboxPath: join(directory, "inbox"),
    }),
  );
  daemon = await startDaemon({ port: 0, configPath });
  const palette = createPalette({ id: "palette" });
  const sprite = createSprite({ id: scope.sprite_id, width: 2, height: 2, paletteId: palette.id });
  sprite.layers = [createLayer({ id: target.layer }), createLayer({ id: "guide", isGuide: true })];
  const art = createRgbaBuffer(2, 2);
  art.data.set([...black, ...black, ...black, ...black]);
  const guide = createRgbaBuffer(2, 2);
  guide.data.set([255, 0, 0, 255]);
  sprite.cels = [
    createCel({ layerId: target.layer, frameIndex: target.frame, buffer: art }),
    createCel({ layerId: "guide", frameIndex: target.frame, buffer: guide }),
  ];
  const project = createProject({ id: scope.project_id, palettes: [palette], sprites: [sprite] });
  await mkdir(join(directory, "project"));
  const nativePath = join(directory, "project", "art.dottery");
  await writeFile(nativePath, encodeNative(project));
  const server = await createMcpServer({ daemonUrl: daemon.url, configPath, clientName: "e5" });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "e5-test", version: "1" });
  await client.connect(clientTransport);
  await call("open_project", { path: nativePath });
});

afterEach(async () => {
  await client?.close();
  await daemon?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown> = {}, reject = false) {
  const result = await client.callTool({ name: `dottery_${name}`, arguments: args });
  if (reject) expect(result, JSON.stringify(result.content)).toHaveProperty("isError", true);
  else expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
  return result as CallToolResult;
}

async function addReference(): Promise<string> {
  const added = await call("add_reference", { ...scope, ...upload });
  const id = added.structuredContent?.reference_id;
  if (typeof id !== "string") throw new Error("Missing reference ID");
  return id;
}

function image(result: CallToolResult) {
  const image = result.content.find((item) => item.type === "image");
  if (!image) throw new Error("Missing reference preview PNG");
  expect(image.mimeType).toBe("image/png");
  return decodePng(Buffer.from(image.data, "base64"));
}

test.each(["sprite", "animation", "spritesheet"] as const)(
  "the SDK follows a %s reference plan and exports only drawn pixels",
  async (goal) => {
    const reference_id = await addReference();
    const frames = goal === "sprite" ? 1 : 2;
    const before = (await call("get_sprite_info", scope)).structuredContent;
    const input = { ...scope, reference_id, goal, frames, width: 2, height: 2, colors: 3 };
    const planResult = await call("plan_from_reference", input);
    expect(planResult.structuredContent).toMatchObject({
      changed: false,
      revision: before?.revision,
    });
    expect((await call("get_sprite_info", scope)).structuredContent).toEqual(before);
    expect((await call("plan_from_reference", input)).structuredContent).toEqual(
      planResult.structuredContent,
    );
    type Step = { phase: string; before: WireCall[]; after: WireCall[] };
    type WireCall = { name: string; arguments: Record<string, unknown> };
    const plan = planResult.structuredContent as { output_sprite_id: string; steps: Step[] };
    expect(plan.steps.map(({ phase }) => phase)).toEqual([
      "analyze",
      "setup",
      "draft",
      "outline",
      "shade",
      "highlight",
      "verify",
      "export",
    ]);
    const outputs = new Map<string, CallToolResult>();
    const outline = plan.steps.find(({ phase }) => phase === "outline");
    expect(outline?.before.map(({ arguments: args }) => args.frame)).toEqual(
      frames === 1 ? [0] : [0, 1],
    );
    const target = { ...scope, sprite_id: plan.output_sprite_id };
    const run = async (calls: WireCall[]) => {
      for (const request of calls) {
        const result = await client.callTool(request);
        expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
        outputs.set(request.name, result as CallToolResult);
      }
    };
    for (const step of plan.steps) {
      await run(step.before);
      if (step.phase === "outline") {
        for (let frame = 0; frame < frames; frame++) {
          await call("draw_from_text", {
            ...target,
            layer: "outline",
            frame,
            x: 0,
            y: 0,
            rows: frame === 0 ? ["WB", ".."] : ["..", "BW"],
            legend: { W: "#fff", B: "#000", ".": "#0000" },
          });
        }
        if (goal === "animation")
          await call("set_frame_duration", { ...target, frame: 1, duration_ms: 120 });
      }
      await run(step.after);
    }
    expect(outputs.get("dottery_reference_palette")?.structuredContent?.colors).toHaveLength(3);
    for (const name of ["dottery_export_png", "dottery_export_spritesheet"]) {
      const exported = outputs.get(name);
      if (!exported) throw new Error(`Missing ${name} result`);
      const rendered = image(exported);
      const twoFrames = name === "dottery_export_spritesheet" && frames === 2;
      expect({ width: rendered.width, height: rendered.height }).toEqual({
        width: twoFrames ? 4 : 2,
        height: 2,
      });
      expect([...rendered.data]).toEqual(
        twoFrames
          ? [...white, ...black, ...clear, ...clear, ...clear, ...clear, ...black, ...white]
          : [...white, ...black, ...clear, ...clear],
      );
    }
    if (goal === "animation") {
      const gif = outputs
        .get("dottery_export_gif")
        ?.content.find((item) => item.type === "resource")?.resource;
      if (!gif || !("blob" in gif)) throw new Error("Missing animation GIF");
      const bytes = Buffer.from(gif.blob, "base64");
      const graphicControl = Buffer.from([0x21, 0xf9, 0x04]);
      const first = bytes.indexOf(graphicControl);
      const second = bytes.indexOf(graphicControl, first + 1);
      expect(first).toBeGreaterThan(0);
      expect(second).toBeGreaterThan(first);
      expect(bytes.indexOf(graphicControl, second + 1)).toBe(-1);
      expect([bytes.readUInt16LE(first + 4), bytes.readUInt16LE(second + 4)]).toEqual([10, 12]);
    }
    expect(
      (await call("list_references", { ...scope, sprite_id: plan.output_sprite_id }))
        .structuredContent?.references,
    ).toHaveLength(1);
  },
);

test("reference planning rejects a dense oversized draft before issuing any edit requests", async () => {
  const reference_id = await addReference();
  const before = (await call("get_sprite_info", scope)).structuredContent;
  const result = await call(
    "plan_from_reference",
    {
      ...scope,
      reference_id,
      goal: "animation",
      width: 257,
      height: 257,
      colors: 3,
      frames: 128,
    },
    true,
  );
  expect(JSON.stringify(result.content)).toMatch(/draft.*16384|draft.*16,384/i);
  expect((await call("get_sprite_info", scope)).structuredContent).toEqual(before);
});

test("a reference sheet previews grid bounds and appends source poses in one Undo step", async () => {
  const reference_id = await addReference();
  const args = { ...scope, reference_id, grid: { cell_width: 2, cell_height: 1 } };
  const preview = await call("slice_reference_sheet", args);
  expect(preview.structuredContent).toMatchObject({
    changed: false,
    slices: [
      { x: 0, y: 0, width: 2, height: 1 },
      { x: 0, y: 1, width: 2, height: 1 },
    ],
  });
  expect(
    (await call("slice_reference_sheet", { ...scope, reference_id, auto: true })).structuredContent,
  ).toMatchObject({ slices: [{ x: 0, y: 0, width: 2, height: 2 }], changed: false });
  await call("slice_reference_sheet", { ...args, auto: true, target: { layer: "ink" } }, true);
  await call("slice_reference_sheet", { ...args, target: { layer: "ink", duration_ms: 120 } });
  const last = image(await call("export_png", { ...scope, options: { frames: [2] } }));
  expect([...last.data]).toEqual([...black, ...white, ...clear, ...clear]);
  await call("undo", { project_id: scope.project_id });
  await call("export_png", { ...scope, options: { frames: [2] } }, true);
  expect((await call("list_references", scope)).structuredContent?.references).toHaveLength(1);
});

test("discovers all twelve E5 entry points, including strict tool outputs", async () => {
  const { tools } = await client.listTools();
  const expected = [
    "add_reference",
    "list_references",
    "get_reference_info",
    "update_reference",
    "remove_reference",
    "render_reference_compare",
    "reference_palette",
    "reference_pixelate",
    "compare_to_reference",
    "list_inbox",
    "adopt_inbox_item",
  ];
  for (const name of expected) {
    const tool = tools.find((tool) => tool.name === `dottery_${name}`);
    expect(tool?.inputSchema.additionalProperties, name).toBe(false);
    expect(tool?.outputSchema?.additionalProperties, name).toBe(false);
  }
  expect((await client.listResources()).resources).toEqual(
    expect.arrayContaining([expect.objectContaining({ uri: "dottery://inbox" })]),
  );
});

test("loads both reference sources through daemon intake and tags its History edits with AI origin", async () => {
  const referencePath = join(directory, "project", "model.png");
  await writeFile(referencePath, png);
  const added = await call("add_reference", { ...scope, ...upload, name: "Uploaded" });
  expect(added.structuredContent).toMatchObject({
    ...scope,
    origin: "ai:e5",
    width: 2,
    height: 2,
    revision: 1,
    palette: ["#00000000", "#000000ff", "#ffffffff"],
  });
  const reference_id = added.structuredContent?.reference_id;
  const info = await call("get_reference_info", { ...scope, reference_id });
  expect(info.structuredContent).toMatchObject({
    reference: { name: "Uploaded", placement: "below", scale: 1, opacity: 50 },
  });
  const fromPath = await call("add_reference", {
    ...scope,
    source: { path: referencePath },
    placement: "above",
  });
  expect(fromPath.structuredContent).toMatchObject({ revision: 2 });
  const listed = await call("list_references", scope);
  expect(listed.structuredContent?.references).toMatchObject([
    { id: reference_id, placement: "below" },
    { id: fromPath.structuredContent?.reference_id, placement: "above" },
  ]);
  expect(JSON.stringify(listed)).not.toContain(referencePath);
  const changes = await call("get_changes_since", { project_id: scope.project_id, revision: 0 });
  expect(changes.structuredContent?.changes).toMatchObject([
    { revision: 1, origin: "ai:e5" },
    { revision: 2, origin: "ai:e5" },
  ]);
});

test("batches transform, opacity and visibility atomically, rejects intake in a batch, and undoes removal", async () => {
  const reference_id = await addReference();
  const reference = { ...scope, reference_id };
  await call("begin_batch", { project_id: scope.project_id, label: "Set up reference" });
  const updated = await call("update_reference", {
    ...reference,
    x: -1,
    rotation: 90,
    flip_h: true,
    placement: "side",
    opacity: 15,
    visible: false,
  });
  expect(updated.structuredContent).toMatchObject({ revision: 1, pending: true });
  const pending = await call("get_reference_info", reference);
  expect(pending.structuredContent).toMatchObject({
    revision: 1,
    pending: true,
    reference: { x: -1, rotation: 90, flipH: true, placement: "side", opacity: 15, visible: false },
  });
  for (const rejected of [
    await call("add_reference", { ...scope, ...upload }, true),
    await call("adopt_inbox_item", { ...scope, item_id: "item", mode: "asReference" }, true),
  ]) {
    expect(JSON.stringify(rejected.content)).toMatch(/end_batch/);
  }
  expect(
    (await call("end_batch", { project_id: scope.project_id })).structuredContent,
  ).toMatchObject({
    revision: 2,
    history: { undoCount: 2 },
  });
  await call("remove_reference", reference);
  expect((await call("list_references", scope)).structuredContent?.references).toEqual([]);
  await call("undo", { project_id: scope.project_id });
  expect((await call("get_reference_info", reference)).structuredContent?.reference).toEqual(
    pending.structuredContent?.reference,
  );
  await call("undo", { project_id: scope.project_id });
  expect((await call("get_reference_info", reference)).structuredContent?.reference).toMatchObject({
    x: 0,
    rotation: 0,
    flipH: false,
    placement: "below",
    opacity: 50,
    visible: true,
  });
});

test("renders guide-free PNG layouts and ranks exact sprite-space OKLab differences", async () => {
  const reference = { ...scope, reference_id: await addReference() };
  const side = image(
    await call("render_reference_compare", { ...reference, layout: "side-by-side" }),
  );
  expect([side.width, side.height, ...side.data]).toEqual([
    5,
    2,
    ...black,
    ...black,
    ...clear,
    ...black,
    ...black,
    ...black,
    ...black,
    ...clear,
    ...black,
    ...white,
  ]);
  const overlay = image(
    await call("render_reference_compare", { ...reference, layout: "overlay" }),
  );
  expect([...overlay.data]).toEqual([...black, ...black, ...black, 128, 128, 128, 255]);
  const strip = await call("render_reference_compare", { ...reference, layout: "flicker-strip" });
  expect(strip.structuredContent).toMatchObject({ width: 7, height: 14, layout: "flicker-strip" });
  expect(image(strip).data.slice(-12, -4)).toEqual(new Uint8ClampedArray([...black, ...white]));
  const compared = (await call("compare_to_reference", reference)).structuredContent;
  expect(compared?.mean_distance).toBeCloseTo(0.25);
  expect(compared?.similarity).toBeCloseTo(0.8);
  expect(compared?.worst_regions).toMatchObject([{ x: 1, y: 1, width: 1, height: 1 }]);
  expect(
    (
      await call("compare_to_reference", {
        ...reference,
        region: { x: 1, y: 1, width: 1, height: 1 },
      })
    ).structuredContent?.similarity,
  ).toBeCloseTo(0.5);
  const region = { x: 0, y: 0, width: 2, height: 1 };
  expect(
    (await call("compare_to_reference", { ...reference, region })).structuredContent,
  ).toMatchObject({
    region,
    similarity: 1,
    mean_distance: 0,
    worst_regions: [],
  });
});

test("pixelates read-only unless given an explicit target; a write is one reversible edit", async () => {
  const reference = { ...scope, reference_id: await addReference() };
  const args = { ...reference, width: 2, height: 2, method: "nearest" };
  const palette = await call("reference_palette", { ...reference, max_colors: 3 });
  expect(palette.structuredContent?.colors).toEqual(["#00000000", "#000000ff", "#ffffffff"]);
  const preview = await call("reference_pixelate", { ...args, colors: 3 });
  expect(preview.structuredContent).toMatchObject({ revision: 1, changed: false });
  expect([...image(preview).data]).toEqual([...black, ...black, ...black, ...white]);
  await call("reference_pixelate", { ...args, target: { layer: "missing", frame: 0 } }, true);
  const written = await call("reference_pixelate", { ...args, target });
  expect(written.structuredContent).toMatchObject({
    revision: 2,
    changed: true,
    history: { undoCount: 2 },
  });
  expect([...image(written).data]).toEqual([...image(preview).data]);
  expect((await call("compare_to_reference", reference)).structuredContent?.similarity).toBe(1);
  await call("undo", { project_id: scope.project_id });
  expect((await call("compare_to_reference", reference)).structuredContent?.similarity).toBeCloseTo(
    0.8,
  );
});

test("rejects noncanonical base64 and mismatched MIME before changing revision", async () => {
  const noncanonical = await call(
    "add_reference",
    { ...scope, source: { base64: "QR==", mime: "image/png" } },
    true,
  );
  expect(JSON.stringify(noncanonical.content)).toMatch(/canonical base64/);
  await call("add_reference", { ...scope, source: { ...upload.source, mime: "image/jpeg" } }, true);
  await call("add_reference", { ...scope, source: { ...upload.source, path: "model.png" } }, true);
  const path = join(directory, "outside.png");
  await writeFile(path, png);
  const disallowed = await call("add_reference", { ...scope, source: { path } }, true);
  expect(JSON.stringify(disallowed.content)).toMatch(/allow|root/i);
  expect(JSON.stringify(disallowed.content)).not.toContain(directory);
  expect((await call("list_references", scope)).structuredContent).toMatchObject({
    revision: 0,
    references: [],
  });
});

test("an intervening daemon edit makes a reference upload stale", async () => {
  const request = globalThis.fetch;
  const race = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (String(input).includes("/references/upload?")) {
      const changed = await request(`${daemon.url}/api/projects/project/commands`, {
        method: "POST",
        headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
        body: JSON.stringify({
          origin: "user",
          command: {
            type: "RenameLayer",
            params: { spriteId: "sprite", layerId: "ink", name: "User ink" },
          },
        }),
      });
      expect(changed.status).toBe(200);
    }
    return request(input, init);
  });
  try {
    const stale = await call("add_reference", { ...scope, ...upload }, true);
    expect(JSON.stringify(stale.content)).toMatch(/409/);
    expect((await call("list_references", scope)).structuredContent).toMatchObject({
      revision: 1,
      references: [],
    });
    const changes = await call("get_changes_since", { project_id: scope.project_id, revision: 0 });
    expect(changes.structuredContent?.changes).toMatchObject([{ revision: 1, origin: "user" }]);
  } finally {
    race.mockRestore();
  }
});

test("rejects an oversized pixelation preview before committing to a valid target", async () => {
  const width = 272;
  const height = 272;
  const created = await call("create_sprite", {
    project_id: scope.project_id,
    width,
    height,
    colorMode: "rgba",
    palette_id: "palette",
  });
  const sprite_id = created.structuredContent?.sprite_id;
  const layer = created.structuredContent?.layer;
  const data = new Uint8ClampedArray(width * height * 4);
  let random = 123;
  for (let offset = 0; offset < data.length; offset++) {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    data[offset] = random >>> 24;
  }
  const binary = Buffer.from(encodePng({ width, height, data }));
  expect(binary.length).toBeGreaterThan(256 * 1024);
  const addressed = { ...scope, sprite_id };
  const reference = await call("add_reference", {
    ...addressed,
    source: { base64: binary.toString("base64"), mime: "image/png" },
  });
  const args = {
    ...addressed,
    reference_id: reference.structuredContent?.reference_id,
    width,
    height,
  };
  await call("reference_pixelate", { ...args, width: 1025 }, true);
  const failed = await call("reference_pixelate", { ...args, target: { layer, frame: 0 } }, true);
  expect(JSON.stringify(failed.content)).toMatch(/exceeds 256 KiB/);
  expect((await call("list_references", addressed)).structuredContent).toMatchObject({
    revision: 2,
  });
});

test("exposes watched inbox metadata and adopts the same file as a sprite or reference", async () => {
  expect((await call("list_inbox")).structuredContent?.items).toEqual([]);
  await writeFile(join(directory, "inbox", "Study.png"), png);
  const items = async () => (await call("list_inbox")).structuredContent?.items;
  await expect.poll(items).toMatchObject([{ name: "Study.png", size: png.byteLength }]);
  const resource = await client.readResource({ uri: "dottery://inbox" });
  const item = resource.contents[0];
  if (item?.mimeType !== "application/json" || !("text" in item))
    throw new Error("Inbox resource must contain JSON");
  const expected = await items();
  expect(JSON.parse(item.text)).toEqual({ items: expected });
  expect(item.text).not.toContain(directory);
  const { items: resourceItems } = JSON.parse(item.text) as { items: { id: string }[] };
  const item_id = resourceItems[0]?.id;
  if (!item_id) throw new Error("Missing inbox ID");
  const adopted = await call("adopt_inbox_item", { ...scope, item_id, mode: "asSprite" });
  expect(adopted.structuredContent).toMatchObject({
    project_id: scope.project_id,
    revision: 1,
    width: 2,
    height: 2,
  });
  expect(adopted.structuredContent?.sprite_id).not.toBe(scope.sprite_id);
  expect(adopted.structuredContent).not.toHaveProperty("reference_id");
  const art = await call("export_png", {
    ...scope,
    sprite_id: adopted.structuredContent?.sprite_id,
  });
  expect([...image(art).data]).toEqual([...black, ...black, ...black, ...white]);
  await call("undo", { project_id: scope.project_id });
  const reference = await call("adopt_inbox_item", { ...scope, item_id, mode: "asReference" });
  expect(reference.structuredContent).toMatchObject({
    ...scope,
    reference_id: expect.any(String),
    revision: 3,
  });
  expect(await items()).toEqual(expected);
  const changes = await call("get_changes_since", { project_id: scope.project_id, revision: 0 });
  expect(changes.structuredContent?.changes).toMatchObject([
    { origin: "ai:e5" },
    { origin: "ai:e5" },
    { origin: "ai:e5" },
  ]);
});
