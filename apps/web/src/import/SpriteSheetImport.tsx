import { frameSchema, type Project, type ReferenceAsset } from "@dottery/core";
import type { CelTarget, CommandData } from "@dottery/core/commands";
import type { RasterImage, SliceOptions } from "@dottery/core/formats";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { actionAttributes, actionButton } from "../actions/registry.js";
import { SheetPreview } from "./SheetPreview.js";
import {
  captureImportTarget,
  frameImportError,
  importSheetAction,
  isImportTargetCurrent,
  parseSliceOptions,
  prepareSlices,
  readPngFile,
} from "./sheet.js";
import "./import.css";

export type SpriteSheetImportProps = {
  project: Project;
  spriteId: string;
  layerId: string | undefined;
  revision: number;
  reference?: { name: string; image: RasterImage; id?: string; mime?: ReferenceAsset["mime"] };
  onCommand: (command: CommandData, label: string) => void;
  onActivate: (target: CelTarget) => void;
  onClose: () => void;
};

type SheetSource = NonNullable<SpriteSheetImportProps["reference"]> & { fromReference?: true };
type FrameDraft = { sliceIndex: number; duration: string | null };
const DEFAULT_DURATION_MS = 100;

function parseDuration(value: string): number | null {
  const duration = frameSchema.shape.durationMs.safeParse(Number(value));
  return duration.success ? duration.data : null;
}

export function SpriteSheetImport(props: SpriteSheetImportProps) {
  const { project, spriteId, layerId, revision, reference, onCommand, onActivate, onClose } = props;
  const ref = useRef<HTMLDialogElement>(null),
    fileInput = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const capturedOpener = useRef(false),
    mounted = useRef(false),
    cancelled = useRef(false);
  const request = useRef(0),
    submitting = useRef(false);
  const latest = useRef(props);
  latest.current = props;
  const [captured] = useState(() => captureImportTarget({ project, spriteId, layerId, revision }));
  const current = isImportTargetCurrent(captured, props);
  const [source, setSource] = useState<SheetSource | null>(() =>
    reference ? { ...reference, fromReference: true } : null,
  );
  const image = source?.image ?? null;
  const [mode, setMode] = useState<SliceOptions["mode"]>("grid");
  const [fields, setFields] = useState<Record<string, string>>({
    cellWidth: image ? String(Math.min(captured.sprite?.width ?? 16, image.width)) : "16",
    cellHeight: image ? String(Math.min(captured.sprite?.height ?? 16, image.height)) : "16",
    margin: "0",
    spacing: "0",
    rows: "1",
    columns: "1",
    connectivity: "4",
  });
  const [destination, setDestination] = useState<"frames" | "sprites">("frames");
  const [duration, setDuration] = useState(String(DEFAULT_DURATION_MS));
  const [editedFrames, setEditedFrames] = useState<FrameDraft[] | null>(null);
  const [selectedSlice, setSelectedSlice] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId(),
    hintId = useId(),
    durationErrorId = useId();
  const frameError = frameImportError(project, spriteId, layerId);
  const preview = useMemo(() => {
    if (!image) return { slices: [], slicing: null, width: 0, height: 0, error: null };
    try {
      const slicing = parseSliceOptions(mode, fields);
      const slices = prepareSlices(image, slicing).map(({ x, y, width, height }) => ({
        x,
        y,
        width,
        height,
      }));
      return {
        slices,
        slicing,
        width: Math.max(...slices.map((slice) => slice.width)),
        height: Math.max(...slices.map((slice) => slice.height)),
        error: null,
      };
    } catch (cause) {
      return {
        slices: [],
        slicing: null,
        width: 0,
        height: 0,
        error: cause instanceof Error ? cause.message : "Invalid slice settings.",
      };
    }
  }, [image, mode, fields]);
  const durationMs = parseDuration(duration);
  const frames = useMemo(
    () => editedFrames ?? preview.slices.map((_, sliceIndex) => ({ sliceIndex, duration: null })),
    [editedFrames, preview.slices],
  );
  const timedFrames = useMemo(
    () =>
      frames.map((frame) => ({
        sliceIndex: frame.sliceIndex,
        durationMs: frame.duration === null ? durationMs : parseDuration(frame.duration),
      })),
    [frames, durationMs],
  );
  const invalidDurations =
    durationMs === null || timedFrames.some((frame) => frame.durationMs === null);
  const selectedIndex = frames.findIndex((frame) => frame.sliceIndex === selectedSlice);
  const selectedFrame = frames[selectedIndex];
  const frameCanvas =
    destination === "frames" && captured.sprite
      ? {
          width: Math.max(captured.sprite.width, preview.width),
          height: Math.max(captured.sprite.height, preview.height),
        }
      : null;
  const limitError =
    destination === "sprites" && preview.slices.length > 1023
      ? "Import at most 1023 separate sprites at once."
      : destination === "frames" &&
          preview.slices.length + (captured.sprite?.frames.length ?? 0) > 4096
        ? "Import would exceed 4096 frames."
        : null;
  const valid =
    current &&
    image !== null &&
    preview.slicing !== null &&
    !invalidDurations &&
    !loading &&
    !limitError &&
    (destination !== "frames" || !frameError);

  function close() {
    cancelled.current = true;
    request.current++;
    onClose();
  }

  function resetFrameEdits() {
    setEditedFrames(null);
    setSelectedSlice(0);
    setError(null);
  }

  function moveSelectedFrame(delta: number) {
    const nextIndex = selectedIndex + delta;
    const neighbor = frames[nextIndex];
    if (!selectedFrame || !neighbor) return;
    const next = [...frames];
    next[selectedIndex] = neighbor;
    next[nextIndex] = selectedFrame;
    setEditedFrames(next);
    setError(null);
  }

  useEffect(() => {
    mounted.current = true;
    if (!capturedOpener.current) {
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      capturedOpener.current = true;
    }
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    fileInput.current?.focus();
    return () => {
      mounted.current = false;
      request.current++;
      dialog?.close();
      const details = opener.current?.closest("details");
      (details?.querySelector("summary") ?? opener.current)?.focus();
    };
  }, []);

  useEffect(() => {
    if (current || cancelled.current) return;
    cancelled.current = true;
    request.current++;
    latest.current.onClose();
  }, [current]);

  async function pick(file: File | undefined) {
    const sequence = ++request.current;
    setSource(null);
    resetFrameEdits();
    if (!file) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const isCurrent = () =>
      mounted.current &&
      !cancelled.current &&
      sequence === request.current &&
      isImportTargetCurrent(captured, latest.current);
    try {
      const decoded = await readPngFile(file, isCurrent);
      if (!decoded || !isCurrent()) return;
      setSource({ image: decoded, name: file.name });
      setFields((old) => ({
        ...old,
        cellWidth: String(Math.min(captured.sprite?.width ?? 16, decoded.width)),
        cellHeight: String(Math.min(captured.sprite?.height ?? 16, decoded.height)),
      }));
    } catch (cause) {
      if (isCurrent())
        setError(
          cause instanceof Error ? cause.message : "Could not read the PNG. Choose another file.",
        );
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }

  const numericField = (name: string, label: string, min = 1) => (
    <label key={name}>
      {label}
      <input
        type="number"
        required
        disabled={loading}
        step={1}
        min={min}
        max={16384}
        value={fields[name] ?? ""}
        onChange={(event) => {
          const value = event.currentTarget.value;
          setFields((old) => ({ ...old, [name]: value }));
          resetFrameEdits();
        }}
      />
    </label>
  );

  return (
    <dialog
      ref={ref}
      className="sheet-import"
      aria-labelledby={titleId}
      aria-describedby={hintId}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (
            !valid ||
            !source ||
            !preview.slicing ||
            durationMs === null ||
            submitting.current ||
            cancelled.current ||
            !isImportTargetCurrent(captured, latest.current)
          )
            return;
          submitting.current = true;
          try {
            const action = importSheetAction({
              project,
              spriteId,
              layerId,
              revision,
              image: source.image,
              slicing: preview.slicing,
              destination,
              durationMs,
              name: source.name,
              referenceId: source.mime === "image/png" ? source.id : undefined,
              frames: editedFrames?.map(({ sliceIndex, duration }) =>
                duration === null ? { sliceIndex } : { sliceIndex, durationMs: Number(duration) },
              ),
              requireUndo: source.fromReference === true || editedFrames !== null,
            });
            onCommand(action.command, action.label);
            onActivate(action.activate);
            close();
          } catch (cause) {
            submitting.current = false;
            setError(cause instanceof Error ? cause.message : "Could not import this sheet.");
          }
        }}
      >
        <h2 id={titleId}>Import sprite sheet</h2>
        <p id={hintId} className="sheet-hint">
          Slice a PNG into appended frames or separate sprites. Existing frames stay in place.
        </p>
        <div className="sheet-settings">
          {error ? (
            <p role="alert" className="sheet-error">
              {error}
            </p>
          ) : null}
          <label>
            PNG file
            <input
              ref={fileInput}
              type="file"
              accept="image/png,.png"
              onChange={(event) => {
                void pick(event.currentTarget.files?.[0]);
              }}
            />
          </label>
          {source?.fromReference ? <p className="sheet-hint">Reference: {source.name}</p> : null}
          <div className="sheet-fields">
            <label>
              Slice mode
              <select
                value={mode}
                onChange={(event) => {
                  setMode(event.currentTarget.value as SliceOptions["mode"]);
                  resetFrameEdits();
                }}
              >
                <option value="grid">Cell dimensions</option>
                <option value="rows-cols">Rows / columns</option>
                <option value="auto">Auto-detect alpha</option>
              </select>
            </label>
            <label>
              Import as
              <select
                value={destination}
                onChange={(event) => {
                  setDestination(event.currentTarget.value as "frames" | "sprites");
                  setError(null);
                }}
              >
                <option value="frames">Frames (append)</option>
                <option value="sprites">Separate sprites</option>
              </select>
            </label>
            {mode === "grid" ? (
              <>
                {numericField("cellWidth", "Cell width")}
                {numericField("cellHeight", "Cell height")}
                {numericField("margin", "Margin", 0)}
                {numericField("spacing", "Spacing", 0)}
              </>
            ) : mode === "rows-cols" ? (
              <>
                {numericField("rows", "Rows")}
                {numericField("columns", "Columns")}
              </>
            ) : (
              <label>
                Connectivity
                <select
                  value={fields.connectivity}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setFields((old) => ({ ...old, connectivity: value }));
                    resetFrameEdits();
                  }}
                >
                  <option value="4">4 neighbors</option>
                  <option value="8">8 neighbors</option>
                </select>
              </label>
            )}
            <label>
              Duration (ms)
              <input
                type="number"
                required
                min={1}
                step={1}
                value={duration}
                aria-invalid={durationMs === null}
                aria-describedby={durationMs === null ? durationErrorId : undefined}
                onChange={(event) => {
                  setDuration(event.currentTarget.value);
                  setError(null);
                }}
              />
            </label>
          </div>
          {destination === "frames" && frameError ? (
            <p className="sheet-hint">{frameError}</p>
          ) : null}
          {destination === "frames" && captured.sprite?.colorMode === "indexed" ? (
            <p className="sheet-hint">
              Preview shows source colors. Imported frames use this sprite’s palette.
            </p>
          ) : null}
          {destination === "sprites" ? (
            <p className="sheet-hint">
              Each slice becomes an RGBA sprite using this sprite’s shared palette.
            </p>
          ) : null}
          {selectedFrame ? (
            <fieldset className="sheet-frame-settings">
              <legend>Frame order and timing</legend>
              <div className="sheet-fields">
                <label>
                  Frame to edit
                  <select
                    value={selectedSlice}
                    onChange={(event) => setSelectedSlice(Number(event.currentTarget.value))}
                  >
                    {frames.map(({ sliceIndex }, index) => (
                      <option key={sliceIndex} value={sliceIndex}>
                        Frame {index + 1} · slice {sliceIndex + 1}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Frame duration override (ms)
                  <input
                    type="number"
                    required
                    min={1}
                    step={1}
                    value={selectedFrame.duration ?? duration}
                    aria-invalid={timedFrames[selectedIndex]?.durationMs === null}
                    aria-describedby={
                      timedFrames[selectedIndex]?.durationMs === null ? durationErrorId : undefined
                    }
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setEditedFrames(
                        frames.map((frame) =>
                          frame === selectedFrame ? { ...frame, duration: value } : frame,
                        ),
                      );
                      setError(null);
                    }}
                  />
                </label>
              </div>
              <div className="sheet-frame-actions">
                <button
                  type="button"
                  aria-disabled={selectedIndex === 0}
                  {...actionButton("sheetView", () => moveSelectedFrame(-1))}
                >
                  Move earlier
                </button>
                <button
                  type="button"
                  aria-disabled={selectedIndex === frames.length - 1}
                  {...actionButton("sheetView", () => moveSelectedFrame(1))}
                >
                  Move later
                </button>
              </div>
              {frameCanvas &&
              preview.slices.some(
                (slice) =>
                  slice.width !== preview.slices[0]?.width ||
                  slice.height !== preview.slices[0]?.height,
              ) ? (
                <p className="sheet-hint">
                  Slices vary in size. Frames share a {frameCanvas.width} × {frameCanvas.height} px
                  canvas and start at its top left.
                </p>
              ) : null}
            </fieldset>
          ) : null}
          {invalidDurations ? (
            <div className="sheet-duration-feedback">
              <p className="sheet-error" id={durationErrorId}>
                {durationMs === null
                  ? "Duration must be a positive whole number of milliseconds."
                  : "Each frame duration must be a positive whole number of milliseconds."}
              </p>
              <button
                type="button"
                {...actionButton("sheetView", () => {
                  if (durationMs === null) setDuration(String(DEFAULT_DURATION_MS));
                  setEditedFrames(
                    (old) =>
                      old?.map((frame) =>
                        frame.duration !== null && parseDuration(frame.duration) === null
                          ? { ...frame, duration: null }
                          : frame,
                      ) ?? null,
                  );
                  setError(null);
                })}
              >
                {durationMs === null
                  ? `Reset invalid durations to ${DEFAULT_DURATION_MS} ms`
                  : "Replace invalid durations with default"}
              </button>
            </div>
          ) : null}
        </div>
        <output aria-live="polite">
          {loading
            ? "Reading PNG…"
            : image
              ? `${image.width} × ${image.height} px; ${preview.slices.length} slices${preview.slices.length ? `; ${preview.width} × ${preview.height} px maximum` : ""}`
              : "Choose a PNG to preview slices."}
        </output>
        {preview.error || limitError ? (
          <p className="sheet-error">{limitError ?? preview.error}</p>
        ) : null}
        {image ? (
          <SheetPreview
            image={image}
            slices={preview.slices}
            playback={{
              frames: timedFrames,
              frameCanvas,
              selectedSlice,
              canPlay: !invalidDurations,
            }}
          />
        ) : null}
        <div className="sheet-actions">
          <button type="button" {...actionButton("closeDialog", close)}>
            Cancel
          </button>
          <button
            type="submit"
            {...actionAttributes(
              reference && destination === "frames" ? "referenceFrames" : "ImportSpriteSheet",
            )}
            disabled={!valid}
          >
            {destination === "frames" ? "Import frames" : "Import sprites"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
