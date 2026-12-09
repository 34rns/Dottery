import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { actionButton } from "../actions/registry.js";
import "./tour.css";

export type TourAction = "draw" | "color" | "undo" | "layer" | "frame" | "play" | "export";

const tourSteps: readonly { action: TourAction; title: string; instruction: string }[] = [
  {
    action: "draw",
    title: "Draw a mark",
    instruction: "Choose Pencil, then click or drag on the canvas.",
  },
  {
    action: "color",
    title: "Change color",
    instruction: "Choose a different swatch in the Color panel. Open View panels if needed.",
  },
  {
    action: "undo",
    title: "Undo your mark",
    instruction: "Select Undo above the canvas to remove your last edit.",
  },
  {
    action: "layer",
    title: "Add a layer",
    instruction: "Select Add layer in Layers to keep your next marks separate.",
  },
  {
    action: "frame",
    title: "Add a frame",
    instruction: "Select New empty frame in the timeline. Close panels if they cover it.",
  },
  {
    action: "play",
    title: "Play your animation",
    instruction: "Select Play in the timeline to preview your frames.",
  },
  {
    action: "export",
    title: "Export a PNG",
    instruction: "Open File → Export artwork, choose PNG, then select Download.",
  },
];

export function useBeginnerTour() {
  const [index, setIndex] = useState<number | "complete" | null>(null);
  const start = useCallback(() => setIndex(0), []);
  const dismiss = useCallback(() => setIndex(null), []);
  const back = useCallback(() => {
    setIndex((current) => (typeof current === "number" ? Math.max(0, current - 1) : current));
  }, []);
  const signal = useCallback((action: TourAction) => {
    setIndex((current) => {
      if (typeof current !== "number" || tourSteps[current]?.action !== action) return current;
      return current + 1 === tourSteps.length ? "complete" : current + 1;
    });
  }, []);

  return {
    step: typeof index === "number" ? (tourSteps[index]?.action ?? null) : null,
    complete: index === "complete",
    start,
    signal,
    skip: dismiss,
    back,
    dismiss,
  };
}

type BeginnerTourProps = Pick<
  ReturnType<typeof useBeginnerTour>,
  "step" | "complete" | "skip" | "back" | "dismiss"
>;

function findTourControl(rail: HTMLElement | null, action: TourAction) {
  const shell = rail?.closest(".editor-shell");
  const target = shell?.querySelector<HTMLElement>(`[data-tour-action="${action}"]`);
  if (!shell || !target) return null;

  const closePanels = shell.querySelector<HTMLElement>(".view-inspector.is-open .panel-close");
  if (target.closest(".canvas-workspace, .timeline-area") && closePanels?.getClientRects().length) {
    return closePanels;
  }
  if (!target.getClientRects().length) {
    const inspector = target.closest(".view-inspector");
    if (inspector?.getClientRects().length === 0) {
      return shell.querySelector<HTMLElement>('button[aria-controls="view-inspector"]');
    }
    return (
      target.closest("details:not([open])")?.querySelector("summary") ??
      target.closest(".dock-panel")?.querySelector<HTMLElement>('button[aria-expanded="false"]') ??
      null
    );
  }
  return (
    target.querySelector<HTMLElement>(":is(button, input, select, [tabindex]):not(:disabled)") ??
    target
  );
}

export function BeginnerTour({ step, complete, skip, back, dismiss }: BeginnerTourProps) {
  const rail = useRef<HTMLElement>(null);
  const instructionsId = useId();
  const current = tourSteps.findIndex(({ action }) => action === step);
  const content = tourSteps[current];
  const visible = !!content || complete;

  useLayoutEffect(() => {
    const shell = rail.current?.closest(".editor-shell");
    if (visible && !shell?.querySelector('[data-tour-action="draw"]:focus-within')) {
      rail.current?.focus({ preventScroll: true });
    }
  }, [visible]);

  if (!visible) return null;

  function showTarget() {
    const control = step ? findTourControl(rail.current, step) : null;
    control?.focus({ preventScroll: true });
    control?.scrollIntoView({ behavior: "instant", block: "nearest", inline: "nearest" });
  }

  function leaveTour(close: () => void) {
    const control = findTourControl(rail.current, "draw");
    close();
    control?.focus({ preventScroll: true });
  }

  return (
    <aside
      className="beginner-tour"
      ref={rail}
      aria-label="Beginner tour"
      aria-describedby={instructionsId}
      tabIndex={-1}
      data-tour-step={step ?? undefined}
    >
      <div className="beginner-tour-copy" id={instructionsId} role="status" aria-atomic="true">
        <div className="beginner-tour-heading">
          {content ? (
            <span className="beginner-tour-count">
              Step {current + 1} of {tourSteps.length}
            </span>
          ) : null}
          <h2>{content?.title ?? "Tour complete"}</h2>
        </div>
        <p>{content?.instruction ?? "You can take the tour again from Help."}</p>
      </div>
      <div className="beginner-tour-actions">
        {content ? (
          <>
            <button
              type="button"
              disabled={current === 0}
              {...actionButton("tour", () => {
                if (current === 1) rail.current?.focus({ preventScroll: true });
                back();
              })}
            >
              Back
            </button>
            <button
              type="button"
              className="beginner-tour-primary"
              {...actionButton("tour", showTarget)}
            >
              Show target
            </button>
            <button type="button" {...actionButton("tour", () => leaveTour(skip))}>
              Skip tour
            </button>
          </>
        ) : (
          <button
            type="button"
            className="beginner-tour-primary"
            {...actionButton("tour", () => leaveTour(dismiss))}
          >
            Finish
          </button>
        )}
      </div>
    </aside>
  );
}
