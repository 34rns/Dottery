/** biome-ignore-all lint/style/noNonNullAssertion: Fixture construction guarantees these indexed elements. */
/** biome-ignore-all lint/suspicious/noExplicitAny: The mutation table intentionally creates invalid JSON shapes at the decoder boundary. */
import { expect, test } from "vitest";
import * as core from "./index.js";

function fixture() {
  const palette = core.createPalette({
    id: "palette",
    colors: [
      { r: 19, g: 23, b: 29, a: 0, name: "Hidden RGB" },
      { r: 255, g: 0, b: 0, a: 255 },
    ],
  });
  const sprites = (["rgba", "indexed"] as const).map((colorMode) => {
    const layer = core.createLayer({ id: `layer-${colorMode}` });
    const owner = core.createCel({
      layerId: layer.id,
      frameIndex: 0,
      x: -1,
      y: 2,
      buffer:
        colorMode === "rgba"
          ? core.createRgbaBuffer(1, 1, new Uint8ClampedArray([19, 23, 29, 0]))
          : core.createIndexedBuffer(1, 1, new Uint8Array([1])),
    });
    return core.createSprite({
      id: `sprite-${colorMode}`,
      name: `雪 ${colorMode}`,
      width: 1,
      height: 1,
      colorMode,
      paletteId: palette.id,
      layers: [layer],
      frames: [core.createFrame(), core.createFrame({ index: 1 })],
      cels: [core.createLinkedCel(owner, { layerId: layer.id, frameIndex: 1 }), owner],
      tags: [core.createTag({ name: "Single", from: 0, to: 0, repeat: 1 })],
    });
  });
  return core.createProject({
    id: "project",
    name: "Round trip 🧱",
    palettes: [palette],
    sprites,
    createdAt: "2026-12-06T12:00:00.000Z",
  });
}

test("round-trips mixed typed buffers, Unicode, hidden RGB, and forward links", () => {
  const project = fixture();
  const text = core.serializeProject(project);
  const json = JSON.parse(text);
  expect(json.schemaVersion).toBe(2);
  expect(json.sprites[0].cels[0].buffer).toBeUndefined();
  expect(json.sprites[0].cels[1].buffer).toEqual({
    colorMode: "rgba",
    width: 1,
    height: 1,
    encoding: "base64",
    data: "ExcdAA==",
  });
  expect(json.sprites[1].cels[1].buffer.data).toBe("AQ==");
  const loaded = core.deserializeProject(text);
  expect(loaded).toEqual(project);
  expect(loaded.sprites[0]?.cels[0]?.buffer.data).toBeInstanceOf(Uint8ClampedArray);
  expect(loaded.sprites[1]?.cels[0]?.buffer.data).toBeInstanceOf(Uint8Array);
  for (let i = 0; i < loaded.sprites.length; i++) {
    expect(loaded.sprites[i]?.cels[0]?.buffer).toBe(loaded.sprites[i]?.cels[1]?.buffer);
    expect(loaded.sprites[i]?.cels[0]?.buffer.data).not.toBe(
      project.sprites[i]?.cels[0]?.buffer.data,
    );
  }
  expect(core.serializeProject(loaded)).toBe(text);
});

test("migrates v1 snapshots without changing existing data or link ownership", () => {
  const project = fixture();
  const legacy = { ...JSON.parse(core.serializeProject(project)), schemaVersion: 1 };
  const migrated = core.deserializeProject(JSON.stringify(legacy));
  expect(migrated.schemaVersion).toBe(2);
  expect(migrated).toEqual(project);
  expect(migrated.sprites[0]?.cels[0]?.buffer).toBe(migrated.sprites[0]?.cels[1]?.buffer);
});

test("does not treat a version-1 snapshot carrying v2 fields as a legacy snapshot", () => {
  const json = JSON.parse(core.serializeProject(fixture()));
  expect(() =>
    core.deserializeProject(JSON.stringify({ ...json, schemaVersion: 1, assets: {} })),
  ).toThrow();
  json.schemaVersion = 1;
  json.sprites[0].references = [];
  expect(() => core.deserializeProject(JSON.stringify(json))).toThrow();
});

test.each([1, 2, 3, 4, 255, 256])(
  "round-trips %s indexed bytes without Node/DOM encoders",
  (size) => {
    const palette = core.createPalette({
      id: "palette",
      colors: Array.from({ length: 256 }, (_, value) => ({
        r: value,
        g: value,
        b: value,
        a: value === 0 ? 0 : 255,
      })),
    });
    const layer = core.createLayer({ id: "layer" });
    const bytes = new Uint8Array(size + 2);
    bytes[0] = 99;
    bytes[bytes.length - 1] = 99;
    for (let i = 0; i < size; i++) bytes[i + 1] = i;
    const cel = core.createCel({
      layerId: layer.id,
      frameIndex: 0,
      buffer: core.createIndexedBuffer(size, 1, bytes.subarray(1, -1)),
    });
    const sprite = core.createSprite({
      id: "sprite",
      width: size,
      height: 1,
      colorMode: "indexed",
      paletteId: palette.id,
      layers: [layer],
      cels: [cel],
    });
    const project = core.createProject({ palettes: [palette], sprites: [sprite] });
    const loaded = core.deserializeProject(core.serializeProject(project));
    expect(Array.from(loaded.sprites[0]!.cels[0]!.buffer.data)).toEqual(
      Array.from({ length: size }, (_, i) => i),
    );
  },
);

test.each(["", "not json", "null", "[]", "{}"])("rejects malformed snapshot %j", (text) => {
  expect(() => core.deserializeProject(text)).toThrow();
});

test.each([
  "?xcdAA==",
  "ExcdA",
  "ExcdAA=",
  "ExcdAA===",
  "ExcdAB==",
  "ExcdAA=A",
  "ExcdAé==",
  "ExcdAA==\n",
])("rejects malformed, truncated, or noncanonical base64 %j", (data) => {
  const json = JSON.parse(core.serializeProject(fixture()));
  json.sprites[0].cels[1].buffer.data = data;
  expect(() => core.deserializeProject(JSON.stringify(json))).toThrow();
});

test("rejects wire version, length, mode, duplicate-payload and reference errors", () => {
  const text = core.serializeProject(fixture());
  const changes = [
    (json: Record<string, any>) => {
      json.schemaVersion = 99;
    },
    (json: Record<string, any>) => {
      json.sprites[0].cels[1].buffer.width = 2;
    },
    (json: Record<string, any>) => {
      json.sprites[0].cels[1].buffer.width = 1.5;
    },
    (json: Record<string, any>) => {
      json.sprites[0].cels[1].buffer.width = 2049;
    },
    (json: Record<string, any>) => {
      json.sprites[0].cels[1].buffer.encoding = "hex";
    },
    (json: Record<string, any>) => {
      json.sprites[0].colorMode = "indexed";
    },
    (json: Record<string, any>) => {
      json.sprites[0].cels[0].linkedTo.layerId = "unknown";
    },
    (json: Record<string, any>) => {
      json.sprites[0].cels[0].buffer = json.sprites[0].cels[1].buffer;
    },
    (json: Record<string, any>) => {
      json.sprites[0].paletteId = "unknown";
    },
    (json: Record<string, any>) => {
      json.sprites[0].cels.push(json.sprites[0].cels[1]);
    },
    (json: Record<string, any>) => {
      json.sprites[0].cels[1].buffer.data = [19, 23, 29, 0];
    },
  ];
  for (const change of changes) {
    const json = JSON.parse(text);
    change(json);
    expect(() => core.deserializeProject(JSON.stringify(json))).toThrow();
  }
});

test("validates before serializing and does not alter its source", () => {
  const project = fixture();
  const original = core.cloneProject(project);
  core.serializeProject(project);
  expect(project).toEqual(original);
  project.sprites[0]!.width = 0;
  expect(() => core.serializeProject(project)).toThrow();
  expect(() => core.cloneProject(project)).toThrow();
});
