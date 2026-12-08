/** biome-ignore-all lint/style/noNonNullAssertion: These fixed fixtures construct every referenced element; a missing element must fail the test. */
import { describe, expect, test } from "vitest";
import * as core from "./index.js";

const instant = "2026-12-06T12:00:00.000Z";

function sample(colorMode: "rgba" | "indexed" = "rgba") {
  const palette = core.createPalette({
    id: "palette",
    colors: [
      { r: 17, g: 23, b: 41, a: 0, name: "Transparent" },
      { r: 255, g: 80, b: 16, a: 255, name: "Orange" },
    ],
  });
  const layer = core.createLayer({ id: "pixels" });
  const buffer =
    colorMode === "rgba"
      ? core.createRgbaBuffer(2, 1, new Uint8ClampedArray([17, 23, 41, 0, 255, 80, 16, 255]))
      : core.createIndexedBuffer(2, 1, new Uint8Array([0, 1]));
  const cel = core.createCel({ layerId: layer.id, frameIndex: 0, x: -1, y: 2, buffer });
  const linked = core.createLinkedCel(cel, { layerId: layer.id, frameIndex: 1, x: 3, y: -2 });
  const sprite = core.createSprite({
    id: "sprite",
    name: "Example",
    width: 2,
    height: 1,
    paletteId: palette.id,
    colorMode,
    layers: [layer],
    frames: [core.createFrame(), core.createFrame({ index: 1, durationMs: 200 })],
    cels: [linked, cel],
    tags: [core.createTag({ name: "Loop", from: 0, to: 1 })],
  });
  return core.createProject({
    id: "project",
    sprites: [sprite],
    palettes: [palette],
    createdAt: instant,
  });
}

describe("model creation and byte ownership", () => {
  test("constructs an empty versioned project with matching timestamps", () => {
    const project = core.createProject({ id: "project", name: "Example", createdAt: instant });
    expect(project).toEqual({
      schemaVersion: 2,
      id: "project",
      name: "Example",
      sprites: [],
      palettes: [],
      createdAt: instant,
      updatedAt: instant,
    });
  });

  test("creates valid defaults without allocating an unnecessary cel", () => {
    const sprite = core.createSprite({ width: 16, height: 8, paletteId: "palette" });
    expect(sprite.colorMode).toBe("rgba");
    expect(sprite.pixelAspect).toEqual({ x: 1, y: 1 });
    expect(sprite.gridSettings).toEqual({ w: 1, h: 1, offsetX: 0, offsetY: 0 });
    expect(sprite.frames).toEqual([{ index: 0, durationMs: 100 }]);
    expect(sprite.layers).toEqual([
      expect.objectContaining({
        type: "image",
        visible: true,
        locked: false,
        opacity: 255,
        blendMode: "normal",
      }),
    ]);
    expect(sprite.cels).toEqual([]);
    expect(sprite.tags).toEqual([]);
    expect(core.spriteSchema.safeParse(sprite).success).toBe(true);
  });

  test("generates nonempty distinct IDs without platform globals", () => {
    const ids = Array.from({ length: 1000 }, () => core.generateId());
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => typeof id === "string" && id.length > 0)).toBe(true);
  });

  test.each(["rgba", "indexed"] as const)("copies supplied %s byte views", (mode) => {
    const bytes =
      mode === "rgba" ? new Uint8ClampedArray([99, 1, 2, 3, 4, 99]) : new Uint8Array([99, 7, 99]);
    const view = bytes.subarray(1, bytes.length - 1);
    const buffer =
      mode === "rgba"
        ? core.createRgbaBuffer(1, 1, view as Uint8ClampedArray)
        : core.createIndexedBuffer(1, 1, view as Uint8Array);
    expect(Array.from(buffer.data)).toEqual(mode === "rgba" ? [1, 2, 3, 4] : [7]);
    expect(buffer.data).not.toBe(view);
    view[0] = 0;
    expect(buffer.data[0]).toBe(mode === "rgba" ? 1 : 7);
  });

  test("preserves explicit link sharing and each cel's own offset", () => {
    const sprite = sample().sprites[0];
    expect(sprite).toBeDefined();
    const linked = sprite?.cels[0];
    const owner = sprite?.cels[1];
    expect(linked?.buffer).toBe(owner?.buffer);
    expect([linked?.x, linked?.y, owner?.x, owner?.y]).toEqual([3, -2, -1, 2]);
    expect(linked?.linkedTo).toEqual({ layerId: "pixels", frameIndex: 0 });
  });

  test("factory and clone own mutable state while retaining internal links", () => {
    const source = sample();
    const copy = core.cloneProject(source);
    const originalSprite = source.sprites[0];
    const copiedSprite = copy.sprites[0];
    expect(copy).toEqual(source);
    expect(copy).not.toBe(source);
    expect(copiedSprite?.cels[0]?.buffer).toBe(copiedSprite?.cels[1]?.buffer);
    expect(copiedSprite?.cels[0]?.buffer.data).not.toBe(originalSprite?.cels[0]?.buffer.data);
    if (!copiedSprite || !originalSprite) throw new Error("Missing fixture sprite");
    copiedSprite.cels[0]?.buffer.data.fill(8);
    copiedSprite.pixelAspect.x = 2;
    copiedSprite.gridSettings.offsetX = -4;
    copiedSprite.layers[0]!.name = "Changed";
    copiedSprite.tags[0]!.name = "Other";
    copiedSprite.frames[0]!.durationMs = 77;
    copy.palettes[0]!.colors[0]!.r = 99;
    expect(originalSprite.cels[0]?.buffer.data[0]).toBe(17);
    expect(originalSprite.pixelAspect.x).toBe(1);
    expect(originalSprite.gridSettings.offsetX).toBe(0);
    expect(originalSprite.layers[0]?.name).toBe("Layer");
    expect(originalSprite.tags[0]?.name).toBe("Loop");
    expect(originalSprite.frames[0]?.durationMs).toBe(100);
    expect(source.palettes[0]?.colors[0]?.r).toBe(17);
    originalSprite.cels[0]?.buffer.data.fill(42);
    expect(copiedSprite.cels[0]?.buffer.data[0]).toBe(8);
  });

  test("does not retain caller arrays or bytes in createProject", () => {
    const source = sample();
    const constructed = core.createProject(source);
    source.sprites[0]?.cels[0]?.buffer.data.fill(99);
    source.palettes[0]!.colors[0]!.name = "Changed";
    expect(constructed.sprites[0]?.cels[0]?.buffer.data[0]).toBe(17);
    expect(constructed.palettes[0]?.colors[0]?.name).toBe("Transparent");
  });
});

describe("strict structural validation", () => {
  test.each(["rgba", "indexed"] as const)("rejects shared-memory-backed %s pixels", (colorMode) => {
    const shared = new SharedArrayBuffer(colorMode === "rgba" ? 4 : 1);
    const data = colorMode === "rgba" ? new Uint8ClampedArray(shared) : new Uint8Array(shared);
    expect(core.pixelBufferSchema.safeParse({ colorMode, width: 1, height: 1, data }).success).toBe(
      false,
    );
  });

  test.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER, 2049])(
    "rejects invalid dimensions %s before buffer allocation",
    (width) => {
      expect(() => core.createRgbaBuffer(width, 1)).toThrow();
      expect(() => core.createIndexedBuffer(1, width)).toThrow();
      expect(() => core.createSprite({ width, height: 1, paletteId: "palette" })).toThrow();
    },
  );

  test("requires exact buffer lengths and typed-array classes", () => {
    expect(() => core.createRgbaBuffer(1, 1, new Uint8ClampedArray(3))).toThrow();
    expect(() => core.createIndexedBuffer(2, 1, new Uint8Array(1))).toThrow();
    expect(
      core.rgbaBufferSchema.safeParse({
        colorMode: "rgba",
        width: 1,
        height: 1,
        data: new Uint8Array(4),
      }).success,
    ).toBe(false);
    expect(
      core.indexedBufferSchema.safeParse({
        colorMode: "indexed",
        width: 1,
        height: 1,
        data: new Uint8ClampedArray(1),
      }).success,
    ).toBe(false);
    expect(
      core.rgbaBufferSchema.safeParse({
        colorMode: "rgba",
        width: 1,
        height: 1,
        data: [0, 0, 0, 0],
      }).success,
    ).toBe(false);
  });

  test.each([-1, 256, 2.5, NaN, Infinity])("rejects invalid channels/opacity %s", (value) => {
    expect(core.rgbaSchema.safeParse({ r: value, g: 0, b: 0, a: 255 }).success).toBe(false);
    expect(() => core.createLayer({ opacity: value })).toThrow();
  });

  test("rejects unknown fields, coercion, invalid dates, and future versions", () => {
    expect(() => core.createLayer({ opacity: "128" as unknown as number })).toThrow();
    expect(() => core.createLayer({ opacity: null as unknown as number })).toThrow();
    expect(core.layerSchema.safeParse({ ...core.createLayer(), surprise: true }).success).toBe(
      false,
    );
    expect(core.projectSchema.safeParse({ ...sample(), schemaVersion: 3 }).success).toBe(false);
    expect(core.projectSchema.safeParse({ ...sample(), createdAt: "tomorrow" }).success).toBe(
      false,
    );
    expect(
      core.projectSchema.safeParse({ ...sample(), updatedAt: "2026-01-01T00:00:00.000Z" }).success,
    ).toBe(false);
    expect(() => core.createPalette({ colors: [] })).toThrow();
    expect(() =>
      core.createPalette({
        colors: Array.from({ length: 257 }, () => ({ r: 0, g: 0, b: 0, a: 0 })),
      }),
    ).toThrow();
    expect(() => core.createFrame({ durationMs: 0 })).toThrow();
    expect(() => core.createTag({ name: "bad", from: 2, to: 1 })).toThrow();
    expect(() => core.createLayer({ blendMode: "unknown" as core.Layer["blendMode"] })).toThrow();
  });

  test("allows signed offsets and metadata-only group/tilemap layers", () => {
    const sprite = core.createSprite({
      width: 1,
      height: 1,
      paletteId: "palette",
      layers: [
        core.createLayer({ id: "g", type: "group" }),
        core.createLayer({ id: "tiles", type: "tilemap", parentId: "g" }),
        core.createLayer({ id: "paint", parentId: "g" }),
      ],
      gridSettings: { w: 8, h: 8, offsetX: -1, offsetY: -2 },
      cels: [
        core.createCel({
          layerId: "paint",
          frameIndex: 0,
          x: -20,
          y: 10,
          buffer: core.createRgbaBuffer(2, 2),
        }),
      ],
    });
    expect(sprite.cels[0]?.x).toBe(-20);
    expect(sprite.cels[0]?.buffer.width).toBe(2);
    expect(() => core.createSprite({ ...sprite, pixelAspect: { x: 1.5, y: 1 } })).toThrow();
    expect(() =>
      core.createSprite({ ...sprite, gridSettings: { w: 0, h: 1, offsetX: 0, offsetY: 0 } }),
    ).toThrow();
    expect(() =>
      core.createCel({
        layerId: "paint",
        frameIndex: 0,
        x: Number.MAX_SAFE_INTEGER + 1,
        buffer: core.createRgbaBuffer(1, 1),
      }),
    ).toThrow();
  });
});

describe("document graph validation", () => {
  test("rejects overlapping byte views owned by different unlinked cels", () => {
    const project = sample();
    const [linked, owner] = project.sprites[0]!.cels;
    if (!linked || !owner || owner.buffer.colorMode !== "rgba") throw new Error("Invalid fixture");
    delete linked.linkedTo;
    linked.buffer = {
      ...owner.buffer,
      data: new Uint8ClampedArray(
        owner.buffer.data.buffer,
        owner.buffer.data.byteOffset,
        owner.buffer.data.length,
      ),
    };
    expect(linked.buffer.data).not.toBe(owner.buffer.data);
    expect(core.projectSchema.safeParse(project).success).toBe(false);
  });

  test.each([
    [
      "missing palette",
      (p: core.Project) => {
        p.sprites[0]!.paletteId = "missing";
      },
    ],
    [
      "duplicate entity ID",
      (p: core.Project) => {
        p.palettes[0]!.id = p.id;
      },
    ],
    [
      "missing layer",
      (p: core.Project) => {
        p.sprites[0]!.cels[1]!.layerId = "missing";
      },
    ],
    [
      "duplicate cel",
      (p: core.Project) => {
        p.sprites[0]!.cels.push(p.sprites[0]!.cels[1]!);
      },
    ],
    [
      "missing frame",
      (p: core.Project) => {
        p.sprites[0]!.cels[1]!.frameIndex = 2;
      },
    ],
    [
      "frame gap",
      (p: core.Project) => {
        p.sprites[0]!.frames[1]!.index = 2;
      },
    ],
    [
      "tag range",
      (p: core.Project) => {
        p.sprites[0]!.tags[0]!.to = 2;
      },
    ],
    [
      "negative repeat",
      (p: core.Project) => {
        p.sprites[0]!.tags[0]!.repeat = -1;
      },
    ],
    [
      "duplicate tag",
      (p: core.Project) => {
        p.sprites[0]!.tags.push({ ...p.sprites[0]!.tags[0]! });
      },
    ],
    [
      "missing parent",
      (p: core.Project) => {
        p.sprites[0]!.layers[0]!.parentId = "missing";
      },
    ],
    [
      "non-group parent",
      (p: core.Project) => {
        p.sprites[0]!.layers.push(core.createLayer({ id: "child", parentId: "pixels" }));
      },
    ],
    [
      "buffer mode",
      (p: core.Project) => {
        p.sprites[0]!.cels[1]!.buffer = core.createIndexedBuffer(2, 1);
      },
    ],
    [
      "group cel",
      (p: core.Project) => {
        p.sprites[0]!.layers[0]!.type = "group";
      },
    ],
    [
      "tilemap cel",
      (p: core.Project) => {
        p.sprites[0]!.layers[0]!.type = "tilemap";
      },
    ],
    [
      "missing link",
      (p: core.Project) => {
        p.sprites[0]!.cels[0]!.linkedTo!.frameIndex = 99;
      },
    ],
    [
      "self link",
      (p: core.Project) => {
        p.sprites[0]!.cels[0]!.linkedTo!.frameIndex = 1;
      },
    ],
    [
      "link cycle",
      (p: core.Project) => {
        p.sprites[0]!.cels[1]!.linkedTo = { layerId: "pixels", frameIndex: 1 };
      },
    ],
    [
      "conflicting link bytes",
      (p: core.Project) => {
        p.sprites[0]!.cels[0]!.buffer = core.createRgbaBuffer(2, 1);
      },
    ],
  ])("rejects %s", (_name, change) => {
    const project = sample();
    change(project);
    expect(core.projectSchema.safeParse(project).success).toBe(false);
  });

  test("rejects parent cycles, link chains, and implicit buffer sharing", () => {
    const project = sample();
    const sprite = project.sprites[0]!;
    sprite.layers.push(
      core.createLayer({ id: "a", type: "group", parentId: "b" }),
      core.createLayer({ id: "b", type: "group", parentId: "a" }),
    );
    expect(core.projectSchema.safeParse(project).success).toBe(false);
    const chain = sample();
    const s = chain.sprites[0]!;
    s.frames.push(core.createFrame({ index: 2 }));
    s.cels.push(core.createLinkedCel(s.cels[0]!, { layerId: "pixels", frameIndex: 2 }));
    expect(core.projectSchema.safeParse(chain).success).toBe(false);
    const implicit = sample();
    delete implicit.sprites[0]!.cels[0]!.linkedTo;
    expect(core.projectSchema.safeParse(implicit).success).toBe(false);
  });

  test("enforces indexed transparency and palette references", () => {
    const valid = sample("indexed");
    expect(core.projectSchema.safeParse(valid).success).toBe(true);
    const opaqueZero = core.cloneProject(valid);
    opaqueZero.palettes[0]!.colors[0]!.a = 255;
    expect(core.projectSchema.safeParse(opaqueZero).success).toBe(false);
    valid.sprites[0]!.cels[0]!.buffer.data[1] = 2;
    expect(core.projectSchema.safeParse(valid).success).toBe(false);
  });

  test("uses safe lookup maps even for prototype-like IDs", () => {
    const sprite = core.createSprite({
      id: "constructor",
      width: 1,
      height: 1,
      paletteId: "palette",
      layers: [core.createLayer({ id: "__proto__" })],
      cels: [
        core.createCel({
          layerId: "__proto__",
          frameIndex: 0,
          buffer: core.createRgbaBuffer(1, 1),
        }),
      ],
    });
    const project = core.createProject({
      id: "project",
      palettes: [core.createPalette({ id: "palette" })],
      sprites: [sprite],
    });
    expect(core.validateProject(project).sprites[0]?.layers[0]?.id).toBe("__proto__");
  });
});
