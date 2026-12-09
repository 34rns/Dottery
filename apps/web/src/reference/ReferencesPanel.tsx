import type { RefImage } from "@dottery/core";
import type { CommandData } from "@dottery/core/commands";
import type { RasterImage } from "@dottery/core/formats";
import { useEffect, useId, useRef, useState } from "react";
import { actionAttributes, actionButton, runAction } from "../actions/registry.js";
import { tintReference } from "../canvas/reference.js";
import { Icon } from "../Icon.js";
import "./references.css";

export type ReferencesPanelProps = {
  spriteId: string;
  references: readonly RefImage[];
  images: ReadonlyMap<string, RasterImage>;
  selectedId: string | null;
  hidden: boolean;
  disabled?: boolean;
  busy?: boolean;
  compare: number | null;
  editingOnCanvas: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onEdit: (command: CommandData, label: string) => void;
  onEditOnCanvas: () => void;
  onToggleHidden: () => void;
  onCompare: (value: number | null) => void;
  onMakePalette: (id: string) => void;
};

const placementLabels: Record<RefImage["placement"], string> = {
  below: "Below drawing",
  above: "Above drawing",
  side: "Side panel",
};

const coordinates = [
  { field: "x", label: "X", action: "Move reference" },
  { field: "y", label: "Y", action: "Move reference" },
  { field: "scale", label: "Scale", action: "Scale reference" },
] as const;

function ReferenceNumber({
  label,
  value,
  onCommit,
}: {
  label: "X" | "Y" | "Scale";
  value: number;
  onCommit: (value: number) => void;
}) {
  const id = useId();
  const [invalid, setInvalid] = useState(false);
  const scale = label === "Scale";
  return (
    <div className="reference-number">
      <label htmlFor={id}>{label}</label>
      <input
        {...actionAttributes("SetReferenceTransform")}
        id={id}
        aria-label={`Reference ${scale ? "scale" : label}`}
        type="number"
        step={scale ? "any" : 1}
        min={scale ? 0 : Number.MIN_SAFE_INTEGER}
        max={scale ? 2048 : Number.MAX_SAFE_INTEGER}
        defaultValue={value}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        onChange={() => setInvalid(false)}
        onBlur={(event) => {
          const input = event.currentTarget;
          if (input.matches(":disabled")) return;
          const next = input.valueAsNumber;
          const valid = scale
            ? Number.isFinite(next) && next > 0 && next <= 2048
            : Number.isSafeInteger(next);
          if (!valid) {
            setInvalid(true);
            return;
          }
          input.value = String(value);
          setInvalid(false);
          if (next !== value) onCommit(next);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const input = event.currentTarget;
          if (event.key === "Enter") {
            event.preventDefault();
            input.blur();
          } else if (
            event.key === "Escape" &&
            (input.value !== String(value) || input.validity.badInput)
          ) {
            event.preventDefault();
            event.stopPropagation();
            input.value = String(value);
            setInvalid(false);
          }
        }}
      />
      {invalid && (
        <small className="reference-invalid" id={`${id}-error`} role="alert">
          {scale ? "Use a scale greater than 0 and at most 2048." : "Use a whole pixel number."}
        </small>
      )}
    </div>
  );
}

const rangeKeys = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowDown",
  "ArrowUp",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

function ReferenceOpacity({
  value,
  disabled,
  onCommit,
}: {
  value: number;
  disabled: boolean;
  onCommit: (opacity: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const pending = useRef<number | null>(null);
  useEffect(() => {
    pending.current = null;
    setDraft(disabled ? null : value);
  }, [value, disabled]);

  function cancel() {
    pending.current = null;
    setDraft(null);
  }

  function commit() {
    const next = pending.current;
    cancel();
    if (!disabled && next !== null && next !== value) onCommit(next);
  }

  return (
    <label className="reference-range">
      <span>Opacity</span>
      <span aria-hidden="true">{draft ?? value}%</span>
      <input
        {...actionAttributes("SetReferenceOpacity")}
        aria-label="Reference opacity"
        aria-valuetext={`${draft ?? value}%`}
        type="range"
        min={0}
        max={100}
        step={1}
        value={draft ?? value}
        onChange={(event) => {
          const next = event.currentTarget.valueAsNumber;
          pending.current = next;
          setDraft(next);
        }}
        onPointerUp={commit}
        onPointerCancel={cancel}
        onBlur={commit}
        onKeyUp={(event) => {
          if (rangeKeys.has(event.key)) commit();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && pending.current !== null) {
            event.preventDefault();
            event.stopPropagation();
            cancel();
          }
        }}
      />
    </label>
  );
}

type TransformFields = Partial<
  Pick<RefImage, "x" | "y" | "scale" | "rotation" | "flipH" | "flipV" | "placement">
>;

function ReferenceSettings({
  spriteId,
  reference,
  index,
  count,
  imageReady,
  disabled,
  onEdit,
  onMakePalette,
}: {
  spriteId: string;
  reference: RefImage;
  index: number;
  count: number;
  imageReady: boolean;
  disabled: boolean;
  onEdit: ReferencesPanelProps["onEdit"];
  onMakePalette: ReferencesPanelProps["onMakePalette"];
}) {
  const target = { spriteId, referenceId: reference.id };
  const locked = disabled || reference.locked;
  function transform(fields: TransformFields, label: string) {
    onEdit({ type: "SetReferenceTransform", params: { ...target, ...fields } }, label);
  }
  function reorder(to: number) {
    onEdit({ type: "ReorderReferences", params: { ...target, index: to } }, "Reorder reference");
  }
  const lockLabel = reference.locked ? "Unlock reference" : "Lock reference";
  const visibilityLabel = reference.visible ? "Hide reference" : "Show reference";

  return (
    <>
      <div className="reference-actions">
        <button
          type="button"
          aria-label={lockLabel}
          disabled={disabled}
          {...actionButton("LockReference", () =>
            onEdit(
              { type: "LockReference", params: { ...target, locked: !reference.locked } },
              lockLabel,
            ),
          )}
        >
          {reference.locked ? "Unlock" : "Lock"}
        </button>
        <button
          type="button"
          aria-label={visibilityLabel}
          disabled={locked}
          {...actionButton("SetReferenceVisibility", () =>
            onEdit(
              {
                type: "SetReferenceVisibility",
                params: { ...target, visible: !reference.visible },
              },
              visibilityLabel,
            ),
          )}
        >
          {reference.visible ? "Hide" : "Show"}
        </button>
        <button
          type="button"
          aria-label="Move reference up"
          disabled={locked || index === count - 1}
          {...actionButton("ReorderReferences", () => reorder(index + 1))}
        >
          ↑
        </button>
        <button
          type="button"
          aria-label="Move reference down"
          disabled={locked || index === 0}
          {...actionButton("ReorderReferences", () => reorder(index - 1))}
        >
          ↓
        </button>
      </div>
      <fieldset className="reference-fields" aria-label="Reference settings" disabled={locked}>
        <label className="reference-select">
          Placement
          <select
            {...actionAttributes("SetReferenceTransform")}
            aria-label="Reference placement"
            value={reference.placement}
            onChange={(event) =>
              transform(
                { placement: event.currentTarget.value as RefImage["placement"] },
                "Place reference",
              )
            }
          >
            <option value="below">{placementLabels.below}</option>
            <option value="above">{placementLabels.above}</option>
            <option value="side">{placementLabels.side}</option>
          </select>
        </label>
        <div className="reference-coordinates">
          {coordinates.map(({ field, label, action }) => (
            <ReferenceNumber
              key={`${field}:${reference[field]}:${locked}`}
              label={label}
              value={reference[field]}
              onCommit={(value) => transform({ [field]: value }, action)}
            />
          ))}
        </div>
        <div className="reference-actions">
          <button
            type="button"
            {...actionButton("SetReferenceTransform", () => {
              const rotation = ((reference.rotation + 90) % 360) as RefImage["rotation"];
              transform({ rotation }, "Rotate reference");
            })}
          >
            Rotate 90°
          </button>
          <button
            type="button"
            aria-pressed={reference.flipH}
            {...actionButton("SetReferenceTransform", () =>
              transform({ flipH: !reference.flipH }, "Flip reference horizontally"),
            )}
          >
            Flip H
          </button>
          <button
            type="button"
            aria-pressed={reference.flipV}
            {...actionButton("SetReferenceTransform", () =>
              transform({ flipV: !reference.flipV }, "Flip reference vertically"),
            )}
          >
            Flip V
          </button>
        </div>
        <ReferenceOpacity
          value={reference.opacity}
          disabled={locked}
          onCommit={(opacity) =>
            onEdit(
              { type: "SetReferenceOpacity", params: { ...target, opacity } },
              "Set reference opacity",
            )
          }
        />
        <div className="reference-actions">
          <button
            type="button"
            disabled={!imageReady}
            {...actionButton("referencePalette", () => onMakePalette(reference.id))}
          >
            Make palette from reference
          </button>
          <button
            type="button"
            aria-label="Delete reference"
            {...actionButton("RemoveReference", () =>
              onEdit({ type: "RemoveReference", params: target }, "Delete reference"),
            )}
          >
            Delete
          </button>
        </div>
      </fieldset>
    </>
  );
}

function previewPixels(image: RasterImage, tint: RefImage["tintMode"]): ImageData {
  const { width, height, data } = image;
  if (!(data.buffer instanceof ArrayBuffer)) throw new Error("Invalid preview pixels");
  if (!tint || tint === "none") {
    return new ImageData(
      new Uint8ClampedArray(data.buffer, data.byteOffset, data.length),
      width,
      height,
    );
  }
  const pixels = new Uint8ClampedArray(data);
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const [red, green, blue] = tintReference(
      tint,
      pixels[offset] ?? 0,
      pixels[offset + 1] ?? 0,
      pixels[offset + 2] ?? 0,
    );
    pixels[offset] = red;
    pixels[offset + 1] = green;
    pixels[offset + 2] = blue;
  }
  return new ImageData(pixels, width, height);
}

function SideReferenceImage({
  reference,
  image,
  zoom,
}: {
  reference: RefImage;
  image: RasterImage;
  zoom: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const { tintMode, rotation, flipH, flipV, opacity } = reference;
  const { width: sourceWidth, height: sourceHeight } = reference.sourceInfo;
  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    try {
      if (image.width !== sourceWidth || image.height !== sourceHeight)
        throw new Error("Preview dimensions do not match the reference");
      const context = surface.getContext("2d");
      if (!context) throw new Error("Preview canvas is unavailable");
      context.imageSmoothingEnabled = false;
      context.putImageData(previewPixels(image, tintMode), 0, 0);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [image, sourceWidth, sourceHeight, tintMode]);

  const swapped = rotation === 90 || rotation === 270;
  const [width, height] = swapped ? [sourceHeight, sourceWidth] : [sourceWidth, sourceHeight];
  return (
    <>
      <div
        className="reference-preview-stage"
        hidden={failed}
        style={{
          width:
            zoom === "fit" ? `min(100cqw, ${(100 * width) / height}cqh)` : width * Number(zoom),
          aspectRatio: `${width} / ${height}`,
        }}
      >
        <canvas
          ref={canvas}
          width={sourceWidth}
          height={sourceHeight}
          role="img"
          aria-label={`${reference.name} reference preview`}
          style={{
            width: swapped ? "100cqh" : "100%",
            height: swapped ? "100cqw" : "100%",
            opacity: opacity / 100,
            transform: `translate(-50%, -50%) scale(${flipH ? -1 : 1}, ${flipV ? -1 : 1}) rotate(${rotation}deg)`,
          }}
        />
      </div>
      {failed && (
        <p className="reference-message" role="status">
          Reference preview unavailable.
        </p>
      )}
    </>
  );
}

function SideReference({
  reference,
  image,
}: {
  reference: RefImage;
  image: RasterImage | undefined;
}) {
  const [zoom, setZoom] = useState("fit");
  const [height, setHeight] = useState(176);
  return (
    <section className="reference-preview" aria-label="Side reference">
      <div className="reference-preview-details">
        <h2>Side preview</h2>
        <p className="reference-preview-name" title={reference.name}>
          {reference.name}
        </p>
        <div className="reference-preview-controls">
          <label className="reference-select">
            Zoom
            <select
              aria-label="Reference preview zoom"
              disabled={!image}
              value={zoom}
              onChange={(event) => setZoom(event.currentTarget.value)}
            >
              <option value="fit">Fit</option>
              <option value="1">100%</option>
              <option value="2">200%</option>
              <option value="4">400%</option>
            </select>
          </label>
          <label className="reference-range">
            <span>Height</span>
            <span aria-hidden="true">{height}px</span>
            <input
              aria-label="Reference preview height"
              aria-valuetext={`${height} pixels`}
              type="range"
              min={112}
              max={416}
              step={16}
              value={height}
              onChange={(event) => setHeight(event.currentTarget.valueAsNumber)}
            />
          </label>
        </div>
      </div>
      <section
        className="reference-preview-viewport"
        aria-label="Side preview image; scroll to see more at higher zoom"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: Native keyboard scrolling needs a focusable viewport.
        tabIndex={0}
        style={{ height }}
      >
        {image ? (
          <SideReferenceImage
            key={reference.assetId}
            reference={reference}
            image={image}
            zoom={zoom}
          />
        ) : (
          <p className="reference-message" role="status">
            Reference preview unavailable.
          </p>
        )}
      </section>
    </section>
  );
}

export function SideReferenceViewer({
  references,
  images,
  selectedId,
  hidden,
}: {
  references: readonly RefImage[];
  images: ReadonlyMap<string, RasterImage>;
  selectedId: string | null;
  hidden: boolean;
}) {
  if (hidden) return null;
  let side: RefImage | undefined;
  for (const reference of references) {
    if (!reference.visible || reference.placement !== "side") continue;
    side = reference;
    if (reference.id === selectedId) break;
  }
  return side ? (
    <SideReference key={side.id} reference={side} image={images.get(side.assetId)} />
  ) : null;
}

export function ReferencesPanel({
  spriteId,
  references,
  images,
  selectedId,
  hidden,
  disabled = false,
  busy = false,
  compare,
  editingOnCanvas,
  onSelect,
  onAdd,
  onEdit,
  onEditOnCanvas,
  onToggleHidden,
  onCompare,
  onMakePalette,
}: ReferencesPanelProps) {
  const title = useId();
  const selectedIndex = references.findIndex(({ id }) => id === selectedId);
  const selected = references[selectedIndex];
  const topFirst = references.slice().reverse();
  const canEditOnCanvas =
    !hidden && selected?.visible && !selected.locked && selected.placement !== "side";
  const canCompare =
    !hidden &&
    references.some(
      (reference) => reference.visible && reference.opacity > 0 && images.has(reference.assetId),
    );
  const editDisabled = disabled || busy;
  return (
    <section className="panel-section references-panel" aria-labelledby={title}>
      <div className="references-heading">
        <h3 id={title}>References</h3>
        <button
          className="reference-add"
          type="button"
          disabled={editDisabled}
          {...actionButton("addReference", onAdd)}
        >
          <Icon name="plus" /> Add reference
        </button>
      </div>
      {references.length === 0 ? (
        <p className="reference-hint">
          Drop a PNG on the canvas, paste it, or choose Add reference.
        </p>
      ) : (
        <>
          <div className="reference-actions">
            <button
              type="button"
              aria-label={hidden ? "Show all references" : "Hide all references"}
              title="R"
              {...actionButton("references", onToggleHidden)}
            >
              {hidden ? "Show all" : "Hide all"}
            </button>
            <button
              type="button"
              aria-pressed={compare !== null}
              disabled={compare === null && !canCompare}
              {...actionButton("referenceView", () => onCompare(compare === null ? 50 : null))}
            >
              Compare
            </button>
          </div>
          {compare !== null && (
            <label className="reference-range">
              <span>Compare split</span>
              <span aria-hidden="true">{compare}%</span>
              <input
                {...actionAttributes("referenceView")}
                aria-label="Compare split"
                aria-valuetext={`${compare}% drawing, ${100 - compare}% references`}
                type="range"
                min={0}
                max={100}
                step={1}
                value={compare}
                disabled={!canCompare}
                onChange={(event) =>
                  runAction("referenceView", () => onCompare(event.currentTarget.valueAsNumber))
                }
              />
            </label>
          )}
          <ul className="reference-list" aria-label="Reference images">
            {topFirst.map((reference) => (
              <li key={reference.id}>
                <button
                  type="button"
                  className="reference-choice"
                  aria-pressed={reference.id === selectedId}
                  {...actionButton("referenceView", () => onSelect(reference.id))}
                >
                  <span className="reference-choice-name">{reference.name}</span>
                  <small>
                    {placementLabels[reference.placement]}
                    {reference.visible ? "" : " · Hidden"}
                    {reference.locked ? " · Locked" : ""}
                  </small>
                </button>
              </li>
            ))}
          </ul>
          {(editingOnCanvas || canEditOnCanvas) && (
            <button
              type="button"
              className="reference-edit-canvas"
              aria-pressed={editingOnCanvas}
              disabled={editDisabled && !editingOnCanvas}
              {...actionButton("referenceView", onEditOnCanvas)}
            >
              {editingOnCanvas ? "Done editing reference" : "Edit on canvas"}
            </button>
          )}
          {selected ? (
            <ReferenceSettings
              key={JSON.stringify([spriteId, selected.id])}
              spriteId={spriteId}
              reference={selected}
              index={selectedIndex}
              count={references.length}
              imageReady={images.has(selected.assetId)}
              disabled={editDisabled}
              onEdit={onEdit}
              onMakePalette={onMakePalette}
            />
          ) : (
            <p className="reference-hint">Select a reference to edit it.</p>
          )}
        </>
      )}
      {busy && (
        <p className="reference-hint" role="status">
          Loading reference…
        </p>
      )}
    </section>
  );
}
