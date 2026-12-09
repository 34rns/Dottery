import {
  DEFAULT_REFERENCE_ASSET_BYTES,
  MAX_DIMENSION,
  type Project,
  type Sprite,
} from "@dottery/core";
import {
  createSheetMakerProject,
  prepareSheetMaker,
  type RasterImage,
} from "@dottery/core/formats";
import { imageSize } from "image-size";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { actionAttributes, actionButton } from "../actions/registry.js";
import { SheetPreview } from "../import/SheetPreview.js";
import { decodeReferenceAssetImage } from "../reference/intake.js";
import "../import/import.css";
import "./sheetMaker.css";

type Options = Parameters<typeof prepareSheetMaker>[2];
type Draft = Pick<Options, "format" | "layout"> & {
  columns: string;
  padding: string;
  scale: string;
  perTag: boolean;
};
type Upload = { id: number; name: string; image: RasterImage };
type Sheet = ReturnType<typeof prepareSheetMaker>["sheets"][number];
type ReadySheet = Pick<Sheet, "name" | "image" | "frames"> & {
  links: { filename: string; url: string }[];
};

const MAX_FILES = 64;
const MAX_PREVIEW_PIXELS = 4_194_304;
const MAX_FRAME_VISITS = 512;
const MAX_MODEL_VISITS = 1_048_576;
const numericFields = {
  columns: { label: "Columns", min: 1, max: 16384 },
  padding: { label: "Padding", min: 0, max: 4096 },
  scale: { label: "Scale", min: 1, max: 2048 },
};
const engines = {
  png: {
    name: "PNG",
    hint: "Use the PNG as an image, or choose an engine preset to download exact frame rectangles alongside it.",
  },
  godot: {
    name: "Godot",
    hint: "Copy the PNG into your project and create a SpriteFrames resource on AnimatedSprite2D. Use Add frames from a Sprite Sheet for a uniform, unpadded grid. For exact regions and timing, use the JSON to create AtlasTexture frames. Set Texture Filter to Nearest for pixel art.",
  },
  unity: {
    name: "Unity",
    hint: "Copy the PNG into Assets. Set Texture Type to Sprite (2D and UI), Sprite Mode to Multiple, Filter Mode to Point (no filter), and Compression to None. In Sprite Editor, use Grid By Cell Size and the settings from the JSON, or set rectangles manually. Click Apply.",
  },
  phaser: {
    name: "Phaser",
    hint: "Put the PNG and JSON together in your assets folder. In preload, call this.load.multiatlas('sheet', 'assets/sheet.phaser.json', 'assets/') with your JSON filename. Use the frame keys listed in the JSON when creating animations.",
  },
  gamemaker: {
    name: "GameMaker",
    hint: "For Row, create a Sprite asset and choose Import Strip in the Inspector. Use the cell size in the settings file. For other layouts, crop by the listed pixel rectangles and import those images in order into one Sprite asset.",
  },
};

function wholeNumber(
  value: string,
  { label, min, max }: (typeof numericFields)[keyof typeof numericFields],
) {
  const number = Number(value);
  if (!value || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new RangeError(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return number;
}

function checkPreviewBudget(sprite: Sprite, options: Options) {
  const scale = options.scale ?? 1;
  const padding = options.padding ?? 0;
  const width = sprite.width * scale + 2 * padding;
  const height = sprite.height * scale + 2 * padding;
  if (options.perTag && sprite.tags.length > MAX_FILES) {
    throw new RangeError(`Preview up to ${MAX_FILES} tag sheets at a time.`);
  }
  const counts = options.perTag
    ? sprite.tags.map((tag) => {
        const frames = tag.to - tag.from + 1;
        return frames + (tag.direction === "pingpong" ? Math.max(0, frames - 2) : 0);
      })
    : [sprite.frames.length];
  let frames = 0;
  let cells = 0;
  for (const count of counts) {
    frames += count;
    let columns = count;
    if (options.layout === "grid") {
      columns = options.columns ?? 4;
    } else if (options.layout === "packed") {
      // Match exportSpriteSheet's packed columns with no inter-cell spacing.
      const maximum = Math.floor(16_384 / width);
      const balanced = Math.ceil(Math.sqrt((count * height) / width));
      columns = Math.min(maximum, Math.max(1, balanced));
      if (columns < 1) throw new RangeError("Packed sheet cannot fit a frame at this scale.");
    }
    cells += Math.min(columns, count) * Math.ceil(count / columns);
  }
  const modelRecords =
    sprite.frames.length + sprite.cels.length + sprite.layers.length + sprite.tags.length;
  if (
    frames > MAX_FRAME_VISITS ||
    cells * width * height > MAX_PREVIEW_PIXELS ||
    frames * modelRecords > MAX_MODEL_VISITS ||
    frames * sprite.width * sprite.height * sprite.layers.length > 4 * MAX_PREVIEW_PIXELS
  ) {
    throw new RangeError(
      "These sheets are too large to preview. Reduce the scale or padding, or use fewer frames.",
    );
  }
}

async function readFrame(file: File, remainingPixels: number, signal: AbortSignal) {
  if (!file.size || file.size > DEFAULT_REFERENCE_ASSET_BYTES) {
    throw new RangeError("Choose a nonempty image up to 16 MiB.");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  let header: ReturnType<typeof imageSize>;
  try {
    header = imageSize(bytes);
  } catch {
    throw new Error("Choose a valid PNG, JPEG, WebP or GIF image.");
  }
  const { type, width, height } = header;
  if (type !== "png" && type !== "jpg" && type !== "webp" && type !== "gif") {
    throw new Error("Choose a PNG, JPEG, WebP or GIF image.");
  }
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_DIMENSION ||
    height > MAX_DIMENSION
  ) {
    throw new RangeError(`Frames must be ${MAX_DIMENSION} pixels or less on each side.`);
  }
  if (width * height > remainingPixels) {
    throw new RangeError(
      "The combined images are too large. Remove a frame or use smaller images.",
    );
  }
  return decodeReferenceAssetImage(
    { bytes, mime: type === "jpg" ? "image/jpeg" : `image/${type}` },
    type === "png" ? { width, height } : undefined,
  );
}

function errorMessage(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause.message : fallback;
}

export function SheetMaker({
  project,
  spriteId,
  revision,
  onClose,
}: {
  project: Project;
  spriteId: string;
  revision: number;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const sourceInput = useRef<HTMLSelectElement>(null);
  const upload = useRef<AbortController | null>(null);
  const nextId = useRef(0);
  const titleId = useId();
  const helpId = useId();
  const inputHintId = useId();
  const [source, setSource] = useState<"current" | "files">("current");
  const [files, setFiles] = useState<Upload[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [previewIndex, setPreviewIndex] = useState(0);
  const [draft, setDraft] = useState<Draft>({
    layout: "row",
    format: "png",
    scale: "1",
    padding: "0",
    columns: "4",
    perTag: false,
  });

  const currentProject = source === "current" ? project : null;
  const currentRevision = source === "current" ? revision : null;
  const currentSprite = currentProject?.sprites.find((sprite) => sprite.id === spriteId);
  const inputFiles = source === "files" ? files : null;
  const hasTags = Boolean(currentSprite?.tags.length);
  // History revisions can change the current animation without replacing its objects.
  const job = useMemo(
    () => ({ currentProject, currentSprite, currentRevision, inputFiles, draft, loading }),
    [currentProject, currentSprite, currentRevision, inputFiles, draft, loading],
  );
  const [result, setResult] = useState<{
    job: typeof job;
    sheets?: ReadySheet[];
    error?: string;
  } | null>(null);
  const prepared = result?.job === job ? result : null;
  const sheets = prepared?.sheets ?? [];
  const activeIndex = previewIndex < sheets.length ? previewIndex : 0;
  const sheet = sheets[activeIndex];
  const missing = source === "current" && !currentSprite;
  const empty = source === "files" && files.length === 0;
  const previewError = missing
    ? "The current animation is unavailable. Add images to make a sheet."
    : prepared?.error;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element.showModal();
    sourceInput.current?.focus({ preventScroll: true });
    return () => {
      upload.current?.abort();
      element.close();
      (opener?.closest("details")?.querySelector("summary") ?? opener)?.focus({
        preventScroll: true,
      });
    };
  }, []);

  useEffect(() => {
    if (job.loading || (!job.currentSprite && !job.inputFiles?.length)) {
      setResult(null);
      return;
    }
    const urls: string[] = [];
    const timer = setTimeout(() => {
      try {
        const { draft } = job;
        const options: Options = {
          layout: draft.layout,
          format: draft.format,
          scale: wholeNumber(draft.scale, numericFields.scale),
          padding: wholeNumber(draft.padding, numericFields.padding),
          ...(draft.layout === "grid"
            ? { columns: wholeNumber(draft.columns, numericFields.columns) }
            : {}),
          perTag: draft.perTag && Boolean(job.currentSprite?.tags.length),
        };
        const input =
          job.currentProject && job.currentSprite
            ? { ...job.currentProject, sprites: [job.currentSprite] }
            : createSheetMakerProject(job.inputFiles?.map(({ image }) => image) ?? []);
        const sprite = input.sprites[0];
        if (!sprite) throw new Error("No frames are available.");
        checkPreviewBudget(sprite, options);
        const { sheets } = prepareSheetMaker(input, sprite.id, options);
        const ready = sheets.map(({ name, image, frames, files }) => ({
          name,
          image,
          frames,
          links: files.map(({ filename, mime, data }) => {
            const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: mime }));
            urls.push(url);
            return { filename, url };
          }),
        }));
        setResult({ job, sheets: ready });
      } catch (cause) {
        for (const url of urls.splice(0)) URL.revokeObjectURL(url);
        setResult({ job, error: errorMessage(cause, "Could not prepare the sprite sheet.") });
      }
    }, 90);
    return () => {
      clearTimeout(timer);
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [job]);

  async function addFiles(incoming: File[]) {
    if (upload.current || incoming.length === 0) return;
    if (files.length + incoming.length > MAX_FILES) {
      setUploadError(`Add up to ${MAX_FILES} images. Remove some frames or select fewer files.`);
      return;
    }
    const controller = new AbortController();
    upload.current = controller;
    setSource("files");
    setPreviewIndex(0);
    setLoading(true);
    setUploadError("");
    const accepted: Upload[] = [];
    const errors: string[] = [];
    let remaining = MAX_PREVIEW_PIXELS;
    for (const { image } of files) remaining -= image.width * image.height;
    for (const file of incoming) {
      try {
        const image = await readFrame(file, remaining, controller.signal);
        if (controller.signal.aborted) return;
        remaining -= image.width * image.height;
        accepted.push({ id: nextId.current++, name: file.name, image });
      } catch (cause) {
        if (controller.signal.aborted) return;
        errors.push(`${file.name}: ${errorMessage(cause, "Could not decode the image.")}`);
      }
    }
    upload.current = null;
    setFiles((old) => [...old, ...accepted]);
    setLoading(false);
    if (errors.length) {
      const more = errors.length > 1 ? ` (${errors.length - 1} other files skipped.)` : "";
      setUploadError(`${errors[0]}${more}`);
    }
  }

  function moveFrame(index: number, offset: -1 | 1) {
    setFiles((old) => {
      const next = [...old];
      const item = next[index];
      if (!item || !next[index + offset]) return old;
      next.splice(index, 1);
      next.splice(index + offset, 0, item);
      return next;
    });
  }

  function setOptions(patch: Partial<Draft>) {
    setDraft((previous) => ({ ...previous, ...patch }));
    setPreviewIndex(0);
  }

  function close() {
    upload.current?.abort();
    onClose();
  }

  function numberInput(key: keyof typeof numericFields) {
    const { label, min, max } = numericFields[key];
    return (
      <label>
        {label}
        <input
          type="number"
          min={min}
          max={max}
          step={1}
          value={draft[key]}
          required
          onChange={(event) => setOptions({ [key]: event.currentTarget.value })}
        />
      </label>
    );
  }

  let status = "Preparing preview…";
  if (loading) status = "Reading images…";
  else if (empty) status = "Add images to preview a sheet.";
  else if (previewError) status = "Preview unavailable.";
  else if (sheet) {
    const { image, frames } = sheet;
    status = `${frames.length} ${frames.length === 1 ? "frame" : "frames"} · ${image.width} × ${image.height} px`;
  }

  return (
    <dialog
      ref={dialog}
      className="sheet-maker"
      aria-labelledby={titleId}
      aria-describedby={helpId}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = loading ? "none" : "copy";
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        void addFiles(Array.from(event.dataTransfer.files));
      }}
    >
      <header className="sheet-maker-header">
        <div>
          <h2 id={titleId}>Sprite Sheet Maker</h2>
          <p id={helpId}>Arrange frames for export.</p>
        </div>
        <button type="button" {...actionButton("closeDialog", close)}>
          Close
        </button>
      </header>
      <div className="sheet-maker-body">
        <div className="sheet-maker-settings">
          <fieldset disabled={loading}>
            <legend>Frames</legend>
            <label>
              Source
              <select
                ref={sourceInput}
                value={source}
                onChange={(event) => {
                  setSource(event.currentTarget.value === "files" ? "files" : "current");
                  setPreviewIndex(0);
                  setUploadError("");
                }}
              >
                <option value="current">Current animation</option>
                <option value="files">Uploaded images</option>
              </select>
            </label>
            {currentSprite ? (
              <p className="sheet-maker-hint">
                {currentSprite.name} · {currentSprite.frames.length}{" "}
                {currentSprite.frames.length === 1 ? "frame" : "frames"}
              </p>
            ) : null}
            <div className="sheet-maker-drop">
              <label>
                Add images
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif"
                  multiple
                  aria-describedby={inputHintId}
                  onChange={(event) => {
                    const incoming = Array.from(event.currentTarget.files ?? []);
                    event.currentTarget.value = "";
                    void addFiles(incoming);
                  }}
                />
              </label>
              <p id={inputHintId} className="sheet-maker-hint">
                Drop PNG, JPEG, WebP or GIF (first image). Up to {MAX_FILES} files, 16 MiB and{" "}
                {MAX_DIMENSION} px per side each.
              </p>
            </div>
            {uploadError ? <p role="alert">{uploadError}</p> : null}
            {source === "files" && files.length > 0 ? (
              <ol className="sheet-maker-file-list" aria-label="Uploaded frames in order">
                {files.map(({ id, name, image }, index) => (
                  <li key={id}>
                    <div>
                      {name}
                      <small>
                        {image.width} × {image.height} px
                      </small>
                    </div>
                    <div className="sheet-maker-file-actions">
                      <button
                        type="button"
                        aria-label={`Move ${name} up`}
                        disabled={index === 0}
                        {...actionButton("sheetView", () => moveFrame(index, -1))}
                      >
                        Up
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${name} down`}
                        disabled={index === files.length - 1}
                        {...actionButton("sheetView", () => moveFrame(index, 1))}
                      >
                        Down
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${name}`}
                        {...actionButton("sheetView", () =>
                          setFiles((old) => old.filter((file) => file.id !== id)),
                        )}
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
            ) : null}
          </fieldset>
          <fieldset>
            <legend>Sheet layout</legend>
            <div className="sheet-maker-fields" data-layout={draft.layout}>
              <label>
                Layout
                <select
                  value={draft.layout}
                  onChange={(event) =>
                    setOptions({ layout: event.currentTarget.value as Options["layout"] })
                  }
                >
                  <option value="row">Row</option>
                  <option value="grid">Grid</option>
                  <option value="packed">Packed</option>
                </select>
              </label>
              {draft.layout === "grid" ? numberInput("columns") : null}
              {numberInput("padding")}
              {numberInput("scale")}
            </div>
            <label className="sheet-maker-check">
              <input
                type="checkbox"
                checked={draft.perTag && hasTags}
                disabled={!hasTags}
                onChange={(event) => setOptions({ perTag: event.currentTarget.checked })}
              />
              One sheet per tag
            </label>
            {!hasTags && <p className="sheet-maker-hint">Available for animations with tags.</p>}
          </fieldset>
        </div>
        <div className="sheet-maker-output">
          <section aria-label="Live preview">
            <h3>Live preview</h3>
            <p className="sheet-maker-hint" role="status">
              {status}
            </p>
            {previewError ? <p role="alert">{previewError}</p> : null}
            {sheets.length > 1 ? (
              <label>
                Preview sheet
                <select
                  value={activeIndex}
                  onChange={(event) => setPreviewIndex(Number(event.currentTarget.value))}
                >
                  {sheets.map((item, index) => (
                    <option key={item.name} value={index}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {sheet ? (
              <SheetPreview image={sheet.image} slices={sheet.frames} />
            ) : (
              <div className="sheet-preview-surface" aria-hidden="true" />
            )}
          </section>
          <section aria-label="Export files">
            <h3>Export files</h3>
            <label>
              Engine
              <select
                value={draft.format}
                onChange={(event) =>
                  setOptions({ format: event.currentTarget.value as Options["format"] })
                }
              >
                {Object.entries(engines).map(([value, { name }]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <p className="sheet-maker-hint">{engines[draft.format].hint}</p>
            {sheets.map((item) => (
              <div className="sheet-maker-downloads" key={item.name}>
                {sheets.length > 1 ? <strong>{item.name}</strong> : null}
                {item.links.map(({ filename, url }) => (
                  <a
                    key={filename}
                    href={url}
                    download={filename}
                    {...actionAttributes(source === "current" ? "sheetExport" : "sheetView")}
                  >
                    Download {filename}
                  </a>
                ))}
              </div>
            ))}
          </section>
        </div>
      </div>
    </dialog>
  );
}
