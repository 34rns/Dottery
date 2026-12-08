import { randomBytes } from "node:crypto";
import { access, open, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import type { Project } from "@dottery/core";
import { decodeNative, encodeNative } from "@dottery/core/formats";
import { MAX_NATIVE_BYTES } from "./config.js";

export async function readNativeProject(path: string): Promise<Project> {
  const file = await open(path, "r");
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > MAX_NATIVE_BYTES)
      throw new Error("Expected native file up to 128 MiB");
    const bytes = Buffer.alloc(info.size + 1);
    let read = 0;
    while (read < bytes.length) {
      const { bytesRead } = await file.read(bytes, read, bytes.length - read, read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    if (read !== info.size) throw new Error("Native file changed while opening");
    return decodeNative(new Uint8Array(bytes.subarray(0, read)));
  } finally {
    await file.close();
  }
}

export async function writeNativeProject(path: string, project: Project): Promise<void> {
  const bytes = encodeNative(project);
  if (bytes.byteLength > MAX_NATIVE_BYTES) throw new Error("Native file exceeds 128 MiB");
  await access(dirname(path));
  const temporary = `${path}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    const file = await open(temporary, "wx", 0o600);
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}
