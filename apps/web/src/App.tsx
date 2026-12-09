import {
  createProject,
  extractReferencePalette,
  generateId,
  type Project,
  type ReferenceAsset,
  type RGBA,
  type referenceGridSuggestion,
} from "@dottery/core";
import type { CelTarget, CommandData } from "@dottery/core/commands";
import { type RasterImage, renderFrames } from "@dottery/core/formats";
import { findNearestColor } from "@dottery/core/palette";
import { createSelection, invertSelection, serializeSelection } from "@dottery/core/selection";
import type { TileMode } from "@dottery/core/symmetry";
import type { TileRef } from "@dottery/core/tilemap";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AnimationPreview } from "./animation/AnimationPreview.js";
import { FrameHelper } from "./animation/FrameHelper.js";
import { OnionControls } from "./animation/OnionControls.js";
import { renderOnion } from "./animation/onion.js";
import { Timeline } from "./animation/Timeline.js";
import type { OnionSettings } from "./animation/types.js";
import { usePlayback } from "./animation/usePlayback.js";
import { BeginnerHelp } from "./beginner/BeginnerHelp.js";
import {
  type BeginnerPreferences,
  type EditorMode,
  loadBeginnerPreferences,
  saveBeginnerPreferences,
} from "./beginner/preferences.js";
import { SpriteWizard } from "./beginner/SpriteWizard.js";
import { createStarterProject, type WizardOptions } from "./beginner/starter.js";
import { ToolHint } from "./beginner/ToolHint.js";
import { BeginnerTour, type TourAction, useBeginnerTour } from "./beginner/Tour.js";
import { Welcome, type WelcomeAction } from "./beginner/Welcome.js";
import { type CanvasStatus, CanvasView, type CanvasViewHandle } from "./canvas/CanvasView.js";
import { EditorCompositor } from "./canvas/composite.js";
import { type GuideGrid, ZOOM_LEVELS } from "./canvas/view.js";
import { createDemoProject } from "./demo.js";
import { SharedProjectExistsError } from "./document/protocol.js";
import { createStandaloneStore, type DocumentStore } from "./document/store.js";
import { ExportDialog } from "./export/ExportDialog.js";
import { SheetMaker } from "./export/SheetMaker.js";
import { downloadNativeProject, newSpriteAction } from "./files/actions.js";
import { NewSpriteDialog } from "./files/NewSpriteDialog.js";
import { Icon } from "./Icon.js";
import { IntegerField } from "./IntegerField.js";
import { SpriteSheetImport } from "./import/SpriteSheetImport.js";
import { ColorPanel, PalettePanel } from "./panels/ColorPalettePanels.js";
import { paletteHasIndexedUsers, plainRgba, recentColors } from "./panels/color-palette.js";
import { LayersPanel } from "./panels/LayersPanel.js";
import { PanelDock } from "./panels/PanelDock.js";
import { PropertiesPanel } from "./panels/PropertiesPanel.js";
import {
  loadWatchPreferences,
  saveWatchPreferences,
  WatchPanel,
  type WatchPreferences,
} from "./panels/WatchPanel.js";
import { decodeProjectFile } from "./recovery/codec.js";
import { useRecoveryAutosave } from "./recovery/useRecoveryAutosave.js";
import { InboxDialog } from "./reference/InboxDialog.js";
import {
  appendReferenceColors,
  prepareReference,
  sameClipboardArtwork,
} from "./reference/intake.js";
import { ReferenceAssistPanel } from "./reference/ReferenceAssistPanel.js";
import { ReferencesPanel, SideReferenceViewer } from "./reference/ReferencesPanel.js";
import { useReferenceImages } from "./reference/useReferenceImages.js";
import { readClipboardPng, writeClipboardPng } from "./selection/clipboard.js";
import { type EditAction, EditActions } from "./selection/EditActions.js";
import { createSelectionEditor } from "./selection/editor.js";
import {
  SelectionControls,
  type SymmetrySettings,
  symmetryValue,
} from "./selection/SelectionControls.js";
import { createSelectionTool } from "./selection/tools.js";
import type { SelectionToolName } from "./selection/types.js";
import { loadPreferences, savePreferences } from "./settings/model.js";
import { SettingsDialog } from "./settings/SettingsDialog.js";
import { findShortcut } from "./shortcuts/registry.js";
import { ToolControls } from "./ToolControls.js";
import { createTileStampTool } from "./tilemap/stamp.js";
import { TilesetPanel } from "./tilemap/TilesetPanel.js";
import { createDrawingTool } from "./tools/drawing.js";
import type { Tool, ToolSettings } from "./tools/types.js";
import { useWatchPlayback, type WatchActivity } from "./watch/useWatchPlayback.js";
import "./settings-theme.css";
import "./beginner/workspace.css";

type AppProps = {
  project?: Project;
  initialZoom?: number;
  store?: DocumentStore;
  initialMode?: EditorMode;
  showWelcomeOnStart?: boolean;
  protectInitialProject?: boolean;
  replaceProject?: (project: Project, initialOnion?: boolean) => Promise<void>;
  initialOnion?: boolean;
};
type FileDialog = "export" | "settings" | "new" | "inbox" | "drawing-help" | "sheet-maker";
type ReferenceSheetSource = {
  id: string;
  name: string;
  image: RasterImage;
  mime: ReferenceAsset["mime"];
};
const GUIDE: GuideGrid = { enabled: false, spacingX: 8, spacingY: 8, offsetX: 0, offsetY: 0 };

function colorHex(color: NonNullable<CanvasStatus["color"]>): string {
  return `#${[color.r, color.g, color.b, color.a].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function tourEditAction(command: CommandData): TourAction | undefined {
  if (command.type === "Batch") {
    for (const item of command.params.commands) {
      const action = tourEditAction(item);
      if (action) return action;
    }
    return;
  }
  if (command.type === "AddLayer") return "layer";
  if (command.type === "AddFrame" || command.type === "DuplicateFrame") return "frame";
  if (
    command.type === "SetPixels" ||
    command.type === "DrawLine" ||
    command.type === "DrawRect" ||
    command.type === "DrawEllipse" ||
    command.type === "FloodFill"
  )
    return "draw";
}

export function App({
  project: initialProject,
  initialZoom,
  store: suppliedStore,
  initialMode,
  showWelcomeOnStart = false,
  protectInitialProject = false,
  initialOnion = false,
  replaceProject,
}: AppProps) {
  const [initialStore] = useState(
    () => suppliedStore ?? createStandaloneStore(initialProject ?? createDemoProject()),
  );
  const store = suppliedStore ?? initialStore;
  const document = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const { project, revision, history, lastPatch } = document;
  const [beginner, setBeginner] = useState(() => loadBeginnerPreferences(initialMode));
  const [welcomeOpen, setWelcomeOpen] = useState(
    () => showWelcomeOnStart && beginner.mode === "beginner" && !beginner.welcomeSeen,
  );
  const [wizard, setWizard] = useState<"image" | "animation" | null>(null);
  const [more, setMore] = useState(false);
  const [openingNative, setOpeningNative] = useState(false);
  const nativeInput = useRef<HTMLInputElement>(null);
  const nativeJob = useRef<AbortController | null>(null);
  useEffect(() => () => nativeJob.current?.abort(), []);
  const simple = beginner.mode === "beginner" && !more;
  const tour = useBeginnerTour();
  const tourSignal = tour.signal;
  const pendingTour = useRef<{ action: TourAction; revision: number } | null>(null);
  useLayoutEffect(() => {
    const entry = pendingTour.current;
    if (!entry || document.pending || document.status !== "ready") return;
    pendingTour.current = null;
    if (!document.error && document.origin === "user" && revision > entry.revision)
      tourSignal(entry.action);
  }, [document.pending, document.status, document.error, document.origin, revision, tourSignal]);
  const [watchPreferences, setWatchPreferences] = useState(loadWatchPreferences);
  const watchCanvasLocked = useRef(false);
  const skipWatch = useRef<() => void>(() => {});
  const requestedMoment = useRef<{ revision: number; spriteId: string; frameIndex: number } | null>(
    null,
  );
  const editable = document.status === "ready" && !document.pending;
  const [sharedEditEpoch, setSharedEditEpoch] = useState(0);
  const compositeRevision = useRef(-1);
  const [compositor] = useState(() => new EditorCompositor());
  const [loadedPreferences] = useState(() => loadPreferences());
  const [preferences, setPreferences] = useState(loadedPreferences.preferences);
  const canvasColors = useMemo(
    () => ({
      pixelGridColor: preferences.pixelGridColor,
      guideColor: preferences.guideColor,
      checkerLight: preferences.checkerLight,
      checkerDark: preferences.checkerDark,
    }),
    [
      preferences.pixelGridColor,
      preferences.guideColor,
      preferences.checkerLight,
      preferences.checkerDark,
    ],
  );
  const [preferenceError, setPreferenceError] = useState(loadedPreferences.error);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  useRecoveryAutosave({
    project,
    revision,
    intervalSeconds: document.mode === "standalone" ? preferences.autosaveSeconds : 0,
    onError: setRecoveryError,
  });
  const [fileDialog, setFileDialog] = useState<FileDialog | null>(null);
  const [systemLight, setSystemLight] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const update = () => setSystemLight(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const [importOpen, setImportOpen] = useState(false);
  const [referenceSheet, setReferenceSheet] = useState<ReferenceSheetSource>();
  const referenceInput = useRef<HTMLInputElement>(null);
  const referenceImporting = useRef(false);
  const clipboardArtwork = useRef<RasterImage | null>(null);
  const [referenceBusy, setReferenceBusy] = useState(false);
  const [referencesHidden, setReferencesHidden] = useState(false);
  const [referenceId, setReferenceId] = useState<string | null>(null);
  const [referenceEditingId, setReferenceEditingId] = useState<string | null>(null);
  const [referenceCompare, setReferenceCompare] = useState<number | null>(null);
  const [referencePreview, setReferencePreview] = useState<{
    key: string;
    image: RasterImage;
  } | null>(null);
  const [stampMode, setStampMode] = useState(false);
  const [tileSelection, setTileSelection] = useState<TileRef>({
    tileIndex: 0,
    flipX: false,
    flipY: false,
    rotate90: false,
  });
  const [editError, setEditError] = useState<string | null>(null);
  const [activeTarget, setActiveTarget] = useState<CelTarget | null>(null);
  const [selectedFrame, setSelectedFrame] = useState(0);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [tagName, setTagName] = useState("");
  const [timelineHeight, setTimelineHeight] = useState(250);
  const pausePlayback = useRef<() => void>(() => {});
  const [onion, setOnion] = useState<OnionSettings>({
    enabled: initialOnion,
    previous: 1,
    next: 1,
    opacity: 96,
    previousTint: "#ff6666",
    nextTint: "#66aaff",
    position: "under",
    excludedLayers: [],
  });
  const [selectionRevision, setSelectionRevision] = useState(0);
  const [selectionTool, setSelectionTool] = useState<SelectionToolName | "axis" | "zoom" | null>(
    null,
  );
  const [tolerance, setTolerance] = useState(0);
  const [contiguous, setContiguous] = useState(true);
  const [clipboardBusy, setClipboardBusy] = useState(false);
  const [symmetry, setSymmetry] = useState<SymmetrySettings>({
    mode: "none",
    x2: (project.sprites[0]?.width ?? 1) - 1,
    y2: (project.sprites[0]?.height ?? 1) - 1,
    count: 4,
  });
  const [tile, setTile] = useState<TileMode>("none");
  const targetRef = useRef<CelTarget | null>(null);
  const symmetryRef = useRef(symmetry);
  const tileRef = useRef(tile);
  symmetryRef.current = symmetry;
  tileRef.current = tile;
  const actionVersion = useRef(0);
  const toolRef = useRef<Tool | null>(null);
  const keepFloating = useRef(false);
  const [settings, setSettings] = useState<ToolSettings>(() => {
    const palette = project.palettes.find((item) => item.id === project.sprites[0]?.paletteId);
    return {
      name: beginner.mode === "beginner" ? "pencil" : "pan",
      size: 1,
      shape: "square",
      pixelPerfect: false,
      pressure: false,
      filled: false,
      primary: palette?.colors[1] ?? palette?.colors[0] ?? { r: 54, g: 90, b: 90, a: 255 },
      secondary: palette?.colors[2] ?? palette?.colors[0] ?? { r: 207, g: 134, b: 68, a: 255 },
    };
  });
  const [pixelGrid, setPixelGrid] = useState(true);
  const [guide, setGuide] = useState<GuideGrid>(() => ({ ...GUIDE }));
  const [panelsOpen, setPanelsOpen] = useState(false);
  const [panelsHidden, setPanelsHidden] = useState(false);
  const [dockSide, setDockSide] = useState("right");
  const [inspectorWidth, setInspectorWidth] = useState(256);
  const [recent, setRecent] = useState<RGBA[]>([]);
  const [status, setStatus] = useState<CanvasStatus>({
    x: null,
    y: null,
    color: null,
    zoom: initialZoom ?? 1,
    pixelScale: initialZoom ?? 1,
    devicePixelRatio: 1,
  });
  const canvasApi = useRef<CanvasViewHandle | null>(null);
  const panelsButton = useRef<HTMLButtonElement | null>(null);
  const sprite =
    project.sprites.find((item) => item.id === activeTarget?.spriteId) ?? project.sprites[0];
  const referenceSpriteId = useRef(sprite?.id);
  referenceSpriteId.current = sprite?.id;
  const spriteReferences = sprite?.references;
  const selectedReferenceId = spriteReferences?.some(({ id }) => id === referenceId)
    ? referenceId
    : (spriteReferences?.[0]?.id ?? null);
  const selectedReference = spriteReferences?.find(({ id }) => id === selectedReferenceId) ?? null;
  const { images: referenceImages, error: referenceError } = useReferenceImages(
    project.assets,
    spriteReferences,
    selectedReferenceId,
    referencesHidden,
  );
  const canvasReferences = useMemo(() => {
    if (referencesHidden) return [];
    return (spriteReferences ?? []).flatMap((reference) => {
      const raster = referenceImages.get(reference.assetId);
      return raster ? [{ reference, raster }] : [];
    });
  }, [spriteReferences, referenceImages, referencesHidden]);
  const frameIndex = Math.max(0, Math.min(selectedFrame, (sprite?.frames.length ?? 1) - 1));
  const referencePreviewKey = JSON.stringify([
    sprite?.id,
    selectedReferenceId,
    frameIndex,
    revision,
  ]);
  const previewReferenceStudy = useCallback(
    (image: RasterImage | null) => {
      setReferencePreview((previous) => {
        if (image === null) return previous?.key === referencePreviewKey ? null : previous;
        if (previous?.key === referencePreviewKey && previous.image === image) return previous;
        return { key: referencePreviewKey, image };
      });
    },
    [referencePreviewKey],
  );
  const activeLayer = activeTarget?.layerId
    ? activeTarget.spriteId === sprite?.id
      ? sprite?.layers.find((layer) => layer.id === activeTarget.layerId)
      : undefined
    : (sprite?.layers.find((layer) => layer.type === "image") ?? sprite?.layers[0]);
  const palette = project.palettes.find((item) => item.id === sprite?.paletteId);
  const activeMap = sprite?.tilemaps?.find((map) => map.layerId === activeLayer?.id);
  const selectedTile: TileRef = {
    ...tileSelection,
    tileIndex: Math.max(0, Math.min(tileSelection.tileIndex, (activeMap?.tiles.length ?? 1) - 1)),
    rotate90: tileSelection.rotate90 && activeMap?.tileWidth === activeMap?.tileHeight,
  };
  const tileSelectionRef = useRef(selectedTile);
  tileSelectionRef.current = selectedTile;
  useEffect(() => {
    void revision;
    if (tagName && !sprite?.tags.some((tag) => tag.name === tagName)) setTagName("");
  }, [sprite, revision, tagName]);
  const previousPalette = useRef(palette);
  useEffect(() => {
    const before = previousPalette.current;
    previousPalette.current = palette;
    if (sprite?.colorMode !== "indexed" || !palette) return;
    const reconcile = (color: RGBA): RGBA => {
      const hex = colorHex(color);
      const exact = palette.colors.find((entry) => colorHex(entry) === hex);
      const index = before?.colors.findIndex((entry) => colorHex(entry) === hex) ?? -1;
      return plainRgba(
        exact ??
          palette.colors[index] ??
          palette.colors[findNearestColor(palette, plainRgba(color))] ??
          color,
      );
    };
    setSettings((old) => ({
      ...old,
      primary: reconcile(old.primary),
      secondary: reconcile(old.secondary),
    }));
  }, [palette, sprite?.colorMode]);
  const cel =
    activeLayer?.type === "image"
      ? sprite?.cels.find(
          (item) => item.frameIndex === frameIndex && item.layerId === activeLayer.id,
        )
      : undefined;
  targetRef.current =
    sprite && activeLayer?.type === "image"
      ? { spriteId: sprite.id, layerId: activeLayer.id, frameIndex }
      : null;
  const getTarget = useCallback(() => {
    if (!targetRef.current) throw new Error("Choose an image cel before editing");
    return { ...targetRef.current };
  }, []);
  const trackTourEdit = useCallback(
    (action: TourAction | undefined, before: number) => {
      if (!action) return;
      const after = store.getState();
      if (after.revision > before) tourSignal(action);
      else if (after.pending) pendingTour.current = { action, revision: before };
    },
    [store, tourSignal],
  );
  const commit = useCallback(
    (command: CommandData, label: string) => {
      pausePlayback.current();
      skipWatch.current();
      const before = store.getState().revision;
      store.execute(command, label);
      trackTourEdit(tourEditAction(command), before);
      actionVersion.current++;
      setEditError(null);
    },
    [store, trackTourEdit],
  );
  const changed = useCallback(() => {
    actionVersion.current++;
    setSelectionRevision((value) => value + 1);
  }, []);
  const editor = useMemo(
    () =>
      createSelectionEditor({
        project,
        getTarget,
        commit,
        changed,
        error: setEditError,
        activate: (target) => {
          pausePlayback.current();
          setActiveTarget(target);
          setSelectedFrame(target.frameIndex);
        },
      }),
    [project, getTarget, commit, changed],
  );
  const importReference = useCallback(
    async (file: File, name = file.name, acceptArtwork?: (image: RasterImage) => boolean) => {
      if (!sprite || !editable || watchCanvasLocked.current || referenceImporting.current) return;
      referenceImporting.current = true;
      setReferenceBusy(true);
      const token = actionVersion.current;
      const baseline = store.getState().revision;
      try {
        const { reference, asset, image } = await prepareReference(file, name, sprite);
        if (
          token !== actionVersion.current ||
          baseline !== store.getState().revision ||
          sprite.id !== referenceSpriteId.current ||
          store.getState().status !== "ready" ||
          store.getState().pending ||
          toolRef.current?.drawing
        )
          throw new Error("The canvas changed while loading the reference. Add the image again.");
        if (acceptArtwork?.(image)) return;
        toolRef.current?.cancel();
        editor.cancel();
        commit(
          { type: "AddReference", params: { spriteId: sprite.id, reference, asset } },
          "Add reference",
        );
        setReferenceId(reference.id);
        setReferenceEditingId(null);
        setReferencesHidden(false);
        setPanelsHidden(false);
      } catch (cause) {
        setEditError(cause instanceof Error ? cause.message : "Could not add the reference.");
      } finally {
        referenceImporting.current = false;
        setReferenceBusy(false);
      }
    },
    [sprite, editable, store, editor, commit],
  );
  const playback = usePlayback({
    sprite,
    revision,
    frameIndex,
    tagName,
    loop,
    speed,
    onFrame: (index) => {
      toolRef.current?.cancel();
      editor.select(null);
      actionVersion.current++;
      setSelectedFrame(index);
    },
    onError: setEditError,
  });
  pausePlayback.current = playback.pause;
  const pick = useCallback(
    (color: RGBA, secondary: boolean) => {
      const owned = plainRgba(color);
      setSettings((previous) => ({ ...previous, [secondary ? "secondary" : "primary"]: owned }));
      setRecent((previous) => recentColors([owned, ...previous]));
      tourSignal("color");
    },
    [tourSignal],
  );
  const selectCell = (layerId: string, index: number) => {
    playback.pause();
    toolRef.current?.cancel();
    editor.select(null);
    actionVersion.current++;
    if (sprite) {
      setStampMode(sprite.layers.find((layer) => layer.id === layerId)?.type === "tilemap");
      setSelectionTool(null);
      setSelectedFrame(index);
      setActiveTarget({ spriteId: sprite.id, layerId, frameIndex: index });
    }
  };
  const selectLayer = (layerId: string) => selectCell(layerId, frameIndex);
  const panelCommand = (command: CommandData, label: string) => {
    toolRef.current?.cancel();
    editor.select(null);
    commit(command, label);
  };
  const referencePalette = (id: string) => {
    if (!sprite || !palette || !editable) return;
    try {
      const reference = sprite.references?.find((entry) => entry.id === id);
      const image = reference && referenceImages.get(reference.assetId);
      if (!image) throw new Error("Wait for the reference preview to load.");
      const colors = extractReferencePalette(project, sprite.id, id, 16, () => image);
      const command = appendReferenceColors(
        palette,
        colors,
        paletteHasIndexedUsers(project, palette.id),
      );
      if (command) panelCommand(command, "Add reference colors");
    } catch (cause) {
      setEditError(
        cause instanceof Error ? cause.message : "Could not extract the reference palette.",
      );
    }
  };
  const createReferenceGrid = (suggestion: ReturnType<typeof referenceGridSuggestion>) => {
    if (!sprite || !palette || !editable) return;
    const { width, height, gridSettings } = suggestion;
    const created = newSpriteAction(project, palette.id, {
      name: "Reference grid study",
      width,
      height,
      colorMode: sprite.colorMode,
    });
    panelCommand(
      {
        type: "Batch",
        params: {
          commands: [
            created.command,
            {
              type: "SetSpriteProperties",
              params: { spriteId: created.target.spriteId, gridSettings },
            },
          ],
        },
      },
      "Create sprite from reference grid",
    );
  };
  const drawingTool = useMemo(
    () =>
      sprite && cel
        ? createDrawingTool({
            project,
            target: { spriteId: sprite.id, layerId: cel.layerId, frameIndex },
            getSettings: () => settings,
            commit,
            pick,
            error: setEditError,
            getContext: () => ({
              ...(editor.selection ? { selection: serializeSelection(editor.selection) } : {}),
              symmetry: symmetryValue(symmetryRef.current),
              tile: tileRef.current,
            }),
          })
        : null,
    [project, sprite, cel, frameIndex, settings, commit, pick, editor],
  );
  const tileStampTool = useMemo(
    () =>
      sprite && activeMap
        ? createTileStampTool({
            project,
            spriteId: sprite.id,
            layerId: activeMap.layerId,
            frameIndex,
            getRef: () => tileSelectionRef.current,
            commit,
            error: setEditError,
          })
        : null,
    [project, sprite, activeMap, frameIndex, commit],
  );
  const selecting = useMemo(
    () =>
      selectionTool && selectionTool !== "axis" && selectionTool !== "zoom"
        ? createSelectionTool({
            editor,
            project,
            getTarget,
            getSettings: () => ({ name: selectionTool, tolerance, contiguous }),
            error: setEditError,
          })
        : null,
    [editor, project, getTarget, selectionTool, tolerance, contiguous],
  );
  const axisTool = useMemo<Tool>(() => {
    let start: { x: number; y: number; settings: SymmetrySettings; horizontal: boolean } | null =
      null;
    return {
      active: true,
      get drawing() {
        return start !== null;
      },
      onPointerDown(sample) {
        if (sample.button !== 0 || symmetryRef.current.mode === "none") return false;
        start = {
          x: sample.x,
          y: sample.y,
          settings: { ...symmetryRef.current },
          horizontal: symmetryRef.current.mode !== "vertical",
        };
        return true;
      },
      onPointerMove(sample) {
        if (!start) return;
        const dx = (sample.x - start.x) * 2,
          dy = (sample.y - start.y) * 2;
        setSymmetry({
          ...start.settings,
          x2: Math.max(
            -2000000,
            Math.min(2000000, start.settings.x2 + (start.horizontal ? dx : 0)),
          ),
          y2: Math.max(
            -2000000,
            Math.min(
              2000000,
              start.settings.y2 +
                (start.settings.mode === "both" ||
                start.settings.mode === "radial" ||
                !start.horizontal
                  ? dy
                  : 0),
            ),
          ),
        });
      },
      onPointerUp(sample) {
        this.onPointerMove(sample);
        start = null;
      },
      onKey(key) {
        const delta: Record<string, [number, number]> = {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, -1],
          ArrowDown: [0, 1],
        };
        if (delta[key]) {
          const [dx, dy] = delta[key];
          setSymmetry((old) => ({
            ...old,
            x2: Math.max(-2000000, Math.min(2000000, old.x2 + dx)),
            y2: Math.max(-2000000, Math.min(2000000, old.y2 + dy)),
          }));
          return true;
        }
        if (key === "Escape") {
          this.cancel();
          return true;
        }
        return false;
      },
      drawOverlay: () => null,
      cancel() {
        if (start) setSymmetry(start.settings);
        start = null;
      },
    };
  }, []);
  const zoomTool = useMemo<Tool>(
    () => ({
      active: true,
      drawing: false,
      onPointerDown(sample) {
        if (sample.button === 2) canvasApi.current?.zoomOut();
        else canvasApi.current?.zoomIn();
        return false;
      },
      onPointerMove() {},
      onPointerUp() {},
      onKey: () => false,
      drawOverlay: () => null,
      cancel() {},
    }),
    [],
  );
  const baseTool =
    selectionTool === "axis"
      ? axisTool
      : selectionTool === "zoom"
        ? zoomTool
        : stampMode && activeMap
          ? tileStampTool
          : (selecting ?? drawingTool);
  const tool = useMemo<Tool | null>(
    () =>
      baseTool
        ? {
            get active() {
              return baseTool.active;
            },
            get drawing() {
              return baseTool.drawing || editor.preview !== null;
            },
            onPointerDown: (sample) => {
              if (!editable || watchCanvasLocked.current) return false;
              skipWatch.current();
              return baseTool.onPointerDown(sample);
            },
            onPointerMove: (sample) => baseTool.onPointerMove(sample),
            onPointerUp: (sample) => baseTool.onPointerUp(sample),
            onKey(key) {
              if (!editable || watchCanvasLocked.current) return false;
              if (baseTool.onKey(key)) return true;
              if (key === "Enter" && editor.floating) {
                editor.commit();
                return true;
              }
              return false;
            },
            drawOverlay: () => editor.preview ?? baseTool.drawOverlay(),
            cancel() {
              if (keepFloating.current) {
                keepFloating.current = false;
                return;
              }
              baseTool.cancel();
              editor.cancel();
            },
          }
        : null,
    [baseTool, editor, editable],
  );
  toolRef.current = tool;
  useLayoutEffect(() => {
    if (store.getState().mode !== "daemon") return;
    let previous = store.getState();
    return store.subscribe(() => {
      const next = store.getState();
      if (
        next.project !== previous.project ||
        next.revision !== previous.revision ||
        next.error !== previous.error ||
        next.status !== "ready"
      ) {
        pausePlayback.current();
        toolRef.current?.cancel();
        editor.cancel();
        setSharedEditEpoch((value) => value + 1);
        actionVersion.current++;
      }
      previous = next;
    });
  }, [store, editor]);
  const overlay = useCallback(() => {
    void selectionRevision;
    return {
      selection: targetRef.current ? editor.selection : null,
      symmetry: symmetryValue(symmetry),
    };
  }, [editor, symmetry, selectionRevision]);
  const chooseSelectionTool = useCallback(
    (name: SelectionToolName | "axis" | "zoom" | null) => {
      if (name === "move" && editor.floating) {
        if (selectionTool !== "move") {
          keepFloating.current = true;
          setSelectionTool("move");
        }
        return;
      }
      tool?.cancel();
      actionVersion.current++;
      setSelectionTool(name);
    },
    [editor, selectionTool, tool],
  );
  const navigateHistory = useCallback(
    (redo: boolean) => {
      pausePlayback.current();
      skipWatch.current();
      canvasApi.current?.cancelReferenceGesture();
      setReferenceEditingId(null);
      tool?.cancel();
      editor.cancel();
      try {
        const before = store.getState().revision;
        if (redo) store.redo();
        else store.undo();
        if (!redo) trackTourEdit("undo", before);
        actionVersion.current++;
        editor.select(null);
        setEditError(null);
      } catch (error) {
        setEditError(error instanceof Error ? error.message : "Could not change history");
      }
    },
    [tool, store, editor, trackTourEdit],
  );
  const compositeCache = useRef<{
    revision: number;
    sprite: typeof sprite;
    frame: number;
    result: ReturnType<EditorCompositor["render"]>;
  } | null>(null);
  const rendered = useMemo(() => {
    if (!sprite) return { image: null, dirty: null, error: null };
    try {
      const cached = compositeCache.current;
      if (cached?.revision === revision && cached.sprite === sprite && cached.frame === frameIndex)
        return { ...cached.result, error: null };
      // Batched edits may skip a render; a full composite then includes every patch.
      const patch = revision - compositeRevision.current <= 1 ? lastPatch : undefined;
      const result = compositor.render(project, sprite.id, frameIndex, patch);
      compositeRevision.current = revision;
      compositeCache.current = { revision, sprite, frame: frameIndex, result };
      return {
        ...result,
        error: null,
      };
    } catch (error) {
      return {
        image: null,
        dirty: null,
        error: error instanceof Error ? error.message : "Invalid sprite",
      };
    }
  }, [project, revision, sprite, frameIndex, compositor, lastPatch]);
  const watch = useWatchPlayback(
    {
      spriteId: sprite?.id,
      frameIndex,
      revision,
      image: rendered.image,
      ready: document.watchSupported === true && document.status === "ready",
      origin: document.origin,
      hint: document.watchHint,
      speed: watchPreferences.speed,
      pixelsPerSecond: watchPreferences.pixelsPerSecond,
    },
    beginner.reducedMotion,
  );
  skipWatch.current = watch.skip;
  watchCanvasLocked.current = watch.active && watchPreferences.lockCanvas;
  const followX = watch.cursor?.x;
  const followY = watch.cursor?.y;
  useEffect(() => {
    if (watchPreferences.follow && followX !== undefined && followY !== undefined)
      canvasApi.current?.followPixel(followX, followY);
  }, [watchPreferences.follow, followX, followY]);
  const jumpWatch = watch.jump;
  useLayoutEffect(() => {
    const moment = requestedMoment.current;
    if (moment && moment.spriteId === sprite?.id && moment.frameIndex === frameIndex) {
      requestedMoment.current = null;
      jumpWatch(moment.revision);
    }
  }, [sprite?.id, frameIndex, jumpWatch]);
  const watchLayer = (entry: WatchActivity) =>
    project.sprites
      .find(({ id }) => id === entry.hint.spriteId)
      ?.layers.find(({ id }) => id === entry.hint.layerId);
  function replayableMoment(entry: WatchActivity) {
    const moment = watch.moment(entry.revision);
    if (!moment) return undefined;
    const target = project.sprites.find(({ id }) => id === moment.spriteId);
    if (
      !target ||
      target.width !== moment.image.width ||
      target.height !== moment.image.height ||
      !target.frames[moment.frameIndex]
    )
      return undefined;
    const sameTarget = target.id === sprite?.id && moment.frameIndex === frameIndex;
    const availableLayer =
      watchLayer(entry) ??
      (entry.hint.layerId === undefined && target.id === sprite?.id ? activeLayer : undefined);
    return sameTarget || availableLayer ? moment : undefined;
  }
  function jumpToWatch(entry: WatchActivity) {
    const { spriteId, frameIndex: frame, points } = entry.hint;
    const moment = replayableMoment(entry);
    const targetSprite = project.sprites.find(({ id }) => id === (moment?.spriteId ?? spriteId));
    const layer =
      watchLayer(entry) ??
      (entry.hint.layerId === undefined && targetSprite?.id === sprite?.id
        ? activeLayer
        : undefined);
    const targetFrame = moment?.frameIndex ?? frame ?? 0;
    if (
      targetSprite &&
      layer &&
      (targetSprite.id !== sprite?.id ||
        ((moment !== undefined || frame !== undefined) && targetFrame !== frameIndex))
    ) {
      if (!targetSprite.frames[targetFrame]) return;
      if (moment)
        requestedMoment.current = {
          revision: entry.revision,
          spriteId: targetSprite.id,
          frameIndex: targetFrame,
        };
      pausePlayback.current();
      toolRef.current?.cancel();
      editor.select(null);
      actionVersion.current++;
      setActiveTarget({ spriteId: targetSprite.id, layerId: layer.id, frameIndex: targetFrame });
      setSelectedFrame(targetFrame);
      setStampMode(layer.type === "tilemap");
      setSelectionTool(null);
    } else {
      if (moment) jumpWatch(entry.revision);
      const first = points?.[0];
      if (first && (spriteId === undefined || spriteId === sprite?.id))
        canvasApi.current?.followPixel(first.x, first.y, true);
    }
  }
  function updateWatchPreferences(value: WatchPreferences) {
    setWatchPreferences(value);
    try {
      saveWatchPreferences(value);
    } catch {
      setPreferenceError("Could not save Watch settings.");
    }
  }
  const referenceAssistArt = useMemo(() => {
    if (!sprite || !selectedReferenceId || !sprite.layers.some((layer) => layer.isGuide))
      return rendered.image;
    try {
      return renderFrames(project, sprite.id, { frames: [frameIndex] })[0]?.image ?? null;
    } catch {
      return null;
    }
  }, [project, sprite, selectedReferenceId, frameIndex, rendered.image]);
  const onionImage = useMemo(() => {
    void revision;
    if (!onion.enabled || playback.playing || !sprite || !palette)
      return { image: null, error: null };
    try {
      return { image: renderOnion(sprite, palette, frameIndex, onion), error: null };
    } catch (cause) {
      return {
        image: null,
        error: cause instanceof Error ? cause.message : "Could not render onion skins",
      };
    }
  }, [sprite, palette, frameIndex, revision, onion, playback.playing]);
  const onStatus = useCallback((next: CanvasStatus) => {
    setStatus((previous) =>
      previous.x === next.x &&
      previous.y === next.y &&
      previous.zoom === next.zoom &&
      previous.pixelScale === next.pixelScale &&
      previous.devicePixelRatio === next.devicePixelRatio &&
      previous.color?.r === next.color?.r &&
      previous.color?.g === next.color?.g &&
      previous.color?.b === next.color?.b &&
      previous.color?.a === next.color?.a
        ? previous
        : next,
    );
  }, []);
  const swatches = useMemo(
    () => [...new Map(palette?.colors.map((color) => [colorHex(color), color] as const) ?? [])],
    [palette],
  );
  const hex = status.color ? colorHex(status.color) : null;
  const zoomOptions = ZOOM_LEVELS.includes(status.zoom)
    ? ZOOM_LEVELS
    : [...ZOOM_LEVELS, status.zoom].sort((a, b) => a - b);
  const updateGuide = <K extends keyof GuideGrid>(key: K, value: GuideGrid[K]) =>
    setGuide((previous) => ({ ...previous, [key]: value }));
  const perform = useCallback((operation: () => void) => {
    try {
      setEditError(null);
      operation();
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "Could not edit the selection");
    }
  }, []);
  const editAction = useCallback(
    async (action: EditAction) => {
      if (watchCanvasLocked.current && action !== "copy") return;
      skipWatch.current();
      toolRef.current?.cancel();
      setEditError(null);
      try {
        if (!sprite) return;
        switch (action) {
          case "all":
            editor.select(createSelection(sprite.width, sprite.height, true));
            return;
          case "none":
            editor.select(null);
            return;
          case "invert":
            editor.select(
              invertSelection(
                editor.selection ?? createSelection(sprite.width, sprite.height, true),
              ),
            );
            return;
          case "crop":
            editor.crop();
            return;
          case "trim":
            editor.trim();
            return;
          case "paste-internal":
            editor.paste();
            if (selectionTool !== "move" && editor.floating) {
              keepFloating.current = true;
              setSelectionTool("move");
            }
            return;
          case "copy":
          case "cut": {
            const image = action === "cut" ? editor.cut() : editor.copy();
            if (image) {
              clipboardArtwork.current = image;
              try {
                await writeClipboardPng(image);
              } catch (error) {
                if (clipboardArtwork.current === image) clipboardArtwork.current = null;
                setEditError(
                  `Copied internally. ${error instanceof Error ? error.message : "System clipboard write failed"}. Use Paste internal.`,
                );
              }
            }
            return;
          }
          default: {
            const token = actionVersion.current;
            const target = JSON.stringify(targetRef.current);
            setClipboardBusy(true);
            let image: RasterImage | undefined;
            try {
              image = await readClipboardPng();
            } catch (error) {
              const unavailable =
                error instanceof Error &&
                (error.name === "NotAllowedError" ||
                  error.name === "NotFoundError" ||
                  error.message.startsWith("PNG clipboard access is unavailable") ||
                  error.message.startsWith("Copy a PNG image"));
              if (!editor.hasClipboard || !unavailable) throw error;
            }
            if (
              token !== actionVersion.current ||
              target !== JSON.stringify(targetRef.current) ||
              toolRef.current?.drawing
            )
              throw new Error(
                "Paste canceled because editing changed while the clipboard was loading. Paste again to continue.",
              );
            editor.paste(
              image,
              action === "paste-layer"
                ? "layer"
                : action === "paste-sprite"
                  ? "sprite"
                  : "floating",
            );
            if (
              action !== "paste-layer" &&
              action !== "paste-sprite" &&
              selectionTool !== "move" &&
              editor.floating
            ) {
              keepFloating.current = true;
              setSelectionTool("move");
            }
            return;
          }
        }
      } catch (error) {
        setEditError(error instanceof Error ? error.message : "Could not access the clipboard");
      } finally {
        setClipboardBusy(false);
      }
    },
    [editor, sprite, selectionTool],
  );
  const openFileDialog = useCallback(
    (dialog: FileDialog) => {
      pausePlayback.current();
      toolRef.current?.cancel();
      editor.cancel();
      actionVersion.current++;
      setFileDialog(dialog);
    },
    [editor],
  );
  const saveNative = useCallback(() => {
    pausePlayback.current();
    toolRef.current?.cancel();
    editor.cancel();
    actionVersion.current++;
    try {
      downloadNativeProject(project);
      setEditError(null);
    } catch (cause) {
      setEditError(cause instanceof Error ? cause.message : "Could not save project.");
    }
  }, [project, editor]);
  useEffect(() => {
    if (playback.playing) tourSignal("play");
  }, [playback.playing, tourSignal]);

  function updateBeginner(next: BeginnerPreferences) {
    setBeginner(next);
    try {
      saveBeginnerPreferences(next);
    } catch {
      setPreferenceError("Could not save Beginner settings.");
    }
  }

  function closeWelcome() {
    setWelcomeOpen(false);
    if (!beginner.welcomeSeen) updateBeginner({ ...beginner, welcomeSeen: true });
  }

  function simplifyTools() {
    toolRef.current?.cancel();
    setStampMode(false);
    if (selectionTool !== "select-rect" && selectionTool !== "move") setSelectionTool(null);
    if (settings.name === "gradient" || settings.name === "pan")
      setSettings((value) => ({ ...value, name: "pencil" }));
  }

  function switchMode(mode: EditorMode) {
    updateBeginner({ ...beginner, mode, welcomeSeen: true });
    setWelcomeOpen(false);
    if (mode === "beginner") {
      simplifyTools();
      setMore(false);
      setPanelsHidden(false);
    }
  }

  function startTour() {
    closeWelcome();
    setPanelsHidden(false);
    pausePlayback.current();
    toolRef.current?.cancel();
    tour.start();
  }

  function canReplaceProject(): boolean {
    if (!replaceProject || !editable || nativeJob.current) return false;
    return (
      document.mode !== "standalone" ||
      (revision === 0 && !protectInitialProject) ||
      window.confirm(
        "Replace this local project? Download a .dottery copy first if you want to keep the current work.",
      )
    );
  }

  function pickNativeProject() {
    if (!canReplaceProject()) return;
    closeWelcome();
    nativeInput.current?.click();
  }

  async function openNative(file: File) {
    if (!replaceProject || nativeJob.current) return;
    const controller = new AbortController();
    nativeJob.current = controller;
    const before = store.getState();
    setOpeningNative(true);
    setEditError(null);
    try {
      const opened = await decodeProjectFile(file, controller.signal);
      const current = store.getState();
      if (controller.signal.aborted) return;
      if (
        before.project !== current.project ||
        before.revision !== current.revision ||
        current.pending ||
        current.status !== "ready"
      )
        throw new Error("The project changed while opening the file. Open it again to switch.");
      try {
        await replaceProject(opened);
      } catch (error) {
        if (!(error instanceof SharedProjectExistsError)) throw error;
        if (
          !controller.signal.aborted &&
          window.confirm(`${error.message} Open this file as a copy?`)
        )
          await replaceProject(createProject({ ...opened, id: generateId() }));
      }
    } catch (cause) {
      if (!controller.signal.aborted)
        setEditError(
          `Could not open the project. ${cause instanceof Error ? cause.message : "Choose a valid Dottery file."}`,
        );
    } finally {
      nativeJob.current = null;
      if (!controller.signal.aborted) setOpeningNative(false);
    }
  }

  async function createFromWizard(options: WizardOptions) {
    if (!replaceProject || !editable)
      throw new Error("Wait for the current project to finish syncing.");
    if (!canReplaceProject()) return;
    await replaceProject(createStarterProject(options), options.animationPreset !== undefined);
    setWizard(null);
  }

  function welcomeAction(action: WelcomeAction) {
    if (action === "open") {
      pickNativeProject();
      return;
    }
    if (action === "tour") {
      startTour();
      return;
    }
    closeWelcome();
    pausePlayback.current();
    if (action === "image" || action === "animation") setWizard(action);
    else if (action === "sheet") openFileDialog("sheet-maker");
    else {
      setMore(true);
      setPanelsHidden(false);
      referenceInput.current?.click();
    }
  }

  function openSheetImport(reference?: ReferenceSheetSource) {
    playback.pause();
    tool?.cancel();
    editor.select(null);
    actionVersion.current++;
    setReferenceSheet(reference);
    setImportOpen(true);
  }

  const referenceSheetImage = selectedReference
    ? referenceImages.get(selectedReference.assetId)
    : undefined;
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        (event.target instanceof Element &&
          event.target.closest(
            "a[href],input,select,textarea,button,summary,[contenteditable]:not([contenteditable=false]),dialog",
          ))
      )
        return;
      const canvasFocused =
        event.target instanceof HTMLCanvasElement &&
        event.target.dataset.testid === "sprite-canvas";
      const action = findShortcut(event, preferences.shortcuts, canvasFocused);
      if (!action) return;
      // The native paste event supplies the current image even without async Clipboard permission.
      if (
        action === "paste" &&
        canvasFocused &&
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "v"
      )
        return;
      if (action === "play" && toolRef.current?.drawing) return;
      event.preventDefault();
      switch (action) {
        case "undo":
          navigateHistory(false);
          break;
        case "redo":
          navigateHistory(true);
          break;
        case "export":
          if (sprite) openFileDialog("export");
          break;
        case "settings":
          openFileDialog("settings");
          break;
        case "save":
          saveNative();
          break;
        case "copy":
        case "cut":
        case "all":
        case "none":
        case "invert":
          void editAction(action as EditAction);
          break;
        case "paste":
          void editAction("paste");
          break;
        case "panels":
          setPanelsHidden((value) => !value);
          break;
        case "references":
          if (spriteReferences?.length) setReferencesHidden((value) => !value);
          break;
        case "actualSize":
          canvasApi.current?.setZoom(1);
          break;
        case "fit":
          canvasApi.current?.fit();
          break;
        case "zoomIn":
          canvasApi.current?.zoomIn();
          break;
        case "zoomOut":
          canvasApi.current?.zoomOut();
          break;
        case "panLeft":
        case "panRight":
        case "panUp":
        case "panDown":
          canvasApi.current?.panBy(
            action === "panLeft" ? -32 : action === "panRight" ? 32 : 0,
            action === "panUp" ? -32 : action === "panDown" ? 32 : 0,
          );
          break;
        case "previousFrame":
        case "nextFrame":
          playback.pause();
          toolRef.current?.cancel();
          editor.select(null);
          actionVersion.current++;
          setSelectedFrame(
            Math.max(
              0,
              Math.min(
                (sprite?.frames.length ?? 1) - 1,
                frameIndex + (action === "previousFrame" ? -1 : 1),
              ),
            ),
          );
          break;
        case "play":
          toolRef.current?.cancel();
          editor.select(null);
          playback.toggle();
          break;
        case "swap":
          toolRef.current?.cancel();
          setSettings((old) => ({ ...old, primary: old.secondary, secondary: old.primary }));
          break;
        case "brushDown":
        case "brushUp":
          toolRef.current?.cancel();
          setSettings((old) => ({
            ...old,
            size: Math.max(1, Math.min(64, old.size + (action === "brushDown" ? -1 : 1))),
          }));
          break;
        case "move":
          setReferenceEditingId(null);
          setStampMode(false);
          chooseSelectionTool("move");
          break;
        default:
          setReferenceEditingId(null);
          toolRef.current?.cancel();
          actionVersion.current++;
          if (action.startsWith("palette")) {
            const color = palette?.colors[Number(action.slice(7)) - 1];
            if (color) pick(color, false);
            break;
          }
          if (!cel && action !== "tileStamp" && action !== "pan" && action !== "zoomTool") break;
          setStampMode(false);
          if (action === "tileStamp") {
            setStampMode(!!activeMap);
            setSelectionTool(null);
          } else if (
            action === "select" ||
            action === "ellipseSelect" ||
            action === "lasso" ||
            action === "wand" ||
            action === "zoomTool"
          )
            setSelectionTool(
              action === "select"
                ? "select-rect"
                : action === "ellipseSelect"
                  ? "select-ellipse"
                  : action === "zoomTool"
                    ? "zoom"
                    : action,
            );
          else {
            setSelectionTool(null);
            setSettings((old) => ({
              ...old,
              name:
                action === "shapes"
                  ? old.name === "rectangle"
                    ? "ellipse"
                    : "rectangle"
                  : action === "pencil" ||
                      action === "eraser" ||
                      action === "fill" ||
                      action === "picker" ||
                      action === "line" ||
                      action === "gradient" ||
                      action === "pan"
                    ? action
                    : old.name,
            }));
          }
          break;
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [
    preferences.shortcuts,
    navigateHistory,
    editAction,
    openFileDialog,
    saveNative,
    sprite,
    frameIndex,
    playback,
    editor,
    cel,
    palette,
    pick,
    activeMap,
    chooseSelectionTool,
    spriteReferences,
  ]);

  const editingOnCanvas =
    !referencesHidden &&
    editable &&
    !playback.playing &&
    referenceEditingId !== null &&
    referenceEditingId === selectedReferenceId &&
    spriteReferences?.some(
      (reference) =>
        reference.id === referenceEditingId &&
        reference.visible &&
        !reference.locked &&
        reference.placement !== "side",
    );

  return (
    <div
      className="editor-shell"
      onPaste={(event) => {
        if (watchCanvasLocked.current) return;
        if (
          event.target instanceof Element &&
          event.target.closest("dialog,input,textarea,select,[contenteditable]")
        )
          return;
        const file =
          Array.from(event.clipboardData.files).find((item) => item.type.startsWith("image/")) ??
          Array.from(event.clipboardData.items)
            .find((item) => item.kind === "file" && item.type.startsWith("image/"))
            ?.getAsFile();
        if (file) {
          event.preventDefault();
          void importReference(
            file,
            /^image\.png$/i.test(file.name) ? "Clipboard reference" : file.name,
            (image) => {
              const copy = clipboardArtwork.current;
              if (!copy || !editor.hasClipboard || !sameClipboardArtwork(copy, image)) return false;
              void editAction("paste-internal");
              return true;
            },
          );
        } else if (
          editor.hasClipboard &&
          event.target instanceof HTMLCanvasElement &&
          event.target.dataset.testid === "sprite-canvas"
        ) {
          event.preventDefault();
          void editAction("paste-internal");
        }
      }}
      data-panels-hidden={panelsHidden}
      data-theme={
        preferences.theme === "system" ? (systemLight ? "light" : "dark") : preferences.theme
      }
      data-dock={dockSide}
      data-editor-mode={beginner.mode}
      data-beginner-simple={simple || undefined}
      data-reduced-motion={beginner.reducedMotion || undefined}
      style={
        {
          "--inspector-width": `${inspectorWidth}px`,
          "--timeline-height": `${simple ? 156 : timelineHeight}px`,
          "--beginner-text-scale": beginner.textScale / 100,
        } as CSSProperties
      }
    >
      <input
        ref={nativeInput}
        type="file"
        accept=".dottery,.pforge"
        hidden
        aria-label="Native project file"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void openNative(file);
        }}
      />
      <input
        ref={referenceInput}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif"
        hidden
        aria-label="Reference image file"
        onChange={(event) => {
          const [file] = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (file) void importReference(file);
        }}
      />
      <a className="skip-link" href="#canvas-workspace">
        Skip to canvas
      </a>
      <header className="menu-bar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          <h1>Dottery</h1>
        </div>
        <nav aria-label="Application menu" className="application-menu">
          <details className="menu-popover">
            <summary data-tour-action="export">File</summary>
            <div className="menu-content">
              <button
                type="button"
                disabled={!palette}
                onClick={(event) => {
                  openFileDialog("new");
                  event.currentTarget.closest("details")?.removeAttribute("open");
                }}
              >
                New sprite
              </button>
              {replaceProject ? (
                <button
                  type="button"
                  disabled={!editable}
                  onClick={(event) => {
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    welcomeAction("animation");
                  }}
                >
                  New animation
                </button>
              ) : null}
              {replaceProject ? (
                <button
                  type="button"
                  disabled={!editable || openingNative}
                  onClick={(event) => {
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    pickNativeProject();
                  }}
                >
                  Open project
                </button>
              ) : null}
              <button
                type="button"
                disabled={!sprite}
                onClick={(event) => {
                  openFileDialog("export");
                  event.currentTarget.closest("details")?.removeAttribute("open");
                }}
              >
                Export artwork <kbd>{preferences.shortcuts.export}</kbd>
              </button>
              <button
                type="button"
                disabled={!sprite}
                onClick={(event) => {
                  event.currentTarget.closest("details")?.removeAttribute("open");
                  openFileDialog("sheet-maker");
                }}
              >
                Sprite Sheet Maker
              </button>
              <button
                type="button"
                onClick={(event) => {
                  saveNative();
                  event.currentTarget.closest("details")?.removeAttribute("open");
                }}
              >
                Save as .dottery <kbd>{preferences.shortcuts.save}</kbd>
              </button>
              <button
                type="button"
                disabled={!sprite}
                onClick={(event) => {
                  openSheetImport();
                  event.currentTarget.closest("details")?.removeAttribute("open");
                }}
              >
                Import sprite sheet
              </button>
              {selectedReference ? (
                <button
                  type="button"
                  disabled={!referenceSheetImage || !editable}
                  onClick={(event) => {
                    if (!referenceSheetImage) return;
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    openSheetImport({
                      id: selectedReference.id,
                      name: selectedReference.name,
                      image: referenceSheetImage,
                      mime: selectedReference.sourceInfo.mime,
                    });
                  }}
                >
                  Import frames from reference
                </button>
              ) : null}
              <button
                type="button"
                disabled={!sprite || !editable || referenceBusy}
                onClick={(event) => {
                  referenceInput.current?.click();
                  event.currentTarget.closest("details")?.removeAttribute("open");
                }}
              >
                Add reference
              </button>
              {store.inbox ? (
                <button
                  type="button"
                  disabled={!sprite}
                  onClick={(event) => {
                    const menu = event.currentTarget.closest("details");
                    menu?.removeAttribute("open");
                    menu?.querySelector("summary")?.focus();
                    openFileDialog("inbox");
                  }}
                >
                  Inbox
                </button>
              ) : null}
            </div>
          </details>
          <EditActions
            key={sharedEditEpoch}
            enabled={!!cel}
            undo={editable && history.undoCount > 0}
            redo={editable && history.redoCount > 0}
            onUndo={() => navigateHistory(false)}
            onRedo={() => navigateHistory(true)}
            onAction={(action) => void editAction(action)}
            onTransform={(operation) => perform(() => editor.transform(operation))}
            onPreview={(operation) =>
              perform(() => {
                playback.pause();
                editor.previewTransform(operation);
              })
            }
            onCancel={() => {
              playback.pause();
              if (!editor.floating) tool?.cancel();
            }}
            internal={editor.hasClipboard}
            busy={clipboardBusy}
          />
          <button type="button" onClick={() => openFileDialog("settings")}>
            Settings
          </button>
          <button
            type="button"
            disabled
            className="future-menu"
            title="Sprite editing is not available in this view"
          >
            Sprite
          </button>
          <details className="menu-popover">
            <summary>View</summary>
            <div className="menu-content">
              <button type="button" onClick={() => canvasApi.current?.fit()} disabled={!sprite}>
                Fit canvas <kbd>{preferences.shortcuts.fit}</kbd>
              </button>
              <button
                type="button"
                onClick={() => canvasApi.current?.setZoom(1)}
                disabled={!sprite}
              >
                Actual size <kbd>{preferences.shortcuts.actualSize}</kbd>
              </button>
              <button type="button" onClick={() => setPixelGrid((value) => !value)}>
                Toggle pixel grid
              </button>
            </div>
          </details>
          <details className="menu-popover">
            <summary>Help</summary>
            <div className="menu-content shortcut-help">
              <button
                type="button"
                onClick={(event) => {
                  event.currentTarget.closest("details")?.removeAttribute("open");
                  switchMode(beginner.mode === "beginner" ? "pro" : "beginner");
                }}
              >
                Switch to {beginner.mode === "beginner" ? "Pro" : "Beginner"} mode
              </button>
              {replaceProject ? (
                <button
                  type="button"
                  onClick={(event) => {
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    setWelcomeOpen(true);
                  }}
                >
                  Welcome screen
                </button>
              ) : null}
              <button
                type="button"
                onClick={(event) => {
                  event.currentTarget.closest("details")?.removeAttribute("open");
                  startTour();
                }}
              >
                Take the tour
              </button>
              <button
                type="button"
                onClick={(event) => {
                  event.currentTarget.closest("details")?.removeAttribute("open");
                  openFileDialog("drawing-help");
                }}
              >
                Drawing help
              </button>
              <strong>Canvas navigation</strong>
              <p>Drag with the hand, hold Space and drag, or use the middle mouse button.</p>
              <p>Scroll to zoom. Use two fingers to pan or pinch to zoom.</p>
              <dl>
                <dt>{preferences.shortcuts.panLeft}</dt>
                <dd>Pan left</dd>
                <dt>{preferences.shortcuts.panRight}</dt>
                <dd>Pan right</dd>
                <dt>{preferences.shortcuts.panUp}</dt>
                <dd>Pan up</dd>
                <dt>{preferences.shortcuts.panDown}</dt>
                <dd>Pan down</dd>
                <dt>
                  {preferences.shortcuts.zoomIn} / {preferences.shortcuts.zoomOut}
                </dt>
                <dd>Zoom in / out</dd>
                <dt>{preferences.shortcuts.fit}</dt>
                <dd>Fit canvas</dd>
                <dt>{preferences.shortcuts.actualSize}</dt>
                <dd>Actual size</dd>
              </dl>
              <p>Keyboard shortcuts work when the canvas is focused.</p>
              <p>
                Select a drawing tool, then drag to preview and release to apply. Alt-click picks a
                color. Escape cancels.
              </p>
            </div>
          </details>
        </nav>
        {openingNative ? (
          <span className="view-only" role="status">
            Opening project…
          </span>
        ) : null}
        <span className="view-only" role="status" aria-label="Document connection">
          {document.status !== "ready"
            ? "Disconnected · reconnecting"
            : document.pending
              ? "Sending edit…"
              : document.mode === "daemon"
                ? "Shared document"
                : history.undoCount > 0
                  ? "Edited"
                  : "Local document"}
        </span>
        <button
          className="icon-button panel-toggle"
          type="button"
          ref={panelsButton}
          aria-label="View panels"
          aria-expanded={panelsOpen}
          aria-controls="view-inspector"
          onClick={() => setPanelsOpen((open) => !open)}
        >
          <Icon name="settings" />
        </button>
      </header>

      <div className="document-bar">
        <div className="document-tab">
          <span className="document-dot" aria-hidden="true" />
          <span>{sprite?.name ?? "No document"}</span>
        </div>
        <span className="document-meta">
          {sprite ? `${sprite.width} × ${sprite.height} px` : ""}
        </span>
        {project.sprites.length > 1 ? (
          <select
            aria-label="Active sprite"
            value={sprite?.id ?? ""}
            onChange={(event) => {
              playback.pause();
              setSelectedFrame(0);
              setTagName("");
              tool?.cancel();
              editor.select(null);
              actionVersion.current++;
              const next = project.sprites.find((item) => item.id === event.currentTarget.value);
              const layer = next?.layers.find((item) => item.type === "image") ?? next?.layers[0];
              setStampMode(layer?.type === "tilemap");
              setSelectionTool(null);
              setActiveTarget({
                spriteId: event.currentTarget.value,
                layerId: layer?.id ?? "",
                frameIndex: 0,
              });
            }}
          >
            {project.sprites.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        ) : null}
        {sprite && sprite.layers.length > 1 ? (
          <select
            aria-label="Active layer"
            value={activeLayer?.id ?? ""}
            onChange={(event) => {
              selectLayer(event.currentTarget.value);
            }}
          >
            {sprite.layers.map((layer) => (
              <option key={layer.id} value={layer.id}>
                {layer.name}
              </option>
            ))}
          </select>
        ) : null}
        <div className="canvas-actions">
          <button
            type="button"
            className="button compact"
            aria-label="Undo"
            data-tour-action="undo"
            title={history.undoLabel ? `Undo ${history.undoLabel}` : "Undo"}
            disabled={!editable || history.undoCount === 0}
            onClick={() => navigateHistory(false)}
          >
            ↶
          </button>
          <button
            type="button"
            className="button compact"
            aria-label="Redo"
            title={history.redoLabel ? `Redo ${history.redoLabel}` : "Redo"}
            disabled={!editable || history.redoCount === 0}
            onClick={() => navigateHistory(true)}
          >
            ↷
          </button>
          <button
            className="icon-button"
            type="button"
            aria-label="Zoom out"
            title="Zoom out (−)"
            disabled={!sprite}
            onClick={() => canvasApi.current?.zoomOut()}
          >
            <Icon name="minus" />
          </button>
          <label className="zoom-control">
            <span className="sr-only">Zoom</span>
            <select
              aria-label="Zoom"
              value={status.zoom}
              disabled={!sprite}
              onChange={(event) => canvasApi.current?.setZoom(Number(event.currentTarget.value))}
            >
              {zoomOptions.map((zoom) => (
                <option key={zoom} value={zoom}>
                  {zoom * 100}%
                </option>
              ))}
            </select>
          </label>
          <button
            className="icon-button"
            type="button"
            aria-label="Zoom in"
            title="Zoom in (+)"
            disabled={!sprite}
            onClick={() => canvasApi.current?.zoomIn()}
          >
            <Icon name="plus" />
          </button>
          <span className="control-divider" />
          <button
            className="button compact"
            type="button"
            aria-label="Fit canvas"
            title="Fit canvas (0)"
            disabled={!sprite}
            onClick={() => canvasApi.current?.fit()}
          >
            <Icon name="fit" />
            <span>Fit</span>
          </button>
        </div>
      </div>

      <aside
        className="tool-rail"
        aria-label="Tools"
        onClickCapture={() => setReferenceEditingId(null)}
      >
        {(
          [
            ["pan", "Pan"],
            ["pencil", "Pencil"],
            ["eraser", "Eraser"],
            ["line", "Line"],
            ["rectangle", "Rectangle"],
            ["ellipse", "Ellipse"],
            ["fill", "Fill"],
            ["picker", "Color picker"],
            ["gradient", "Gradient"],
          ] as const
        )
          .filter(([icon]) => !simple || (icon !== "gradient" && icon !== "pan"))
          .map(([icon, label]) => (
            <button
              key={label}
              className={`tool-button${!stampMode && !selectionTool && settings.name === icon ? " selected" : ""}`}
              type="button"
              aria-label={label}
              aria-describedby={beginner.mode === "beginner" ? `tool-hint-${icon}` : undefined}
              aria-pressed={!stampMode && !selectionTool && settings.name === icon}
              disabled={icon === "pan" ? !sprite : !cel}
              title={beginner.mode === "pro" ? label : undefined}
              onClick={() => {
                tool?.cancel();
                actionVersion.current++;
                setStampMode(false);
                setSelectionTool(null);
                setSettings((previous) => ({ ...previous, name: icon }));
              }}
            >
              <Icon name={icon} />
              {beginner.mode === "beginner" ? (
                <ToolHint
                  tool={icon}
                  id={`tool-hint-${icon}`}
                  reducedMotion={beginner.reducedMotion}
                />
              ) : null}
            </button>
          ))}
        {!simple ? (
          <button
            type="button"
            className={`tool-button${stampMode && activeMap ? " selected" : ""}`}
            aria-label="Tile stamp"
            aria-describedby={beginner.mode === "beginner" ? "tool-hint-tile-stamp" : undefined}
            aria-pressed={stampMode && !!activeMap}
            disabled={!activeMap}
            title={beginner.mode === "pro" ? "Tile stamp" : undefined}
            onClick={() => {
              tool?.cancel();
              setStampMode(true);
              setSelectionTool(null);
            }}
          >
            <Icon name="grid" />
            {beginner.mode === "beginner" ? (
              <ToolHint
                tool="tile-stamp"
                id="tool-hint-tile-stamp"
                reducedMotion={beginner.reducedMotion}
              />
            ) : null}
          </button>
        ) : null}
        <span className="tool-divider" />
        {(
          [
            ["select-rect", "Rectangle select", "selection"],
            ["select-ellipse", "Ellipse select", "ellipse"],
            ["lasso", "Lasso", "lasso"],
            ["wand", "Magic wand", "wand"],
            ["move", "Move", "move"],
            ["zoom", "Zoom tool", "zoom"],
          ] as const
        )
          .filter(([name]) => !simple || name === "select-rect" || name === "move")
          .map(([name, label, icon]) => (
            <button
              key={name}
              type="button"
              className={`tool-button${selectionTool === name ? " selected" : ""}`}
              aria-label={label}
              aria-describedby={beginner.mode === "beginner" ? `tool-hint-${name}` : undefined}
              aria-pressed={selectionTool === name}
              title={beginner.mode === "pro" ? label : undefined}
              disabled={!cel}
              onClick={() => chooseSelectionTool(name)}
            >
              <Icon name={icon} />
              {beginner.mode === "beginner" ? (
                <ToolHint
                  tool={name}
                  id={`tool-hint-${name}`}
                  reducedMotion={beginner.reducedMotion}
                />
              ) : null}
            </button>
          ))}
        <span className="rail-spacer" />
        {beginner.mode === "beginner" ? (
          <button
            type="button"
            className="beginner-more tool-button"
            aria-expanded={more}
            onClick={() => {
              if (more) simplifyTools();
              else setPanelsHidden(false);
              setMore(!more);
            }}
          >
            More
          </button>
        ) : null}
        {!simple ? (
          <button
            className="tool-button"
            type="button"
            aria-label="Toggle pixel grid"
            aria-describedby={beginner.mode === "beginner" ? "tool-hint-pixel-grid" : undefined}
            aria-pressed={pixelGrid}
            title={beginner.mode === "pro" ? "Toggle pixel grid" : undefined}
            onClick={() => setPixelGrid((value) => !value)}
          >
            <Icon name="grid" />
            {beginner.mode === "beginner" ? (
              <ToolHint
                tool="pixel-grid"
                id="tool-hint-pixel-grid"
                reducedMotion={beginner.reducedMotion}
              />
            ) : null}
          </button>
        ) : null}
      </aside>

      <main
        id="canvas-workspace"
        aria-label="Canvas workspace"
        className="canvas-workspace"
        tabIndex={-1}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          const file = event.dataTransfer.files[0];
          if (file) void importReference(file);
        }}
      >
        <CanvasView
          colors={canvasColors}
          reducedMotion={beginner.reducedMotion}
          ref={canvasApi}
          image={rendered.image}
          dirty={rendered.dirty}
          managedShortcuts
          displayImage={
            !playback.playing && referencePreview?.key === referencePreviewKey
              ? referencePreview.image
              : onionImage.image
          }
          watchImage={watch.image}
          watchCursor={watch.cursor}
          pixelGrid={pixelGrid}
          guide={guide}
          onStatus={onStatus}
          tool={playback.playing || editingOnCanvas || watchCanvasLocked.current ? null : tool}
          overlay={overlay}
          references={canvasReferences}
          selectedReferenceId={
            editingOnCanvas && !watchCanvasLocked.current ? selectedReferenceId : null
          }
          referenceCompare={
            canvasReferences.some(({ reference }) => reference.visible) ? referenceCompare : null
          }
          onReferenceTransform={(id, transform) => {
            if (!sprite || !editable || watchCanvasLocked.current || id !== referenceEditingId)
              return;
            perform(() =>
              panelCommand(
                {
                  type: "SetReferenceTransform",
                  params: { spriteId: sprite.id, referenceId: id, ...transform },
                },
                "Transform reference",
              ),
            );
          }}
          onReferencePick={(color) =>
            pick(
              sprite?.colorMode === "indexed" && palette
                ? (palette.colors[findNearestColor(palette, color)] ?? color)
                : color,
              false,
            )
          }
          {...(initialZoom === undefined ? {} : { initialZoom })}
        />
        <SideReferenceViewer
          references={spriteReferences ?? []}
          images={referenceImages}
          selectedId={selectedReferenceId}
          hidden={referencesHidden}
        />
        {!sprite || rendered.error || onionImage.error ? (
          <div
            className="canvas-empty"
            role={rendered.error || onionImage.error ? "alert" : undefined}
          >
            <strong>
              {rendered.error || onionImage.error ? "Could not render sprite" : "No sprite loaded"}
            </strong>
            <p>
              {rendered.error ??
                onionImage.error ??
                "A sprite will appear here when a document is loaded."}
            </p>
          </div>
        ) : null}
        {editError || document.error || preferenceError || recoveryError || referenceError ? (
          <div className="drawing-error" role="alert">
            <span>
              {editError ?? document.error ?? preferenceError ?? recoveryError ?? referenceError}
            </span>
            <button
              type="button"
              aria-label="Dismiss drawing error"
              onClick={() => {
                setEditError(null);
                setPreferenceError(null);
                setRecoveryError(null);
              }}
            >
              ×
            </button>
          </div>
        ) : null}
      </main>

      <aside
        id="view-inspector"
        aria-label="View settings"
        className={`view-inspector${panelsOpen ? " is-open" : ""}`}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setPanelsOpen(false);
            panelsButton.current?.focus();
          }
        }}
      >
        <div className="inspector-heading">
          <h2>Inspector</h2>
          <button
            className="panel-close"
            type="button"
            aria-label="Close panels"
            onClick={() => {
              setPanelsOpen(false);
              panelsButton.current?.focus();
            }}
          >
            ×
          </button>
        </div>
        <div className="dock-settings">
          <label className="select-field">
            Dock side
            <select
              aria-label="Dock side"
              value={dockSide}
              onChange={(event) => setDockSide(event.currentTarget.value)}
            >
              <option value="right">Right</option>
              <option value="left">Left</option>
            </select>
          </label>
          <label className="select-field">
            Width
            <input
              aria-label="Inspector width"
              type="range"
              min={256}
              max={480}
              step={1}
              value={inspectorWidth}
              onChange={(event) => setInspectorWidth(Number(event.currentTarget.value))}
            />
          </label>
        </div>
        <PanelDock
          simple={simple}
          panels={[
            {
              id: "watch",
              title: "Watch",
              content:
                document.watchSupported && store.setAiPaused ? (
                  <WatchPanel
                    preferences={watchPreferences}
                    onPreferences={updateWatchPreferences}
                    active={watch.active}
                    paused={watch.paused}
                    blocked={!editable}
                    aiPaused={document.aiPaused === true}
                    activity={watch.activity}
                    onPause={watch.togglePause}
                    onStep={watch.step}
                    onSkip={watch.skip}
                    onJump={jumpToWatch}
                    canReplay={(entry) => replayableMoment(entry) !== undefined}
                    layerName={(entry) => watchLayer(entry)?.name}
                    onTakeOver={() =>
                      perform(() => {
                        watch.skip();
                        store.setAiPaused?.(!document.aiPaused);
                      })
                    }
                  />
                ) : null,
            },
            {
              id: "tileset",
              title: "Tileset",
              content:
                sprite && palette ? (
                  <TilesetPanel
                    sprite={sprite}
                    palette={palette}
                    layerId={activeLayer?.id}
                    frameIndex={frameIndex}
                    revision={revision}
                    primary={plainRgba(settings.primary)}
                    selection={selectedTile}
                    onSelection={(ref) => {
                      toolRef.current?.cancel();
                      setTileSelection(ref);
                    }}
                    onCommand={panelCommand}
                    onLayer={selectLayer}
                    onStamp={() => {
                      playback.pause();
                      toolRef.current?.cancel();
                      setStampMode(true);
                      setSelectionTool(null);
                    }}
                    error={setEditError}
                  />
                ) : null,
            },
            {
              id: "tools",
              title: "Tools and view",
              content: (
                <>
                  <ToolControls
                    settings={settings}
                    onChange={(next) => {
                      tool?.cancel();
                      if (colorHex(next.primary) !== colorHex(settings.primary))
                        pick(next.primary, false);
                      if (colorHex(next.secondary) !== colorHex(settings.secondary))
                        pick(next.secondary, true);
                      setSettings(next);
                    }}
                    colors={palette?.colors ?? []}
                    indexed={sprite?.colorMode === "indexed"}
                  />
                  <SelectionControls
                    tolerance={tolerance}
                    contiguous={contiguous}
                    onWandChange={(next, connected) => {
                      tool?.cancel();
                      setTolerance(next);
                      setContiguous(connected);
                    }}
                    symmetry={symmetry}
                    onSymmetryChange={(next) => {
                      tool?.cancel();
                      actionVersion.current++;
                      setSymmetry(next);
                    }}
                    tile={tile}
                    onTileChange={(next) => {
                      tool?.cancel();
                      actionVersion.current++;
                      setTile(next);
                    }}
                    onDragAxis={() => chooseSelectionTool("axis")}
                    floating={editor.floating}
                    onCommit={() => perform(() => editor.commit())}
                    onCancel={() =>
                      perform(() => {
                        editor.cancel();
                        changed();
                      })
                    }
                    onNudge={(dx, dy) =>
                      perform(() => {
                        tool?.cancel();
                        editor.move(dx, dy, true);
                      })
                    }
                  />
                  <section className="panel-section">
                    <h3>Display</h3>
                    <label className="toggle-row">
                      <span>Pixel grid</span>
                      <input
                        type="checkbox"
                        checked={pixelGrid}
                        onChange={(event) => setPixelGrid(event.currentTarget.checked)}
                      />
                    </label>
                    <p className="field-hint">Visible from 600% zoom.</p>
                    <label className="toggle-row">
                      <span>Guide grid</span>
                      <input
                        type="checkbox"
                        checked={guide.enabled}
                        onChange={(event) => updateGuide("enabled", event.currentTarget.checked)}
                      />
                    </label>
                    <fieldset className="guide-fields" disabled={!guide.enabled}>
                      <legend className="sr-only">Guide grid geometry</legend>
                      <IntegerField
                        label="Width"
                        name="Guide spacing X"
                        value={guide.spacingX}
                        min={1}
                        max={2048}
                        onCommit={(value) => updateGuide("spacingX", value)}
                      />
                      <IntegerField
                        label="Height"
                        name="Guide spacing Y"
                        value={guide.spacingY}
                        min={1}
                        max={2048}
                        onCommit={(value) => updateGuide("spacingY", value)}
                      />
                      <IntegerField
                        label="Offset X"
                        name="Guide offset X"
                        value={guide.offsetX}
                        min={-1000000}
                        max={1000000}
                        onCommit={(value) => updateGuide("offsetX", value)}
                      />
                      <IntegerField
                        label="Offset Y"
                        name="Guide offset Y"
                        value={guide.offsetY}
                        min={-1000000}
                        max={1000000}
                        onCommit={(value) => updateGuide("offsetY", value)}
                      />
                    </fieldset>
                  </section>
                  <section className="panel-section">
                    <h3>Navigate</h3>
                    <fieldset className="pan-pad" aria-label="Pan controls" disabled={!sprite}>
                      <button
                        type="button"
                        aria-label="Pan up"
                        onClick={() => canvasApi.current?.panBy(0, -32)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label="Pan left"
                        onClick={() => canvasApi.current?.panBy(-32, 0)}
                      >
                        ←
                      </button>
                      <button
                        type="button"
                        aria-label="Center canvas"
                        onClick={() => canvasApi.current?.fit()}
                      >
                        <Icon name="fit" />
                      </button>
                      <button
                        type="button"
                        aria-label="Pan right"
                        onClick={() => canvasApi.current?.panBy(32, 0)}
                      >
                        →
                      </button>
                      <button
                        type="button"
                        aria-label="Pan down"
                        onClick={() => canvasApi.current?.panBy(0, 32)}
                      >
                        ↓
                      </button>
                    </fieldset>
                    <p className="field-hint">Space + drag to pan. Scroll to zoom.</p>
                  </section>
                  <section className="panel-section document-info">
                    <h3>Document</h3>
                    <dl>
                      <dt>Sprite</dt>
                      <dd>{sprite?.name ?? "None"}</dd>
                      <dt>Size</dt>
                      <dd>{sprite ? `${sprite.width} × ${sprite.height} px` : "—"}</dd>
                      <dt>Mode</dt>
                      <dd>{sprite?.colorMode === "indexed" ? "Indexed" : sprite ? "RGBA" : "—"}</dd>
                      <dt>Frame</dt>
                      <dd>{sprite ? frameIndex + 1 : "—"}</dd>
                    </dl>
                    {palette ? (
                      <>
                        <h4>Document colors</h4>
                        <ul className="document-colors" aria-label="Document colors">
                          {swatches.map(([key, color]) => (
                            <li key={key} title={key}>
                              <span
                                className="color-swatch"
                                aria-hidden="true"
                                style={{
                                  backgroundColor: `rgba(${color.r},${color.g},${color.b},${color.a / 255})`,
                                }}
                              />
                              <span className="sr-only">{key}</span>
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : null}
                  </section>
                </>
              ),
            },
            {
              id: "layers",
              title: "Layers",
              content:
                sprite && palette ? (
                  <LayersPanel
                    simple={simple}
                    sprite={sprite}
                    palette={palette}
                    activeId={activeLayer?.id ?? ""}
                    revision={revision}
                    watchLayerId={
                      document.watchHint?.kind === "layer" &&
                      document.watchHint.spriteId === sprite.id &&
                      document.watchHint.mode !== false &&
                      (document.watchHint.mode === true || watchPreferences.speed !== "instant")
                        ? document.watchHint.layerId
                        : undefined
                    }
                    frameIndex={frameIndex}
                    onSelect={selectLayer}
                    onCommand={panelCommand}
                    error={setEditError}
                  />
                ) : null,
            },
            {
              id: "color",
              title: "Color",
              content: palette ? (
                <ColorPanel
                  simple={simple}
                  primary={settings.primary}
                  secondary={settings.secondary}
                  recent={recent}
                  onColor={(color, secondary = false) => {
                    toolRef.current?.cancel();
                    pick(color, secondary);
                  }}
                  palette={palette}
                  onCommand={panelCommand}
                  error={setEditError}
                />
              ) : null,
            },
            {
              id: "references",
              title: "References",
              content: sprite ? (
                <ReferencesPanel
                  spriteId={sprite.id}
                  references={spriteReferences ?? []}
                  images={referenceImages}
                  selectedId={selectedReferenceId}
                  hidden={referencesHidden}
                  disabled={!editable}
                  busy={referenceBusy}
                  compare={referenceCompare}
                  onSelect={(id) => {
                    setReferenceId(id);
                    setReferenceEditingId(null);
                  }}
                  editingOnCanvas={!!editingOnCanvas}
                  onEditOnCanvas={() =>
                    setReferenceEditingId(editingOnCanvas ? null : selectedReferenceId)
                  }
                  onAdd={() => referenceInput.current?.click()}
                  onEdit={(command, label) => perform(() => panelCommand(command, label))}
                  onToggleHidden={() => setReferencesHidden((value) => !value)}
                  onCompare={setReferenceCompare}
                  onMakePalette={referencePalette}
                />
              ) : null,
            },
            {
              id: "reference-assist",
              title: "Reference assist",
              content: sprite ? (
                <ReferenceAssistPanel
                  project={project}
                  sprite={sprite}
                  reference={selectedReference}
                  sourceImage={
                    selectedReference
                      ? (referenceImages.get(selectedReference.assetId) ?? null)
                      : null
                  }
                  frameIndex={frameIndex}
                  art={referenceAssistArt}
                  disabled={!editable}
                  onPreview={previewReferenceStudy}
                  onCommand={(command, label) => perform(() => panelCommand(command, label))}
                  onGrid={(suggestion) => perform(() => createReferenceGrid(suggestion))}
                  onPalette={(colors) =>
                    perform(() => {
                      if (!palette || !editable) return;
                      const command = appendReferenceColors(
                        palette,
                        colors,
                        paletteHasIndexedUsers(project, palette.id),
                      );
                      if (command) panelCommand(command, "Add reference colors");
                    })
                  }
                />
              ) : null,
            },
            {
              id: "palette",
              title: "Palette",
              content:
                sprite && palette ? (
                  <PalettePanel
                    primary={settings.primary}
                    secondary={settings.secondary}
                    recent={recent}
                    onColor={(color, secondary = false) => {
                      toolRef.current?.cancel();
                      pick(color, secondary);
                    }}
                    palette={palette}
                    sprite={sprite}
                    project={project}
                    revision={revision + selectionRevision}
                    onCommand={panelCommand}
                    error={setEditError}
                  />
                ) : null,
            },
            {
              id: "properties",
              title: "Properties",
              content:
                sprite && palette ? (
                  <PropertiesPanel
                    key={sprite.id}
                    sprite={sprite}
                    palette={palette}
                    revision={revision}
                    onCommand={panelCommand}
                    error={setEditError}
                  />
                ) : null,
            },
            {
              id: "onion",
              title: "Onion skins",
              content: sprite ? (
                <OnionControls
                  sprite={sprite}
                  settings={onion}
                  onChange={(next) => {
                    toolRef.current?.cancel();
                    setOnion(next);
                  }}
                />
              ) : null,
            },
          ]}
        />
      </aside>

      {welcomeOpen ? (
        <Welcome onAction={welcomeAction} onClose={closeWelcome} onPro={() => switchMode("pro")} />
      ) : null}
      {wizard ? (
        <SpriteWizard kind={wizard} onCreate={createFromWizard} onClose={() => setWizard(null)} />
      ) : null}
      {fileDialog === "drawing-help" ? (
        <BeginnerHelp
          onClose={() => setFileDialog(null)}
          reducedMotion={beginner.reducedMotion}
          onReducedMotion={(reducedMotion) => updateBeginner({ ...beginner, reducedMotion })}
          textScale={beginner.textScale}
          onTextScale={(textScale) => updateBeginner({ ...beginner, textScale })}
        />
      ) : null}
      <BeginnerTour
        step={tour.step}
        complete={tour.complete}
        skip={tour.skip}
        back={tour.back}
        dismiss={tour.dismiss}
      />

      {fileDialog === "settings" ? (
        <SettingsDialog
          preferences={preferences}
          onSave={(next) => {
            savePreferences(next);
            setPreferences(next);
            setPreferenceError(null);
          }}
          onClose={() => setFileDialog(null)}
        />
      ) : null}
      {fileDialog === "inbox" && store.inbox && sprite ? (
        <InboxDialog
          inbox={store.inbox}
          spriteId={sprite.id}
          revision={revision}
          disabled={!editable}
          onAdopt={(reply) => {
            if (reply.referenceId && referenceSpriteId.current === reply.spriteId) {
              setReferenceId(reply.referenceId);
              setReferenceEditingId(null);
              setReferencesHidden(false);
              setPanelsHidden(false);
            }
            setFileDialog(null);
          }}
          onClose={() => setFileDialog(null)}
        />
      ) : null}
      {fileDialog === "export" && sprite ? (
        <ExportDialog
          project={project}
          spriteId={sprite.id}
          frameIndex={frameIndex}
          revision={revision}
          onPngDownload={() => tourSignal("export")}
          onClose={() => setFileDialog(null)}
        />
      ) : null}
      {fileDialog === "sheet-maker" && sprite ? (
        <SheetMaker
          project={project}
          spriteId={sprite.id}
          revision={revision}
          onClose={() => setFileDialog(null)}
        />
      ) : null}
      {fileDialog === "new" && palette ? (
        <NewSpriteDialog
          preferences={preferences}
          onCreate={(options) => {
            const result = newSpriteAction(project, palette.id, options);
            commit(result.command, "New sprite");
            editor.select(null);
            setActiveTarget(result.target);
            setSelectedFrame(0);
            setStampMode(false);
            setSelectionTool(null);
          }}
          onClose={() => setFileDialog(null)}
        />
      ) : null}

      {importOpen && sprite ? (
        <SpriteSheetImport
          project={project}
          spriteId={sprite.id}
          layerId={activeLayer?.type === "image" ? activeLayer.id : undefined}
          revision={revision}
          {...(referenceSheet === undefined ? {} : { reference: referenceSheet })}
          onCommand={panelCommand}
          onActivate={(target) => {
            setActiveTarget(target);
            setSelectedFrame(target.frameIndex);
            setStampMode(false);
            setSelectionTool(null);
          }}
          onClose={() => {
            setReferenceSheet(undefined);
            setImportOpen(false);
          }}
        />
      ) : null}

      <section className="timeline-area" aria-label="Timeline">
        <div className="timeline-heading">
          <h2>Timeline</h2>
          <span>
            Frame <b data-testid="active-frame">{frameIndex + 1}</b> / {sprite?.frames.length ?? 0}
          </span>
          <label className="timeline-height-control">
            Height{" "}
            <input
              aria-label="Timeline height"
              type="range"
              min={112}
              max={440}
              step={8}
              value={timelineHeight}
              onChange={(event) => setTimelineHeight(Number(event.currentTarget.value))}
            />
          </label>
          <AnimationPreview image={rendered.image} />
        </div>
        {sprite && palette ? (
          <FrameHelper
            sprite={sprite}
            palette={palette}
            layerId={activeLayer?.id}
            revision={revision}
            disabled={!editable}
            onCommand={panelCommand}
          />
        ) : null}
        {sprite ? (
          <Timeline
            sprite={sprite}
            simple={simple}
            frameIndex={frameIndex}
            layerId={activeLayer?.id ?? ""}
            revision={revision}
            onSelect={selectCell}
            onCommand={panelCommand}
            error={setEditError}
            playing={playback.playing}
            onPause={playback.pause}
            onTogglePlay={() => {
              toolRef.current?.cancel();
              editor.select(null);
              playback.toggle();
            }}
            loop={loop}
            onLoop={setLoop}
            speed={speed}
            onSpeed={setSpeed}
            tagName={tagName}
            onTag={setTagName}
          />
        ) : (
          <div className="timeline-empty" />
        )}
      </section>
      <footer className="status-bar" role="status" aria-label="Pixel status" aria-live="off">
        <span className="coordinate-status">
          x <b data-testid="pixel-x">{status.x ?? "—"}</b>
          <span>
            y <b data-testid="pixel-y">{status.y ?? "—"}</b>
          </span>
        </span>
        <span className="pixel-color">
          <i
            aria-hidden="true"
            style={{
              backgroundColor: status.color
                ? `rgba(${status.color.r},${status.color.g},${status.color.b},${status.color.a / 255})`
                : "transparent",
            }}
          />
          <span data-testid="pixel-color">{hex ?? "No pixel"}</span>
        </span>
        <span className="status-spacer" />
        {document.mode === "daemon" && (
          <span className="sync-status" aria-live="polite" data-testid="sync-status">
            {document.origin?.startsWith("ai:")
              ? `AI edited · ${document.origin.slice(3)}`
              : "Shared"}{" "}
            · revision {revision}
          </span>
        )}
        <span className="physical-scale">{status.pixelScale} screen px / sprite px</span>
        <span className="status-zoom">{status.zoom * 100}%</span>
      </footer>
    </div>
  );
}
