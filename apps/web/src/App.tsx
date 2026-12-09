import {
  type CanvasPin,
  createProject,
  type EditorAction,
  extractReferencePalette,
  generateId,
  type Layer,
  type Project,
  type ReferenceAsset,
  type RGBA,
  type referenceGridSuggestion,
} from "@dottery/core";
import type { CelTarget, CommandData } from "@dottery/core/commands";
import { type RasterImage, renderFrames } from "@dottery/core/formats";
import { findNearestColor } from "@dottery/core/palette";
import {
  createSelection,
  deserializeSelection,
  invertSelection,
  type SelectionMask,
  serializeSelection,
} from "@dottery/core/selection";
import type { TileMode } from "@dottery/core/symmetry";
import type { TileRef } from "@dottery/core/tilemap";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { actionAttributes, actionButton, runAction, shortcutIntents } from "./actions/registry.js";
import { AnimationPreview } from "./animation/AnimationPreview.js";
import { FrameHelper } from "./animation/FrameHelper.js";
import { OnionControls } from "./animation/OnionControls.js";
import { renderOnion } from "./animation/onion.js";
import { Timeline } from "./animation/Timeline.js";
import type { OnionSettings, PlaybackOptions, TimelineSpeed } from "./animation/types.js";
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
import { BriefPanel } from "./brief/BriefPanel.js";
import { type CanvasStatus, CanvasView, type CanvasViewHandle } from "./canvas/CanvasView.js";
import { type DirtyRect, EditorCompositor } from "./canvas/composite.js";
import { PinDialog } from "./canvas/PinDialog.js";
import { ProposalReview } from "./canvas/ProposalReview.js";
import { createPinTool } from "./canvas/pins.js";
import { type ProposalPreviewMode, readProposalImages } from "./canvas/proposal-preview.js";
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
import { AiReviewControls } from "./panels/AiReviewPanel.js";
import { ColorPanel, PalettePanel } from "./panels/ColorPalettePanels.js";
import { paletteHasIndexedUsers, plainRgba, recentColors } from "./panels/color-palette.js";
import { LayersPanel } from "./panels/LayersPanel.js";
import { isCelLayer } from "./panels/layers.js";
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
import { type EditAction, EditActions, editActionIds } from "./selection/EditActions.js";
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
import "./canvas/review.css";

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
type EditorTool = Extract<EditorAction, { type: "tool" }>["tool"];
type EditorToolOptions = Extract<EditorAction, { type: "tool_options" }>["options"];
type EditorInput = { action: EditorAction; documentRevision?: number };
type TimelinePreferences = Pick<PlaybackOptions, "loop" | "tagName"> & { speed: TimelineSpeed };
type PinEditor = { spriteId: string } & (
  | { kind: "add"; frame: number; revision: number; region: DirtyRect }
  | { kind: "manage"; selectedId: string | null }
);
type ReferenceSheetSource = {
  id: string;
  name: string;
  image: RasterImage;
  mime: ReferenceAsset["mime"];
};
const GUIDE: GuideGrid = { enabled: false, spacingX: 8, spacingY: 8, offsetX: 0, offsetY: 0 };
const noReview = () => null;
const subscribeNoReview = () => () => {};
const noPins: readonly CanvasPin[] = [];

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
  const reviewView = useSyncExternalStore(
    store.aiReview?.subscribe ?? subscribeNoReview,
    store.aiReview?.getState ?? noReview,
    noReview,
  );
  const { project, revision, history, lastPatch } = document;
  const remoteActions = useRef<{ store: DocumentStore; queue: EditorInput[] }>({
    store,
    queue: [],
  });
  const [controlRevision, setControlRevision] = useState(0);
  useEffect(() => {
    if (remoteActions.current.store !== store) remoteActions.current = { store, queue: [] };
    return store.subscribeEditor?.((action, documentRevision) => {
      remoteActions.current.queue.push(
        action.type === "selection"
          ? { action, documentRevision: documentRevision ?? store.getState().revision }
          : { action },
      );
      setControlRevision((index) => index + 1);
    });
  }, [store]);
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
  const documentReady = document.status === "ready" && !document.pending;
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
    getPersistedProject: store.getPersistedProject,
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
  const [pinMode, setPinMode] = useState(false);
  const [pinEditor, setPinEditor] = useState<PinEditor | null>(null);
  const [proposalComparison, setProposalComparison] = useState<{
    id: string;
    mode: ProposalPreviewMode;
  } | null>(null);
  const [timelinePreferences, setTimelinePreferences] = useState<TimelinePreferences>({
    loop: true,
    speed: 1,
    tagName: "",
  });
  const { loop, speed, tagName } = timelinePreferences;
  const pendingTimelinePreferences = useRef(timelinePreferences);
  pendingTimelinePreferences.current = timelinePreferences;
  const [timelineHeight, setTimelineHeight] = useState(250);
  const pausePlayback = useRef<() => void>(() => {});
  const requestedPlayback = useRef<
    | (TimelinePreferences & {
        spriteId: string;
        frameIndex: number;
      })
    | null
  >(null);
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
  const currentProposal = reviewView?.review?.proposal;
  const proposal = currentProposal?.decision === "pending" ? currentProposal : null;
  const proposalTarget = proposal && project.sprites.find(({ id }) => id === proposal.spriteId);
  const proposalCurrentFrame =
    !!proposal && proposal.spriteId === sprite?.id && proposal.frame === frameIndex;
  const proposalAtRevision = proposal?.baseRevision === revision && document.status === "ready";
  const reviewingFrame = proposalCurrentFrame && proposalAtRevision;
  const editBlocked = useRef(false);
  editBlocked.current = reviewingFrame;
  const editable = documentReady && !reviewingFrame;
  const mode =
    proposalComparison && proposalComparison.id === proposal?.id
      ? proposalComparison.mode
      : "ghost";
  const previewBefore = reviewingFrame ? (proposal?.before ?? null) : null;
  const previewAfter = reviewingFrame ? (proposal?.after ?? null) : null;
  const spriteWidth = sprite?.width ?? 0;
  const spriteHeight = sprite?.height ?? 0;
  const proposalImages = useMemo(
    () =>
      readProposalImages({ before: previewBefore, after: previewAfter }, spriteWidth, spriteHeight),
    [previewBefore, previewAfter, spriteWidth, spriteHeight],
  );
  const pinGuide = sprite?.layers.find(({ pins }) => pins !== undefined);
  const pins = pinGuide?.pins ?? noPins;
  const pinLayers = sprite?.layers;
  const framePins = useMemo(() => {
    void revision;
    let guideLayer = pinGuide;
    while (guideLayer) {
      if (!guideLayer.visible) return noPins;
      const parentId = guideLayer.parentId;
      guideLayer = parentId ? pinLayers?.find(({ id }) => id === parentId) : undefined;
    }
    return pins.length ? pins.filter(({ frame }) => frame === frameIndex) : noPins;
  }, [pinGuide, pinLayers, pins, frameIndex, revision]);
  const activePinEditor =
    pinEditor?.spriteId === sprite?.id &&
    (pinEditor?.kind === "manage" ||
      (pinEditor?.kind === "add" &&
        pinEditor.frame === frameIndex &&
        pinEditor.revision === revision &&
        editable))
      ? pinEditor
      : null;
  useEffect(() => {
    if (pinEditor && !activePinEditor) setPinEditor(null);
  }, [pinEditor, activePinEditor]);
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
    : (sprite?.layers.find(isCelLayer) ?? sprite?.layers.find(({ pins }) => pins === undefined));
  const viewCursor = useRef({ spriteId: sprite?.id, frameIndex, layer: activeLayer });
  viewCursor.current = { spriteId: sprite?.id, frameIndex, layer: activeLayer };
  const spriteId = sprite?.id;
  const openPinDraft = useCallback(
    (region: DirtyRect) => {
      const current = store.getState();
      if (
        !spriteId ||
        viewCursor.current.spriteId !== spriteId ||
        viewCursor.current.frameIndex !== frameIndex ||
        current.status !== "ready" ||
        current.pending ||
        current.revision !== revision ||
        watchCanvasLocked.current ||
        editBlocked.current
      )
        return;
      pausePlayback.current();
      setPinEditor({ kind: "add", spriteId, frame: frameIndex, revision, region });
    },
    [store, spriteId, frameIndex, revision],
  );
  const pinTool = useMemo(
    () =>
      pinMode && editable && spriteId
        ? createPinTool(spriteWidth, spriteHeight, (region) => {
            const pin =
              region.width === 1 &&
              region.height === 1 &&
              framePins.find(({ x, y }) => x === region.x && y === region.y);
            if (pin) setPinEditor({ kind: "manage", spriteId, selectedId: pin.id });
            else openPinDraft(region);
          })
        : null,
    [pinMode, editable, spriteId, spriteWidth, spriteHeight, framePins, openPinDraft],
  );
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
    if (tagName && !sprite?.tags.some((tag) => tag.name === tagName))
      setTimelinePreferences((previous) => ({ ...previous, tagName: "" }));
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
  const cel = isCelLayer(activeLayer)
    ? sprite?.cels.find((item) => item.frameIndex === frameIndex && item.layerId === activeLayer.id)
    : undefined;
  targetRef.current =
    sprite && isCelLayer(activeLayer)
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
    (command: CommandData, label: string, expectedRevision?: number) => {
      if (editBlocked.current)
        throw new Error("Accept or reject the proposal before editing this frame.");
      pausePlayback.current();
      skipWatch.current();
      const before = store.getState().revision;
      runAction(command.type, () => store.execute(command, label, expectedRevision));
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
  const mcpSelection = useRef<{ owner: typeof editor; mask: SelectionMask } | null>(null);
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
  pausePlayback.current = () => {
    requestedPlayback.current = null;
    playback.pause();
  };
  const pick = useCallback(
    (color: RGBA, secondary: boolean) => {
      const owned = plainRgba(color);
      setSettings((previous) => ({ ...previous, [secondary ? "secondary" : "primary"]: owned }));
      setRecent((previous) => recentColors([owned, ...previous]));
      tourSignal("color");
    },
    [tourSignal],
  );
  function updateTimelinePreferences(change: Partial<TimelinePreferences>) {
    const before = pendingTimelinePreferences.current;
    const next = { ...before, ...change };
    if (
      next.loop !== before.loop ||
      next.speed !== before.speed ||
      next.tagName !== before.tagName
    ) {
      pausePlayback.current();
      pendingTimelinePreferences.current = next;
      setTimelinePreferences(next);
    }
  }
  function activateCell(target: CelTarget, layer?: Layer) {
    pausePlayback.current();
    toolRef.current?.cancel();
    editor.select(null);
    actionVersion.current++;
    if (target.spriteId !== viewCursor.current.spriteId) updateTimelinePreferences({ tagName: "" });
    viewCursor.current = { spriteId: target.spriteId, frameIndex: target.frameIndex, layer };
    targetRef.current = isCelLayer(layer) ? target : null;
    setStampMode(layer?.type === "tilemap");
    setSelectionTool(null);
    setSelectedFrame(target.frameIndex);
    setActiveTarget(target);
  }
  const selectCell = (layerId: string, index: number) => {
    if (sprite) {
      const layer = sprite.layers.find(({ id }) => id === layerId);
      runAction("active_target", () =>
        activateCell({ spriteId: sprite.id, layerId, frameIndex: index }, layer),
      );
    }
  };
  const selectLayer = (layerId: string) => selectCell(layerId, frameIndex);
  const panelCommand = (command: CommandData, label: string, expectedRevision?: number) => {
    toolRef.current?.cancel();
    editor.select(null);
    commit(command, label, expectedRevision);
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
  const canvasTool = pinMode ? pinTool : tool;
  toolRef.current = canvasTool;
  useLayoutEffect(() => {
    if (store.getState().mode !== "daemon") return;
    let previous = store.getState();
    return store.subscribe(() => {
      const next = store.getState();
      const replaced = next.project !== previous.project;
      const advanced = next.revision !== previous.revision;
      const disconnected = next.status !== "ready";
      if (replaced || advanced || next.error !== previous.error || disconnected) {
        pausePlayback.current();
        toolRef.current?.cancel();
        editor.cancel();
        if (replaced || disconnected) {
          remoteActions.current.queue = remoteActions.current.queue.filter(
            ({ action }) => action.type !== "selection",
          );
        }
        if (
          replaced ||
          disconnected ||
          (advanced && next.lastPatch?.changes.some(({ kind }) => kind === "value"))
        ) {
          const tracked = mcpSelection.current;
          mcpSelection.current = null;
          if (tracked?.owner === editor) {
            const current = targetRef.current ? editor.selection : null;
            const { mask } = tracked;
            // Cancelling a floating preview may restore an owned copy of the same remote mask.
            if (
              !targetRef.current ||
              (current &&
                current.width === mask.width &&
                current.height === mask.height &&
                current.data.every((byte, index) => byte === mask.data[index]))
            )
              editor.select(null);
          }
        }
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
      pins: framePins,
      pinDraft:
        pinTool?.region ?? (activePinEditor?.kind === "add" ? activePinEditor.region : null),
    };
  }, [editor, symmetry, selectionRevision, framePins, pinTool, activePinEditor]);
  const chooseSelectionTool = useCallback(
    (name: SelectionToolName | "axis" | "zoom" | null) => {
      setPinMode(false);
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
      if (editBlocked.current) return;
      pausePlayback.current();
      skipWatch.current();
      canvasApi.current?.cancelReferenceGesture();
      setReferenceEditingId(null);
      tool?.cancel();
      editor.cancel();
      try {
        const before = store.getState().revision;
        runAction(redo ? "redo" : "undo", () => (redo ? store.redo() : store.undo()));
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
  const skipWatchPreview = watch.skip;
  useEffect(() => {
    if (!reviewingFrame) return;
    pausePlayback.current();
    skipWatchPreview();
  }, [reviewingFrame, skipWatchPreview]);
  const followX = watch.cursor?.x;
  const followY = watch.cursor?.y;
  useEffect(() => {
    if (
      !reviewingFrame &&
      watchPreferences.follow &&
      followX !== undefined &&
      followY !== undefined
    )
      canvasApi.current?.followPixel(followX, followY);
  }, [watchPreferences.follow, followX, followY, reviewingFrame]);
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
    runAction("grid", () => setGuide((previous) => ({ ...previous, [key]: value })));
  const perform = useCallback((operation: () => void) => {
    try {
      setEditError(null);
      operation();
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "Could not edit the selection");
    }
  }, []);
  const editAction = useCallback(
    (action: EditAction) =>
      runAction(editActionIds[action], async () => {
        if ((watchCanvasLocked.current || editBlocked.current) && action !== "copy") return;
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
      }),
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
  const saveNative = useCallback(async () => {
    pausePlayback.current();
    toolRef.current?.cancel();
    editor.cancel();
    actionVersion.current++;
    try {
      const archive = store.exportNative ? await store.exportNative() : undefined;
      const persisted = store.getPersistedProject ? store.getPersistedProject() : project;
      if (!persisted) throw new Error("The project is closed.");
      downloadNativeProject(persisted, archive);
      setEditError(null);
    } catch (cause) {
      setEditError(cause instanceof Error ? cause.message : "Could not save project.");
    }
  }, [project, editor, store]);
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

  function chooseEditorTool(name: EditorTool) {
    const current = viewCursor.current;
    const viewedSprite = project.sprites.find(({ id }) => id === current.spriteId);
    if (
      name === "tile-stamp" &&
      !viewedSprite?.tilemaps?.some(({ layerId }) => layerId === current.layer?.id)
    )
      return;
    if (
      name !== "pan" &&
      name !== "move" &&
      name !== "zoom" &&
      name !== "tile-stamp" &&
      !viewedSprite?.cels.some(
        ({ layerId, frameIndex }) =>
          layerId === current.layer?.id && frameIndex === current.frameIndex,
      )
    )
      return;
    canvasApi.current?.cancelReferenceGesture();
    setReferenceEditingId(null);
    setPinMode(false);
    setStampMode(name === "tile-stamp");
    if (
      name === "select-rect" ||
      name === "select-ellipse" ||
      name === "lasso" ||
      name === "wand" ||
      name === "move" ||
      name === "zoom"
    ) {
      chooseSelectionTool(name);
      return;
    }
    toolRef.current?.cancel();
    actionVersion.current++;
    setSelectionTool(null);
    if (name !== "tile-stamp") setSettings((previous) => ({ ...previous, name }));
  }

  function applyToolOptions(options: EditorToolOptions, remote: boolean) {
    const { primary, secondary, tolerance, contiguous, symmetry, tileMode, ...brush } = options;
    if (remote && (primary || secondary)) {
      const current = project.sprites.find(({ id }) => id === viewCursor.current.spriteId);
      const currentPalette = project.palettes.find(({ id }) => id === current?.paletteId);
      if (
        current?.colorMode === "indexed" &&
        [primary, secondary].some(
          (color) =>
            color && !currentPalette?.colors.some((entry) => colorHex(entry) === colorHex(color)),
        )
      )
        throw new Error("Choose an exact color from the indexed sprite's palette.");
    }
    toolRef.current?.cancel();
    actionVersion.current++;
    if (tolerance !== undefined) setTolerance(tolerance);
    if (contiguous !== undefined) setContiguous(contiguous);
    if (symmetry !== undefined) setSymmetry(symmetry);
    if (tileMode !== undefined) setTile(tileMode);
    if (primary || secondary || Object.keys(brush).length) {
      setSettings((previous) => ({
        ...previous,
        ...brush,
        ...(primary === undefined ? {} : { primary: plainRgba(primary) }),
        ...(secondary === undefined ? {} : { secondary: plainRgba(secondary) }),
      }));
    }
    const primaryChanged = primary && colorHex(primary) !== colorHex(settings.primary);
    const secondaryChanged = secondary && colorHex(secondary) !== colorHex(settings.secondary);
    if (!remote && (primaryChanged || secondaryChanged)) {
      setRecent((previous) =>
        recentColors([
          ...(secondaryChanged ? [plainRgba(secondary)] : []),
          ...(primaryChanged ? [plainRgba(primary)] : []),
          ...previous,
        ]),
      );
      tourSignal("color");
    }
  }

  function activateSprite(next: NonNullable<typeof sprite>, index: number) {
    const layer =
      next.layers.find(isCelLayer) ?? next.layers.find(({ pins }) => pins === undefined);
    activateCell({ spriteId: next.id, layerId: layer?.id ?? "", frameIndex: index }, layer);
  }

  function scrubFrame(index: number) {
    pausePlayback.current();
    toolRef.current?.cancel();
    editor.select(null);
    actionVersion.current++;
    setSelectedFrame(index);
    viewCursor.current.frameIndex = index;
    if (targetRef.current) targetRef.current = { ...targetRef.current, frameIndex: index };
  }

  function togglePlayback() {
    requestedPlayback.current = null;
    toolRef.current?.cancel();
    editor.select(null);
    playback.toggle();
  }

  function applyEditorAction(action: EditorAction, remote = false): void {
    runAction(action.type, () => {
      switch (action.type) {
        case "tool":
          chooseEditorTool(action.tool);
          return;
        case "tool_options":
          applyToolOptions(action.options, remote);
          return;
        case "zoom":
          canvasApi.current?.setZoom(action.zoom);
          return;
        case "fit":
          canvasApi.current?.fit();
          return;
        case "pan":
          canvasApi.current?.panBy(action.dx, action.dy);
          return;
        case "grid": {
          const { visible, guide } = action;
          if (visible !== undefined) setPixelGrid(visible);
          if (guide !== undefined) setGuide(guide);
          return;
        }
        case "references":
          setReferencesHidden(!action.visible);
          return;
        case "onion": {
          const { type: _, excludedLayerIds, ...onionOptions } = action;
          if (
            remote &&
            excludedLayerIds?.some(
              (id) => !project.sprites.some((item) => item.layers.some((layer) => layer.id === id)),
            )
          )
            throw new Error("An excluded onion layer no longer exists.");
          toolRef.current?.cancel();
          setOnion((previous) => ({
            ...previous,
            ...onionOptions,
            ...(excludedLayerIds === undefined ? {} : { excludedLayers: [...excludedLayerIds] }),
          }));
          return;
        }
        case "settings": {
          const { theme, reducedMotion, textScale } = action;
          if (theme !== undefined) setPreferences((previous) => ({ ...previous, theme }));
          if (remote) {
            setBeginner((previous) => ({
              ...previous,
              reducedMotion: reducedMotion ?? previous.reducedMotion,
              textScale: textScale ?? previous.textScale,
            }));
          } else {
            updateBeginner({
              ...beginner,
              reducedMotion: reducedMotion ?? beginner.reducedMotion,
              textScale: textScale ?? beginner.textScale,
            });
          }
          return;
        }
        case "active_target": {
          const { target } = action;
          const next = project.sprites.find(({ id }) => id === target.spriteId);
          const layer = next?.layers.find(({ id }) => id === target.layerId);
          if (!layer || !next?.frames[target.frameIndex])
            throw new Error("The requested sprite, layer or frame no longer exists.");
          // An empty slot is an exact timeline target; creating its cel is a separate command.
          activateCell(target, layer);
          return;
        }
        case "timeline_options": {
          const next = project.sprites.find(({ id }) => id === action.spriteId);
          if (!next) throw new Error("The requested timeline sprite no longer exists.");
          if (remote && action.tagName && !next.tags.some(({ name }) => name === action.tagName))
            throw new Error("The requested timeline tag no longer exists.");
          if (next.id !== viewCursor.current.spriteId) activateSprite(next, 0);
          updateTimelinePreferences({
            ...(action.loop === undefined ? {} : { loop: action.loop }),
            ...(action.speed === undefined ? {} : { speed: action.speed }),
            ...(action.tagName === undefined ? {} : { tagName: action.tagName }),
          });
          return;
        }
        case "timeline": {
          const current = viewCursor.current;
          const next = project.sprites.find(({ id }) => id === action.spriteId);
          const sameSprite = next?.id === current.spriteId;
          const index = action.frameIndex ?? (sameSprite ? current.frameIndex : 0);
          if (!next?.frames[index])
            throw new Error("The requested timeline sprite or frame no longer exists.");
          if (action.operation === "pause") {
            if (sameSprite) pausePlayback.current();
            return;
          }
          if (!sameSprite) activateSprite(next, index);
          else if (action.operation === "scrub" || action.frameIndex !== undefined)
            scrubFrame(index);
          else {
            toolRef.current?.cancel();
            editor.select(null);
          }
          if (action.operation === "play") {
            const tag = next.tags.find(
              ({ name }) => name === pendingTimelinePreferences.current.tagName,
            );
            const playbackTag =
              tag && (action.frameIndex === undefined || (index >= tag.from && index <= tag.to))
                ? tag.name
                : "";
            updateTimelinePreferences({ tagName: playbackTag });
            requestedPlayback.current = {
              ...pendingTimelinePreferences.current,
              spriteId: next.id,
              frameIndex: index,
            };
          }
          return;
        }
        case "selection": {
          const { target } = action;
          const next = project.sprites.find(({ id }) => id === target.spriteId);
          const layer = next?.layers.find(({ id }) => id === target.layerId);
          if (!next?.frames[target.frameIndex] || layer?.type !== "image")
            throw new Error(
              "The requested selection sprite, image layer or frame no longer exists.",
            );
          const mask = action.mask === null ? null : deserializeSelection(action.mask);
          if (mask && (mask.width !== next.width || mask.height !== next.height))
            throw new Error("Selection dimensions must match the requested sprite.");
          const differentSprite = next.id !== viewCursor.current.spriteId;
          const differentCell =
            differentSprite ||
            layer.id !== viewCursor.current.layer?.id ||
            target.frameIndex !== viewCursor.current.frameIndex;
          skipWatch.current();
          pausePlayback.current();
          toolRef.current?.cancel();
          if (differentCell) activateCell(target, layer);
          else setActiveTarget(target);
          editor.select(mask);
          const applied = editor.selection;
          mcpSelection.current = remote && applied ? { owner: editor, mask: applied } : null;
        }
      }
    });
  }

  const applyRemoteActions = useEffectEvent((committedSpriteId: string | undefined) => {
    const current = store.getState();
    if (current.project !== project || current.revision !== revision || current.status !== "ready")
      return;
    const queue = remoteActions.current.queue;
    for (let input = queue[0]; input; input = queue[0]) {
      const { action, documentRevision } = input;
      // HTTP hydration can lead the socket's artwork patch; keep action order until it arrives.
      if (documentRevision !== undefined && documentRevision > revision) return;
      queue.shift();
      if (documentRevision !== undefined && documentRevision < revision) continue;
      try {
        applyEditorAction(action, true);
      } catch (cause) {
        setEditError(cause instanceof Error ? cause.message : "Could not apply an editor action.");
      }
      // Navigation after a sprite switch needs the new canvas dimensions.
      if (viewCursor.current.spriteId !== committedSpriteId) break;
    }
  });
  useEffect(() => {
    void [controlRevision, revision];
    if (document.status === "ready") applyRemoteActions(sprite?.id);
  }, [controlRevision, revision, document.status, sprite?.id]);

  const playRequestedFrame = useEffectEvent(() => {
    const requested = requestedPlayback.current;
    if (
      !requested ||
      requested.spriteId !== sprite?.id ||
      requested.frameIndex !== frameIndex ||
      requested.tagName !== tagName ||
      requested.loop !== loop ||
      requested.speed !== speed
    )
      return;
    requestedPlayback.current = null;
    playback.play();
  });
  useEffect(() => {
    // Run after the playback hook reconciles a new sprite/frame or tag.
    void [controlRevision, frameIndex, sprite?.id, tagName, loop, speed];
    playRequestedFrame();
  }, [controlRevision, frameIndex, sprite?.id, tagName, loop, speed]);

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
      (document.origin === null && !protectInitialProject) ||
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
  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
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
      event.target instanceof HTMLCanvasElement && event.target.dataset.testid === "sprite-canvas";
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
    runAction(shortcutIntents[action], () => {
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
          void saveNative();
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
          if (spriteReferences?.length)
            applyEditorAction({ type: "references", visible: referencesHidden });
          break;
        case "actualSize":
          applyEditorAction({ type: "zoom", zoom: 1 });
          break;
        case "fit":
          applyEditorAction({ type: "fit" });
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
          applyEditorAction({
            type: "pan",
            dx: action === "panLeft" ? -32 : action === "panRight" ? 32 : 0,
            dy: action === "panUp" ? -32 : action === "panDown" ? 32 : 0,
          });
          break;
        case "previousFrame":
        case "nextFrame":
          if (sprite)
            applyEditorAction({
              type: "timeline",
              operation: "scrub",
              spriteId: sprite.id,
              frameIndex: Math.max(
                0,
                Math.min(
                  sprite.frames.length - 1,
                  frameIndex + (action === "previousFrame" ? -1 : 1),
                ),
              ),
            });
          break;
        case "play":
          togglePlayback();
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
        case "select":
          applyEditorAction({ type: "tool", tool: "select-rect" });
          break;
        case "ellipseSelect":
          applyEditorAction({ type: "tool", tool: "select-ellipse" });
          break;
        case "zoomTool":
          applyEditorAction({ type: "tool", tool: "zoom" });
          break;
        case "tileStamp":
          applyEditorAction({ type: "tool", tool: "tile-stamp" });
          break;
        case "shapes":
          applyEditorAction({
            type: "tool",
            tool: settings.name === "rectangle" ? "ellipse" : "rectangle",
          });
          break;
        case "move":
        case "pan":
        case "pencil":
        case "eraser":
        case "fill":
        case "picker":
        case "line":
        case "gradient":
        case "lasso":
        case "wand":
          applyEditorAction({ type: "tool", tool: action });
          break;
        default: {
          setReferenceEditingId(null);
          toolRef.current?.cancel();
          actionVersion.current++;
          const color = palette?.colors[Number(action.slice(7)) - 1];
          if (color) pick(color, false);
        }
      }
    });
  });
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => handleShortcut(event);
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  const editingOnCanvas =
    !referencesHidden &&
    !pinMode &&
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
        if (watchCanvasLocked.current || reviewingFrame) return;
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
        {...actionAttributes("openProject")}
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
        {...actionAttributes("addReference")}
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
      <a className="skip-link" href="#canvas-workspace" {...actionAttributes("canvasFocus")}>
        Skip to canvas
      </a>
      <header className="menu-bar">
        <div className="brand">
          <img
            className="brand-mark"
            src={`${import.meta.env.BASE_URL}logo.svg`}
            alt=""
            width={16}
            height={16}
          />
          <h1>Dottery</h1>
        </div>
        <nav aria-label="Application menu" className="application-menu">
          <details className="menu-popover">
            <summary {...actionAttributes("menu")} data-tour-action="export">
              File
            </summary>
            <div className="menu-content">
              <button
                type="button"
                disabled={!palette}
                {...actionButton("AddSprite", (event) => {
                  openFileDialog("new");
                  event.currentTarget.closest("details")?.removeAttribute("open");
                })}
              >
                New sprite
              </button>
              {replaceProject ? (
                <button
                  type="button"
                  disabled={!editable}
                  {...actionButton("animationQuickStart", (event) => {
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    welcomeAction("animation");
                  })}
                >
                  New animation
                </button>
              ) : null}
              {replaceProject ? (
                <button
                  type="button"
                  disabled={!editable || openingNative}
                  {...actionButton("openProject", (event) => {
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    pickNativeProject();
                  })}
                >
                  Open project
                </button>
              ) : null}
              <button
                type="button"
                disabled={!sprite}
                {...actionButton("export", (event) => {
                  openFileDialog("export");
                  event.currentTarget.closest("details")?.removeAttribute("open");
                })}
              >
                Export artwork <kbd>{preferences.shortcuts.export}</kbd>
              </button>
              <button
                type="button"
                disabled={!sprite}
                {...actionButton("sheetExport", (event) => {
                  event.currentTarget.closest("details")?.removeAttribute("open");
                  openFileDialog("sheet-maker");
                })}
              >
                Sprite Sheet Maker
              </button>
              <button
                type="button"
                {...actionButton("saveProject", (event) => {
                  void saveNative();
                  event.currentTarget.closest("details")?.removeAttribute("open");
                })}
              >
                Save as .dottery <kbd>{preferences.shortcuts.save}</kbd>
              </button>
              <button
                type="button"
                disabled={!sprite}
                {...actionButton("ImportSpriteSheet", (event) => {
                  openSheetImport();
                  event.currentTarget.closest("details")?.removeAttribute("open");
                })}
              >
                Import sprite sheet
              </button>
              {selectedReference ? (
                <button
                  type="button"
                  disabled={!referenceSheetImage || !editable}
                  {...actionButton("referenceFrames", (event) => {
                    if (!referenceSheetImage) return;
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    openSheetImport({
                      id: selectedReference.id,
                      name: selectedReference.name,
                      image: referenceSheetImage,
                      mime: selectedReference.sourceInfo.mime,
                    });
                  })}
                >
                  Import frames from reference
                </button>
              ) : null}
              <button
                type="button"
                disabled={!sprite || !editable || referenceBusy}
                {...actionButton("addReference", (event) => {
                  referenceInput.current?.click();
                  event.currentTarget.closest("details")?.removeAttribute("open");
                })}
              >
                Add reference
              </button>
              {store.inbox ? (
                <button
                  type="button"
                  disabled={!sprite}
                  {...actionButton("inbox", (event) => {
                    const menu = event.currentTarget.closest("details");
                    menu?.removeAttribute("open");
                    menu?.querySelector("summary")?.focus();
                    openFileDialog("inbox");
                  })}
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
          <button
            type="button"
            {...actionButton("settingsDialog", () => openFileDialog("settings"))}
          >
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
            <summary {...actionAttributes("menu")}>View</summary>
            <div className="menu-content">
              <button
                type="button"
                {...actionButton("fit", () => applyEditorAction({ type: "fit" }))}
                disabled={!sprite}
              >
                Fit canvas <kbd>{preferences.shortcuts.fit}</kbd>
              </button>
              <button
                type="button"
                {...actionButton("zoom", () => applyEditorAction({ type: "zoom", zoom: 1 }))}
                disabled={!sprite}
              >
                Actual size <kbd>{preferences.shortcuts.actualSize}</kbd>
              </button>
              <button
                type="button"
                {...actionButton("grid", () =>
                  applyEditorAction({ type: "grid", visible: !pixelGrid }),
                )}
              >
                Toggle pixel grid
              </button>
            </div>
          </details>
          <details className="menu-popover">
            <summary {...actionAttributes("menu")}>Help</summary>
            <div className="menu-content shortcut-help">
              <button
                type="button"
                {...actionButton("mode", (event) => {
                  event.currentTarget.closest("details")?.removeAttribute("open");
                  switchMode(beginner.mode === "beginner" ? "pro" : "beginner");
                })}
              >
                Switch to {beginner.mode === "beginner" ? "Pro" : "Beginner"} mode
              </button>
              {replaceProject ? (
                <button
                  type="button"
                  {...actionButton("welcome", (event) => {
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    setWelcomeOpen(true);
                  })}
                >
                  Welcome screen
                </button>
              ) : null}
              <button
                type="button"
                {...actionButton("tour", (event) => {
                  event.currentTarget.closest("details")?.removeAttribute("open");
                  startTour();
                })}
              >
                Take the tour
              </button>
              <button
                type="button"
                {...actionButton("tour", (event) => {
                  event.currentTarget.closest("details")?.removeAttribute("open");
                  openFileDialog("drawing-help");
                })}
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
          {...actionButton("panels", () => setPanelsOpen((open) => !open))}
        >
          <Icon name="settings" />
        </button>
        {store.aiReview && reviewView ? (
          <AiReviewControls
            key={project.id}
            connection={store.aiReview}
            view={reviewView}
            sprite={sprite}
            sprites={project.sprites}
            editable={documentReady}
            replay={
              store.audit
                ? {
                    connection: store.audit,
                    connected: document.status === "ready",
                    documentRevision: document.revision,
                    frame: frameIndex,
                    preferReducedMotion: beginner.reducedMotion,
                    onOpen: () => pausePlayback.current(),
                  }
                : undefined
            }
            onStop={watch.skip}
            onViewVariant={(spriteId) =>
              applyEditorAction({ type: "timeline", operation: "scrub", spriteId, frameIndex: 0 })
            }
          />
        ) : null}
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
            {...actionAttributes("timeline")}
            aria-label="Active sprite"
            value={sprite?.id ?? ""}
            onChange={(event) => {
              const next = project.sprites.find((item) => item.id === event.currentTarget.value);
              if (next)
                applyEditorAction({
                  type: "timeline",
                  operation: "scrub",
                  spriteId: next.id,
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
            {...actionAttributes("active_target")}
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
            {...actionButton("undo", () => navigateHistory(false))}
          >
            ↶
          </button>
          <button
            type="button"
            className="button compact"
            aria-label="Redo"
            title={history.redoLabel ? `Redo ${history.redoLabel}` : "Redo"}
            disabled={!editable || history.redoCount === 0}
            {...actionButton("redo", () => navigateHistory(true))}
          >
            ↷
          </button>
          <button
            className="icon-button"
            type="button"
            aria-label="Zoom out"
            title="Zoom out (−)"
            disabled={!sprite}
            {...actionButton("zoom", () => canvasApi.current?.zoomOut())}
          >
            <Icon name="minus" />
          </button>
          <label className="zoom-control">
            <span className="sr-only">Zoom</span>
            <select
              {...actionAttributes("zoom")}
              aria-label="Zoom"
              value={status.zoom}
              disabled={!sprite}
              onChange={(event) =>
                applyEditorAction({ type: "zoom", zoom: Number(event.currentTarget.value) })
              }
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
            {...actionButton("zoom", () => canvasApi.current?.zoomIn())}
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
            {...actionButton("fit", () => applyEditorAction({ type: "fit" }))}
          >
            <Icon name="fit" />
            <span>Fit</span>
          </button>
        </div>
      </div>

      <aside className="tool-rail" aria-label="Tools">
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
              className={`tool-button${!pinMode && !stampMode && !selectionTool && settings.name === icon ? " selected" : ""}`}
              type="button"
              aria-label={label}
              aria-describedby={beginner.mode === "beginner" ? `tool-hint-${icon}` : undefined}
              aria-pressed={!pinMode && !stampMode && !selectionTool && settings.name === icon}
              disabled={icon === "pan" ? !sprite : !cel}
              title={beginner.mode === "pro" ? label : undefined}
              {...actionButton("tool", () => applyEditorAction({ type: "tool", tool: icon }))}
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
            className={`tool-button${!pinMode && stampMode && activeMap ? " selected" : ""}`}
            aria-label="Tile stamp"
            aria-describedby={beginner.mode === "beginner" ? "tool-hint-tile-stamp" : undefined}
            aria-pressed={!pinMode && stampMode && !!activeMap}
            disabled={!activeMap}
            title={beginner.mode === "pro" ? "Tile stamp" : undefined}
            {...actionButton("tool", () => applyEditorAction({ type: "tool", tool: "tile-stamp" }))}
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
              className={`tool-button${!pinMode && selectionTool === name ? " selected" : ""}`}
              aria-label={label}
              aria-describedby={beginner.mode === "beginner" ? `tool-hint-${name}` : undefined}
              aria-pressed={!pinMode && selectionTool === name}
              title={beginner.mode === "pro" ? label : undefined}
              disabled={!cel}
              {...actionButton("tool", () => applyEditorAction({ type: "tool", tool: name }))}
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
        <button
          type="button"
          className={`tool-button${pinMode ? " selected" : ""}`}
          aria-label="Pin tool"
          aria-pressed={pinMode}
          title="Pin tool"
          disabled={!sprite || !editable}
          {...actionButton("canvasPinView", () => {
            pausePlayback.current();
            skipWatch.current();
            canvasApi.current?.cancelReferenceGesture();
            setReferenceEditingId(null);
            canvasTool?.cancel();
            setPinMode((previous) => !previous);
          })}
        >
          <Icon name="pin" />
        </button>
        <span className="rail-spacer" />
        {beginner.mode === "beginner" ? (
          <button
            type="button"
            className="beginner-more tool-button"
            aria-expanded={more}
            {...actionButton("mode", () => {
              if (more) simplifyTools();
              else setPanelsHidden(false);
              setMore(!more);
            })}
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
            {...actionButton("grid", () =>
              applyEditorAction({ type: "grid", visible: !pixelGrid }),
            )}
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
            reviewingFrame
              ? (proposalImages?.[mode] ?? null)
              : !playback.playing && referencePreview?.key === referencePreviewKey
                ? referencePreview.image
                : onionImage.image
          }
          watchImage={reviewingFrame ? null : watch.image}
          watchCursor={reviewingFrame ? null : watch.cursor}
          pixelGrid={pixelGrid}
          guide={guide}
          onStatus={onStatus}
          tool={
            reviewingFrame || playback.playing || editingOnCanvas || watchCanvasLocked.current
              ? null
              : canvasTool
          }
          overlay={reviewingFrame ? undefined : overlay}
          references={reviewingFrame ? undefined : canvasReferences}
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
          hidden={referencesHidden || reviewingFrame}
        />
        {pinMode && sprite && !proposal ? (
          <section className="canvas-pin-tools" aria-label="Canvas pin controls">
            <p>Click a pixel or drag a region. Click a marked corner to review a pin.</p>
            <button
              type="button"
              disabled={!editable}
              {...actionButton("canvasPinView", () =>
                openPinDraft({ x: 0, y: 0, width: 1, height: 1 }),
              )}
            >
              Enter coordinates
            </button>
            <button
              type="button"
              {...actionButton("canvasPinView", () =>
                setPinEditor({ kind: "manage", spriteId: sprite.id, selectedId: null }),
              )}
            >
              Manage pins{pins.length ? ` (${pins.length})` : ""}
            </button>
          </section>
        ) : null}
        {proposal && reviewView && store.aiReview ? (
          <ProposalReview
            proposal={proposal}
            target={
              proposalTarget
                ? `${proposalTarget.name} · Frame ${proposal.frame + 1}`
                : "Proposal target unavailable."
            }
            preview={proposalImages !== null && rendered.image !== null}
            mode={mode}
            activeFrame={proposalCurrentFrame}
            disabled={
              !documentReady ||
              !proposalAtRevision ||
              !reviewView.connected ||
              reviewView.pending ||
              reviewView.stopping ||
              reviewView.readError !== null
            }
            pending={reviewView.pending}
            error={reviewView.proposalError ?? reviewView.readError}
            onView={
              proposalTarget?.frames[proposal.frame]
                ? () =>
                    applyEditorAction({
                      type: "timeline",
                      operation: "scrub",
                      spriteId: proposal.spriteId,
                      frameIndex: proposal.frame,
                    })
                : null
            }
            onMode={(next) => setProposalComparison({ id: proposal.id, mode: next })}
            onDecide={(accept) =>
              void store.aiReview?.send({ type: "decide", id: proposal.id, accept })
            }
          />
        ) : null}
        {sprite && activePinEditor?.kind === "add" ? (
          <PinDialog
            key="add-pin"
            draft={{
              region: activePinEditor.region,
              frame: activePinEditor.frame,
              width: sprite.width,
              height: sprite.height,
            }}
            disabled={!editable}
            onClose={() => setPinEditor(null)}
            onAdd={(pin) => {
              if (
                viewCursor.current.spriteId !== sprite.id ||
                viewCursor.current.frameIndex !== activePinEditor.frame
              )
                throw new Error("The sprite changed. Select the pin's region again.");
              panelCommand(
                {
                  type: "AddCanvasPin",
                  params: {
                    spriteId: sprite.id,
                    guideId: pinGuide?.id ?? generateId(),
                    pin: {
                      ...pin,
                      id: generateId(),
                      frame: activePinEditor.frame,
                      resolved: false,
                    },
                  },
                },
                "Add canvas pin",
                activePinEditor.revision,
              );
              setPinEditor(null);
            }}
          />
        ) : sprite && activePinEditor?.kind === "manage" ? (
          <PinDialog
            key="manage-pins"
            pins={pins}
            selectedId={activePinEditor.selectedId}
            disabled={!editable}
            error={editError ?? document.error}
            onClose={() => setPinEditor(null)}
            onResolve={(pinId) =>
              perform(() =>
                panelCommand(
                  { type: "ResolveCanvasPin", params: { spriteId: sprite.id, pinId } },
                  "Resolve canvas pin",
                  revision,
                ),
              )
            }
            onClear={() =>
              perform(() =>
                panelCommand(
                  { type: "ClearCanvasPins", params: { spriteId: sprite.id } },
                  "Clear canvas pins",
                  revision,
                ),
              )
            }
          />
        ) : null}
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
              {...actionButton("dismissError", () => {
                setEditError(null);
                setPreferenceError(null);
                setRecoveryError(null);
              })}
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
            {...actionButton("panels", () => {
              setPanelsOpen(false);
              panelsButton.current?.focus();
            })}
          >
            ×
          </button>
        </div>
        <div className="dock-settings">
          <label className="select-field">
            Dock side
            <select
              {...actionAttributes("panels")}
              aria-label="Dock side"
              value={dockSide}
              onChange={(event) =>
                runAction("panels", () => setDockSide(event.currentTarget.value))
              }
            >
              <option value="right">Right</option>
              <option value="left">Left</option>
            </select>
          </label>
          <label className="select-field">
            Width
            <input
              {...actionAttributes("panels")}
              aria-label="Inspector width"
              type="range"
              min={256}
              max={480}
              step={1}
              value={inspectorWidth}
              onChange={(event) =>
                runAction("panels", () => setInspectorWidth(Number(event.currentTarget.value)))
              }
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
                      runAction("tileView", () => {
                        toolRef.current?.cancel();
                        setTileSelection(ref);
                      });
                    }}
                    onCommand={panelCommand}
                    onLayer={selectLayer}
                    onStamp={() => {
                      pausePlayback.current();
                      applyEditorAction({ type: "tool", tool: "tile-stamp" });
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
                    onChange={(options) => applyEditorAction({ type: "tool_options", options })}
                    colors={palette?.colors ?? []}
                    indexed={sprite?.colorMode === "indexed"}
                  />
                  <SelectionControls
                    tolerance={tolerance}
                    contiguous={contiguous}
                    onWandChange={(tolerance, contiguous) =>
                      applyEditorAction({
                        type: "tool_options",
                        options: { tolerance, contiguous },
                      })
                    }
                    symmetry={symmetry}
                    onSymmetryChange={(symmetry) =>
                      applyEditorAction({ type: "tool_options", options: { symmetry } })
                    }
                    tile={tile}
                    onTileChange={(tileMode) =>
                      applyEditorAction({ type: "tool_options", options: { tileMode } })
                    }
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
                        {...actionAttributes("grid")}
                        type="checkbox"
                        checked={pixelGrid}
                        onChange={(event) =>
                          applyEditorAction({ type: "grid", visible: event.currentTarget.checked })
                        }
                      />
                    </label>
                    <p className="field-hint">Visible from 600% zoom.</p>
                    <label className="toggle-row">
                      <span>Guide grid</span>
                      <input
                        {...actionAttributes("grid")}
                        type="checkbox"
                        checked={guide.enabled}
                        onChange={(event) => updateGuide("enabled", event.currentTarget.checked)}
                      />
                    </label>
                    <fieldset className="guide-fields" disabled={!guide.enabled}>
                      <legend className="sr-only">Guide grid geometry</legend>
                      <IntegerField
                        action="grid"
                        label="Width"
                        name="Guide spacing X"
                        value={guide.spacingX}
                        min={1}
                        max={2048}
                        onCommit={(value) => updateGuide("spacingX", value)}
                      />
                      <IntegerField
                        action="grid"
                        label="Height"
                        name="Guide spacing Y"
                        value={guide.spacingY}
                        min={1}
                        max={2048}
                        onCommit={(value) => updateGuide("spacingY", value)}
                      />
                      <IntegerField
                        action="grid"
                        label="Offset X"
                        name="Guide offset X"
                        value={guide.offsetX}
                        min={-1000000}
                        max={1000000}
                        onCommit={(value) => updateGuide("offsetX", value)}
                      />
                      <IntegerField
                        action="grid"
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
                        {...actionButton("pan", () =>
                          applyEditorAction({ type: "pan", dx: 0, dy: -32 }),
                        )}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label="Pan left"
                        {...actionButton("pan", () =>
                          applyEditorAction({ type: "pan", dx: -32, dy: 0 }),
                        )}
                      >
                        ←
                      </button>
                      <button
                        type="button"
                        aria-label="Center canvas"
                        {...actionButton("fit", () => applyEditorAction({ type: "fit" }))}
                      >
                        <Icon name="fit" />
                      </button>
                      <button
                        type="button"
                        aria-label="Pan right"
                        {...actionButton("pan", () =>
                          applyEditorAction({ type: "pan", dx: 32, dy: 0 }),
                        )}
                      >
                        →
                      </button>
                      <button
                        type="button"
                        aria-label="Pan down"
                        {...actionButton("pan", () =>
                          applyEditorAction({ type: "pan", dx: 0, dy: 32 }),
                        )}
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
                  onColor={(color, secondary = false) =>
                    applyEditorAction({
                      type: "tool_options",
                      options: secondary ? { secondary: color } : { primary: color },
                    })
                  }
                  palette={palette}
                  onCommand={panelCommand}
                  error={setEditError}
                />
              ) : null,
            },
            {
              id: "brief",
              title: "Brief",
              keepMounted: true,
              content: (
                <BriefPanel
                  key={project.id}
                  document={document}
                  getDocument={store.getState}
                  onCommand={panelCommand}
                />
              ),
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
                  onToggleHidden={() =>
                    applyEditorAction({ type: "references", visible: referencesHidden })
                  }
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
                    onColor={(color, secondary = false) =>
                      applyEditorAction({
                        type: "tool_options",
                        options: secondary ? { secondary: color } : { primary: color },
                      })
                    }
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
                  onChange={({ excludedLayers, ...next }) =>
                    applyEditorAction({ type: "onion", ...next, excludedLayerIds: excludedLayers })
                  }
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
          onReducedMotion={(reducedMotion) =>
            applyEditorAction({ type: "settings", reducedMotion })
          }
          textScale={beginner.textScale}
          onTextScale={(textScale) => applyEditorAction({ type: "settings", textScale })}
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
              {...actionAttributes("timelineView")}
              type="range"
              min={112}
              max={440}
              step={8}
              value={timelineHeight}
              onChange={(event) =>
                runAction("timelineView", () =>
                  setTimelineHeight(Number(event.currentTarget.value)),
                )
              }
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
            onPause={() => pausePlayback.current()}
            onTogglePlay={togglePlayback}
            loop={loop}
            onLoop={(loop) =>
              applyEditorAction({ type: "timeline_options", spriteId: sprite.id, loop })
            }
            speed={speed}
            onSpeed={(speed) =>
              applyEditorAction({ type: "timeline_options", spriteId: sprite.id, speed })
            }
            tagName={tagName}
            onTag={(tagName) =>
              applyEditorAction({ type: "timeline_options", spriteId: sprite.id, tagName })
            }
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
