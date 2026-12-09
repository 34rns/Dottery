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
import { startDaemon } from "@dottery/daemon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { expect, test } from "vitest";
import { createMcpServer } from "./server.js";

test("critique is read-only and safe repairs use exact revisions and one shared Undo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dottery-quality-"));
  const configPath = join(dir, "daemon.json");
  const daemon = await startDaemon({ configPath, port: 0 });
  const client = new Client({ name: "quality-test", version: "1" });
  try {
    const project_id = "workshop";
    const scope = { sprite_id: "sprite", layer: "ink", frames: [0] };
    const palette = createPalette({ id: "palette" });
    const data = new Uint8ClampedArray(8 * 8 * 4);
    const color = [220, 100, 60, 255];
    for (const [x, y] of [
      [0, 0],
      [7, 0],
      [3, 4],
      [4, 4],
      [3, 5],
      [4, 5],
    ] as const)
      data.set(color, (y * 8 + x) * 4);
    const sprite = createSprite({
      id: "sprite",
      width: 12,
      height: 12,
      paletteId: palette.id,
      layers: [createLayer({ id: "ink" })],
      cels: [
        createCel({
          layerId: "ink",
          frameIndex: 0,
          x: 1,
          y: 1,
          buffer: createRgbaBuffer(8, 8, data),
        }),
      ],
    });
    const project = createProject({ id: project_id, palettes: [palette], sprites: [sprite] });
    const port = daemon.url;
    const request = async (path: string, body?: unknown) => {
      const reply = await fetch(`${port}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      expect(reply.ok).toBe(true);
      return (await reply.json()) as { snapshot: string; revision: number };
    };
    const snapshot = () => request(`/api/projects/${project_id}`);
    await request("/api/projects", { snapshot: serializeProject(project) });
    const server = await createMcpServer({ configPath, daemonUrl: daemon.url });
    const [local, remote] = InMemoryTransport.createLinkedPair();
    await server.connect(local);
    await client.connect(remote);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const reply = await client.callTool({
        name: `dottery_${name}`,
        arguments: { project_id, ...args },
      });
      if (reply.isError) throw new Error(JSON.stringify(reply.content));
      return (reply as CallToolResult).structuredContent;
    };
    const prior = await snapshot();
    const review = await call("critique_sprite", {
      scope,
      rubric: { categories: ["clusters", "style", "animation"] },
    });
    expect(review).toMatchObject({
      coordinate_space: "cel-local",
      revision: 0,
      changed: false,
      scores: { style: null, animation: null },
    });
    expect((await snapshot()).snapshot).toBe(prior.snapshot);
    const issues = [
      { kind: "orphan", frame: 0, x: 0, y: 0 },
      { kind: "orphan", frame: 0, x: 7, y: 0 },
    ];
    expect(review?.safe_repairs).toEqual(
      expect.arrayContaining(
        issues.map((entry) =>
          expect.objectContaining({
            ...entry,
            tool_call: expect.objectContaining({ name: "dottery_auto_fix" }),
          }),
        ),
      ),
    );
    await expect(
      call("auto_fix", {
        scope,
        issues: [...issues, { kind: "orphan", frame: 0, x: 3, y: 5 }],
        expected_revision: 0,
      }),
    ).rejects.toThrow(/safe repair/i);
    expect((await snapshot()).revision).toBe(0);
    await call("begin_batch", { label: "Staged critique" });
    expect(
      await call("critique_sprite", { scope, rubric: { categories: ["clusters"] } }),
    ).toMatchObject({ pending: true, safe_repairs: [] });
    await expect(call("auto_fix", { scope, issues, expected_revision: 0 })).rejects.toThrow(
      /staged batch/i,
    );
    await expect(call("end_batch")).rejects.toThrow(/empty batch/i);
    expect(await call("auto_fix", { scope, issues, expected_revision: 0 })).toMatchObject({
      repaired: 2,
      revision: 1,
      history: { undoCount: 1 },
    });
    const current = await call("critique_sprite", { scope, rubric: { categories: ["clusters"] } });
    expect(current).toMatchObject({ revision: 1, safe_repairs: [], scores: { clusters: 100 } });
    await expect(call("auto_fix", { scope, issues, expected_revision: 0 })).rejects.toThrow(
      /revision/i,
    );
    await call("undo");
    expect((await snapshot()).snapshot).toBe(prior.snapshot);
  } finally {
    await client.close();
    await daemon.close();
    await rm(dir, { recursive: true, force: true });
  }
});
