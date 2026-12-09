import type { EditorAction } from "@dottery/core";
import { type CommandType, registry } from "@dottery/core/commands";
import type { MouseEventHandler } from "react";
import type { ShortcutAction } from "../shortcuts/registry.js";

const shared = {
  tool: ["set_active_tool"],
  tool_options: ["set_tool_options"],
  zoom: ["set_zoom"],
  fit: ["fit_canvas"],
  pan: ["pan_view"],
  grid: ["set_grid"],
  references: ["show_references"],
  onion: ["set_onion_skin"],
  timeline: ["timeline_play", "timeline_pause", "timeline_scrub"],
  timeline_options: ["set_timeline_options"],
  active_target: ["set_active_target"],
  settings: ["set_editor_settings"],
  selection: ["select"],
} as const satisfies Record<EditorAction["type"], readonly string[]>;

const mcp = {
  ...shared,
  Batch: ["apply_operations"],
  undo: ["undo"],
  redo: ["redo"],
  createProject: ["create_project", "create_sprite"],
  animationQuickStart: ["create_project", "create_sprite", "animation_quick_start"],
  openProject: ["open_project"],
  saveProject: ["save_project"],
  export: ["export_png", "export_spritesheet", "export_gif"],
  exportApng: ["export_apng"],
  exportImageSequence: ["export_image_sequence"],
  paletteExport: ["export_palette"],
  tileExport: ["export_tilemap"],
  sheetExport: ["export_sheet_maker"],
  addReference: ["add_reference"],
  referenceFrames: ["slice_reference_sheet"],
  referencePalette: ["reference_palette", "apply_operations"],
  referencePixelate: ["reference_pixelate"],
  referenceCompare: ["compare_to_reference"],
  adoptInbox: ["adopt_inbox_item"],
  copy: ["clipboard_copy"],
  cut: ["clipboard_cut"],
  paste: ["clipboard_paste"],
  aiRestoreSnapshot: ["restore_snapshot"],
} as const;

const browser = {
  aiReview: "Open or refresh the browser's AI status panel.",
  aiReviewSettings: "Set the user's AI mode, read-only setting, and scope locks.",
  aiDecideCheckpoint: "Record the user's checkpoint decision.",
  aiDecideProposal: "Accept or reject a change proposal as the approved editor.",
  aiProposalPreview: "Compare a proposal's exact preview and display its target frame.",
  aiStop: "Immediately stop AI writes on the shared project.",
  aiResume: "Resume AI writes after the user stops them.",
  menu: "Open a native menu or disclosure.",
  canvasFocus: "Move keyboard focus to the canvas workspace.",
  canvasPinView: "Use the local pin tool, inspect pin markers, or prepare a pin.",
  closeDialog: "Dismiss a native dialog or local draft.",
  panels: "Show, hide, dock or rearrange the browser inspector.",
  mode: "Change the local Beginner/Pro interface.",
  welcome: "Show or dismiss the local Welcome screen.",
  tour: "Navigate local onboarding and help.",
  copySetup: "Write setup text to the system clipboard.",
  dismissError: "Dismiss a browser alert.",
  exportReplay: "Prepare or download the browser's making-of replay export.",
  preferences:
    "Edit local preferences outside the safe remote subset, including shortcut bindings.",
  recovery: "Manage this browser's crash-recovery data.",
  connection: "Choose or reconnect the browser's document store.",
  inbox: "Open or close the browser's opaque-ID Inbox.",
  referenceView: "Select, compare, pan or zoom the local reference preview.",
  referenceGrid: "Show a decoded reference's local grid suggestion.",
  replay: "Open, seek, or control the browser's read-only making-of replay.",
  restoreReplayRevision: "Confirm and restore an audit revision as the approved editor.",
  watch: "Navigate browser-local Watch playback and activity or change takeover state.",
  preview: "Open, close or control a detached local preview.",
  settingsDialog: "Open the browser preferences form.",
  timelineView: "Change the local timeline layout or selected frame range.",
  drawingContext: "Interactively drag the local symmetry axis.",
  cancelFloating: "Discard an uncommitted floating edit.",
  paletteView: "Change the local active swatch or palette editor display.",
  tileView: "Choose the local tile stamp or its orientation.",
  copyExportPng: "Copy exported PNG pixels to the system clipboard.",
  sheetView: "Edit local sheet-slice or packing preview options.",
} as const;

const nonRawCommands = [
  "Batch",
  "RestoreProject",
  "PromoteVariant",
] as const satisfies readonly CommandType[];
type RawUICommand = Exclude<CommandType, (typeof nonRawCommands)[number]>;

export type UIActionId = keyof typeof mcp | keyof typeof browser | RawUICommand;
export type ActionRegistration =
  | { kind: "mcp"; tools: readonly string[] }
  | { kind: "command"; command: RawUICommand }
  | { kind: "browser"; operation: string };

export const uiActionRegistry = Object.fromEntries([
  ...Object.entries(mcp).map(([id, tools]) => [id, { kind: "mcp", tools }] as const),
  ...Object.entries(browser).map(
    ([id, operation]) => [id, { kind: "browser", operation }] as const,
  ),
  ...Object.keys(registry)
    .filter((command): command is RawUICommand => !nonRawCommands.some((id) => id === command))
    .map((command) => [command, { kind: "command", command }] as const),
]) as Readonly<Record<UIActionId, ActionRegistration>>;

export const shortcutIntents = {
  undo: "undo",
  redo: "redo",
  copy: "copy",
  cut: "cut",
  paste: "paste",
  all: "selection",
  none: "selection",
  invert: "selection",
  export: "export",
  save: "saveProject",
  settings: "settingsDialog",
  pan: "tool",
  pencil: "tool",
  eraser: "tool",
  fill: "tool",
  picker: "tool",
  select: "tool",
  line: "tool",
  gradient: "tool",
  shapes: "tool",
  move: "tool",
  ellipseSelect: "tool",
  lasso: "tool",
  wand: "tool",
  tileStamp: "tool",
  zoomTool: "tool",
  swap: "tool_options",
  brushDown: "tool_options",
  brushUp: "tool_options",
  palette1: "tool_options",
  palette2: "tool_options",
  palette3: "tool_options",
  palette4: "tool_options",
  palette5: "tool_options",
  palette6: "tool_options",
  palette7: "tool_options",
  palette8: "tool_options",
  palette9: "tool_options",
  panels: "panels",
  references: "references",
  actualSize: "zoom",
  fit: "fit",
  zoomIn: "zoom",
  zoomOut: "zoom",
  panLeft: "pan",
  panRight: "pan",
  panUp: "pan",
  panDown: "pan",
  previousFrame: "timeline",
  nextFrame: "timeline",
  play: "timeline",
} as const satisfies Record<ShortcutAction, UIActionId>;

function registration(id: UIActionId | CommandType): ActionRegistration {
  if (!Object.hasOwn(uiActionRegistry, id)) throw new Error(`Unregistered editor action: ${id}`);
  return uiActionRegistry[id as UIActionId];
}

export function actionAttributes(id: UIActionId) {
  return {
    "data-editor-action": id,
    ...(registration(id).kind === "browser" ? { "data-browser-action": id } : {}),
  };
}

export function runAction<Result>(id: UIActionId | CommandType, operation: () => Result): Result {
  registration(id);
  return operation();
}

export function actionButton(id: UIActionId, onClick: MouseEventHandler<HTMLButtonElement>) {
  return {
    ...actionAttributes(id),
    onClick: (event: Parameters<typeof onClick>[0]) => runAction(id, () => onClick(event)),
  };
}
