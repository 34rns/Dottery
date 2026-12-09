import type { Project } from "@dottery/core";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { actionAttributes, actionButton, runAction } from "../actions/registry.js";
import { writeClipboardPng } from "../selection/clipboard.js";
import { ExportPreview } from "./ExportPreview.js";
import { defaultExportSettings, type ExportSettings, prepareExport } from "./export.js";
import "./export.css";

export type ExportDialogProps = {
  project: Project;
  spriteId: string;
  frameIndex: number;
  revision: number;
  onPngDownload?: () => void;
  onClose: () => void;
};
type NumericField = "scale" | "padding" | "columns" | "spacing";
type Draft = Omit<ExportSettings, NumericField> & Record<NumericField, string>;
type Download = { filename: string; url: string };
const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : "Could not prepare this export.";

export function ExportDialog(props: ExportDialogProps) {
  const { project, spriteId, frameIndex, revision, onClose } = props;
  const dialog = useRef<HTMLDialogElement>(null),
    firstInput = useRef<HTMLSelectElement>(null);
  const opener = useRef<HTMLElement | null>(null),
    capturedOpener = useRef(false);
  const mounted = useRef(false),
    cancelled = useRef(false),
    request = useRef(0),
    working = useRef(false);
  const latest = useRef(props);
  latest.current = props;
  const [captured] = useState(() => ({
    project,
    spriteId,
    frameIndex,
    revision,
    sprite: project.sprites.find((sprite) => sprite.id === spriteId),
  }));
  const isCurrent = () => {
    const now = latest.current;
    return (
      now.project === captured.project &&
      now.spriteId === captured.spriteId &&
      now.frameIndex === captured.frameIndex &&
      now.revision === captured.revision &&
      now.project.sprites.find((sprite) => sprite.id === captured.spriteId) === captured.sprite &&
      captured.sprite?.frames[captured.frameIndex] !== undefined
    );
  };
  const current = isCurrent();
  const [draft, setDraft] = useState<Draft>(() => ({
    ...defaultExportSettings(),
    scale: "1",
    padding: "0",
    columns: "4",
    spacing: "0",
  }));
  const [backgroundColor, setBackgroundColor] = useState("#ffffff");
  const [previewIndex, setPreviewIndex] = useState(0),
    [downloads, setDownloads] = useState<Download[]>([]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [status, setStatus] = useState("");
  const titleId = useId(),
    hintId = useId();
  const prepared = useMemo(() => {
    if (!current) return { value: null, error: "The export target changed. Reopen Export." };
    try {
      const number = (key: NumericField) => (draft[key].trim() ? Number(draft[key]) : Number.NaN);
      return {
        value: prepareExport(project, spriteId, frameIndex, {
          ...draft,
          scale: number("scale"),
          padding: number("padding"),
          columns: number("columns"),
          spacing: number("spacing"),
        }),
        error: null,
      };
    } catch (cause) {
      return { value: null, error: message(cause) };
    }
  }, [current, project, spriteId, frameIndex, draft]);
  const image = prepared.value?.images[previewIndex] ?? prepared.value?.images[0];
  const multiple =
    draft.format === "sheet" ||
    draft.format === "sequence" ||
    (draft.format === "png" && (prepared.value?.images.length ?? 0) > 1);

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
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    firstInput.current?.focus();
    return () => {
      mounted.current = false;
      request.current++;
      element?.close();
      (opener.current?.closest("details")?.querySelector("summary") ?? opener.current)?.focus();
    };
  }, []);
  useEffect(() => {
    if (!current && !cancelled.current) {
      cancelled.current = true;
      request.current++;
      latest.current.onClose();
    }
  }, [current]);
  useEffect(
    () => () => {
      for (const item of downloads) URL.revokeObjectURL(item.url);
    },
    [downloads],
  );

  function update(patch: Partial<Draft>) {
    request.current++;
    setDraft((old) => ({ ...old, ...patch }));
    setDownloads([]);
    setPreviewIndex(0);
    setError(null);
    setStatus("");
  }
  function download() {
    if (!prepared.value || working.current || cancelled.current || !isCurrent()) return;
    working.current = true;
    setBusy(true);
    setError(null);
    const links: Download[] = [];
    try {
      for (const file of prepared.value.encode())
        links.push({
          filename: file.filename,
          url: URL.createObjectURL(new Blob([new Uint8Array(file.data)], { type: file.mime })),
        });
      if (!mounted.current || cancelled.current || !isCurrent()) {
        for (const link of links) URL.revokeObjectURL(link.url);
        return;
      }
      setDownloads(links);
      setStatus(
        `${links.length} file${links.length === 1 ? "" : "s"} ready. ${links.length === 1 ? "Download started." : "Choose each file below to download."}`,
      );
      if (links.length === 1) {
        const anchor = document.createElement("a");
        anchor.href = (links[0] as Download).url;
        anchor.download = (links[0] as Download).filename;
        anchor.click();
        if (draft.format === "png") props.onPngDownload?.();
      }
    } catch (cause) {
      for (const link of links) URL.revokeObjectURL(link.url);
      setError(message(cause));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  async function copy() {
    if (!image || working.current || cancelled.current || !isCurrent()) return;
    const sequence = ++request.current;
    const valid = () =>
      mounted.current && !cancelled.current && sequence === request.current && isCurrent();
    working.current = true;
    setBusy(true);
    setError(null);
    setStatus("Copying PNG…");
    try {
      await writeClipboardPng(image);
      if (valid()) setStatus("Copied PNG.");
    } catch (cause) {
      if (valid()) {
        setStatus("");
        setError(message(cause));
      }
    } finally {
      working.current = false;
      if (valid()) setBusy(false);
    }
  }
  const numeric = (key: NumericField, label: string, min: number, max: number) => (
    <label key={key}>
      {label}
      <input
        type="number"
        value={draft[key]}
        required
        step={1}
        min={min}
        max={max}
        onChange={(event) => update({ [key]: event.currentTarget.value })}
      />
    </label>
  );

  const downloadAction =
    draft.format === "apng"
      ? "exportApng"
      : draft.format === "sequence"
        ? "exportImageSequence"
        : "export";
  return (
    <dialog
      ref={dialog}
      className="export-dialog"
      aria-labelledby={titleId}
      aria-describedby={hintId}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          runAction(downloadAction, download);
        }}
        aria-busy={busy}
      >
        <h2 id={titleId}>Export artwork</h2>
        <p id={hintId} className="export-hint">
          {captured.sprite?.name ?? "Sprite"} · Export keeps your artwork and undo history
          unchanged.
        </p>
        <fieldset className="export-settings" disabled={busy}>
          <div className="export-fields">
            <label>
              Format
              <select
                ref={firstInput}
                value={draft.format}
                onChange={(event) =>
                  update({ format: event.currentTarget.value as ExportSettings["format"] })
                }
              >
                <option value="png">PNG</option>
                <option value="sheet">Sprite sheet</option>
                <option value="gif">GIF</option>
                <option value="apng">APNG</option>
                <option value="sequence">Image sequence</option>
              </select>
            </label>
            <label>
              Frames
              <select
                value={draft.range}
                onChange={(event) =>
                  update({
                    range: event.currentTarget.value as ExportSettings["range"],
                    tag: draft.tag || captured.sprite?.tags[0]?.name || "",
                  })
                }
              >
                <option value="current">Current frame</option>
                <option value="all">All frames</option>
                <option value="tag" disabled={!captured.sprite?.tags.length}>
                  Per tag
                </option>
              </select>
            </label>
            {draft.range === "tag" && (
              <label className="export-wide">
                Tag
                <select
                  value={draft.tag}
                  onChange={(event) => update({ tag: event.currentTarget.value })}
                >
                  {captured.sprite?.tags.map((tag) => (
                    <option key={tag.name} value={tag.name}>
                      {tag.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {draft.format === "sheet" && (
              <>
                <label>
                  Layout
                  <select
                    value={draft.layout}
                    onChange={(event) =>
                      update({ layout: event.currentTarget.value as ExportSettings["layout"] })
                    }
                  >
                    <option value="horizontal">Horizontal</option>
                    <option value="vertical">Vertical</option>
                    <option value="grid">Grid</option>
                    <option value="packed">Packed</option>
                    <option value="by-tag">By tag</option>
                  </select>
                </label>
                {draft.layout === "grid" && numeric("columns", "Columns", 1, 16384)}
                {numeric("spacing", "Spacing", 0, 16384)}
              </>
            )}
            {numeric("scale", "Scale", 1, 2048)}
            {numeric("padding", "Padding", 0, 4096)}
            <label className="export-check export-wide">
              <input
                type="checkbox"
                checked={draft.trim}
                onChange={(event) => update({ trim: event.currentTarget.checked })}
              />
              Trim transparent edges
            </label>
            <label>
              Background
              <select
                value={draft.background === null ? "transparent" : "color"}
                onChange={(event) =>
                  update({
                    background: event.currentTarget.value === "color" ? backgroundColor : null,
                  })
                }
              >
                <option value="transparent">Transparent</option>
                <option value="color">Color</option>
              </select>
            </label>
            {draft.background !== null && (
              <label>
                Background color
                <input
                  type="color"
                  value={backgroundColor}
                  onChange={(event) => {
                    setBackgroundColor(event.currentTarget.value);
                    update({ background: event.currentTarget.value });
                  }}
                />
              </label>
            )}
            <label className="export-wide">
              Filename template
              <input
                value={draft.filenameTemplate}
                maxLength={200}
                onChange={(event) => update({ filenameTemplate: event.currentTarget.value })}
              />
            </label>
          </div>
          <p className="export-hint">
            {
              "Use {sprite}, {tag}, {frame}. Frame numbers start at 0001 in export order; duplicate names get a numeric suffix."
            }
          </p>
          {draft.format === "gif" && (
            <p className="export-hint">
              GIF uses up to 256 colors and binary transparency; timing rounds to 10 ms. APNG
              preserves RGBA and millisecond timing.
            </p>
          )}
          {draft.format === "sheet" && draft.layout === "by-tag" && (
            <p className="export-hint">
              All frames groups each tag in its own row, including its playback direction.
              Overlapping tags repeat frames.
            </p>
          )}
          {prepared.value && prepared.value.images.length > 1 && (
            <label>
              Preview frame
              <select
                value={previewIndex}
                onChange={(event) => setPreviewIndex(Number(event.currentTarget.value))}
              >
                {prepared.value.frameNames.map((name, index) => (
                  <option key={name} value={index}>
                    {index + 1} · {name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </fieldset>
        {image ? (
          <ExportPreview image={image} />
        ) : (
          <div className="export-preview-empty">Enter valid settings to preview.</div>
        )}
        <div className="export-feedback">
          {(prepared.error || error) && (
            <p role="alert" className="export-error">
              {prepared.error || error}
            </p>
          )}
          <p role="status">
            {status ||
              (prepared.value
                ? `${prepared.value.frameNames.length} frame${prepared.value.frameNames.length === 1 ? "" : "s"} ready to export.`
                : "")}
          </p>
        </div>
        {downloads.length > 0 && (
          <ul className="export-downloads" aria-label="Export files">
            {downloads.map((file) => (
              <li key={file.filename}>
                <a
                  href={file.url}
                  download={file.filename}
                  onClick={(event) => {
                    if (cancelled.current || !isCurrent()) event.preventDefault();
                  }}
                >
                  {file.filename}
                </a>
              </li>
            ))}
          </ul>
        )}
        <div className="export-actions">
          <button type="button" {...actionButton("closeDialog", close)}>
            Close
          </button>
          <button
            type="button"
            disabled={!image || busy || !current}
            {...actionButton("copyExportPng", () => {
              void copy();
            })}
          >
            Copy PNG
          </button>
          <button
            type="submit"
            {...actionAttributes(downloadAction)}
            disabled={!prepared.value || busy || !current}
          >
            {busy ? "Working…" : multiple ? "Prepare downloads" : "Download"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
