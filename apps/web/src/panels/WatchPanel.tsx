import { useId } from "react";
import { actionAttributes, actionButton } from "../actions/registry.js";
import { type WatchActivity, type WatchSpeed, watchRates } from "../watch/useWatchPlayback.js";
import "./watch.css";

const speeds = {
  instant: "Instant",
  fast: "Fast",
  normal: "Normal",
  cinematic: "Cinematic",
} as const;
const key = "dottery.watch.preferences.v1";
const maxRate = 1000;

export type WatchPreferences = {
  speed: WatchSpeed;
  pixelsPerSecond: number | null;
  lockCanvas: boolean;
  follow: boolean;
};

export function loadWatchPreferences(): WatchPreferences {
  const fallback: WatchPreferences = {
    speed: "normal",
    pixelsPerSecond: null,
    lockCanvas: false,
    follow: false,
  };
  try {
    const value = JSON.parse(
      localStorage.getItem(key) ?? "null",
    ) as Partial<WatchPreferences> | null;
    if (!value) return fallback;
    const { speed, pixelsPerSecond, lockCanvas, follow } = value;
    return {
      speed: typeof speed === "string" && Object.hasOwn(speeds, speed) ? speed : fallback.speed,
      pixelsPerSecond:
        typeof pixelsPerSecond === "number" &&
        Number.isSafeInteger(pixelsPerSecond) &&
        pixelsPerSecond >= 1 &&
        pixelsPerSecond <= maxRate
          ? pixelsPerSecond
          : null,
      lockCanvas: lockCanvas === true,
      follow: follow === true,
    };
  } catch {
    return fallback;
  }
}

export function saveWatchPreferences(preferences: WatchPreferences): void {
  localStorage.setItem(key, JSON.stringify(preferences));
}

export function WatchPanel({
  preferences,
  onPreferences,
  active,
  paused,
  blocked,
  aiPaused,
  activity,
  onPause,
  onStep,
  onSkip,
  onTakeOver,
  onJump,
  canReplay,
  layerName,
}: {
  preferences: WatchPreferences;
  onPreferences: (value: WatchPreferences) => void;
  active: boolean;
  paused: boolean;
  blocked: boolean;
  aiPaused: boolean;
  activity: readonly WatchActivity[];
  onPause: () => void;
  onStep: () => void;
  onSkip: () => void;
  onTakeOver: () => void;
  onJump: (event: WatchActivity) => void;
  canReplay: (event: WatchActivity) => boolean;
  layerName: (event: WatchActivity) => string | undefined;
}) {
  const rateId = useId();
  const rate =
    preferences.pixelsPerSecond ??
    watchRates[preferences.speed === "instant" ? "normal" : preferences.speed];
  return (
    <div className="watch-panel panel-section">
      <p role="status" className="watch-state">
        {aiPaused
          ? "AI edits paused"
          : active
            ? paused
              ? "Playback paused"
              : "Playing AI edits"
            : "Ready for AI edits"}
      </p>
      <label className="watch-speed">
        Playback speed
        <select
          {...actionAttributes("watch")}
          value={preferences.speed}
          onChange={(event) =>
            onPreferences({
              ...preferences,
              speed: event.currentTarget.value as WatchSpeed,
              pixelsPerSecond: null,
            })
          }
        >
          {Object.entries(speeds).map(([speed, label]) => (
            <option key={speed} value={speed}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="watch-rate">
        <label htmlFor={rateId}>Pixels per second</label>
        <output htmlFor={rateId}>{rate}</output>
        <input
          {...actionAttributes("watch")}
          id={rateId}
          type="range"
          min="1"
          max={maxRate}
          value={rate}
          disabled={preferences.speed === "instant"}
          onChange={(event) =>
            onPreferences({ ...preferences, pixelsPerSecond: event.currentTarget.valueAsNumber })
          }
        />
      </div>
      <div className="watch-buttons">
        <button type="button" {...actionButton("watch", onPause)} disabled={!active}>
          {paused ? "Resume playback" : "Pause"}
        </button>
        <button type="button" {...actionButton("watch", onStep)} disabled={!active || !paused}>
          Step
        </button>
        <button type="button" {...actionButton("watch", onSkip)} disabled={!active}>
          Skip to end
        </button>
      </div>
      <label className="watch-setting">
        <input
          {...actionAttributes("watch")}
          type="checkbox"
          checked={preferences.lockCanvas}
          onChange={(event) =>
            onPreferences({ ...preferences, lockCanvas: event.currentTarget.checked })
          }
        />
        Lock canvas while AI works
      </label>
      <label className="watch-setting">
        <input
          {...actionAttributes("watch")}
          type="checkbox"
          checked={preferences.follow}
          onChange={(event) =>
            onPreferences({ ...preferences, follow: event.currentTarget.checked })
          }
        />
        Follow AI
      </label>
      <button
        type="button"
        className="watch-takeover"
        {...actionButton("watch", onTakeOver)}
        disabled={blocked}
      >
        {aiPaused ? "Resume AI edits" : "Take over"}
      </button>
      <h3>AI activity</h3>
      {activity.length ? (
        <ol aria-label="AI activity">
          {activity.map((entry) => {
            const { kind, label, points } = entry.hint;
            const [start, end] = points ?? [];
            const coordinates =
              start && (kind === "line" || kind === "fill")
                ? ` (${start.x}, ${start.y})${end ? `–(${end.x}, ${end.y})` : ""}`
                : "";
            const layer = layerName(entry);
            const retained = canReplay(entry);
            return (
              <li key={entry.revision}>
                <button
                  type="button"
                  disabled={!retained && !layer}
                  {...actionButton("watch", () => onJump(entry))}
                >
                  <span>
                    <strong>{entry.origin.slice(3)}</strong> · {label}
                    {coordinates}
                    {layer ? ` on ${layer}` : ""}
                  </span>
                  <small>
                    Revision {entry.revision}
                    {retained ? "" : " · Preview unavailable"}
                  </small>
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <p>AI edits will appear here.</p>
      )}
    </div>
  );
}
