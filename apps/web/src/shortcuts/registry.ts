const definition = (label: string, binding: string, canvas = false, repeat = false) => ({
  label,
  binding,
  canvas,
  repeat,
});

export const shortcutRegistry = {
  undo: definition("Undo", "Ctrl+Z"),
  redo: definition("Redo", "Ctrl+Shift+Z"),
  copy: definition("Copy", "Ctrl+C"),
  cut: definition("Cut", "Ctrl+X"),
  paste: definition("Paste", "Ctrl+V"),
  all: definition("Select all", "Ctrl+A"),
  none: definition("Deselect", "Ctrl+D"),
  invert: definition("Invert selection", "Ctrl+Shift+I"),
  export: definition("Export", "Ctrl+E"),
  save: definition("Save project", "Ctrl+S"),
  settings: definition("Settings", "Ctrl+,"),
  pan: definition("Pan tool", "H", true),
  pencil: definition("Pencil", "B", true),
  eraser: definition("Eraser", "E", true),
  fill: definition("Fill", "G", true),
  picker: definition("Color picker", "I", true),
  select: definition("Rectangle select", "M", true),
  line: definition("Line", "L", true),
  gradient: definition("Gradient", "D", true),
  shapes: definition("Cycle rectangle / ellipse", "U", true),
  move: definition("Move", "V", true),
  ellipseSelect: definition("Ellipse select", "Shift+M", true),
  lasso: definition("Lasso", "Q", true),
  wand: definition("Magic wand", "W", true),
  tileStamp: definition("Tile stamp", "T", true),
  zoomTool: definition("Zoom tool", "Z", true),
  swap: definition("Swap colors", "X", true),
  brushDown: definition("Smaller brush", "[", true, true),
  brushUp: definition("Larger brush", "]", true, true),
  palette1: definition("Palette color 1", "1", true),
  palette2: definition("Palette color 2", "2", true),
  palette3: definition("Palette color 3", "3", true),
  palette4: definition("Palette color 4", "4", true),
  palette5: definition("Palette color 5", "5", true),
  palette6: definition("Palette color 6", "6", true),
  palette7: definition("Palette color 7", "7", true),
  palette8: definition("Palette color 8", "8", true),
  palette9: definition("Palette color 9", "9", true),
  panels: definition("Hide / show panels", "Tab", true),
  references: definition("Hide / show references", "R", true),
  actualSize: definition("Actual size", "Ctrl+Alt+0", true),
  fit: definition("Fit canvas", "0", true),
  zoomIn: definition("Zoom in", "=", true, true),
  zoomOut: definition("Zoom out", "-", true, true),
  panLeft: definition("Pan left", "ArrowLeft", true, true),
  panRight: definition("Pan right", "ArrowRight", true, true),
  panUp: definition("Pan up", "ArrowUp", true, true),
  panDown: definition("Pan down", "ArrowDown", true, true),
  previousFrame: definition("Previous frame", ",", true, true),
  nextFrame: definition("Next frame", ".", true, true),
  play: definition("Play / pause animation", "Enter", true),
} as const;

export type ShortcutAction = keyof typeof shortcutRegistry;
export type ShortcutBindings = Record<ShortcutAction, string>;
export const shortcutActions = Object.keys(shortcutRegistry) as ShortcutAction[];

export function defaultBindings(): ShortcutBindings {
  return Object.fromEntries(
    shortcutActions.map((key) => [key, shortcutRegistry[key].binding]),
  ) as ShortcutBindings;
}

export function parseBinding(value: unknown) {
  if (typeof value !== "string" || value.length > 40) throw new Error("Enter a keyboard shortcut.");
  const parts = value.toLowerCase().split("+");
  const key = parts.pop() ?? "";
  const named: Record<string, string> = {
    arrowleft: "ArrowLeft",
    arrowright: "ArrowRight",
    arrowup: "ArrowUp",
    arrowdown: "ArrowDown",
    enter: "Enter",
    tab: "Tab",
  };
  if (
    (!/^[a-z0-9,.;'/[\]\\=-]$/.test(key) && !Object.hasOwn(named, key)) ||
    new Set(parts).size !== parts.length ||
    parts.some((part) => !["ctrl", "shift", "alt"].includes(part))
  ) {
    throw new Error(
      "Use one letter, digit, punctuation, arrow, Enter or Tab, with optional Ctrl/Alt/Shift.",
    );
  }
  const ctrl = parts.includes("ctrl"),
    shift = parts.includes("shift"),
    alt = parts.includes("alt");
  if (shift && !/^[a-z]$/.test(key)) throw new Error("Shift shortcuts must use a letter key.");
  if (
    (ctrl && ((!alt && /^[0-9]$/.test(key)) || "wtnrlofphjkguq[]-=".includes(key))) ||
    (!ctrl && alt && "def".includes(key)) ||
    (ctrl && shift && ["b", "c", "d"].includes(key)) ||
    (Object.hasOwn(named, key) && (ctrl || shift || alt))
  ) {
    throw new Error("This shortcut is reserved for the browser or navigation.");
  }
  const text = [
    ctrl ? "Ctrl" : "",
    shift ? "Shift" : "",
    alt ? "Alt" : "",
    named[key] ?? key.toUpperCase(),
  ]
    .filter(Boolean)
    .join("+");
  return { ctrl, shift, alt, key, text };
}

export function parseBindings(input: unknown): ShortcutBindings {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Reflect.ownKeys(input).length !== shortcutActions.length ||
    shortcutActions.some((action) => !Object.hasOwn(input, action))
  ) {
    throw new Error("Shortcuts must include exactly the supported actions.");
  }
  const bindings = {} as ShortcutBindings;
  const used = new Set<string>();
  for (const action of shortcutActions) {
    try {
      const binding = parseBinding((input as Record<string, unknown>)[action]);
      if (used.has(binding.text)) throw new Error(`duplicate shortcut ${binding.text}.`);
      used.add(binding.text);
      bindings[action] = binding.text;
    } catch (cause) {
      throw new Error(`${action}: ${cause instanceof Error ? cause.message : "Invalid shortcut."}`);
    }
  }
  return bindings;
}

type ShortcutEvent = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"> &
  Partial<Pick<KeyboardEvent, "isComposing" | "defaultPrevented" | "getModifierState" | "repeat">>;

export function matchesShortcut(event: ShortcutEvent, value: string): boolean {
  if (event.isComposing || event.defaultPrevented || event.getModifierState?.("AltGraph"))
    return false;
  try {
    const parsed = parseBinding(value);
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

export function findShortcut(
  event: ShortcutEvent,
  bindings: ShortcutBindings,
  canvasFocused: boolean,
): ShortcutAction | null {
  if (event.key.toLowerCase() === "tab" && !canvasFocused) return null;
  for (const action of shortcutActions) {
    const definition = shortcutRegistry[action];
    if ((definition.canvas && !canvasFocused) || (event.repeat && !definition.repeat)) continue;
    if (matchesShortcut(event, bindings[action])) return action;
  }
  // These familiar aliases follow their default action; remapping removes the alias.
  if (bindings.redo === shortcutRegistry.redo.binding && matchesShortcut(event, "Ctrl+Y"))
    return "redo";
  if (
    canvasFocused &&
    bindings.zoomIn === "=" &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    event.key === "+" &&
    !event.defaultPrevented &&
    !event.isComposing &&
    !event.getModifierState?.("AltGraph")
  )
    return "zoomIn";
  return null;
}
