import {
  createCel,
  createIndexedBuffer,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  type PixelBuffer,
  type Project,
  serializeProject,
} from "@dottery/core";
import type { CelTarget } from "@dottery/core/commands";
import type { RasterImage } from "@dottery/core/formats";
import {
  cloneSelection,
  createSelection,
  rectangleSelection,
  type SelectionMask,
  selectionContains,
} from "@dottery/core/selection";
import { describe, expect, it } from "vitest";
import type { ToolSample } from "../tools/types.js";
import { createSelectionTool } from "./tools.js";
import type { SelectionEditor, SelectionToolSettings } from "./types.js";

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

function projectFor(buffer: PixelBuffer = createRgbaBuffer(5, 5)): Project {
  const palette = createPalette({
    id: "palette",
    colors: [
      { r: 0, g: 0, b: 0, a: 0 },
      { r: 100, g: 20, b: 30, a: 255 },
      { r: 100, g: 20, b: 30, a: 255 },
    ],
  });
  return createProject({
    palettes: [palette],
    sprites: [
      createSprite({
        id: "sprite",
        width: buffer.width,
        height: buffer.height,
        colorMode: buffer.colorMode,
        paletteId: palette.id,
        layers: [createLayer({ id: "ink" })],
        cels: [createCel({ layerId: "ink", frameIndex: 0, buffer })],
      }),
    ],
  });
}

function setup(settings: Partial<SelectionToolSettings> = {}, project = projectFor()) {
  let mask: SelectionMask | null = null;
  let original: SelectionMask | null = null;
  let floating = false;
  let preview: RasterImage | null = null;
  let commits = 0;
  let cancels = 0;
  let current = {
    name: "select-rect",
    tolerance: 0,
    contiguous: true,
    ...settings,
  } as SelectionToolSettings;
  let target: CelTarget = { spriteId: "sprite", layerId: "ink", frameIndex: 0 };
  const errors: string[] = [];
  const selections: { mask: SelectionMask | null; notify: boolean }[] = [];
  const moves: { dx: number; dy: number; commit: boolean }[] = [];
  // The double owns transient state only; real core helpers/compositing produce every mask.
  const editor: SelectionEditor = {
    get selection() {
      return mask;
    },
    get preview() {
      return preview;
    },
    get floating() {
      return floating;
    },
    hasClipboard: false,
    select(next, notify = true) {
      mask = next === null ? null : cloneSelection(next);
      selections.push({ mask, notify });
    },
    move(dx, dy, commit = false) {
      if (!floating) {
        original = mask;
        const sprite = project.sprites[0];
        if (!sprite) throw new Error("Missing test sprite");
        if (!mask)
          mask = rectangleSelection(sprite.width, sprite.height, {
            x: 0,
            y: 0,
            width: sprite.width,
            height: sprite.height,
          });
      }
      floating = true;
      preview = { width: 1, height: 1, data: new Uint8ClampedArray([1, 2, 3, 255]) };
      moves.push({ dx, dy, commit });
      if (commit) editor.commit();
    },
    commit() {
      if (floating) commits++;
      floating = false;
      preview = null;
    },
    cancel() {
      cancels++;
      if (floating) mask = original;
      floating = false;
      preview = null;
    },
    copy: () => null,
    cut: () => null,
    paste() {},
    transform() {},
    previewTransform() {},
    crop() {},
    trim() {},
  };
  const tool = createSelectionTool({
    editor,
    project,
    getTarget: () => target,
    getSettings: () => current,
    error: (message) => errors.push(message),
  });
  return {
    tool,
    editor,
    project,
    errors,
    selections,
    moves,
    get commits() {
      return commits;
    },
    get cancels() {
      return cancels;
    },
    setSettings(next: Partial<SelectionToolSettings>) {
      current = { ...current, ...next };
    },
    setTarget(next: CelTarget) {
      target = next;
    },
  };
}

function ascii(mask: SelectionMask | null): string {
  if (!mask) return "null";
  return Array.from({ length: mask.height }, (_, y) =>
    Array.from({ length: mask.width }, (_, x) => (selectionContains(mask, x, y) ? "#" : ".")).join(
      "",
    ),
  ).join("\n");
}

describe("selection pointer masks", () => {
  it("wand uses visible guide pixels rather than the artwork export", () => {
    const project = projectFor();
    const sprite = project.sprites[0];
    if (!sprite) throw new Error("Missing fixture sprite");
    sprite.layers.push(createLayer({ id: "guide", isGuide: true }));
    sprite.cels.push(
      createCel({
        layerId: "guide",
        frameIndex: 0,
        buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([100, 20, 30, 255])),
      }),
    );
    const h = setup({ name: "wand" }, project);
    expect(h.tool.onPointerDown(sample(0, 0))).toBe(true);
    expect(ascii(h.editor.selection)).toBe("#....\n.....\n.....\n.....\n.....");
    expect(h.errors).toEqual([]);
  });

  it("previews inclusive reversed rectangles, clips them and finalizes only on release", () => {
    const h = setup();
    const before = serializeProject(h.project);
    expect(h.tool.active).toBe(true);
    expect(h.tool.drawing).toBe(false);
    expect(h.tool.onPointerDown(sample(3, 2))).toBe(true);
    expect(h.tool.drawing).toBe(true);
    h.tool.onPointerMove(sample(-1, -1));
    expect(ascii(h.editor.selection)).toBe("####.\n####.\n####.\n.....\n.....");
    expect(h.selections.every(({ notify }) => !notify)).toBe(true);
    h.tool.onPointerUp(sample(1, 1));
    expect(ascii(h.editor.selection)).toBe(".....\n.###.\n.###.\n.....\n.....");
    expect(h.selections.at(-1)?.notify).toBe(true);
    expect(h.tool.drawing).toBe(false);
    expect(serializeProject(h.project)).toEqual(before);
    expect(h.errors).toEqual([]);
  });

  it("matches the core's filled midpoint ellipse golden", () => {
    const h = setup({ name: "select-ellipse" });
    h.tool.onPointerDown(sample(4, 4));
    h.tool.onPointerUp(sample(0, 0));
    expect(ascii(h.editor.selection)).toBe(".###.\n#####\n#####\n#####\n.###.");
  });

  it("clips the ellipse after rasterization, preserving its off-canvas geometry", () => {
    const h = setup({ name: "select-ellipse" }, projectFor(createRgbaBuffer(3, 2)));
    h.tool.onPointerDown(sample(-1, 0));
    h.tool.onPointerUp(sample(2, 3));
    expect(ascii(h.editor.selection)).toBe("##.\n###");
  });

  it.each([
    [false, false, "..###\n.....\n.....\n.....\n....."],
    [true, false, "#####\n.....\n.....\n.....\n....."],
    [false, true, "##...\n.....\n.....\n.....\n....."],
    [true, true, "..#..\n.....\n.....\n.....\n....."],
  ])("combines Shift=%s Ctrl=%s against the initial mask", (shiftKey, ctrlKey, want) => {
    const h = setup();
    const original = rectangleSelection(5, 5, { x: 0, y: 0, width: 3, height: 1 });
    h.editor.select(original);
    h.tool.onPointerDown(sample(2, 0, { shiftKey, ctrlKey }));
    h.tool.onPointerMove(sample(0, 4, { shiftKey, ctrlKey }));
    h.tool.onPointerUp(sample(4, 0, { shiftKey, ctrlKey }));
    expect(ascii(h.editor.selection)).toBe(want);
    expect(ascii(original)).toBe("###..\n.....\n.....\n.....\n.....");
  });

  it("uses current modifiers without accumulating earlier previews", () => {
    const h = setup();
    h.editor.select(rectangleSelection(5, 5, { x: 4, y: 4, width: 1, height: 1 }));
    h.tool.onPointerDown(sample(0, 0));
    h.tool.onPointerMove(sample(3, 3, { shiftKey: true }));
    h.tool.onPointerUp(sample(1, 1, { shiftKey: true }));
    expect(ascii(h.editor.selection)).toBe("##...\n##...\n.....\n.....\n....#");
  });

  it.each([
    [true, false, "#....\n.....\n.....\n.....\n....."],
    [false, true, ".....\n.....\n.....\n.....\n....."],
    [true, true, ".....\n.....\n.....\n.....\n....."],
  ])(
    "keeps empty selection distinct from unrestricted with Shift=%s Ctrl=%s",
    (shiftKey, ctrlKey, want) => {
      const h = setup();
      h.editor.select(createSelection(5, 5));
      h.tool.onPointerDown(sample(0, 0, { shiftKey, ctrlKey }));
      h.tool.onPointerUp(sample(0, 0, { shiftKey, ctrlKey }));
      expect(ascii(h.editor.selection)).toBe(want);
    },
  );

  it("starts a Shift selection from no boundary and subtracts Ctrl from unrestricted pixels", () => {
    const add = setup();
    add.tool.onPointerDown(sample(0, 0, { shiftKey: true }));
    add.tool.onPointerUp(sample(0, 0, { shiftKey: true }));
    expect(ascii(add.editor.selection)).toBe("#....\n.....\n.....\n.....\n.....");
    const subtract = setup();
    subtract.tool.onPointerDown(sample(0, 0, { ctrlKey: true }));
    subtract.tool.onPointerUp(sample(0, 0, { ctrlKey: true }));
    expect(ascii(subtract.editor.selection)).toBe(".####\n#####\n#####\n#####\n#####");
  });

  it("retains every distinct coalesced lasso vertex and clips the polygon", () => {
    const h = setup({ name: "lasso" });
    h.tool.onPointerDown(sample(-1, -1));
    for (const [x, y] of [
      [4, -1],
      [4, 1],
      [1, 1],
      [1, 4],
      [-1, 4],
    ])
      h.tool.onPointerMove(sample(x as number, y as number));
    h.tool.onPointerUp(sample(-1, -1));
    expect(ascii(h.editor.selection)).toBe("####.\n#....\n#....\n#....\n.....");
    expect(h.errors).toEqual([]);
  });

  it("includes the last lasso vertex from pointerup before closing the polygon", () => {
    const h = setup({ name: "lasso" });
    h.tool.onPointerDown(sample(0, 0));
    h.tool.onPointerMove(sample(4, 0));
    h.tool.onPointerUp(sample(0, 4));
    expect(ascii(h.editor.selection)).toBe("####.\n###..\n##...\n#....\n.....");
  });

  it("accepts 4096 lasso vertices, deduplicates stationary samples and rejects vertex 4097", () => {
    const h = setup({ name: "lasso" }, projectFor(createRgbaBuffer(1, 1)));
    h.tool.onPointerDown(sample(0, 0));
    for (let i = 1; i < 4096; i++) h.tool.onPointerMove(sample(i % 2, 0));
    h.tool.onPointerMove(sample(1, 0));
    expect(h.tool.drawing).toBe(true);
    expect(h.errors).toEqual([]);
    h.tool.onPointerUp(sample(1, 0));
    expect(h.errors).toEqual([]);
    h.editor.select(createSelection(1, 1, true));
    const committed = ascii(h.editor.selection);
    h.tool.onPointerDown(sample(0, 0));
    for (let i = 1; i <= 4096; i++) h.tool.onPointerMove(sample(i % 2, 0));
    expect(h.errors).toHaveLength(1);
    expect(h.errors[0]).toMatch(/4096/);
    expect(h.tool.drawing).toBe(false);
    expect(ascii(h.editor.selection)).toBe(committed);
  });

  it.each(["cancel", "Escape"])(
    "%s restores the original mask but retains finalized selections",
    (action) => {
      const h = setup();
      h.editor.select(rectangleSelection(5, 5, { x: 4, y: 4, width: 1, height: 1 }));
      h.tool.onPointerDown(sample(0, 0));
      h.tool.onPointerMove(sample(3, 3));
      if (action === "cancel") h.tool.cancel();
      else expect(h.tool.onKey("Escape")).toBe(true);
      h.tool.onPointerUp(sample(3, 3));
      expect(ascii(h.editor.selection)).toBe(".....\n.....\n.....\n.....\n....#");
      expect(h.selections.at(-1)?.notify).toBe(true);
      h.tool.onPointerDown(sample(1, 1));
      h.tool.onPointerUp(sample(1, 1));
      h.tool.cancel();
      expect(ascii(h.editor.selection)).toBe(".....\n.#...\n.....\n.....\n.....");
      expect(h.cancels).toBe(0);
    },
  );

  it("restores an unrestricted initial selection on cancellation", () => {
    const h = setup();
    h.tool.onPointerDown(sample(0, 0));
    h.tool.cancel();
    expect(h.editor.selection).toBeNull();
  });

  it("Enter finalizes the last selection preview and ignores subsequent pointerup", () => {
    const h = setup();
    h.tool.onPointerDown(sample(1, 1));
    h.tool.onPointerMove(sample(2, 2));
    expect(h.tool.onKey("Enter")).toBe(true);
    h.tool.onPointerUp(sample(4, 4));
    expect(ascii(h.editor.selection)).toBe(".....\n.##..\n.##..\n.....\n.....");
    expect(h.selections.filter(({ notify }) => notify)).toHaveLength(1);
    expect(h.tool.drawing).toBe(false);
  });
});

describe("wand committed composite sampling", () => {
  const buffer = () =>
    createRgbaBuffer(
      5,
      1,
      new Uint8ClampedArray([
        100, 20, 30, 255, 101, 20, 30, 255, 240, 20, 30, 255, 100, 20, 30, 255, 100, 20, 30, 253,
      ]),
    );
  it.each([
    [true, 0, "#...."],
    [true, 1, "##..."],
    [false, 0, "#..#."],
    [false, 1, "##.#."],
    [false, 2, "##.##"],
    [true, 255, "#####"],
  ])("contiguous=%s tolerance=%s uses inclusive RGBA distance", (contiguous, tolerance, want) => {
    const h = setup({ name: "wand", contiguous, tolerance }, projectFor(buffer()));
    h.tool.onPointerDown(sample(0, 0));
    h.tool.onPointerUp(sample(4, 0));
    expect(ascii(h.editor.selection)).toBe(want);
    expect(h.errors).toEqual([]);
  });

  it("matches rendered indexed colors rather than raw palette indices", () => {
    const h = setup(
      { name: "wand", contiguous: false },
      projectFor(createIndexedBuffer(3, 1, new Uint8Array([1, 0, 2]))),
    );
    h.tool.onPointerDown(sample(0, 0));
    h.tool.onPointerUp(sample(0, 0));
    expect(ascii(h.editor.selection)).toBe("#.#");
  });

  it("an out-of-canvas seed selects nothing and can be cancelled", () => {
    const h = setup({ name: "wand" });
    h.tool.onPointerDown(sample(-1, 0));
    expect(ascii(h.editor.selection)).toBe(".....\n.....\n.....\n.....\n.....");
    h.tool.cancel();
    expect(h.editor.selection).toBeNull();
  });

  it("samples visible offset layers and ignores hidden layer bytes and floating previews", () => {
    const project = projectFor(
      createRgbaBuffer(
        3,
        1,
        new Uint8ClampedArray([100, 20, 30, 255, 100, 20, 30, 255, 100, 20, 30, 255]),
      ),
    );
    const sprite = project.sprites[0];
    if (!sprite) throw new Error("Missing sprite");
    sprite.layers.push(createLayer({ id: "cover" }), createLayer({ id: "hidden", visible: false }));
    sprite.cels.push(
      createCel({
        layerId: "cover",
        frameIndex: 0,
        x: 1,
        buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([1, 2, 3, 255])),
      }),
      createCel({ layerId: "hidden", frameIndex: 0, buffer: createRgbaBuffer(3, 1) }),
    );
    const h = setup({ name: "wand", contiguous: false }, project);
    h.editor.move(0, 0);
    h.tool.onPointerDown(sample(0, 0));
    h.tool.onPointerUp(sample(0, 0));
    expect(ascii(h.editor.selection)).toBe("#.#");
  });
});

describe("move pointer and keyboard lifecycle", () => {
  it("selects all through the editor, previews absolute deltas and commits release once", () => {
    const h = setup({ name: "move" });
    const before = serializeProject(h.project);
    h.tool.onPointerDown(sample(2, 3));
    expect(ascii(h.editor.selection)).toBe("#####\n#####\n#####\n#####\n#####");
    h.tool.onPointerMove(sample(4, 1));
    expect(h.moves.at(-1)).toEqual({ dx: 2, dy: -2, commit: false });
    expect(h.tool.drawOverlay()).toBe(h.editor.preview);
    expect(h.tool.drawing).toBe(true);
    expect(h.commits).toBe(0);
    expect(serializeProject(h.project)).toEqual(before);
    h.tool.onPointerUp(sample(5, 2));
    h.tool.onPointerUp(sample(5, 2));
    expect(h.moves.at(-1)).toEqual({ dx: 3, dy: -1, commit: true });
    expect(h.commits).toBe(1);
    expect(h.tool.drawing).toBe(false);
  });

  it("Enter commits a pointer move once and retires the eventual pointerup", () => {
    const h = setup({ name: "move" });
    h.tool.onPointerDown(sample(1, 1));
    h.tool.onPointerMove(sample(3, 2));
    expect(h.tool.onKey("Enter")).toBe(true);
    h.tool.onPointerUp(sample(4, 4));
    expect(h.commits).toBe(1);
    expect(h.moves.at(-1)).toEqual({ dx: 2, dy: 1, commit: false });
    expect(h.tool.onKey("Enter")).toBe(false);
  });

  it("accumulates arrows as floating absolute deltas and commits with Enter", () => {
    const h = setup({ name: "move" });
    expect(h.tool.onKey("ArrowRight")).toBe(true);
    expect(h.tool.onKey("ArrowDown")).toBe(true);
    expect(h.tool.onKey("ArrowRight")).toBe(true);
    expect(h.moves.at(-1)).toEqual({ dx: 2, dy: 1, commit: false });
    expect(h.tool.drawing).toBe(true);
    expect(h.commits).toBe(0);
    h.tool.onKey("Enter");
    expect(h.commits).toBe(1);
    h.tool.onKey("ArrowLeft");
    expect(h.moves.at(-1)).toEqual({ dx: -1, dy: 0, commit: false });
  });

  it("continues a keyboard preview when the pointer starts dragging", () => {
    const h = setup({ name: "move" });
    h.tool.onKey("ArrowRight");
    h.tool.onPointerDown(sample(1, 1));
    h.tool.onPointerUp(sample(2, 3));
    expect(h.moves.at(-1)).toEqual({ dx: 2, dy: 2, commit: true });
  });

  it("arrows during pointer contact update the same absolute move", () => {
    const h = setup({ name: "move" });
    h.tool.onPointerDown(sample(1, 1));
    h.tool.onPointerMove(sample(2, 2));
    h.tool.onKey("ArrowLeft");
    expect(h.moves.at(-1)).toEqual({ dx: 0, dy: 1, commit: false });
    h.tool.onPointerUp(sample(3, 3));
    expect(h.moves.at(-1)).toEqual({ dx: 1, dy: 2, commit: true });
  });

  it("resets the accumulated delta after the editor externally discards a floating edit", () => {
    const h = setup({ name: "move" });
    h.tool.onKey("ArrowRight");
    h.editor.cancel();
    h.tool.onKey("ArrowDown");
    expect(h.moves.at(-1)).toEqual({ dx: 0, dy: 1, commit: false });
  });

  it.each(["cancel", "Escape"])(
    "%s discards a floating preview and its implicit all-selection",
    (action) => {
      const h = setup({ name: "move" });
      h.tool.onKey("ArrowUp");
      if (action === "cancel") h.tool.cancel();
      else expect(h.tool.onKey("Escape")).toBe(true);
      expect(h.editor.selection).toBeNull();
      expect(h.editor.preview).toBeNull();
      expect(h.tool.drawing).toBe(false);
      expect(h.commits).toBe(0);
      expect(h.cancels).toBe(1);
    },
  );

  it("declines navigation keys outside move and reports externally floating edits as drawing", () => {
    const h = setup();
    expect(h.tool.onKey("ArrowRight")).toBe(false);
    expect(h.tool.onKey("Escape")).toBe(false);
    h.editor.move(0, 0);
    expect(h.tool.drawing).toBe(true);
    expect(h.tool.onKey("Enter")).toBe(true);
    expect(h.commits).toBe(1);
  });
});

describe("selection validation and interruption", () => {
  it.each([
    { x: 0.5 },
    { x: Number.NaN },
    { y: Number.POSITIVE_INFINITY },
    { x: 1_000_001 },
    { pressure: Number.NaN },
    { pressure: -1 },
    { ctrlKey: 1 as unknown as boolean },
    { button: 3 },
  ])("rejects malformed samples before any preview: %o", (extra) => {
    const h = setup();
    expect(h.tool.onPointerDown(sample(0, 0, extra))).toBe(false);
    expect(h.editor.selection).toBeNull();
    expect(h.errors).toHaveLength(1);
    expect(h.tool.drawing).toBe(false);
  });

  it.each(["select-rect", "move"] as const)(
    "malformed move/up cancels %s without committing",
    (name) => {
      for (const phase of ["move", "up"]) {
        const h = setup({ name });
        h.tool.onPointerDown(sample(0, 0));
        h.tool.onPointerMove(sample(1, 1));
        if (phase === "move") h.tool.onPointerMove(sample(0.5, 0));
        else h.tool.onPointerUp(sample(0.5, 0));
        h.tool.onPointerUp(sample(3, 3));
        expect(h.editor.selection).toBeNull();
        expect(h.errors).toHaveLength(1);
        expect(h.commits).toBe(0);
        expect(h.tool.drawing).toBe(false);
      }
    },
  );

  it.each([-1, 256, 0.5, Number.NaN])("rejects invalid wand tolerance %s", (tolerance) => {
    const h = setup({ name: "wand", tolerance });
    expect(h.tool.onPointerDown(sample(0, 0))).toBe(false);
    expect(h.errors).toHaveLength(1);
    expect(h.editor.selection).toBeNull();
  });

  it.each([
    { name: "unknown" as SelectionToolSettings["name"] },
    { contiguous: 1 as unknown as boolean },
  ])("rejects malformed tool settings before any selection change: %o", (settings) => {
    const h = setup(settings);
    expect(h.tool.onPointerDown(sample(0, 0))).toBe(false);
    expect(h.errors).toHaveLength(1);
    expect(h.editor.selection).toBeNull();
  });

  it.each([
    { name: "select-ellipse", from: 0, to: 8192 },
    { name: "select-rect", from: -1_000_000, to: 1_000_000 },
    { name: "move", from: -1_000_000, to: 1_000_000 },
  ] as const)(
    "core geometry/work limits cancel $name and restore its initial mask",
    ({ name, from, to }) => {
      const h = setup({ name });
      h.editor.select(rectangleSelection(5, 5, { x: 4, y: 4, width: 1, height: 1 }));
      h.tool.onPointerDown(sample(from, 0));
      h.tool.onPointerUp(sample(to, 0));
      expect(ascii(h.editor.selection)).toBe(".....\n.....\n.....\n.....\n....#");
      expect(h.errors).toHaveLength(1);
      expect(h.tool.drawing).toBe(false);
      expect(h.commits).toBe(0);
    },
  );

  it("fails invalid sprite/frame targets and mismatched masks without live document changes", () => {
    for (const invalid of ["sprite", "frame", "mask"]) {
      const h = setup();
      const before = serializeProject(h.project);
      if (invalid === "sprite") h.setTarget({ spriteId: "missing", layerId: "ink", frameIndex: 0 });
      else if (invalid === "frame")
        h.setTarget({ spriteId: "sprite", layerId: "ink", frameIndex: -1 });
      else h.editor.select(createSelection(2, 2));
      const initial = ascii(h.editor.selection);
      expect(h.tool.onPointerDown(sample(0, 0))).toBe(false);
      expect(h.errors).toHaveLength(1);
      expect(ascii(h.editor.selection)).toBe(initial);
      expect(serializeProject(h.project)).toEqual(before);
    }
  });

  it("cancels settings/target changes and ignores a mismatched release", () => {
    const h = setup();
    h.tool.onPointerDown(sample(0, 0));
    h.tool.onPointerUp(sample(2, 2, { button: 2 }));
    expect(h.tool.drawing).toBe(true);
    h.setSettings({ name: "lasso" });
    h.tool.onPointerUp(sample(2, 2));
    expect(h.editor.selection).toBeNull();
    h.setSettings({ name: "move" });
    h.tool.onPointerDown(sample(0, 0));
    h.setTarget({ spriteId: "missing", layerId: "ink", frameIndex: 0 });
    h.tool.onPointerUp(sample(1, 1));
    expect(h.commits).toBe(0);
    expect(h.tool.drawing).toBe(false);
  });

  it("declines Alt/pan buttons and duplicate pointerdown without changing selection", () => {
    const h = setup();
    expect(h.tool.onPointerDown(sample(0, 0, { altKey: true }))).toBe(false);
    expect(h.tool.onPointerDown(sample(0, 0, { button: 1 }))).toBe(false);
    expect(h.tool.onPointerDown(sample(0, 0, { button: 2 }))).toBe(false);
    expect(h.editor.selection).toBeNull();
    expect(h.tool.onPointerDown(sample(1, 1))).toBe(true);
    expect(h.tool.onPointerDown(sample(4, 4))).toBe(false);
    h.tool.onPointerUp(sample(1, 1));
    expect(ascii(h.editor.selection)).toBe(".....\n.#...\n.....\n.....\n.....");
    expect(h.errors).toEqual([]);
  });
});
