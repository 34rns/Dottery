import { expect, test } from "vitest";
import { defaultBindings, findShortcut, parseBinding, parseBindings } from "./registry.js";

const event = (key: string, options: Partial<KeyboardEvent> = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...options,
});

test("default registry resolves tools, brush, palette, panels and native Save", () => {
  const bindings = defaultBindings();
  for (const [key, action] of [
    ["b", "pencil"],
    ["e", "eraser"],
    ["g", "fill"],
    ["i", "picker"],
    ["m", "select"],
    ["l", "line"],
    ["u", "shapes"],
    ["v", "move"],
    ["x", "swap"],
    ["[", "brushDown"],
    ["]", "brushUp"],
    ["1", "palette1"],
    ["9", "palette9"],
    ["Tab", "panels"],
  ] as const)
    expect(findShortcut(event(key), bindings, true)).toBe(action);
  expect(findShortcut(event("s", { ctrlKey: true }), bindings, true)).toBe("save");
  expect(findShortcut(event("s", { metaKey: true }), bindings, true)).toBe("save");
  expect(findShortcut(event("Tab", { shiftKey: true }), bindings, true)).toBeNull();
  expect(findShortcut(event("Tab"), bindings, false)).toBeNull();
});

test("remapping removes the old action, normalizes modifiers and rejects ambiguous or unsafe bindings", () => {
  const bindings = defaultBindings();
  bindings.pencil = "Alt+Q";
  expect(parseBindings(bindings).pencil).toBe("Alt+Q");
  expect(findShortcut(event("b"), bindings, true)).toBeNull();
  expect(findShortcut(event("q", { altKey: true }), bindings, true)).toBe("pencil");
  bindings.eraser = "Alt+Q";
  expect(() => parseBindings(bindings)).toThrow(/duplicate/i);
  for (const text of [
    "Ctrl+R",
    "Ctrl+1",
    "Ctrl+W",
    "Alt+F4",
    "Ctrl+Shift+;",
    "Shift+Tab",
    "Escape",
    " ",
  ]) {
    expect(() => parseBinding(text)).toThrow();
  }
  expect(parseBinding("shift+ctrl+z").text).toBe("Ctrl+Shift+Z");
});

test("IME, AltGraph, handled events and modifier mismatches do not dispatch", () => {
  const bindings = defaultBindings();
  expect(findShortcut(event("b", { isComposing: true }), bindings, true)).toBeNull();
  expect(findShortcut(event("b", { defaultPrevented: true }), bindings, true)).toBeNull();
  expect(findShortcut(event("b", { shiftKey: true }), bindings, true)).toBeNull();
  expect(findShortcut(event("b", { getModifierState: () => true }), bindings, true)).toBeNull();
  expect(findShortcut(event("b"), bindings, false)).toBeNull();
});

test("a Tab remap stays within canvas focus even for a global action", () => {
  const bindings = parseBindings({ ...defaultBindings(), panels: "Alt+Q", undo: "Tab" });
  expect(findShortcut(event("Tab"), bindings, false)).toBeNull();
  expect(findShortcut(event("Tab"), bindings, true)).toBe("undo");
});
