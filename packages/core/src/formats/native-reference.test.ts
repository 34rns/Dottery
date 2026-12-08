import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { decodeBase64 } from "../model/base64.js";
import { createLayer, createPalette, createProject, createSprite } from "../model/factories.js";
import { createReferenceAsset, DEFAULT_REFERENCE_ASSET_BYTES } from "../model/reference.js";
import { decodeNative, encodeNative } from "./native.js";

const mime = "image/png" as const;
const firstId = "c764e18e52e0452bff7f084e04326af8f57205a3c1d3975af5541866029c6c94";
const secondId = "eaf21a34e62aad259c79af7d9856965fdb0487a2340d6ae9bb503c7e9d7ffe7d";
const firstBytes = decodeBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPgEpH7DwABpAE8k4sOtwAAAABJRU5ErkJggg==",
  70,
);
const secondBytes = decodeBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPgEpGrBwABJAC8SZvMjAAAAABJRU5ErkJggg==",
  70,
);
const firstPath = `references/${firstId}.bin`;
const secondPath = `references/${secondId}.bin`;

function reference(id: string, assetId: string) {
  return {
    id,
    name: "Pose reference",
    assetId,
    x: -3,
    y: 4,
    scale: 2,
    rotation: 90 as const,
    flipH: true,
    flipV: false,
    opacity: 67,
    placement: "side" as const,
    locked: true,
    visible: false,
    tintMode: "grayscale" as const,
    sourceInfo: { width: 1, height: 1, mime, hash: assetId },
  };
}

function sourceProject() {
  const palette = createPalette({ id: "palette" });
  const makeSprite = (id: string, references: ReturnType<typeof reference>[]) => ({
    ...createSprite({
      id,
      width: 1,
      height: 1,
      paletteId: palette.id,
      layers: [createLayer({ id: `${id}-layer` })],
    }),
    references,
  });
  return {
    ...createProject({ id: "project", palettes: [palette], createdAt: "2026-12-07T00:00:00.000Z" }),
    sprites: [
      makeSprite("sprite-1", [reference("ref-1", firstId), reference("ref-2", secondId)]),
      makeSprite("sprite-2", [reference("ref-3", firstId)]),
    ],
    assets: {
      [secondId]: { mime, bytes: secondBytes },
      [firstId]: { mime, bytes: firstBytes },
    },
  };
}

function manifest() {
  const source = sourceProject();
  return {
    format: "dottery",
    version: 2,
    project: { ...source, schemaVersion: 2, assets: { [firstId]: { mime }, [secondId]: { mime } } },
  };
}

const json = (value: unknown) => strToU8(JSON.stringify(value));
const zip = (files: Record<string, Uint8Array>, level: 0 | 6 = 6) => zipSync(files, { level });
const archiveFiles = () => ({
  "project.json": json(manifest()),
  [firstPath]: firstBytes,
  [secondPath]: secondBytes,
});

function entryHeaders(bytes: Uint8Array, path: string) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  let central = view.getUint32(end + 16, true);
  while (central < end) {
    const nameLength = view.getUint16(central + 28, true);
    if (strFromU8(bytes.subarray(central + 46, central + 46 + nameLength)) === path)
      return { view, central, local: view.getUint32(central + 42, true) };
    central +=
      46 + nameLength + view.getUint16(central + 30, true) + view.getUint16(central + 32, true);
  }
  throw new Error(`Missing test ZIP entry ${path}`);
}

function declareSize(bytes: Uint8Array, path: string, size: number) {
  const { view, central, local } = entryHeaders(bytes, path);
  view.setUint32(central + 24, size, true);
  view.setUint32(local + 22, size, true);
}

describe("native reference assets", () => {
  it("round-trips transforms and stores exact source bytes once per SHA in deterministic order", () => {
    const source = sourceProject();
    const archive = encodeNative(source);
    const { [firstId]: first, [secondId]: second } = source.assets;
    expect(encodeNative({ ...source, assets: { [firstId]: first, [secondId]: second } })).toEqual(
      archive,
    );
    const files = unzipSync(archive);
    expect(Object.keys(files)).toEqual(["project.json", firstPath, secondPath]);
    expect(files[firstPath]).toEqual(firstBytes);
    expect(files[secondPath]).toEqual(secondBytes);
    const text = strFromU8(files["project.json"] ?? new Uint8Array());
    expect(JSON.parse(text)).toEqual(manifest());
    expect(decodeNative(archive)).toEqual(source);
  });

  it("accepts a valid v2 manifest from the explicit v0 migration hook", () => {
    const current = manifest();
    const legacy = zip({ ...archiveFiles(), "project.json": json({ ...current, version: 0 }) });
    expect(decodeNative(legacy, { migrate: () => current })).toEqual(sourceProject());
  });

  it("rejects reference fields and binary paths in a v1 ZIP", () => {
    const { assets, ...project } = manifest().project;
    const sprites = project.sprites.map(({ references: _references, ...sprite }) => sprite);
    const legacy = { ...project, schemaVersion: 1, sprites };
    const files = (project: unknown) => ({
      "project.json": json({ format: "dottery", version: 1, project }),
    });
    expect(() => decodeNative(zip(files({ ...legacy, assets })))).toThrow(
      /Unrecognized key:.*assets/,
    );
    expect(() => decodeNative(zip(files({ ...legacy, sprites: project.sprites })))).toThrow(
      /Unrecognized key:.*references/,
    );
    expect(() => decodeNative(zip({ ...files(legacy), [firstPath]: firstBytes }))).toThrow(
      /unexpected/i,
    );
  });

  it("rejects missing, unexpected and duplicate reference file paths", () => {
    const files: Record<string, Uint8Array> = archiveFiles();
    delete files[firstPath];
    expect(() => decodeNative(zip(files))).toThrow(/missing.*reference/i);
    const extra = `references/${"0".repeat(64)}.bin`;
    expect(() => decodeNative(zip({ ...archiveFiles(), [extra]: firstBytes }))).toThrow(
      /unexpected/i,
    );
    expect(() => decodeNative(zip({ ...archiveFiles(), [`${extra}/../x`]: firstBytes }))).toThrow(
      /path/i,
    );

    const duplicate = zip(archiveFiles());
    const { central, local } = entryHeaders(duplicate, secondPath);
    duplicate.set(strToU8(firstPath), local + 30);
    duplicate.set(strToU8(firstPath), central + 46);
    expect(() => decodeNative(duplicate)).toThrow(/duplicate/i);
  });

  it("validates SHA-256 even when ZIP length and CRC match the altered bytes", () => {
    const files = archiveFiles();
    expect(() => decodeNative(zip({ ...files, [firstPath]: secondBytes }, 0))).toThrow(
      /sha-?256|hash/i,
    );
  });

  it("refuses to save source bytes that do not match the asset ID", () => {
    const source = sourceProject();
    source.assets[firstId].bytes = new Uint8Array(secondBytes);
    expect(() => encodeNative(source)).toThrow(/sha-?256|hash/i);
  });

  it("does not save an asset that a default open would reject", () => {
    const size = DEFAULT_REFERENCE_ASSET_BYTES + 1;
    const { assetId, asset } = createReferenceAsset(new Uint8Array(size), mime, size);
    const project = createProject({ assets: { [assetId]: asset } });
    expect(() => encodeNative(project)).toThrow(/reference asset.*limit/i);
    const options = { maxReferenceAssetBytes: size };
    const archive = encodeNative(project, options);
    expect(() => decodeNative(archive)).toThrow(
      /reference asset size must be between 1 and 16777216 bytes/i,
    );
    expect(decodeNative(archive, options).assets?.[assetId]?.bytes.length).toBe(size);
  });

  it.each(["missing", "mime mismatch"])(
    "preflights a %s reference record before hashing payloads",
    (kind) => {
      const source = manifest();
      const unknownId = "a".repeat(64);
      const broken =
        kind === "missing"
          ? reference("broken", unknownId)
          : {
              ...reference("broken", firstId),
              sourceInfo: { width: 1, height: 1, hash: firstId, mime: "image/jpeg" },
            };
      const sprites = source.project.sprites.map((sprite) => ({ ...sprite, references: [broken] }));
      const invalid = { ...source, project: { ...source.project, sprites } };
      expect(() =>
        decodeNative(
          zip({ ...archiveFiles(), "project.json": json(invalid), [firstPath]: secondBytes }),
        ),
      ).toThrow(/reference.*(?:record|mime)/i);
    },
  );

  it("rejects an explicit path or inline bytes in the MIME-only asset records", () => {
    const original = manifest();
    for (const forbidden of [{ path: firstPath }, { bytes: "encoded" }]) {
      const assets = { ...original.project.assets, [firstId]: { mime, ...forbidden } };
      const value = { ...original, project: { ...original.project, assets } };
      expect(() => decodeNative(zip({ ...archiveFiles(), "project.json": json(value) }))).toThrow(
        /Unrecognized key:.*(?:path|bytes)/,
      );
    }
  });

  it("rejects a non-hash asset record even when the JSON key is __proto__", () => {
    const original = manifest();
    const assets = Object.fromEntries([
      ...Object.entries(original.project.assets),
      ["__proto__", { mime }],
    ]);
    const value = { ...original, project: { ...original.project, assets } };
    expect(() => decodeNative(zip({ ...archiveFiles(), "project.json": json(value) }))).toThrow(
      /reference asset ID/i,
    );
  });

  it("enforces the configured per-file limit and rejects an invalid option", () => {
    const archive = zip(archiveFiles());
    expect(() => decodeNative(archive, { maxReferenceAssetBytes: 69 })).toThrow(/reference.*size/i);
    expect(decodeNative(archive, { maxReferenceAssetBytes: 70 })).toEqual(sourceProject());
    for (const value of [0, 1.5, Infinity, 64 * 1024 * 1024 + 1])
      expect(() => decodeNative(archive, { maxReferenceAssetBytes: value })).toThrow(
        /options|limit/i,
      );
  });

  it("checks declared reference and combined ZIP budgets before reading the manifest", () => {
    const mib = 1024 * 1024;
    const invalid = strToU8("invalid json");
    const archive = zip({ "project.json": invalid, [firstPath]: firstBytes });
    declareSize(archive, firstPath, 16 * mib + 1);
    expect(() => decodeNative(archive)).toThrow(/reference.*size/i);
    expect(() => decodeNative(archive, { maxReferenceAssetBytes: 17 * mib })).toThrow(SyntaxError);

    const total = zip({
      "project.json": invalid,
      [firstPath]: firstBytes,
      [secondPath]: secondBytes,
    });
    declareSize(total, firstPath, 64 * mib);
    declareSize(total, secondPath, 1);
    expect(() => decodeNative(total, { maxReferenceAssetBytes: 64 * mib })).toThrow(
      /reference.*total/i,
    );

    const combined = zip({
      "project.json": invalid,
      [firstPath]: firstBytes,
      "cels/0.png": firstBytes,
      "cels/1.png": firstBytes,
    });
    declareSize(combined, firstPath, 16 * mib);
    declareSize(combined, "cels/0.png", 64 * mib);
    declareSize(combined, "cels/1.png", 48 * mib);
    expect(() => decodeNative(combined)).toThrow(/zip.*size/i);

    const entries = Object.fromEntries(
      Array.from({ length: 65 }, (_, id) => [
        `references/${id.toString(16).padStart(64, "0")}.bin`,
        firstBytes,
      ]),
    );
    expect(() => decodeNative(zip({ "project.json": invalid, ...entries }))).toThrow(
      /reference.*count/i,
    );
  });
});
