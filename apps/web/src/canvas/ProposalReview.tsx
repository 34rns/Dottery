import type { CanvasProposal } from "@dottery/core";
import { actionButton } from "../actions/registry.js";
import type { ProposalPreviewMode } from "./proposal-preview.js";

const views: Record<ProposalPreviewMode, string> = {
  ghost: "Ghost",
  before: "Before",
  after: "After",
};

export function ProposalReview({
  proposal,
  target,
  preview,
  mode,
  activeFrame,
  disabled,
  pending,
  error,
  onView,
  onMode,
  onDecide,
}: {
  proposal: CanvasProposal;
  target: string;
  preview: boolean;
  mode: ProposalPreviewMode;
  activeFrame: boolean;
  disabled: boolean;
  pending: boolean;
  error: string | null;
  onView: (() => void) | null;
  onMode: (mode: ProposalPreviewMode) => void;
  onDecide: (accept: boolean) => void;
}) {
  return (
    <section className="canvas-review-card" aria-label="AI change proposal">
      <h2>{proposal.label}</h2>
      <p role="status">
        {pending
          ? "Confirming decision…"
          : activeFrame && preview
            ? "Read-only AI proposal"
            : target}
      </p>
      {activeFrame ? (
        preview ? (
          <fieldset className="canvas-review-buttons" aria-label="Compare proposal">
            {Object.entries(views).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={mode === key}
                {...actionButton("aiProposalPreview", () => onMode(key as ProposalPreviewMode))}
              >
                {label}
              </button>
            ))}
          </fieldset>
        ) : (
          <p>Exact preview unavailable.</p>
        )
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      <div className="canvas-review-buttons">
        {!activeFrame && onView ? (
          <button type="button" {...actionButton("aiProposalPreview", onView)}>
            View target
          </button>
        ) : null}
        <button
          type="button"
          disabled={disabled || !preview}
          {...actionButton("aiDecideProposal", () => onDecide(true))}
        >
          Accept
        </button>
        <button
          type="button"
          disabled={disabled}
          {...actionButton("aiDecideProposal", () => onDecide(false))}
        >
          Reject
        </button>
      </div>
    </section>
  );
}
