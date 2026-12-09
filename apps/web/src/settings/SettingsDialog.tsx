import { useEffect, useId, useRef, useState } from "react";
import { actionAttributes, actionButton, runAction } from "../actions/registry.js";
import { shortcutRegistry } from "../shortcuts/registry.js";
import {
  defaultPreferences,
  type EditorPreferences,
  parsePreferences,
  shortcutActions,
} from "./model.js";
import "./settings.css";

export type SettingsDialogProps = {
  preferences: EditorPreferences;
  onSave: (preferences: EditorPreferences) => void | Promise<void>;
  onClose: () => void;
};

function draftOf(preferences: EditorPreferences) {
  return {
    ...preferences,
    shortcuts: { ...preferences.shortcuts },
    newWidth: String(preferences.newWidth),
    newHeight: String(preferences.newHeight),
    autosaveSeconds: String(preferences.autosaveSeconds),
  };
}

export function SettingsDialog({ preferences, onSave, onClose }: SettingsDialogProps) {
  const [draft, setDraft] = useState(() => draftOf(preferences));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const firstInput = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const capturedOpener = useRef(false),
    mounted = useRef(false),
    closed = useRef(false),
    submitting = useRef(false);
  const titleId = useId(),
    hintId = useId(),
    recoveryId = useId(),
    shortcutsId = useId();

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
      element?.close();
      const details = opener.current?.closest("details");
      (details?.querySelector("summary") ?? opener.current)?.focus();
    };
  }, []);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  function close() {
    if (closed.current) return;
    closed.current = true;
    onClose();
  }

  function validatedDraft() {
    return parsePreferences({
      ...draft,
      newWidth: draft.newWidth.trim() === "" ? Number.NaN : Number(draft.newWidth),
      newHeight: draft.newHeight.trim() === "" ? Number.NaN : Number(draft.newHeight),
      autosaveSeconds:
        draft.autosaveSeconds.trim() === "" ? Number.NaN : Number(draft.autosaveSeconds),
    });
  }

  async function save() {
    if (submitting.current || closed.current) return;
    try {
      const next = validatedDraft();
      submitting.current = true;
      setError(null);
      setSaving(true);
      await onSave(next);
      if (mounted.current && !closed.current) close();
    } catch (cause) {
      if (mounted.current && !closed.current) {
        setError(cause instanceof Error ? cause.message : "Could not save settings.");
      }
    } finally {
      submitting.current = false;
      if (mounted.current && !closed.current) setSaving(false);
    }
  }

  function edit(
    key:
      | "newWidth"
      | "newHeight"
      | "autosaveSeconds"
      | "pixelGridColor"
      | "guideColor"
      | "checkerLight"
      | "checkerDark",
    value: string,
  ) {
    setDraft((old) => ({ ...old, [key]: value }));
    setError(null);
  }

  const colorFields = [
    ["pixelGridColor", "Pixel grid color"],
    ["guideColor", "Guide color"],
    ["checkerLight", "Light checker color"],
    ["checkerDark", "Dark checker color"],
  ] as const;

  return (
    <dialog
      ref={dialog}
      className="settings-dialog"
      aria-labelledby={titleId}
      aria-describedby={hintId}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form
        noValidate
        aria-busy={saving}
        onSubmit={(event) => {
          event.preventDefault();
          void runAction("preferences", save);
        }}
      >
        <h2 id={titleId}>Settings</h2>
        <p id={hintId} className="settings-hint">
          Changes apply only when you save. Settings are stored in this browser.
        </p>
        <div className="settings-body">
          <fieldset disabled={saving}>
            <legend>Canvas colors</legend>
            <p className="settings-hint">
              Use #RRGGBB or #RRGGBBAA. The default pixel grid also accepts its rgba value.
            </p>
            <div className="settings-fields">
              {colorFields.map(([key, label], index) => (
                <label key={key}>
                  {label}
                  <input
                    ref={index === 0 ? firstInput : undefined}
                    type="text"
                    value={draft[key]}
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(event) => edit(key, event.currentTarget.value)}
                  />
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset disabled={saving}>
            <legend>New sprite defaults</legend>
            <div className="settings-fields">
              {(
                [
                  ["newWidth", "Default width"],
                  ["newHeight", "Default height"],
                ] as const
              ).map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    type="number"
                    min={1}
                    max={2048}
                    step={1}
                    required
                    value={draft[key]}
                    onChange={(event) => edit(key, event.currentTarget.value)}
                  />
                </label>
              ))}
              <label>
                Default color mode
                <select
                  value={draft.newColorMode}
                  onChange={(event) => {
                    const value = event.currentTarget.value as EditorPreferences["newColorMode"];
                    setDraft((old) => ({ ...old, newColorMode: value }));
                    setError(null);
                  }}
                >
                  <option value="rgba">RGBA</option>
                  <option value="indexed">Indexed</option>
                </select>
              </label>
              <label>
                Theme
                <select
                  {...actionAttributes("settings")}
                  value={draft.theme}
                  onChange={(event) => {
                    const value = event.currentTarget.value as EditorPreferences["theme"];
                    setDraft((old) => ({ ...old, theme: value }));
                    setError(null);
                  }}
                >
                  <option value="dark">Dark</option>
                  <option value="light">Light</option>
                  <option value="system">System</option>
                </select>
              </label>
            </div>
          </fieldset>
          <fieldset disabled={saving}>
            <legend>Recovery interval</legend>
            <label>
              Recovery interval (seconds)
              <input
                type="number"
                min={0}
                max={3600}
                step={1}
                required
                value={draft.autosaveSeconds}
                aria-describedby={recoveryId}
                onChange={(event) => edit("autosaveSeconds", event.currentTarget.value)}
              />
            </label>
            <p id={recoveryId} className="settings-hint">
              Save committed edits for recovery in this browser. Restarting offers Restore or
              Discard. Use Save project to keep a native file.
            </p>
            <p className="settings-hint">Use 0 for off, or 10–3600 seconds.</p>
          </fieldset>
          <fieldset disabled={saving} aria-describedby={shortcutsId}>
            <legend>Keyboard shortcuts</legend>
            <p id={shortcutsId} className="settings-hint">
              Type a key such as B or a binding such as Ctrl+Z. Ctrl also uses Command on Mac. Shift
              requires a letter. Tool and canvas shortcuts apply with canvas focus; browser
              navigation and duplicate bindings are reserved.
            </p>
            <div className="settings-fields">
              {shortcutActions.map((action) => (
                <label key={action}>
                  {shortcutRegistry[action].label} shortcut
                  <input
                    type="text"
                    value={draft.shortcuts[action]}
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setDraft((old) => ({
                        ...old,
                        shortcuts: { ...old.shortcuts, [action]: value },
                      }));
                      setError(null);
                    }}
                  />
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        {error ? (
          <p className="settings-error" role="alert" ref={errorRef} tabIndex={-1}>
            {error}
          </p>
        ) : null}
        <div className="settings-actions">
          <button
            type="button"
            disabled={saving}
            {...actionButton("preferences", () => {
              setDraft(draftOf(defaultPreferences()));
              setError(null);
            })}
          >
            Reset defaults
          </button>
          <button type="button" disabled={saving} {...actionButton("closeDialog", close)}>
            Cancel
          </button>
          <button type="submit" {...actionAttributes("preferences")} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
