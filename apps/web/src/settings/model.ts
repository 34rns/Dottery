export const shortcutActions = [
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

export type ShortcutAction = (typeof shortcutActions)[number];

export type EditorPreferences = {
  version: 1;
  pixelGridColor: string;
  guideColor: string;
  checkerLight: string;
  checkerDark: string;
  newWidth: number;
  newHeight: number;
  newColorMode: "rgba" | "indexed";
  autosaveSeconds: number;
  theme: "dark" | "light" | "system";
  shortcuts: Record<ShortcutAction, string>;
};

export type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;

const storageKey = "dottery.preferences.v1";
const gridColor = "rgba(227, 230, 237, 0.18)";

export function defaultPreferences(): EditorPreferences {
  return {
    version: 1,
    pixelGridColor: gridColor,
    guideColor: "#d7a477",
    checkerLight: "#3c414a",
    checkerDark: "#30343c",
    newWidth: 32,
    newHeight: 32,
    newColorMode: "rgba",
    autosaveSeconds: 60,
    theme: "dark",
    shortcuts: {
      undo: "Ctrl+Z",
      redo: "Ctrl+Shift+Z",
      copy: "Ctrl+C",
      cut: "Ctrl+X",
      paste: "Ctrl+V",
      all: "Ctrl+A",
      none: "Ctrl+D",
      invert: "Ctrl+Shift+I",
      export: "Ctrl+E",
      save: "Ctrl+S",
      settings: "Ctrl+,",
    },
  };
}

function record(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  ) {
    throw new Error(`${label} must include exactly the supported fields.`);
  }
  return value as Record<string, unknown>;
}

function integer(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be an integer from ${min} to ${max}.`);
  }
  return value;
}

function color(value: unknown, label: string): string {
  if (
    typeof value !== "string" ||
    (!/^#[\da-f]{6}([\da-f]{2})?$/i.test(value) && value !== gridColor)
  ) {
    throw new Error(`${label} must use #RRGGBB or #RRGGBBAA (or the default grid rgba color).`);
  }
  return value;
}

function binding(value: unknown) {
  if (typeof value !== "string" || value.length > 40) throw new Error("Enter a keyboard shortcut.");
  const parts = value.toLowerCase().split("+");
  const key = parts.pop() ?? "";
  if (
    !/^[a-z0-9,.;'/[\]\\=-]$/.test(key) ||
    parts.length === 0 ||
    new Set(parts).size !== parts.length ||
    parts.some((part) => !["ctrl", "shift", "alt"].includes(part)) ||
    (!parts.includes("ctrl") && !parts.includes("alt"))
  ) {
    throw new Error(
      "Use Ctrl and/or Alt, optional Shift, and one letter, digit or punctuation key.",
    );
  }
  const ctrl = parts.includes("ctrl"),
    shift = parts.includes("shift"),
    alt = parts.includes("alt");
  if (shift && !/^[a-z]$/.test(key)) {
    throw new Error("Shift shortcuts must use a letter key.");
  }
  // Browser tab/window, address, reload, navigation and developer commands must stay available.
  if (
    (ctrl && ("wtnrlofphjkguq[]-=".includes(key) || /^[0-9]$/.test(key))) ||
    (!ctrl && alt && "def".includes(key)) ||
    (ctrl && shift && ["b", "c", "d"].includes(key))
  ) {
    throw new Error("This shortcut is reserved for the browser or navigation.");
  }
  const text = [ctrl ? "Ctrl" : "", shift ? "Shift" : "", alt ? "Alt" : "", key.toUpperCase()]
    .filter(Boolean)
    .join("+");
  return { ctrl, shift, alt, key, text };
}

export function parsePreferences(input: unknown): EditorPreferences {
  const value = record(input, Object.keys(defaultPreferences()), "Preferences");
  if (value.version !== 1) throw new Error("Unsupported preferences version.");
  if (value.newColorMode !== "rgba" && value.newColorMode !== "indexed") {
    throw new Error("Default color mode must be RGBA or indexed.");
  }
  if (value.theme !== "dark" && value.theme !== "light" && value.theme !== "system") {
    throw new Error("Theme must be dark, light or system.");
  }
  const interval = integer(value.autosaveSeconds, 0, 3600, "Recovery interval");
  if (interval > 0 && interval < 10)
    throw new Error("Recovery interval must be 0 or 10–3600 seconds.");
  const inputShortcuts = record(value.shortcuts, shortcutActions, "Shortcuts");
  const shortcuts = {} as Record<ShortcutAction, string>;
  const used = new Set<string>();
  for (const action of shortcutActions) {
    let parsed: ReturnType<typeof binding>;
    try {
      parsed = binding(inputShortcuts[action]);
    } catch (cause) {
      throw new Error(`${action}: ${cause instanceof Error ? cause.message : "Invalid shortcut."}`);
    }
    if (used.has(parsed.text)) throw new Error(`${action}: duplicate shortcut ${parsed.text}.`);
    used.add(parsed.text);
    shortcuts[action] = parsed.text;
  }
  return {
    version: 1,
    pixelGridColor: color(value.pixelGridColor, "Pixel grid color"),
    guideColor: color(value.guideColor, "Guide color"),
    checkerLight: color(value.checkerLight, "Light checker color"),
    checkerDark: color(value.checkerDark, "Dark checker color"),
    newWidth: integer(value.newWidth, 1, 2048, "Default width"),
    newHeight: integer(value.newHeight, 1, 2048, "Default height"),
    newColorMode: value.newColorMode,
    autosaveSeconds: interval,
    theme: value.theme,
    shortcuts,
  };
}

function localStorageAdapter(): PreferenceStorage {
  const storage = globalThis.localStorage;
  if (!storage) throw new Error("Browser storage is unavailable.");
  return storage;
}

export function loadPreferences(storage?: PreferenceStorage): {
  preferences: EditorPreferences;
  error: string | null;
} {
  try {
    const raw = (storage ?? localStorageAdapter()).getItem(storageKey);
    return {
      preferences: raw === null ? defaultPreferences() : parsePreferences(JSON.parse(raw)),
      error: null,
    };
  } catch (cause) {
    return {
      preferences: defaultPreferences(),
      error: `Could not load settings: ${cause instanceof Error ? cause.message : "Storage failed."}`,
    };
  }
}

export function savePreferences(preferences: EditorPreferences, storage?: PreferenceStorage): void {
  const validated = parsePreferences(preferences);
  try {
    (storage ?? localStorageAdapter()).setItem(storageKey, JSON.stringify(validated));
  } catch (cause) {
    throw new Error(
      `Could not save settings: ${cause instanceof Error ? cause.message : "Storage failed."}`,
    );
  }
}

type ShortcutEvent = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"> &
  Partial<Pick<KeyboardEvent, "isComposing" | "defaultPrevented" | "getModifierState">>;

export function matchesShortcut(event: ShortcutEvent, value: string): boolean {
  if (event.isComposing || event.defaultPrevented || event.getModifierState?.("AltGraph"))
    return false;
  try {
    const parsed = binding(value);
    return (
      event.key.toLowerCase() === parsed.key &&
      (event.ctrlKey || event.metaKey) === parsed.ctrl &&
      !(event.ctrlKey && event.metaKey) &&
      event.shiftKey === parsed.shift &&
      event.altKey === parsed.alt
    );
  } catch {
    return false;
  }
}
