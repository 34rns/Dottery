import type { Palette, Sprite } from "@dottery/core";
import { useId, useMemo, useState } from "react";
import { actionButton } from "../actions/registry.js";
import type { PanelCommand } from "../panels/types.js";
import { checkAnimation, frameRateCommand } from "./frame-helper.js";
import "./frame-helper.css";

export function FrameHelper({
  sprite,
  palette,
  layerId,
  revision,
  disabled,
  onCommand,
}: {
  sprite: Sprite;
  palette: Palette;
  layerId: string | undefined;
  revision: number;
  disabled: boolean;
  onCommand: PanelCommand;
}) {
  const fpsId = useId();
  const [draft, setDraft] = useState<number | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const duration = sprite.frames[0]?.durationMs ?? 100;
  const mixed = sprite.frames.some((frame) => frame.durationMs !== duration);
  const fps = draft ?? Math.max(1, Math.min(60, Math.round(1000 / duration)));
  const checks = useMemo(() => {
    void revision;
    return inspecting ? checkAnimation(sprite, palette, layerId) : [];
  }, [sprite, palette, layerId, revision, inspecting]);

  function edit(command: () => Parameters<PanelCommand>[0], label: string) {
    try {
      onCommand(command(), label);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The animation could not be changed.");
    }
  }

  return (
    <section aria-label="Frame helper" className="frame-helper">
      <div className="frame-helper-controls">
        <label htmlFor={fpsId}>Frames per second</label>
        <input
          id={fpsId}
          type="range"
          min={1}
          max={60}
          step={1}
          value={fps}
          disabled={disabled}
          onChange={(event) => setDraft(event.currentTarget.valueAsNumber)}
        />
        <output htmlFor={fpsId}>{draft === null && mixed ? "Mixed timing" : `${fps} FPS`}</output>
        <button
          type="button"
          disabled={disabled || draft === null}
          {...actionButton("SetFrameDuration", () => {
            edit(() => frameRateCommand(sprite.id, fps), "Set animation frame rate");
            setDraft(null);
          })}
        >
          Apply FPS
        </button>
        <button
          type="button"
          aria-expanded={inspecting}
          {...actionButton("preview", () => setInspecting(!inspecting))}
        >
          Check animation
        </button>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {inspecting &&
        (checks.length ? (
          <ul className="frame-helper-checks" aria-label="Animation checks">
            {checks.map(({ id, message, fix, fixLabel }) => (
              <li key={id}>
                <span>{message}</span>
                {fix && fixLabel ? (
                  <button
                    type="button"
                    disabled={disabled}
                    {...actionButton("Batch", () => edit(fix, fixLabel))}
                  >
                    {fixLabel}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p role="status">No size, padding or tag issues found.</p>
        ))}
    </section>
  );
}
