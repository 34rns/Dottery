import * as filesystem from "node:fs/promises";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditTrail } from "@dottery/core";
import { History } from "@dottery/core/commands";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeNative, encodeNative } from "../../core/src/formats/native.js";
import { decodePng } from "../../core/src/formats/png.js";
import {
  createCel,
  createFrame,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../../core/src/model/factories.js";
import { checkOutputPaths, parseExportArgs, runCli } from "./export.js";

vi.mock("node:fs/promises", async (original) => ({
  ...(await original<typeof import("node:fs/promises")>()),
}));

const directories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

async function fixture(spriteId = "sprite") {
  const dir = await mkdtemp(join(tmpdir(), "dottery-cli-"));
  directories.push(dir);
  const input = join(dir, "input.dottery");
  const palette = createPalette({ id: "palette" });
  const project = createProject({
    id: "project",
    artBrief: { subject: "Courier carrying a lantern" },
    palettes: [palette],
    sprites: [
      createSprite({
        id: spriteId,
        width: 2,
        height: 1,
        paletteId: palette.id,
        layers: [createLayer({ id: "layer" })],
        frames: [
          createFrame({ index: 0, durationMs: 40 }),
          createFrame({ index: 1, durationMs: 70 }),
        ],
        tags: [{ name: "last", from: 1, to: 1, direction: "forward", repeat: 1 }],
        cels: [0, 1].map((frameIndex) =>
          createCel({
            layerId: "layer",
            frameIndex,
            buffer: createRgbaBuffer(
              2,
              1,
              new Uint8ClampedArray(
                frameIndex === 0 ? [255, 0, 0, 255, 0, 0, 0, 0] : [0, 255, 0, 255, 0, 0, 255, 255],
              ),
            ),
          }),
        ),
      }),
    ],
  });
  await writeFile(input, encodeNative(project));
  return { dir, input, project };
}

async function auditedFixture() {
  const { dir, input, project } = await fixture();
  const trail = new AuditTrail(project);
  const history = new History(project);
  const target = { spriteId: "sprite", layerId: "layer", frameIndex: 1 };
  for (const [revision, label, x, color] of [
    [1, "Paint lantern", 1, { r: 242, g: 165, b: 33, a: 255 }],
    [2, "Paint jacket", 0, { r: 40, g: 56, b: 84, a: 255 }],
  ] as const) {
    const patch = history.execute({
      type: "SetPixels",
      params: { target, pixels: [{ x, y: 0, color }] },
    });
    trail.append(project, patch, {
      revision,
      timestamp: new Date(Date.parse(project.createdAt) + revision * 1000).toISOString(),
      origin: "ai:cli-test",
      label,
    });
  }
  await writeFile(input, encodeNative({ ...project, audit: trail.data }));
  return { dir, input };
}

describe("export CLI", () => {
  it("converts an Aseprite source to a new native file without overwriting either file", async () => {
    const { dir } = await fixture();
    const input = join(dir, "Imported character.aseprite");
    const output = join(dir, "result.dottery");
    // One frame with a minimal header; the decoder creates an empty image layer.
    const source = Buffer.alloc(144);
    source.writeUInt32LE(source.length, 0);
    source.writeUInt16LE(0xa5e0, 4);
    source.writeUInt16LE(1, 6);
    source.writeUInt16LE(2, 8);
    source.writeUInt16LE(3, 10);
    source.writeUInt16LE(32, 12);
    source.writeUInt32LE(16, 128);
    source.writeUInt16LE(0xf1fa, 132);
    source.writeUInt16LE(175, 136);
    await writeFile(input, source);
    const args = ["import", input, "--out", output];
    await expect(runCli(args)).resolves.toContain("Imported");
    const imported = await readFile(output);
    expect(decodeNative(imported).sprites[0]).toMatchObject({
      name: "Imported character",
      width: 2,
      height: 3,
      frames: [{ index: 0, durationMs: 175 }],
    });
    await expect(runCli(args)).rejects.toThrow(/already exists/i);
    expect(await readFile(output)).toEqual(imported);
    expect(await readFile(input)).toEqual(source);
  });

  it("parses only supported, unique flags and positive integer scale", () => {
    expect(
      parseExportArgs([
        "export",
        "in.dottery",
        "--format",
        "png",
        "--scale",
        "2",
        "--tag",
        "walk",
        "--out",
        "out.png",
      ]),
    ).toEqual({ input: "in.dottery", format: "png", scale: 2, tag: "walk", out: "out.png" });
    for (const extra of [
      ["--scale", "1.5"],
      ["--scale", "0"],
      ["--scale", "2049"],
      ["--scale", "1e2"],
      ["--other", "yes"],
      ["--format", "gif"],
    ]) {
      expect(() =>
        parseExportArgs(["export", "in.dottery", "--format", "png", "--out", "out", ...extra]),
      ).toThrow();
    }
    expect(() => parseExportArgs(["export", "in.dottery", "--format", "png"])).toThrow();
    expect(() =>
      parseExportArgs(["export", "in.dottery", "--format", "jpeg", "--out", "out"]),
    ).toThrow();
    expect(() =>
      parseExportArgs(["export", "in.dottery", "--format", "png", "--out", "out", "extra"]),
    ).toThrow();
  });

  it("shows help without reading files", async () => {
    expect(await runCli(["--help"])).toContain("dottery export");
    expect(await runCli(["export", "--help"])).toContain("--format");
  });

  it("shows both audit export commands in help", async () => {
    const help = await runCli(["--help"]);
    expect(help).toContain("dottery export_making_of");
    expect(help).toContain("dottery replay");
    expect(await runCli(["export_making_of", "--help"])).toContain("<output-dir>");
    expect(await runCli(["replay", "--help"])).toContain("gif|sequence");
  });

  it("writes a portable making-of report with final art beside the Markdown", async () => {
    const { dir, input } = await fixture("../../walk:pose");
    const original = await readFile(input);
    const out = join(dir, "making of");
    await runCli(["export_making_of", input, out]);
    const files = await readdir(out);
    const reportName = files.find((name) => name.endsWith(".md"));
    if (!reportName) throw new Error("Making-of export did not write a Markdown file");
    const report = await readFile(join(out, reportName), "utf8");
    expect(report).toContain("Courier carrying a lantern");
    const images = files.filter((name) => name.endsWith(".png"));
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) expect(report).toContain(`(${image})`);
    const pixels = await Promise.all(
      images.map(async (image) => [...decodePng(await readFile(join(out, image))).data]),
    );
    expect(pixels).toContainEqual([255, 0, 0, 255, 0, 0, 0, 0]);
    expect((await readdir(dir)).sort()).toEqual(["input.dottery", "making of"]);
    expect(await readFile(input)).toEqual(original);
  });

  it("preflights all making-of paths before writing a sibling asset", async () => {
    const { dir, input } = await fixture();
    const first = join(dir, "first");
    await runCli(["export_making_of", input, first]);
    const image = (await readdir(first)).find((name) => name.endsWith(".png"));
    if (!image) throw new Error("Making-of export did not write a PNG file");
    const out = join(dir, "occupied");
    await mkdir(out);
    const occupied = join(out, image);
    await writeFile(occupied, "existing output");
    await expect(runCli(["export_making_of", input, out])).rejects.toThrow(/already exists/i);
    expect(await readdir(out)).toEqual([image]);
    expect(await readFile(occupied, "utf8")).toBe("existing output");
  });

  it("tells the user how to get a replay when the native file has no audit", async () => {
    const { dir, input } = await fixture();
    const out = join(dir, "missing-audit");
    await expect(runCli(["replay", input, "--format", "sequence", "--out", out])).rejects.toThrow(
      /no.*audit.*(?:AI.*save|save.*AI)/i,
    );
    expect(await readdir(dir)).toEqual(["input.dottery"]);
  });

  it("exports an audited native file as a PNG replay for the selected frame", async () => {
    const { dir, input } = await auditedFixture();
    const original = await readFile(input);
    const out = join(dir, "replay");
    await runCli([
      "replay",
      input,
      "--format",
      "sequence",
      "--out",
      out,
      "--sprite",
      "sprite",
      "--frame",
      "1",
    ]);
    const frames = (await readdir(out)).filter((file) => file.endsWith(".png")).sort();
    const pixels = await Promise.all(
      frames.map(async (file) => [...decodePng(await readFile(join(out, file))).data]),
    );
    expect(pixels).toContainEqual([0, 255, 0, 255, 242, 165, 33, 255]);
    expect(pixels.at(-1)).toEqual([40, 56, 84, 255, 242, 165, 33, 255]);
    expect(await readFile(input)).toEqual(original);
  });

  it("writes an animated GIF replay with the requested speed", async () => {
    const { dir, input } = await auditedFixture();
    const control = Buffer.of(0x21, 0xf9, 0x04);
    const durations: number[] = [];
    for (const speed of [1, 2]) {
      const out = join(dir, `gif-${speed}`);
      await runCli([
        "replay",
        input,
        "--format",
        "gif",
        "--out",
        out,
        "--frame",
        "1",
        "--speed",
        String(speed),
      ]);
      const [file] = await readdir(out);
      if (!file?.endsWith(".gif")) throw new Error("Replay did not write a GIF file");
      const gif = await readFile(join(out, file));
      expect(gif.subarray(0, 6).toString()).toBe("GIF89a");
      expect([gif.readUInt16LE(6), gif.readUInt16LE(8), gif.at(-1)]).toEqual([2, 1, 0x3b]);
      const firstFrame = gif.indexOf(control);
      expect(firstFrame).toBeGreaterThan(12);
      expect(gif.indexOf(control, firstFrame + 8)).toBeGreaterThan(firstFrame);
      durations.push(gif.readUInt16LE(firstFrame + 4));
    }
    const [normal, fast] = durations;
    expect(fast).toBeLessThan(normal ?? 0);
  });

  it.each([
    [["--format", "png", "--out", "out"], /--format.*gif.*sequence/],
    [["--format", "gif"], /--out is required/],
    [["--format", "gif", "--out", "out", "--frame", "0.5"], /--frame.*integer/],
    [["--format", "gif", "--out", "out", "--speed", "0"], /--speed.*positive/],
    [["--format", "gif", "--out", "out", "--out", "other"], /Duplicate flag/],
  ])("rejects invalid replay arguments before opening the input: %j", async (flags, error) => {
    await expect(runCli(["replay", "unopened.dottery", ...flags])).rejects.toThrow(error);
  });

  it("renders a zero-based frame and keeps original bytes", async () => {
    const { dir, input } = await fixture();
    const original = await readFile(input);
    const out = join(dir, "frame.png");
    await runCli(["render", input, "--frame", "1", "--out", out]);
    expect([...decodePng(await readFile(out)).data]).toEqual([0, 255, 0, 255, 0, 0, 255, 255]);
    expect(await readFile(input)).toEqual(original);
    await expect(
      runCli(["render", input, "--frame", "1", "--tag", "last", "--out", out]),
    ).rejects.toThrow(/frame.*tag/i);
  });

  it("sheet and gif aliases share the established export codecs", async () => {
    const { dir, input } = await fixture();
    const sheet = join(dir, "sheet.png");
    const gif = join(dir, "motion.gif");
    await runCli(["sheet", input, "--out", sheet]);
    await runCli(["gif", input, "--out", gif]);
    expect(decodePng(await readFile(sheet))).toMatchObject({ width: 4, height: 1 });
    expect(JSON.parse(await readFile(join(dir, "sheet.json"), "utf8")).frames).toHaveLength(2);
    expect((await readFile(gif)).subarray(0, 6).toString()).toBe("GIF89a");
  });

  it("rejects a planned file that is also a parent of another output", async () => {
    const { dir } = await fixture();
    const parent = join(dir, "new-output");
    const data = new Uint8Array([1]);
    await expect(
      checkOutputPaths([
        { path: join(parent, "nested", "art.png"), data },
        { path: parent, data },
      ]),
    ).rejects.toThrow(/output.*parent/i);
    expect(await readdir(dir)).toEqual(["input.dottery"]);
  });

  it("exports the requested tag with exact integer scaling", async () => {
    const { dir, input } = await fixture();
    const out = join(dir, "scaled.png");
    await runCli([
      "export",
      input,
      "--format",
      "png",
      "--tag",
      "last",
      "--scale",
      "2",
      "--out",
      out,
    ]);
    const image = decodePng(await readFile(out));
    expect([image.width, image.height]).toEqual([4, 2]);
    expect([...image.data.slice(0, 16)]).toEqual([
      0, 255, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255,
    ]);
  });

  it("exports a deterministic PNG sequence and sheet with neighboring metadata", async () => {
    const { dir, input } = await fixture();
    const sequence = join(dir, "sequence");
    await runCli(["export", input, "--format", "png", "--out", sequence]);
    expect((await readdir(sequence)).sort()).toEqual(["frame-0000.png", "frame-0001.png"]);
    const out = join(dir, "atlas.png");
    await runCli(["export", input, "--format", "sheet", "--out", out]);
    const metadata = JSON.parse(await readFile(join(dir, "atlas.json"), "utf8"));
    expect(metadata.meta.image).toBe("atlas.png");
    expect(metadata.frames.map((frame: { duration: number }) => frame.duration)).toEqual([40, 70]);
    expect(decodePng(await readFile(out)).width).toBe(4);
  });

  it("writes GIF and APNG through the same real project path", async () => {
    const { dir, input } = await fixture();
    for (const format of ["gif", "apng"]) {
      const out = join(dir, `animated.${format}`);
      await runCli(["export", input, "--format", format, "--out", out]);
      const bytes = await readFile(out);
      expect(bytes.length).toBeGreaterThan(40);
      expect(
        format === "gif" ? bytes.subarray(0, 6).toString() : bytes.subarray(1, 4).toString(),
      ).toBe(format === "gif" ? "GIF89a" : "PNG");
    }
  });

  it("rejects bad inputs, unknown tags and conflicts before changing files", async () => {
    const { dir, input } = await fixture();
    const original = await readFile(input);
    const args = ["export", input, "--format", "sheet", "--out", join(dir, "atlas.png")];
    await writeFile(join(dir, "atlas.json"), "preserve");
    await expect(runCli(args)).rejects.toThrow();
    expect((await readdir(dir)).sort()).toEqual(["atlas.json", "input.dottery"]);
    expect(await readFile(join(dir, "atlas.json"), "utf8")).toBe("preserve");
    await expect(
      runCli([
        "export",
        input,
        "--format",
        "png",
        "--tag",
        "missing",
        "--out",
        join(dir, "missing.png"),
      ]),
    ).rejects.toThrow();
    await expect(runCli(["export", input, "--format", "gif", "--out", input])).rejects.toThrow();
    expect(await readFile(input)).toEqual(original);
    await writeFile(join(dir, "bad.dottery"), "invalid");
    await expect(
      runCli([
        "export",
        join(dir, "bad.dottery"),
        "--format",
        "png",
        "--out",
        join(dir, "bad.png"),
      ]),
    ).rejects.toThrow();
    expect((await readdir(dir)).sort()).toEqual(["atlas.json", "bad.dottery", "input.dottery"]);
  });

  it("rejects empty projects and colliding sheet paths without creating outputs", async () => {
    const { dir, input } = await fixture();
    await expect(
      runCli(["export", input, "--format", "sheet", "--out", join(dir, "same.json")]),
    ).rejects.toThrow();
    expect(await readdir(dir)).toEqual(["input.dottery"]);
    const empty = join(dir, "empty.dottery");
    await writeFile(empty, encodeNative(createProject({ id: "empty", palettes: [], sprites: [] })));
    await expect(
      runCli(["export", empty, "--format", "png", "--out", join(dir, "empty.png")]),
    ).rejects.toThrow();
    expect((await readdir(dir)).sort()).toEqual(["empty.dottery", "input.dottery"]);
  });

  it("removes partial and earlier outputs after a second-file write failure", async () => {
    const { dir, input } = await fixture();
    const original = await readFile(input);
    const out = join(dir, "atlas.png");
    const metadata = join(dir, "atlas.json");
    const realOpen = filesystem.open;
    let injected = false;
    vi.spyOn(filesystem, "open").mockImplementation(async (path, flags, mode) => {
      const file = await realOpen(path, flags, mode);
      if (path === metadata && flags === "wx") {
        vi.spyOn(file, "writeFile").mockImplementationOnce(async () => {
          await file.write(new Uint8Array([123]));
          injected = true;
          throw new Error("Injected second-file write failure");
        });
      }
      return file;
    });
    await expect(runCli(["export", input, "--format", "sheet", "--out", out])).rejects.toThrow(
      "Injected second-file write failure",
    );
    expect(injected).toBe(true);
    expect(await readdir(dir)).toEqual(["input.dottery"]);
    expect(await readFile(input)).toEqual(original);
  });

  it("preserves a racing destination and removes only outputs it created", async () => {
    const { dir, input } = await fixture();
    const original = await readFile(input);
    const out = join(dir, "atlas.png");
    const metadata = join(dir, "atlas.json");
    const realOpen = filesystem.open;
    let injected = false;
    vi.spyOn(filesystem, "open").mockImplementation(async (path, flags, mode) => {
      if (path === metadata && flags === "wx") {
        await writeFile(metadata, "competing file", { flag: "wx" });
        injected = true;
      }
      return realOpen(path, flags, mode);
    });
    await expect(
      runCli(["export", input, "--format", "sheet", "--out", out]),
    ).rejects.toMatchObject({ code: "EEXIST" });
    expect(injected).toBe(true);
    expect((await readdir(dir)).sort()).toEqual(["atlas.json", "input.dottery"]);
    expect(await readFile(metadata, "utf8")).toBe("competing file");
    expect(await readFile(input)).toEqual(original);
  });
});
