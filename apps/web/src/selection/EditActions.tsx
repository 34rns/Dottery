import type { TransformOperation } from "@dottery/core/transform";
import { useEffect, useRef, useState } from "react";
import { actionAttributes, actionButton, runAction, type UIActionId } from "../actions/registry.js";

export type EditAction =
  | "cut"
  | "copy"
  | "paste"
  | "paste-internal"
  | "paste-layer"
  | "paste-sprite"
  | "all"
  | "none"
  | "invert"
  | "crop"
  | "trim";
type DialogKind = "scale" | "rotsprite" | "shift";
export const editActionIds = {
  cut: "cut",
  copy: "copy",
  paste: "paste",
  "paste-internal": "paste",
  "paste-layer": "paste",
  "paste-sprite": "paste",
  all: "selection",
  none: "selection",
  invert: "selection",
  crop: "ResizeCanvas",
  trim: "TrimSprite",
} as const satisfies Record<EditAction, UIActionId>;

function TransformDialog({
  kind,
  onPreview,
  onApply,
  onClose,
}: {
  kind: DialogKind;
  onPreview: (operation: TransformOperation | null) => void;
  onApply: (operation: TransformOperation) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [value, setValue] = useState(kind === "scale" ? "2" : kind === "rotsprite" ? "45" : "1");
  const [dy, setDy] = useState("0");
  const [wrap, setWrap] = useState(false);
  const number = Number(value),
    y = Number(dy);
  const valid =
    value.trim() !== "" &&
    Number.isFinite(number) &&
    (kind === "rotsprite"
      ? Math.abs(number) <= 3600
      : Number.isInteger(number) &&
        (kind === "scale"
          ? number >= 1 && number <= 2048
          : Math.abs(number) <= 1000000 &&
            dy.trim() !== "" &&
            Number.isInteger(y) &&
            Math.abs(y) <= 1000000));
  const operation: TransformOperation | null = !valid
    ? null
    : kind === "scale"
      ? { type: "scale", factor: number }
      : kind === "rotsprite"
        ? { type: "rotsprite", degrees: number }
        : { type: "shift", dx: number, dy: y, wrapX: wrap, wrapY: wrap };
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  useEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
      const details = opener.current?.closest("details");
      (details?.querySelector("summary") ?? opener.current)?.focus();
    };
  }, []);
  const encoded = JSON.stringify(operation);
  useEffect(() => {
    previewRef.current(encoded === "null" ? null : JSON.parse(encoded));
  }, [encoded]);
  const title =
    kind === "scale" ? "Integer scale" : kind === "rotsprite" ? "Rotsprite rotate" : "Shift / wrap";
  return (
    <dialog
      ref={ref}
      className="transform-dialog"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (operation) {
            runAction("Transform", () => onApply(operation));
            onClose();
          }
        }}
      >
        <h2>{title}</h2>
        <p className="field-hint">
          Live preview. Selected content stays within the canvas; without a selection, integer scale
          resizes the sprite. A resized sprite preview shows only the current canvas area; Apply
          reveals the full result.
        </p>
        <label>
          {kind === "scale" ? "Factor" : kind === "rotsprite" ? "Degrees" : "Offset X"}
          <input
            autoFocus
            aria-label={
              kind === "scale"
                ? "Scale factor"
                : kind === "rotsprite"
                  ? "Rotation degrees"
                  : "Shift X"
            }
            type="number"
            required
            step={kind === "rotsprite" ? "any" : 1}
            min={kind === "scale" ? 1 : kind === "rotsprite" ? -3600 : -1000000}
            max={kind === "scale" ? 2048 : kind === "rotsprite" ? 3600 : 1000000}
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
          />
        </label>
        {kind === "shift" ? (
          <>
            <label>
              Offset Y
              <input
                aria-label="Shift Y"
                type="number"
                required
                step={1}
                min={-1000000}
                max={1000000}
                value={dy}
                onChange={(event) => setDy(event.currentTarget.value)}
              />
            </label>
            <label className="toggle-row">
              <span>Wrap both axes</span>
              <input
                type="checkbox"
                checked={wrap}
                onChange={(event) => setWrap(event.currentTarget.checked)}
              />
            </label>
          </>
        ) : null}
        {!valid ? (
          <p role="alert">
            Enter a valid {kind === "rotsprite" ? "angle" : "integer"} within the field limits.
          </p>
        ) : null}
        <div className="dialog-actions">
          <button type="button" {...actionButton("closeDialog", onClose)}>
            Cancel
          </button>
          <button type="submit" {...actionAttributes("Transform")} disabled={!operation}>
            Apply transform
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function EditActions({
  enabled,
  undo,
  redo,
  onUndo,
  onRedo,
  onAction,
  onTransform,
  onPreview,
  onCancel,
  internal,
  busy,
}: {
  enabled: boolean;
  undo: boolean;
  redo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onAction: (action: EditAction) => void;
  onTransform: (operation: TransformOperation) => void;
  onPreview: (operation: TransformOperation | null) => void;
  onCancel: () => void;
  internal: boolean;
  busy: boolean;
}) {
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const close = () => {
    if (menu.current) menu.current.open = false;
  };
  const action = (value: EditAction) => {
    close();
    onAction(value);
  };
  const transform = (value: TransformOperation) => {
    close();
    onCancel();
    onTransform(value);
  };
  const open = (kind: DialogKind) => {
    close();
    onCancel();
    setDialog(kind);
  };
  return (
    <>
      <details className="menu-popover" ref={menu}>
        <summary {...actionAttributes("menu")}>Edit</summary>
        <div className="menu-content edit-menu">
          <button
            type="button"
            disabled={!undo}
            {...actionButton("undo", () => {
              close();
              onUndo();
            })}
          >
            Undo <kbd>Ctrl Z</kbd>
          </button>
          <button
            type="button"
            disabled={!redo}
            {...actionButton("redo", () => {
              close();
              onRedo();
            })}
          >
            Redo <kbd>Ctrl Shift Z</kbd>
          </button>
          <hr />
          {(
            [
              ["cut", "Cut"],
              ["copy", "Copy"],
              ["paste", "Paste"],
              ["paste-internal", "Paste internal"],
              ["paste-layer", "Paste as new layer"],
              ["paste-sprite", "Paste as new sprite"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              disabled={!enabled || busy || (id === "paste-internal" && !internal)}
              {...actionButton(editActionIds[id], () => action(id))}
            >
              {label}
            </button>
          ))}
          <hr />
          <button
            type="button"
            disabled={!enabled}
            {...actionButton("Transform", () => transform({ type: "flip", axis: "horizontal" }))}
          >
            Flip horizontal
          </button>
          <button
            type="button"
            disabled={!enabled}
            {...actionButton("Transform", () => transform({ type: "flip", axis: "vertical" }))}
          >
            Flip vertical
          </button>
          <button
            type="button"
            disabled={!enabled}
            {...actionButton("Transform", () => transform({ type: "rotate", degrees: 90 }))}
          >
            Rotate 90°
          </button>
          <button
            type="button"
            disabled={!enabled}
            {...actionButton("Transform", () => open("scale"))}
          >
            Integer scale…
          </button>
          <button
            type="button"
            disabled={!enabled}
            {...actionButton("Transform", () => open("rotsprite"))}
          >
            Rotsprite rotate…
          </button>
          <button
            type="button"
            disabled={!enabled}
            {...actionButton("Transform", () => open("shift"))}
          >
            Shift / wrap…
          </button>
          <hr />
          {(
            [
              ["all", "Select all"],
              ["none", "Select none"],
              ["invert", "Invert selection"],
              ["crop", "Crop to selection"],
              ["trim", "Trim sprite"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              disabled={!enabled}
              {...actionButton(editActionIds[id], () => action(id))}
            >
              {label}
            </button>
          ))}
        </div>
      </details>
      {dialog ? (
        <TransformDialog
          kind={dialog}
          onPreview={onPreview}
          onApply={onTransform}
          onClose={() => {
            onPreview(null);
            setDialog(null);
          }}
        />
      ) : null}
    </>
  );
}
