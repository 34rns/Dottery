import {
  defaultBindings,
  parseBinding,
  parseBindings,
  type ShortcutBindings,
  shortcutActions,
} from "../shortcuts/registry.js";

export { matchesShortcut, type ShortcutAction, shortcutActions } from "../shortcuts/registry.js";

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

export type EditorPreferences = {
  version: 2;
  pixelGridColor: string;
  guideColor: string;
  checkerLight: string;
  checkerDark: string;
  newWidth: number;
  newHeight: number;
  newColorMode: "rgba" | "indexed";
  autosaveSeconds: number;
  theme: "dark" | "light" | "system";
  shortcuts: ShortcutBindings;
};

export type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;

const storageKey = "dottery.preferences.v1";
const gridColor = "rgba(227, 230, 237, 0.18)";

export function defaultPreferences(): EditorPreferences {
  return {
    version: 2,
    pixelGridColor: gridColor,
    guideColor: "#d7a477",
    checkerLight: "#3c414a",
    checkerDark: "#30343c",
    newWidth: 32,
    newHeight: 32,
    newColorMode: "rgba",
    autosaveSeconds: 60,
    theme: "dark",
    shortcuts: defaultBindings(),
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

function migrateReferenceBinding(existing: Record<string, unknown>): ShortcutBindings {
  const candidate = { ...defaultBindings(), ...existing };
  const used = new Set(
    Object.entries(candidate)
      .filter(([key]) => key !== "references")
      .map(([, binding]) => parseBinding(binding).text),
  );
  const letters = Array.from("RABCDEFGHIJKLMNOPQSTUVWXYZ");
  const available = [
    "R",
    ...letters.map((key) => `Shift+${key}`),
    ...letters.map((key) => `Alt+Shift+${key}`),
  ].find((binding) => {
    try {
      return !used.has(parseBinding(binding).text);
    } catch {
      return false;
    }
  });
  return parseBindings({ ...candidate, references: available });
}

export function parsePreferences(input: unknown): EditorPreferences {
  const value = record(input, Object.keys(defaultPreferences()), "Preferences");
  if (value.version !== 1 && value.version !== 2)
    throw new Error("Unsupported preferences version.");
  if (value.newColorMode !== "rgba" && value.newColorMode !== "indexed") {
    throw new Error("Default color mode must be RGBA or indexed.");
  }
  if (value.theme !== "dark" && value.theme !== "light" && value.theme !== "system") {
    throw new Error("Theme must be dark, light or system.");
  }
  const interval = integer(value.autosaveSeconds, 0, 3600, "Recovery interval");
  if (interval > 0 && interval < 10)
    throw new Error("Recovery interval must be 0 or 10–3600 seconds.");
  const suppliedBindings = value.shortcuts;
  const shortcuts =
    value.version === 1
      ? migrateReferenceBinding(record(suppliedBindings, legacyActions, "Shortcuts"))
      : suppliedBindings &&
          typeof suppliedBindings === "object" &&
          !Object.hasOwn(suppliedBindings, "references")
        ? migrateReferenceBinding(
            record(
              suppliedBindings,
              shortcutActions.filter((key) => key !== "references"),
              "Shortcuts",
            ),
          )
        : parseBindings(suppliedBindings);
  return {
    version: 2,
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
