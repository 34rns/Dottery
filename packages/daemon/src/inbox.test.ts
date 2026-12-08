import { mkdir, mkdtemp, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodePng } from "@dottery/core/formats";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { openReferenceInbox } from "./inbox.js";
import { withReferenceFile } from "./reference-files.js";

vi.mock("./reference-files.js", async (original) => {
  const files = await original<typeof import("./reference-files.js")>();
  return { ...files, withReferenceFile: vi.fn(files.withReferenceFile) };
});

const png = encodePng({ width: 1, height: 1, data: new Uint8ClampedArray([8, 4, 2, 255]) });

describe("reference inbox", () => {
  let directory: string;
  let inboxPath: string;
  let inbox: Awaited<ReturnType<typeof openReferenceInbox>> | undefined;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "dottery-reference-inbox-"));
    inboxPath = join(directory, "inbox");
  });

  afterEach(async () => {
    inbox?.close();
    inbox = undefined;
    await rm(directory, { recursive: true, force: true });
  });

  test("inventory sniffs image bytes and excludes directories and over-limit files", async () => {
    await mkdir(inboxPath);
    await Promise.all([
      writeFile(join(inboxPath, "reference.data"), png),
      writeFile(join(inboxPath, "plain.png"), "not an image"),
      writeFile(join(inboxPath, "oversize.png"), Buffer.concat([png, Buffer.of(0)])),
      mkdir(join(inboxPath, "folder.png")),
      symlink(directory, join(inboxPath, "outside.png"), "junction"),
    ]);
    const current = await openReferenceInbox(inboxPath, png.length);
    inbox = current;
    const entries = await current.list();
    expect(entries).toEqual([{ id: expect.any(String), name: "reference.data", size: png.length }]);
    expect(entries[0]?.id).not.toContain("reference");
    expect(await current.list()).toEqual(entries);
  });

  test("watch refresh tracks additions and removals while retaining unchanged IDs", async () => {
    const current = await openReferenceInbox(inboxPath);
    inbox = current;
    expect(await current.list()).toEqual([]);
    await writeFile(join(inboxPath, "a.png"), png);
    await expect
      .poll(async () => (await current.list()).map(({ name }) => name))
      .toEqual(["a.png"]);
    const [first] = await current.list();
    if (!first) throw new Error("Inbox did not list the fixture");
    await writeFile(join(inboxPath, "b.png"), png);
    await expect
      .poll(async () => (await current.list()).map(({ name }) => name))
      .toEqual(["a.png", "b.png"]);
    expect((await current.list())[0]?.id).toBe(first.id);
    const result = await current.read(first.id);
    expect(result.name).toBe("a.png");
    expect(new Uint8Array(result.bytes)).toEqual(png);
    expect(await readdir(inboxPath)).toEqual(["a.png", "b.png"]);
    await rename(join(inboxPath, "a.png"), join(directory, "moved.png"));
    await expect
      .poll(async () => (await current.list()).map(({ name }) => name))
      .toEqual(["b.png"]);
    await expect(current.read(first.id)).rejects.toThrow(/item/i);
  });

  test("replacing a name expires its previous ID", async () => {
    await mkdir(inboxPath);
    const path = join(inboxPath, "art.png");
    await writeFile(path, png);
    const current = await openReferenceInbox(inboxPath);
    inbox = current;
    const [first] = await current.list();
    if (!first) throw new Error("Inbox did not list the fixture");
    const replacement = join(directory, "replacement.png");
    await writeFile(replacement, png);
    await rename(path, join(directory, "original.png"));
    await rename(replacement, path);
    await expect(current.read(first.id)).rejects.toThrow(/item|changed/i);
    await expect.poll(async () => (await current.list())[0]?.id).not.toBe(first.id);
    expect(await current.list()).toHaveLength(1);
  });

  test("closing the watcher is idempotent and disables inbox operations", async () => {
    const current = await openReferenceInbox(inboxPath);
    inbox = current;
    current.close();
    current.close();
    await expect(current.list()).rejects.toThrow(/closed/i);
    await expect(current.read("../unknown.png")).rejects.toThrow(/closed/i);
  });

  test("replacing the watched directory does not leave a stale inbox running", async () => {
    const current = await openReferenceInbox(inboxPath);
    inbox = current;
    expect(await current.list()).toEqual([]);
    await rename(inboxPath, join(directory, "moved-inbox"));
    await mkdir(inboxPath);
    await expect(current.list()).rejects.toThrow(/closed/i);
  });

  test.each(["list", "read"] as const)(
    "moving the watched directory during %s closes the inbox before returning data",
    async (operation) => {
      await mkdir(inboxPath);
      await writeFile(join(inboxPath, "art.png"), png);
      const current = await openReferenceInbox(inboxPath);
      inbox = current;
      const id = operation === "read" ? (await current.list())[0]?.id : undefined;
      if (operation === "read" && !id) throw new Error("Inbox did not list the fixture");
      const actual =
        await vi.importActual<typeof import("./reference-files.js")>("./reference-files.js");
      vi.mocked(withReferenceFile).mockImplementationOnce(async (path, limit, read) => {
        const result = await actual.withReferenceFile(path, limit, read);
        await rename(inboxPath, join(directory, "moved-inbox"));
        await mkdir(inboxPath);
        return result;
      });
      await expect(id ? current.read(id) : current.list()).rejects.toThrow(/closed/i);
      await expect(current.list()).rejects.toThrow(/closed/i);
    },
  );

  test("the inventory never returns more than 128 items", async () => {
    await mkdir(inboxPath);
    await Promise.all(
      Array.from({ length: 129 }, (_, index) => writeFile(join(inboxPath, `${index}.png`), png)),
    );
    const current = await openReferenceInbox(inboxPath);
    inbox = current;
    const entries = await current.list();
    expect(entries).toHaveLength(128);
    expect(new Set(entries.map(({ id }) => id)).size).toBe(128);
  });
});
