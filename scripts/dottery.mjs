#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runCli } from "../packages/cli/dist/index.js";
import { startDaemon } from "../packages/daemon/dist/index.js";
import { runMcp } from "../packages/mcp/dist/stdio.js";

const HOST = "127.0.0.1";
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html" };

async function serveWeb() {
  const root = new URL("../web/", import.meta.url);
  const assets = await readdir(new URL("assets/", root));
  const paths = ["index.html", ...assets.map((asset) => `assets/${asset}`)];
  const files = new Map();
  for (const path of paths) {
    const type = TYPES[extname(path)];
    if (type) files.set(`/${path}`, { type, bytes: await readFile(new URL(path, root)) });
  }
  let host;
  const server = createServer((request, response) => {
    const path = request.url?.split("?", 1)[0];
    const asset = files.get(path === "/" ? "/index.html" : path);
    if (request.headers.host !== host) response.writeHead(400).end();
    else if (request.method !== "GET" && request.method !== "HEAD")
      response.writeHead(405, { allow: "GET, HEAD" }).end();
    else if (!asset) response.writeHead(404).end();
    else
      response
        .writeHead(200, {
          "content-type": asset.type,
          "content-length": asset.bytes.length,
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
        })
        .end(request.method === "HEAD" ? undefined : asset.bytes);
  });
  await new Promise((ready, reject) => {
    server.once("error", reject);
    server.listen(0, HOST, ready);
  });
  host = `${HOST}:${server.address().port}`;
  return { origin: `http://${host}`, close: () => new Promise((done) => server.close(done)) };
}

function openBrowser(url) {
  const command =
    process.platform === "win32"
      ? "rundll32.exe"
      : process.platform === "darwin"
        ? "open"
        : "xdg-open";
  const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  child.once("error", () => process.stderr.write("Open the Dottery URL above in your browser.\n"));
  child.unref();
}

async function launch(args) {
  const { values } = parseArgs({
    args,
    options: {
      "no-open": { type: "boolean" },
      "daemon-port": { type: "string", default: "7433" },
      config: { type: "string" },
      project: { type: "string" },
      sample: { type: "boolean" },
    },
  });
  if (values.project !== undefined && values.sample)
    throw new Error("Use either --project or --sample");
  if (!/^\d{1,5}$/.test(values["daemon-port"]) || Number(values["daemon-port"]) > 65535)
    throw new Error("--daemon-port must be an integer from 0 to 65535");
  const web = await serveWeb();
  let daemon;
  try {
    daemon = await startDaemon({
      host: HOST,
      port: Number(values["daemon-port"]),
      configPath: values.config,
      allowedOrigins: [web.origin],
      watchInbox: true,
    });
    const url = new URL(web.origin);
    url.searchParams.set("daemon", daemon.url);
    const path = values.sample
      ? fileURLToPath(new URL("../../samples/courier.dottery", import.meta.url))
      : values.project === undefined
        ? undefined
        : resolve(values.project);
    if (path !== undefined) {
      const response = await fetch(`${daemon.url}/api/projects/open`, {
        method: "POST",
        redirect: "error",
        headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
        body: JSON.stringify({ path }),
        signal: AbortSignal.timeout(15000),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(`Could not open project: ${result.error ?? `HTTP ${response.status}`}`);
      url.searchParams.set("project", result.projectId);
    }
    const stop = () => void Promise.allSettled([web.close(), daemon.close()]);
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    process.stdout.write(`Dottery: ${url.href}\n`);
    if (!values["no-open"]) openBrowser(url.href);
  } catch (error) {
    await Promise.allSettled([web.close(), daemon?.close()]);
    throw error;
  }
}

const args = process.argv.slice(2);
try {
  if (args[0] === "mcp") await runMcp(args.slice(1));
  else if (args[0] === "--help") {
    process.stdout.write(
      "Usage: dottery [--sample | --project PATH] [--no-open] [--daemon-port PORT] [--config PATH]\n       dottery mcp [--config PATH] [--daemon-url URL] [--name NAME]\n",
    );
    process.stdout.write(await runCli(args));
  } else if (args[0] === "export" || args[0] === "import") process.stdout.write(await runCli(args));
  else await launch(args);
} catch (error) {
  process.stderr.write(`Dottery: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
