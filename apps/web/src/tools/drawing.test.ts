import * as core from "@dottery/core";
import {
  cloneBuffer,
  createCel,
  createIndexedBuffer,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  type PixelBuffer,
  type RGBA,
  serializeProject,
} from "@dottery/core";
import {
  type CommandData,
  createCommand,
  type DrawingContext,
  History,
} from "@dottery/core/commands";
import { Compositor } from "@dottery/core/compositor";
import { renderFrames } from "@dottery/core/formats";
import * as raster from "@dottery/core/raster";
import {
  ellipse,
  floodFill,
  gradientFill,
  line,
  pixelPerfect,
  polyline,
  rectangle,
  toAscii,
} from "@dottery/core/raster";
import { createSelection, rectangleSelection, serializeSelection } from "@dottery/core/selection";
import { describe, expect, it, vi } from "vitest";
import { createDrawingTool } from "./drawing.js";
import type { ToolSample, ToolSettings } from "./types.js";

const CLEAR: RGBA = { r: 0, g: 0, b: 0, a: 0 };
const RED: RGBA = { r: 255, g: 0, b: 0, a: 255 };
const BLUE: RGBA = { r: 0, g: 0, b: 255, a: 255 };
const settings: ToolSettings = {
  name: "pencil",
  size: 1,
  shape: "square",
  pixelPerfect: false,
  pressure: false,
  filled: false,
  primary: RED,
  secondary: BLUE,
};
const sample = (x: number, y: number, extra: Partial<ToolSample> = {}): ToolSample => ({
  x,
  y,
  button: 0,
  pressure: 0.5,
  shiftKey: false,
  ctrlKey: false,
  altKey: false,
  ...extra,
});
const releaseCases = (["line", "pencil", "eraser"] as const).flatMap((name) =>
  [false, true].flatMap((pressure) =>
    [false, true].flatMap((shiftKey) =>
      [false, true].map((pixelPerfect) => ({ name, pressure, shiftKey, pixelPerfect })),
    ),
  ),
);

function setup(
  options: Partial<ToolSettings> = {},
  buffer: PixelBuffer = createRgbaBuffer(8, 8),
  offset = { x: 0, y: 0 },
  spriteSize = { width: buffer.width, height: buffer.height },
  context?: DrawingContext,
) {
  const palette = createPalette({ colors: [CLEAR, RED, BLUE] });
  const layer = createLayer({ id: "ink" });
  const sprite = createSprite({
    id: "sprite",
    ...spriteSize,
    colorMode: buffer.colorMode,
    paletteId: palette.id,
    layers: [layer],
    cels: [createCel({ layerId: layer.id, frameIndex: 0, buffer, ...offset })],
  });
  const project = createProject({ palettes: [palette], sprites: [sprite] });
  const target = { spriteId: sprite.id, layerId: layer.id, frameIndex: 0 };
  const history = new History(project);
  const commands: CommandData[] = [];
  const errors: string[] = [];
  const picks: { color: RGBA; secondary: boolean }[] = [];
  let currentSettings = { ...settings, ...options };
  let currentContext = context;
  const tool = createDrawingTool({
    project,
    target,
    getSettings: () => currentSettings,
    ...(context === undefined ? {} : { getContext: () => currentContext as DrawingContext }),
    commit: (command, label) => {
      history.execute(command, { label });
      commands.push(command);
    },
    pick: (color, secondary) => picks.push({ color, secondary }),
    error: (message) => errors.push(message),
  });
  return {
    project,
    target,
    history,
    commands,
    errors,
    picks,
    tool,
    buffer: project.sprites[0]?.cels[0]?.buffer as PixelBuffer,
    setSettings: (next: Partial<ToolSettings>) => {
      currentSettings = { ...currentSettings, ...next };
    },
    setContext: (next: DrawingContext) => {
      currentContext = next;
    },
    image: () => renderFrames(project, sprite.id, { frames: [0] })[0]?.image,
  };
}

function ascii(buffer: PixelBuffer): string {
  return toAscii(
    buffer,
    buffer.colorMode === "rgba" ? { ".": CLEAR, R: RED, B: BLUE } : { ".": 0, R: 1, B: 2 },
  );
}

function gesture(harness: ReturnType<typeof setup>, from: ToolSample, to = from) {
  expect(harness.tool.onPointerDown(from)).toBe(true);
  harness.tool.onPointerUp(to);
  expect(harness.errors).toEqual([]);
}

describe("captured drawing context", () => {
  it("picker reads visible guides from the editing composite", () => {
    const s = setup({ name: "picker" });
    const sprite = s.project.sprites[0];
    if (!sprite) throw new Error("Missing fixture sprite");
    sprite.layers.push(createLayer({ id: "guide", isGuide: true }));
    sprite.cels.push(
      createCel({
        layerId: "guide",
        frameIndex: 0,
        buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([0, 0, 255, 255])),
      }),
    );
    s.tool.onPointerDown(sample(0, 0));
    expect(s.picks).toEqual([{ color: BLUE, secondary: false }]);
    expect(s.errors).toEqual([]);
  });

  it.each([
    [{ mode: "horizontal", axisX2: 4 }, ".....\n.R.R.\n.....\n.....\n....."],
    [{ mode: "vertical", axisY2: 4 }, ".....\n.R...\n.....\n.R...\n....."],
    [{ mode: "both", axisX2: 4, axisY2: 4 }, ".....\n.R.R.\n.....\n.R.R.\n....."],
    [{ mode: "radial", centerX2: 4, centerY2: 4, count: 4 }, ".....\n.R.R.\n.....\n.R.R.\n....."],
  ] satisfies [NonNullable<DrawingContext["symmetry"]>, string][])(
    "maps %j before destination clipping and keeps preview/commit/undo exact",
    (symmetry, expected) => {
      const h = setup({}, createRgbaBuffer(5, 5), undefined, undefined, { symmetry });
      const before = serializeProject(h.project);
      h.tool.onPointerDown(sample(1, 1));
      const preview = h.tool.drawOverlay();
      expect(serializeProject(h.project)).toEqual(before);
      h.tool.onPointerUp(sample(1, 1));
      expect(ascii(h.buffer)).toBe(expected);
      expect(h.image()).toEqual(preview);
      expect(h.history.undoCount).toBe(1);
      h.history.undo();
      expect(serializeProject(h.project)).toEqual(before);
      h.history.redo();
      expect(h.image()).toEqual(preview);
      expect(h.errors).toEqual([]);
    },
  );

  it("tests selection at reflected destinations even when the source color already matches", () => {
    const source = createRgbaBuffer(5, 1);
    line(source, { x: 1, y: 0 }, { x: 1, y: 0 }, RED);
    const h = setup({}, source, undefined, undefined, {
      selection: serializeSelection(rectangleSelection(5, 1, { x: 3, y: 0, width: 1, height: 1 })),
      symmetry: { mode: "horizontal", axisX2: 4 },
    });
    gesture(h, sample(1, 0));
    expect(ascii(h.buffer)).toBe(".R.R.");
    expect(h.commands).toHaveLength(1);
    h.history.undo();
    expect(ascii(h.buffer)).toBe(".R...");
  });

  it.each([
    [{ symmetry: { mode: "horizontal", axisX2: 3 } }, "RRRRR\nRRRRR\nRRRRR"],
    [{ tile: "x" }, "RR..R\nRR..R\nRR..R"],
  ] satisfies [DrawingContext, string][])(
    "maps the complete off-canvas brush footprint with %j",
    (context, expected) => {
      const h = setup({ size: 3 }, createRgbaBuffer(5, 3), undefined, undefined, context);
      gesture(h, sample(0, 1));
      expect(ascii(h.buffer)).toBe(expected);
    },
  );

  it.each(["pencil", "line"] as const)("wraps an entirely off-canvas %s center", (name) => {
    const h = setup({ name, size: 3 }, createRgbaBuffer(5, 3), undefined, undefined, { tile: "x" });
    gesture(h, sample(-2, 1));
    expect(ascii(h.buffer)).toBe("..RRR\n..RRR\n..RRR");
  });

  it.each(["rectangle", "ellipse"] as const)("maps an off-canvas filled %s", (name) => {
    const h = setup({ name, filled: true }, createRgbaBuffer(5, 3), undefined, undefined, {
      tile: "x",
    });
    gesture(h, sample(-2, 0), sample(-1, 2));
    expect(ascii(h.buffer)).toBe(
      name === "ellipse" ? ".....\n...RR\n....." : "...RR\n...RR\n...RR",
    );
  });

  it("maps eraser coverage even when the source is already transparent", () => {
    const source = createRgbaBuffer(5, 1);
    line(source, { x: 3, y: 0 }, { x: 3, y: 0 }, BLUE);
    const h = setup({ name: "eraser" }, source, undefined, undefined, {
      symmetry: { mode: "horizontal", axisX2: 4 },
    });
    gesture(h, sample(1, 0));
    expect(ascii(h.buffer)).toBe(".....");
    expect(h.history.undoCount).toBe(1);
  });

  it("maps every gradient source pixel including unchanged colors in deterministic row order", () => {
    const source = createRgbaBuffer(5, 1);
    gradientFill(
      source,
      { x: 0, y: 0, width: 5, height: 1 },
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      RED,
      BLUE,
    );
    const h = setup({ name: "gradient" }, source, undefined, undefined, {
      symmetry: { mode: "horizontal", axisX2: 4 },
    });
    gesture(h, sample(0, 0), sample(4, 0));
    expect(ascii(h.buffer)).toBe("BBBBB");
    expect(h.history.undoCount).toBe(1);
  });

  it("uses toroidal flood connectivity and destination selection", () => {
    const source = createRgbaBuffer(5, 1);
    line(source, { x: 2, y: 0 }, { x: 2, y: 0 }, BLUE);
    const h = setup({ name: "fill" }, source, undefined, undefined, {
      tile: "x",
      selection: serializeSelection(rectangleSelection(5, 1, { x: 4, y: 0, width: 1, height: 1 })),
    });
    gesture(h, sample(0, 0));
    expect(ascii(h.buffer)).toBe("..B.R");
  });

  it.each(["selection", "symmetry", "tile"] as const)("cancels when captured %s changes", (key) => {
    const context: DrawingContext = {
      selection: serializeSelection(createSelection(5, 5, true)),
      symmetry: { mode: "horizontal", axisX2: 4 },
      tile: "x",
    };
    const h = setup({}, createRgbaBuffer(5, 5), undefined, undefined, context);
    h.tool.onPointerDown(sample(1, 1));
    expect(h.tool.drawOverlay()).not.toBeNull();
    if (key === "selection") context.selection = serializeSelection(createSelection(5, 5));
    else if (key === "symmetry" && context.symmetry?.mode === "horizontal")
      context.symmetry.axisX2 = 6;
    else context.tile = "both";
    h.tool.onPointerUp(sample(2, 2));
    expect(h.history.undoCount).toBe(0);
    expect(h.tool.drawing).toBe(false);
    expect(h.tool.drawOverlay()).toBeNull();
    expect(h.errors).toEqual([]);
  });

  it("owns captured descriptors and accepts equivalent replacement context objects", () => {
    const selection = serializeSelection(createSelection(5, 1, true));
    const context: DrawingContext = { selection, symmetry: { mode: "horizontal", axisX2: 4 } };
    const h = setup({}, createRgbaBuffer(5, 1), undefined, undefined, context);
    h.tool.onPointerDown(sample(1, 0));
    h.setContext({
      symmetry: { mode: "horizontal", axisX2: 4 },
      selection: { data: selection.data, encoding: selection.encoding, height: 1, width: 5 },
    });
    h.tool.onPointerUp(sample(1, 0));
    expect(h.commands).toHaveLength(1);
    if (context.symmetry?.mode === "horizontal") context.symmetry.axisX2 = 0;
    const replay = setup({}, createRgbaBuffer(5, 1));
    createCommand(h.commands[0]).apply(replay.project);
    expect(ascii(replay.buffer)).toBe(".R.R.");
  });

  it.each(["pencil", "fill", "gradient", "rectangle", "ellipse", "eraser"] as const)(
    "empty selection blocks %s without a preview or history",
    (name) => {
      const h = setup({ name }, createRgbaBuffer(5, 5), undefined, undefined, {
        selection: serializeSelection(createSelection(5, 5)),
      });
      h.tool.onPointerDown(sample(1, 1));
      h.tool.onPointerMove(sample(3, 3));
      expect(h.tool.drawOverlay()).toBeNull();
      h.tool.onPointerUp(sample(3, 3));
      expect(h.history.undoCount).toBe(0);
      expect(h.commands).toHaveLength(0);
      expect(h.errors).toEqual([]);
    },
  );

  it.each([
    { selection: { width: 5, height: 5, encoding: "base64", data: "invalid" } },
    { selection: serializeSelection(createSelection(4, 5)) },
    { symmetry: { mode: "horizontal", axisX2: 0.5 } },
    { tile: "diagonal" },
  ])("rejects malformed context at gesture down: %j", (context) => {
    const h = setup({}, createRgbaBuffer(5, 5), undefined, undefined, context as DrawingContext);
    expect(h.tool.onPointerDown(sample(1, 1))).toBe(false);
    expect(h.errors).toHaveLength(1);
    expect(h.history.undoCount).toBe(0);
  });

  it("preserves pressure interpolation across wrapped source centers", () => {
    const h = setup({ pressure: true, size: 3 }, createRgbaBuffer(7, 5), undefined, undefined, {
      tile: "x",
    });
    gesture(h, sample(5, 2, { pressure: 0 }), sample(9, 2, { pressure: 1 }));
    expect(ascii(h.buffer)).toBe(".......\nRRRR.RR\nRRRR.RR\nRRRR...\n.......");
  });

  it("keeps pixel-perfect corner removal before wrapping", () => {
    const h = setup({ pixelPerfect: true }, createRgbaBuffer(5, 5), undefined, undefined, {
      tile: "x",
    });
    h.tool.onPointerDown(sample(3, 0));
    h.tool.onPointerMove(sample(6, 0));
    h.tool.onPointerUp(sample(6, 3));
    expect(ascii(h.buffer)).toBe("R..RR\n.R...\n.R...\n.R...\n.....");
    expect(h.errors).toEqual([]);
  });

  it("batches a long freehand path without a command for every center", () => {
    const h = setup({}, createIndexedBuffer(8, 1), undefined, undefined, { tile: "x" });
    h.tool.onPointerDown(sample(0, 0));
    for (let x = 1; x < 2048; x++) h.tool.onPointerMove(sample(x, 0));
    const preview = h.tool.drawOverlay();
    h.tool.onPointerUp(sample(2047, 0));
    expect(ascii(h.buffer)).toBe("RRRRRRRR");
    expect(h.image()).toEqual(preview);
    expect(h.commands).toHaveLength(1);
    expect(h.history.undoCount).toBe(1);
    expect(h.errors).toEqual([]);
  });

  it.each(["rgba", "indexed"] as const)(
    "uses addressed link offsets in mapped %s drawing",
    (mode) => {
      const h = setup(
        {},
        mode === "rgba" ? createRgbaBuffer(3, 1) : createIndexedBuffer(3, 1),
        undefined,
        { width: 8, height: 1 },
        { symmetry: { mode: "horizontal", axisX2: 12 } },
      );
      const sprite = h.project.sprites[0];
      const owner = sprite?.cels[0];
      if (!sprite || !owner) throw new Error("missing owner");
      sprite.layers.push(createLayer({ id: "linked" }));
      sprite.cels.push(createLinkedCel(owner, { layerId: "linked", frameIndex: 0, x: 4, y: 0 }));
      h.target.layerId = "linked";
      gesture(h, sample(7, 0));
      expect(ascii(h.buffer)).toBe(".R.");
      expect(sprite.cels[1]?.buffer.data).toBe(owner.buffer.data);
      h.history.undo();
      expect(ascii(h.buffer)).toBe("...");
    },
  );

  it("keeps linked locks atomic with mapped commands", () => {
    const h = setup({}, createRgbaBuffer(5, 5), undefined, undefined, { tile: "both" });
    const sprite = h.project.sprites[0];
    const owner = sprite?.cels[0];
    if (!sprite || !owner) throw new Error("missing owner");
    sprite.layers.push(createLayer({ id: "locked", locked: true }));
    sprite.cels.push(createLinkedCel(owner, { layerId: "locked", frameIndex: 0 }));
    const before = serializeProject(h.project);
    h.tool.onPointerDown(sample(-1, -1));
    expect(h.tool.drawOverlay()).toBeNull();
    h.tool.onPointerUp(sample(0, 0));
    expect(serializeProject(h.project)).toEqual(before);
    expect(h.history.undoCount).toBe(0);
    expect(h.errors).toHaveLength(1);
    expect(h.errors[0]).toMatch(/locked/i);
  });

  it.each([{}, { symmetry: { mode: "none" }, tile: "none" }] satisfies DrawingContext[])(
    "empty context %j retains P10 behavior",
    (context) => {
      const h = setup(
        {},
        createRgbaBuffer(3, 1),
        { x: -2, y: 0 },
        { width: 3, height: 1 },
        context,
      );
      gesture(h, sample(-2, 0), sample(0, 0));
      expect(ascii(h.buffer)).toBe("RRR");
      expect(h.commands[0]?.type).toBe("SetPixels");
    },
  );

  it("rounds non-quarter radial destinations to integer pixels", () => {
    const h = setup({}, createRgbaBuffer(5, 5), undefined, undefined, {
      symmetry: { mode: "radial", centerX2: 4, centerY2: 4, count: 3 },
    });
    gesture(h, sample(1, 1));
    expect(ascii(h.buffer)).toBe(".....\n.R...\n...R.\n..R..\n.....");
  });

  it("flood fill maps a same-color seed component to differently colored destinations", () => {
    const source = createRgbaBuffer(5, 1);
    line(source, { x: 1, y: 0 }, { x: 1, y: 0 }, RED);
    line(source, { x: 3, y: 0 }, { x: 3, y: 0 }, BLUE);
    const h = setup({ name: "fill" }, source, undefined, undefined, {
      symmetry: { mode: "horizontal", axisX2: 4 },
    });
    gesture(h, sample(1, 0));
    expect(ascii(h.buffer)).toBe(".R.R.");
    expect(h.history.undoCount).toBe(1);
  });

  it.each(releaseCases)(
    "mapped zero-pressure release preserves $name: pressure=$pressure Shift=$shiftKey pixelPerfect=$pixelPerfect",
    ({ name, pressure, shiftKey, pixelPerfect }) => {
      const source = createRgbaBuffer(16, 16);
      if (name === "eraser")
        rectangle(source, { x: 0, y: 0, width: 16, height: 16 }, RED, { filled: true });
      const h = setup({ name, size: 5, pressure, pixelPerfect }, source, undefined, undefined, {
        tile: "both",
      });
      const expected = cloneBuffer(source);
      line(expected, { x: 4, y: 8 }, { x: 11, y: 8 }, name === "eraser" ? CLEAR : RED, {
        brush: { kind: "square", size: pressure ? 3 : 5 },
      });
      h.tool.onPointerDown(sample(4, 8, { pressure: 0.5, shiftKey }));
      h.tool.onPointerMove(sample(11, 8, { pressure: 0.5, shiftKey }));
      const preview = h.tool.drawOverlay();
      h.tool.onPointerUp(sample(11, 8, { pressure: 0, shiftKey }));
      expect(h.buffer).toEqual(expected);
      expect(h.image()).toEqual(preview);
      expect(h.history.undoCount).toBe(1);
      expect(h.errors).toEqual([]);
      h.history.undo();
      expect(h.buffer).toEqual(source);
    },
  );

  it.each(["cancel", "Escape"])("%s discards mapped preview without live edits", (action) => {
    const h = setup({}, createRgbaBuffer(5, 5), undefined, undefined, { tile: "both" });
    const before = serializeProject(h.project);
    h.tool.onPointerDown(sample(-1, -1));
    expect(h.tool.drawOverlay()).not.toBeNull();
    if (action === "cancel") h.tool.cancel();
    else expect(h.tool.onKey(action)).toBe(true);
    h.tool.onPointerUp(sample(1, 1));
    expect(serializeProject(h.project)).toEqual(before);
    expect(h.history.undoCount).toBe(0);
  });

  it("discards mapped no-ops without replacing redo", () => {
    const h = setup({}, createRgbaBuffer(5, 1), undefined, undefined, { tile: "x" });
    gesture(h, sample(1, 0));
    gesture(h, sample(2, 0));
    h.history.undo();
    h.tool.onPointerDown(sample(1, 0));
    expect(h.tool.drawOverlay()).toBeNull();
    h.tool.onPointerUp(sample(1, 0));
    expect(h.commands).toHaveLength(2);
    expect(h.history.undoCount).toBe(1);
    expect(h.history.redoCount).toBe(1);
  });

  it.each([false, true])("rejects full orbit brush work atomically, pressure=%s", (pressure) => {
    const h = setup(
      { size: 64, pressure, pixelPerfect: pressure },
      createRgbaBuffer(5, 5),
      undefined,
      undefined,
      {
        symmetry: { mode: "radial", centerX2: 4, centerY2: 4, count: 64 },
      },
    );
    const before = serializeProject(h.project);
    h.tool.onPointerDown(sample(0, 0, { pressure: 1 }));
    h.tool.onPointerUp(sample(64, 0, { pressure: 1 }));
    expect(h.errors).toHaveLength(1);
    expect(h.errors[0]).toMatch(/16777216|visits/i);
    expect(serializeProject(h.project)).toEqual(before);
    expect(h.history.undoCount).toBe(0);
  });

  it("chunks complete gradient coverage into bounded mapped SetPixels descriptors", () => {
    const h = setup(
      { name: "gradient", secondary: RED },
      createIndexedBuffer(257, 256),
      undefined,
      undefined,
      { tile: "x" },
    );
    gesture(h, sample(0, 0), sample(256, 255));
    const command = h.commands[0];
    if (command?.type !== "Batch") throw new Error("missing mapped Batch");
    expect(command.params.commands).toHaveLength(2);
    for (const child of command.params.commands) {
      if (child.type !== "SetPixels") throw new Error("missing mapped SetPixels");
      expect(child.params.pixels.length).toBeLessThanOrEqual(65536);
      expect(child.params.context).toEqual({ tile: "x" });
    }
    expect(h.buffer.data.every((value) => value === 1)).toBe(true);
    expect(h.history.undoCount).toBe(1);
    h.history.undo();
    expect(h.buffer.data.every((value) => value === 0)).toBe(true);
  }, 30_000);
});

describe("drawing gesture boundary", () => {
  it("incremental pressure previews preserve the literal footprint, source isolation and one commit", () => {
    const h = setup({ pressure: true, size: 3 }, createRgbaBuffer(7, 5));
    h.tool.onPointerDown(sample(1, 2, { pressure: 0 }));
    h.tool.drawOverlay();
    h.tool.onPointerMove(sample(3, 2, { pressure: 0.5 }));
    h.tool.drawOverlay();
    h.tool.onPointerMove(sample(5, 2, { pressure: 1 }));
    const preview = h.tool.drawOverlay();
    expect(ascii(h.buffer)).toBe(".......\n.......\n.......\n.......\n.......");
    h.tool.onPointerUp(sample(5, 2, { pressure: 0 }));
    expect(ascii(h.buffer)).toBe(".......\n.RRRRRR\n.RRRRRR\n...RRRR\n.......");
    expect(h.image()).toEqual(preview);
    expect(h.history.undoCount).toBe(1);
    expect(h.errors).toEqual([]);
  });

  it("small repeated previews never clone the project and composite only the new segment", () => {
    const h = setup({}, createRgbaBuffer(512, 512));
    const clone = vi.spyOn(core, "cloneProject");
    const strokes = vi.spyOn(raster, "polyline");
    const region = vi.spyOn(Compositor.prototype, "compositeRegion");
    try {
      h.tool.onPointerDown(sample(1, 1));
      h.tool.drawOverlay();
      region.mockClear();
      h.tool.onPointerMove(sample(2, 1));
      const preview = h.tool.drawOverlay();
      h.tool.onPointerMove(sample(3, 1));
      const latest = h.tool.drawOverlay();
      expect(clone).not.toHaveBeenCalled();
      expect(strokes.mock.calls.every((call) => call[1].length <= 2)).toBe(true);
      expect(region.mock.calls.map((call) => call[2])).toEqual([
        { x: 2, y: 1, width: 1, height: 1 },
        { x: 3, y: 1, width: 1, height: 1 },
      ]);
      expect(preview?.data.slice((1 * 512 + 3) * 4, (1 * 512 + 4) * 4)).toEqual(
        new Uint8ClampedArray(4),
      );
      expect(latest?.data.slice((1 * 512 + 1) * 4, (1 * 512 + 4) * 4)).toEqual(
        new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]),
      );
      h.tool.cancel();
      expect(h.buffer.data.every((byte) => byte === 0)).toBe(true);
      expect(h.errors).toEqual([]);
    } finally {
      clone.mockRestore();
      strokes.mockRestore();
      region.mockRestore();
    }
  });
  it("joins sparse diagonal samples, includes up endpoint and undoes the whole stroke once", () => {
    const h = setup({}, createRgbaBuffer(5, 5));
    h.tool.onPointerDown(sample(0, 0));
    h.tool.onPointerMove(sample(3, 3));
    expect(ascii(h.buffer)).toBe(".....\n.....\n.....\n.....\n.....");
    h.tool.onPointerUp(sample(4, 4));
    h.tool.onPointerUp(sample(4, 4));
    expect(ascii(h.buffer)).toBe("R....\n.R...\n..R..\n...R.\n....R");
    expect(h.commands).toHaveLength(1);
    expect(h.history.undoCount).toBe(1);
    h.history.undo();
    expect(ascii(h.buffer)).toBe(".....\n.....\n.....\n.....\n.....");
    h.history.redo();
    expect(ascii(h.buffer)).toBe("R....\n.R...\n..R..\n...R.\n....R");
  });

  it("caches the isolated command preview and matches the committed composite exactly", () => {
    const h = setup({ name: "rectangle" });
    const before = serializeProject(h.project);
    h.tool.onPointerDown(sample(1, 1));
    h.tool.onPointerMove(sample(6, 5));
    const preview = h.tool.drawOverlay();
    expect(preview).not.toBeNull();
    expect(h.tool.drawOverlay()).toBe(preview);
    expect(serializeProject(h.project)).toEqual(before);
    expect(h.history.undoCount).toBe(0);
    h.tool.onPointerUp(sample(6, 5));
    expect(h.image()).toEqual(preview);
    expect(h.tool.drawOverlay()).toBeNull();
    expect(h.history.undoCount).toBe(1);
  });

  it("replaces a shape preview instead of leaving earlier geometry behind", () => {
    const h = setup({ name: "rectangle" }, createRgbaBuffer(5, 5));
    h.tool.onPointerDown(sample(0, 0));
    h.tool.onPointerMove(sample(4, 4));
    const first = h.tool.drawOverlay();
    h.tool.onPointerMove(sample(1, 1));
    const last = h.tool.drawOverlay();
    expect(last).not.toBe(first);
    expect(h.tool.drawOverlay()).toBe(last);
    h.tool.onPointerUp(sample(1, 1));
    expect(ascii(h.buffer)).toBe("RR...\nRR...\n.....\n.....\n.....");
    expect(h.image()).toEqual(last);
    expect(h.history.undoCount).toBe(1);
  });

  it.each(["cancel", "Escape"])("%s discards drawing without history", (action) => {
    const h = setup();
    h.tool.onPointerDown(sample(0, 0));
    h.tool.onPointerMove(sample(7, 7));
    h.tool.drawOverlay();
    if (action === "cancel") h.tool.cancel();
    else expect(h.tool.onKey(action)).toBe(true);
    h.tool.onPointerUp(sample(7, 7));
    expect(h.tool.drawing).toBe(false);
    expect(h.tool.drawOverlay()).toBeNull();
    expect(h.history.undoCount).toBe(0);
  });

  it("does not commit no-ops or a mismatched release", () => {
    const h = setup();
    h.tool.onPointerDown(sample(2, 2));
    h.tool.onPointerUp(sample(2, 2, { button: 2 }));
    expect(h.history.undoCount).toBe(0);
    h.tool.onPointerUp(sample(2, 2));
    gesture(h, sample(2, 2));
    expect(h.history.undoCount).toBe(1);
    expect(h.commands).toHaveLength(1);
  });

  it("captures caller settings and cancels when settings change", () => {
    const h = setup();
    h.tool.onPointerDown(sample(2, 2));
    h.setSettings({ primary: BLUE });
    h.tool.onPointerUp(sample(4, 4));
    expect(h.history.undoCount).toBe(0);
    expect(h.tool.drawOverlay()).toBeNull();
  });

  it("leaves navigation unconsumed and does not replace a current stroke", () => {
    const h = setup({ name: "pan" });
    expect(h.tool.active).toBe(false);
    expect(h.tool.onPointerDown(sample(1, 1))).toBe(false);
    h.setSettings({ name: "pencil" });
    expect(h.tool.onPointerDown(sample(1, 1, { button: 1 }))).toBe(false);
    expect(h.tool.onPointerDown(sample(1, 1))).toBe(true);
    expect(h.tool.onPointerDown(sample(6, 6))).toBe(false);
    h.tool.onPointerUp(sample(1, 1));
    expect(h.commands).toHaveLength(1);
  });
});

describe("canonical raster tools", () => {
  it("interpolated pressure and pixel-perfect paths keep canonical ties in all octants", () => {
    for (const pressure of [true, false]) {
      for (const [dx, dy] of [
        [4, 2],
        [2, 4],
        [-4, 2],
        [-2, 4],
        [-4, -2],
        [-2, -4],
        [4, -2],
        [2, -4],
      ]) {
        for (const reverse of [false, true]) {
          const h = setup({ pressure, pixelPerfect: !pressure }, createRgbaBuffer(11, 11));
          const a = sample(5, 5);
          const b = sample(5 + (dx as number), 5 + (dy as number));
          const expected = cloneBuffer(h.buffer);
          line(expected, a, b, RED);
          gesture(h, reverse ? b : a, reverse ? a : b);
          expect(h.buffer).toEqual(expected);
        }
      }
    }
  });

  it.each([
    [
      [0, 0],
      [7, 3],
    ],
    [
      [7, 3],
      [0, 0],
    ],
    [
      [1, 7],
      [4, 0],
    ],
    [
      [4, 0],
      [1, 7],
    ],
  ])("pencil follows core canonical direction-independent Bresenham %j → %j", (a, b) => {
    const h = setup();
    const from = sample(a[0] as number, a[1] as number);
    const to = sample(b[0] as number, b[1] as number);
    const expected = cloneBuffer(h.buffer);
    line(expected, from, to, RED);
    gesture(h, from, to);
    expect(h.buffer).toEqual(expected);
  });

  it.each(["rectangle", "ellipse"] as const)(
    "%s is inclusive in every drag direction, with filled and degenerate shapes",
    (name) => {
      for (const filled of [false, true])
        for (const [from, to, rect] of [
          [[1, 2], [6, 5], { x: 1, y: 2, width: 6, height: 4 }],
          [[6, 2], [1, 5], { x: 1, y: 2, width: 6, height: 4 }],
          [[6, 5], [1, 2], { x: 1, y: 2, width: 6, height: 4 }],
          [[1, 5], [6, 2], { x: 1, y: 2, width: 6, height: 4 }],
          [[3, 1], [3, 6], { x: 3, y: 1, width: 1, height: 6 }],
          [[3, 3], [3, 3], { x: 3, y: 3, width: 1, height: 1 }],
        ] as const) {
          const h = setup({ name, filled });
          const expected = cloneBuffer(h.buffer);
          (name === "rectangle" ? rectangle : ellipse)(expected, rect, RED, { filled });
          gesture(h, sample(from[0], from[1]), sample(to[0], to[1]));
          expect(h.buffer).toEqual(expected);
        }
    },
  );

  it.each(["rectangle", "ellipse"] as const)(
    "%s Shift/Ctrl modifiers constrain inclusive bounds",
    (name) => {
      const cases: [
        Partial<ToolSample>,
        { x: number; y: number; width: number; height: number },
      ][] = [
        [{ shiftKey: true }, { x: 3, y: 3, width: 4, height: 4 }],
        [{ ctrlKey: true }, { x: 0, y: 2, width: 7, height: 3 }],
        [
          { shiftKey: true, ctrlKey: true },
          { x: 0, y: 0, width: 7, height: 7 },
        ],
      ];
      for (const [extra, rect] of cases) {
        const h = setup({ name });
        const expected = cloneBuffer(h.buffer);
        (name === "rectangle" ? rectangle : ellipse)(expected, rect, RED);
        gesture(h, sample(3, 3), sample(6, 4, extra));
        expect(h.buffer).toEqual(expected);
      }
    },
  );

  it.each(["line", "pencil"] as const)(
    "%s Shift chooses the nearest 45 degree direction",
    (name) => {
      const h = setup({ name }, createRgbaBuffer(5, 5));
      gesture(h, sample(0, 0), sample(4, 3, { shiftKey: true }));
      expect(ascii(h.buffer)).toBe("R....\n.R...\n..R..\n...R.\n....R");
    },
  );

  it.each(["pencil", "eraser"] as const)(
    "Shift %s replaces previous turns with one start-to-current line in preview and commit",
    (name) => {
      for (const brushSettings of [
        { size: 1, shape: "square", pixelPerfect: false, pressure: false },
        { size: 3, shape: "circle", pixelPerfect: true, pressure: false },
        { size: 3, shape: "square", pixelPerfect: true, pressure: true },
      ] as const) {
        const source = createRgbaBuffer(12, 12);
        if (name === "eraser")
          rectangle(source, { x: 0, y: 0, width: 12, height: 12 }, RED, { filled: true });
        const h = setup({ name, ...brushSettings }, source);
        const before = serializeProject(h.project);
        const expected = cloneBuffer(source);
        const color = name === "eraser" ? CLEAR : RED;
        if (brushSettings.pressure) {
          const sizes = [1, 1, 2, 2, 2, 2, 3, 3, 3];
          for (const [step, size] of sizes.entries()) {
            const center = { x: 2 + step, y: 2 + step };
            line(expected, center, center, color, { brush: { kind: brushSettings.shape, size } });
          }
        } else {
          line(expected, { x: 2, y: 2 }, { x: 10, y: 10 }, color, {
            brush: { kind: brushSettings.shape, size: brushSettings.size },
          });
        }

        h.tool.onPointerDown(sample(2, 2, { shiftKey: true, pressure: 0 }));
        h.tool.onPointerMove(sample(10, 2, { shiftKey: true, pressure: 1 }));
        const horizontal = h.tool.drawOverlay();
        h.tool.onPointerMove(sample(10, 10, { shiftKey: true, pressure: 1 }));
        const diagonal = h.tool.drawOverlay();
        expect(diagonal).not.toEqual(horizontal);
        expect(diagonal).toEqual({ width: 12, height: 12, data: expected.data });
        expect(serializeProject(h.project)).toEqual(before);
        expect(h.history.undoCount).toBe(0);

        h.tool.onPointerUp(sample(10, 10, { shiftKey: true, pressure: 1 }));
        expect(h.buffer).toEqual(expected);
        expect(h.image()).toEqual(diagonal);
        expect(h.history.undoCount).toBe(1);
        expect(h.commands).toHaveLength(1);
        expect(h.errors).toEqual([]);
      }
    },
  );

  it.each(["pencil", "eraser"] as const)(
    "%s releasing Shift restores the raw freehand path without historical snapping",
    (name) => {
      const source = createRgbaBuffer(12, 12);
      if (name === "eraser")
        rectangle(source, { x: 0, y: 0, width: 12, height: 12 }, RED, { filled: true });
      const h = setup({ name }, source);
      const expected = cloneBuffer(source);
      polyline(
        expected,
        [
          { x: 2, y: 2 },
          { x: 10, y: 5 },
          { x: 10, y: 10 },
        ],
        name === "eraser" ? CLEAR : RED,
      );

      h.tool.onPointerDown(sample(2, 2, { shiftKey: true }));
      h.tool.onPointerMove(sample(10, 5, { shiftKey: true }));
      h.tool.onPointerMove(sample(10, 10, { shiftKey: true }));
      h.tool.drawOverlay();
      h.tool.onPointerMove(sample(10, 10));
      const freehand = h.tool.drawOverlay();
      expect(freehand).toEqual({ width: 12, height: 12, data: expected.data });
      h.tool.onPointerUp(sample(10, 10));
      expect(h.buffer).toEqual(expected);
      expect(h.image()).toEqual(freehand);
      expect(h.history.undoCount).toBe(1);
      expect(h.errors).toEqual([]);
    },
  );

  it("pixel-perfect removes the orthogonal corner after sparse interpolation", () => {
    const h = setup({ pixelPerfect: true }, createRgbaBuffer(5, 5));
    h.tool.onPointerDown(sample(0, 0));
    h.tool.onPointerMove(sample(3, 0));
    h.tool.onPointerUp(sample(3, 3));
    expect(ascii(h.buffer)).toBe("RRR..\n...R.\n...R.\n...R.\n.....");
  });

  it.each(["square", "circle"] as const)(
    "uses core %s brush footprints and ignores pressure by default",
    (shape) => {
      const h = setup({ shape, size: 4 });
      const expected = cloneBuffer(h.buffer);
      polyline(
        expected,
        [
          { x: 2, y: 2 },
          { x: 5, y: 5 },
        ],
        RED,
        { brush: { kind: shape, size: 4 } },
      );
      gesture(h, sample(2, 2, { pressure: 0 }), sample(5, 5, { pressure: 1 }));
      expect(h.buffer).toEqual(expected);
    },
  );

  it("opt-in pressure quantizes interpolated centers to integer brush sizes", () => {
    const h = setup({ pressure: true, size: 3 }, createRgbaBuffer(7, 5));
    gesture(h, sample(1, 2, { pressure: 0 }), sample(5, 2, { pressure: 1 }));
    expect(ascii(h.buffer)).toBe(".......\n.RRRRRR\n.RRRRRR\n...RRRR\n.......");
  });

  it("pressure-enabled Line retains contact width on a realistic zero-pressure release", () => {
    const h = setup({ name: "line", size: 5, pressure: true }, createRgbaBuffer(16, 16));
    const expected = cloneBuffer(h.buffer);
    line(expected, { x: 4, y: 8 }, { x: 11, y: 8 }, RED, {
      brush: { kind: "square", size: 3 },
    });
    h.tool.onPointerDown(sample(4, 8, { pressure: 0.5 }));
    h.tool.onPointerMove(sample(11, 8, { pressure: 0.5 }));
    const preview = h.tool.drawOverlay();
    expect(preview).toEqual({ width: 16, height: 16, data: expected.data });
    expect(preview?.data.filter((value, index) => index % 4 === 3 && value === 255)).toHaveLength(
      30,
    );

    h.tool.onPointerUp(sample(11, 8, { pressure: 0 }));
    expect(h.buffer).toEqual(expected);
    expect(h.image()).toEqual(preview);
    expect(h.commands).toHaveLength(1);
    expect(h.history.undoCount).toBe(1);
    expect(h.errors).toEqual([]);
  });

  it("pressure-enabled Line keeps the release endpoint and Shift while retaining contact width", () => {
    const h = setup({ name: "line", size: 5, pressure: true }, createRgbaBuffer(16, 16));
    const expected = cloneBuffer(h.buffer);
    line(expected, { x: 4, y: 8 }, { x: 11, y: 15 }, RED, {
      brush: { kind: "square", size: 3 },
    });
    h.tool.onPointerDown(sample(4, 8, { pressure: 0.5 }));
    h.tool.onPointerMove(sample(11, 8, { pressure: 0.5 }));
    h.tool.drawOverlay();
    h.tool.onPointerUp(sample(11, 12, { pressure: 0, shiftKey: true }));
    expect(h.buffer).toEqual(expected);
    expect(h.history.undoCount).toBe(1);
    expect(h.errors).toEqual([]);
  });

  it.each(releaseCases)(
    "zero-pressure release preserves $name preview: pressure=$pressure Shift=$shiftKey pixelPerfect=$pixelPerfect",
    ({ name, pressure, shiftKey, pixelPerfect }) => {
      const source = createRgbaBuffer(16, 16);
      if (name === "eraser")
        rectangle(source, { x: 0, y: 0, width: 16, height: 16 }, RED, { filled: true });
      const h = setup({ name, size: 5, pressure, pixelPerfect }, source);
      const expected = cloneBuffer(source);
      line(expected, { x: 4, y: 8 }, { x: 11, y: 8 }, name === "eraser" ? CLEAR : RED, {
        brush: { kind: "square", size: pressure ? 3 : 5 },
      });
      const before = serializeProject(h.project);
      h.tool.onPointerDown(sample(4, 8, { pressure: 0.5, shiftKey }));
      h.tool.onPointerMove(sample(11, 8, { pressure: 0.5, shiftKey }));
      const preview = h.tool.drawOverlay();
      expect(preview).toEqual({ width: 16, height: 16, data: expected.data });
      expect(serializeProject(h.project)).toEqual(before);

      h.tool.onPointerUp(sample(11, 8, { pressure: 0, shiftKey }));
      expect(h.buffer).toEqual(expected);
      expect(h.image()).toEqual(preview);
      expect(h.commands).toHaveLength(1);
      expect(h.history.undoCount).toBe(1);
      expect(h.errors).toEqual([]);
      h.history.undo();
      expect(h.buffer).toEqual(source);
      h.history.redo();
      expect(h.image()).toEqual(preview);
    },
  );

  it.each(releaseCases)(
    "zero-pressure release keeps a new $name endpoint: pressure=$pressure Shift=$shiftKey pixelPerfect=$pixelPerfect",
    ({ name, pressure, shiftKey, pixelPerfect: perfect }) => {
      const source = createRgbaBuffer(16, 16);
      if (name === "eraser")
        rectangle(source, { x: 0, y: 0, width: 16, height: 16 }, RED, { filled: true });
      const h = setup({ name, size: 5, pressure, pixelPerfect: perfect }, source);
      const expected = cloneBuffer(source);
      const color = name === "eraser" ? CLEAR : RED;
      const brush = { kind: "square" as const, size: pressure ? 3 : 5 };
      if (shiftKey || name === "line") {
        line(expected, { x: 4, y: 8 }, { x: 13, y: shiftKey ? 8 : 11 }, color, { brush });
      } else {
        const rawCenters = [
          { x: 4, y: 8 },
          { x: 5, y: 8 },
          { x: 6, y: 8 },
          { x: 7, y: 8 },
          { x: 8, y: 8 },
          { x: 9, y: 8 },
          { x: 10, y: 8 },
          { x: 11, y: 8 },
          { x: 12, y: 9 },
          { x: 12, y: 10 },
          { x: 13, y: 11 },
        ];
        polyline(
          expected,
          perfect
            ? pixelPerfect(rawCenters)
            : [
                { x: 4, y: 8 },
                { x: 11, y: 8 },
                { x: 13, y: 11 },
              ],
          color,
          { brush },
        );
      }

      h.tool.onPointerDown(sample(4, 8, { pressure: 0.5 }));
      h.tool.onPointerMove(sample(11, 8, { pressure: 0.5 }));
      const preview = h.tool.drawOverlay();
      h.tool.onPointerUp(sample(13, 11, { pressure: 0, shiftKey }));
      expect(h.buffer).toEqual(expected);
      expect(h.image()).not.toEqual(preview);
      expect(h.commands).toHaveLength(1);
      expect(h.history.undoCount).toBe(1);
      expect(h.errors).toEqual([]);
    },
  );

  it.each(["line", "pencil", "eraser"] as const)(
    "zero-pressure release retains the latest contact pressure for %s after it changes",
    (name) => {
      const source = createRgbaBuffer(16, 16);
      if (name === "eraser")
        rectangle(source, { x: 0, y: 0, width: 16, height: 16 }, RED, { filled: true });
      const h = setup({ name, size: 5, pressure: true, pixelPerfect: true }, source);
      const expected = cloneBuffer(source);
      const color = name === "eraser" ? CLEAR : RED;
      if (name === "line") {
        line(expected, { x: 4, y: 8 }, { x: 11, y: 8 }, color, {
          brush: { kind: "square", size: 4 },
        });
      } else {
        for (const [step, size] of [2, 2, 3, 3, 3, 3, 4, 4].entries()) {
          const center = { x: 4 + step, y: 8 };
          line(expected, center, center, color, { brush: { kind: "square", size } });
        }
      }
      h.tool.onPointerDown(sample(4, 8, { pressure: 0.25, shiftKey: true }));
      h.tool.onPointerMove(sample(8, 8, { pressure: 0.5, shiftKey: true }));
      h.tool.onPointerMove(sample(11, 8, { pressure: 0.75, shiftKey: true }));
      const preview = h.tool.drawOverlay();
      expect(preview).toEqual({ width: 16, height: 16, data: expected.data });
      h.tool.onPointerUp(sample(11, 8, { pressure: 0, shiftKey: true }));
      expect(h.buffer).toEqual(expected);
      expect(h.image()).toEqual(preview);
      expect(h.errors).toEqual([]);
    },
  );

  it.each(["pencil", "eraser"] as const)(
    "zero-pressure release with Shift released restores %s raw freehand samples",
    (name) => {
      const source = createRgbaBuffer(16, 16);
      if (name === "eraser")
        rectangle(source, { x: 0, y: 0, width: 16, height: 16 }, RED, { filled: true });
      const h = setup({ name, size: 5, pressure: true, pixelPerfect: true }, source);
      const expected = cloneBuffer(source);
      polyline(
        expected,
        [
          { x: 4, y: 8 },
          { x: 10, y: 8 },
          { x: 11, y: 9 },
          { x: 11, y: 12 },
        ],
        name === "eraser" ? CLEAR : RED,
        {
          brush: { kind: "square", size: 3 },
        },
      );
      h.tool.onPointerDown(sample(4, 8, { pressure: 0.5, shiftKey: true }));
      h.tool.onPointerMove(sample(11, 8, { pressure: 0.5, shiftKey: true }));
      h.tool.onPointerMove(sample(11, 12, { pressure: 0.5, shiftKey: true }));
      h.tool.drawOverlay();
      h.tool.onPointerUp(sample(11, 12, { pressure: 0 }));
      expect(h.buffer).toEqual(expected);
      expect(h.commands).toHaveLength(1);
      expect(h.errors).toEqual([]);
    },
  );

  it.each(
    (["line", "pencil", "eraser"] as const).flatMap((name) =>
      [1, 64].map((size) => ({ name, size })),
    ),
  )("zero-pressure release preserves $name brush bound $size", ({ name, size }) => {
    const source = createRgbaBuffer(96, 96);
    if (name === "eraser")
      rectangle(source, { x: 0, y: 0, width: 96, height: 96 }, RED, { filled: true });
    const h = setup({ name, size, pressure: true, pixelPerfect: true }, source);
    const expected = cloneBuffer(source);
    line(expected, { x: 40, y: 48 }, { x: 47, y: 48 }, name === "eraser" ? CLEAR : RED, {
      brush: { kind: "square", size: size === 1 ? 1 : 33 },
    });
    h.tool.onPointerDown(sample(40, 48, { pressure: 0.5, shiftKey: true }));
    h.tool.onPointerMove(sample(47, 48, { pressure: 0.5, shiftKey: true }));
    const preview = h.tool.drawOverlay();
    h.tool.onPointerUp(sample(47, 48, { pressure: 0, shiftKey: true }));
    expect(h.buffer).toEqual(expected);
    expect(h.image()).toEqual(preview);
    expect(h.errors).toEqual([]);
  });

  it.each(
    (["line", "pencil", "eraser"] as const).flatMap((name) =>
      [Number.NaN, -0.1, 1.1, Number.POSITIVE_INFINITY].map((pressure) => ({ name, pressure })),
    ),
  )(
    "pressure-enabled $name rejects malformed release pressure $pressure atomically",
    ({ name, pressure }) => {
      const h = setup({ name, size: 5, pressure: true, pixelPerfect: true });
      const before = serializeProject(h.project);
      h.tool.onPointerDown(sample(1, 1, { shiftKey: true }));
      h.tool.onPointerMove(sample(6, 1, { shiftKey: true }));
      h.tool.drawOverlay();
      h.tool.onPointerUp(sample(6, 1, { pressure, shiftKey: true }));
      expect(h.errors).toHaveLength(1);
      expect(serializeProject(h.project)).toEqual(before);
      expect(h.commands).toHaveLength(0);
      expect(h.history.undoCount).toBe(0);
      expect(h.tool.drawOverlay()).toBeNull();
    },
  );

  it("eraser clears exact bytes and uses the same gap-free path", () => {
    const buffer = createRgbaBuffer(5, 5);
    rectangle(buffer, { x: 0, y: 0, width: 5, height: 5 }, RED, { filled: true });
    const h = setup({ name: "eraser" }, buffer);
    gesture(h, sample(0, 0), sample(4, 4));
    expect(ascii(h.buffer)).toBe(".RRRR\nR.RRR\nRR.RR\nRRR.R\nRRRR.");
  });

  it("flood fill stays in the seed component and commits on up", () => {
    const buffer = createRgbaBuffer(5, 5);
    line(buffer, { x: 2, y: 0 }, { x: 2, y: 4 }, BLUE);
    const h = setup({ name: "fill" }, buffer);
    const expected = cloneBuffer(buffer);
    floodFill(expected, { x: 0, y: 0 }, RED);
    gesture(h, sample(0, 0), sample(4, 4));
    expect(h.buffer).toEqual(expected);
    expect(ascii(h.buffer)).toBe("RRB..\nRRB..\nRRB..\nRRB..\nRRB..");
  });

  it.each([0, 2])(
    "gradient fills the cel with core Bayer4, button %s chooses direction",
    (button) => {
      const h = setup({ name: "gradient" });
      const expected = cloneBuffer(h.buffer);
      gradientFill(
        expected,
        { x: 0, y: 0, width: 8, height: 8 },
        { x: 1, y: 2 },
        { x: 6, y: 5 },
        button === 2 ? BLUE : RED,
        button === 2 ? RED : BLUE,
      );
      gesture(h, sample(1, 2, { button }), sample(6, 5, { button }));
      expect(h.buffer).toEqual(expected);
    },
  );
});

describe("colors, offsets and command validation", () => {
  it.each([
    ["rgba", "primary"],
    ["rgba", "secondary"],
    ["rgba", "both"],
    ["indexed", "primary"],
    ["indexed", "secondary"],
    ["indexed", "both"],
  ] as const)(
    "accepts named palette %s colors in %s settings and swatch replacements",
    (mode, named) => {
      const h = setup({}, mode === "rgba" ? createRgbaBuffer(3, 3) : createIndexedBuffer(3, 3));
      const palette = h.project.palettes[0];
      if (!palette) throw new Error("missing palette");
      palette.colors = [
        { ...CLEAR, name: "Clear" },
        { ...RED, name: "Scarlet" },
        { ...BLUE, name: "Cobalt" },
      ];
      const before = JSON.stringify(h.project.palettes);
      h.setSettings({
        primary: named === "secondary" ? RED : (palette.colors[1] as RGBA),
        secondary: named === "primary" ? BLUE : (palette.colors[2] as RGBA),
      });

      gesture(h, sample(0, 0));
      gesture(h, sample(1, 1, { button: 2 }));
      h.setSettings({ primary: palette.colors[2] as RGBA });
      gesture(h, sample(2, 2));

      expect(ascii(h.buffer)).toBe("R..\n.B.\n..B");
      expect(h.commands).toHaveLength(3);
      expect(h.history.undoCount).toBe(3);
      expect(JSON.stringify(h.project.palettes)).toBe(before);
      expect(h.errors).toEqual([]);
    },
  );

  it.each(["primary", "secondary"] as const)(
    "named %s colors still require valid byte channels",
    (selected) => {
      for (const invalid of [Number.NaN, -1, 256, 0.5]) {
        const h = setup();
        const color = { ...RED, r: invalid, name: "Invalid" };
        h.setSettings({ [selected]: color });
        const before = serializeProject(h.project);
        expect(h.tool.onPointerDown(sample(0, 0))).toBe(false);
        expect(h.errors).toHaveLength(1);
        expect(serializeProject(h.project)).toEqual(before);
        expect(h.history.undoCount).toBe(0);
      }
    },
  );

  it.each([0, 2])(
    "Pan+Alt samples the committed visible composite without drawing, button %s",
    (button) => {
      const h = setup({ name: "pan" });
      const sprite = h.project.sprites[0];
      if (!sprite) throw new Error("missing sprite");
      const upper = createLayer({ id: "upper", opacity: 128 });
      const overlay = createRgbaBuffer(8, 8);
      line(overlay, { x: 1, y: 1 }, { x: 1, y: 1 }, BLUE);
      sprite.layers.push(upper);
      sprite.cels.push(createCel({ layerId: upper.id, frameIndex: 0, buffer: overlay }));
      const before = serializeProject(h.project);

      expect(h.tool.onPointerDown(sample(1, 1, { button }))).toBe(false);
      expect(h.tool.onPointerDown(sample(1, 1, { button, altKey: true }))).toBe(true);
      h.tool.onPointerUp(sample(1, 1, { button, altKey: true }));

      expect(h.picks).toEqual([{ color: { ...BLUE, a: 128 }, secondary: button === 2 }]);
      expect(serializeProject(h.project)).toEqual(before);
      expect(h.commands).toHaveLength(0);
      expect(h.history.undoCount).toBe(0);
      expect(h.history.redoCount).toBe(0);
      expect(h.tool.drawing).toBe(false);
      expect(h.tool.drawOverlay()).toBeNull();
      expect(h.errors).toEqual([]);
    },
  );

  it("right button draws secondary and Alt picks committed pixels while ignoring preview", () => {
    const h = setup();
    gesture(h, sample(2, 2, { button: 2 }));
    h.tool.onPointerDown(sample(3, 3));
    h.tool.drawOverlay();
    h.tool.cancel();
    h.tool.onPointerDown(sample(3, 3, { altKey: true }));
    h.tool.onPointerDown(sample(2, 2, { altKey: true, button: 2 }));
    expect(h.picks).toEqual([
      { color: CLEAR, secondary: false },
      { color: BLUE, secondary: true },
    ]);
    expect(h.history.undoCount).toBe(1);
  });

  it("picker samples the visible layer composite, including alpha", () => {
    const h = setup({ name: "picker" });
    const sprite = h.project.sprites[0];
    if (!sprite) throw new Error("missing sprite");
    const upper = createLayer({ id: "upper", opacity: 128 });
    sprite.layers.push(upper);
    const overlay = createRgbaBuffer(8, 8);
    line(overlay, { x: 1, y: 1 }, { x: 1, y: 1 }, BLUE);
    sprite.cels.push(createCel({ layerId: upper.id, frameIndex: 0, buffer: overlay }));
    h.tool.onPointerDown(sample(1, 1));
    expect(h.picks).toEqual([{ color: { ...BLUE, a: 128 }, secondary: false }]);
    expect(h.history.undoCount).toBe(0);
    expect(h.tool.drawing).toBe(false);
  });

  it("maps sprite coordinates through addressed cel offsets and clips outside the cel", () => {
    const h = setup({}, createRgbaBuffer(3, 3), { x: 2, y: 1 }, { width: 8, height: 8 });
    gesture(h, sample(0, 2), sample(7, 2));
    expect(ascii(h.buffer)).toBe("...\nRRR\n...");
    expect(h.commands[0]?.type).toBe("SetPixels");
    expect(h.commands[0]?.params).toMatchObject({
      pixels: [
        { x: 0, y: 1, color: RED },
        { x: 1, y: 1, color: RED },
        { x: 2, y: 1, color: RED },
      ],
    });
  });

  it("uses the addressed link offset while commands update the shared owner", () => {
    const h = setup({}, createRgbaBuffer(3, 3), { x: 0, y: 0 }, { width: 8, height: 8 });
    const sprite = h.project.sprites[0];
    const owner = sprite?.cels[0];
    if (!sprite || !owner) throw new Error("missing owner");
    sprite.layers.push(createLayer({ id: "linked" }));
    sprite.cels.push(createLinkedCel(owner, { layerId: "linked", frameIndex: 0, x: 4, y: 2 }));
    h.target.layerId = "linked";
    gesture(h, sample(4, 3), sample(6, 3));
    expect(ascii(h.buffer)).toBe("...\nRRR\n...");
    expect(sprite.cels[1]?.buffer.data).toBe(owner.buffer.data);
    expect(h.commands[0]?.params).toMatchObject({ target: { layerId: "linked" } });
  });

  it("stamps a brush overlapping the cel when its center is outside", () => {
    const h = setup({ size: 3 }, createRgbaBuffer(3, 3));
    gesture(h, sample(-1, 1));
    expect(ascii(h.buffer)).toBe("R..\nR..\nR..");
  });

  it("indexed strokes use palette indices, erase to zero and pick palette colors", () => {
    const h = setup({}, createIndexedBuffer(5, 5));
    gesture(h, sample(0, 0), sample(4, 4));
    expect(ascii(h.buffer)).toBe("R....\n.R...\n..R..\n...R.\n....R");
    h.setSettings({ name: "eraser" });
    gesture(h, sample(2, 2));
    expect(h.buffer.data[12]).toBe(0);
    h.setSettings({ name: "picker" });
    h.tool.onPointerDown(sample(1, 1));
    expect(h.picks).toEqual([{ color: RED, secondary: false }]);
  });

  it("indexed picker maps a translucent composite to the nearest visible palette color", () => {
    const h = setup({ name: "picker" }, createIndexedBuffer(3, 3));
    const sprite = h.project.sprites[0];
    const layer = sprite?.layers[0];
    if (!sprite || !layer) throw new Error("missing layer");
    layer.opacity = 128;
    h.history.execute({
      type: "SetPixels",
      params: { target: h.target, pixels: [{ x: 1, y: 1, color: 1 }] },
    });
    h.tool.onPointerDown(sample(1, 1));
    h.tool.onPointerDown(sample(0, 0, { button: 2 }));
    expect(h.picks).toEqual([
      { color: RED, secondary: false },
      { color: CLEAR, secondary: true },
    ]);
  });

  it("rejects unavailable indexed colors instead of silently quantizing drawing", () => {
    const h = setup({ primary: { r: 17, g: 18, b: 19, a: 255 } }, createIndexedBuffer(5, 5));
    const before = serializeProject(h.project);
    h.tool.onPointerDown(sample(2, 2));
    h.tool.onPointerUp(sample(2, 2));
    expect(h.errors).toHaveLength(1);
    expect(serializeProject(h.project)).toEqual(before);
    expect(h.commands).toHaveLength(0);
  });

  it("linked locked content rejects preview and live commit atomically", () => {
    const h = setup();
    const sprite = h.project.sprites[0];
    const owner = sprite?.cels[0];
    if (!sprite || !owner) throw new Error("missing owner");
    sprite.layers.push(createLayer({ id: "locked", locked: true }));
    sprite.cels.push(createLinkedCel(owner, { layerId: "locked", frameIndex: 0 }));
    const before = serializeProject(h.project);
    h.tool.onPointerDown(sample(1, 1));
    expect(h.tool.drawOverlay()).toBeNull();
    h.tool.onPointerUp(sample(2, 2));
    expect(h.errors).toHaveLength(1);
    expect(h.errors[0]).toMatch(/locked/i);
    expect(serializeProject(h.project)).toEqual(before);
    expect(h.commands).toHaveLength(0);
  });

  it.each([sample(0.5, 0), sample(Number.NaN, 0), sample(1_000_001, 0), sample(0, -1_000_001)])(
    "invalid integer coordinates are rejected before commit %j",
    (invalid) => {
      const h = setup();
      const before = serializeProject(h.project);
      h.tool.onPointerDown(sample(1, 1));
      h.tool.onPointerMove(invalid);
      h.tool.onPointerUp(sample(2, 2));
      expect(h.errors).toHaveLength(1);
      expect(serializeProject(h.project)).toEqual(before);
      expect(h.history.undoCount).toBe(0);
    },
  );

  it("enforces the source-sample work bound without mutating live bytes", () => {
    const h = setup({ pixelPerfect: true });
    h.tool.onPointerDown(sample(0, 0));
    h.tool.onPointerUp(sample(100_000, 0));
    expect(h.errors).toHaveLength(1);
    expect(h.errors[0]).toMatch(/65536|bound|limit/i);
    expect(h.history.undoCount).toBe(0);
  });

  it("accepts exactly 65536 source samples when up repeats the final sample", () => {
    const h = setup({ name: "line" });
    h.tool.onPointerDown(sample(0, 0));
    for (let i = 1; i < 65536; i++) h.tool.onPointerMove(sample(i % 2, 0));
    h.tool.onPointerUp(sample(1, 0));
    expect(h.errors).toEqual([]);
    expect(h.commands).toHaveLength(1);
    expect(ascii(h.buffer).split("\n")[0]).toBe("RR......");
  });

  it("rejects an overflowing source path before rasterizing", () => {
    const h = setup({ name: "line" });
    h.tool.onPointerDown(sample(0, 0));
    for (let i = 1; i <= 65536; i++) h.tool.onPointerMove(sample(i % 2, 0));
    h.tool.onPointerUp(sample(1, 0));
    expect(h.errors).toHaveLength(1);
    expect(h.history.undoCount).toBe(0);
    expect(h.tool.drawOverlay()).toBeNull();
  });

  it("keeps the core aggregate brush-work rejection atomic", () => {
    const h = setup({ size: 64 }, createRgbaBuffer(64, 64));
    h.tool.onPointerDown(sample(0, 32));
    for (let i = 1; i < 70; i++) h.tool.onPointerMove(sample(i % 2 ? 63 : 0, 32));
    h.tool.onPointerUp(sample(63, 32));
    expect(h.errors).toHaveLength(1);
    expect(h.errors[0]).toMatch(/visits/i);
    expect(h.history.undoCount).toBe(0);
    expect(h.buffer.data.every((value) => value === 0)).toBe(true);
  });

  it.each([0, 65, 1.5])("invalid brush size %s fails without a gesture", (size) => {
    const h = setup({ size });
    expect(h.tool.onPointerDown(sample(0, 0))).toBe(false);
    expect(h.errors).toHaveLength(1);
    expect(h.tool.drawing).toBe(false);
    expect(h.history.undoCount).toBe(0);
  });

  it("validates pressure only when enabled", () => {
    const h = setup();
    gesture(h, sample(0, 0, { pressure: Number.NaN }));
    h.setSettings({ pressure: true });
    expect(h.tool.onPointerDown(sample(1, 1, { pressure: 2 }))).toBe(false);
    expect(h.errors).toHaveLength(1);
    expect(h.history.undoCount).toBe(1);
  });

  it("chunks a large net diff into one atomic undoable Batch", () => {
    const h = setup({ name: "fill" }, createIndexedBuffer(257, 256));
    gesture(h, sample(0, 0));
    const command = h.commands[0];
    expect(command?.type).toBe("Batch");
    if (command?.type !== "Batch") throw new Error("missing Batch");
    expect(command.params.commands).toHaveLength(2);
    for (const child of command.params.commands) {
      expect(child.type).toBe("SetPixels");
      if (child.type === "SetPixels") expect(child.params.pixels.length).toBeLessThanOrEqual(65536);
    }
    expect(h.buffer.data.every((value) => value === 1)).toBe(true);
    expect(h.history.undoCount).toBe(1);
    h.history.undo();
    expect(h.buffer.data.every((value) => value === 0)).toBe(true);
    createCommand(command);
  }, 30_000);
});
