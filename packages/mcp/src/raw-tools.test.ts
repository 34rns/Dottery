import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCel,
  createFrame,
  createIndexedBuffer,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  serializeProject,
} from "@dottery/core";
import { serializeBuffer } from "@dottery/core/commands";
import { type DaemonHandle, startDaemon } from "@dottery/daemon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createMcpServer } from "./index.js";

let dir: string;
let daemon: DaemonHandle;
let client: Client;
const project = { project_id: "p" };
const rgba = { ...project, sprite_id: "s", layer: "l", frame: 0 };
const link = { ...rgba, layer: "link", frame: 1 };
const indexed = { ...project, sprite_id: "i", layer: "il", frame: 0 };
const region = { x: 1, y: 0, width: 2, height: 2 };
const visible = { r: 255, g: 100, b: 200, a: 255 };

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dottery-mcp-raw-"));
  const configPath = join(dir, "daemon.json");
  daemon = await startDaemon({ port: 0, configPath });
  const palette = createPalette({
    id: "pal",
    colors: [{ r: 0, g: 0, b: 0, a: 0 }, visible, visible],
  });
  const owner = createCel({
    layerId: "l",
    frameIndex: 0,
    x: 2,
    y: -1,
    buffer: createRgbaBuffer(5, 4),
  });
  const snapshot = serializeProject(
    createProject({
      id: "p",
      palettes: [palette],
      sprites: [
        createSprite({
          id: "s",
          width: 6,
          height: 6,
          paletteId: palette.id,
          layers: [createLayer({ id: "l" }), createLayer({ id: "link" })],
          frames: [createFrame(), createFrame({ index: 1 })],
          cels: [owner, createLinkedCel(owner, { layerId: "link", frameIndex: 1, x: -2 })],
        }),
        createSprite({
          id: "i",
          width: 6,
          height: 6,
          paletteId: palette.id,
          colorMode: "indexed",
          layers: [createLayer({ id: "il" })],
          cels: [createCel({ layerId: "il", frameIndex: 0, buffer: createIndexedBuffer(6, 6) })],
        }),
      ],
    }),
  );
  expect((await request("/api/projects", { snapshot })).ok).toBe(true);
  const server = await createMcpServer({ daemonUrl: daemon.url, configPath, clientName: "raw" });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "raw-client", version: "1" });
  await client.connect(clientTransport);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await client?.close();
  await daemon?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

function request(path: string, body?: unknown) {
  return fetch(`${daemon.url}${path}`, {
    headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
  });
}

async function snapshot() {
  const reply = await request("/api/projects/p");
  expect(reply.ok).toBe(true);
  return (await reply.json()) as { snapshot: string; revision: number; history: unknown };
}

async function call(name: string, args: Record<string, unknown>) {
  const reply = await client.callTool({ name: `dottery_${name}`, arguments: args });
  if (reply.isError) throw new Error(JSON.stringify(reply.content));
  return reply.structuredContent;
}

function pixel(x: number, y: number, color = visible) {
  return {
    type: "SetPixels",
    params: {
      target: { spriteId: "s", layerId: "l", frameIndex: 0 },
      pixels: [{ x, y, color }],
    },
  };
}

test("capabilities lists the complete live MCP inventory including raw and workflow tools", async () => {
  const { tools } = await client.listTools();
  const names = tools.map(({ name }) => name).sort();
  expect(await call("get_capabilities", {})).toMatchObject({
    tools: names.map((name) => ({ name, version: 1 })),
  });
  expect(names).toContain("dottery_set_pixels_raw");
  const animation = tools.find(({ name }) => name === "dottery_animation_quick_start");
  expect(animation?.inputSchema.properties?.watch).toBeDefined();
});

test.each(["confirmed", "staged"])(
  "a %s 10,000-leaf operation list commits in one daemon Undo",
  async (mode) => {
    const before = await snapshot();
    const operations = Array.from({ length: 9999 }, (_, index) => ({
      type: "RenameLayer",
      params: { spriteId: "s", layerId: "l", name: index % 2 ? "B" : "A" },
    }));
    const args = { ...project, operations: [...operations, pixel(1, 0)] };
    await expect(
      call("apply_operations", { ...args, operations: [...args.operations, pixel(0, 0)] }),
    ).rejects.toThrow(/10000/);
    expect(await snapshot()).toEqual(before);
    if (mode === "staged") {
      await call("begin_batch", { ...project, label: "AI operations" });
      expect(await call("apply_operations", args)).toMatchObject({ pending: true, queued: 1 });
      expect(await snapshot()).toEqual(before);
    }
    const edited =
      mode === "staged" ? await call("end_batch", project) : await call("apply_operations", args);
    expect(edited).toMatchObject({
      changed: true,
      revision: 1,
      history: { undoCount: 1, undoLabel: "AI operations" },
      structural: true,
      bounds: null,
    });
    expect(await call("get_pixels_raw", { ...rgba, region })).toMatchObject({
      runs: [
        [1, "#ff64c8ff"],
        [3, "#00000000"],
      ],
    });
    await call("undo", project);
    expect((await snapshot()).snapshot).toBe(before.snapshot);
  },
  20_000,
);

test("bulk raster budget rejects atomically using the real addressed cel dimensions", async () => {
  const target = { spriteId: "i", layerId: "il", frameIndex: 0 };
  expect(
    (
      await request("/api/projects/p/commands", {
        origin: "user",
        command: {
          type: "SetCel",
          params: { target, buffer: serializeBuffer(createIndexedBuffer(128, 128)) },
        },
      })
    ).ok,
  ).toBe(true);
  const before = await snapshot();
  const fills = Array.from({ length: 1024 }, () => ({
    type: "FloodFill",
    params: { target, seed: { x: -1, y: 0 }, color: 0 },
  }));
  const operations = [pixel(1, 0), ...fills];
  await expect(call("apply_operations", { ...project, operations, dry_run: true })).rejects.toThrow(
    /raster sample visits/,
  );
  await expect(call("apply_operations", { ...project, operations })).rejects.toThrow(
    /raster sample visits/,
  );
  const daemonReply = await request("/api/projects/p/commands", {
    origin: "user",
    command: { type: "Batch", params: { bulk: true, commands: operations } },
  });
  expect(daemonReply.ok).toBe(false);
  expect(await daemonReply.json()).toMatchObject({
    error: expect.stringMatching(/raster sample visits/),
  });
  expect(await snapshot()).toEqual(before);
});

test("dry run predicts a net change and every linked target without touching committed history", async () => {
  const before = await snapshot();
  const args = { ...project, operations: [pixel(1, 0), pixel(3, 2)] };
  const bounds = { x: 1, y: 0, width: 3, height: 3 };
  const summary = {
    changed: true,
    bounds,
    structural: false,
    targets: [
      { spriteId: "s", layerId: "l", frameIndex: 0, bounds },
      { spriteId: "s", layerId: "link", frameIndex: 1, bounds },
    ],
  };
  for (const dry_run of [false, "true", null]) {
    await expect(call("apply_operations", { ...args, dry_run })).rejects.toThrow(/dry_run/);
  }
  expect(await call("apply_operations", { ...args, dry_run: true })).toMatchObject({
    ...summary,
    dry_run: true,
    pending: false,
    revision: 0,
    predicted_revision: 1,
  });
  const same = [pixel(1, 0), pixel(1, 0, { r: 0, g: 0, b: 0, a: 0 })];
  expect(
    await call("apply_operations", { ...project, operations: same, dry_run: true }),
  ).toMatchObject({
    changed: false,
    revision: 0,
    predicted_revision: 0,
    bounds: null,
    targets: [],
  });
  expect(await snapshot()).toEqual(before);
  expect(await call("apply_operations", args)).toMatchObject({ ...summary, revision: 1 });
});

test("dry run sees staged pixels and leaves the queued operations and Watch preference alone", async () => {
  const before = await snapshot();
  const original = globalThis.fetch;
  const commandPosts = vi.spyOn(globalThis, "fetch").mockImplementation(original);
  await call("begin_batch", { ...project, label: "Pending" });
  expect(await call("apply_operations", { ...project, operations: [pixel(1, 0)] })).toMatchObject({
    queued: 1,
    pending: true,
    changed: false,
  });
  const noChange = await call("apply_operations", {
    ...project,
    operations: [pixel(1, 0)],
    dry_run: true,
    watch: false,
  });
  expect(noChange).toMatchObject({ changed: false, pending: true, revision: 0 });
  expect(noChange).not.toHaveProperty("predicted_revision");
  await expect(
    call("apply_operations", {
      ...project,
      dry_run: true,
      operations: [
        pixel(2, 0),
        { type: "RemoveLayer", params: { spriteId: "s", layerId: "absent" } },
      ],
    }),
  ).rejects.toThrow(/layer/i);
  expect(await snapshot()).toEqual(before);
  expect(commandPosts.mock.calls.filter(([url]) => String(url).endsWith("/commands"))).toHaveLength(
    0,
  );
  expect(await call("get_pixels_raw", { ...rgba, region })).toMatchObject({
    pending: true,
    runs: [
      [1, "#ff64c8ff"],
      [3, "#00000000"],
    ],
  });
  expect(await call("end_batch", project)).toMatchObject({
    revision: 1,
    history: { undoCount: 1 },
  });
  const [post] = commandPosts.mock.calls.filter(([url]) => String(url).endsWith("/commands"));
  expect(JSON.parse(String(post?.[1]?.body))).not.toHaveProperty("watch");
  expect(await call("get_pixels_raw", { ...rgba, region })).toMatchObject({
    pending: false,
    runs: [
      [1, "#ff64c8ff"],
      [3, "#00000000"],
    ],
  });
});

test("a dry run reverting a staged pixel omits a prediction for the eventual committed revision", async () => {
  const before = await snapshot();
  await call("begin_batch", { ...project, label: "Revert in batch" });
  await call("apply_operations", { ...project, operations: [pixel(1, 0)] });
  const revert = { ...project, operations: [pixel(1, 0, { r: 0, g: 0, b: 0, a: 0 })] };
  const preview = await call("apply_operations", { ...revert, dry_run: true });
  expect(preview).toMatchObject({ changed: true, pending: true, revision: 0 });
  expect(preview).not.toHaveProperty("predicted_revision");
  expect(await call("get_pixels_raw", { ...rgba, region })).toMatchObject({
    runs: [
      [1, "#ff64c8ff"],
      [3, "#00000000"],
    ],
  });
  await call("apply_operations", revert);
  expect(await call("end_batch", project)).toMatchObject({ changed: false, revision: 0 });
  expect(await snapshot()).toEqual(before);
});

test("dry-run and commit reject command bytes over the shared transport cap", async () => {
  const before = await snapshot();
  const args = {
    ...project,
    operations: [
      {
        type: "SetCel",
        params: {
          target: { spriteId: "s", layerId: "l", frameIndex: 0 },
          buffer: {
            colorMode: "rgba",
            width: 512,
            height: 512,
            encoding: "base64",
            data: "A".repeat(1_398_104),
          },
        },
      },
    ],
  };
  await expect(call("apply_operations", { ...args, dry_run: true })).rejects.toThrow(/1 MiB/);
  await expect(call("apply_operations", args)).rejects.toThrow(/1 MiB/);
  expect(await snapshot()).toEqual(before);
});

test("raw RGBA uses cel-local coordinates, preserves hidden bytes and shared Undo", async () => {
  const before = await snapshot();
  const bounds = { x: 1, y: 0, width: 2, height: 2 };
  const args = {
    ...link,
    region,
    color_mode: "rgba",
    runs: [
      [3, "#Ab010200"],
      [1, "#00000000"],
    ],
  };
  expect(await call("set_pixels_raw", args)).toMatchObject({
    changed: true,
    revision: 1,
    bounds,
    history: { undoCount: 1 },
  });
  for (const target of [rgba, link]) {
    expect(await call("get_pixels_raw", { ...target, region })).toMatchObject({
      region,
      revision: 1,
      color_mode: "rgba",
      runs: [
        [3, "#ab010200"],
        [1, "#00000000"],
      ],
    });
  }
  expect(await call("set_pixels_raw", args)).toMatchObject({
    revision: 1,
    changed: false,
    bounds: null,
    history: { undoCount: 1 },
  });
  await call("undo", project);
  expect((await snapshot()).snapshot).toBe(before.snapshot);
});

test("raw indexed runs keep duplicate palette indices distinct and guard explicit stale revisions", async () => {
  const args = {
    ...indexed,
    region,
    color_mode: "indexed",
    runs: [
      [1, 1],
      [2, 2],
      [1, 0],
    ],
  };
  expect(await call("set_pixels_raw", { ...args, expected_revision: 0 })).toMatchObject({
    revision: 1,
    changed: true,
    history: { undoCount: 1 },
  });
  expect(await call("get_pixels_raw", { ...indexed, region })).toMatchObject({
    color_mode: "indexed",
    runs: [
      [1, 1],
      [2, 2],
      [1, 0],
    ],
  });
  await expect(
    call("set_pixels_raw", { ...args, runs: [[4, 0]], expected_revision: 0 }),
  ).rejects.toThrow(/revision/);
  expect(await call("get_pixels_raw", { ...indexed, region })).toMatchObject({
    revision: 1,
    runs: [
      [1, 1],
      [2, 2],
      [1, 0],
    ],
  });
});

test("raw write supplies exact compact bounds when the daemon omits an oversized patch", async () => {
  const target = { spriteId: "s", layerId: "l", frameIndex: 0 };
  const region = { x: 0, y: 0, width: 128, height: 128 };
  expect(
    (
      await request("/api/projects/p/commands", {
        origin: "user",
        command: {
          type: "SetCel",
          params: { target, buffer: serializeBuffer(createRgbaBuffer(128, 128)) },
        },
      })
    ).ok,
  ).toBe(true);
  const before = await snapshot();
  const original = globalThis.fetch;
  let resync = false;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
    const response = await original(url, options);
    if (String(url).endsWith("/commands")) {
      const body = (await response.clone().json()) as { resync?: boolean };
      resync = body.resync === true;
    }
    return response;
  });
  const args = { ...rgba, region, color_mode: "rgba", runs: [[16_384, "#12345600"]] };
  expect(await call("set_pixels_raw", args)).toMatchObject({
    changed: true,
    bounds: region,
    revision: 2,
    history: { undoCount: 2 },
  });
  expect(resync).toBe(true);
  expect(await call("get_pixels_raw", { ...rgba, region })).toMatchObject({ runs: args.runs });
  await call("undo", project);
  expect((await snapshot()).snapshot).toBe(before.snapshot);
});

test("raw rejects missing or locked targets, out-of-range rectangles and malformed streams", async () => {
  const before = await snapshot();
  const args = { ...indexed, region, color_mode: "indexed", runs: [[4, 2]] };
  for (const invalid of [
    { ...args, frame: 1 },
    { ...args, layer: "absent" },
    { ...args, region: { ...region, x: 0.5 } },
    { ...args, region: { ...region, width: 2049 } },
    { ...args, region: { ...region, width: 6 } },
    { ...args, region: { x: 0, y: 0, width: 2048, height: 2048 } },
    {
      ...args,
      runs: [
        [0, 2],
        [4, 2],
      ],
    },
    { ...args, runs: [[3, 2]] },
    {
      ...args,
      runs: [
        [3, 2],
        [2, 1],
      ],
    },
    { ...args, runs: [[4, 3]] },
    { ...args, runs: [[4, "#1234"]] },
    { ...rgba, region, color_mode: "rgba", runs: [[4, "#12345600\n"]] },
    { ...args, runs: Array.from({ length: 16_385 }, () => [1, 0]) },
    { ...args, color_mode: "rgba", runs: [[4, "#12345600"]] },
  ]) {
    await expect(call("set_pixels_raw", invalid)).rejects.toThrow();
  }
  await expect(call("get_pixels_raw", { ...rgba, frame: 1, region })).rejects.toThrow(/cel/i);
  await expect(call("get_pixels_raw", { ...rgba, region: { ...region, x: 4 } })).rejects.toThrow(
    /inside/i,
  );
  expect(await snapshot()).toEqual(before);
  await call("set_layer_props", { ...project, sprite_id: "s", layer: "link", locked: true });
  const locked = await snapshot();
  expect(await call("get_pixels_raw", { ...link, region })).toMatchObject({
    runs: [[4, "#00000000"]],
  });
  await expect(
    call("set_pixels_raw", { ...rgba, region, color_mode: "rgba", runs: [[4, "#12345600"]] }),
  ).rejects.toThrow(/locked/i);
  expect(await snapshot()).toEqual(locked);
});
