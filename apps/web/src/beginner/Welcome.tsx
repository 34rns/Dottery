import { useId, useLayoutEffect, useRef } from "react";
import { actionButton, type UIActionId } from "../actions/registry.js";
import { Icon } from "../Icon.js";
import "./starter.css";

export type WelcomeAction = "image" | "animation" | "sheet" | "reference" | "open" | "tour";
const welcomeActions = {
  image: "createProject",
  animation: "animationQuickStart",
  sheet: "sheetExport",
  reference: "addReference",
  open: "openProject",
  tour: "tour",
} as const satisfies Record<WelcomeAction, UIActionId>;

const choices = [
  { action: "image", label: "New image", icon: "pencil" },
  { action: "animation", label: "New animation", icon: "gradient" },
  { action: "sheet", label: "New sprite sheet", icon: "grid" },
  { action: "reference", label: "Start from a reference image", icon: "picker" },
  { action: "open", label: "Open project", icon: "rectangle" },
  { action: "tour", label: "Take the tour", icon: "help" },
] as const;

export function Welcome({
  onAction,
  onClose,
  onPro,
}: {
  onAction: (action: WelcomeAction) => void;
  onClose: () => void;
  onPro: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const hint = useId();
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const opener = document.activeElement;
    node.showModal();
    return () => {
      node.close();
      if (opener instanceof HTMLElement)
        (opener.closest("details")?.querySelector("summary") ?? opener).focus();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className="starter-dialog starter-welcome"
      aria-labelledby={title}
      aria-describedby={hint}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="starter-welcome-header">
        <div>
          <h2 id={title}>Welcome to Dottery</h2>
          <p id={hint}>What would you like to make?</p>
        </div>
        <svg
          aria-hidden="true"
          viewBox="0 0 76 36"
          width="152"
          height="72"
          shapeRendering="crispEdges"
        >
          <rect width="76" height="36" fill="#282336" />
          <path d="M57 6h8v2h2v7h-2v2h-8v-2h-2V8h2z" fill="#e9a16c" />
          <path d="M0 24h8v-3h8v-4h8v3h6v4h10v-3h7v-3h6v-2h6v4h9v4h8v9H0z" fill="#564254" />
          <path d="M9 26h2v-6h-3v-3h2v-3h2v-3h2v3h2v3h2v3h-3v6h5v4H5v-4z" fill="#58726b" />
          <path d="M0 29h23v-2h19v1h12v-3h22v11H0z" fill="#364c4c" />
          <path d="M0 32h20v2h15v-3h16v2h25v3H0z" fill="#273639" />
          <path d="M27 26h2v-5h-2v-7h2v-2h7v2h2v8h-2v5h-3v-3h-2v3h-4z" fill="#1b2029" />
          <path d="M29 14h7v5h-7zm0 6h7v3h-7z" fill="#ad6c51" />
          <path d="M31 15h4v3h-4zm9 3h4v5h-4z" fill="#ffdc9e" />
          <path d="M41 17h2v1h-2zm-2 6h6v1h-6z" fill="#e9a16c" />
          <path d="M48 7h1v1h-1zM22 7h1v1h-1zM6 8h1v1H6zM69 12h1v1h-1z" fill="#b28f98" />
        </svg>
      </header>

      <div className="starter-choices">
        {choices.map(({ action, label, icon }) => (
          <button
            key={action}
            className={action === "image" ? "starter-choice-primary" : undefined}
            type="button"
            {...actionButton(welcomeActions[action], () => onAction(action))}
          >
            <Icon name={icon} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <footer className="starter-actions">
        <button type="button" {...actionButton("mode", onPro)}>
          Switch to Pro
        </button>
        <button className="starter-secondary" type="button" {...actionButton("welcome", onClose)}>
          Continue to editor
        </button>
      </footer>
    </dialog>
  );
}
