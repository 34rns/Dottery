import { useEffect, useId, useRef, useState } from "react";
import { actionAttributes, actionButton } from "../actions/registry.js";
import type { EditorPreferences } from "../settings/model.js";
import "./files.css";

export function NewSpriteDialog({
  preferences,
  onCreate,
  onClose,
}: {
  preferences: EditorPreferences;
  onCreate: (options: {
    name: string;
    width: number;
    height: number;
    colorMode: "rgba" | "indexed";
  }) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const captured = useRef(false);
  const [name, setName] = useState("Untitled sprite");
  const [width, setWidth] = useState(String(preferences.newWidth));
  const [height, setHeight] = useState(String(preferences.newHeight));
  const [colorMode, setColorMode] = useState(preferences.newColorMode);
  const [error, setError] = useState<string | null>(null);
  const title = useId();
  useEffect(() => {
    if (!captured.current) {
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      captured.current = true;
    }
    const node = dialog.current;
    node?.showModal();
    node?.querySelector("input")?.focus();
    return () => {
      node?.close();
      (opener.current?.closest("details")?.querySelector("summary") ?? opener.current)?.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="new-sprite-dialog"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          try {
            if (
              ![width, height].every(
                (value) => /^\d+$/u.test(value) && Number(value) >= 1 && Number(value) <= 2048,
              )
            )
              throw new Error("Use whole dimensions from 1 to 2048.");
            onCreate({
              name: name.trim(),
              width: Number(width),
              height: Number(height),
              colorMode,
            });
            onClose();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not create sprite.");
          }
        }}
      >
        <h2 id={title}>New sprite</h2>
        <label>
          Name
          <input
            value={name}
            maxLength={256}
            required
            onChange={(event) => setName(event.currentTarget.value)}
          />
        </label>
        <div className="new-sprite-dimensions">
          <label>
            Width
            <input
              type="number"
              min={1}
              max={2048}
              step={1}
              required
              value={width}
              onChange={(event) => setWidth(event.currentTarget.value)}
            />
          </label>
          <label>
            Height
            <input
              type="number"
              min={1}
              max={2048}
              step={1}
              required
              value={height}
              onChange={(event) => setHeight(event.currentTarget.value)}
            />
          </label>
        </div>
        <label>
          Color mode
          <select
            value={colorMode}
            onChange={(event) => setColorMode(event.currentTarget.value as "rgba" | "indexed")}
          >
            <option value="rgba">RGBA</option>
            <option value="indexed">Indexed</option>
          </select>
        </label>
        {error ? <p role="alert">{error}</p> : null}
        <div className="new-sprite-actions">
          <button type="button" {...actionButton("closeDialog", onClose)}>
            Cancel
          </button>
          <button type="submit" {...actionAttributes("AddSprite")}>
            Create sprite
          </button>
        </div>
      </form>
    </dialog>
  );
}
