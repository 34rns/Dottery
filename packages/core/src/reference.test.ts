/** biome-ignore-all lint/style/noNonNullAssertion: The fixtures explicitly create the referenced project members. */
import { expect, test } from "vitest";
import * as core from "./index.js";

const abcHash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const aHash = "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb";

function reference(id = "reference"): core.RefImage {
  return {
    id,
    name: "Study",
    assetId: abcHash,
    x: -3,
    y: 7,
    scale: 0.75,
    rotation: 270,
    flipH: true,
    flipV: false,
    opacity: 43,
    placement: "side",
    locked: true,
    visible: true,
    tintMode: "grayscale",
    sourceInfo: { width: 1024, height: 800, mime: "image/png", hash: abcHash },
  };
}

function referencedProject() {
  const palette = core.createPalette({ id: "palette" });
  const sprites = ["study", "painting"].map((id) =>
    core.createSprite({
      id,
      paletteId: palette.id,
      width: 8,
      height: 8,
      references: [reference(`${id}-ref`)],
    }),
  );
  return core.createProject({
    id: "project",
    sprites,
    palettes: [palette],
    assets: { [abcHash]: { mime: "image/png", bytes: new Uint8Array([97, 98, 99]) } },
  });
}

test("content addresses the exact input view and owns the imported reference bytes", () => {
  const source = new Uint8Array([0, 97, 98, 99, 1]);
  const view = source.subarray(1, 4);
  const first = core.createReferenceAsset(view, "image/png");
  const second = core.createReferenceAsset(new Uint8Array([97, 98, 99]), "image/png");
  expect(core.referenceHash(view)).toBe(abcHash);
  expect(first.assetId).toBe(abcHash);
  expect(second.assetId).toBe(abcHash);
  source[1] = 0;
  expect(Array.from(first.asset.bytes)).toEqual([97, 98, 99]);
  expect(first.asset.mime).toBe("image/png");
});

test("enforces the default import limit and supports a bounded override", () => {
  const bytes = new Uint8Array(16 * 1024 * 1024 + 1);
  expect(() => core.createReferenceAsset(bytes, "image/png")).toThrow(/16777216|16 MiB/);
  expect(() => core.createReferenceAsset(new Uint8Array(2), "image/png", 1)).toThrow(/limit/i);
  expect(() =>
    core.createReferenceAsset(new Uint8Array(1), "image/png", 64 * 1024 * 1024 + 1),
  ).toThrow(/limit/i);
});

// Hashing and two base64 passes over 16 MiB are slower under coverage.
test("round-trips an asset admitted above the default import limit", { timeout: 20000 }, () => {
  const source = new Uint8Array(16 * 1024 * 1024 + 1);
  source[source.length - 1] = 7;
  const { assetId, asset } = core.createReferenceAsset(source, "image/png", source.length);
  const project = core.createProject({ assets: { [assetId]: asset } });
  const restored = core.deserializeProject(core.serializeProject(project));
  const bytes = restored.assets![assetId]!.bytes;
  expect(bytes.length).toBe(source.length);
  expect(bytes[bytes.length - 1]).toBe(7);
});

test("validates supported MIME labels and nonempty, non-shared asset bytes", () => {
  const validBytes = new Uint8Array(1);
  for (const mime of ["image/png", "image/jpeg", "image/webp", "image/gif"])
    expect(core.referenceAssetSchema.safeParse({ mime, bytes: validBytes }).success).toBe(true);
  expect(() => core.createReferenceAsset(validBytes, "image/svg+xml")).toThrow();
  expect(() => core.createReferenceAsset(new Uint8Array(0), "image/png")).toThrow();
  expect(() =>
    core.createReferenceAsset(new Uint8Array(new SharedArrayBuffer(1)), "image/png"),
  ).toThrow();
});

test("validates transforms and source metadata independently of storage", () => {
  const model = reference();
  expect(core.refImageSchema.parse(model)).toEqual(model);
  for (const change of [
    { x: -0.5 },
    { y: 0.5 },
    { scale: 0 },
    { scale: Infinity },
    { scale: Number.MAX_VALUE },
    { rotation: 45 },
    { opacity: 12.5 },
    { opacity: 101 },
    { placement: "overlay" },
    { sourceInfo: { ...model.sourceInfo, width: 2.5 } },
    { sourceInfo: { ...model.sourceInfo, hash: aHash } },
  ]) {
    expect(core.refImageSchema.safeParse({ ...model, ...change }).success).toBe(false);
  }
});

test("checks reference identity, asset presence and MIME across the project", () => {
  const project = referencedProject();
  const first = project.sprites[0]!.references![0]!;
  const second = project.sprites[1]!.references![0]!;
  expect(core.projectSchema.safeParse(project).success).toBe(true);
  expect(core.projectSchema.safeParse({ ...project, assets: {} }).success).toBe(false);

  second.id = first.id;
  expect(core.projectSchema.safeParse(project).success).toBe(false);
  second.id = "second-ref";
  project.assets![abcHash]!.mime = "image/jpeg";
  expect(core.projectSchema.safeParse(project).success).toBe(false);
});

test("keeps reference metadata and bytes independent in project clones", () => {
  const source = referencedProject();
  const cloned = core.cloneProject(source);
  cloned.sprites[0]!.references![0]!.sourceInfo.width = 3;
  cloned.assets![abcHash]!.bytes[0] = 0;
  expect(source.sprites[0]!.references![0]!.sourceInfo.width).toBe(1024);
  expect(Array.from(source.assets![abcHash]!.bytes)).toEqual([97, 98, 99]);
});

test("snapshots round-trip one asset referenced by two sprites without image cels or layers", () => {
  const project = referencedProject();
  const text = core.serializeProject(project);
  const snapshot = JSON.parse(text) as core.ProjectSnapshot;
  expect(snapshot.assets).toEqual({
    [abcHash]: { mime: "image/png", encoding: "base64", data: "YWJj" },
  });
  expect(snapshot.sprites.map(({ layers, cels }) => [layers.length, cels.length])).toEqual([
    [1, 0],
    [1, 0],
  ]);
  expect(core.deserializeProject(text)).toEqual(project);
});

test("ingress rejects an asset whose bytes do not match its ID", () => {
  const forgedAssets = { [abcHash]: { mime: "image/png" as const, bytes: new Uint8Array([98]) } };
  expect(() => core.createProject({ assets: forgedAssets })).toThrow(/hash/i);
  const snapshot = JSON.parse(core.serializeProject(referencedProject())) as core.ProjectSnapshot;
  snapshot.assets![abcHash]!.data = "YmJj";
  expect(() => core.deserializeProject(JSON.stringify(snapshot))).toThrow(/hash/i);
});

test("snapshots reject noncanonical base64 even when decoded asset bytes would hash correctly", () => {
  const snapshot = JSON.parse(core.serializeProject(core.createProject())) as core.ProjectSnapshot;
  snapshot.assets = { [aHash]: { mime: "image/png", encoding: "base64", data: "YR==" } };
  expect(() => core.deserializeProject(JSON.stringify(snapshot))).toThrow(/canonical/i);
});

test("enforces the asset count limit in runtime validation and snapshots", () => {
  const entries = Array.from({ length: 65 }, (_, index) => index.toString(16).padStart(64, "0"));
  const project = core.createProject();
  const snapshot = JSON.parse(core.serializeProject(project)) as core.ProjectSnapshot;
  snapshot.assets = Object.fromEntries(
    entries.map((id) => [id, { mime: "image/png", encoding: "base64", data: "YQ==" }]),
  );
  project.assets = Object.fromEntries(
    entries.map((id) => [id, { mime: "image/png", bytes: new Uint8Array(1) }]),
  );
  expect(() => core.projectSchema.parse(project)).toThrow(/64 assets/i);
  expect(() => core.deserializeProject(JSON.stringify(snapshot))).toThrow(/64 assets/i);
});

test("rejects overlapping reference and artwork byte views", () => {
  const project = referencedProject();
  const sprite = project.sprites[0]!;
  const bytes = new Uint8Array([97, 98, 99, 255]);
  project.assets![abcHash]!.bytes = bytes.subarray(0, 3);
  sprite.cels.push({
    layerId: sprite.layers[0]!.id,
    frameIndex: 0,
    x: 0,
    y: 0,
    buffer: { colorMode: "rgba", width: 1, height: 1, data: new Uint8ClampedArray(bytes.buffer) },
  });
  expect(() => core.validateProject(project)).toThrow(/independent/i);
});

test("rejects non-hash asset keys in snapshots, including prototype properties", () => {
  const snapshot = JSON.parse(core.serializeProject(core.createProject())) as core.ProjectSnapshot;
  for (const key of ["__proto__", abcHash.toUpperCase()]) {
    snapshot.assets = { [key]: { mime: "image/png", encoding: "base64", data: "YWJj" } };
    expect(() => core.deserializeProject(JSON.stringify(snapshot))).toThrow(/asset ID/i);
  }
});

test("enforces the aggregate limit in runtime validation", () => {
  const limit = 64 * 1024 * 1024;
  const bytes = new Uint8Array(limit + 1);
  const project = core.createProject();
  project.assets = {
    [abcHash]: { mime: "image/png", bytes: bytes.subarray(0, limit) },
    [aHash]: { mime: "image/png", bytes: bytes.subarray(limit) },
  };
  expect(() => core.validateProject(project)).toThrow(/aggregate reference asset.*64 MiB/i);
});

test("preflights aggregate snapshot bytes before decoding any reference asset", () => {
  const limit = 64 * 1024 * 1024;
  const snapshot = JSON.parse(core.serializeProject(core.createProject())) as core.ProjectSnapshot;
  snapshot.assets = {
    [abcHash]: {
      mime: "image/png",
      encoding: "base64",
      data: `${"AAAA".repeat(Math.floor(limit / 3))}AA==`,
    },
    [aHash]: { mime: "image/png", encoding: "base64", data: "YQ==" },
  };
  expect(() => core.deserializeProject(JSON.stringify(snapshot))).toThrow(
    /aggregate reference asset.*64 MiB/i,
  );
});
