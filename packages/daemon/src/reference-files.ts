import { type BigIntStats, constants } from "node:fs";
import { type FileHandle, lstat, open, realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { DEFAULT_REFERENCE_ASSET_BYTES, MAX_REFERENCE_ASSET_BYTES } from "@dottery/core";

const READ_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

export function checkReferenceByteLimit(maxBytes: number): void {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_REFERENCE_ASSET_BYTES)
    throw new RangeError("Reference byte limit must be an integer between 1 byte and 64 MiB");
}

export function localReferencePath(value: string): string {
  const path = resolve(value);
  // Restrict Windows paths to local drive paths; reject UNC, device paths and alternate streams.
  if (
    !value ||
    value.includes("\0") ||
    (process.platform === "win32" &&
      (!/^[a-z]:[\\/]/i.test(path) || value.replace(/^[a-z]:[\\/]/i, "").includes(":")))
  )
    throw new Error("Reference paths must point to local files or folders");
  return path;
}

export async function canonicalReferenceDirectory(path: string): Promise<string> {
  const canonical = localReferencePath(await realpath(path));
  if (!(await stat(canonical)).isDirectory())
    throw new Error("Expected a directory for reference files");
  return canonical;
}

function couldBeWithin(root: string, path: string): boolean {
  // This prefilter only decides whether to resolve the candidate path.
  const child = relative(root, path);
  return child !== ".." && !child.startsWith(`..${sep}`) && !isAbsolute(child);
}

function containsCanonical(root: string, path: string): boolean {
  // Windows can have case-sensitive directories even though path.relative() folds case.
  return path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}

export function sameReferenceFile(first: BigIntStats, second: BigIntStats): boolean {
  return (
    first.dev === second.dev && first.ino === second.ino && first.birthtimeNs === second.birthtimeNs
  );
}

export async function withReferenceFile<T>(
  canonical: string,
  maxBytes: number,
  read: (file: FileHandle, info: BigIntStats) => Promise<T>,
): Promise<T> {
  const before = await lstat(canonical, { bigint: true });
  if (!before.isFile()) throw new Error("Expected a regular reference file");
  const file = await open(canonical, READ_FLAGS);
  try {
    const info = await file.stat({ bigint: true });
    // Confirm the opened handle still belongs to the canonical path before reading.
    const currentPath = localReferencePath(await realpath(canonical));
    const current = await lstat(canonical, { bigint: true });
    if (
      !info.isFile() ||
      !current.isFile() ||
      currentPath !== canonical ||
      !sameReferenceFile(before, info) ||
      !sameReferenceFile(info, current)
    )
      throw new Error("Reference file changed while opening");
    if (info.size === 0n) throw new Error("Expected a nonempty reference file");
    if (info.size > maxBytes)
      throw new RangeError(`Reference file exceeds the ${maxBytes}-byte limit`);

    const result = await read(file, info);
    const after = await file.stat({ bigint: true });
    if (
      after.size !== info.size ||
      after.mtimeNs !== info.mtimeNs ||
      after.ctimeNs !== info.ctimeNs
    )
      throw new Error("Reference file changed while reading");
    return result;
  } finally {
    await file.close();
  }
}

export async function readReferenceBytes(file: FileHandle, length: number): Promise<Uint8Array> {
  const bytes = new Uint8Array(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await file.read(bytes, offset, length - offset, offset);
    if (!bytesRead) throw new Error("Reference file changed while reading");
    offset += bytesRead;
  }
  return bytes;
}

export async function readAllowedReference(
  path: string,
  roots: readonly string[],
  maxBytes = DEFAULT_REFERENCE_ASSET_BYTES,
): Promise<{ bytes: Uint8Array; name: string }> {
  checkReferenceByteLimit(maxBytes);
  const requested = localReferencePath(path);
  const allowed: string[] = [];
  for (const root of roots) {
    const declared = localReferencePath(root);
    try {
      const canonical = await canonicalReferenceDirectory(declared);
      if (couldBeWithin(declared, requested) || couldBeWithin(canonical, requested))
        allowed.push(canonical);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    }
  }
  if (!allowed.length) throw new Error("Reference path is outside the allowed folders");
  const canonical = localReferencePath(await realpath(requested));
  if (!allowed.some((root) => containsCanonical(root, canonical)))
    throw new Error("Reference path resolves outside the allowed folders");
  const bytes = await withReferenceFile(canonical, maxBytes, (file, info) =>
    readReferenceBytes(file, Number(info.size)),
  );
  return { bytes, name: basename(requested) };
}
