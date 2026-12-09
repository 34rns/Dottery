import {
  createReferenceDraft,
  createReferenceLayerCommand,
  extractReferencePalette,
  generateId,
  MAX_DIMENSION,
  type PixelateReferenceOptions,
  type Project,
  type RefImage,
  type RGBA,
  referenceAssistOverlay,
  referenceAssistPalette,
  referenceGridSuggestion,
  type Sprite,
} from "@dottery/core";
import { rgbaToHex } from "@dottery/core/color";
import type { CommandData } from "@dottery/core/commands";
import type { RasterImage } from "@dottery/core/formats";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { actionButton } from "../actions/registry.js";
import "./references.css";

type GridSuggestion = ReturnType<typeof referenceGridSuggestion>;
type DraftMethod = PixelateReferenceOptions["method"];
type DraftColors = "original" | "limit" | "current";
type OverlayMode = "preview" | "difference";

export type ReferenceAssistPanelProps = {
  project: Project;
  sprite: Sprite;
  reference: RefImage | null;
  frameIndex: number;
  art: RasterImage | null;
  sourceImage: RasterImage | null;
  disabled: boolean;
  onPreview: (image: RasterImage | null) => void;
  onCommand: (command: CommandData, label: string) => void;
  onGrid: (suggestion: GridSuggestion) => void;
  onPalette: (colors: RGBA[]) => void;
};

// Core reserves one palette entry for transparency; these controls count visible colors.
const maxColors = 255;
const maxPaletteSamples = 65_536;

function countOf(value: string): number | null {
  const count = Number(value);
  return Number.isInteger(count) && count >= 1 && count <= maxColors ? count : null;
}

function attempt<T>(work: () => T) {
  try {
    return { value: work(), error: null };
  } catch (cause) {
    return {
      value: null,
      error: cause instanceof Error ? cause.message : "Could not complete the reference action.",
    };
  }
}

function extractColors(
  project: Project,
  spriteId: string,
  reference: RefImage,
  count: number,
  image: RasterImage,
) {
  const { width, height } = orientedDimensions(reference);
  const scale = Math.min(
    1,
    MAX_DIMENSION / Math.max(width, height),
    Math.sqrt(maxPaletteSamples / (width * height)),
  );
  if (scale === 1) {
    return referenceAssistPalette({ ...image, colorMode: "rgba" }, count + 1).filter(
      ({ a }) => a > 0,
    );
  }
  const decodeImage = () => image;
  const sample = createReferenceDraft(project, spriteId, reference.id, {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
    method: "nearest",
    decodeImage,
  });
  const colors = referenceAssistPalette(sample, count + 1).filter(({ a }) => a > 0);
  // Reuse the original-color fallback when a sparse image falls between all sample points.
  return colors.length > 0
    ? colors
    : extractReferencePalette(project, spriteId, reference.id, count + 1, decodeImage).filter(
        ({ a }) => a > 0,
      );
}

function orientedDimensions({ rotation, sourceInfo }: RefImage) {
  const { width, height } = sourceInfo;
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };
}

function ColorCount({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const invalid = countOf(value) === null;
  return (
    <div className="reference-number">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="number"
        min={1}
        max={maxColors}
        step={1}
        value={value}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {invalid && (
        <small id={`${id}-error`} className="reference-invalid" role="alert">
          Use a whole number from 1 to {maxColors}.
        </small>
      )}
    </div>
  );
}

function GridPreview({ suggestion }: { suggestion: GridSuggestion }) {
  const patternId = useId();
  const { width, height, gridSettings } = suggestion;
  const { w, h } = gridSettings;
  return (
    <div className="reference-assist-grid-preview">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Suggested grid preview"
        shapeRendering="crispEdges"
      >
        <defs>
          <pattern id={patternId} width={w} height={h} patternUnits="userSpaceOnUse">
            <path
              d={`M${w} 0H0V${h}`}
              fill="none"
              stroke="var(--muted)"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          </pattern>
        </defs>
        <rect width={width} height={height} fill="var(--workspace)" />
        <rect width={width} height={height} fill={`url(#${patternId})`} />
      </svg>
      <p>
        <strong>
          {width} × {height} px canvas
        </strong>
        <span>
          {w} × {h} px grid cells
        </span>
      </p>
    </div>
  );
}

function ReferenceAssistControls({
  project,
  sprite,
  reference,
  frameIndex,
  art,
  sourceImage,
  disabled,
  onPreview,
  onCommand,
  onGrid,
  onPalette,
}: Omit<ReferenceAssistPanelProps, "reference" | "sourceImage"> & {
  reference: RefImage;
  sourceImage: RasterImage;
}) {
  const id = useId();
  const [method, setMethod] = useState<DraftMethod>("box");
  const [draftColors, setDraftColors] = useState<DraftColors>("original");
  const [colorLimit, setColorLimit] = useState("16");
  const [mode, setMode] = useState<OverlayMode | null>(null);
  const [showGrid, setShowGrid] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [paletteCount, setPaletteCount] = useState("16");
  const [actionError, setActionError] = useState<string | null>(null);

  const { id: spriteId, width, height } = sprite;
  const limit = draftColors === "limit" ? countOf(colorLimit) : null;
  const palette =
    draftColors === "current"
      ? project.palettes.find(({ id }) => id === sprite.paletteId)
      : undefined;
  const canDraft =
    (draftColors !== "limit" || limit !== null) && (draftColors !== "current" || !!palette);
  const previewEnabled = !disabled && !!art && mode !== null && canDraft;
  const buildDraft = useCallback(
    () => {
      return createReferenceDraft(project, spriteId, reference.id, {
        width,
        height,
        method,
        ...(limit === null ? {} : { colorLimit: limit + 1 }),
        ...(palette ? { palette } : {}),
        decodeImage: () => sourceImage,
      });
    },
    // Orientation is part of the input even though the core looks it up by ID.
    [project, spriteId, reference, sourceImage, width, height, method, limit, palette],
  );
  const draft = useMemo(
    () => (previewEnabled ? attempt(buildDraft) : null),
    [buildDraft, previewEnabled],
  );
  const overlay = useMemo(() => {
    const pixels = draft?.value;
    if (!mode || !pixels || !art) return null;
    return attempt(() => referenceAssistOverlay(art, pixels, mode));
  }, [art, draft, mode]);
  const preview = overlay?.value ?? null;
  useEffect(() => {
    if (!preview) return;
    onPreview(preview);
    return () => onPreview(null);
  }, [onPreview, preview]);

  const grid = showGrid
    ? attempt(() => referenceGridSuggestion(orientedDimensions(reference), { width, height }))
    : null;
  const count = countOf(paletteCount);
  const colors = useMemo(
    () =>
      showPalette && count !== null
        ? attempt(() => extractColors(project, spriteId, reference, count, sourceImage))
        : null,
    [showPalette, count, project, spriteId, reference, sourceImage],
  );

  function run(action: () => void) {
    if (!disabled) setActionError(attempt(action).error);
  }

  function createLayer(kind: "draft" | "trace") {
    if (!canDraft) return;
    run(() => {
      const pixels = draft?.value ?? buildDraft();
      const command = createReferenceLayerCommand(
        project,
        spriteId,
        frameIndex,
        generateId(),
        kind,
        pixels,
      );
      onCommand(command, kind === "draft" ? "Create draft layer" : "Create trace guide");
      setMode(null);
    });
  }

  const gridSuggestion = grid?.value;
  const swatches = colors?.value;
  const previewError = draft?.error ?? overlay?.error;
  return (
    <fieldset className="reference-fields" aria-label="Reference assist tools" disabled={disabled}>
      <div className="reference-assist-options">
        <label className="reference-select">
          Sampling
          <select
            value={method}
            onChange={(event) => setMethod(event.currentTarget.value as DraftMethod)}
          >
            <option value="nearest">Nearest</option>
            <option value="box">Box avg.</option>
            <option value="median">Median</option>
          </select>
        </label>
        <label className="reference-select">
          Draft colors
          <select
            value={draftColors}
            onChange={(event) => setDraftColors(event.currentTarget.value as DraftColors)}
          >
            <option value="original">Original colors</option>
            <option value="limit">Limit colors</option>
            <option value="current">Current palette</option>
          </select>
        </label>
      </div>
      {draftColors === "limit" && (
        <ColorCount label="Color limit" value={colorLimit} onChange={setColorLimit} />
      )}
      <div className="reference-actions">
        <button
          type="button"
          aria-pressed={mode === "preview"}
          disabled={!art || !canDraft}
          {...actionButton("referencePixelate", () =>
            setMode(mode === "preview" ? null : "preview"),
          )}
        >
          Pixelate preview
        </button>
        <button
          type="button"
          aria-pressed={mode === "difference"}
          disabled={!art || !canDraft}
          {...actionButton("referenceCompare", () =>
            setMode(mode === "difference" ? null : "difference"),
          )}
        >
          Check my work
        </button>
      </div>
      {previewError && (
        <p className="reference-invalid" role="alert">
          Could not show the preview. {previewError}
        </p>
      )}
      {mode === "difference" && preview && (
        <p className="reference-hint">Stronger tint marks larger differences from the reference.</p>
      )}
      <div className="reference-actions">
        <button
          type="button"
          disabled={!canDraft}
          {...actionButton("AddLayer", () => createLayer("draft"))}
        >
          Create draft layer
        </button>
        <button
          type="button"
          disabled={!canDraft}
          {...actionButton("AddLayer", () => createLayer("trace"))}
        >
          Trace guide
        </button>
      </div>
      <button
        className="reference-assist-disclosure"
        type="button"
        aria-expanded={showGrid}
        aria-controls={`${id}-grid`}
        {...actionButton("referenceGrid", () => setShowGrid(!showGrid))}
      >
        Match grid
      </button>
      <div className="reference-assist-details" id={`${id}-grid`} hidden={!showGrid}>
        {gridSuggestion && (
          <>
            <GridPreview suggestion={gridSuggestion} />
            <div className="reference-actions">
              <button
                type="button"
                {...actionButton("Batch", () => run(() => onGrid(gridSuggestion)))}
              >
                Create new sprite
              </button>
            </div>
          </>
        )}
        {grid?.error && (
          <p className="reference-invalid" role="alert">
            Could not suggest a grid. {grid.error}
          </p>
        )}
      </div>
      <button
        className="reference-assist-disclosure"
        type="button"
        aria-expanded={showPalette}
        aria-controls={`${id}-palette`}
        {...actionButton("referencePalette", () => setShowPalette(!showPalette))}
      >
        Palette from reference
      </button>
      <div className="reference-assist-details" id={`${id}-palette`} hidden={!showPalette}>
        <ColorCount label="Colors to extract" value={paletteCount} onChange={setPaletteCount} />
        {swatches &&
          (swatches.length > 0 ? (
            <ul className="reference-assist-swatches" aria-label="Extracted colors">
              {swatches.map((color) => {
                const hex = rgbaToHex(color);
                return (
                  <li key={hex}>
                    <span
                      role="img"
                      aria-label={hex}
                      title={hex}
                      style={{ backgroundColor: hex }}
                    />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="reference-hint">No visible colors in this reference.</p>
          ))}
        <div className="reference-actions">
          <button
            type="button"
            disabled={!swatches?.length}
            {...actionButton(
              "SetPalette",
              () => swatches?.length && run(() => onPalette(swatches)),
            )}
          >
            Apply colors
          </button>
        </div>
        {colors?.error && (
          <p className="reference-invalid" role="alert">
            Could not extract colors. {colors.error}
          </p>
        )}
      </div>
      {actionError && (
        <p className="reference-invalid" role="alert">
          {actionError}
        </p>
      )}
    </fieldset>
  );
}

export function ReferenceAssistPanel({
  reference,
  sourceImage,
  ...props
}: ReferenceAssistPanelProps) {
  const title = useId();
  return (
    <section className="panel-section reference-assist-panel" aria-labelledby={title}>
      <h3 id={title}>Reference assist</h3>
      {reference && sourceImage ? (
        <ReferenceAssistControls
          key={JSON.stringify([props.project.id, props.sprite.id, reference.id, reference.assetId])}
          reference={reference}
          sourceImage={sourceImage}
          {...props}
        />
      ) : (
        <p className="reference-hint" role="status">
          {reference
            ? "Reference assist is available once the reference preview loads."
            : "Select a reference to use these tools."}
        </p>
      )}
    </section>
  );
}
