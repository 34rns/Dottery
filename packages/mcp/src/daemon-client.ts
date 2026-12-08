import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_REFERENCE_ASSET_BYTES } from "@dottery/core";
import { z } from "zod";

export const MAX_COMMAND_BYTES = 1024 * 1024;
export const MAX_RESPONSE_BYTES = 128 * 1024 * 1024;
const MAX_CONFIG_BYTES = 64 * 1024;
const configPathSchema = z
  .string()
  .max(4096)
  .refine((value) => value.trim().length > 0 && !value.includes("\0"));
const authConfigSchema = z.strictObject({
  token: z.string().regex(/^[0-9a-f]{64}$/),
  watchInbox: z.boolean().optional(),
  inboxPath: configPathSchema.optional(),
  referenceRoots: z.array(configPathSchema).max(32).optional(),
});
export interface ConnectionOptions {
  daemonUrl?: string;
  configPath?: string;
}

export class DaemonClient {
  private constructor(
    private readonly url: string,
    private readonly token: string,
  ) {}

  static async connect(options: ConnectionOptions = {}): Promise<DaemonClient> {
    let url: URL;
    try {
      url = new URL(options.daemonUrl ?? "http://127.0.0.1:7433");
    } catch {
      throw new Error("Use an absolute HTTP loopback origin for --daemon-url");
    }
    if (
      url.protocol !== "http:" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      url.username ||
      url.password
    )
      throw new Error("Use an HTTP loopback origin without credentials, path, query or fragment");
    const path =
      options.configPath ??
      join(process.env.APPDATA ?? join(homedir(), ".config"), "dottery", "daemon.json");
    try {
      const file = await open(path, "r");
      try {
        const bytes = Buffer.alloc(MAX_CONFIG_BYTES + 1);
        const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
        if (bytesRead > MAX_CONFIG_BYTES) throw new Error();
        const config = authConfigSchema.parse(
          JSON.parse(bytes.subarray(0, bytesRead).toString("utf8")),
        );
        return new DaemonClient(url.origin, config.token);
      } finally {
        await file.close();
      }
    } catch {
      throw new Error(
        "Cannot read valid daemon auth config. Start the daemon first and use its --config path.",
      );
    }
  }

  async request(
    path: string,
    body?: unknown,
    limit = MAX_RESPONSE_BYTES,
    origin?: `ai:${string}`,
  ): Promise<Uint8Array> {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    if (payload !== undefined && Buffer.byteLength(payload) > MAX_COMMAND_BYTES)
      throw new Error("Command exceeds 1 MiB; send fewer operations or pixels");
    return this.send(path, payload, "application/json", limit, origin);
  }

  async postBinary(
    path: string,
    bytes: Uint8Array<ArrayBuffer>,
    origin: `ai:${string}`,
    limit = MAX_RESPONSE_BYTES,
  ): Promise<unknown> {
    if (bytes.byteLength === 0 || bytes.byteLength > DEFAULT_REFERENCE_ASSET_BYTES)
      throw new Error("Reference upload requires 1 byte to 16 MiB");
    return this.parseJson(await this.send(path, bytes, "application/octet-stream", limit, origin));
  }

  private async send(
    path: string,
    payload: string | Uint8Array<ArrayBuffer> | undefined,
    contentType: string,
    limit: number,
    origin?: `ai:${string}`,
  ): Promise<Uint8Array> {
    if (!path.startsWith("/api/")) throw new Error("Expected a daemon API path");
    let response: Response;
    try {
      response = await fetch(`${this.url}${path}`, {
        method: payload === undefined ? "GET" : "POST",
        redirect: "manual",
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(payload === undefined ? {} : { "content-type": contentType }),
          ...(origin === undefined ? {} : { "x-dottery-origin": origin }),
        },
        body: payload,
        signal: AbortSignal.timeout(15000),
      });
      const declared = response.headers.get("content-length");
      if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit)) {
        await response.body?.cancel();
        throw new Error("Response exceeds limit; export fewer frames or a smaller scale");
      }
      const chunks: Uint8Array[] = [];
      let length = 0;
      if (response.body) {
        const reader = response.body.getReader();
        try {
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            length += next.value.byteLength;
            if (length > limit) {
              await reader.cancel();
              throw new Error("Response exceeds limit; request a smaller result");
            }
            chunks.push(next.value);
          }
        } finally {
          reader.releaseLock();
        }
      }
      const bytes = Buffer.concat(chunks, length);
      if (!response.ok) {
        let reason = "Check the daemon, project ID, target and input values";
        try {
          const parsed = JSON.parse(bytes.toString("utf8")) as { error?: unknown };
          if (typeof parsed.error === "string")
            reason = parsed.error.split(this.token).join("[redacted]").slice(0, 512);
        } catch {
          /* Non-JSON failures retain the safe hint. */
        }
        throw new Error(`Daemon HTTP ${response.status}: ${reason}`);
      }
      return bytes;
    } catch (error) {
      if (error instanceof Error && /^(Response exceeds|Daemon HTTP)/.test(error.message))
        throw error;
      throw new Error(
        "Daemon connection failed or timed out. Reconnect and inspect current state before retrying; an edit may already have committed.",
      );
    }
  }

  async json(
    path: string,
    body?: unknown,
    limit?: number,
    origin?: `ai:${string}`,
  ): Promise<unknown> {
    return this.parseJson(await this.request(path, body, limit, origin));
  }

  private parseJson(bytes: Uint8Array): unknown {
    try {
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
    } catch {
      throw new Error(
        "Daemon returned invalid JSON; inspect current state before retrying an edit",
      );
    }
  }
}
