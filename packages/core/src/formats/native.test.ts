/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures establish the referenced model and ZIP records. */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  createCel,
  createFrame,
  createIndexedBuffer,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import { serializeProject } from "../model/serialization.js";
import { decodeNative, encodeNative } from "./native.js";
import { decodePng, encodePng } from "./png.js";
import { crc32 } from "./png-container.js";

function project() {
  const owner = createCel({
    layerId: "rgba-layer",
    frameIndex: 1,
    x: -3,
    y: 2,
    buffer: createRgbaBuffer(2, 1, new Uint8ClampedArray([12, 23, 34, 0, 255, 128, 1, 127])),
  });
  return createProject({
    id: "project",
    name: "Project α",
    createdAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:01.000Z",
    palettes: [
      createPalette({
        id: "palette",
        name: "Duplicate colors",
        colors: [
          { r: 1, g: 2, b: 3, a: 0 },
          { r: 9, g: 8, b: 7, a: 255, name: "First" },
          { r: 9, g: 8, b: 7, a: 255, name: "Second" },
        ],
      }),
    ],
    sprites: [
      createSprite({
        id: "rgba",
        name: "RGBA",
        width: 3,
        height: 2,
        paletteId: "palette",
        layers: [
          createLayer({
            id: "rgba-layer",
            visible: false,
            locked: true,
            opacity: 123,
            blendMode: "multiply",
          }),
        ],
        frames: [
          createFrame({ index: 0, durationMs: 37 }),
          createFrame({ index: 1, durationMs: 981 }),
        ],
        cels: [
          createLinkedCel(owner, { layerId: "rgba-layer", frameIndex: 0, x: 5, y: -8 }),
          owner,
        ],
        tags: [{ name: "Loop", from: 0, to: 1, direction: "pingpong", repeat: 3 }],
        pixelAspect: { x: 2, y: 1 },
        gridSettings: { w: 2, h: 1, offsetX: -1, offsetY: 4 },
      }),
      createSprite({
        id: "indexed",
        name: "Indexed",
        width: 3,
        height: 1,
        colorMode: "indexed",
        paletteId: "palette",
        layers: [createLayer({ id: "indexed-layer" })],
        cels: [
          createCel({
            layerId: "indexed-layer",
            frameIndex: 0,
            buffer: createIndexedBuffer(3, 1, new Uint8Array([2, 0, 1])),
          }),
        ],
      }),
    ],
  });
}

const zip = (files: Record<string, Uint8Array>, level: 0 | 6 = 6) =>
  zipSync(files, { level, mtime: new Date(1980, 0, 1) });
const hash = (text: string) => crc32(strToU8(text));

describe("native project container", () => {
  it("round-trips exact metadata/hidden RGBA/indices/link identity in a stable archive", () => {
    const source = project();
    const before = serializeProject(source);
    const encoded = encodeNative(source);
    expect(encodeNative(source)).toEqual(encoded);
    const decoded = decodeNative(encoded);
    expect(hash(serializeProject(decoded))).toBe(hash(before));
    expect(serializeProject(decoded)).toBe(before);
    expect(serializeProject(source)).toBe(before);
    expect(decoded.sprites[0]!.cels[0]!.buffer).toBe(decoded.sprites[0]!.cels[1]!.buffer);
    expect([...decoded.sprites[1]!.cels[0]!.buffer.data]).toEqual([2, 0, 1]);
    decoded.sprites[0]!.cels[1]!.buffer.data.fill(0);
    expect([...source.sprites[0]!.cels[1]!.buffer.data]).toEqual([12, 23, 34, 0, 255, 128, 1, 127]);
    const files = unzipSync(encoded);
    expect(Object.keys(files)).toEqual(["project.json", "cels/0.png", "cels/1.png", "cels/2.png"]);
    expect(strFromU8(files["project.json"]!)).not.toContain("base64");
    expect([...decodePng(files["cels/2.png"]!).data]).toEqual([
      2, 2, 2, 255, 0, 0, 0, 255, 1, 1, 1, 255,
    ]);
  });

  it("has an explicit bounded older-version migration hook and rejects future manifests", () => {
    const files = unzipSync(encodeNative(project()));
    const manifest = JSON.parse(strFromU8(files["project.json"]!));
    manifest.version = 0;
    manifest.project.schemaVersion = 1;
    files["project.json"] = strToU8(JSON.stringify(manifest));
    const bytes = zip(files);
    expect(() => decodeNative(bytes)).toThrow(/version|migration/);
    expect(
      serializeProject(
        decodeNative(bytes, {
          migrate: (old, version) => {
            expect(version).toBe(0);
            return { ...(old as object), version: 1 };
          },
        }),
      ),
    ).toBe(serializeProject(project()));
    expect(() =>
      decodeNative(bytes, { migrate: () => ({ format: "dottery", version: 0 }) }),
    ).toThrow();
    manifest.version = 3;
    files["project.json"] = strToU8(JSON.stringify(manifest));
    expect(() =>
      decodeNative(zip(files), {
        migrate: () => {
          throw new Error("must not run");
        },
      }),
    ).toThrow(/future|version/);
    expect(() => decodeNative(bytes, { unknown: true } as never)).toThrow();
  });

  it("automatically migrates v1 ZIPs with exact RGBA, indexed and linked cels", () => {
    const source = project();
    const files = unzipSync(encodeNative(source));
    const manifest = JSON.parse(strFromU8(files["project.json"]!));
    manifest.version = 1;
    manifest.project.schemaVersion = 1;
    const legacy = zip({ ...files, "project.json": strToU8(JSON.stringify(manifest)) });
    const restored = decodeNative(legacy, {
      migrate: () => {
        throw new Error("v1 migration must be automatic");
      },
    });
    expect(restored.schemaVersion).toBe(2);
    expect(serializeProject(restored)).toBe(serializeProject(source));
    expect(restored.sprites[0]!.cels[0]!.buffer).toBe(restored.sprites[0]!.cels[1]!.buffer);
  });

  it("rejects unsafe, duplicate and unexpected archive names", () => {
    const files = unzipSync(encodeNative(project()));
    for (const name of ["../x", "/x", "C:/x", "cels\\0.png", "extra.txt"])
      expect(() => decodeNative(zip({ ...files, [name]: new Uint8Array() }))).toThrow();
    const stored = zip(files, 0);
    // Replace both cels/1.png names with cels/0.png without changing their length.
    const duplicate = stored.slice();
    const needle = strToU8("cels/1.png");
    for (let i = 0; i <= duplicate.length - needle.length; i++)
      if (needle.every((byte, j) => duplicate[i + j] === byte)) duplicate[i + 5] = 48;
    expect(() => decodeNative(duplicate)).toThrow(/duplicate/i);
  });

  it("checks local/central methods, CRCs, sizes, flags and complete archive boundaries", () => {
    const stored = zip(unzipSync(encodeNative(project())), 0);
    const mutate = (change: (view: DataView, bytes: Uint8Array) => void) => {
      const bytes = stored.slice();
      change(new DataView(bytes.buffer), bytes);
      expect(() => decodeNative(bytes)).toThrow();
    };
    mutate((view) => view.setUint16(8, 99, true));
    mutate((view) => view.setUint16(6, 1, true));
    mutate((view) => view.setUint32(14, 123, true));
    mutate((view) => view.setUint32(18, 1, true));
    mutate((_view, bytes) => {
      bytes[30] = 0;
    });
    expect(() => decodeNative(stored.subarray(0, -1))).toThrow();
    const trailing = new Uint8Array(stored.length + 1);
    trailing.set(stored);
    expect(() => decodeNative(trailing)).toThrow();
  });

  it("detects small declared-size inflation bombs and truncated deflate", () => {
    const bytes = zip({ "project.json": new Uint8Array(100000).fill(32) });
    const view = new DataView(bytes.buffer);
    view.setUint32(22, 16, true);
    const central = view.getUint32(bytes.length - 6, true);
    view.setUint32(central + 24, 16, true);
    expect(() => decodeNative(bytes)).toThrow(/Inflat|size/);
  });

  it("validates index-plane representation and linked asset agreement before returning", () => {
    const files = unzipSync(encodeNative(project()));
    files["cels/0.png"] = new Uint8Array(
      encodePng({ width: 2, height: 1, data: new Uint8ClampedArray([1, 2, 3, 4, 5, 6, 7, 8]) }),
    );
    expect(() => decodeNative(zip(files))).toThrow(/link|owner/i);
    const indexed = unzipSync(encodeNative(project()));
    indexed["cels/2.png"] = new Uint8Array(
      encodePng({
        width: 3,
        height: 1,
        data: new Uint8ClampedArray([2, 2, 3, 255, 0, 0, 0, 255, 1, 1, 1, 255]),
      }),
    );
    expect(() => decodeNative(zip(indexed))).toThrow(/index-plane/i);
  });

  it("rejects manifest size overflow and missing assets", () => {
    expect(() =>
      decodeNative(zip({ "project.json": new Uint8Array(4 * 1024 * 1024 + 1) })),
    ).toThrow();
    const files = unzipSync(encodeNative(project()));
    delete files["cels/1.png"];
    expect(() => decodeNative(zip(files))).toThrow();
  });

  it("permits exactly 4096 cels plus the manifest and rejects one extra cel", () => {
    const files = unzipSync(encodeNative(project()));
    const manifest = JSON.parse(strFromU8(files["project.json"]!));
    const sprite = manifest.project.sprites[0];
    const cel = sprite.cels[1];
    delete cel.linkedTo;
    manifest.project.sprites = [sprite];
    sprite.tags = [];
    sprite.frames = Array.from({ length: 4096 }, (_, index) => ({ index, durationMs: 100 }));
    sprite.cels = Array.from({ length: 4096 }, (_, index) => ({
      ...cel,
      frameIndex: index,
      asset: { ...cel.asset, path: `cels/${index}.png` },
    }));
    const archive: Record<string, Uint8Array> = {
      "project.json": strToU8(JSON.stringify(manifest)),
    };
    for (let index = 0; index < 4096; index++) archive[`cels/${index}.png`] = files["cels/1.png"]!;
    const bytes = zip(archive);
    expect(decodeNative(bytes).sprites[0]!.cels).toHaveLength(4096);
    sprite.frames.push({ index: 4096, durationMs: 100 });
    sprite.cels.push({ ...cel, frameIndex: 4096, asset: { ...cel.asset, path: "cels/4096.png" } });
    archive["project.json"] = strToU8(JSON.stringify(manifest));
    archive["cels/4096.png"] = files["cels/1.png"]!;
    expect(() => decodeNative(zip(archive))).toThrow();
  });

  it("rejects aggregate decoded plane overflow before PNG allocation", () => {
    const files = unzipSync(encodeNative(project()));
    const manifest = JSON.parse(strFromU8(files["project.json"]!));
    const sprite = manifest.project.sprites[0];
    const cel = sprite.cels[1];
    delete cel.linkedTo;
    manifest.project.sprites = [sprite];
    sprite.tags = [];
    sprite.frames = Array.from({ length: 5 }, (_, index) => ({ index, durationMs: 100 }));
    sprite.cels = Array.from({ length: 5 }, (_, index) => ({
      ...cel,
      frameIndex: index,
      asset: { ...cel.asset, path: `cels/${index}.png`, width: 2048, height: 2048 },
    }));
    const archive: Record<string, Uint8Array> = {
      "project.json": strToU8(JSON.stringify(manifest)),
    };
    for (let index = 0; index < 5; index++) archive[`cels/${index}.png`] = files["cels/1.png"]!;
    expect(() => decodeNative(zip(archive))).toThrow(/planes/);
  });

  it("rejects ZIP64 extras, symlinks and inconsistent local names", () => {
    const bytes = zip(unzipSync(encodeNative(project())), 0);
    const mutate = (change: (view: DataView, central: number) => void) => {
      const bad = bytes.slice();
      const view = new DataView(bad.buffer);
      const central = view.getUint32(bad.length - 6, true);
      change(view, central);
      expect(() => decodeNative(bad)).toThrow();
    };
    mutate((view, central) => view.setUint32(central + 38, 0xa1ff0000, true));
    mutate((view, central) => view.setUint32(central + 20, 0xffffffff, true));
    mutate((view, central) => view.setUint16(central + 6, 45, true));
    mutate((view) => view.setUint16(26, 0, true));
    const withExtra = zipSync(
      { "project.json": [filesForEmpty(), { extra: { 1: new Uint8Array(8) } }] },
      { mtime: new Date(1980, 0, 1) },
    );
    expect(() => decodeNative(withExtra)).toThrow(/ZIP64/);
  });

  it("checks actual CRC and actual size after matching forged ZIP headers", () => {
    const stored = zip(unzipSync(encodeNative(project())), 0);
    const badCrc = stored.slice();
    const view = new DataView(badCrc.buffer);
    const central = view.getUint32(badCrc.length - 6, true);
    view.setUint32(14, 123, true);
    view.setUint32(central + 16, 123, true);
    expect(() => decodeNative(badCrc)).toThrow(/CRC/);

    const sizeMismatch = stored.slice();
    const mismatchView = new DataView(sizeMismatch.buffer);
    mismatchView.setUint32(22, 16, true);
    mismatchView.setUint32(central + 24, 16, true);
    expect(() => decodeNative(sizeMismatch)).toThrow(/size/);
  });

  it("round-trips empty projects and IDs that cannot safely appear in filenames", () => {
    const source = project();
    source.id = "../../name\\with/slashes";
    expect(serializeProject(decodeNative(encodeNative(source)))).toBe(serializeProject(source));
    const empty = createProject({ id: "empty", createdAt: "2026-12-07T00:00:00.000Z" });
    expect(serializeProject(decodeNative(encodeNative(empty)))).toBe(serializeProject(empty));
  });

  it("rejects oversized migration output and malformed UTF-8 before model validation", () => {
    const files = unzipSync(encodeNative(project()));
    const manifest = JSON.parse(strFromU8(files["project.json"]!));
    manifest.version = 0;
    files["project.json"] = strToU8(JSON.stringify(manifest));
    expect(() =>
      decodeNative(zip(files), {
        migrate: () => ({ ...manifest, version: 1, extra: "x".repeat(4 * 1024 * 1024) }),
      }),
    ).toThrow(/4 MiB/);
    files["project.json"] = new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x30, 0x7d]);
    expect(() => decodeNative(zip(files))).toThrow();
  });
});

function filesForEmpty(): Uint8Array {
  return strToU8(
    JSON.stringify({
      format: "dottery",
      version: 2,
      project: createProject({ id: "empty", createdAt: "2026-12-07T00:00:00.000Z" }),
    }),
  );
}
