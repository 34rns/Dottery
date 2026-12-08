import { mkdir, mkdtemp, open, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_REFERENCE_ASSET_BYTES } from "@dottery/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { readAllowedReference } from "./reference-files.js";

vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return { ...fs, realpath: vi.fn(fs.realpath) };
});

let directory: string;
let allowed: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "dottery-reference-paths-"));
  allowed = join(directory, "allowed");
  await mkdir(allowed);
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

test("allowed nested files return the file name and exact byte contents", async () => {
  const nested = join(allowed, "nested");
  await mkdir(nested);
  const path = join(nested, "art.png");
  await writeFile(path, Uint8Array.of(0, 129, 255));
  const result = await readAllowedReference(path, [join(directory, "missing"), allowed], 3);
  expect(result.name).toBe("art.png");
  expect([...result.bytes]).toEqual([0, 129, 255]);
});

test("a sibling with the same path prefix is outside the allowlist", async () => {
  const sibling = join(directory, "allowed-other");
  await mkdir(sibling);
  const path = join(sibling, "art.png");
  await writeFile(path, "elsewhere");
  await expect(readAllowedReference(path, [allowed])).rejects.toThrow(/allowed folders/i);
});

test.runIf(process.platform === "win32")(
  "Windows accepts a different input spelling when canonical casing agrees",
  async (context) => {
    const path = join(allowed, "art.png");
    await writeFile(path, Uint8Array.of(12));
    const spelledDifferently = join(directory, "ALLOWED", "ART.PNG");
    if (!(await realpath(spelledDifferently).catch(() => undefined)))
      context.skip("Temporary filesystem requires exact input casing");
    const result = await readAllowedReference(spelledDifferently, [allowed]);
    expect([...result.bytes]).toEqual([12]);
  },
);

test.runIf(process.platform === "win32")(
  "Windows does not equate canonical directory names that differ by case",
  async () => {
    const path = join(allowed, "art.png");
    await writeFile(path, Uint8Array.of(12));
    const canonicalRoot = await realpath(allowed);
    // Model distinct canonical ancestor spellings on a case-sensitive volume.
    vi.mocked(realpath)
      .mockResolvedValueOnce(canonicalRoot)
      .mockResolvedValueOnce(join(dirname(canonicalRoot), "ALLOWED", "art.png"));
    await expect(readAllowedReference(path, [allowed])).rejects.toThrow(/allowed folders/i);
  },
);

test("a directory link under the allowlist cannot expose an outside file", async () => {
  const outside = join(directory, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "art.png"), "elsewhere");
  await symlink(outside, join(allowed, "link"), "junction");
  await expect(readAllowedReference(join(allowed, "link", "art.png"), [allowed])).rejects.toThrow(
    /allowed folders/i,
  );
});

test("an explicitly allowed root alias resolves to its local directory", async () => {
  const alias = join(directory, "alias");
  await symlink(allowed, alias, "junction");
  await writeFile(join(allowed, "art.png"), Uint8Array.of(12));
  const result = await readAllowedReference(join(alias, "art.png"), [alias]);
  expect([...result.bytes]).toEqual([12]);
});

test("directories and empty files cannot be reference contents", async () => {
  const folder = join(allowed, "folder.png");
  const empty = join(allowed, "empty.png");
  await mkdir(folder);
  await writeFile(empty, "");
  await expect(readAllowedReference(folder, [allowed])).rejects.toThrow(/regular .*file/i);
  await expect(readAllowedReference(empty, [allowed])).rejects.toThrow(/nonempty/i);
});

test("both the default and a smaller configured byte limit bound the file read", async () => {
  const path = join(allowed, "large.png");
  const file = await open(path, "w");
  try {
    await file.truncate(DEFAULT_REFERENCE_ASSET_BYTES + 1);
    await expect(readAllowedReference(path, [allowed])).rejects.toThrow(/byte limit/i);
    await file.truncate(4);
    await expect(readAllowedReference(path, [allowed], 3)).rejects.toThrow(/byte limit/i);
  } finally {
    await file.close();
  }
});
