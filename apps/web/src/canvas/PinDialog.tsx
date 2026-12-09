import type { CanvasPin } from "@dottery/core";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { actionAttributes, actionButton } from "../actions/registry.js";
import type { DirtyRect } from "./composite.js";
import { pinLabels } from "./pins.js";

type Draft = { region: DirtyRect; frame: number; width: number; height: number };
type PinFields = DirtyRect & Pick<CanvasPin, "label" | "tag">;
type PinDialogProps = { disabled: boolean; onClose: () => void } & (
  | { draft: Draft; onAdd: (pin: PinFields) => void }
  | {
      pins: readonly CanvasPin[];
      selectedId: string | null;
      error: string | null;
      onResolve: (id: string) => void;
      onClear: () => void;
    }
);

const fields = [
  ["x", "X", 0, "width"],
  ["y", "Y", 0, "height"],
  ["width", "Width", 1, "width"],
  ["height", "Height", 1, "height"],
] as const;

export function PinDialog(props: PinDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const title = useId();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    (node?.querySelector("select") ?? heading.current)?.focus();
    return () => node?.close();
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!("draft" in props) || props.disabled) return;
    const data = new FormData(event.currentTarget);
    const value = (key: string) => Number(data.get(key) ?? Number.NaN);
    const x = value("x");
    const y = value("y");
    const width = value("width");
    const height = value("height");
    const label = data.get("label");
    const tag = String(data.get("tag") ?? "").trim();
    if (
      ![x, y, width, height].every(Number.isSafeInteger) ||
      x < 0 ||
      y < 0 ||
      width < 1 ||
      height < 1 ||
      x + width > props.draft.width ||
      y + height > props.draft.height
    ) {
      setError("Use whole pixels and keep the pin inside the sprite.");
      return;
    }
    if (typeof label !== "string" || !Object.hasOwn(pinLabels, label) || tag.length > 40) {
      setError("Choose a preset and keep the short tag to 40 characters.");
      return;
    }
    try {
      props.onAdd({
        x,
        y,
        width,
        height,
        label: label as CanvasPin["label"],
        ...(tag ? { tag } : {}),
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add the canvas pin.");
    }
  }

  const draft = "draft" in props ? props.draft : null;
  const { disabled, onClose } = props;
  const selected = "pins" in props && props.pins.find(({ id }) => id === props.selectedId);
  const pins =
    "pins" in props
      ? selected
        ? [selected, ...props.pins.filter(({ id }) => id !== selected.id)]
        : props.pins
      : [];

  return (
    <dialog
      className="canvas-pin-dialog"
      ref={dialog}
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id={title} ref={heading} tabIndex={-1}>
        {draft ? "Add canvas pin" : "Canvas pins"}
      </h2>
      {draft ? (
        <form onSubmit={submit}>
          <p>Frame {draft.frame + 1} · Sprite coordinates</p>
          <label>
            Preset label
            <select {...actionAttributes("canvasPinView")} name="label" required defaultValue="">
              <option value="" disabled>
                Choose a preset
              </option>
              {Object.entries(pinLabels).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Short tag (optional)
            <input {...actionAttributes("canvasPinView")} name="tag" type="text" maxLength={40} />
          </label>
          <div className="canvas-pin-fields">
            {fields.map(([name, label, minimum, axis]) => (
              <label key={name}>
                {label}
                <input
                  {...actionAttributes("canvasPinView")}
                  name={name}
                  type="number"
                  step={1}
                  min={minimum}
                  max={draft[axis] - (minimum === 0 ? 1 : 0)}
                  defaultValue={draft.region[name]}
                  required
                />
              </label>
            ))}
          </div>
          {error ? <p role="alert">{error}</p> : null}
          <div className="canvas-review-buttons">
            <button type="button" {...actionButton("closeDialog", onClose)}>
              Cancel
            </button>
            <button type="submit" disabled={disabled} {...actionAttributes("AddCanvasPin")}>
              Add pin
            </button>
          </div>
        </form>
      ) : "pins" in props ? (
        <>
          {props.error ? <p role="alert">{props.error}</p> : null}
          {pins.length ? (
            <ul className="canvas-pin-list">
              {pins.map(({ id, label, tag, frame, x, y, width, height, resolved, note }) => (
                <li key={id} data-selected={id === props.selectedId || undefined}>
                  <div>
                    <strong>{pinLabels[label]}</strong>
                    {tag ? <span> · {tag}</span> : null}
                    <p>
                      Frame {frame + 1} · ({x}, {y}) · {width} × {height} px
                    </p>
                    {note ? <p>{note}</p> : null}
                  </div>
                  {resolved ? (
                    <small>Resolved</small>
                  ) : (
                    <button
                      type="button"
                      disabled={disabled}
                      {...actionButton("ResolveCanvasPin", () => props.onResolve(id))}
                    >
                      Mark resolved
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p>No pins on this sprite.</p>
          )}
          <div className="canvas-review-buttons">
            {pins.length ? (
              <button
                type="button"
                disabled={disabled}
                {...actionButton("ClearCanvasPins", props.onClear)}
              >
                Clear all pins
              </button>
            ) : null}
            <button type="button" {...actionButton("closeDialog", onClose)}>
              Close
            </button>
          </div>
        </>
      ) : null}
    </dialog>
  );
}
