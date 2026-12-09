import { useEffect, useId, useRef } from "react";
import { actionButton } from "../actions/registry.js";
import type { RecoveryRecord } from "./record.js";
import "./recovery.css";

type RecoveryDialogProps = {
  record?: RecoveryRecord;
  error: string | null;
  busy: boolean;
  canDiscard: boolean;
  onRestore: () => void;
  onDiscard: () => void;
  onRetry: () => void;
  onContinue: () => void;
};

export function RecoveryDialog({
  record,
  error,
  busy,
  canDiscard,
  onRestore,
  onDiscard,
  onRetry,
  onContinue,
}: RecoveryDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null),
    first = useRef<HTMLButtonElement>(null),
    alert = useRef<HTMLParagraphElement>(null);
  const title = useId(),
    hint = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    first.current?.focus();
    return () => element?.close();
  }, []);
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);
  return (
    <dialog
      ref={dialog}
      className="recovery-dialog"
      aria-labelledby={title}
      aria-describedby={hint}
      onCancel={(event) => event.preventDefault()}
    >
      <h2 id={title}>Recover your project</h2>
      <p id={hint}>
        Choose Restore or Discard to continue. Escape leaves this choice open and keeps the recovery
        file.
      </p>
      {record && (
        <p>
          Restore the project saved {new Date(record.savedAt).toLocaleString()}? It opens with a
          fresh undo history.
        </p>
      )}
      {error && (
        <p className="recovery-error" role="alert" tabIndex={-1} ref={alert}>
          {error}
        </p>
      )}
      <p>
        Browser recovery is local to this browser. Use Save project for a native file you can keep.
      </p>
      <div className="recovery-actions" aria-busy={busy}>
        {record ? (
          <button
            ref={first}
            type="button"
            disabled={busy}
            {...actionButton("recovery", onRestore)}
          >
            Restore project
          </button>
        ) : (
          <button ref={first} type="button" disabled={busy} {...actionButton("recovery", onRetry)}>
            Retry recovery
          </button>
        )}
        {canDiscard && (
          <button type="button" disabled={busy} {...actionButton("recovery", onDiscard)}>
            Discard recovery
          </button>
        )}
        {record && error && (
          <button type="button" disabled={busy} {...actionButton("recovery", onRetry)}>
            Retry recovery
          </button>
        )}
        {!record && (
          <button type="button" disabled={busy} {...actionButton("recovery", onContinue)}>
            Continue without recovery
          </button>
        )}
      </div>
      {!record && (
        <p>Continuing keeps any stored recovery file and disables autosave for this session.</p>
      )}
    </dialog>
  );
}
