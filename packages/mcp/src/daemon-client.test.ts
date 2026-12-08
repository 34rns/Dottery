import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import * as api from "./index.js";

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

test("rejects remote, credential-bearing and routed daemon URLs before reading auth", async () => {
  expect(api).toHaveProperty("DaemonClient");
  for (const daemonUrl of [
    "https://example.com",
    "http://127.0.0.1.evil",
    "http://user:secret@localhost",
    "http://localhost/api",
    "http://localhost?token=x",
    "file:///x",
  ]) {
    await expect(api.DaemonClient.connect({ daemonUrl, configPath: "missing" })).rejects.toThrow(
      /loopback|origin/i,
    );
  }
});

test("reads existing auth only, rejects malformed/oversized config without leaking it", async () => {
  expect(api).toHaveProperty("DaemonClient");
  const dir = await mkdtemp(join(tmpdir(), "dottery-mcp-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  for (const text of [
    "secret-private-value",
    JSON.stringify({ token: "a".repeat(64), extra: true }),
    "x".repeat(1025),
  ]) {
    const configPath = join(dir, "daemon.json");
    await writeFile(configPath, text);
    await expect(api.DaemonClient.connect({ configPath })).rejects.toThrow("Start the daemon");
  }
});

test("bounds streaming responses and never follows authenticated redirects", async () => {
  expect(api).toHaveProperty("DaemonClient");
  const dir = await mkdtemp(join(tmpdir(), "dottery-mcp-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  const token = "b".repeat(64);
  const configPath = join(dir, "daemon.json");
  await writeFile(configPath, JSON.stringify({ token }));
  let calls = 0;
  const server = createServer((req, res) => {
    calls++;
    expect(req.headers.authorization).toBe(`Bearer ${token}`);
    if (req.url === "/api/redirect") {
      res.writeHead(302, { location: "/leak" });
      res.end();
    } else {
      res.writeHead(200);
      res.write("x".repeat(128));
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const client = await api.DaemonClient.connect({
    daemonUrl: `http://127.0.0.1:${address.port}`,
    configPath,
  });
  await expect(client.request("/api/bytes", undefined, 64)).rejects.toThrow(/limit/i);
  await expect(client.request("/api/redirect")).rejects.toThrow(/302/);
  expect(calls).toBe(2);
});
