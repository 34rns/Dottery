import { afterEach, describe, expect, test, vi } from "vitest";
import {
  defaultPreferences,
  loadPreferences,
  matchesShortcut,
  parsePreferences,
  savePreferences,
} from "./model.js";

test("version1 settings migrate with custom bindings and colors preserved and new defaults added", () => {
  const current = defaultPreferences();
  const legacyActions = [
    "undo",
    "redo",
    "copy",
    "cut",
    "paste",
    "all",
    "none",
    "invert",
    "export",
    "save",
    "settings",
  ] as const;
  const legacy = {
    ...current,
    version: 1,
    checkerDark: "#123456",
    shortcuts: Object.fromEntries(
      legacyActions.map((action) => [action, current.shortcuts[action]]),
    ),
  };
  legacy.shortcuts.undo = "Ctrl+Alt+Z";
  const migrated = parsePreferences(legacy);
  expect(migrated.version).toBe(2);
  expect(migrated.checkerDark).toBe("#123456");
  expect(migrated.shortcuts.undo).toBe("Ctrl+Alt+Z");
  expect(migrated.shortcuts.pencil).toBe("B");
  expect(migrated.shortcuts.palette1).toBe("1");
});

afterEach(() => vi.unstubAllGlobals());

test("defaults validate without changing the existing canvas color or sharing mutable shortcuts", () => {
  const defaults = defaultPreferences();
  expect(parsePreferences(defaults)).toEqual(defaults);
  expect(defaults.pixelGridColor).toBe("rgba(227, 230, 237, 0.18)");
  expect(defaults).toMatchObject({
    guideColor: "#d7a477",
    checkerLight: "#3c414a",
    checkerDark: "#30343c",
    newWidth: 32,
    newHeight: 32,
    newColorMode: "rgba",
    autosaveSeconds: 60,
    theme: "dark",
  });
  defaults.shortcuts.undo = "Ctrl+Alt+Z";
  expect(defaultPreferences().shortcuts.undo).toBe("Ctrl+Z");
});

describe("strict preferences boundary", () => {
  test.each([
    ["newWidth", 0],
    ["newWidth", 2049],
    ["newHeight", 1.5],
    ["newHeight", "32"],
    ["autosaveSeconds", 9],
    ["autosaveSeconds", 3601],
    ["autosaveSeconds", Number.NaN],
    ["newColorMode", "rgb"],
    ["theme", "auto"],
    ["theme", { toString: () => "dark" }],
    ["version", 3],
    ["pixelGridColor", "red"],
    ["guideColor", "#fff"],
    ["checkerLight", "#1234567"],
    ["checkerDark", "rgba(0, 0, 0, 0.5)"],
    ["checkerLight", "#123456; color:red"],
    ["unknown", true],
  ])("rejects invalid %s = %s", (key, value) => {
    expect(() => parsePreferences({ ...defaultPreferences(), [key]: value })).toThrow();
  });

  test("rejects missing properties, arrays, null, and incomplete or extra shortcuts", () => {
    const { newWidth: _width, ...missing } = defaultPreferences();
    const { copy: _copy, ...shortcuts } = defaultPreferences().shortcuts;
    for (const invalid of [
      null,
      [],
      missing,
      { ...defaultPreferences(), shortcuts },
      {
        ...defaultPreferences(),
        shortcuts: { ...defaultPreferences().shortcuts, unknown: "Ctrl+9" },
      },
    ]) {
      expect(() => parsePreferences(invalid)).toThrow();
    }
  });

  test("accepts inclusive dimension/recovery bounds, hex alpha, and returns owned data", () => {
    const input = {
      ...defaultPreferences(),
      newWidth: 1,
      newHeight: 2048,
      autosaveSeconds: 0,
      guideColor: "#aAbBcc80",
      newColorMode: "indexed",
      theme: "system",
    };
    const parsed = parsePreferences(input);
    expect(parsed).toMatchObject(input);
    parsed.shortcuts.copy = "Ctrl+Alt+C";
    expect(input.shortcuts.copy).toBe("Ctrl+C");
    expect(parsePreferences({ ...input, autosaveSeconds: 10 }).autosaveSeconds).toBe(10);
    expect(parsePreferences({ ...input, autosaveSeconds: 3600 }).autosaveSeconds).toBe(3600);
  });

  test("canonicalizes shortcut case and modifier order before detecting collisions", () => {
    const input = defaultPreferences();
    input.shortcuts.redo = "shift+ctrl+z";
    expect(parsePreferences(input).shortcuts.redo).toBe("Ctrl+Shift+Z");
    input.shortcuts.copy = "ctrl+z";
    expect(() => parsePreferences(input)).toThrow(/duplicate|already/i);
  });

  test.each(["Ctrl+Shift+;", "Alt+Shift+1", "Ctrl+Alt+Shift+/"])(
    "rejects shifted non-letter shortcuts that browser key events cannot match: %s",
    (binding) => {
      const preferences = defaultPreferences();
      preferences.shortcuts.export = binding;
      expect(() => parsePreferences(preferences)).toThrow(/Shift.*letter/i);
    },
  );

  test.each([
    "Ctrl+R",
    "Ctrl+Shift+R",
    "Ctrl+W",
    "Ctrl+Shift+W",
    "Ctrl+T",
    "Ctrl+Shift+T",
    "Ctrl+N",
    "Ctrl+L",
    "Ctrl+[",
    "Ctrl+]",
    "Ctrl+-",
    "Ctrl+=",
    "Ctrl+Shift+C",
    "Ctrl+Tab",
    "Ctrl+1",
    "Alt+ArrowLeft",
    "Alt+ArrowRight",
    "Alt+F4",
    "Alt+D",
    "F5",
    "Escape",
    "Tab",
    "Ctrl+Ctrl+Z",
    "Meta+Z",
    "Ctrl++",
  ])("rejects reserved, dangerous, or malformed binding %s", (binding) => {
    const preferences = defaultPreferences();
    preferences.shortcuts.undo = binding;
    expect(() => parsePreferences(preferences)).toThrow();
  });
});

test("storage round trip uses versioned JSON and never persists an invalid draft", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  };
  expect(loadPreferences(storage)).toEqual({ preferences: defaultPreferences(), error: null });
  const preferences = { ...defaultPreferences(), theme: "light" as const, newWidth: 24 };
  savePreferences(preferences, storage);
  expect(data.size).toBe(1);
  expect(JSON.parse([...data.values()][0] ?? "null")).toMatchObject({ version: 2, newWidth: 24 });
  expect(loadPreferences(storage)).toEqual({ preferences, error: null });
  expect(() => savePreferences({ ...preferences, newWidth: 0 }, storage)).toThrow();
  expect(loadPreferences(storage).preferences).toEqual(preferences);
});

test.each(["{", "null", '{"version":2}', JSON.stringify({ ...defaultPreferences(), newWidth: 0 })])(
  "corrupt storage falls back visibly and does not rewrite its bytes: %s",
  (raw) => {
    const storage = { getItem: () => raw, setItem: vi.fn() };
    const result = loadPreferences(storage);
    expect(result.preferences).toEqual(defaultPreferences());
    expect(result.error).toMatch(/settings|preferences/i);
    expect(storage.setItem).not.toHaveBeenCalled();
  },
);

test("blocked reads, quota writes, and unavailable localStorage surface errors", () => {
  const blocked = {
    getItem: () => {
      throw new Error("Storage blocked");
    },
    setItem: () => {
      throw new Error("Quota exceeded");
    },
  };
  expect(loadPreferences(blocked).error).toMatch(/Storage blocked/);
  expect(() => savePreferences(defaultPreferences(), blocked)).toThrow(/Quota exceeded/);
  vi.stubGlobal("localStorage", undefined);
  expect(loadPreferences().error).toMatch(/storage|settings/i);
  expect(() => savePreferences(defaultPreferences())).toThrow(/storage|settings/i);
});

test("browser storage is used when no adapter is supplied, including a blocked getter", () => {
  let raw: string | null = null;
  vi.stubGlobal("localStorage", {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      raw = value;
    },
  });
  savePreferences(defaultPreferences());
  expect(loadPreferences().error).toBeNull();
  expect(raw).not.toBeNull();
  vi.stubGlobal("localStorage", undefined);
  expect(loadPreferences().error).not.toBeNull();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get: () => {
      throw new Error("Blocked storage getter");
    },
  });
  expect(loadPreferences().error).toMatch(/Blocked storage getter/);
  expect(() => savePreferences(defaultPreferences())).toThrow(/Blocked storage getter/);
});

test("shortcuts match Ctrl or Meta, case-insensitive keys and exact Shift/Alt modifiers", () => {
  const base = { key: "z", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false };
  expect(matchesShortcut(base, "Ctrl+Z")).toBe(true);
  expect(matchesShortcut({ ...base, key: "Z", ctrlKey: false, metaKey: true }, "Ctrl+Z")).toBe(
    true,
  );
  expect(matchesShortcut({ ...base, shiftKey: true }, "Ctrl+Z")).toBe(false);
  expect(matchesShortcut({ ...base, altKey: true }, "Ctrl+Z")).toBe(false);
  expect(matchesShortcut({ ...base, ctrlKey: false }, "Ctrl+Z")).toBe(false);
  expect(matchesShortcut({ ...base, metaKey: true }, "Ctrl+Z")).toBe(false);
  expect(matchesShortcut({ ...base, key: "Z", shiftKey: true }, "Shift+Ctrl+Z")).toBe(true);
  expect(matchesShortcut({ ...base, altKey: true }, "Ctrl+Alt+Z")).toBe(true);
  expect(matchesShortcut({ ...base, isComposing: true }, "Ctrl+Z")).toBe(false);
  expect(matchesShortcut({ ...base, defaultPrevented: true }, "Ctrl+Z")).toBe(false);
  expect(matchesShortcut(base, "unknown")).toBe(false);
});
