import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { URL } from "node:url";
import { TextDecoder } from "node:util";
import {
  aiReviewActionSchema,
  createLayer,
  createSprite,
  DEFAULT_REFERENCE_ASSET_BYTES,
  editorActionSchema,
  exportAuditReplay,
  extractReferencePalette,
  fitReferenceToCanvas,
  frameSchema,
  generateId,
  MAX_DIMENSION,
  type Project,
  projectSchema,
  type RefImage,
  referenceHash,
  referenceMimeSchema,
  refImageSchema,
  type Sprite,
  serializeProject,
} from "@dottery/core";
import { type CommandData, serializeBuffer } from "@dottery/core/commands";
import {
  encodePng,
  exportApng,
  exportGif,
  exportPng,
  exportSpriteSheet,
  type RasterImage,
  renderFrames,
} from "@dottery/core/formats";
import { type WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import { applyReviewAction } from "./ai-review-route.js";
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  defaultConfigPath,
  defaultInboxPath,
  loadOrCreateConfig,
  MAX_COMMAND_BYTES,
  MAX_NATIVE_BYTES,
  MAX_SNAPSHOT_BYTES,
  referenceConfigSchema,
  validateHost,
  validateOrigins,
} from "./config.js";
import { openReferenceInbox } from "./inbox.js";
import { readNativeProject, writeNativeProject } from "./nativeio.js";
import { proposalInputSchema } from "./proposals.js";
import {
  type ClientMessage,
  EDITOR_SUBPROTOCOL,
  type ErrorMessage,
  parseClientMessage,
  parseOrigin,
  parseRequestId,
  type ServerMessage,
  WATCH_SUBPROTOCOL,
  watchModeSchema,
} from "./protocol.js";
import { readAllowedReference } from "./reference-files.js";
import { decodeReferenceSource } from "./reference-image.js";
import { ProjectSession, type SessionResult } from "./session.js";
import { VisionSnapshots } from "./vision-snapshots.js";

const pathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => value.trim().length > 0);
const projectBody = z.strictObject({ snapshot: z.string() });
const openBody = z.strictObject({ path: pathSchema });
const revisionSchema = z.number().int().min(0);
const commandBody = z.strictObject({
  origin: z.unknown(),
  command: z.unknown(),
  label: z.string().min(1).max(256).optional(),
  expectedRevision: revisionSchema.optional(),
  expectedAiEpoch: revisionSchema.optional(),
  watch: watchModeSchema.optional(),
});
const historyBody = z.strictObject({
  origin: z.unknown(),
  expectedAiEpoch: revisionSchema.optional(),
});
const editorBody = z.strictObject({
  action: editorActionSchema,
  expectedRevision: revisionSchema.optional(),
});
const changesBody = z.strictObject({
  revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
});
const modelId = projectSchema.shape.id;
const visionSnapshotBody = z.strictObject({
  spriteId: modelId,
  frameIndex: frameSchema.shape.index,
});
const visionSnapshotId = z
  .string()
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);
const saveBody = z.strictObject({ path: pathSchema.optional() });
const exportBody = z.strictObject({
  format: z.enum(["native", "png", "sheet", "gif", "apng"]),
  spriteId: z.string().min(1).max(128).optional(),
  options: z.record(z.string(), z.unknown()).optional(),
});

const referenceTarget = {
  spriteId: refImageSchema.shape.id,
  expectedRevision: revisionSchema.optional(),
  expectedAiEpoch: revisionSchema.optional(),
};
const referenceSettings = {
  name: refImageSchema.shape.name.optional(),
  placement: refImageSchema.shape.placement.optional(),
  fit: z.enum(["contain", "cover", "pixel-match"]).optional(),
};
const referenceFileBody = z.strictObject({
  ...referenceTarget,
  ...referenceSettings,
  path: pathSchema,
});
const uploadQuery = z.strictObject({
  ...referenceTarget,
  ...referenceSettings,
  expectedRevision: z.string().regex(/^\d+$/).transform(Number).pipe(revisionSchema).optional(),
  expectedAiEpoch: z.string().regex(/^\d+$/).transform(Number).pipe(revisionSchema).optional(),
  mime: referenceMimeSchema.optional(),
});
const adoptInboxBody = z.strictObject({
  ...referenceTarget,
  itemId: refImageSchema.shape.id,
  mode: z.enum(["asSprite", "asReference"]),
});
const MAX_IN_FLIGHT_UPLOADS = 4; // Each slot reserves up to 16 MiB of incoming image data.
const MAX_VISION_SNAPSHOT_REQUEST_BYTES = 2048;

export interface StartDaemonOptions {
  host?: string;
  port?: number;
  configPath?: string;
  allowedOrigins?: readonly string[];
  watchInbox?: boolean;
  inboxPath?: string;
  referenceRoots?: readonly string[];
}

export interface DaemonHandle {
  url: string;
  token: string;
  close(): Promise<void>;
}

type Client = {
  socket: WebSocket;
  session: ProjectSession;
  seen: Set<string>;
  canControlWatch: boolean;
};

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

function trustReviewOrigin(
  session: ProjectSession,
  origin: ReturnType<typeof parseOrigin>,
  editor: boolean,
  epoch?: number,
) {
  if (editor) return;
  if (epoch !== undefined && epoch !== session.aiReview.epoch)
    throw Object.assign(new Error("AI was stopped; discard the old edit"), { statusCode: 409 });
  if (origin === "user" && session.aiReview.active)
    throw Object.assign(new Error("User edits under AI review require an approved editor"), {
      statusCode: 403,
    });
}

function declaredBodyExceedsLimit(request: IncomingMessage, limit: number): boolean {
  const length = headerValue(request, "content-length");
  return length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit);
}

async function body(request: IncomingMessage, limit: number): Promise<Buffer> {
  if (declaredBodyExceedsLimit(request, limit))
    throw Object.assign(new Error("Request body exceeds limit"), { statusCode: 413 });
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > limit)
      throw Object.assign(new Error("Request body exceeds limit"), { statusCode: 413 });
    chunks.push(bytes);
  }
  return Buffer.concat(chunks, size);
}

function jsonBody(bytes: Buffer): unknown {
  if (!bytes.length) throw new Error("Request body is required");
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch (error) {
    throw new Error("Invalid JSON request body", { cause: error });
  }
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

function sendErrorAndClose(response: ServerResponse, status: number, error: string): void {
  if (response.destroyed || response.writableEnded) return;
  response.setHeader("connection", "close");
  send(response, status, { error });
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

function parseUploadQuery(url: URL) {
  const params = Object.fromEntries(url.searchParams);
  if (Object.keys(params).length !== url.searchParams.size)
    throw new Error("Duplicate reference upload parameters");
  return uploadQuery.parse(params);
}

function uploadMime(request: IncomingMessage, claimed?: string): string | undefined {
  const type = headerValue(request, "content-type")?.split(";")[0]?.trim().toLowerCase();
  if (!type || type === "application/octet-stream") return claimed;
  if (!referenceMimeSchema.safeParse(type).success)
    throw new Error("Expected a binary image upload");
  if (claimed !== undefined && claimed !== type)
    throw new Error("Reference upload MIME must match Content-Type");
  return type;
}

function redactFileError(error: unknown, message: string): never {
  if (typeof error === "object" && error !== null && ("code" in error || "path" in error))
    throw new Error(message, { cause: error });
  throw error;
}

function sourceName(name: string): string {
  return (
    name
      .replace(/\.(?:png|jpe?g|webp|gif)$/i, "")
      .trim()
      .slice(0, 256) || "Reference"
  );
}

function spriteFromImage(image: RasterImage, paletteId: string, name: string) {
  const { width, height } = image;
  if (width > MAX_DIMENSION || height > MAX_DIMENSION)
    throw new Error(`Inbox sprites must fit within ${MAX_DIMENSION} × ${MAX_DIMENSION} pixels`);
  const layer = createLayer({ name: "Artwork" });
  const sprite: Omit<Sprite, "tilemaps"> = createSprite({
    width,
    height,
    paletteId,
    name,
    layers: [layer],
  });
  const buffer = serializeBuffer({ ...image, colorMode: "rgba" });
  return { ...sprite, cels: [{ layerId: layer.id, frameIndex: 0, x: 0, y: 0, buffer }] };
}

function prepareReference(
  project: Project,
  sprite: Sprite,
  source: { bytes: Uint8Array; name: string },
  { image, mime }: Awaited<ReturnType<typeof decodeReferenceSource>>,
  options: Pick<z.infer<typeof referenceFileBody>, "name" | "placement" | "fit">,
) {
  const { width, height } = image;
  const assetId = referenceHash(source.bytes);
  const reference: RefImage = {
    ...fitReferenceToCanvas(image, sprite, options.fit ?? "contain"),
    id: generateId(),
    name: options.name ?? sourceName(source.name),
    assetId,
    sourceInfo: { width, height, mime, hash: assetId },
    rotation: 0,
    flipH: false,
    flipV: false,
    opacity: 50,
    placement: options.placement ?? "below",
    locked: false,
    visible: true,
  };
  // Extract on the incoming source before committing so a palette failure cannot leave an edit.
  const palette = extractReferencePalette(
    {
      ...project,
      sprites: [{ ...sprite, references: [reference] }],
      assets: { [assetId]: { mime, bytes: source.bytes } },
    },
    sprite.id,
    reference.id,
    8,
    () => image,
  );
  const command: CommandData = {
    type: "AddReference",
    params: {
      spriteId: sprite.id,
      reference,
      ...(project.assets?.[assetId] === undefined
        ? {
            asset: { mime, encoding: "base64", data: Buffer.from(source.bytes).toString("base64") },
          }
        : {}),
    },
  };
  return { command, referenceId: reference.id, palette };
}

export async function startDaemon(options: StartDaemonOptions = {}): Promise<DaemonHandle> {
  const host = validateHost(options.host ?? DEFAULT_HOST);
  const requestedPort = options.port ?? DEFAULT_PORT;
  if (!Number.isSafeInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535)
    throw new Error("Daemon port must be an integer from 0 to 65535");
  const origins = validateOrigins(options.allowedOrigins);
  const { config } = await loadOrCreateConfig(options.configPath ?? defaultConfigPath());
  const { token } = config;
  const referenceOptions = referenceConfigSchema.parse({
    watchInbox: options.watchInbox,
    inboxPath: options.inboxPath ?? config.inboxPath,
    referenceRoots: options.referenceRoots ?? config.referenceRoots,
  });
  const inboxPath = resolve(referenceOptions.inboxPath ?? defaultInboxPath());
  const roots = referenceOptions.referenceRoots?.map((root) => resolve(root));
  const defaultRoots = [inboxPath, join(homedir(), "Downloads")];
  const inbox =
    config.watchInbox !== false && (referenceOptions.watchInbox ?? config.watchInbox)
      ? await openReferenceInbox(inboxPath, DEFAULT_REFERENCE_ASSET_BYTES).catch((error: unknown) =>
          redactFileError(
            error,
            "Could not open the reference inbox; check its path and permissions",
          ),
        )
      : undefined;
  const projects = new Map<string, ProjectSession>();
  const visionSnapshots = new VisionSnapshots();
  const clients = new Set<Client>();
  const queues = new WeakMap<ProjectSession, Promise<void>>();
  const pending = new WeakMap<ProjectSession, number>();
  let inFlightUploads = 0;
  let closing = false;
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_COMMAND_BYTES,
    handleProtocols: (protocols) => {
      if (protocols.has(EDITOR_SUBPROTOCOL)) return EDITOR_SUBPROTOCOL;
      if (protocols.has(WATCH_SUBPROTOCOL)) return WATCH_SUBPROTOCOL;
      return protocols.values().next().value ?? false;
    },
  });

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

  const supportsWatch = (socket: WebSocket): boolean =>
    socket.protocol === WATCH_SUBPROTOCOL || socket.protocol === EDITOR_SUBPROTOCOL;

  const sendSocket = (socket: WebSocket, message: ServerMessage): void => {
    if (socket.readyState !== socket.OPEN) return;
    if (
      (message.type === "editor-control" || message.type === "ai-review-changed") &&
      socket.protocol !== EDITOR_SUBPROTOCOL
    )
      return;
    if (!supportsWatch(socket)) {
      if (message.type === "watch-state") return;
      if ((message.type === "patch" || message.type === "resync") && message.watch !== undefined) {
        const { watch: _watch, ...legacy } = message;
        message = legacy;
      }
    }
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

  const reviewChanged = (session: ProjectSession) =>
    broadcast(session, { type: "ai-review-changed", projectId: session.projectId });
  const publish = (session: ProjectSession, output: SessionResult, proposalDecided = false) => {
    const proposalStale = session.proposals.invalidate(session.revision, session.aiReview.epoch);
    if (output.message) {
      broadcast(session, output.message);
      if (
        proposalStale ||
        proposalDecided ||
        session.aiReview.active ||
        session.aiReview.state.checkpoint
      )
        reviewChanged(session);
    }
    return output;
  };
  const result = (session: ProjectSession, operation: () => SessionResult): SessionResult =>
    publish(session, operation());

  const handleSessionMessage = async (client: Client, input: ClientMessage): Promise<void> => {
    const epoch = client.session.aiReview.epoch;
    const revision = await enqueue(client.session, () => {
      if (client.socket.readyState !== client.socket.OPEN)
        throw new Error("Client disconnected before command execution");
      if (input.type === "resync") {
        sendSocket(client.socket, client.session.snapshot(supportsWatch(client.socket)));
        return undefined;
      }
      if (input.type === "watch-control") {
        if (!supportsWatch(client.socket))
          throw new Error("Watch control requires the Watch subprotocol");
        if (!client.canControlWatch)
          throw new Error("Watch control requires an approved editor origin");
        broadcast(client.session, client.session.setAiPaused(input.paused));
        return client.session.revision;
      }
      trustReviewOrigin(client.session, input.origin, client.canControlWatch, epoch);
      const operation =
        input.type === "command"
          ? () =>
              client.session.apply(input.command, input.origin, {
                label: input.label,
                expectedRevision: input.expectedRevision,
                expectedAiEpoch: epoch,
              })
          : () =>
              input.type === "undo"
                ? client.session.undo(input.origin, epoch)
                : client.session.redo(input.origin, epoch);
      return result(client.session, operation).revision;
    });
    if (
      revision !== undefined &&
      input.type !== "resync" &&
      client.socket.readyState === client.socket.OPEN
    )
      sendSocket(client.socket, {
        type: "ack",
        requestId: input.requestId,
        revision,
      });
  };

  const onSocket = (socket: WebSocket, session: ProjectSession, canControlWatch: boolean): void => {
    const client = { socket, session, canControlWatch, seen: new Set<string>() };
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
      sendSocket(socket, session.snapshot(supportsWatch(socket)));
    } catch {
      socket.terminate();
    }
  };

  const http = createServer(
    { maxHeaderSize: 16384, requestTimeout: 15000, headersTimeout: 10000 },
    (request, response) => {
      const authError = authorize(request, host, actualPort(http), origins, token);
      if (authError !== undefined) {
        sendErrorAndClose(response, authError, authError === 401 ? "Unauthorized" : "Forbidden");
        return;
      }
      const browserOrigin = headerValue(request, "origin");
      if (browserOrigin) {
        response.setHeader("access-control-allow-origin", browserOrigin);
        response.setHeader("vary", "Origin");
      }
      let requestUrl: URL;
      try {
        requestUrl = new URL(request.url ?? "/", `http://${hostHeader(host, actualPort(http))}`);
        if (requestUrl.origin !== `http://${hostHeader(host, actualPort(http))}`)
          throw new Error("Invalid request URL");
      } catch {
        send(response, 400, { error: "Invalid request URL" });
        return;
      }
      // Reserve a project's queue position when headers arrive, before awaiting its body.
      const { pathname } = requestUrl;
      const route = pathname.match(
        /^\/api\/projects\/([^/]+)(?:\/(commands|undo|redo|save|export|changes|editor|ai(?:\/stop)?|proposals|audit|vision\/snapshot|references\/(?:file|upload)|inbox\/adopt))?$/,
      );
      const action = route?.[2];
      const reviewPath = action === "ai" || action === "ai/stop";
      const proposalPath = action === "proposals";
      const editorClient =
        browserOrigin !== undefined && headerValue(request, "authorization") === undefined;
      const isUpload = action === "references/upload";
      const isFile = action === "references/file";
      const upload = isUpload && request.method === "POST";
      const visionSnapshot =
        action === "vision/snapshot" && (request.method === "GET" || request.method === "POST");
      if (visionSnapshot && !bearer(request, token)) {
        sendErrorAndClose(response, 401, "Unauthorized");
        return;
      }
      const allowsQuery =
        (action === "audit" && request.method === "GET") ||
        (visionSnapshot && request.method === "GET") ||
        ((action === "ai" || proposalPath) && request.method === "GET") ||
        (isUpload && (request.method === "POST" || request.method === "OPTIONS"));
      if (requestUrl.search && !allowsQuery) {
        send(response, 400, { error: "Invalid request URL" });
        return;
      }
      const editorPost = action === "editor" && request.method === "POST";
      if (
        (upload || editorPost || (isFile && request.method === "POST")) &&
        !bearer(request, token)
      ) {
        sendErrorAndClose(response, 401, "Unauthorized");
        return;
      }
      let queuedSession: ProjectSession | undefined;
      try {
        if (route?.[1]) {
          const projectId = decodeURIComponent(route[1]);
          if (visionSnapshot || reviewPath || proposalPath) modelId.parse(projectId);
          queuedSession = projects.get(projectId);
        }
      } catch {
        send(response, 400, { error: "Invalid request URL" });
        return;
      }
      const arrivalEpoch = queuedSession?.aiReview.epoch;
      if (upload) {
        if (!queuedSession) {
          sendErrorAndClose(response, 404, "Project does not exist");
          return;
        }
        if (declaredBodyExceedsLimit(request, DEFAULT_REFERENCE_ASSET_BYTES)) {
          sendErrorAndClose(response, 413, "Request body exceeds limit");
          return;
        }
        if (closing || inFlightUploads >= MAX_IN_FLIGHT_UPLOADS) {
          sendErrorAndClose(response, 503, "Reference uploads are busy; retry when one finishes");
          return;
        }
        inFlightUploads++;
      }
      const bodyTimer =
        request.method === "POST" ? setTimeout(() => request.destroy(), 15000) : undefined;
      let uploadSlot: "queued" | "running" | undefined = upload ? "queued" : undefined;
      const releaseUpload = () => {
        if (!uploadSlot) return;
        uploadSlot = undefined;
        inFlightUploads--;
      };
      const onUploadClose = () => {
        clearTimeout(bodyTimer);
        // A running import can still hold its body after the client disconnects.
        if (uploadSlot === "queued") releaseUpload();
      };
      if (upload) response.once("close", onUploadClose);

      const bodyRead =
        request.method === "POST" && !upload
          ? body(
              request,
              pathname === "/api/projects"
                ? MAX_SNAPSHOT_BYTES
                : visionSnapshot
                  ? MAX_VISION_SNAPSHOT_REQUEST_BYTES
                  : MAX_COMMAND_BYTES,
            ).then(
              (bytes) => ({ bytes }),
              (error: unknown) => ({ error }),
            )
          : undefined;
      if (bodyRead) void bodyRead.finally(() => clearTimeout(bodyTimer));
      const rawBody = async (): Promise<Buffer> => {
        // Start reading an upload only after the project queue admits and runs this request.
        if (upload) {
          uploadSlot = "running";
          try {
            return await body(request, DEFAULT_REFERENCE_ASSET_BYTES);
          } finally {
            clearTimeout(bodyTimer);
          }
        }
        const read = await bodyRead;
        if (!read) throw new Error("Request body is required");
        if ("error" in read) throw read.error;
        return read.bytes;
      };
      const parsedBody = async (): Promise<unknown> => {
        const bytes = await rawBody();
        if (headerValue(request, "content-type")?.split(";")[0]?.trim() !== "application/json")
          throw new Error("Expected application/json");
        return jsonBody(bytes);
      };
      const handle = async () => {
        if (upload && (!uploadSlot || request.destroyed)) return;
        try {
          if (request.method === "OPTIONS") {
            response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
            response.setHeader(
              "access-control-allow-headers",
              "Content-Type, Authorization, X-Dottery-Origin",
            );
            response.writeHead(204);
            response.end();
            return;
          }
          if (reviewPath && (request.method === "GET" || request.method === "POST")) {
            const session = queuedSession;
            if (!session)
              throw Object.assign(new Error("Project does not exist"), { statusCode: 404 });
            if (!editorClient && !bearer(request, token))
              throw Object.assign(new Error("AI review requires local authorization"), {
                statusCode: 403,
              });
            response.setHeader("cache-control", "no-store");
            if (request.method === "GET" && action === "ai") {
              const query = requestUrl.searchParams;
              if (query.size === 0) {
                const state = session.aiReview.state;
                const ids = new Set(session.project.sprites.map(({ id }) => id));
                send(response, 200, {
                  ...state,
                  proposal: session.proposals.current,
                  variants: state.variants.filter(
                    ({ id, sourceId }) => ids.has(id) && ids.has(sourceId),
                  ),
                });
              } else if (query.size === 1 && query.get("epoch") === "1") {
                send(response, 200, { epoch: session.aiReview.epoch });
              } else {
                if (query.size !== 1 || !query.has("checkpoint"))
                  throw new Error("Invalid review query");
                const reply = applyReviewAction(
                  session,
                  { type: "decision", id: modelId.parse(query.get("checkpoint")) },
                  false,
                  session.aiReview.epoch,
                  () => {},
                );
                send(response, 200, reply);
              }
              return;
            }
            if (request.method !== "POST") {
              send(response, 405, { error: "Method not allowed" });
              return;
            }
            if (action === "ai/stop") z.strictObject({}).parse(await parsedBody());
            const input =
              action === "ai/stop"
                ? { type: "stop" as const }
                : aiReviewActionSchema.parse(await parsedBody());
            if (
              input.type !== "stop" &&
              !editorClient &&
              ["variant", "restore", "promote", "submit"].includes(input.type)
            )
              trustReviewOrigin(session, "ai:review", false, arrivalEpoch);
            const reply = applyReviewAction(
              session,
              input,
              editorClient,
              arrivalEpoch ?? session.aiReview.epoch,
              (output) => publish(session, output),
            );
            if (input.type === "stop")
              session.proposals.invalidate(session.revision, session.aiReview.epoch);
            if (input.type !== "decision" && input.type !== "compare") reviewChanged(session);
            send(response, 200, reply);
            return;
          }
          if (action === "audit" && queuedSession) {
            const session = queuedSession;
            const meta = { projectId: session.projectId, revision: session.revision };
            response.setHeader("cache-control", "no-store");
            if (request.method === "GET") {
              const query = requestUrl.searchParams;
              if (!query.size) {
                send(response, 200, {
                  ...meta,
                  baseRevision: session.audit.baseRevision,
                  truncated: session.audit.truncated,
                  entries: session.audit.entries,
                });
              } else {
                if (query.size !== 3) throw new Error("Expected revision, spriteId, and frame");
                const numeric = z.string().regex(/^\d+$/).transform(Number).pipe(revisionSchema);
                const revision = numeric.parse(query.get("revision"));
                const frame = numeric.parse(query.get("frame"));
                const spriteId = modelId.parse(query.get("spriteId"));
                const project = session.audit.projectAt(revision);
                const output = renderFrames(project, spriteId, { frames: [frame] })[0];
                if (!output) throw new Error("No artwork at that revision");
                const { width, height } = output.image;
                send(response, 200, {
                  ...meta,
                  revision,
                  width,
                  height,
                  image: `data:image/png;base64,${Buffer.from(encodePng(output.image)).toString("base64")}`,
                });
              }
              return;
            }
            if (request.method === "POST") {
              const input = z
                .discriminatedUnion("type", [
                  z.strictObject({
                    type: z.literal("restore"),
                    revision: revisionSchema,
                    expectedRevision: revisionSchema,
                  }),
                  z.strictObject({
                    type: z.literal("export"),
                    spriteId: modelId,
                    frame: revisionSchema,
                    speed: z.number().min(0.25).max(4),
                    format: z.enum(["gif", "sequence"]),
                  }),
                ])
                .parse(await parsedBody());
              if (input.type === "restore") {
                if (!editorClient)
                  throw Object.assign(new Error("Restore requires an approved editor"), {
                    statusCode: 403,
                  });
                const snapshot = serializeProject(session.audit.projectAt(input.revision));
                const restored = result(session, () =>
                  session.apply({ type: "RestoreProject", params: { snapshot } }, "user", {
                    requireUndo: true,
                    trustedReview: true,
                    expectedRevision: input.expectedRevision,
                    label: `Restore audited revision ${input.revision}`,
                  }),
                );
                send(response, 200, { ...meta, revision: restored.revision });
              } else {
                const { type: _, ...options } = input;
                const files = exportAuditReplay(session.audit, options);
                if (files.reduce((sum, file) => sum + file.data.byteLength, 0) > 10 * 1024 * 1024)
                  throw Object.assign(new Error("Replay download too large; use the CLI"), {
                    statusCode: 413,
                  });
                send(response, 200, {
                  ...meta,
                  files: files.map(({ filename, mime, data }) => ({
                    filename,
                    mime,
                    base64: Buffer.from(data).toString("base64"),
                  })),
                });
              }
              return;
            }
          }
          if (proposalPath && (request.method === "GET" || request.method === "POST")) {
            const session = queuedSession;
            if (!session)
              throw Object.assign(new Error("Project does not exist"), { statusCode: 404 });
            const hasBearer = bearer(request, token);
            if (!editorClient && !hasBearer)
              throw Object.assign(new Error("Canvas proposals require local authorization"), {
                statusCode: 403,
              });
            response.setHeader("cache-control", "no-store");
            if (request.method === "GET") {
              const query = requestUrl.searchParams;
              if (query.size > 1 || (query.size === 1 && !query.has("id")))
                throw new Error("Invalid canvas proposal query");
              const id = query.size === 0 ? undefined : modelId.parse(query.get("id"));
              send(response, 200, session.proposals.get(id));
              return;
            }
            const input = proposalInputSchema.parse(await parsedBody());
            if (response.destroyed) return;
            if (input.type === "propose") {
              if (!hasBearer)
                throw Object.assign(
                  new Error("Proposing a canvas change requires Bearer authorization"),
                  { statusCode: 403 },
                );
              const state = session.proposals.propose(
                session,
                input,
                arrivalEpoch ?? session.aiReview.epoch,
              );
              reviewChanged(session);
              send(response, 200, state);
            } else {
              if (!editorClient)
                throw Object.assign(
                  new Error("Deciding a canvas proposal requires an approved editor"),
                  { statusCode: 403 },
                );
              const { state, output } = session.proposals.decide(session, input.id, input.accept);
              if (output) publish(session, output, true);
              else reviewChanged(session);
              send(response, 200, state);
            }
            return;
          }
          if (request.method === "GET" && pathname === "/api/inbox") {
            const items = await inbox
              ?.list()
              .catch((error: unknown) =>
                redactFileError(
                  error,
                  "Could not read the reference inbox; check its path and permissions",
                ),
              );
            response.setHeader("cache-control", "no-store");
            send(response, 200, { items: items ?? [] });
            return;
          }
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
          if (visionSnapshot) {
            const session = queuedSession;
            if (!session)
              throw Object.assign(new Error("Project does not exist"), { statusCode: 404 });
            response.setHeader("cache-control", "no-store");
            if (request.method === "POST") {
              const target = visionSnapshotBody.parse(await parsedBody());
              if (!closing && !response.destroyed)
                send(response, 200, visionSnapshots.capture(session, target));
            } else {
              const query = requestUrl.searchParams;
              if (query.size !== 1) throw new Error("Expected exactly one snapshot id parameter");
              const id = visionSnapshotId.parse(query.get("id"));
              send(response, 200, visionSnapshots.retrieve(session.projectId, id));
            }
            return;
          }
          if (action === "editor" && (editorPost || request.method === "GET")) {
            const session = queuedSession;
            if (!session)
              throw Object.assign(new Error("Project does not exist"), { statusCode: 404 });
            response.setHeader("cache-control", "no-store");
            if (editorPost) {
              const { action, expectedRevision } = editorBody.parse(await parsedBody());
              trustReviewOrigin(session, "ai:editor", false, arrivalEpoch);
              const event = session.setEditorAction(action, expectedRevision);
              broadcast(session, event);
              send(response, 200, event);
            } else send(response, 200, session.editorState());
            return;
          }
          if (request.method === "POST" && (isFile || isUpload || action === "inbox/adopt")) {
            const session = queuedSession;
            if (!session)
              throw Object.assign(new Error("Project does not exist"), { statusCode: 404 });
            const input = isUpload
              ? { kind: "upload" as const, ...parseUploadQuery(requestUrl) }
              : isFile
                ? { kind: "file" as const, ...referenceFileBody.parse(await parsedBody()) }
                : { kind: "inbox" as const, ...adoptInboxBody.parse(await parsedBody()) };
            const origin = bearer(request, token)
              ? parseOrigin(headerValue(request, "x-dottery-origin") ?? "user")
              : "user";
            trustReviewOrigin(session, origin, editorClient, arrivalEpoch);
            const expectedAiEpoch = input.expectedAiEpoch ?? arrivalEpoch;
            session.checkEdit(origin, input.expectedRevision, expectedAiEpoch);
            const sprite = session.project.sprites.find(
              (candidate) => candidate.id === input.spriteId,
            );
            if (!sprite) throw new Error("Sprite does not exist");
            const claimedMime =
              input.kind === "upload" ? uploadMime(request, input.mime) : undefined;
            let source: { bytes: Uint8Array; name: string };
            if (input.kind === "upload") source = { bytes: await rawBody(), name: "Reference" };
            else if (input.kind === "file") {
              const allowed =
                roots ??
                (session.path ? [...defaultRoots, dirname(resolve(session.path))] : defaultRoots);
              source = await readAllowedReference(
                input.path,
                allowed,
                DEFAULT_REFERENCE_ASSET_BYTES,
              ).catch((error: unknown) =>
                redactFileError(
                  error,
                  "Could not read the reference file; check that it exists in an allowed folder",
                ),
              );
            } else {
              if (!inbox)
                throw Object.assign(new Error("Reference inbox is disabled"), { statusCode: 404 });
              source = await inbox
                .read(input.itemId)
                .catch((error: unknown) =>
                  redactFileError(error, "Inbox item is unavailable; refresh the inbox"),
                );
            }
            const decoded = await decodeReferenceSource(source.bytes, claimedMime).catch(
              (error: unknown) => {
                throw new Error(
                  "Could not decode the reference; use valid PNG, JPEG, WebP or GIF data with a matching MIME type",
                  { cause: error },
                );
              },
            );
            const { width, height } = decoded.image;
            const projectId = session.projectId;
            if (closing) throw new Error("Daemon is closing");
            trustReviewOrigin(session, origin, editorClient, arrivalEpoch);
            if (input.kind === "inbox" && input.mode === "asSprite") {
              const imported = spriteFromImage(
                decoded.image,
                sprite.paletteId,
                sourceName(source.name),
              );
              const { revision } = result(session, () =>
                session.apply({ type: "AddSprite", params: { sprite: imported } }, origin, {
                  label: "Adopt inbox sprite",
                  requireUndo: true,
                  expectedAiEpoch,
                }),
              );
              send(response, 200, { projectId, spriteId: imported.id, revision, width, height });
              return;
            }
            const { command, referenceId, palette } = prepareReference(
              session.project,
              sprite,
              source,
              decoded,
              input.kind === "inbox" ? {} : input,
            );
            const { revision } = result(session, () =>
              session.apply(command, origin, {
                label: "Add reference",
                requireUndo: true,
                expectedAiEpoch,
              }),
            );
            send(response, 200, {
              projectId,
              spriteId: sprite.id,
              referenceId,
              revision,
              width,
              height,
              palette,
            });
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
            send(response, 200, {
              ...session.snapshot(),
              ...(session.aiReview.epoch ? { aiEpoch: session.aiReview.epoch } : {}),
            });
            return;
          }
          const commandProject = sessionId(pathname, "/commands");
          if (request.method === "POST" && commandProject !== undefined) {
            const session = projects.get(commandProject);
            if (!session)
              throw Object.assign(new Error("Project does not exist"), { statusCode: 404 });
            const parsed = commandBody.parse(await parsedBody());
            const origin = parseOrigin(parsed.origin);
            trustReviewOrigin(session, origin, editorClient, arrivalEpoch);
            const output = result(session, () =>
              session.apply(parsed.command, origin, {
                ...parsed,
                expectedAiEpoch: parsed.expectedAiEpoch ?? arrivalEpoch,
              }),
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
            trustReviewOrigin(session, origin, editorClient, arrivalEpoch);
            const output = result(session, () =>
              historyMatch[2] === "undo"
                ? session.undo(origin, parsed.expectedAiEpoch ?? arrivalEpoch)
                : session.redo(origin, parsed.expectedAiEpoch ?? arrivalEpoch),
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
            await writeNativeProject(path, session.persistedProject(), !migrate);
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
          if (status === 413 || !request.complete)
            sendErrorAndClose(response, status, errorMessage(error));
          else send(response, status, { error: errorMessage(error) });
        }
      };
      const priority =
        action === "ai/stop" || ((action === "ai" || proposalPath) && request.method === "GET");
      void (queuedSession && !priority ? enqueue(queuedSession, handle) : handle())
        .catch((error: unknown) => {
          if (upload) sendErrorAndClose(response, 503, errorMessage(error));
          else send(response, 503, { error: errorMessage(error) });
        })
        .finally(() => {
          if (!upload) return;
          response.off("close", onUploadClose);
          clearTimeout(bodyTimer);
          releaseUpload();
        });
    },
  );

  const actualPort = (server: typeof http): number => {
    const address = server.address();
    return typeof address === "object" && address ? address.port : requestedPort;
  };

  http.on("upgrade", (request, socket, head) => {
    const authError = authorize(request, host, actualPort(http), origins, token);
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
    // Only upgrades already approved by the editor's Origin allowlist may control Take over.
    const canControlWatch =
      headerValue(request, "origin") !== undefined &&
      headerValue(request, "authorization") === undefined;
    void enqueue(target, () => {
      if (!socket.destroyed)
        wss.handleUpgrade(request, socket, head, (client) =>
          onSocket(client, target, canControlWatch),
        );
    }).catch(() => socket.destroy());
  });

  try {
    await new Promise<void>((resolve, reject) => {
      http.once("error", reject);
      http.listen(requestedPort, host === "localhost" ? "127.0.0.1" : host, () => {
        http.off("error", reject);
        resolve();
      });
    });
  } catch (error) {
    inbox?.close();
    wss.close();
    throw error;
  }
  const port = actualPort(http);
  const urlHost = host.includes(":") ? `[${host}]` : host;
  let closePromise: Promise<void> | undefined;
  return {
    url: `http://${urlHost}:${port}`,
    token,
    close: () => {
      if (closePromise) return closePromise;
      closing = true;
      visionSnapshots.clear();
      inbox?.close();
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
