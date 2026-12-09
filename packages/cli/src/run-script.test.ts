import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AuditTrail,
  cloneProject,
  createCel,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  serializeProject,
} from "@dottery/core";
import { History } from "@dottery/core/commands";
import { decodeNative, decodePng, encodeNative } from "@dottery/core/formats";
import { type DaemonHandle, startDaemon } from "@dottery/daemon";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { runScript } from "./run-script.js";

const target = { spriteId: "sprite", layerId: "layer", frameIndex: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const green = { r: 0, g: 255, b: 0, a: 255 };
const projectId = "project / café";
const project = createProject({
  id: projectId,
  palettes: [createPalette({ id: "palette" })],
  sprites: [
    createSprite({
      id: target.spriteId,
      paletteId: "palette",
      width: 2,
      height: 1,
      layers: [createLayer({ id: target.layerId })],
      cels: [createCel({ layerId: target.layerId, frameIndex: 0, buffer: createRgbaBuffer(2, 1) })],
    }),
  ],
});
const pixel = (x: unknown, y = 0, color: unknown = red) => ({
  type: "SetPixels",
  params: { target, pixels: [{ x, y, color }] },
});
const png = { format: "png", out: "paint.png", spriteId: target.spriteId, frames: [0] };
const native = { format: "native", out: "edited.dottery" };

let directory: string;
let daemon: DaemonHandle | undefined;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "dottery-run-"));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await daemon?.close();
  daemon = undefined;
  await rm(directory, { recursive: true, force: true });
});

async function script(data: unknown) {
  const path = join(directory, "script.json");
  await writeFile(path, JSON.stringify(data));
  return ["run", path];
}

test("detached script writes retain prior audited revisions and append the new edit", async () => {
  const working = cloneProject(project);
  const trail = new AuditTrail(working);
  const patch = new History(working).execute(pixel(0));
  trail.append(working, patch, {
    revision: 1,
    timestamp: "2026-12-09T00:00:00.000Z",
    origin: "ai:test",
    label: "First pixel",
  });
  await writeFile(join(directory, "base.dottery"), encodeNative({ ...working, audit: trail.data }));
  await runScript(
    await script({ project: "base.dottery", operations: [pixel(1, 0, green)], exports: [native] }),
  );
  const saved = new AuditTrail(decodeNative(await readFile(join(directory, "edited.dottery"))));
  expect(saved.entries.map(({ label }) => label)).toEqual(["First pixel", "Run script"]);
  expect(serializeProject(saved.projectAt(1))).toBe(serializeProject(working));
});

async function startLive() {
  const configPath = join(directory, "daemon.json");
  const handle = await startDaemon({ configPath, port: 0 });
  daemon = handle;
  const base = `${handle.url}/api/projects`;
  const path = `${base}/${encodeURIComponent(projectId)}`;
  const headers = {
    authorization: `Bearer ${handle.token}`,
    "content-type": "application/json",
  };
  const registered = await fetch(base, {
    method: "POST",
    headers,
    body: JSON.stringify({ snapshot: serializeProject(project) }),
  });
  expect(registered.status).toBe(200);
  return {
    options: ["--config", configPath, "--daemon-url", handle.url],
    snapshot: async () => (await fetch(path, { headers })).json(),
    post: (command: unknown, action = "commands") =>
      fetch(`${path}/${action}`, { method: "POST", headers, body: JSON.stringify(command) }),
    observePost: (afterCommit?: (response: Response) => Promise<Response>) => {
      const posts: unknown[] = [];
      const fetchFromDaemon = globalThis.fetch;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
        const response = await fetchFromDaemon(url, init);
        if (String(url) !== `${path}/commands` || typeof init?.body !== "string") return response;
        posts.push(JSON.parse(init.body));
        return afterCommit ? afterCommit(response) : response;
      });
      return posts;
    },
  };
}

test("expands exact JSON values and zero-based loops, then exports unchanged-size PNG and native pixels", async () => {
  const original = encodeNative(project);
  await writeFile(join(directory, "base.dottery"), original);
  const args = await script({
    project: "base.dottery",
    vars: { count: 2, target, red },
    operations: [
      {
        repeat: {
          as: "x",
          count: { $var: "count" },
          operations: [
            {
              type: "SetPixels",
              params: {
                target: { $var: "target" },
                pixels: [{ x: { $var: "x" }, y: 0, color: { $var: "red" } }],
              },
            },
          ],
        },
      },
      pixel(1, 0, green),
    ],
    exports: [png, native],
  });
  await expect(runScript(args)).resolves.toMatch(/3 operations.*2 files/);
  const expected = [255, 0, 0, 255, 0, 255, 0, 255];
  const raster = decodePng(await readFile(join(directory, "paint.png")));
  expect([raster.width, raster.height, [...raster.data]]).toEqual([2, 1, expected]);
  const edited = decodeNative(await readFile(join(directory, "edited.dottery")));
  expect(edited.sprites[0]?.cels[0]?.buffer.data).toEqual(Uint8ClampedArray.from(expected));
  expect(await readFile(join(directory, "base.dottery"))).toEqual(Buffer.from(original));
});

test("rejects an unknown variable after a valid command without creating exports", async () => {
  await writeFile(join(directory, "base.dottery"), encodeNative(project));
  const args = await script({
    project: "base.dottery",
    operations: [pixel(0), pixel({ $var: "missing" })],
    exports: [png],
  });
  await expect(runScript(args)).rejects.toThrow(/unknown variable.*missing/i);
  expect((await readdir(directory)).sort()).toEqual(["base.dottery", "script.json"]);
});

test("loads a trusted TypeScript default data export with Node type stripping", async () => {
  await writeFile(join(directory, "base.dottery"), encodeNative(project));
  const path = join(directory, "script with space.ts");
  await writeFile(
    path,
    `const x: number = 1;\nexport default { project: "base.dottery", operations: ${JSON.stringify([
      pixel(1),
    ]).replace('"x":1', '"x":x')}, exports: [${JSON.stringify(png)}] } as const;`,
  );
  await runScript(["run", path]);
  const raster = decodePng(await readFile(join(directory, "paint.png")));
  expect([...raster.data]).toEqual([0, 0, 0, 0, 255, 0, 0, 255]);
});

test("a slow TypeScript module times out before editing or writing an export", async () => {
  const original = encodeNative(project);
  await writeFile(join(directory, "base.dottery"), original);
  const path = join(directory, "slow.ts");
  await writeFile(
    path,
    `await new Promise((ready) => setTimeout(ready, 5500));\nexport default ${JSON.stringify({ project: "base.dottery", operations: [pixel(0)], exports: [png] })};`,
  );
  await expect(runScript(["run", path])).rejects.toThrow(/TypeScript.*timed out/i);
  expect((await readdir(directory)).sort()).toEqual(["base.dottery", "slow.ts"]);
  expect(await readFile(join(directory, "base.dottery"))).toEqual(Buffer.from(original));
}, 12000);

test.each([
  ["nested Batch", [{ type: "Batch", params: { commands: [pixel(0)] } }], /leaf/i],
  [
    "more than 512 expanded leaves",
    [{ repeat: { as: "iteration", count: 257, operations: [pixel(0), pixel(0)] } }],
    /512/,
  ],
  [
    "invalid leaf inside a zero-iteration repeat",
    [{ repeat: { as: "iteration", count: 0, operations: [{ type: "SetPixels" }] } }],
    /params/i,
  ],
])("rejects %s before writing files", async (_, operations, message) => {
  await writeFile(join(directory, "base.dottery"), encodeNative(project));
  const args = await script({ project: "base.dottery", operations, exports: [png] });
  await expect(runScript(args)).rejects.toThrow(message);
  expect((await readdir(directory)).sort()).toEqual(["base.dottery", "script.json"]);
});

test("limits the descriptor after substitution, before core command validation", async () => {
  const value = { $var: "block" };
  const args = await script({
    project: "base.dottery",
    vars: { block: "x".repeat(530_000) },
    operations: [pixel(value, 0, value)],
    exports: [png],
  });
  await expect(runScript(args)).rejects.toThrow(/1 MiB/);
});

test("bare --live selects the sole project and posts one user Batch with one Undo label", async () => {
  const live = await startLive();
  const posts = live.observePost();
  const operations = [pixel(0), pixel(1, 0, green)];
  const args = await script({ label: "Script paint", operations, exports: [png] });
  await runScript([...args, ...live.options, "--live"]);
  expect(posts).toEqual([
    {
      origin: "user",
      expectedRevision: 0,
      label: "Script paint",
      command: { type: "Batch", params: { commands: operations } },
    },
  ]);
  expect(await live.snapshot()).toMatchObject({
    revision: 1,
    history: { undoCount: 1, undoLabel: "Script paint" },
  });
  const raster = decodePng(await readFile(join(directory, "paint.png")));
  expect([...raster.data]).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
  const undo = await live.post({ origin: "user" }, "undo");
  expect(undo.status).toBe(200);
  expect(await live.snapshot()).toMatchObject({ snapshot: serializeProject(project) });
});

test("invalid operations and invalid exports leave the daemon and output files untouched", async () => {
  const live = await startLive();
  const posts = live.observePost();
  const bad = pixel(1);
  const invalidTarget = {
    ...bad,
    params: { ...bad.params, target: { ...target, layerId: "missing" } },
  };
  const args = await script({ operations: [pixel(0), invalidTarget], exports: [png] });
  await expect(runScript([...args, "--live", projectId, ...live.options])).rejects.toThrow(
    /layer/i,
  );
  await script({ operations: [pixel(0)], exports: [png, { ...png, tag: "missing" }] });
  await expect(runScript([...args, "--live", projectId, ...live.options])).rejects.toThrow();
  await writeFile(join(directory, "paint.png"), "existing");
  await script({ operations: [pixel(0)], exports: [native, png] });
  await expect(runScript([...args, "--live", projectId, ...live.options])).rejects.toThrow(
    /already exists/i,
  );
  expect(posts).toEqual([]);
  expect(await live.snapshot()).toMatchObject({ revision: 0, snapshot: serializeProject(project) });
  await expect(readFile(join(directory, "edited.dottery"))).rejects.toMatchObject({
    code: "ENOENT",
  });
  expect(await readFile(join(directory, "paint.png"), "utf8")).toBe("existing");
});

test("a net-empty live Batch confirms the same revision before exporting", async () => {
  const live = await startLive();
  const posts = live.observePost();
  const args = await script({ project: "unused.dottery", operations: [], exports: [png] });
  await expect(runScript([...args, "--live", projectId, ...live.options])).resolves.toContain(
    "revision 0",
  );
  expect(posts).toHaveLength(1);
  expect(await live.snapshot()).toMatchObject({ revision: 0, history: { undoCount: 0 } });
  expect([...decodePng(await readFile(join(directory, "paint.png"))).data]).toEqual(
    Array(8).fill(0),
  );
});

test("a competing command yields a revision conflict without rerunning the script", async () => {
  const live = await startLive();
  const args = await script({ operations: [pixel(0)], exports: [png] });
  const fetchFromDaemon = globalThis.fetch;
  let attempts = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (String(url).endsWith("/commands") && ++attempts === 1) {
      const competing = await fetchFromDaemon(url, {
        ...init,
        body: JSON.stringify({ origin: "user", command: pixel(1, 0, green) }),
      });
      expect(competing.status).toBe(200);
    }
    return fetchFromDaemon(url, init);
  });
  await expect(runScript([...args, ...live.options, "--live", projectId])).rejects.toThrow(
    /409.*revision/i,
  );
  expect(attempts).toBe(1);
  expect(await live.snapshot()).toMatchObject({ revision: 1, history: { undoCount: 1 } });
  await expect(readFile(join(directory, "paint.png"))).rejects.toMatchObject({ code: "ENOENT" });
});

test("does not write outputs or replay if the daemon confirms an unexpected revision", async () => {
  const live = await startLive();
  const posts = live.observePost(async (response) => {
    const actual = (await response.json()) as Record<string, unknown>;
    return Response.json({ ...actual, revision: 9 });
  });
  const args = await script({ operations: [pixel(0)], exports: [png] });
  await expect(runScript([...args, ...live.options, "--live", projectId])).rejects.toThrow(
    /revision.*inspect/i,
  );
  expect(posts).toHaveLength(1);
  expect(await live.snapshot()).toMatchObject({ revision: 1 });
  await expect(readFile(join(directory, "paint.png"))).rejects.toMatchObject({ code: "ENOENT" });
});

test("reports a post-commit filesystem race and preserves the conflicting file", async () => {
  const live = await startLive();
  const out = join(directory, "paint.png");
  const posts = live.observePost(async (response) => {
    await writeFile(out, "concurrent file");
    return response;
  });
  const args = await script({ operations: [pixel(0)], exports: [native, png] });
  await expect(runScript([...args, "--live", projectId, ...live.options])).rejects.toThrow(
    /committed.*revision 1.*output/i,
  );
  expect(posts).toHaveLength(1);
  expect(await live.snapshot()).toMatchObject({ revision: 1 });
  expect(await readFile(out, "utf8")).toBe("concurrent file");
  await expect(readFile(join(directory, "edited.dottery"))).rejects.toMatchObject({
    code: "ENOENT",
  });
});
