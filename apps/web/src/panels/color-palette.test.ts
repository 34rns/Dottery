/** biome-ignore-all lint/style/noNonNullAssertion: Small fixtures explicitly contain these records. */
import {
  createCel,
  createIndexedBuffer,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  type Palette,
  serializeProject,
} from "@dottery/core";
import { History } from "@dottery/core/commands";
import { composite } from "@dottery/core/compositor";
import { exportPalette, type PaletteFormat } from "@dottery/core/palette";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { ColorPanel, PalettePanel } from "./ColorPalettePanels.js";
import {
  colorModeCommand,
  paletteEditCommand,
  paletteHasIndexedUsers,
  rampPaletteCommand,
  readPaletteFile,
  recentColors,
  reorderPaletteCommand,
  replacementPaletteCommand,
} from "./color-palette.js";

const zero = { r: 0, g: 0, b: 0, a: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 255 };
const cyan = { r: 0, g: 255, b: 255, a: 255 };

function fixture(activeRgba = false) {
  const palette = createPalette({ id: "palette", name: "Test", colors: [zero, red, blue, cyan] });
  const sprite = createSprite({
    id: "active",
    width: 4,
    height: 1,
    colorMode: activeRgba ? "rgba" : "indexed",
    paletteId: palette.id,
    layers: [createLayer({ id: "ink" })],
    cels: [
      createCel({
        layerId: "ink",
        frameIndex: 0,
        buffer: activeRgba
          ? createRgbaBuffer(
              4,
              1,
              new Uint8ClampedArray([0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 255, 255, 0, 255, 255, 255]),
            )
          : createIndexedBuffer(4, 1, new Uint8Array([0, 1, 2, 3])),
      }),
    ],
  });
  const shared = createSprite({
    ...sprite,
    id: "shared",
    colorMode: "indexed",
    layers: [createLayer({ id: "shared-ink" })],
    cels: [
      createCel({
        layerId: "shared-ink",
        frameIndex: 0,
        buffer: createIndexedBuffer(4, 1, new Uint8Array([0, 1, 2, 3])),
      }),
    ],
  });
  const project = createProject({
    id: "project",
    createdAt: "2026-12-07T00:00:00.000Z",
    palettes: [palette],
    sprites: [sprite, shared],
  });
  return { project, palette: project.palettes[0]!, history: new History(project) };
}

function replacement(colors = [blue, red, cyan]): Palette {
  return createPalette({ id: "import", name: "Imported", colors });
}

describe("palette panel commands with real history", () => {
  test("editing an index recolors every indexed user and undo restores the exact project", () => {
    const { project, palette, history } = fixture();
    const before = serializeProject(project);
    history.execute(paletteEditCommand(palette, { type: "set", index: 1, color: cyan }, true));
    for (const sprite of project.sprites) {
      expect([...sprite.cels[0]!.buffer.data]).toEqual([0, 1, 2, 3]);
      expect([...composite(sprite, 0, { palette: project.palettes[0]! }).data.slice(4, 8)]).toEqual(
        [0, 255, 255, 255],
      );
    }
    expect(history.undoCount).toBe(1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    history.redo();
    expect(project.palettes[0]!.colors[1]).toEqual(cyan);
  });

  test("reordering remaps shared indexed bytes while preserving rendered colors", () => {
    const { project, palette, history } = fixture();
    const before = serializeProject(project);
    const pixels = [...composite(project.sprites[0]!, 0, { palette }).data];
    history.execute(reorderPaletteCommand(palette, 1, 3, true));
    expect(project.palettes[0]!.colors).toEqual([zero, blue, cyan, red]);
    for (const sprite of project.sprites) {
      expect([...sprite.cels[0]!.buffer.data]).toEqual([0, 3, 1, 2]);
      expect([...composite(sprite, 0, { palette: project.palettes[0]! }).data]).toEqual(pixels);
    }
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  test("zero protection also sees indexed users when the active sprite is RGBA", () => {
    const { project, palette } = fixture(true);
    expect(paletteHasIndexedUsers(project, palette.id)).toBe(true);
    expect(() => paletteEditCommand(palette, { type: "remove", index: 0 }, true)).toThrow(/zero/i);
    expect(() => paletteEditCommand(palette, { type: "set", index: 0, color: red }, true)).toThrow(
      /zero/i,
    );
    expect(() => reorderPaletteCommand(palette, 1, 0, true)).toThrow(/zero/i);
  });

  test("removing a visible entry keeps positive-alpha pixels visible and is reversible", () => {
    const { project, palette, history } = fixture();
    const before = serializeProject(project);
    history.execute(paletteEditCommand(palette, { type: "remove", index: 1 }, true));
    const index = project.sprites[0]!.cels[0]!.buffer.data[1]!;
    expect(index).toBeGreaterThan(0);
    expect(project.palettes[0]!.colors[index]!.a).toBeGreaterThan(0);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  test("replacement builds a complete nearest-color map for a shared palette from RGBA", () => {
    const { project, palette, history } = fixture(true);
    const before = serializeProject(project);
    const command = replacementPaletteCommand(project, palette, replacement());
    expect(command).toMatchObject({ type: "SetPalette", params: { remap: [0, 2, 1, 3] } });
    history.execute(command);
    expect(project.palettes[0]!.colors).toEqual([zero, blue, red, cyan]);
    expect([...project.sprites[1]!.cels[0]!.buffer.data]).toEqual([0, 2, 1, 3]);
    expect([...project.sprites[0]!.cels[0]!.buffer.data]).toEqual([
      0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 255, 255, 0, 255, 255, 255,
    ]);
    expect(history.undoCount).toBe(1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  test("a shorter replacement maps every old entry into range", () => {
    const { project, palette, history } = fixture();
    history.execute(replacementPaletteCommand(project, palette, replacement([red])));
    expect(project.palettes[0]!.colors).toEqual([zero, red]);
    expect([...project.sprites[1]!.cels[0]!.buffer.data]).toEqual([0, 1, 1, 1]);
  });

  test("positive-alpha mapping excludes transparent candidates even for faint colors", () => {
    const { project, palette, history } = fixture();
    const faint = { ...red, a: 1 };
    history.execute(paletteEditCommand(palette, { type: "set", index: 1, color: faint }, true));
    const current = project.palettes[0]!;
    history.execute(replacementPaletteCommand(project, current, replacement([zero, blue])));
    expect([...project.sprites[0]!.cels[0]!.buffer.data]).toEqual([0, 1, 1, 1]);
  });

  test("replacement refuses to erase used visible colors or silently truncate a full opaque palette", () => {
    const { project, palette } = fixture();
    const before = serializeProject(project);
    expect(() => replacementPaletteCommand(project, palette, replacement([zero]))).toThrow(
      /visible/i,
    );
    expect(() =>
      replacementPaletteCommand(
        project,
        palette,
        replacement(Array.from({ length: 256 }, () => red)),
      ),
    ).toThrow(/255|256|zero/i);
    expect(serializeProject(project)).toBe(before);
  });

  test("RGBA-only replacement retains the imported first entry without adding transparency", () => {
    const { project, palette } = fixture(true);
    project.sprites.splice(1, 1);
    const history = new History(project);
    expect(paletteHasIndexedUsers(project, palette.id)).toBe(false);
    history.execute(replacementPaletteCommand(project, palette, replacement([red, blue])));
    expect(project.palettes[0]!.colors).toEqual([red, blue]);
  });

  test("core locks still reject a replacement affecting another indexed user", () => {
    const { project, palette } = fixture(true);
    project.sprites[1]!.layers[0]!.locked = true;
    const history = new History(project);
    const before = serializeProject(project);
    expect(() =>
      history.execute(replacementPaletteCommand(project, palette, replacement([blue]))),
    ).toThrow(/locked/i);
    expect(serializeProject(project)).toBe(before);
    expect(history.undoCount).toBe(0);
  });

  test("ramp generation appends core-generated shades as one undoable command", () => {
    const { project, palette, history } = fixture();
    const before = serializeProject(project);
    history.execute(rampPaletteCommand(palette, { r: 128, g: 128, b: 128, a: 255 }, 3));
    expect(project.palettes[0]!.colors.slice(4)).toEqual([
      { r: 26, g: 26, b: 26, a: 255 },
      { r: 134, g: 134, b: 134, a: 255 },
      { r: 242, g: 242, b: 242, a: 255 },
    ]);
    expect([...project.sprites[0]!.cels[0]!.buffer.data]).toEqual([0, 1, 2, 3]);
    expect(history.undoCount).toBe(1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    expect(() => rampPaletteCommand(palette, red, 253)).toThrow(/256/i);
  });

  test("converting an opaque-first RGBA palette reserves zero and converts in one history entry", () => {
    const { project } = fixture(true);
    project.sprites.splice(1, 1);
    project.palettes[0]!.colors = [red, blue, cyan];
    const palette = project.palettes[0]!;
    const before = serializeProject(project);
    const history = new History(project);
    history.execute(colorModeCommand(project.sprites[0]!, palette, "indexed"));
    expect(project.palettes[0]!.colors).toEqual([zero, red, blue, cyan]);
    expect(project.sprites[0]!.colorMode).toBe("indexed");
    expect([...project.sprites[0]!.cels[0]!.buffer.data]).toEqual([0, 1, 2, 3]);
    expect(history.undoCount).toBe(1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });
});

describe("transient color choices and bounded palette files", () => {
  test("recent colors deduplicate channels, retain order and return owned RGBA without labels", () => {
    const input = [{ ...red, name: "Red" }, blue, { ...red }, cyan];
    const recent = recentColors(input, 2);
    expect(recent).toEqual([red, blue]);
    recent[0]!.r = 1;
    expect(input[0]!.r).toBe(255);
    expect(input).toHaveLength(4);
  });

  test.each(["hex", "gpl", "pal", "png", "json"] as const)(
    "%s import uses the core codec and is reversible through History",
    async (format: PaletteFormat) => {
      const { project, palette, history } = fixture(true);
      const before = serializeProject(project);
      const payload = exportPalette(replacement([blue, red, cyan]), format);
      const file = new File(
        [typeof payload === "string" ? payload : new Uint8Array(payload)],
        `colors.${format}`,
      );
      const imported = await readPaletteFile(file, format, palette, () => true);
      expect(imported).toBeDefined();
      history.execute(replacementPaletteCommand(project, palette, imported!));
      expect(project.palettes[0]!.colors).toEqual([zero, blue, red, cyan]);
      expect([...project.sprites[1]!.cels[0]!.buffer.data]).toEqual([0, 2, 1, 3]);
      history.undo();
      expect(serializeProject(project)).toBe(before);
    },
  );

  test("rejects files larger than 64 KiB before attempting to read", async () => {
    class UnreadableFile extends File {
      override async text(): Promise<string> {
        throw new Error("Should not read oversized file");
      }
    }
    const { palette } = fixture();
    const file = new UnreadableFile([new Uint8Array(65537)], "large.hex");
    await expect(readPaletteFile(file, "hex", palette, () => true)).rejects.toThrow(/64 KiB/);
  });

  test("an asynchronous file result is discarded after a target or revision change", async () => {
    const { project, palette, history } = fixture();
    const before = serializeProject(project);
    let revision = 1;
    const started = revision;
    const imported = await (async () => {
      const read = readPaletteFile(
        new File(["0000ff\nff0000\n"], "colors.hex"),
        "hex",
        palette,
        () => revision === started,
      );
      revision += 1;
      return read;
    })();
    if (imported) history.execute(replacementPaletteCommand(project, palette, imported));
    expect(imported).toBeUndefined();
    expect(history.undoCount).toBe(0);
    expect(serializeProject(project)).toBe(before);
  });

  test("invalid file contents surface a core validation error", async () => {
    const { palette } = fixture();
    await expect(
      readPaletteFile(new File(["not a color"], "invalid.hex"), "hex", palette, () => true),
    ).rejects.toThrow();
  });
});

test("panels expose native labeled color, palette, file and keyboard controls", () => {
  const { project, palette, history } = fixture();
  const props = {
    project,
    palette,
    sprite: project.sprites[0]!,
    revision: 0,
    primary: red,
    secondary: blue,
    recent: [cyan],
    onColor: () => {},
    onCommand: (command: Parameters<History["execute"]>[0]) => {
      history.execute(command);
    },
    error: (message: string) => {
      throw new Error(message);
    },
  };
  const colors = renderToStaticMarkup(createElement(ColorPanel, props));
  const palettes = renderToStaticMarkup(createElement(PalettePanel, props));
  expect(colors).toContain('aria-label="Color hex"');
  expect(colors).toContain('aria-label="Hue slider"');
  expect(colors).toContain('aria-label="Red"');
  expect(colors).toContain('type="range"');
  expect(colors).toContain('type="number"');
  expect(colors).not.toContain('aria-label="Primary color"');
  expect(palettes).toContain('aria-label="Palette entry hex"');
  expect(palettes).toContain('aria-label="Import palette"');
  expect(palettes).toContain("Use selected as secondary");
  expect(palettes).toContain("Move palette color earlier");
  expect(history.undoCount).toBe(0);
});
