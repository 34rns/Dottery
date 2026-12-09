import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCel,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  serializeProject,
} from "@dottery/core";
import { decodePng } from "@dottery/core/formats";
import { startDaemon } from "@dottery/daemon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { expect, test, vi } from "vitest";
import { createMcpServer } from "./server.js";

test("SDK review, STOP, snapshots and variants share one confirmed history", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dottery-e16-sdk-"));
  const configPath = join(dir, "daemon.json");
  const origin = "http://127.0.0.1:4173";
  const project_id = "review";
  const path = `/api/projects/${project_id}`;
  const daemon = await startDaemon({ port: 0, configPath, allowedOrigins: [origin] });
  const client = new Client({ name: "e16-sdk", version: "1" });
  try {
    const palette = createPalette({ id: "palette" });
    const sprite = createSprite({
      id: "art",
      width: 4,
      height: 2,
      paletteId: palette.id,
      layers: [createLayer({ id: "ink" })],
      cels: [createCel({ layerId: "ink", frameIndex: 0, buffer: createRgbaBuffer(4, 2) })],
    });
    const before = serializeProject(
      createProject({ id: project_id, sprites: [sprite], palettes: [palette] }),
    );
    async function http(route: string, body?: unknown, editor = false) {
      const response = await fetch(`${daemon.url}${route}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "content-type": "application/json",
          ...(editor ? { origin } : { authorization: `Bearer ${daemon.token}` }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      expect(response.ok).toBe(true);
      return (await response.json()) as Record<string, unknown>;
    }
    await http("/api/projects", { snapshot: before });
    const server = await createMcpServer({ daemonUrl: daemon.url, configPath });
    const [remote, local] = InMemoryTransport.createLinkedPair();
    await server.connect(remote);
    await client.connect(local);
    async function call(name: string, args: Record<string, unknown> = {}) {
      const response = await client.callTool({
        name: `dottery_${name}`,
        arguments: { project_id, ...args },
      });
      if (response.isError) throw new Error(JSON.stringify(response.content));
      return response as CallToolResult;
    }
    const paint = {
      sprite_id: "art",
      layer: "ink",
      frame: 0,
      pixels: [{ x: 1, y: 0, color: "#f02010ff" }],
    };
    await call("set_status", { text: "Fit the pose", reason: "Read the outline" });
    await call("set_plan", { steps: [{ id: "pose", title: "Fit the pose", state: "active" }] });
    await call("update_plan_step", { step_id: "pose", state: "done" });
    await call("note_layer", { layer: "ink", note: "Outline" });
    expect(await http(`${path}/ai`)).toMatchObject({
      status: { text: "Fit the pose" },
      plan: [{ id: "pose", state: "done" }],
      layerNotes: [{ layerId: "ink", note: "Outline" }],
    });
    await call("begin_batch", { label: "Staged pose" });
    await call("set_pixels", paint);
    await http(`${path}/ai/stop`, {}, true);
    await http(`${path}/ai`, { type: "resume" }, true);
    await expect(call("end_batch")).rejects.toThrow(/stop/i);
    expect(await http(path)).toMatchObject({
      revision: 0,
      snapshot: before,
      history: { undoCount: 0 },
    });

    await http(`${path}/ai`, { type: "configure", mode: "checkpoints" }, true);
    const saved = (await call("save_snapshot", { name: "Start" })).structuredContent?.snapshot as {
      id: string;
    };
    await call("set_pixels", paint);
    const submitted = (await call("submit_checkpoint", { stage: "Pose", summary: "First stroke" }))
      .structuredContent?.checkpoint as { id: string };
    expect(
      (await call("wait_for_checkpoint", { checkpoint_id: submitted.id, timeout_ms: 1 }))
        .structuredContent,
    ).toMatchObject({ timed_out: true, checkpoint: { decision: "pending" } });
    const fetchDirect = globalThis.fetch;
    let enterWait = () => {};
    let enterFence = () => {};
    const waiting = new Promise<void>((resolve) => {
      enterWait = resolve;
    });
    const fenced = new Promise<void>((resolve) => {
      enterFence = resolve;
    });
    const capture = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, options) => {
      const response = await fetchDirect(input, options);
      if (String(input).includes("?checkpoint=")) enterWait();
      if (String(input).endsWith("?epoch=1")) enterFence();
      return response;
    });
    try {
      const wait = call("wait_for_checkpoint", { checkpoint_id: submitted.id, timeout_ms: 4_000 });
      await waiting;
      const queued = expect(
        call("set_pixels", { ...paint, pixels: [{ x: 2, y: 0, color: "#ff0000ff" }] }),
      ).rejects.toThrow(/stop/i);
      await fenced;
      await http(`${path}/ai/stop`, {}, true);
      await http(`${path}/ai`, { type: "resume" }, true);
      await http(`${path}/ai`, { type: "decide", id: submitted.id, choice: "approved" }, true);
      expect((await wait).structuredContent).toMatchObject({
        checkpoint: { decision: "approved" },
      });
      await queued;
      expect((await http(path)).revision).toBe(1);
    } finally {
      capture.mockRestore();
    }
    expect(
      (await call("get_checkpoint_decision", { checkpoint_id: submitted.id })).structuredContent,
    ).toMatchObject({ checkpoint: { decision: "approved" } });
    expect(
      (await call("restore_snapshot", { snapshot_id: saved.id })).structuredContent,
    ).toMatchObject({ revision: 2 });
    expect(await http(path)).toMatchObject({ snapshot: before, history: { undoCount: 2 } });
    await http(`${path}/ai`, { type: "configure", mode: "autopilot" }, true);
    const variants = [];
    for (const name of ["A", "B"]) {
      const result = await call("create_variant", { sprite_id: "art", name });
      variants.push(result.structuredContent?.variant as { id: string });
    }
    const a = variants[0]?.id;
    expect(a).toBeTruthy();
    const sheet = await call("compare_variants", { variant_ids: variants.map(({ id }) => id) });
    const image = sheet.content.find((entry) => entry.type === "image");
    if (image?.type !== "image") throw new Error("Missing comparison PNG");
    expect(decodePng(Buffer.from(image.data, "base64")).width).toBeGreaterThan(4);
    const variantInfo = (await call("get_sprite_info", { sprite_id: a })).structuredContent
      ?.sprite as { layers: { id: string }[] };
    await call("set_pixels", { ...paint, sprite_id: a, layer: variantInfo.layers[0]?.id });
    expect((await call("promote_variant", { variant_id: a })).structuredContent).toMatchObject({
      revision: 6,
    });
  } finally {
    await client.close();
    await daemon.close();
    await rm(dir, { recursive: true, force: true });
  }
});
