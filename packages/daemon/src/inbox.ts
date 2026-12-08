import { createHmac, randomBytes } from "node:crypto";
import { type BigIntStats, watch } from "node:fs";
import { lstat, mkdir, opendir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_REFERENCE_ASSET_BYTES } from "@dottery/core";
import {
  canonicalReferenceDirectory,
  checkReferenceByteLimit,
  localReferencePath,
  readReferenceBytes,
  sameReferenceFile,
  withReferenceFile,
} from "./reference-files.js";
import { REFERENCE_MAGIC_BYTES, sniffReferenceMime } from "./reference-image.js";

const MAX_INBOX_ITEMS = 128;
const MAX_INBOX_ENTRIES_SCANNED = 4096;
type InboxItem = { id: string; name: string; size: number };
type StoredItem = { item: InboxItem; info: BigIntStats };

export type ReferenceInbox = {
  list(): Promise<InboxItem[]>;
  read(id: string): Promise<{ bytes: Uint8Array; name: string }>;
  close(): void;
};

export async function openReferenceInbox(
  directory: string,
  maxBytes = DEFAULT_REFERENCE_ASSET_BYTES,
): Promise<ReferenceInbox> {
  checkReferenceByteLimit(maxBytes);
  const requested = localReferencePath(directory);
  await mkdir(requested, { recursive: true });
  const root = await canonicalReferenceDirectory(requested);
  const watched = await lstat(root, { bigint: true });
  if (!watched.isDirectory()) throw new Error("Expected a directory for the reference inbox");
  const secret = randomBytes(32);
  let inventory = new Map<string, StoredItem>();
  let pending: Promise<void> | undefined;
  let dirty = true;
  let closed = false;

  const watcher = watch(root, { persistent: false }, () => {
    dirty = true;
  });
  watcher.on("error", close);

  function close(): void {
    if (closed) return;
    closed = true;
    watcher.close();
    inventory.clear();
  }

  async function requireWatchedDirectory(): Promise<void> {
    if (closed) throw new Error("Reference inbox is closed");
    // A watcher can remain attached to the old directory after it moves.
    const current = await realpath(root)
      .then((path) => (path === root ? lstat(root, { bigint: true }) : undefined))
      .catch(() => undefined);
    if (!current?.isDirectory() || !sameReferenceFile(watched, current)) close();
    if (closed) throw new Error("Reference inbox is closed");
  }

  async function scan(): Promise<Map<string, StoredItem>> {
    const next = new Map<string, StoredItem>();
    let scanned = 0;
    for await (const entry of await opendir(root)) {
      if (closed || scanned++ >= MAX_INBOX_ENTRIES_SCANNED) break;
      if (!entry.isFile()) continue;
      const { name } = entry;
      const info = await withReferenceFile(join(root, name), maxBytes, async (file, stat) => {
        const prefix = await readReferenceBytes(
          file,
          Math.min(Number(stat.size), REFERENCE_MAGIC_BYTES),
        );
        return sniffReferenceMime(prefix) ? stat : undefined;
      }).catch(() => undefined);
      if (!info) continue;
      const id = createHmac("sha256", secret)
        .update(`${info.dev}:${info.ino}:${info.birthtimeNs}:${name}`)
        .digest("hex");
      next.set(id, { item: { id, name, size: Number(info.size) }, info });
      if (next.size >= MAX_INBOX_ITEMS) break;
    }
    return next;
  }

  async function refresh(): Promise<void> {
    await requireWatchedDirectory();
    if (dirty && !pending) {
      dirty = false;
      pending = scan()
        .finally(requireWatchedDirectory)
        .then((next) => {
          if (!closed) inventory = next;
        })
        .catch((error) => {
          dirty = true;
          throw error;
        })
        .finally(() => {
          pending = undefined;
        });
    }
    await pending;
    if (closed) throw new Error("Reference inbox is closed");
  }

  return {
    async list() {
      await refresh();
      return [...inventory.values()]
        .map(({ item }) => ({ ...item }))
        .sort((first, second) => first.name.localeCompare(second.name));
    },
    async read(id) {
      await refresh();
      const entry = inventory.get(id);
      if (!entry) throw new Error("Inbox item is unavailable; refresh the inbox");
      const { name } = entry.item;
      try {
        const bytes = await withReferenceFile(join(root, name), maxBytes, async (file, info) => {
          if (!sameReferenceFile(entry.info, info)) throw new Error("Inbox file was replaced");
          return readReferenceBytes(file, Number(info.size));
        });
        if (!sniffReferenceMime(bytes))
          throw new Error("Inbox file is no longer a supported image");
        return { bytes, name };
      } catch (error) {
        dirty = true;
        throw new Error("Inbox item changed or could not be read; refresh the inbox", {
          cause: error,
        });
      } finally {
        await requireWatchedDirectory();
      }
    },
    close,
  };
}
