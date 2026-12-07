import type { Project } from "@dottery/core";
import type { CelTarget, CommandData } from "@dottery/core/commands";
import type { RasterImage, SliceOptions } from "@dottery/core/formats";
import { useEffect, useId, useMemo, useRef, useState } from "react";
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
  onCommand: (command: CommandData, label: string) => void;
  onActivate: (target: CelTarget) => void;
  onClose: () => void;
};

export function SpriteSheetImport(props: SpriteSheetImportProps) {
  const { project, spriteId, layerId, revision, onCommand, onActivate, onClose } = props;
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
  const [image, setImage] = useState<RasterImage | null>(null);
  const [filename, setFilename] = useState("");
  const [mode, setMode] = useState<SliceOptions["mode"]>("grid");
  const [fields, setFields] = useState<Record<string, string>>({
    cellWidth: "16",
    cellHeight: "16",
    margin: "0",
    spacing: "0",
    rows: "1",
    columns: "1",
    connectivity: "4",
  });
  const [destination, setDestination] = useState<"frames" | "sprites">("frames");
  const [duration, setDuration] = useState("100");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId(),
    hintId = useId();
  const frameError = frameImportError(project, spriteId, layerId);
  const preview = useMemo(() => {
    if (!image) return { slices: [], slicing: null, error: null };
    try {
      const slicing = parseSliceOptions(mode, fields);
      return { slices: prepareSlices(image, slicing), slicing, error: null };
    } catch (cause) {
      return {
        slices: [],
        slicing: null,
        error: cause instanceof Error ? cause.message : "Invalid slice settings.",
      };
    }
  }, [image, mode, fields]);
  const durationMs = Number(duration);
  const durationValid =
    duration.trim() !== "" && Number.isSafeInteger(durationMs) && durationMs > 0;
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
    durationValid &&
    !loading &&
    !limitError &&
    (destination !== "frames" || !frameError);

  function close() {
    cancelled.current = true;
    request.current++;
    onClose();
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
    setImage(null);
    setError(null);
    setFilename(file?.name ?? "");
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
      setImage(decoded);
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
          setError(null);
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
            !image ||
            !preview.slicing ||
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
              image,
              slicing: preview.slicing,
              destination,
              durationMs,
              name: filename,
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
          <div className="sheet-fields">
            <label>
              Slice mode
              <select
                value={mode}
                onChange={(event) => {
                  setMode(event.currentTarget.value as SliceOptions["mode"]);
                  setError(null);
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
                aria-invalid={!durationValid}
                onChange={(event) => setDuration(event.currentTarget.value)}
              />
            </label>
          </div>
          {destination === "frames" && frameError ? (
            <p className="sheet-hint">{frameError}</p>
          ) : null}
          {destination === "sprites" ? (
            <p className="sheet-hint">
              Each slice becomes an RGBA sprite using this sprite’s shared palette.
            </p>
          ) : null}
        </div>
        <output aria-live="polite">
          {loading
            ? "Reading PNG…"
            : image
              ? `${image.width} × ${image.height} px; ${preview.slices.length} slices${preview.slices.length ? `; ${Math.max(...preview.slices.map((slice) => slice.width))} × ${Math.max(...preview.slices.map((slice) => slice.height))} px maximum` : ""}`
              : "Choose a PNG to preview slices."}
        </output>
        {preview.error || limitError ? (
          <p className="sheet-error">{limitError ?? preview.error}</p>
        ) : null}
        {!durationValid ? (
          <p className="sheet-error">Duration must be a positive whole number of milliseconds.</p>
        ) : null}
        {image ? <SheetPreview image={image} slices={preview.slices} /> : null}
        <div className="sheet-actions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" disabled={!valid}>
            {destination === "frames" ? "Import frames" : "Import sprites"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
