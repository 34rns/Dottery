/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain these records. */
import {
  createCel,
  createFrame,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  serializeProject,
} from "@dottery/core";
import { History } from "@dottery/core/commands";
import { encodePng, type RasterImage } from "@dottery/core/formats";
import { describe, expect, test } from "vitest";
import {
  captureImportTarget,
  frameImportError,
  importSheetAction,
  isImportTargetCurrent,
  MAX_PNG_FILE_BYTES,
  parseSliceOptions,
  prepareSlices,
  readPngFile,
} from "./sheet.js";

const red = [255, 0, 0, 255];
const blue = [0, 0, 255, 255];
const hidden = [7, 8, 9, 0];
const image: RasterImage = {
  width: 2,
  height: 1,
  data: new Uint8ClampedArray([...red, ...blue]),
};
const slicing = { mode: "grid", cellWidth: 1, cellHeight: 1 } as const;

function fixture(indexed = false) {
  return createProject({
    id: "project",
    palettes: [
      createPalette({
        id: "palette",
        colors: [
          { r: 0, g: 0, b: 0, a: 0 },
          { r: 255, g: 0, b: 0, a: 255 },
          { r: 0, g: 0, b: 255, a: 255 },
        ],
      }),
    ],
    sprites: [
      createSprite({
        id: "sprite",
        width: 1,
        height: 1,
        paletteId: "palette",
        colorMode: indexed ? "indexed" : "rgba",
        layers: [
          createLayer({ id: "group", type: "group" }),
          createLayer({ id: "ink", parentId: "group" }),
        ],
        frames: [createFrame({ durationMs: 13 })],
        cels: indexed
          ? []
          : [
              createCel({
                layerId: "ink",
                frameIndex: 0,
                buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray(hidden)),
              }),
            ],
      }),
    ],
  });
}

function target(project = fixture(), layerId: string | undefined = "ink") {
  return { project, spriteId: "sprite", layerId, revision: 0 };
}

describe("sheet slicing and atomic command adapters", () => {
  test("cell grid keeps literal pixels and excludes margin/spacing", () => {
    const data = new Uint8ClampedArray(5 * 3 * 4);
    data.set(red, (1 * 5 + 1) * 4);
    data.set(blue, (1 * 5 + 3) * 4);
    const source = { width: 5, height: 3, data };
    const result = prepareSlices(source, {
      mode: "grid",
      cellWidth: 1,
      cellHeight: 1,
      spacing: 1,
      margin: 1,
    });
    expect(result.map((slice) => [slice.x, slice.y, [...slice.image.data]])).toEqual([
      [1, 1, red],
      [3, 1, blue],
    ]);
    result[0]!.image.data[0] = 0;
    expect(data[(1 * 5 + 1) * 4]).toBe(255);
  });

  test("rows/columns use row-major exact RGBA including hidden channels", () => {
    const result = prepareSlices(
      { width: 2, height: 2, data: new Uint8ClampedArray([...red, ...hidden, ...blue, ...red]) },
      { mode: "rows-cols", rows: 2, columns: 2 },
    );
    expect(result.map((slice) => [...slice.image.data])).toEqual([red, hidden, blue, red]);
  });

  test("auto detects alpha components with selected connectivity", () => {
    const source = {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray([...red, ...hidden, ...hidden, ...blue]),
    };
    expect(
      prepareSlices(source, { mode: "auto", connectivity: 4 }).map((slice) => [
        slice.x,
        slice.y,
        [...slice.image.data],
      ]),
    ).toEqual([
      [0, 0, red],
      [1, 1, blue],
    ]);
    expect(prepareSlices(source, { mode: "auto", connectivity: 8 })[0]!.image.data).toEqual(
      source.data,
    );
  });

  test.each([false, true])(
    "frames append with durations and one real History step (indexed=%s)",
    (indexed) => {
      const project = fixture(indexed),
        before = serializeProject(project);
      const action = importSheetAction({
        ...target(project),
        image,
        slicing,
        destination: "frames",
        durationMs: 77,
        name: "Sheet",
      });
      expect(action.command.type).toBe("ImportSpriteSheet");
      expect(action.activate).toEqual({ spriteId: "sprite", layerId: "ink", frameIndex: 1 });
      const history = new History(project);
      history.execute(action.command, { label: action.label });
      expect(project.sprites[0]!.frames.map((frame) => frame.durationMs)).toEqual([13, 77, 77]);
      expect(
        project.sprites[0]!.cels.slice(indexed ? 0 : 1).map((cel) => [...cel.buffer.data]),
      ).toEqual(indexed ? [[1], [2]] : [red, blue]);
      const after = serializeProject(project);
      expect(history.undoCount).toBe(1);
      history.undo();
      expect(serializeProject(project)).toBe(before);
      history.redo();
      expect(serializeProject(project)).toBe(after);
    },
  );

  test("separate RGBA sprites share the selected palette and preserve bytes in one Batch", () => {
    const project = fixture(true),
      before = serializeProject(project);
    const source = { ...image, data: new Uint8ClampedArray([...red, ...hidden]) };
    const action = importSheetAction({
      ...target(project),
      layerId: undefined,
      image: source,
      slicing,
      destination: "sprites",
      durationMs: 91,
      name: "Walk.png",
    });
    expect(action.command.type).toBe("Batch");
    source.data.fill(0);
    const history = new History(project);
    history.execute(action.command);
    const added = project.sprites.slice(1);
    expect(
      added.map((sprite) => [
        sprite.name,
        sprite.colorMode,
        sprite.paletteId,
        sprite.frames[0]!.durationMs,
        [...sprite.cels[0]!.buffer.data],
      ]),
    ).toEqual([
      ["Walk 1", "rgba", "palette", 91, red],
      ["Walk 2", "rgba", "palette", 91, hidden],
    ]);
    expect(action.activate).toEqual({
      spriteId: added[0]!.id,
      layerId: added[0]!.layers[0]!.id,
      frameIndex: 0,
    });
    expect(
      new Set(added.flatMap((sprite) => [sprite.id, ...sprite.layers.map((layer) => layer.id)]))
        .size,
    ).toBe(4);
    const after = serializeProject(project);
    expect(history.undoCount).toBe(1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    history.redo();
    expect(serializeProject(project)).toBe(after);
  });

  test("separate sprites can also follow the edited sequence and duration overrides", () => {
    const project = fixture();
    const before = serializeProject(project);
    const action = importSheetAction({
      ...target(project),
      image,
      slicing,
      destination: "sprites",
      durationMs: 100,
      name: "Walk.png",
      frames: [{ sliceIndex: 1, durationMs: 80 }, { sliceIndex: 0 }],
    });
    const history = new History(project);
    history.execute(action.command);
    expect(
      project.sprites
        .slice(1)
        .map((sprite) => [
          sprite.name,
          sprite.frames[0]!.durationMs,
          [...sprite.cels[0]!.buffer.data],
        ]),
    ).toEqual([
      ["Walk 1", 80, [0, 0, 255, 255]],
      ["Walk 2", 100, [255, 0, 0, 255]],
    ]);
    expect(history.undoCount).toBe(1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  test("an undo-required separate sprite import rejects before replacing the document or history", () => {
    const project = fixture();
    const history = new History(project, { memoryBudgetBytes: 1024 });
    for (const [r, g, b, a] of [red, blue] as [number, number, number, number][]) {
      history.execute({
        type: "SetPixels",
        params: {
          target: { spriteId: "sprite", layerId: "ink", frameIndex: 0 },
          pixels: [{ x: 0, y: 0, color: { r, g, b, a } }],
        },
      });
    }
    history.undo();
    const before = serializeProject(project);
    const sprite = project.sprites[0];
    const historyBytes = history.memoryUsageBytes;
    expect([history.undoCount, history.redoCount]).toEqual([1, 1]);
    const action = importSheetAction({
      ...target(project),
      image,
      slicing,
      destination: "sprites",
      durationMs: 100,
      name: "Stored reference",
      requireUndo: true,
    });
    expect(() => history.execute(action.command)).toThrow(/Undo history limit/);
    expect(serializeProject(project)).toBe(before);
    expect(project.sprites[0]).toBe(sprite);
    expect([history.undoCount, history.redoCount, history.memoryUsageBytes]).toEqual([
      1,
      1,
      historyBytes,
    ]);
    history.redo();
    expect([...project.sprites[0]!.cels[0]!.buffer.data]).toEqual(blue);
  });

  test("invalid, empty, oversized and unavailable explicit frame targets cannot edit", () => {
    const project = fixture(),
      before = serializeProject(project);
    const options = {
      ...target(project),
      image,
      slicing,
      destination: "frames" as const,
      durationMs: 100,
      name: "Sheet",
    };
    for (const durationMs of [0, -1, 1.5, NaN])
      expect(() => importSheetAction({ ...options, durationMs })).toThrow();
    for (const layerId of [undefined, "missing", "group"])
      expect(() => importSheetAction({ ...options, layerId })).toThrow(/image layer/i);
    expect(() => prepareSlices(image, { mode: "grid", cellWidth: 3, cellHeight: 1 })).toThrow();
    expect(() => prepareSlices(image, { mode: "rows-cols", rows: 1, columns: 3 })).toThrow();
    expect(() =>
      prepareSlices({ width: 1, height: 1, data: new Uint8ClampedArray(hidden) }, { mode: "auto" }),
    ).toThrow(/empty|no.*slice/i);
    expect(() =>
      prepareSlices(
        { width: 2049, height: 1, data: new Uint8ClampedArray(2049 * 4) },
        { mode: "rows-cols", rows: 1, columns: 1 },
      ),
    ).toThrow(/2048/);
    expect(serializeProject(project)).toBe(before);
  });

  test("ancestor locks disable frames and core rejects a lock added before commit", () => {
    const project = fixture();
    const action = importSheetAction({
      ...target(project),
      image,
      slicing,
      destination: "frames",
      durationMs: 100,
      name: "Sheet",
    });
    project.sprites[0]!.layers[0]!.locked = true;
    expect(frameImportError(project, "sprite", "ink")).toMatch(/locked/i);
    expect(() =>
      importSheetAction({
        ...target(project),
        image,
        slicing,
        destination: "frames",
        durationMs: 100,
        name: "Sheet",
      }),
    ).toThrow(/locked/i);
    const before = serializeProject(project),
      history = new History(project);
    expect(() => history.execute(action.command)).toThrow(/locked/i);
    expect(history.undoCount).toBe(0);
    expect(serializeProject(project)).toBe(before);
  });

  test("separate sprite batch limits fail before a partial import", () => {
    const source = { width: 1024, height: 1, data: new Uint8ClampedArray(1024 * 4) };
    expect(() =>
      importSheetAction({
        ...target(),
        image: source,
        slicing,
        destination: "sprites",
        durationMs: 100,
        name: "Sheet",
      }),
    ).toThrow(/1023|batch/i);
  });

  test("form parsing rejects blank/fractional fields and maps all modes", () => {
    expect(
      parseSliceOptions("grid", { cellWidth: "2", cellHeight: "1", margin: "0", spacing: "0" }),
    ).toEqual({ mode: "grid", cellWidth: 2, cellHeight: 1, margin: 0, spacing: 0 });
    expect(parseSliceOptions("rows-cols", { rows: "1", columns: "2" })).toEqual({
      mode: "rows-cols",
      rows: 1,
      columns: 2,
    });
    expect(parseSliceOptions("auto", { connectivity: "8" })).toEqual({
      mode: "auto",
      connectivity: 8,
    });
    for (const cellWidth of ["", " ", "1.5", "-1", "Infinity"])
      expect(() =>
        parseSliceOptions("grid", { cellWidth, cellHeight: "1", margin: "0", spacing: "0" }),
      ).toThrow();
  });
});

describe("bounded PNG reads and cancellation", () => {
  test("file size/type preflight happens before arrayBuffer", async () => {
    let reads = 0;
    const file = {
      name: "sheet.png",
      type: "image/png",
      size: MAX_PNG_FILE_BYTES + 1,
      arrayBuffer: async () => {
        reads++;
        return new ArrayBuffer(0);
      },
    };
    await expect(readPngFile(file, () => true)).rejects.toThrow(/128 MiB/);
    await expect(readPngFile({ ...file, size: 0 }, () => true)).rejects.toThrow(/empty/i);
    await expect(
      readPngFile({ ...file, size: 8, name: "sheet.jpg", type: "image/jpeg" }, () => true),
    ).rejects.toThrow(/PNG/);
    expect(reads).toBe(0);
  });

  test("decodes real PNG bytes and exposes local read/decode errors", async () => {
    const bytes = encodePng(image);
    const file = {
      name: "sheet.png",
      type: "",
      size: bytes.length,
      arrayBuffer: async () => Uint8Array.from(bytes).buffer,
    };
    expect(await readPngFile(file, () => true)).toEqual(image);
    await expect(
      readPngFile({ ...file, arrayBuffer: async () => new ArrayBuffer(8) }, () => true),
    ).rejects.toThrow();
    await expect(
      readPngFile(
        {
          ...file,
          arrayBuffer: async () => {
            throw new Error("Disk read failed");
          },
        },
        () => true,
      ),
    ).rejects.toThrow("Disk read failed");
  });

  test("cancelled or superseded async reads return no image and perform no document edits", async () => {
    const project = fixture(),
      before = serializeProject(project),
      context = target(project);
    const captured = captureImportTarget(context);
    let resolve: (buffer: ArrayBuffer) => void = () => {};
    const pending = readPngFile(
      {
        name: "sheet.png",
        type: "image/png",
        size: 8,
        arrayBuffer: () =>
          new Promise<ArrayBuffer>((done) => {
            resolve = done;
          }),
      },
      () => isImportTargetCurrent(captured, context),
    );
    context.revision++;
    resolve(new ArrayBuffer(8));
    expect(await pending).toBeNull();
    expect(serializeProject(project)).toBe(before);
  });

  test("captured scope rejects changed root/target/revision or a removed/replaced explicit layer", () => {
    const context = target(),
      captured = captureImportTarget(context);
    expect(isImportTargetCurrent(captured, context)).toBe(true);
    for (const next of [
      { ...context, project: fixture() },
      { ...context, spriteId: "other" },
      { ...context, layerId: undefined },
      { ...context, revision: 1 },
    ])
      expect(isImportTargetCurrent(captured, next)).toBe(false);
    context.project.sprites[0]!.layers[1] = createLayer({ id: "ink" });
    expect(isImportTargetCurrent(captured, context)).toBe(false);
  });
});
