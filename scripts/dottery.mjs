#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { logoRows, tagline } from "../branding/brand-art.mjs";
import { runCli } from "../packages/cli/dist/index.js";
import { startDaemon } from "../packages/daemon/dist/index.js";
import { runMcp } from "../packages/mcp/dist/stdio.js";
import { DOCTOR_HELP, runDoctor } from "./doctor.mjs";

const HOST = "127.0.0.1";
const TYPES = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};
const CLI_COMMANDS = [
  "run",
  "render",
  "sheet",
  "gif",
  "refs",
  "inbox",
  "export",
  "import",
  "export_making_of",
  "replay",
];
const mark = logoRows
  .slice(4, 13)
  .map((row) => row.slice(4, 12).replace(/[HCM]/g, "#").replace(/[IS.]/g, " ").trimEnd());
const SERVE_HELP = `${mark.map((row, index) => `${row.padEnd(9)}${index === 2 ? "Dottery" : index === 4 ? tagline : ""}`.trimEnd()).join("\n")}

Usage: dottery serve [--headless | --watch] [--sample | --project PATH]
                     [--no-open] [--daemon-port PORT] [--config PATH]

--headless  Start the daemon only.
--watch     Serve the editor and open the default browser.
--no-open   Suppress opening the browser in Watch mode.

The serve command is optional. Without a mode flag, CI defaults to headless.
Elsewhere, Windows and macOS default to Watch; other hosts use Watch when
DISPLAY or WAYLAND_DISPLAY is set.
`;

class ServeUsageError extends Error {
  exitCode = 2;
}

async function serveWeb() {
  const root = new URL("../web/", import.meta.url);
  const assets = await readdir(new URL("assets/", root));
  const publicFiles = await readdir(root, { withFileTypes: true });
  const paths = [
    ...publicFiles.filter((entry) => entry.isFile()).map(({ name }) => name),
    ...assets.map((asset) => `assets/${asset}`),
  ];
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
  return {
    origin: `http://${host}`,
    close: () =>
      new Promise((done) => {
        server.close(done);
        server.closeAllConnections();
      }),
  };
}

function hasGui() {
  const { CI, DISPLAY, WAYLAND_DISPLAY } = process.env;
  if (CI && CI !== "0" && CI.toLowerCase() !== "false") return false;
  const desktop = process.platform === "win32" || process.platform === "darwin";
  return desktop || Boolean(DISPLAY || WAYLAND_DISPLAY);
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
      headless: { type: "boolean" },
      watch: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      "no-open": { type: "boolean" },
      "daemon-port": { type: "string", default: "7433" },
      config: { type: "string" },
      project: { type: "string" },
      sample: { type: "boolean" },
    },
  });
  if (values.help) {
    process.stdout.write(SERVE_HELP);
    return;
  }
  if (values.headless && values.watch)
    throw new ServeUsageError("Use either --headless or --watch");
  if (values.project !== undefined && values.sample)
    throw new ServeUsageError("Use either --project or --sample");
  if (!/^\d{1,5}$/.test(values["daemon-port"]) || Number(values["daemon-port"]) > 65535)
    throw new ServeUsageError("--daemon-port must be an integer from 0 to 65535");

  const watch = !values.headless && (values.watch || hasGui());
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  const stopped = new Promise((done) => {
    shutdown.signal.addEventListener("abort", done, { once: true });
  });
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  let web;
  let daemon;
  try {
    if (watch) web = await serveWeb();
    if (shutdown.signal.aborted) return;
    daemon = await startDaemon({
      host: HOST,
      port: Number(values["daemon-port"]),
      configPath: values.config,
      allowedOrigins: web ? [web.origin] : [],
      watchInbox: true,
    });
    if (shutdown.signal.aborted) return;
    const path = values.sample
      ? fileURLToPath(new URL("../../samples/courier.dottery", import.meta.url))
      : values.project === undefined
        ? undefined
        : resolve(values.project);
    let projectId;
    if (path !== undefined) {
      const response = await fetch(`${daemon.url}/api/projects/open`, {
        method: "POST",
        redirect: "error",
        headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
        body: JSON.stringify({ path }),
        signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(15000)]),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(`Could not open project: ${result.error ?? `HTTP ${response.status}`}`);
      projectId = result.projectId;
    }
    if (shutdown.signal.aborted) return;
    if (web) {
      const url = new URL(web.origin);
      url.searchParams.set("daemon", daemon.url);
      if (projectId !== undefined) url.searchParams.set("project", projectId);
      process.stdout.write(`Dottery: ${url.href}\n`);
      if (!values["no-open"]) openBrowser(url.href);
    } else {
      process.stdout.write(`Dottery daemon: ${daemon.url}\n`);
      if (projectId !== undefined) process.stdout.write(`Dottery project: ${projectId}\n`);
    }
    await stopped;
  } catch (error) {
    if (!shutdown.signal.aborted) throw error;
  } finally {
    await Promise.allSettled([web?.close(), daemon?.close()]);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

const args = process.argv.slice(2);
const command = args[0];
try {
  if (command === "mcp") await runMcp(args.slice(1));
  else if (command === "doctor") process.exitCode = await runDoctor(args.slice(1));
  else if (args.length === 1 && (command === "--help" || command === "-h")) {
    process.stdout.write(
      `${SERVE_HELP}\nUsage: dottery mcp [--config PATH] [--daemon-url URL] [--name NAME]\n${DOCTOR_HELP}\n\n${await runCli(["--help"])}`,
    );
  } else if (CLI_COMMANDS.includes(command)) process.stdout.write(await runCli(args));
  else await launch(command === "serve" ? args.slice(1) : args);
} catch (error) {
  process.stderr.write(`Dottery: ${error instanceof Error ? error.message : String(error)}\n`);
  const parseError = typeof error?.code === "string" && error.code.startsWith("ERR_PARSE_ARGS_");
  if (Number.isInteger(error?.exitCode) && error.exitCode > 0) process.exitCode = error.exitCode;
  else process.exitCode = parseError ? 2 : 1;
}
