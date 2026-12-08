/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the referenced records. */
import { describe, expect, test } from "vitest";
import { type CelTarget, History } from "../commands/index.js";
import { Compositor } from "../compositor/index.js";
import { exportPng, renderFrames } from "../formats/export.js";
import { decodeNative, encodeNative } from "../formats/native.js";
import { decodePng, type RasterImage } from "../formats/png.js";
import {
  createCel,
  createIndexedBuffer,
  createLayer,
  createLinkedCel,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import type { ColorMode, PixelBuffer, Project } from "../model/schemas.js";
import { serializeProject } from "../model/serialization.js";
import {
  buildImportHelper,
  buildPlaceSpriteHelper,
  buildTemplateHelper,
  buildTraceHelper,
} from "./assets.js";
import type { HelperEdit } from "./internal.js";

const colors = { R: [255, 0, 0, 255], B: [0, 0, 255, 255], ".": [0, 0, 0, 0] };
const target: CelTarget = { spriteId: "sprite", layerId: "art", frameIndex: 0 };

function image(rows: string[]): RasterImage {
  return {
    width: rows[0]!.length,
    height: rows.length,
    data: Uint8ClampedArray.from(
      rows.flatMap((row) => [...row].flatMap((c) => colors[c as keyof typeof colors])),
    ),
  };
}
function ascii(value: RasterImage | PixelBuffer): string {
  return Array.from({ length: value.height }, (_, y) =>
    Array.from({ length: value.width }, (_, x) => {
      const i = y * value.width + x;
      if ("colorMode" in value && value.colorMode === "indexed") return String(value.data[i]);
      return !value.data[i * 4 + 3] ? "." : value.data[i * 4] ? "R" : "B";
    }).join(""),
  ).join("\n");
}
function fixture(rows = ["....", "....", "...."], colorMode: ColorMode = "rgba"): Project {
  const img = image(rows);
  return createProject({
    id: "project",
    createdAt: "2026-12-08T00:00:00.000Z",
    palettes: [
      {
        id: "palette",
        name: "Palette",
        colors: [
          { r: 17, g: 23, b: 31, a: 0 },
          { r: 255, g: 0, b: 0, a: 255 },
          { r: 0, g: 0, b: 255, a: 255 },
        ],
      },
    ],
    sprites: [
      createSprite({
        id: "sprite",
        width: img.width,
        height: img.height,
        paletteId: "palette",
        colorMode,
        layers: [createLayer({ id: "art" })],
        cels: [
          createCel({
            layerId: "art",
            frameIndex: 0,
            buffer:
              colorMode === "rgba"
                ? createRgbaBuffer(img.width, img.height, img.data)
                : createIndexedBuffer(
                    img.width,
                    img.height,
                    Uint8Array.from(rows.join(""), (c) => (c === "R" ? 1 : c === "B" ? 2 : 0)),
                  ),
          }),
        ],
      }),
    ],
  });
}
function apply(project: Project, edit: HelperEdit, check: () => void) {
  const before = serializeProject(project);
  const history = new History(project);
  history.execute(edit.command);
  check();
  const after = serializeProject(project);
  expect(history.undoCount).toBe(before === after ? 0 : 1);
  if (before !== after) {
    history.undo();
    expect(serializeProject(project)).toBe(before);
    history.redo();
    expect(serializeProject(project)).toBe(after);
  }
}
function buffer(project: Project) {
  return project.sprites[0]!.cels[0]!.buffer;
}
const templateOptions = {
  spriteId: "template",
  layerId: "template-art",
  guideLayerId: "template-guide",
  paletteId: "palette",
  size: 16,
  kind: "character",
} as const;

describe("image import helpers", () => {
  test.each([
    ["none", "RB..\n....\n...."],
    ["contain", "RRBB\nRRBB\n...."],
    ["stretch", "RRBB\nRRBB\nRRBB"],
  ] as const)("%s uses exact nearest sampling and a single undo", (fit, golden) => {
    const project = fixture();
    const before = serializeProject(project);
    const source = image(["RB"]);
    const edit = buildImportHelper(project, target, source, { fit });
    expect(serializeProject(project)).toBe(before);
    expect(source).toEqual(image(["RB"]));
    expect(edit).toEqual(buildImportHelper(project, target, source, { fit }));
    apply(project, edit, () => expect(ascii(buffer(project))).toBe(golden));
  });
  test("contain rounds fitted dimensions once to integer pixels", () => {
    const project = fixture([".....", ".....", ".....", "....."]);
    apply(project, buildImportHelper(project, target, image(["RBR", "BRB"]), {}), () =>
      expect(ascii(buffer(project))).toBe("RRBBR\nRRBBR\nBBRRB\n....."),
    );
  });
  test("clips cel-local offsets, preserves transparent destination bytes and exact positive alpha", () => {
    const project = fixture(["BBBB", "BBBB"]);
    const cel = project.sprites[0]!.cels[0]!;
    cel.x = 9;
    cel.y = -3;
    cel.buffer.data.set([19, 27, 38, 0], 4);
    const source = image(["R.R", "BRB"]);
    source.data.set([201, 5, 7, 1], 8);
    source.data.set([44, 55, 66, 0], 4);
    apply(project, buildImportHelper(project, target, source, { fit: "none", x: -1, y: 0 }), () => {
      const result = project.sprites[0]!.cels[0]!;
      expect([result.x, result.y, result.buffer.width, result.buffer.height]).toEqual([
        9, -3, 4, 2,
      ]);
      expect([...result.buffer.data.slice(0, 8)]).toEqual([0, 0, 255, 255, 201, 5, 7, 1]);
      expect(ascii(result.buffer)).toBe("BRBB\nRBBB");
    });
  });
  test("transparent import leaves existing hidden RGB intact", () => {
    const project = fixture([".."]);
    buffer(project).data.set([19, 27, 38, 0]);
    const edit = buildImportHelper(project, target, image([".R"]), { fit: "none" });
    apply(project, edit, () =>
      expect([...buffer(project).data.slice(0, 4)]).toEqual([19, 27, 38, 0]),
    );
  });
  test.each(["rgba", "indexed"] as const)(
    "creates a missing %s cel at sprite size",
    (colorMode) => {
      const project = fixture(undefined, colorMode);
      project.sprites[0]!.cels = [];
      apply(
        project,
        buildImportHelper(project, target, image(["RB"]), { fit: "none", x: 1, y: 1 }),
        () =>
          expect(ascii(buffer(project))).toBe(
            colorMode === "rgba" ? "....\n.RB.\n...." : "0000\n0120\n0000",
          ),
      );
    },
  );
  test("quantizes RGBA imports to named palette colors without editing the palette", () => {
    const project = fixture(["..."]);
    project.palettes[0]!.colors[1]!.name = "red";
    const source = {
      width: 3,
      height: 1,
      data: Uint8ClampedArray.from([250, 2, 1, 255, 1, 2, 250, 255, 90, 80, 70, 0]),
    };
    const palette = JSON.parse(JSON.stringify(project.palettes));
    apply(project, buildImportHelper(project, target, source, { quantize: true }), () => {
      expect([...buffer(project).data]).toEqual([...colors.R, ...colors.B, ...colors["."]]);
      expect(project.palettes).toEqual(palette);
    });
  });
  test("RGBA quantization supports palettes whose zero entry is opaque", () => {
    const project = fixture(["."]);
    project.palettes[0]!.colors = [
      { r: 255, g: 0, b: 0, a: 255 },
      { r: 0, g: 0, b: 255, a: 255 },
    ];
    apply(project, buildImportHelper(project, target, image(["R"]), { quantize: true }), () =>
      expect([...buffer(project).data]).toEqual(colors.R),
    );
  });
  test("RGBA quantization keeps all 256 opaque candidates and skips transparent matches", () => {
    const project = fixture([".."]);
    project.palettes[0]!.colors = Array.from({ length: 256 }, (_, i) => ({
      r: i === 255 ? 255 : 0,
      g: 0,
      b: i === 255 ? 0 : 255,
      a: 255,
    }));
    project.palettes[0]!.colors[17] = { r: 255, g: 0, b: 0, a: 0 };
    const source = image(["RR"]);
    source.data[7] = 1;
    apply(project, buildImportHelper(project, target, source, { quantize: true }), () =>
      expect([...buffer(project).data]).toEqual([...colors.R, ...colors.R]),
    );
  });
  test("indexed import always reserves zero and uses existing nearest palette colors", () => {
    const project = fixture(["..."], "indexed");
    const source = {
      width: 3,
      height: 1,
      data: Uint8ClampedArray.from([250, 2, 1, 255, 1, 2, 250, 255, 90, 80, 70, 0]),
    };
    apply(project, buildImportHelper(project, target, source, { quantize: false }), () =>
      expect([...buffer(project).data]).toEqual([1, 2, 0]),
    );
  });
  test("linked target edits retain links, each placement offset and one undo", () => {
    const project = fixture(["...."]);
    const sprite = project.sprites[0]!;
    sprite.layers.push(createLayer({ id: "link" }));
    sprite.cels.push(
      createLinkedCel(sprite.cels[0]!, { layerId: "link", frameIndex: 0, x: 7, y: -2 }),
    );
    const linkedTarget = { ...target, layerId: "link" };
    apply(
      project,
      buildImportHelper(project, linkedTarget, image(["R"]), { fit: "none", x: 1 }),
      () => {
        expect(ascii(buffer(project))).toBe(".R..");
        expect(sprite.cels[1]!.buffer.data).toBe(sprite.cels[0]!.buffer.data);
        expect(sprite.cels[1]).toMatchObject({
          x: 7,
          y: -2,
          linkedTo: { layerId: "art", frameIndex: 0 },
        });
      },
    );
  });
  test.each([
    null,
    [],
    { x: 0.5 },
    { y: Infinity },
    { fit: "smooth" },
    { quantize: 1 },
    { path: "image.png" },
    { extra: true },
  ])("rejects strict import options %j", (options) => {
    expect(() => buildImportHelper(fixture(), target, image(["R"]), options)).toThrow();
  });
  test("validates bounded exact RasterImage input before allocation", () => {
    for (const source of [
      { width: 16384, height: 1025, data: new Uint8ClampedArray(4) },
      { width: 1, height: 1, data: new Uint8ClampedArray(3) },
      { width: 1, height: 1, data: new Uint8ClampedArray(new SharedArrayBuffer(4)) },
      { ...image(["R"]), path: "ignored" },
    ])
      expect(() => buildImportHelper(fixture(), target, source, {})).toThrow();
  });
  test("clips a source wider than model dimensions without cloning it into a cel", () => {
    const project = fixture(["...."]);
    const source = { width: 16384, height: 1, data: new Uint8ClampedArray(16384 * 4) };
    source.data.set(colors.R, 16380 * 4);
    apply(project, buildImportHelper(project, target, source, { fit: "none", x: -16380 }), () =>
      expect(ascii(buffer(project))).toBe("R..."),
    );
  });
  test("fitting preserves the existing cel dimensions when they differ from the sprite", () => {
    const project = fixture();
    project.sprites[0]!.cels[0]!.buffer = createRgbaBuffer(2, 1);
    apply(project, buildImportHelper(project, target, image(["RB"]), {}), () =>
      expect(ascii(buffer(project))).toBe("RB"),
    );
  });
  test("a fully clipped import is a no-op without a history entry", () => {
    const project = fixture();
    apply(project, buildImportHelper(project, target, image(["R"]), { x: 4 }), () =>
      expect(ascii(buffer(project))).toBe("....\n....\n...."),
    );
  });
  test("rejects more than 65536 changed pixels before touching the document", () => {
    const project = fixture(Array(257).fill(".".repeat(257)));
    const before = serializeProject(project);
    expect(() => buildImportHelper(project, target, image(["R"]), {})).toThrow(/65536/);
    expect(serializeProject(project)).toBe(before);
  });
});

describe("palette tracing", () => {
  test("RGBA trace changes visible colors while retaining hidden transparent RGB", () => {
    const project = fixture(["..."]);
    buffer(project).data.set([250, 2, 1, 255, 1, 2, 250, 255, 19, 27, 38, 0]);
    const before = serializeProject(project);
    const edit = buildTraceHelper(project, target);
    expect(serializeProject(project)).toBe(before);
    apply(project, edit, () =>
      expect([...buffer(project).data]).toEqual([...colors.R, ...colors.B, 19, 27, 38, 0]),
    );
  });
  test("indexed trace uses nearest canonical visible index and preserves hidden transparent indices", () => {
    const project = fixture(["..."], "indexed");
    project.palettes[0]!.colors.push({ r: 255, g: 0, b: 0, a: 255 }, { r: 77, g: 88, b: 99, a: 0 });
    buffer(project).data.set([3, 4, 2]);
    apply(project, buildTraceHelper(project, target), () =>
      expect([...buffer(project).data]).toEqual([1, 4, 2]),
    );
  });
  test("tracing requires an existing cel", () => {
    const project = fixture();
    project.sprites[0]!.cels = [];
    expect(() => buildTraceHelper(project, target)).toThrow();
  });
});

describe("deterministic templates", () => {
  test.each([
    [
      "character",
      [
        "................",
        "................",
        "..############..",
        "..#.#...#..#.#..",
        "..#.#...#..#.#..",
        "..#.########.#..",
        "..#.....#....#..",
        "..#.....#....#..",
        "..#.....#....#..",
        "..#.....#....#..",
        "..#.....#....#..",
        "..#.....#....#..",
        "..############..",
        "..############..",
        "................",
        "................",
      ],
    ],
    [
      "tile",
      [
        "################",
        "#..............#",
        "#.############.#",
        "#.#.....#....#.#",
        "#.#.....#....#.#",
        "#.#.....#....#.#",
        "#.#.....#....#.#",
        "#.#.....#....#.#",
        "#.############.#",
        "#.#.....#....#.#",
        "#.#.....#....#.#",
        "#.#.....#....#.#",
        "#.#.....#....#.#",
        "#.############.#",
        "#..............#",
        "################",
      ],
    ],
    [
      "ui-button",
      [
        "................",
        "................",
        "..############..",
        "..#.....#....#..",
        "..############..",
        "..#.....#....#..",
        "..#.....#....#..",
        "..#.....#....#..",
        "..############..",
        "..#.....#....#..",
        "..#.....#....#..",
        "..############..",
        "..#.....#....#..",
        "..############..",
        "................",
        "................",
      ],
    ],
  ] as const)("%s guide geometry matches its literal grid", (kind, golden) => {
    const project = fixture();
    apply(project, buildTemplateHelper(project, { ...templateOptions, kind }), () => {
      expect(ascii(project.sprites[1]!.cels[1]!.buffer).replaceAll("R", "#")).toBe(
        golden.join("\n"),
      );
    });
  });
  test("icon guide geometry is an original exact integer grid", () => {
    const project = fixture();
    apply(project, buildTemplateHelper(project, { ...templateOptions, kind: "icon" }), () => {
      const guide = project.sprites[1]!.cels[1]!.buffer;
      expect(ascii(guide).replaceAll("R", "#")).toBe(
        [
          "................",
          "................",
          "..############..",
          "..#.....#....#..",
          "..#.....#....#..",
          "..#.....#....#..",
          "..#.....#....#..",
          "..#.....#....#..",
          "..############..",
          "..#.....#....#..",
          "..#.....#....#..",
          "..#.....#....#..",
          "..#.....#....#..",
          "..############..",
          "................",
          "................",
        ].join("\n"),
      );
    });
  });
  test.each(["character", "tile", "icon", "ui-button"] as const)(
    "%s has blank art and visible non-exporting guides in one undo",
    (kind) => {
      const project = fixture();
      const before = serializeProject(project);
      const edit = buildTemplateHelper(project, { ...templateOptions, kind });
      expect(edit).toEqual(buildTemplateHelper(project, { ...templateOptions, kind }));
      expect(serializeProject(project)).toBe(before);
      apply(project, edit, () => {
        const sprite = project.sprites[1]!;
        expect(sprite).toMatchObject({
          id: "template",
          width: 16,
          height: 16,
          paletteId: "palette",
          colorMode: "rgba",
        });
        expect(sprite.cels[0]!.buffer.data.every((byte) => byte === 0)).toBe(true);
        expect(sprite.layers[1]).toMatchObject({
          id: "template-guide",
          visible: true,
          isGuide: true,
        });
        expect(new Compositor().composite(sprite, 0).data.some((byte) => byte !== 0)).toBe(true);
        expect(decodePng(exportPng(project, "template")).data.every((byte) => byte === 0)).toBe(
          true,
        );
        expect(
          renderFrames(project, "template", { layerIds: ["template-guide"] })[0]!.image.data.every(
            (byte) => byte === 0,
          ),
        ).toBe(true);
        expect(serializeProject(decodeNative(encodeNative(project)))).toBe(
          serializeProject(project),
        );
      });
    },
  );
  test.each([16, 32, 64] as const)(
    "indexed %s template uses the existing palette and no generated identity",
    (size) => {
      const project = fixture();
      apply(
        project,
        buildTemplateHelper(project, {
          ...templateOptions,
          size,
          colorMode: "indexed",
          name: "Player",
        }),
        () => {
          const sprite = project.sprites[1]!;
          expect(sprite.name).toBe("Player");
          expect(sprite.width).toBe(size);
          expect(sprite.cels[0]!.buffer.colorMode).toBe("indexed");
          expect(sprite.cels[0]!.buffer.data.every((byte) => byte === 0)).toBe(true);
          expect(sprite.cels[1]!.buffer.data.some((byte) => byte > 0)).toBe(true);
          expect(project.palettes).toHaveLength(1);
        },
      );
    },
  );
  test.each([
    { spriteId: "project" },
    { layerId: "palette" },
    { guideLayerId: "art" },
    { guideLayerId: "template-art" },
    { paletteId: "missing" },
    { size: 24 },
    { kind: "unknown" },
    { extra: true },
  ])("rejects template identities or options %j", (changes) => {
    expect(() => buildTemplateHelper(fixture(), { ...templateOptions, ...changes })).toThrow();
  });
  test("indexed template rejects all-transparent palettes without editing them", () => {
    const project = fixture();
    project.palettes[0]!.colors.splice(1);
    const before = serializeProject(project);
    expect(() =>
      buildTemplateHelper(project, { ...templateOptions, colorMode: "indexed" }),
    ).toThrow();
    expect(serializeProject(project)).toBe(before);
  });
});

describe("sprite placement", () => {
  function withSource(colorMode: ColorMode = "rgba") {
    const project = fixture(["BBBB", "BBBB", "BBBB"], colorMode);
    project.sprites.push(
      createSprite({
        id: "source",
        width: 3,
        height: 2,
        paletteId: "palette",
        layers: [
          createLayer({ id: "source-art" }),
          createLayer({ id: "source-guide", isGuide: true }),
        ],
        cels: [
          createCel({
            layerId: "source-art",
            frameIndex: 0,
            x: 1,
            buffer: createRgbaBuffer(2, 2, image(["R.", ".R"]).data),
          }),
          createCel({
            layerId: "source-guide",
            frameIndex: 0,
            buffer: createRgbaBuffer(3, 2, image(["RRR", "RRR"]).data),
          }),
        ],
      }),
    );
    return project;
  }
  test.each(["rgba", "indexed"] as const)(
    "places the visible artwork composite in cel-local %s pixels, clips and keeps source intact",
    (colorMode) => {
      const project = withSource(colorMode);
      const sourceBefore = serializeProject(project);
      project.sprites[0]!.cels[0]!.x = 20;
      const edit = buildPlaceSpriteHelper(project, target, {
        sourceSpriteId: "source",
        x: -1,
        y: 1,
      });
      apply(project, edit, () => {
        expect(ascii(buffer(project))).toBe(
          colorMode === "rgba" ? "BBBB\nRBBB\nBRBB" : "2222\n1222\n2122",
        );
        expect(project.sprites[0]!.cels[0]!.x).toBe(20);
        expect(JSON.parse(serializeProject(project)).sprites[1]).toEqual(
          JSON.parse(sourceBefore).sprites[1],
        );
      });
    },
  );
  test("same-sprite placement reads a snapshot, not pixels already overlaid", () => {
    const project = fixture(["R..."]);
    apply(
      project,
      buildPlaceSpriteHelper(project, target, { sourceSpriteId: "sprite", x: 1, y: 0 }),
      () => expect(ascii(buffer(project))).toBe("RR.."),
    );
  });
  test("missing destination cel is allowed and source frame is explicit", () => {
    const project = withSource();
    project.sprites[0]!.cels = [];
    project.sprites[1]!.frames.push({ index: 1, durationMs: 100 });
    project.sprites[1]!.cels.push(
      createCel({
        layerId: "source-art",
        frameIndex: 1,
        buffer: createRgbaBuffer(1, 1, image(["R"]).data),
      }),
    );
    apply(
      project,
      buildPlaceSpriteHelper(project, target, {
        sourceSpriteId: "source",
        sourceFrame: 1,
        x: 1,
        y: 0,
      }),
      () => expect(ascii(buffer(project))).toBe(".R..\n....\n...."),
    );
  });
  test.each([
    { sourceSpriteId: "missing", x: 0, y: 0 },
    { sourceSpriteId: "source", sourceFrame: 1, x: 0, y: 0 },
    { sourceSpriteId: "source", x: 0.5, y: 0 },
    { sourceSpriteId: "source", x: 0 },
    { sourceSpriteId: "source", x: 0, y: 0, extra: true },
  ])("rejects invalid placement %j", (options) => {
    expect(() => buildPlaceSpriteHelper(withSource(), target, options)).toThrow();
  });
});

describe("asset helper target validation", () => {
  test.each([
    { ...target, spriteId: "missing" },
    { ...target, layerId: "missing" },
    { ...target, frameIndex: 99 },
    { ...target, frameIndex: 0.5 },
    { ...target, extra: true },
  ])("rejects stale or malformed target %j", (input) => {
    expect(() => buildImportHelper(fixture(), input, image(["R"]), {})).toThrow();
    expect(() => buildTraceHelper(fixture(), input)).toThrow();
    expect(() =>
      buildPlaceSpriteHelper(fixture(), input, { sourceSpriteId: "sprite", x: 0, y: 0 }),
    ).toThrow();
  });
  test("locked ancestors and linked dependents reject without live changes", () => {
    for (const linked of [false, true]) {
      const project = fixture(["...."]);
      const sprite = project.sprites[0]!;
      if (linked) {
        sprite.layers.push(createLayer({ id: "link", locked: true }));
        sprite.cels.push(createLinkedCel(sprite.cels[0]!, { layerId: "link", frameIndex: 0 }));
      } else {
        sprite.layers.push(createLayer({ id: "group", type: "group", locked: true }));
        sprite.layers[0]!.parentId = "group";
      }
      const before = serializeProject(project);
      expect(() => buildImportHelper(project, target, image(["R"]), {})).toThrow(/locked/i);
      expect(serializeProject(project)).toBe(before);
    }
  });
});
