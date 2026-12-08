import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative, sep } from "node:path";
import {
  createPalette,
  createProject,
  createSprite,
  deserializeProject,
  serializeProject,
} from "@dottery/core";
import { encodePng } from "@dottery/core/formats";
import { type DaemonHandle, type SnapshotMessage, startDaemon } from "@dottery/daemon";
import { afterEach, expect, test, vi } from "vitest";
import { daemonActionsHelp, runDaemonAction } from "./daemon-actions.js";

const projectId = "test/project %2F";
const projectRoute = `/api/projects/${encodeURIComponent(projectId)}`;
const spriteId = "character";
const png = encodePng({
  width: 2,
  height: 1,
  data: new Uint8ClampedArray([90, 12, 34, 255, 16, 32, 64, 0]),
});
const directories: string[] = [];
const daemons: DaemonHandle[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const daemon of daemons.splice(0)) await daemon.close();
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

const snapshot = serializeProject(
  createProject({
    id: projectId,
    palettes: [createPalette({ id: "test-palette" })],
    sprites: [createSprite({ id: spriteId, paletteId: "test-palette", width: 4, height: 4 })],
  }),
);

async function fixture(watchInbox = false) {
  const directory = await mkdtemp(join(tmpdir(), "dottery-cli-daemon-"));
  directories.push(directory);
  const config = join(directory, "test-daemon.json");
  const assets = join(directory, "allowed");
  const inbox = join(directory, "inbox");
  await mkdir(assets);
  const daemon = await startDaemon({
    port: 0,
    configPath: config,
    referenceRoots: [assets],
    watchInbox,
    inboxPath: inbox,
  });
  daemons.push(daemon);
  const headers = { authorization: `Bearer ${daemon.token}` };
  const request = async (route: string, body?: unknown): Promise<Response> =>
    fetch(`${daemon.url}${route}`, {
      headers: { ...headers, "content-type": "application/json" },
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    });
  expect((await request("/api/projects", { snapshot })).status).toBe(200);
  const current = async () => (await (await request(projectRoute)).json()) as SnapshotMessage;
  const flags = ["--daemon-url", daemon.url, "--config", config];
  const add = (file: string) =>
    runDaemonAction(["refs", "add", file, "--project", projectId, "--sprite", spriteId, ...flags]);
  return { directory, daemon, assets, inbox, flags, headers, request, current, add };
}

test("refs add imports original bytes into the explicit sprite with one shared Undo", async () => {
  const { assets, request, current, add } = await fixture();
  const file = join(assets, "Reference Drawing.png");
  await writeFile(file, png);
  const fetchCalls = vi.spyOn(globalThis, "fetch").mock.calls;

  const input = [relative(process.cwd(), assets), "subfolder", "..", basename(file)].join(sep);
  const output = JSON.parse(await add(input));
  const intake = fetchCalls.find(([url]) => String(url).endsWith("/references/file"));
  expect(JSON.parse(String(intake?.[1]?.body))).toMatchObject({ path: file });
  expect(output).toMatchObject({
    projectId,
    spriteId,
    referenceId: expect.any(String),
    revision: 1,
    width: 2,
    height: 1,
  });
  const state = await current();
  expect(state.history).toMatchObject({ undoCount: 1, undoLabel: "Add reference" });
  const project = deserializeProject(state.snapshot);
  expect(project.sprites[0]?.references).toMatchObject([
    { id: output.referenceId, name: "Reference Drawing", placement: "below" },
  ]);
  expect(Object.values(project.assets ?? {})[0]?.bytes).toEqual(png);
  expect((await request(`${projectRoute}/undo`, { origin: "user" })).status).toBe(200);
  expect(await current()).toMatchObject({ revision: 2, snapshot });
});

test("refs add leaves history intact when the file is outside the daemon's roots", async () => {
  const { directory, current, add } = await fixture();
  const file = join(directory, "outside.png");
  await writeFile(file, png);

  await expect(add(file)).rejects.toThrow(/outside the allowed folders/);
  expect(await current()).toMatchObject({ revision: 0, snapshot, history: { undoCount: 0 } });
});

test("refs add rejects a stale revision instead of replaying the edit", async () => {
  const { daemon, assets, headers, current, add } = await fixture();
  const file = join(assets, "reference.png");
  await writeFile(file, png);
  const fetchResponse = fetch;
  vi.spyOn(globalThis, "fetch").mockImplementationOnce(async (url, init) => {
    const received = await fetchResponse(url, init);
    const edit = await fetchResponse(`${daemon.url}${projectRoute}/commands`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({
        origin: "user",
        command: { type: "SetSpriteProperties", params: { spriteId, name: "Concurrent edit" } },
      }),
    });
    expect(edit.status).toBe(200);
    return received;
  });

  await expect(add(file)).rejects.toThrow(/HTTP 409.*revision/i);
  const state = await current();
  expect(state).toMatchObject({ revision: 1, history: { undoCount: 1 } });
  const sprite = deserializeProject(state.snapshot).sprites[0];
  expect(sprite?.name).toBe("Concurrent edit");
  expect(sprite?.references).toBeUndefined();
});

test("refs add fails closed when a snapshot has no usable revision", async () => {
  const { assets, current, add } = await fixture();
  const file = join(assets, "reference.png");
  await writeFile(file, png);
  const { revision: _revision, ...incomplete } = await current();
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json(incomplete));

  await expect(add(file)).rejects.toThrow(/invalid project snapshot/i);
  expect(await current()).toMatchObject({ revision: 0, snapshot });
});

test("inbox list returns an opaque-ID JSON listing from the authenticated daemon", async () => {
  const { directory, daemon, inbox, flags } = await fixture(true);
  await writeFile(join(inbox, "Reference Drawing.png"), png);
  const listed = JSON.parse(await runDaemonAction(["inbox", "list", ...flags]));
  expect(listed).toEqual({
    items: [
      {
        id: expect.stringMatching(/^[0-9a-f]{64}$/),
        name: "Reference Drawing.png",
        size: png.length,
      },
    ],
  });

  const wrong = join(directory, "unauthorized.json");
  await writeFile(wrong, JSON.stringify({ token: "0".repeat(64) }));
  await expect(
    runDaemonAction(["inbox", "list", "--daemon-url", daemon.url, "--config", wrong]),
  ).rejects.toThrow("HTTP 401");
});

test("inbox list rejects replies exceeding its 256 KiB limit", async () => {
  const { flags } = await fixture();
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json({ items: [] }, { headers: { "content-length": String(256 * 1024 + 1) } }),
  );

  await expect(runDaemonAction(["inbox", "list", ...flags])).rejects.toThrow(
    "Response exceeds limit",
  );
});

test("refs add and inbox list help work without a daemon or config", async () => {
  expect(daemonActionsHelp).toContain("dottery refs add");
  expect(daemonActionsHelp).toContain("dottery inbox list");
  await expect(runDaemonAction(["refs", "add", "--help"])).resolves.toContain("dottery refs add");
  await expect(runDaemonAction(["inbox", "list", "--help"])).resolves.toContain(
    "dottery inbox list",
  );
});
