/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixture records. */
import {
  createCel,
  createIndexedBuffer,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createSprite,
  type Project,
  serializeProject,
} from "@dottery/core";
import { type CelTarget, type CommandData, History } from "@dottery/core/commands";
import type { RasterImage } from "@dottery/core/formats";
import { fromAscii, toAscii } from "@dottery/core/raster";
import { createSelection, rectangleSelection, selectionContains } from "@dottery/core/selection";
import { describe, expect, test } from "vitest";
import { createSelectionEditor } from "./editor.js";

const Z = { r: 0, g: 0, b: 0, a: 0 };
const R = { r: 255, g: 0, b: 0, a: 255 };
const B = { r: 0, g: 0, b: 255, a: 255 };
const H = { r: 9, g: 8, b: 7, a: 0 };
const legend = { ".": Z, R, B, H };
const initialTarget = { spriteId: "sprite", layerId: "ink", frameIndex: 0 };
function fixture(rows = "R.B..\n.....", indexed = false, offset = { x: 0, y: 0 }) {
  const buffer = indexed
    ? createIndexedBuffer(
        rows.split("\n")[0]!.length,
        rows.split("\n").length,
        new Uint8Array(
          [...rows.replaceAll("\n", "")].map((c) => (c === "R" ? 1 : c === "B" ? 2 : 0)),
        ),
      )
    : fromAscii(rows, legend, "rgba");
  return createProject({
    id: "project",
    palettes: [createPalette({ id: "palette", colors: [Z, R, B, R] })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 5,
        height: 2,
        colorMode: indexed ? "indexed" : "rgba",
        paletteId: "palette",
        layers: [createLayer({ id: "ink" })],
        cels: [createCel({ layerId: "ink", frameIndex: 0, ...offset, buffer })],
      }),
    ],
  });
}
function setup(project: Project = fixture()) {
  const history = new History(project);
  const errors: string[] = [];
  const commands: CommandData[] = [];
  const activated: CelTarget[] = [];
  let target: CelTarget = { ...initialTarget };
  let changes = 0;
  const editor = createSelectionEditor({
    project,
    getTarget: () => target,
    commit(command, label) {
      history.execute(command, { label });
      commands.push(command);
    },
    changed() {
      changes++;
    },
    error(message) {
      errors.push(message);
    },
    activate(value) {
      activated.push(value);
      target = value;
    },
  });
  return {
    project,
    history,
    editor,
    errors,
    commands,
    activated,
    setTarget(value: CelTarget) {
      target = value;
    },
    get changes() {
      return changes;
    },
  };
}
function ascii(image: RasterImage | null) {
  return image ? toAscii({ ...image, colorMode: "rgba" }, legend) : null;
}
function pixels(project: Project) {
  return project.sprites[0]!.cels[0]!.buffer;
}
const mask = (x: number, y: number, width: number, height = 1) =>
  rectangleSelection(5, 2, { x, y, width, height });

describe("P11 selection editor", () => {
  test("selection move previews retain visible guides before commit", () => {
    const project = fixture();
    project.sprites[0]!.layers.push(createLayer({ id: "guide", isGuide: true }));
    project.sprites[0]!.cels.push(
      createCel({
        layerId: "guide",
        frameIndex: 0,
        buffer: fromAscii(".....\n....B", legend, "rgba"),
      }),
    );
    const s = setup(project);
    s.editor.select(mask(0, 0, 1));
    s.editor.move(1, 0);
    expect(ascii(s.editor.preview)).toBe(".RB..\n....B");
    expect(s.errors).toEqual([]);
    s.editor.commit();
    expect(project.sprites[0]!.layers.find((layer) => layer.id === "guide")?.isGuide).toBe(true);
    expect(s.history.undoCount).toBe(1);
  });

  test("copy owns trimmed hidden RGBA and membership; empty selection selects nothing", () => {
    const s = setup(fixture(".RH..\n....."));
    const selected = mask(1, 0, 2);
    s.editor.select(selected);
    selected.data.fill(0);
    const image = s.editor.copy()!;
    expect([image.width, image.height, ...image.data]).toEqual([2, 1, 255, 0, 0, 255, 9, 8, 7, 0]);
    image.data.fill(0);
    expect(s.editor.hasClipboard).toBe(true);
    s.editor.select(createSelection(5, 2));
    expect(s.editor.copy()).toBeNull();
    expect(s.editor.cut()).toBeNull();
    expect(s.history.undoCount).toBe(0);
    s.editor.paste();
    expect(ascii(s.editor.preview)).toBe(".R...\n.....");
    s.editor.cancel();
    expect(s.errors).toEqual([]);
  });

  test("copy notifies clipboard availability so the Paste internal action becomes enabled", () => {
    const s = setup();
    expect(s.editor.hasClipboard).toBe(false);
    const changes = s.changes;
    s.editor.copy();
    expect(s.editor.hasClipboard).toBe(true);
    expect(s.changes).toBe(changes + 1);
  });

  test("cut is one exact undoable edit and internal paste preserves holes and selected transparency", () => {
    const s = setup(fixture("RHBR.\n....."));
    const selection = mask(0, 0, 3);
    selection.data[0] = 0b101;
    s.editor.select(selection);
    const before = serializeProject(s.project);
    expect(ascii(s.editor.cut())).toBe("R.B");
    expect(toAscii(pixels(s.project), legend)).toBe(".H.R.\n.....");
    expect(s.history.undoCount).toBe(1);
    s.history.undo();
    expect(serializeProject(s.project)).toBe(before);
    s.history.redo();
    s.editor.paste();
    s.editor.move(1, 0);
    expect(ascii(s.editor.preview)).toBe(".R.B.\n.....");
    expect(toAscii(pixels(s.project), legend)).toBe(".H.R.\n.....");
    s.editor.commit();
    s.editor.commit();
    expect(s.history.undoCount).toBe(2);
    expect(toAscii(pixels(s.project), legend)).toBe(".R.B.\n.....");
    expect(s.errors).toEqual([]);
  });

  test("floating moves use absolute deltas, cancel restores selection and never edits history", () => {
    const s = setup();
    s.editor.select(mask(0, 0, 1));
    const before = serializeProject(s.project);
    s.editor.move(1, 0);
    s.editor.move(2, 1);
    expect(ascii(s.editor.preview)).toBe("..B..\n..R..");
    expect(selectionContains(s.editor.selection!, 2, 1)).toBe(true);
    expect(s.editor.floating).toBe(true);
    expect(serializeProject(s.project)).toBe(before);
    s.editor.cancel();
    expect(selectionContains(s.editor.selection!, 0, 0)).toBe(true);
    expect(s.editor.preview).toBeNull();
    expect(s.history.undoCount).toBe(0);
    s.editor.move(1, 0, true);
    expect(toAscii(pixels(s.project), legend)).toBe(".RB..\n.....");
    expect(s.history.undoCount).toBe(1);
    s.history.undo();
    expect(serializeProject(s.project)).toBe(before);
  });

  test("selected transparent pixels replace destinations while holes leave destinations intact", () => {
    const s = setup(fixture("R.BRB\n....."));
    const selection = mask(0, 0, 3);
    selection.data[0] = 0b110;
    s.editor.select(selection);
    expect(ascii(s.editor.copy())).toBe(".B");
    s.editor.paste();
    s.editor.move(2, 0, true);
    expect(toAscii(pixels(s.project), legend)).toBe("R.B.B\n.....");
    expect(s.errors).toEqual([]);
  });

  test("transform previews restart from base and cancel; commit updates exact membership once", () => {
    const s = setup(fixture("RB...\n....."));
    s.editor.select(mask(0, 0, 2));
    const before = serializeProject(s.project);
    s.editor.previewTransform({ type: "flip", axis: "horizontal" });
    expect(ascii(s.editor.preview)).toBe("BR...\n.....");
    s.editor.previewTransform({ type: "rotate", degrees: 90 });
    expect(ascii(s.editor.preview)).toBe("R....\nB....");
    expect(serializeProject(s.project)).toBe(before);
    s.editor.previewTransform(null);
    expect(s.editor.preview).toBeNull();
    expect(selectionContains(s.editor.selection!, 1, 0)).toBe(true);
    s.editor.transform({ type: "rotate", degrees: 90 });
    expect(toAscii(pixels(s.project), legend)).toBe("R....\nB....");
    expect(selectionContains(s.editor.selection!, 0, 1)).toBe(true);
    expect(selectionContains(s.editor.selection!, 1, 0)).toBe(false);
    expect(s.history.undoCount).toBe(1);
    expect(s.errors).toEqual([]);
  });

  test("mask identity remains stable and selected callers cannot mutate input masks", () => {
    const s = setup();
    const input = mask(0, 0, 1);
    s.editor.select(input);
    const owned = s.editor.selection;
    expect(s.editor.selection).toBe(owned);
    input.data.fill(0);
    expect(selectionContains(s.editor.selection!, 0, 0)).toBe(true);
    s.editor.copy();
    expect(s.editor.selection).toBe(owned);
    s.editor.move(0, 0);
    expect(s.editor.selection).toBe(owned);
    s.editor.cancel();
    expect(s.editor.selection).toBe(owned);
  });

  test("whole sprite scale preview keeps old canvas dimensions; Apply resizes in one undo step", () => {
    const s = setup(fixture("RB...\n....."));
    const before = serializeProject(s.project);
    s.editor.previewTransform({ type: "scale", factor: 2 });
    expect([s.editor.preview?.width, s.editor.preview?.height]).toEqual([5, 2]);
    expect(ascii(s.editor.preview)).toBe("RRBB.\nRRBB.");
    expect(serializeProject(s.project)).toBe(before);
    s.editor.transform({ type: "scale", factor: 2 });
    s.editor.previewTransform(null);
    expect(s.project.sprites[0]).toMatchObject({ width: 10, height: 4 });
    expect(toAscii(pixels(s.project), legend)).toBe(
      "RRBB......\nRRBB......\n..........\n..........",
    );
    expect(s.history.undoCount).toBe(1);
    s.history.undo();
    expect(serializeProject(s.project)).toBe(before);
  });

  test.each(["layer", "sprite"] as const)(
    "paste as %s activates a new target after one undoable commit",
    (mode) => {
      const s = setup();
      s.editor.select(mask(2, 0, 1));
      s.editor.copy();
      const before = serializeProject(s.project);
      s.editor.paste(undefined, mode);
      expect(s.errors).toEqual([]);
      expect(s.activated).toHaveLength(1);
      const next = s.activated[0]!;
      const sprite = s.project.sprites.find((entry) => entry.id === next.spriteId)!;
      const cel = sprite.cels.find((entry) => entry.layerId === next.layerId)!;
      expect(toAscii(cel.buffer, legend)).toBe(mode === "layer" ? "..B..\n....." : "B");
      expect([cel.x, cel.y, sprite.width, sprite.height]).toEqual(
        mode === "layer" ? [0, 0, 5, 2] : [0, 0, 1, 1],
      );
      expect(s.history.undoCount).toBe(1);
      const after = serializeProject(s.project);
      s.history.undo();
      expect(serializeProject(s.project)).toBe(before);
      s.history.redo();
      expect(serializeProject(s.project)).toBe(after);
    },
  );

  test("a small pasted layer can move across the sprite and undo without losing its pixels", () => {
    const s = setup();
    s.editor.select(mask(0, 0, 1));
    s.editor.copy();
    s.editor.paste(undefined, "layer");
    const pasted = serializeProject(s.project);
    s.editor.move(2, 0, true);
    const target = s.activated[0]!;
    const cel = s.project.sprites[0]!.cels.find((entry) => entry.layerId === target.layerId)!;
    expect(toAscii(cel.buffer, legend)).toBe("..R..\n.....");
    expect(s.errors).toEqual([]);
    expect(s.history.undoCount).toBe(2);
    s.history.undo();
    expect(serializeProject(s.project)).toBe(pasted);
  });

  test("crop moves every cel offset before resizing and trim uses rendered alpha, each undoable", () => {
    const s = setup(fixture(".....\n..B.."));
    s.editor.select(mask(1, 1, 3));
    const before = serializeProject(s.project);
    s.editor.crop();
    expect(s.project.sprites[0]).toMatchObject({ width: 3, height: 1 });
    expect(s.project.sprites[0]!.cels[0]).toMatchObject({ x: -1, y: -1 });
    expect(s.commands[0]?.type).toBe("Batch");
    expect(s.history.undoCount).toBe(1);
    s.history.undo();
    expect(serializeProject(s.project)).toBe(before);
    s.editor.trim();
    expect(s.project.sprites[0]).toMatchObject({ width: 1, height: 1 });
    expect(s.project.sprites[0]!.cels[0]).toMatchObject({ x: -2, y: -1 });
    s.history.undo();
    expect(serializeProject(s.project)).toBe(before);
    expect(s.errors).toEqual([]);
  });

  test("indexed offsets and duplicate indices survive internal clipboard, movement and undo", () => {
    const project = fixture("R.B..\n.....", true, { x: -1, y: 0 });
    pixels(project).data[1] = 3;
    const s = setup(project);
    s.editor.select(mask(0, 0, 2));
    expect(ascii(s.editor.copy())).toBe("RB");
    s.editor.paste();
    s.editor.move(1, 0, true);
    expect([...pixels(project).data]).toEqual([1, 3, 3, 2, 0, 0, 0, 0, 0, 0]);
    expect(s.history.undoCount).toBe(1);
    s.history.undo();
    expect([...pixels(project).data]).toEqual([1, 3, 2, 0, 0, 0, 0, 0, 0, 0]);
    expect(s.errors).toEqual([]);
  });

  test("external RGBA paste maps to the current indexed palette with transparent index zero", () => {
    const s = setup(fixture(".....\n.....", true));
    s.editor.paste({
      width: 2,
      height: 1,
      data: new Uint8ClampedArray([250, 0, 0, 255, 9, 8, 7, 0]),
    });
    s.editor.commit();
    expect([...pixels(s.project).data]).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(s.history.undoCount).toBe(1);
    expect(s.errors).toEqual([]);
  });

  test("copy is allowed on locked links but cut, paste and transform cannot change shared bytes", () => {
    const project = fixture();
    const sprite = project.sprites[0]!;
    sprite.layers.push(createLayer({ id: "link", locked: true }));
    sprite.cels.push(createLinkedCel(sprite.cels[0]!, { layerId: "link", frameIndex: 0, x: 1 }));
    const s = setup(project);
    s.editor.select(mask(0, 0, 1));
    expect(ascii(s.editor.copy())).toBe("R");
    const before = serializeProject(project);
    s.editor.cut();
    s.editor.paste();
    s.editor.move(1, 0, true);
    s.editor.transform({ type: "flip", axis: "horizontal" });
    expect(s.errors.length).toBeGreaterThanOrEqual(3);
    expect(s.errors.every((error) => /locked/.test(error))).toBe(true);
    expect(serializeProject(project)).toBe(before);
    expect(s.history.undoCount).toBe(0);
  });

  test("offset linked addressing edits shared owner bytes and retains each linked position", () => {
    const project = fixture();
    const sprite = project.sprites[0]!;
    sprite.layers.push(createLayer({ id: "link" }));
    sprite.cels.push(createLinkedCel(sprite.cels[0]!, { layerId: "link", frameIndex: 0, x: 1 }));
    const s = setup(project);
    s.setTarget({ ...initialTarget, layerId: "link" });
    s.editor.select(mask(1, 0, 1));
    expect(ascii(s.editor.copy())).toBe("R");
    s.editor.move(1, 0, true);
    expect(toAscii(pixels(project), legend)).toBe(".RB..\n.....");
    expect(sprite.cels[1]!.buffer).toBe(sprite.cels[0]!.buffer);
    expect(sprite.cels.map((entry) => entry.x)).toEqual([0, 1]);
    expect(s.errors).toEqual([]);
  });

  test.each(["target", "history"])("a pending preview cannot commit after %s changes", (kind) => {
    const s = setup();
    s.editor.select(mask(0, 0, 1));
    s.editor.move(1, 0);
    if (kind === "target") s.setTarget({ ...initialTarget, layerId: "missing" });
    else
      s.history.execute({
        type: "SetPixels",
        params: { target: initialTarget, pixels: [{ x: 4, y: 0, color: B }] },
      });
    const before = serializeProject(s.project);
    s.editor.commit();
    expect(serializeProject(s.project)).toBe(before);
    expect(s.editor.preview).toBeNull();
    expect(s.editor.floating).toBe(false);
    expect(s.errors).toHaveLength(1);
  });

  test("empty and identity operations do not create history; zero-delta cancel restores null selection", () => {
    const s = setup();
    s.editor.move(0, 0);
    s.editor.move(0, 0);
    s.editor.cancel();
    expect(s.editor.selection).toBeNull();
    s.editor.move(0, 0, true);
    s.editor.select(createSelection(5, 2));
    s.editor.move(1, 0, true);
    s.editor.transform({ type: "scale", factor: 1 });
    expect(s.history.undoCount).toBe(0);
    expect(s.errors).toEqual([]);
  });

  test("copying floating pixels uses the detached preview and keeps live history untouched", () => {
    const s = setup();
    s.editor.select(mask(0, 0, 1));
    s.editor.move(1, 0);
    expect(ascii(s.editor.copy())).toBe("R");
    expect(toAscii(pixels(s.project), legend)).toBe("R.B..\n.....");
    expect(s.history.undoCount).toBe(0);
    s.editor.cancel();
    s.editor.paste();
    s.editor.commit();
    expect(toAscii(pixels(s.project), legend)).toBe("RRB..\n.....");
  });

  test("canceling after switching sprites cannot attach the old selection to the new sprite", () => {
    const s = setup();
    s.project.sprites.push(
      createSprite({
        id: "other",
        width: 5,
        height: 2,
        paletteId: "palette",
        layers: [createLayer({ id: "other-ink" })],
        cels: [
          createCel({ layerId: "other-ink", frameIndex: 0, buffer: createIndexedBuffer(5, 2) }),
        ],
        colorMode: "indexed",
      }),
    );
    s.editor.select(mask(0, 0, 1));
    s.editor.move(1, 0);
    s.setTarget({ spriteId: "other", layerId: "other-ink", frameIndex: 0 });
    s.editor.cancel();
    expect(s.editor.selection).toBeNull();
    expect(s.editor.preview).toBeNull();
    expect(s.errors).toEqual([]);
  });

  test("selected shifts wrap in addressed cel coordinates and clip membership at sprite edges", () => {
    const s = setup(fixture("R...B\n.....", false, { x: -1, y: 0 }));
    s.editor.select(mask(3, 0, 1));
    s.editor.transform({ type: "shift", dx: 2, dy: 0, wrapX: true });
    expect(toAscii(pixels(s.project), legend)).toBe("RB...\n.....");
    expect(selectionContains(s.editor.selection!, 0, 0)).toBe(true);
    expect(selectionContains(s.editor.selection!, 3, 0)).toBe(false);
    expect(s.errors).toEqual([]);
  });

  test("pasted shift preview is absolute, wraps at cel edges and Apply does not shift twice", () => {
    const s = setup(fixture("....B\n....."));
    s.editor.select(mask(4, 0, 1));
    s.editor.copy();
    s.editor.paste();
    const operation = { type: "shift", dx: 1, dy: 0, wrapX: true } as const;
    s.editor.previewTransform(operation);
    expect(ascii(s.editor.preview)).toBe("B...B\n.....");
    s.editor.previewTransform(operation);
    expect(ascii(s.editor.preview)).toBe("B...B\n.....");
    s.editor.transform(operation);
    s.editor.previewTransform(null);
    expect(toAscii(pixels(s.project), legend)).toBe("B...B\n.....");
    expect(selectionContains(s.editor.selection!, 0, 0)).toBe(true);
    expect(s.history.undoCount).toBe(1);
    expect(s.errors).toEqual([]);
  });

  test("selected scale clips both pixels and membership to the existing cel canvas", () => {
    const s = setup(fixture("...RB\n....."));
    s.editor.select(mask(3, 0, 2));
    s.editor.transform({ type: "scale", factor: 2 });
    expect(toAscii(pixels(s.project), legend)).toBe("...RR\n...RR");
    expect(s.project.sprites[0]).toMatchObject({ width: 5, height: 2 });
    expect([...s.editor.selection!.data]).toEqual([0b00011000, 0b11]);
    expect(s.errors).toEqual([]);
  });

  test("Rotsprite carries hidden transparent color and membership together through preview, Apply and undo", () => {
    const project = fixture("HR...\nRH...\n.....\n.....\n.....");
    project.sprites[0]!.height = 5;
    const s = setup(project);
    s.editor.select(rectangleSelection(5, 5, { x: 0, y: 0, width: 2, height: 2 }));
    const before = serializeProject(project);
    s.editor.previewTransform({ type: "rotsprite", degrees: 45 });
    expect(ascii(s.editor.preview)).toBe(".....\nR.R..\n.....\n.....\n.....");
    expect([...s.editor.selection!.data]).toEqual([226, 8, 0, 0]);
    expect(serializeProject(project)).toBe(before);
    s.editor.transform({ type: "rotsprite", degrees: 45 });
    expect(toAscii(pixels(project), legend)).toBe(".H...\nRHR..\n.H...\n.....\n.....");
    expect(ascii(s.editor.copy())).toBe(".H.\nRHR\n.H.");
    expect(s.history.undoCount).toBe(1);
    s.history.undo();
    expect(serializeProject(project)).toBe(before);
    expect(s.errors).toEqual([]);
  });

  test("invalid masks preserve the last valid selection and report a boundary error", () => {
    const s = setup();
    s.editor.select(mask(2, 0, 1));
    const selection = s.editor.selection;
    s.editor.select(createSelection(4, 2));
    s.editor.select({ width: 5, height: 2, data: new Uint8Array([0, 255]) });
    expect(s.editor.selection).toBe(selection);
    expect(s.errors).toHaveLength(2);
    expect(s.history.undoCount).toBe(0);
  });

  test.each([
    { width: 0, height: 1, data: new Uint8ClampedArray() },
    { width: 1.5, height: 1, data: new Uint8ClampedArray(4) },
    { width: 2049, height: 1, data: new Uint8ClampedArray(8196) },
    { width: 1, height: 1, data: new Uint8ClampedArray(3) },
    { width: 1, height: 1, data: new Uint8Array(4) },
    { width: 1, height: 1 },
    null,
  ])(
    "malformed external clipboard rejects before changing internal clipboard or history: %j",
    (image) => {
      const s = setup();
      s.editor.select(mask(2, 0, 1));
      s.editor.copy();
      const before = serializeProject(s.project);
      s.editor.paste(image as RasterImage);
      expect(s.editor.preview).toBeNull();
      expect(s.errors).toHaveLength(1);
      expect(serializeProject(s.project)).toBe(before);
      expect(s.history.undoCount).toBe(0);
      s.editor.paste();
      s.editor.move(-1, 0, true);
      expect(toAscii(pixels(s.project), legend)).toBe("RBB..\n.....");
    },
  );

  test.each([
    { type: "scale", factor: 0 },
    { type: "scale", factor: 4096 },
    { type: "shift", dx: 0.5, dy: 0 },
    { type: "rotsprite", degrees: Infinity },
  ])("invalid transforms preserve bytes, selection and history: %j", (operation) => {
    const s = setup();
    s.editor.select(mask(0, 0, 1));
    const before = serializeProject(s.project);
    s.editor.transform(operation as Parameters<typeof s.editor.transform>[0]);
    expect(s.errors).toHaveLength(1);
    expect(serializeProject(s.project)).toBe(before);
    expect(selectionContains(s.editor.selection!, 0, 0)).toBe(true);
    expect(s.history.undoCount).toBe(0);
  });
});
