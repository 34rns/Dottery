import { randomBytes } from "node:crypto";
import { link, mkdir, open, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";

export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 7433;
export const MAX_COMMAND_BYTES = 1024 * 1024;
export const MAX_NATIVE_BYTES = 128 * 1024 * 1024;
export const MAX_SNAPSHOT_BYTES = 128 * 1024 * 1024;
export const MAX_OUTGOING_PATCH_BYTES = 1024 * 1024;

const MAX_CONFIG_BYTES = 64 * 1024;
const configPathSchema = z
  .string()
  .max(4096)
  .refine((value) => value.trim().length > 0 && !value.includes("\0"));
export const referenceConfigSchema = z.strictObject({
  watchInbox: z.boolean().optional(),
  inboxPath: configPathSchema.optional(),
  referenceRoots: z.array(configPathSchema).max(32).optional(),
});

const configSchema = referenceConfigSchema.extend({ token: z.string().regex(/^[0-9a-f]{64}$/) });

export type DaemonConfig = z.infer<typeof configSchema>;

export function defaultConfigPath(): string {
  return join(process.env.APPDATA ?? join(homedir(), ".config"), "dottery", "daemon.json");
}

export function defaultInboxPath(): string {
  return join(homedir(), "Dottery", "inbox");
}

export function validateHost(host: string): string {
  if (host !== "127.0.0.1" && host !== "::1" && host !== "localhost")
    throw new Error("Daemon host must be loopback");
  return host;
}

export function validateOrigins(origins: readonly string[] | undefined): string[] {
  const values = origins ?? ["http://127.0.0.1:5173", "http://localhost:5173"];
  if (!Array.isArray(values) || values.length > 64)
    throw new Error("Expected up to 64 allowed origins");
  return [...new Set(values)].map((value) => {
    if (typeof value !== "string" || value.length > 4096) throw new Error("Invalid allowed origin");
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new Error("Allowed origins must be absolute URLs");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      throw new Error("Allowed origins must use HTTP or HTTPS");
    if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsed.hostname))
      throw new Error("Allowed origins must be loopback");
    if (
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash ||
      parsed.username ||
      parsed.password
    )
      throw new Error("Allowed origins must contain only scheme, host, and port");
    if (parsed.origin !== value) throw new Error("Allowed origins must be canonical origins");
    return value;
  });
}

async function writeConfig(path: string, config: DaemonConfig): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(config), {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    // Link publishes the completed file without replacing a concurrent creator's token.
    await link(temporary, path).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    });
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

export async function readDaemonConfig(path: string): Promise<DaemonConfig> {
  const file = await open(path, "r");
  try {
    const bytes = Buffer.alloc(MAX_CONFIG_BYTES + 1);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead > MAX_CONFIG_BYTES) throw new Error("Config exceeds 64 KiB");
    return configSchema.parse(JSON.parse(bytes.subarray(0, bytesRead).toString("utf8")));
  } finally {
    await file.close();
  }
}

export async function loadOrCreateConfig(
  path = defaultConfigPath(),
): Promise<{ path: string; config: DaemonConfig }> {
  try {
    return { path, config: await readDaemonConfig(path) };
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT")
      throw new Error("Invalid daemon config");
    const config = { token: randomBytes(32).toString("hex") };
    await writeConfig(path, config);
    return loadOrCreateConfig(path);
  }
}
