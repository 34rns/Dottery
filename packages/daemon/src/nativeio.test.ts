import { link, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProject } from "@dottery/core";
import { afterEach, expect, test, vi } from "vitest";
import { writeNativeProject } from "./nativeio.js";

vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return { ...fs, link: vi.fn(fs.link) };
});

let directory: string;
afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

test("a racing migration writer wins without losing its file or leaving partial output", async () => {
  directory = await mkdtemp(join(tmpdir(), "dottery-migration-"));
  const path = join(directory, "racing.dottery");
  const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  vi.mocked(link).mockImplementationOnce(async (source, destination) => {
    await writeFile(destination, "competing writer", { flag: "wx" });
    await fs.link(source, destination);
  });
  await expect(writeNativeProject(path, createProject(), false)).rejects.toMatchObject({
    statusCode: 409,
  });
  expect(await readFile(path, "utf8")).toBe("competing writer");
  expect(await readdir(directory)).toEqual(["racing.dottery"]);
});

test("migration on a filesystem without hard links offers explicit Save As", async () => {
  directory = await mkdtemp(join(tmpdir(), "dottery-migration-"));
  const path = join(directory, "migrate.dottery");
  vi.mocked(link).mockRejectedValueOnce(
    Object.assign(new Error("Operation not supported"), { code: "ENOTSUP" }),
  );
  await expect(writeNativeProject(path, createProject(), false)).rejects.toThrow(
    /explicit Save As/,
  );
  expect(await readdir(directory)).toEqual([]);
  await expect(writeNativeProject(path, createProject())).resolves.toBeUndefined();
});
