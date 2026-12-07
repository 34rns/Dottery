/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the asserted records. */
import {
  createCel,
  createIndexedBuffer,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  type Project,
  serializeProject,
} from "@dottery/core";
import { History } from "@dottery/core/commands";
import { compositeLayers } from "@dottery/core/compositor";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { LayersPanel } from "./LayersPanel.js";
import {
  addLayerAction,
  deleteLayerAction,
  duplicateLayerAction,
  layerRows,
  layerThumbnail,
  mergeLayerAction,
  moveLayerAction,
  parentLayerAction,
  propertyLayerAction,
  renameLayerAction,
  reorderLayerAction,
  submitLayerAction,
} from "./layers.js";

const red = { r: 255, g: 0, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 255 };
const zero = { r: 0, g: 0, b: 0, a: 0 };

function fixture(mode: "rgba" | "indexed" = "rgba") {
  const palette = createPalette({ id: "palette", colors: [zero, red, blue] });
  const pixel = (index: number) =>
    mode === "indexed"
      ? createIndexedBuffer(1, 1, new Uint8Array([index]))
      : createRgbaBuffer(
          1,
          1,
          new Uint8ClampedArray(index === 1 ? [255, 0, 0, 255] : [0, 0, 255, 255]),
        );
  const owner = createCel({ layerId: "ink", frameIndex: 0, x: 1, buffer: pixel(1) });
  const project = createProject({
    id: "project",
    palettes: [palette],
    sprites: [
      createSprite({
        id: "sprite",
        width: 3,
        height: 2,
        paletteId: palette.id,
        colorMode: mode,
        layers: [
          createLayer({ id: "bottom", name: "Bottom" }),
          createLayer({ id: "group", name: "Group", type: "group" }),
          createLayer({ id: "ink", name: "Ink", parentId: "group" }),
          createLayer({ id: "nested", name: "Nested", type: "group", parentId: "group" }),
          createLayer({ id: "link", name: "Link", parentId: "nested" }),
          createLayer({ id: "top", name: "Top" }),
        ],
        cels: [
          createCel({ layerId: "bottom", frameIndex: 0, buffer: pixel(2) }),
          owner,
          createLinkedCel(owner, { layerId: "link", frameIndex: 0, x: 2, y: 1 }),
          createCel({ layerId: "top", frameIndex: 0, buffer: pixel(1) }),
        ],
      }),
    ],
  });
  return { project, history: new History(project) };
}
function sprite(project: Project) {
  const value = project.sprites[0];
  if (!value) throw new Error("Missing fixture sprite");
  return value;
}
function layer(project: Project, id: string) {
  const value = sprite(project).layers.find((entry) => entry.id === id);
  if (!value) throw new Error(`Missing fixture layer ${id}`);
  return value;
}
function pixels(project: Project, id: string) {
  return [...compositeLayers(sprite(project), 0, [id], { palette: project.palettes[0] }).data];
}

describe("Layers panel command generation", () => {
  test("new layers target the active animation frame without creating a frame-zero cel", () => {
    const { project, history } = fixture();
    history.execute({ type: "AddFrame", params: { spriteId: "sprite" } });
    const action = addLayerAction(sprite(project), "image", undefined, 1);
    history.execute(action.command);
    expect(
      sprite(project)
        .cels.filter((cel) => cel.layerId === action.selectId)
        .map((cel) => cel.frameIndex),
    ).toEqual([1]);
    history.undo();
    expect(sprite(project).layers.some((layer) => layer.id === action.selectId)).toBe(false);
  });
  test.each(["rgba", "indexed"] as const)(
    "new %s layers have paintable transparent frame-zero cels in one undo step",
    (mode) => {
      const { project, history } = fixture(mode);
      const before = serializeProject(project);
      const action = addLayerAction(sprite(project), "image");
      expect(action.command.type).toBe("Batch");
      const id = action.selectId;
      history.execute(action.command);
      const cel = sprite(project).cels.find((entry) => entry.layerId === id);
      expect(cel).toMatchObject({
        frameIndex: 0,
        x: 0,
        y: 0,
        buffer: { width: 3, height: 2, colorMode: mode },
      });
      expect([...cel!.buffer.data]).toEqual(new Array(mode === "rgba" ? 24 : 6).fill(0));
      expect(history.undoCount).toBe(1);
      const after = serializeProject(project);
      history.undo();
      expect(serializeProject(project)).toBe(before);
      history.redo();
      expect(serializeProject(project)).toBe(after);
      history.execute({
        type: "SetPixels",
        params: {
          target: { spriteId: "sprite", layerId: id!, frameIndex: 0 },
          pixels: [{ x: 0, y: 0, color: mode === "rgba" ? red : 1 }],
        },
      });
      expect(pixels(project, id!).slice(0, 4)).toEqual([255, 0, 0, 255]);
    },
  );

  test("groups add without cels and image children add under their selected parent", () => {
    const { project, history } = fixture();
    const before = serializeProject(project);
    const group = addLayerAction(sprite(project), "group", "group");
    history.execute(group.command);
    expect(layer(project, group.selectId!)).toMatchObject({ type: "group", parentId: "group" });
    expect(sprite(project).cels.some((cel) => cel.layerId === group.selectId)).toBe(false);
    history.execute(addLayerAction(sprite(project), "image", group.selectId).command);
    expect(sprite(project).layers.at(-1)?.parentId).toBe(group.selectId);
    history.undo();
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  test.each(["rgba", "indexed"] as const)(
    "duplicate %s subtree maps every ID and preserves independent owner/link pixels",
    (mode) => {
      const { project, history } = fixture(mode);
      const before = serializeProject(project);
      const action = duplicateLayerAction(sprite(project), "group");
      expect(action.command.type).toBe("DuplicateLayer");
      if (action.command.type !== "DuplicateLayer") throw new Error("Expected duplicate command");
      const ids = new Map(action.command.params.ids.map(({ sourceId, id }) => [sourceId, id]));
      expect([...ids.keys()].sort()).toEqual(["group", "ink", "link", "nested"]);
      expect(new Set(ids.values()).size).toBe(4);
      history.execute(action.command);
      expect(action.selectId).toBe(ids.get("group"));
      expect(layer(project, ids.get("group")!)).toMatchObject({ name: "Group copy" });
      expect(layer(project, ids.get("link")!).parentId).toBe(ids.get("nested"));
      expect(layer(project, ids.get("nested")!).parentId).toBe(ids.get("group"));
      const cels = sprite(project).cels;
      const owner = cels.find((cel) => cel.layerId === ids.get("ink"))!;
      const link = cels.find((cel) => cel.layerId === ids.get("link"))!;
      expect(link).toMatchObject({
        x: 2,
        y: 1,
        linkedTo: { layerId: owner.layerId, frameIndex: 0 },
      });
      expect(link.buffer).toBe(owner.buffer);
      expect(owner.buffer.data).not.toBe(cels.find((cel) => cel.layerId === "ink")!.buffer.data);
      expect(pixels(project, ids.get("group")!)).toEqual(pixels(project, "group"));
      const second = duplicateLayerAction(sprite(project), "group");
      if (second.command.type !== "DuplicateLayer") throw new Error("Expected duplicate command");
      expect(second.command.params.ids.some(({ id }) => [...ids.values()].includes(id))).toBe(
        false,
      );
      history.undo();
      expect(serializeProject(project)).toBe(before);
    },
  );

  test("duplicate image linked outside the subtree becomes an independent owner", () => {
    const { project, history } = fixture();
    const action = duplicateLayerAction(sprite(project), "link");
    history.execute(action.command);
    const cel = sprite(project).cels.find((entry) => entry.layerId === action.selectId)!;
    expect(cel.linkedTo).toBeUndefined();
    expect([...cel.buffer.data]).toEqual([255, 0, 0, 255]);
    expect(cel.buffer.data).not.toBe(
      sprite(project).cels.find((entry) => entry.layerId === "ink")!.buffer.data,
    );
  });

  test("duplicate keeps maximum-length names valid", () => {
    const { project, history } = fixture();
    history.execute(renameLayerAction(sprite(project), "top", "X".repeat(256)).command);
    const action = duplicateLayerAction(sprite(project), "top");
    history.execute(action.command);
    expect(layer(project, action.selectId!).name).toBe(`${"X".repeat(251)} copy`);
  });

  test("tree rows show top siblings first and collapse only their descendants", () => {
    const { project } = fixture();
    expect(
      layerRows(sprite(project), new Set()).map(({ layer, depth }) => [layer.id, depth]),
    ).toEqual([
      ["top", 0],
      ["group", 0],
      ["nested", 1],
      ["link", 2],
      ["ink", 1],
      ["bottom", 0],
    ]);
    expect(layerRows(sprite(project), new Set(["group"])).map(({ layer }) => layer.id)).toEqual([
      "top",
      "group",
      "bottom",
    ]);
  });

  test("group thumbnails use exact integer nearest pixels and hidden groups stay transparent", () => {
    const { project, history } = fixture();
    const before = serializeProject(project);
    const image = layerThumbnail(sprite(project), project.palettes[0]!, "group");
    const at = (x: number, y: number) => [
      ...image.data.slice((y * 32 + x) * 4, (y * 32 + x) * 4 + 4),
    ];
    expect([image.width, image.height]).toEqual([32, 32]);
    expect(at(10, 6)).toEqual([0, 0, 0, 0]);
    expect(at(11, 6)).toEqual([255, 0, 0, 255]);
    expect(at(20, 15)).toEqual([255, 0, 0, 255]);
    expect(at(21, 16)).toEqual([255, 0, 0, 255]);
    expect(at(0, 0)).toEqual([0, 0, 0, 0]);
    expect(serializeProject(project)).toBe(before);
    history.execute(propertyLayerAction(sprite(project), "group", { visible: false }).command);
    expect(
      layerThumbnail(sprite(project), project.palettes[0]!, "group").data.every(
        (byte) => byte === 0,
      ),
    ).toBe(true);
  });

  test("up/down moves follow sibling stacking, retain group children and undo exactly", () => {
    const { project, history } = fixture();
    const before = serializeProject(project);
    history.execute(moveLayerAction(sprite(project), "group", "up")!.command);
    expect(layerRows(sprite(project), new Set()).map(({ layer }) => layer.id)).toEqual([
      "group",
      "nested",
      "link",
      "ink",
      "top",
      "bottom",
    ]);
    expect(moveLayerAction(sprite(project), "group", "up")).toBeUndefined();
    expect(layer(project, "link").parentId).toBe("nested");
    history.undo();
    expect(serializeProject(project)).toBe(before);
    history.execute(moveLayerAction(sprite(project), "top", "down")!.command);
    expect(
      layerRows(sprite(project), new Set())
        .filter(({ depth }) => depth === 0)
        .map(({ layer }) => layer.id),
    ).toEqual(["group", "top", "bottom"]);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    expect(moveLayerAction(sprite(project), "bottom", "down")).toBeUndefined();
  });

  test("drag reorder uses the destination sibling parent and actual composited order", () => {
    const { project, history } = fixture();
    const before = serializeProject(project);
    history.execute(reorderLayerAction(sprite(project), "bottom", "top")!.command);
    expect(compositeLayers(sprite(project), 0, ["top", "bottom"]).data.slice(0, 4)).toEqual(
      new Uint8ClampedArray([0, 0, 255, 255]),
    );
    history.undo();
    expect(serializeProject(project)).toBe(before);
    history.execute(reorderLayerAction(sprite(project), "top", "ink")!.command);
    expect(layer(project, "top").parentId).toBe("group");
    expect(reorderLayerAction(sprite(project), "top", "top")).toBeUndefined();
  });

  test("parent select groups/unparents with one command and core rejects cycles atomically", () => {
    const { project, history } = fixture();
    const before = serializeProject(project);
    history.execute(parentLayerAction(sprite(project), "top", "nested").command);
    expect(layer(project, "top").parentId).toBe("nested");
    history.undo();
    expect(serializeProject(project)).toBe(before);
    expect(() =>
      history.execute(parentLayerAction(sprite(project), "group", "nested").command),
    ).toThrow(/cyclic/);
    expect(serializeProject(project)).toBe(before);
    history.execute(parentLayerAction(sprite(project), "ink", null).command);
    expect(layer(project, "ink").parentId).toBeUndefined();
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  test("rename, eye, opacity and blend changes preserve bytes and reverse exactly", () => {
    const { project, history } = fixture();
    const before = serializeProject(project);
    history.execute(renameLayerAction(sprite(project), "ink", "  Outline  ").command);
    expect(layer(project, "ink").name).toBe("Outline");
    history.execute(
      propertyLayerAction(sprite(project), "group", {
        visible: false,
        opacity: 72,
        blendMode: "screen",
      }).command,
    );
    expect(pixels(project, "group").every((byte) => byte === 0)).toBe(true);
    expect([...sprite(project).cels.find((cel) => cel.layerId === "ink")!.buffer.data]).toEqual([
      255, 0, 0, 255,
    ]);
    history.undo();
    history.undo();
    expect(serializeProject(project)).toBe(before);
    expect(() => history.execute(renameLayerAction(sprite(project), "ink", " ").command)).toThrow();
    expect(serializeProject(project)).toBe(before);
  });

  test("group locks protect linked pixels, merge and delete, and failed add selects nothing", () => {
    const { project, history } = fixture();
    history.execute(propertyLayerAction(sprite(project), "group", { locked: true }).command);
    const locked = serializeProject(project);
    expect(() =>
      history.execute({
        type: "SetPixels",
        params: {
          target: { spriteId: "sprite", layerId: "ink", frameIndex: 0 },
          pixels: [{ x: 0, y: 0, color: blue }],
        },
      }),
    ).toThrow(/locked/);
    expect(() => history.execute(deleteLayerAction(sprite(project), "group").command)).toThrow(
      /locked/,
    );
    const selected: string[] = [];
    expect(() =>
      submitLayerAction(
        addLayerAction(sprite(project), "image", "group"),
        (command) => {
          history.execute(command);
        },
        (id) => selected.push(id),
      ),
    ).toThrow(/locked/);
    expect(selected).toEqual([]);
    expect(serializeProject(project)).toBe(locked);
    history.execute(renameLayerAction(sprite(project), "ink", "Metadata allowed").command);
    expect(layer(project, "ink").name).toBe("Metadata allowed");
    history.undo();
    history.undo();
    expect(layer(project, "group").locked).toBe(false);
  });

  test("delete chooses a surviving target and restores the complete subtree on undo", () => {
    const { project, history } = fixture();
    const before = serializeProject(project);
    const action = deleteLayerAction(sprite(project), "group");
    history.execute(action.command);
    expect(sprite(project).layers.map((layer) => layer.id)).toEqual(["bottom", "top"]);
    expect(sprite(project).layers.some((layer) => layer.id === action.selectId)).toBe(true);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  test("deleting the final layer is rejected without state or history changes", () => {
    const { project, history } = fixture();
    for (const id of ["group", "top"])
      history.execute(deleteLayerAction(sprite(project), id).command);
    const before = serializeProject(project);
    const undoCount = history.undoCount;
    expect(() => history.execute(deleteLayerAction(sprite(project), "bottom").command)).toThrow(
      /final layer/,
    );
    expect(serializeProject(project)).toBe(before);
    expect(history.undoCount).toBe(undoCount);
  });

  test.each(["rgba", "indexed"] as const)(
    "merge down bakes exact %s pixels, selects lower image and undoes",
    (mode) => {
      const { project, history } = fixture(mode);
      history.execute(parentLayerAction(sprite(project), "top", "group").command);
      history.execute(moveLayerAction(sprite(project), "top", "down")!.command);
      const before = serializeProject(project);
      const expected = [
        ...compositeLayers(sprite(project), 0, ["ink", "top"], { palette: project.palettes[0] })
          .data,
      ];
      const action = mergeLayerAction(sprite(project), "top");
      expect(action?.selectId).toBe("ink");
      history.execute(action!.command);
      expect(sprite(project).layers.some((layer) => layer.id === "top")).toBe(false);
      expect(pixels(project, "ink")).toEqual(expected);
      history.undo();
      expect(serializeProject(project)).toBe(before);
      expect(mergeLayerAction(sprite(project), "nested")).toBeUndefined();
      history.execute(propertyLayerAction(sprite(project), "group", { locked: true }).command);
      expect(() => history.execute(mergeLayerAction(sprite(project), "top")!.command)).toThrow(
        /locked/,
      );
    },
  );

  test("selection runs only after successful synchronous command submission", () => {
    const { project, history } = fixture();
    const action = addLayerAction(sprite(project), "image");
    let active = "top";
    submitLayerAction(
      action,
      (command) => {
        history.execute(command);
      },
      (id) => {
        expect(sprite(project).layers.some((layer) => layer.id === id)).toBe(true);
        active = id;
      },
    );
    expect(active).toBe(action.selectId);
    expect(history.undoCount).toBe(1);
  });

  test("panel exposes native labeled controls, all seven blend modes and active selection", () => {
    const { project, history } = fixture();
    const html = renderToStaticMarkup(
      createElement(LayersPanel, {
        sprite: sprite(project),
        palette: project.palettes[0]!,
        activeId: "ink",
        revision: 0,
        onCommand: (command) => {
          history.execute(command);
        },
        onSelect: () => {
          throw new Error("Rendering must not select a layer");
        },
        error: (message) => {
          throw new Error(message);
        },
      }),
    );
    for (const label of [
      "Layers",
      "Layer opacity",
      "Layer blend mode",
      "Parent group",
      "Rename layer",
      "Add image layer",
      "Add group",
      "Duplicate layer",
      "Delete layer",
      "Merge down",
      "Move layer up",
      "Move layer down",
      "Hide Ink",
      "Lock Ink",
    ])
      expect(html).toContain(`aria-label="${label}"`);
    for (const blend of ["normal", "multiply", "screen", "overlay", "add", "subtract", "erase"])
      expect(html).toContain(`value="${blend}"`);
    expect(html).toMatch(
      /<button(?=[^>]*aria-label="Select Ink")(?=[^>]*aria-pressed="true")[^>]*>/,
    );
    expect(history.undoCount).toBe(0);
  });
});
