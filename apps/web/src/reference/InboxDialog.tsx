import { useEffect, useId, useRef, useState } from "react";
import { actionButton } from "../actions/registry.js";
import type { InboxAdoption, InboxConnection, InboxItem, InboxMode } from "../document/inbox.js";
import "../files/files.css";

export function InboxDialog({
  inbox,
  spriteId,
  revision,
  disabled,
  onAdopt,
  onClose,
}: {
  inbox: InboxConnection;
  spriteId: string;
  revision: number;
  disabled: boolean;
  onAdopt: (reply: InboxAdoption) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const action = useRef<AbortController | null>(null);
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [adoptError, setAdoptError] = useState<string | null>(null);
  const [adopting, setAdopting] = useState(false);
  const title = useId();

  useEffect(() => {
    const node = dialog.current;
    const opener = document.activeElement;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    node?.showModal();
    async function refresh() {
      try {
        const listed = await inbox.list(controller.signal);
        if (controller.signal.aborted) return;
        setItems(listed);
        setListError(null);
      } catch {
        if (controller.signal.aborted) return;
        setListError("The Inbox is unavailable. Check the daemon connection and inbox setting.");
      }
      timer = setTimeout(() => void refresh(), 1500);
    }
    void refresh();
    return () => {
      controller.abort();
      action.current?.abort();
      clearTimeout(timer);
      node?.close();
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, [inbox]);

  async function adopt(itemId: string, mode: InboxMode) {
    if (disabled || action.current) return;
    const controller = new AbortController();
    action.current = controller;
    setAdopting(true);
    setAdoptError(null);
    try {
      const reply = await inbox.adopt(itemId, spriteId, mode, revision, controller.signal);
      if (!controller.signal.aborted) onAdopt(reply);
    } catch (error) {
      if (!controller.signal.aborted)
        setAdoptError(error instanceof Error ? error.message : "Could not adopt this image.");
    } finally {
      action.current = null;
      if (!controller.signal.aborted) setAdopting(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="reference-inbox-dialog"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!action.current) onClose();
      }}
    >
      <header>
        <h2 id={title}>Inbox</h2>
        <button type="button" disabled={adopting} {...actionButton("closeDialog", onClose)}>
          Close
        </button>
      </header>
      <p>Choose an image to add to the shared project. The original file stays in the inbox.</p>
      {listError ? <p role="alert">{listError}</p> : null}
      {adoptError ? <p role="alert">{adoptError}</p> : null}
      {adopting ? <p role="status">Adding image…</p> : null}
      {!listError && !items?.length ? (
        <p role="status">
          {items
            ? "No images yet. Put a PNG, JPEG, WebP or GIF in the daemon’s inbox folder."
            : "Looking for images…"}
        </p>
      ) : null}
      {items?.length ? (
        <ul aria-label="Inbox images">
          {items.map((item) => (
            <li key={item.id}>
              <span>{item.name}</span>
              <small>{Math.ceil(item.size / 1024)} KiB</small>
              <fieldset>
                <legend className="sr-only">{item.name}</legend>
                <button
                  type="button"
                  disabled={disabled || adopting || !!listError}
                  {...actionButton("adoptInbox", () => void adopt(item.id, "asReference"))}
                >
                  Add as reference
                </button>
                <button
                  type="button"
                  disabled={disabled || adopting || !!listError}
                  {...actionButton("adoptInbox", () => void adopt(item.id, "asSprite"))}
                >
                  Add as sprite
                </button>
              </fieldset>
            </li>
          ))}
        </ul>
      ) : null}
    </dialog>
  );
}
