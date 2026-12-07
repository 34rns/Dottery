import { createPalette, createProject, serializeProject } from "@dottery/core";
import { History } from "@dottery/core/commands";
import { decodeNative } from "@dottery/core/formats";
import { expect, test } from "vitest";
import { nativeProjectFile, newSpriteAction } from "./actions.js";

test("new-sprite defaults become one undoable transparent RGBA or indexed sprite", () => {
  for (const colorMode of ["rgba", "indexed"] as const) {
    const palette = createPalette({ id: "palette" });
    const project = createProject({ palettes: [palette] });
    const history = new History(project);
    const before = serializeProject(project);
    const result = newSpriteAction(project, palette.id, {
      name: "Test sprite",
      width: 7,
      height: 5,
      colorMode,
    });
    expect(serializeProject(project)).toBe(before);
    history.execute(result.command);
    const sprite = project.sprites.find((item) => item.id === result.target.spriteId);
    expect([sprite?.width, sprite?.height, sprite?.colorMode]).toEqual([7, 5, colorMode]);
    expect(sprite?.cels[0]?.buffer.data.every((value) => value === 0)).toBe(true);
    expect(result.target.layerId).toBe(sprite?.layers[0]?.id);
    expect(history.undoCount).toBe(1);
    const file = nativeProjectFile(project);
    expect(serializeProject(decodeNative(file.data))).toBe(serializeProject(project));
    history.undo();
    expect(serializeProject(project)).toBe(before);
  }
});

test("native save uses a safe filename and new-sprite input cannot bypass core validation", () => {
  const project = createProject({ name: "../Bad:Name" });
  expect(nativeProjectFile(project).filename).not.toMatch(/[\\/:]/u);
  const before = serializeProject(project);
  expect(() =>
    newSpriteAction(project, "missing", { name: "X", width: 2, height: 2, colorMode: "rgba" }),
  ).toThrow();
  expect(() =>
    newSpriteAction(project, project.palettes[0]?.id ?? "", {
      name: "X",
      width: 1.5,
      height: 2,
      colorMode: "rgba",
    }),
  ).toThrow();
  expect(serializeProject(project)).toBe(before);
});
