import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { URL } from "node:url";
import { TextDecoder } from "node:util";
import type { CommandData } from "@dottery/core/commands";
import { exportApng, exportGif, exportPng, exportSpriteSheet } from "@dottery/core/formats";
import { type WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  defaultConfigPath,
  loadOrCreateConfig,
  MAX_COMMAND_BYTES,
  MAX_NATIVE_BYTES,
  MAX_SNAPSHOT_BYTES,
  validateHost,
  validateOrigins,
} from "./config.js";
import { readNativeProject, writeNativeProject } from "./nativeio.js";
import {
  type ClientMessage,
  type ErrorMessage,
  parseClientMessage,
  parseOrigin,
  parseRequestId,
  type ServerMessage,
} from "./protocol.js";
import { ProjectSession, type SessionResult } from "./session.js";

const pathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => value.trim().length > 0);
const projectBody = z.strictObject({ snapshot: z.string() });
const openBody = z.strictObject({ path: pathSchema });
const commandBody = z.strictObject({
  origin: z.unknown(),
  command: z.unknown(),
  label: z.string().min(1).max(256).optional(),
  expectedRevision: z.number().int().min(0).optional(),
});
const historyBody = z.strictObject({ origin: z.unknown() });
const changesBody = z.strictObject({
  revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
});
const saveBody = z.strictObject({ path: pathSchema.optional() });
const exportBody = z.strictObject({
  format: z.enum(["native", "png", "sheet", "gif", "apng"]),
  spriteId: z.string().min(1).max(128).optional(),
  options: z.record(z.string(), z.unknown()).optional(),
});

export interface StartDaemonOptions {
  host?: string;
  port?: number;
  configPath?: string;
  allowedOrigins?: readonly string[];
}

export interface DaemonHandle {
  url: string;
  token: string;
  close(): Promise<void>;
}

type Client = { socket: WebSocket; session: ProjectSession; seen: Set<string> };

function jsonBytes(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value), "utf8");
}

function headerValue(request: IncomingMessage, name: string): string | undefined {
  const value = request.headers[name];
  return typeof value === "string" ? value : undefined;
}

function hostHeader(host: string, port: number): string {
  const hostname = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return port === 80 ? hostname : `${hostname}:${port}`;
}

function bearer(request: IncomingMessage, token: string): boolean {
  const value = headerValue(request, "authorization");
  if (!value?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(value.slice(7), "utf8");
  const expected = Buffer.from(token, "utf8");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function authorize(
  request: IncomingMessage,
  host: string,
  port: number,
  origins: readonly string[],
  token: string,
): number | undefined {
  const protectedHeaders = new Set(["host", "origin", "authorization"]);
  const counts = new Set<string>();
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    const name = request.rawHeaders[index]?.toLowerCase();
    if (name && protectedHeaders.has(name)) {
      if (counts.has(name)) return 400;
      counts.add(name);
    }
  }
  const hostValue = headerValue(request, "host");
  if (hostValue !== hostHeader(host, port)) return 400;
  const origin = headerValue(request, "origin");
  if (origin !== undefined) return origins.includes(origin) ? undefined : 403;
  return bearer(request, token) ? undefined : 401;
}

async function body(request: IncomingMessage, limit: number): Promise<Buffer> {
  const length = headerValue(request, "content-length");
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit))
    throw Object.assign(new Error("Request body exceeds limit"), { statusCode: 413 });
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > limit)
      throw Object.assign(new Error("Request body exceeds limit"), { statusCode: 413 });
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

function jsonBody(bytes: Buffer): unknown {
  if (!bytes.length) throw new Error("Request body is required");
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
}

function send(
  response: ServerResponse,
  status: number,
  value: unknown,
  contentType = "application/json",
): void {
  if (response.destroyed || response.writableEnded) return;
  const bytes = Buffer.isBuffer(value) ? value : jsonBytes(value);
  response.writeHead(status, { "content-type": contentType, "content-length": bytes.length });
  response.end(bytes);
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message.slice(0, 512) : "Request failed";
}

function sessionId(pathname: string, suffix: string): string | undefined {
  const prefix = `/api/projects/`;
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) return undefined;
  const value = pathname.slice(prefix.length, pathname.length - suffix.length);
  return value && !value.includes("/") ? decodeURIComponent(value) : undefined;
}

export async function startDaemon(options: StartDaemonOptions = {}): Promise<DaemonHandle> {
  const host = validateHost(options.host ?? DEFAULT_HOST);
  const requestedPort = options.port ?? DEFAULT_PORT;
  if (!Number.isSafeInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535)
    throw new Error("Daemon port must be an integer from 0 to 65535");
  const origins = validateOrigins(options.allowedOrigins);
  const config = await loadOrCreateConfig(options.configPath ?? defaultConfigPath());
  const projects = new Map<string, ProjectSession>();
  const clients = new Set<Client>();
  const queues = new WeakMap<ProjectSession, Promise<void>>();
  const pending = new WeakMap<ProjectSession, number>();
  let closing = false;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_COMMAND_BYTES });

  const enqueue = <T>(session: ProjectSession, task: () => Promise<T> | T): Promise<T> => {
    const count = pending.get(session) ?? 0;
    if (closing || count >= 256)
      return Promise.reject(
        Object.assign(new Error("Project queue unavailable; resync before retrying"), {
          statusCode: 503,
        }),
      );
    pending.set(session, count + 1);
    const previous = queues.get(session) ?? Promise.resolve();
    const current = previous
      .then(() => {
        if (closing) throw new Error("Daemon is closing");
        return task();
      })
      .finally(() => pending.set(session, (pending.get(session) ?? 1) - 1));
    queues.set(
      session,
      current.then(
        () => undefined,
        () => undefined,
      ),
    );
    return current;
  };

  const sendSocket = (socket: WebSocket, message: ServerMessage): void => {
    if (socket.readyState !== socket.OPEN) return;
    if (socket.bufferedAmount > 16 * 1024 * 1024) {
      socket.terminate();
      return;
    }
    socket.send(JSON.stringify(message));
  };

  const broadcast = (session: ProjectSession, message: ServerMessage): void => {
    for (const client of clients) {
      if (client.session === session && client.socket.readyState === client.socket.OPEN)
        sendSocket(client.socket, message);
    }
  };

  const result = (session: ProjectSession, operation: () => SessionResult): SessionResult => {
    const output = operation();
    if (output.message) broadcast(session, output.message);
    return output;
  };

  const handleSessionMessage = async (client: Client, input: ClientMessage): Promise<void> => {
    const output = await enqueue(client.session, () => {
      if (client.socket.readyState !== client.socket.OPEN)
        throw new Error("Client disconnected before command execution");
      if (input.type === "resync") {
        sendSocket(client.socket, client.session.snapshot());
        return undefined;
      }
      const operation =
        input.type === "command"
          ? () => client.session.apply(input.command, input.origin, input.label)
          : () =>
              input.type === "undo"
                ? client.session.undo(input.origin)
                : client.session.redo(input.origin);
      return result(client.session, operation);
    });
    if (output && input.type !== "resync" && client.socket.readyState === client.socket.OPEN)
      sendSocket(client.socket, {
        type: "ack",
        requestId: input.requestId,
        revision: output.revision,
      });
  };

  const onSocket = (socket: WebSocket, session: ProjectSession): void => {
    const client = { socket, session, seen: new Set<string>() };
    clients.add(client);
    socket.on("close", () => clients.delete(client));
    socket.on("error", () => clients.delete(client));
    socket.on("message", (data, isBinary) => {
      void (async () => {
        let requestId: string | undefined;
        try {
          if (isBinary) throw new Error("WebSocket messages must be JSON text");
          const raw = JSON.parse(data.toString()) as unknown;
          if (raw && typeof raw === "object")
            requestId = parseRequestId((raw as { requestId?: unknown }).requestId);
          const message = parseClientMessage(raw);
          if (message.type !== "resync") {
            if (client.seen.has(message.requestId))
              throw new Error("Duplicate request id; resync before sending a new request");
            if (client.seen.size >= 65536)
              throw new Error("Request limit reached; reconnect for a fresh snapshot");
            client.seen.add(message.requestId);
          }
          await handleSessionMessage(client, message);
        } catch (error) {
          const response: ErrorMessage = { type: "error", error: errorMessage(error) };
          if (requestId) response.requestId = requestId;
          sendSocket(socket, response);
        }
      })();
    });
    try {
      sendSocket(socket, session.snapshot());
    } catch {
      socket.terminate();
    }
  };

  const http = createServer(
    { maxHeaderSize: 16384, requestTimeout: 15000, headersTimeout: 10000 },
    (request, response) => {
      const authError = authorize(request, host, actualPort(http), origins, config.config.token);
      if (authError !== undefined) {
        response.setHeader("connection", "close");
        send(response, authError, { error: authError === 401 ? "Unauthorized" : "Forbidden" });
        return;
      }
      let requestUrl: URL;
      try {
        requestUrl = new URL(request.url ?? "/", `http://${hostHeader(host, actualPort(http))}`);
        if (
          requestUrl.search ||
          requestUrl.origin !== `http://${hostHeader(host, actualPort(http))}`
        )
          throw new Error("Invalid request URL");
      } catch {
        send(response, 400, { error: "Invalid request URL" });
        return;
      }
      // Reserve a project's queue position when headers arrive, before awaiting its body.
      const route = requestUrl.pathname.match(
        /^\/api\/projects\/([^/]+)(?:\/(commands|undo|redo|save|export|changes))?$/,
      );
      let queuedSession: ProjectSession | undefined;
      try {
        if (route?.[1]) queuedSession = projects.get(decodeURIComponent(route[1]));
      } catch {
        /* The route handler returns the invalid URL error. */
      }
      const bodyLimit =
        requestUrl.pathname === "/api/projects" ? MAX_SNAPSHOT_BYTES : MAX_COMMAND_BYTES;
      const bodyTimer =
        request.method === "POST"
          ? setTimeout(() => request.destroy(new Error("Request body timeout")), 15000)
          : undefined;
      const bodyRead =
        request.method === "POST"
          ? body(request, bodyLimit).then(
              (bytes) => ({ bytes }),
              (error: unknown) => ({ error }),
            )
          : undefined;
      if (bodyRead) void bodyRead.finally(() => clearTimeout(bodyTimer));
      const parsedBody = async (): Promise<unknown> => {
        const read = await bodyRead;
        if (!read) throw new Error("Request body is required");
        if ("error" in read) throw read.error;
        if (headerValue(request, "content-type")?.split(";")[0]?.trim() !== "application/json")
          throw new Error("Expected application/json");
        return jsonBody(read.bytes);
      };
      const handle = async () => {
        try {
          const origin = headerValue(request, "origin");
          if (origin) {
            response.setHeader("access-control-allow-origin", origin);
            response.setHeader("vary", "Origin");
          }
          if (request.method === "OPTIONS") {
            response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
            response.setHeader("access-control-allow-headers", "Content-Type, Authorization");
            response.writeHead(204);
            response.end();
            return;
          }
          const pathname = requestUrl.pathname;
          if (request.method === "GET" && pathname === "/api/projects") {
            send(response, 200, {
              projects: [...projects.values()].map((session) => ({
                id: session.projectId,
                name: session.name,
                revision: session.revision,
                ...(session.path === undefined ? {} : { path: session.path }),
              })),
            });
            return;
          }
          if (request.method === "POST" && pathname === "/api/projects") {
            const parsed = projectBody.parse(await parsedBody());
            if (Buffer.byteLength(parsed.snapshot, "utf8") > MAX_SNAPSHOT_BYTES)
              throw Object.assign(new Error("Snapshot exceeds 128 MiB"), { statusCode: 413 });
            const session = ProjectSession.fromSnapshot(parsed.snapshot);
            if (projects.has(session.projectId))
              throw Object.assign(new Error("Project already exists"), { statusCode: 409 });
            const initialSnapshot = session.snapshot();
            projects.set(session.projectId, session);
            send(response, 200, initialSnapshot);
            return;
          }
          if (request.method === "POST" && pathname === "/api/projects/open") {
            const parsed = openBody.parse(await parsedBody());
            const project = await readNativeProject(parsed.path);
            const session = new ProjectSession(project, parsed.path);
            if (projects.has(session.projectId))
              throw Object.assign(new Error("Project already exists"), { statusCode: 409 });
            const initialSnapshot = session.snapshot();
            projects.set(session.projectId, session);
            send(response, 200, initialSnapshot);
            return;
          }
          const changesProject = sessionId(pathname, "/changes");
          if (request.method === "POST" && changesProject !== undefined) {
            const session = projects.get(changesProject);
            if (!session)
              throw Object.assign(new Error("Project does not exist"), { statusCode: 404 });
            const parsed = changesBody.parse(await parsedBody());
            send(response, 200, session.changesSince(parsed.revision));
            return;
          }
          const id = sessionId(pathname, "");
          if (request.method === "GET" && id !== undefined) {
            const session = projects.get(id);
            if (!session)
              throw Object.assign(new Error("Project does not exist"), { statusCode: 404 });
            send(response, 200, session.snapshot());
            return;
          }
          const commandProject = sessionId(pathname, "/commands");
          if (request.method === "POST" && commandProject !== undefined) {
            const session = projects.get(commandProject);
            if (!session)
              throw Object.assign(new Error("Project does not exist"), { statusCode: 404 });
            const parsed = commandBody.parse(await parsedBody());
            const origin = parseOrigin(parsed.origin);
            if (
              parsed.expectedRevision !== undefined &&
              parsed.expectedRevision !== session.revision
            )
              throw Object.assign(
                new Error("Project revision changed; inspect current state and rebuild the edit"),
                { statusCode: 409 },
              );
            const output = result(session, () =>
              session.apply(parsed.command as CommandData, origin, parsed.label),
            );
            send(response, 200, {
              revision: output.revision,
              history: output.history,
              patch: output.patch,
              ...(output.resync ? { resync: true } : {}),
            });
            return;
          }
          const historyMatch = pathname.match(/^\/api\/projects\/([^/]+)\/(undo|redo)$/);
          if (request.method === "POST" && historyMatch) {
            const id = decodeURIComponent(historyMatch[1] as string);
            const session = projects.get(id);
            if (!session)
              throw Object.assign(new Error("Project does not exist"), { statusCode: 404 });
            const parsed = historyBody.parse(await parsedBody());
            const origin = parseOrigin(parsed.origin);
            const output = result(session, () =>
              historyMatch[2] === "undo" ? session.undo(origin) : session.redo(origin),
            );
            send(response, 200, {
              revision: output.revision,
              history: output.history,
              patch: output.patch,
              ...(output.resync ? { resync: true } : {}),
            });
            return;
          }
          const saveProject = sessionId(pathname, "/save");
          if (request.method === "POST" && saveProject !== undefined) {
            const session = projects.get(saveProject);
            if (!session)
              throw Object.assign(new Error("Project does not exist"), { statusCode: 404 });
            const parsed = saveBody.parse(await parsedBody());
            const requestedPath = parsed.path ?? session.path;
            if (!requestedPath) throw new Error("Save path is required");
            const migrate = parsed.path === undefined && /\.pforge$/i.test(requestedPath);
            const path = migrate ? `${requestedPath.slice(0, -7)}.dottery` : requestedPath;
            await writeNativeProject(path, session.project, !migrate);
            session.path = path;
            send(response, 200, { path, revision: session.revision });
            return;
          }
          const exportProject = sessionId(pathname, "/export");
          if (request.method === "POST" && exportProject !== undefined) {
            const session = projects.get(exportProject);
            if (!session)
              throw Object.assign(new Error("Project does not exist"), { statusCode: 404 });
            const parsed = exportBody.parse(await parsedBody());
            const spriteId = parsed.spriteId ?? session.project.sprites[0]?.id;
            let output: Uint8Array | string;
            let contentType =
              parsed.format === "png"
                ? "image/png"
                : parsed.format === "gif"
                  ? "image/gif"
                  : parsed.format === "apng"
                    ? "image/apng"
                    : "application/octet-stream";
            if (parsed.format === "native") output = session.nativeBytes();
            else {
              if (!spriteId) throw new Error("Export requires a sprite");
              if (parsed.format === "png")
                output = exportPng(session.project, spriteId, parsed.options);
              else if (parsed.format === "gif")
                output = exportGif(session.project, spriteId, parsed.options);
              else if (parsed.format === "apng")
                output = exportApng(session.project, spriteId, parsed.options);
              else {
                const sheet = exportSpriteSheet(session.project, spriteId, parsed.options);
                output = JSON.stringify({
                  image: Buffer.from(sheet.png).toString("base64"),
                  metadata: JSON.parse(sheet.json),
                });
                contentType = "application/json";
              }
            }
            if (
              (typeof output === "string" ? Buffer.byteLength(output) : output.byteLength) >
              MAX_NATIVE_BYTES
            )
              throw Object.assign(new Error("Export exceeds 128 MiB"), { statusCode: 413 });
            send(response, 200, Buffer.from(output), contentType);
            return;
          }
          send(response, 404, { error: "Not found" });
        } catch (error) {
          const status =
            typeof error === "object" &&
            error !== null &&
            "statusCode" in error &&
            typeof error.statusCode === "number"
              ? error.statusCode
              : 400;
          send(response, status, { error: errorMessage(error) });
        }
      };
      void (queuedSession ? enqueue(queuedSession, handle) : handle()).catch((error) =>
        send(response, 503, { error: errorMessage(error) }),
      );
    },
  );

  const actualPort = (server: typeof http): number => {
    const address = server.address();
    return typeof address === "object" && address ? address.port : requestedPort;
  };

  http.on("upgrade", (request, socket, head) => {
    const authError = authorize(request, host, actualPort(http), origins, config.config.token);
    let session: ProjectSession | undefined;
    try {
      const url = new URL(request.url ?? "/", `http://${hostHeader(host, actualPort(http))}`);
      if (url.search || url.origin !== `http://${hostHeader(host, actualPort(http))}`)
        throw new Error("Invalid URL");
      const id = sessionId(url.pathname, "/events");
      session = id === undefined ? undefined : projects.get(id);
    } catch {
      socket.destroy();
      return;
    }
    if (authError !== undefined || !session) {
      socket.write(
        `HTTP/1.1 ${authError ?? 404} ${authError === 401 ? "Unauthorized" : authError === 403 ? "Forbidden" : "Not Found"}\r\nConnection: close\r\n\r\n`,
      );
      socket.destroy();
      return;
    }
    const target = session;
    void enqueue(target, () => {
      if (!socket.destroyed)
        wss.handleUpgrade(request, socket, head, (client) => onSocket(client, target));
    }).catch(() => socket.destroy());
  });

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(requestedPort, host === "localhost" ? "127.0.0.1" : host, () => {
      http.off("error", reject);
      resolve();
    });
  });
  const port = actualPort(http);
  const urlHost = host.includes(":") ? `[${host}]` : host;
  let closePromise: Promise<void> | undefined;
  return {
    url: `http://${urlHost}:${port}`,
    token: config.config.token,
    close: () => {
      if (closePromise) return closePromise;
      closing = true;
      for (const client of clients) client.socket.terminate();
      wss.close();
      closePromise = new Promise<void>((resolve, reject) =>
        http.close((error) => (error ? reject(error) : resolve())),
      );
      http.closeAllConnections();
      return closePromise;
    },
  };
}
