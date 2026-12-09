import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  defaultConfigPath,
  defaultInboxPath,
  readDaemonConfig,
} from "../packages/daemon/dist/config.js";

export const DOCTOR_HELP = "Usage: dottery doctor [--daemon-port PORT] [--config PATH]";

async function canCreateIn(directory) {
  try {
    if (!(await stat(directory)).isDirectory()) return false;
    await access(directory, constants.W_OK | constants.X_OK);
    return true;
  } catch (error) {
    const parent = dirname(directory);
    if (error.code === "ENOENT" && parent !== directory) return canCreateIn(parent);
    return false;
  }
}

async function checkConfig(path) {
  try {
    return {
      ok: true,
      message: `readable and valid (${path})`,
      config: await readDaemonConfig(path),
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return (await canCreateIn(dirname(path)))
        ? { ok: true, message: `will be created on first start (${path})` }
        : { ok: false, message: `cannot create the config folder (${path})` };
    }
    return { ok: false, message: `unreadable or invalid (${path})` };
  }
}

async function checkInbox(path) {
  try {
    if (!(await stat(path)).isDirectory())
      return { ok: false, message: `not a directory (${path})` };
    await access(path, constants.R_OK | constants.X_OK);
    return { ok: true, message: `readable (${path})` };
  } catch (error) {
    if (error.code === "ENOENT" && (await canCreateIn(dirname(path)))) {
      return { ok: true, message: `will be created on first start (${path})` };
    }
    return { ok: false, message: `cannot read or create directory (${path})` };
  }
}

function checkPort(port) {
  return new Promise((resolvePort) => {
    const server = createServer();
    const address = `${DEFAULT_HOST}:${port}`;
    server.once("error", (error) => {
      resolvePort({
        ok: false,
        message:
          error.code === "EADDRINUSE"
            ? `${address} is in use; confirm it is Dottery or choose another port`
            : `cannot listen on ${address} (${error.code ?? "unknown error"})`,
      });
    });
    server.listen({ host: DEFAULT_HOST, port, exclusive: true }, () => {
      server.close(() =>
        resolvePort({
          ok: true,
          message: port ? `${address} is available` : "ephemeral loopback port available",
        }),
      );
    });
  });
}

export async function runDoctor(args) {
  const { values } = parseArgs({
    args,
    options: {
      help: { type: "boolean", short: "h" },
      "daemon-port": { type: "string", default: String(DEFAULT_PORT) },
      config: { type: "string" },
    },
  });
  if (values.help) {
    process.stdout.write(
      `${DOCTOR_HELP}\nReport Node, loopback, config and Inbox readiness, and show MCP setup.\n`,
    );
    return 0;
  }
  const port = Number(values["daemon-port"]);
  if (!/^\d{1,5}$/u.test(values["daemon-port"]) || port > 65535) {
    throw Object.assign(new Error("--daemon-port must be an integer from 0 to 65535"), {
      exitCode: 2,
    });
  }
  const [major, minor] = process.versions.node.split(".").map(Number);
  const supported = major >= 26 || major === 24 || (major === 22 && minor >= 12);
  const [listener, configuration] = await Promise.all([
    checkPort(port),
    checkConfig(resolve(values.config ?? defaultConfigPath())),
  ]);
  const inbox = !configuration.ok
    ? { ok: false, message: "could not check until the config is valid" }
    : configuration.config?.watchInbox === false
      ? { ok: true, message: "watch disabled in config" }
      : await checkInbox(resolve(configuration.config?.inboxPath ?? defaultInboxPath()));
  process.stdout.write(
    [
      `Node: ${process.version} (${supported ? "supported" : "use 22.12+, 24.x, or 26+ per the package engine range"})`,
      `Port: ${listener.message}`,
      `Config: ${configuration.message}`,
      `Inbox: ${inbox.message}`,
      "",
      "MCP setup: start Dottery with `dottery serve --watch --sample` or `dottery serve --headless`.",
      "In your MCP client, start `dottery mcp` over stdio. For a custom config or port, use the same",
      "`--config PATH` and pass the printed loopback URL as `--daemon-url URL`. Keep the token in the config file.",
      "https://github.com/34rns/Dottery/blob/main/docs/MCP_TOOLS.md#readme-build-and-connect",
      "",
    ].join("\n"),
  );
  return supported && listener.ok && configuration.ok && inbox.ok ? 0 : 1;
}
