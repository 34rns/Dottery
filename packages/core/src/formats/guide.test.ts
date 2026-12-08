/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the referenced records. */
import { describe, expect, test } from "vitest";
import { History } from "../commands/index.js";
import { Compositor } from "../compositor/index.js";
import { cloneProject } from "../model/clone.js";
import {
  createCel,
  createLayer,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import { serializeProject } from "../model/serialization.js";
import { exportGif } from "./animation.js";
import { exportPng, renderFrames } from "./export.js";
import { decodeNative, encodeNative } from "./native.js";
import { decodePng } from "./png.js";
import { exportSpriteSheet } from "./sheet.js";

function fixture() {
  return createProject({
    id: "project",
    createdAt: "2026-12-08T00:00:00.000Z",
    palettes: [{ id: "palette", name: "Palette", colors: [{ r: 0, g: 0, b: 0, a: 0 }] }],
    sprites: [
      createSprite({
        id: "sprite",
        width: 2,
        height: 1,
        paletteId: "palette",
        layers: [createLayer({ id: "art" }), createLayer({ id: "guide", isGuide: true })],
        cels: [
          createCel({
            layerId: "art",
            frameIndex: 0,
            buffer: createRgbaBuffer(2, 1, Uint8ClampedArray.from([255, 0, 0, 255, 0, 0, 0, 0])),
          }),
          createCel({
            layerId: "guide",
            frameIndex: 0,
            buffer: createRgbaBuffer(
              2,
              1,
              Uint8ClampedArray.from([0, 0, 255, 255, 0, 0, 255, 255]),
            ),
          }),
        ],
      }),
    ],
  });
}

describe("non-exporting guide layers", () => {
  test.each(["flatten", "guide-on-art", "art-on-guide"] as const)(
    "rejects %s baking that loses guide/art separation without changing exports or history",
    (kind) => {
      const project = fixture();
      if (kind === "art-on-guide") project.sprites[0]!.layers.reverse();
      const before = serializeProject(project);
      const exported = exportPng(project, "sprite");
      const history = new History(project);
      const command =
        kind === "flatten"
          ? { type: "Flatten", params: { spriteId: "sprite", layerId: "flat" } }
          : {
              type: "MergeDown",
              params: { spriteId: "sprite", layerId: kind === "guide-on-art" ? "guide" : "art" },
            };
      expect(() => history.execute(command)).toThrow(/guide/i);
      expect(serializeProject(project)).toBe(before);
      expect(exportPng(project, "sprite")).toEqual(exported);
      expect(history.undoCount).toBe(0);
    },
  );

  test("visible guides display in the editor but PNG and sheets contain exact artwork", () => {
    const project = fixture();
    const before = serializeProject(project);
    expect([...new Compositor().composite(project.sprites[0]!, 0).data]).toEqual([
      0, 0, 255, 255, 0, 0, 255, 255,
    ]);
    const artwork = [255, 0, 0, 255, 0, 0, 0, 0];
    expect([...decodePng(exportPng(project, "sprite")).data]).toEqual(artwork);
    expect([...exportSpriteSheet(project, "sprite").image.data]).toEqual(artwork);
    expect(serializeProject(project)).toBe(before);
  });

  test("explicit guide selection still exports transparency", () => {
    const project = fixture();
    expect([...renderFrames(project, "sprite", { layerIds: ["guide"] })[0]!.image.data]).toEqual(
      Array(8).fill(0),
    );
    expect([
      ...renderFrames(project, "sprite", { layerIds: ["art", "guide"] })[0]!.image.data,
    ]).toEqual([255, 0, 0, 255, 0, 0, 0, 0]);
  });

  test("guide groups cannot leak descendants through default or explicit selection", () => {
    const project = fixture();
    const sprite = project.sprites[0]!;
    sprite.layers[1]!.isGuide = false;
    sprite.layers[1]!.parentId = "guide-group";
    sprite.layers.splice(1, 0, createLayer({ id: "guide-group", type: "group", isGuide: true }));
    for (const layerIds of [undefined, ["guide"], ["guide-group"], ["art", "guide"]]) {
      const options = layerIds ? { layerIds } : {};
      const data = [...renderFrames(project, "sprite", options)[0]!.image.data];
      expect(data).toEqual(
        layerIds?.length === 1 ? Array(8).fill(0) : [255, 0, 0, 255, 0, 0, 0, 0],
      );
    }
  });

  test("GIF bytes equal artwork-only encoding even when guides are explicitly selected", () => {
    const project = fixture();
    const reference = cloneProject(project);
    reference.sprites[0]!.layers[1]!.visible = false;
    expect(exportGif(project, "sprite")).toEqual(exportGif(reference, "sprite"));
    expect(exportGif(project, "sprite", { layerIds: ["art", "guide"] })).toEqual(
      exportGif(reference, "sprite"),
    );
  });

  test("native preserves visible guide flags and exact pixels", () => {
    const project = fixture();
    expect(serializeProject(decodeNative(encodeNative(project)))).toBe(serializeProject(project));
  });

  test("SetLayerProperties changes guide status with one reversible history entry", () => {
    const project = fixture();
    const before = serializeProject(project);
    const history = new History(project);
    history.execute({
      type: "SetLayerProperties",
      params: { spriteId: "sprite", layerId: "art", isGuide: true },
    });
    expect(project.sprites[0]!.layers[0]!.isGuide).toBe(true);
    expect([...renderFrames(project, "sprite")[0]!.image.data]).toEqual(Array(8).fill(0));
    expect(history.undoCount).toBe(1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });
});
