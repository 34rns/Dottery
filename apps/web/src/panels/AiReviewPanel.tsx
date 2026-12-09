import type { AiReviewState, AiScope, Sprite } from "@dottery/core";
import { type FormEvent, useId, useRef, useState } from "react";
import { actionAttributes, actionButton, runAction } from "../actions/registry.js";
import type { AiReviewConnection, AiReviewView } from "../document/ai-review.js";
import { ReplayPanel, type ReplaySource } from "./ReplayPanel.js";
import "./ai-review.css";

const modes = {
  autopilot: "Autopilot",
  checkpoints: "Checkpoints",
  "step-by-step": "Step-by-step",
} satisfies Record<AiReviewState["mode"], string>;

const decisions = {
  pending: "Awaiting your decision",
  approved: "Approved",
  "needs-changes": "Needs changes",
  reverted: "Reverted",
  skipped: "Skipped in Autopilot",
};

const steps = { pending: "Pending", active: "In progress", done: "Done" };

type Region = NonNullable<AiScope["region"]>;
type SendAction = AiReviewConnection["send"];
const regionFields = [
  ["x", "X"],
  ["y", "Y"],
  ["width", "Width"],
  ["height", "Height"],
] as const;

function Preview({ src, alt }: { src: string | null; alt: string }) {
  return (
    <div className="ai-review-image">
      {src ? <img src={src} alt={alt} /> : <small>Preview unavailable</small>}
    </div>
  );
}

function Checkpoint({
  checkpoint,
  disabled,
  send,
}: {
  checkpoint: NonNullable<AiReviewState["checkpoint"]>;
  disabled: boolean;
  send: SendAction;
}) {
  return (
    <section className="ai-review-checkpoint" aria-label="AI checkpoint">
      <h3>Checkpoint: {checkpoint.stage}</h3>
      <p className="ai-review-muted">{decisions[checkpoint.decision]}</p>
      {checkpoint.summary ? <p>{checkpoint.summary}</p> : null}
      <div className="ai-review-comparison">
        <figure>
          <Preview src={checkpoint.before} alt="Artwork before the checkpoint" />
          <figcaption>Before</figcaption>
        </figure>
        <figure>
          <Preview src={checkpoint.after} alt="Artwork after the checkpoint" />
          <figcaption>After</figcaption>
        </figure>
      </div>
      {checkpoint.decision === "pending" ? (
        <>
          <div className="ai-review-buttons">
            <button
              type="button"
              className="ai-review-approve"
              disabled={disabled}
              {...actionButton(
                "aiDecideCheckpoint",
                () => void send({ type: "decide", id: checkpoint.id, choice: "approved" }),
              )}
            >
              Approve
            </button>
            <button
              type="button"
              disabled={disabled}
              {...actionButton(
                "aiDecideCheckpoint",
                () => void send({ type: "decide", id: checkpoint.id, choice: "needs-changes" }),
              )}
            >
              Needs changes
            </button>
            <button
              type="button"
              disabled={disabled || !checkpoint.canRevert}
              {...actionButton(
                "aiDecideCheckpoint",
                () => void send({ type: "decide", id: checkpoint.id, choice: "reverted" }),
              )}
            >
              Revert to before
            </button>
          </div>
          {!checkpoint.canRevert ? (
            <p className="ai-review-muted">Revert is unavailable for this checkpoint.</p>
          ) : null}
        </>
      ) : null}
      {checkpoint.decision === "needs-changes" ? (
        <p className="ai-review-muted">Explain what to change in your AI app.</p>
      ) : null}
    </section>
  );
}

function RegionEditor({
  sprite,
  region,
  onChange,
}: {
  sprite: Sprite;
  region: Region | null;
  onChange: (region: Region | null) => void;
}) {
  const [error, setError] = useState(false);
  const current = region?.spriteId === sprite.id ? region : null;
  const values = current ?? { x: 0, y: 0, width: sprite.width, height: sprite.height };
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const read = (name: string) => Number(fields.get(name) ?? Number.NaN);
    const x = read("x"),
      y = read("y"),
      width = read("width"),
      height = read("height");
    if (
      ![x, y, width, height].every(Number.isSafeInteger) ||
      x < 0 ||
      y < 0 ||
      width < 1 ||
      height < 1 ||
      x + width > sprite.width ||
      y + height > sprite.height
    ) {
      setError(true);
      return;
    }
    setError(false);
    runAction("aiReviewSettings", () => onChange({ spriteId: sprite.id, x, y, width, height }));
  }
  return (
    <form className="ai-review-section" onSubmit={apply}>
      <h3>Sprite region</h3>
      <p>
        <strong>{sprite.name}</strong> ({sprite.width} × {sprite.height} px)
      </p>
      <p className="ai-review-muted">
        {current
          ? "AI can edit inside this region only."
          : region
            ? "The active region is on another sprite. Applying here replaces it."
            : "No region limit. Set one in sprite pixels below."}
      </p>
      <div className="ai-review-region-fields">
        {regionFields.map(([name, label]) => (
          <label key={name}>
            {label}
            <input
              {...actionAttributes("aiReviewSettings")}
              type="number"
              name={name}
              step={1}
              inputMode="numeric"
              min={name === "x" || name === "y" ? 0 : 1}
              defaultValue={values[name]}
              required
            />
          </label>
        ))}
      </div>
      {error ? <p role="alert">Keep the region inside the sprite and use whole pixels.</p> : null}
      <div className="ai-review-buttons">
        <button type="submit" {...actionAttributes("aiReviewSettings")}>
          Apply region
        </button>
        {region ? (
          <button type="button" {...actionButton("aiReviewSettings", () => onChange(null))}>
            Clear region
          </button>
        ) : null}
      </div>
    </form>
  );
}

function setMembership(ids: string[], id: string, included: boolean) {
  return included ? [...ids, id] : ids.filter((entry) => entry !== id);
}

function ScopeCheckbox({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="ai-review-check">
      <input
        {...actionAttributes("aiReviewSettings")}
        type="checkbox"
        checked={checked}
        onChange={(event) =>
          runAction("aiReviewSettings", () => onChange(event.currentTarget.checked))
        }
      />
      {label}
    </label>
  );
}

function ScopeSettings({
  scope,
  sprite,
  sprites,
  layers,
  disabled,
  onChange,
}: {
  scope: AiScope;
  sprite: Sprite | undefined;
  sprites: readonly Sprite[];
  layers: ReadonlyMap<string, string>;
  disabled: boolean;
  onChange: (scope: AiScope) => void;
}) {
  const [pickedLayer, setPickedLayer] = useState("");
  const layerId =
    sprite?.layers.find(({ id }) => id === pickedLayer)?.id ?? sprite?.layers[0]?.id ?? "";
  const { protectedLayers, allowedLayers, readOnly, region } = scope;
  const layerNames = (ids: string[]) => ids.map((id) => layers.get(id) ?? id).join(", ");
  const liveProtected = protectedLayers.filter((id) => layers.has(id));
  const liveAllowed = allowedLayers?.filter((id) => layers.has(id)) ?? null;
  const regionSprite = region && sprites.find(({ id }) => id === region.spriteId);
  const unavailableRegion =
    region !== null &&
    (!regionSprite ||
      region.x + region.width > regionSprite.width ||
      region.y + region.height > regionSprite.height);
  const unavailable =
    unavailableRegion ||
    liveProtected.length !== protectedLayers.length ||
    liveAllowed?.length !== allowedLayers?.length;
  return (
    <details className="ai-review-section">
      <summary {...actionAttributes("menu")}>Scope locks</summary>
      <fieldset className="ai-review-section" aria-label="AI scope locks" disabled={disabled}>
        {unavailable ? (
          <div className="ai-review-section">
            <p>Some scope targets are missing or outside the sprite bounds.</p>
            <button
              type="button"
              {...actionButton("aiReviewSettings", () =>
                onChange({
                  ...scope,
                  protectedLayers: liveProtected,
                  allowedLayers: liveAllowed,
                  region: unavailableRegion ? null : region,
                }),
              )}
            >
              Clear unavailable restrictions
            </button>
          </div>
        ) : null}
        <ScopeCheckbox
          label="AI read-only"
          checked={readOnly}
          onChange={(checked) => onChange({ ...scope, readOnly: checked })}
        />
        <p className="ai-review-muted">
          Scope locks apply to AI edits. You can still edit manually.
        </p>
        <ScopeCheckbox
          label="Restrict to allowed layers"
          checked={allowedLayers !== null}
          onChange={(checked) => onChange({ ...scope, allowedLayers: checked ? [] : null })}
        />
        {layerId && sprite ? (
          <>
            <label className="ai-review-select">
              Scope layer
              <select
                {...actionAttributes("aiReviewSettings")}
                value={layerId}
                onChange={(event) =>
                  runAction("aiReviewSettings", () => setPickedLayer(event.currentTarget.value))
                }
              >
                {sprite.layers.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <div className="ai-review-buttons">
              <ScopeCheckbox
                label="Protect layer"
                checked={protectedLayers.includes(layerId)}
                onChange={(checked) =>
                  onChange({
                    ...scope,
                    protectedLayers: setMembership(protectedLayers, layerId, checked),
                  })
                }
              />
              {allowedLayers ? (
                <ScopeCheckbox
                  label="Allow layer"
                  checked={allowedLayers.includes(layerId)}
                  onChange={(checked) =>
                    onChange({
                      ...scope,
                      allowedLayers: setMembership(allowedLayers, layerId, checked),
                    })
                  }
                />
              ) : null}
            </div>
          </>
        ) : null}
        <p className="ai-review-muted">
          Protected: {protectedLayers.length ? layerNames(protectedLayers) : "None"}
          <br />
          Allowed: {allowedLayers ? layerNames(allowedLayers) || "None" : "All unprotected layers"}
        </p>
        {sprite ? (
          <RegionEditor
            key={JSON.stringify([sprite.id, sprite.width, sprite.height, region])}
            sprite={sprite}
            region={region}
            onChange={(next) => onChange({ ...scope, region: next })}
          />
        ) : null}
      </fieldset>
    </details>
  );
}

function VariantPicker({
  variants,
  sprites,
  spriteId,
  onView,
}: {
  variants: AiReviewState["variants"];
  sprites: readonly Sprite[];
  spriteId: string | undefined;
  onView: (id: string) => void;
}) {
  const existing = new Map(sprites.map(({ id, name }) => [id, name]));
  const choices = new Map<string, string>();
  for (const variant of variants) {
    const name = existing.get(variant.id);
    if (name === undefined) continue;
    const source = existing.get(variant.sourceId);
    if (source !== undefined) choices.set(variant.sourceId, `${source} (source)`);
    choices.set(variant.id, name);
  }
  if (!choices.size) return null;
  return (
    <label className="ai-review-select">
      View variant
      <select
        {...actionAttributes("timeline")}
        value={spriteId && choices.has(spriteId) ? spriteId : ""}
        onChange={(event) => onView(event.currentTarget.value)}
      >
        <option value="" disabled>
          Choose a variant
        </option>
        {[...choices].map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function AiReviewControls({
  connection,
  view,
  sprite,
  sprites,
  editable,
  replay,
  onStop,
  onViewVariant,
}: {
  connection: AiReviewConnection;
  view: AiReviewView;
  sprite: Sprite | undefined;
  sprites: readonly Sprite[];
  editable: boolean;
  replay: (ReplaySource & { onOpen: () => void }) | undefined;
  onStop: () => void;
  onViewVariant: (id: string) => void;
}) {
  const [drawer, setDrawer] = useState<"review" | "replay" | null>(null);
  const open = drawer === "review";
  const replayOpen = drawer === "replay";
  const panelId = useId();
  const replayId = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const replayOpener = useRef<HTMLButtonElement>(null);
  const { review, available, connected, pending, stopping, readError, actionError, stopError } =
    view;
  if (!available) return null;
  const disabled = !connected || !editable || pending || stopping || readError !== null;
  const close = () => {
    setDrawer(null);
    (replayOpen ? replayOpener : opener).current?.focus();
  };
  const layers = new Map(
    open && review
      ? sprites.flatMap((entry) =>
          entry.layers.map(
            ({ id, name }) =>
              [id, entry.id === sprite?.id ? name : `${entry.name} / ${name}`] as const,
          ),
        )
      : [],
  );
  const send = connection.send;
  return (
    <>
      <section className="ai-review-toolbar" aria-label="AI controls">
        <button
          className="ai-review-stop"
          type="button"
          disabled={!connected || stopping}
          {...actionButton("aiStop", () => {
            void send({ type: "stop" });
            onStop();
          })}
        >
          STOP AI
        </button>
        {review?.stopped ? (
          <button
            type="button"
            disabled={!connected || pending || stopping || readError !== null}
            {...actionButton("aiResume", () => void send({ type: "resume" }))}
          >
            Resume AI
          </button>
        ) : null}
        <button
          ref={opener}
          type="button"
          aria-controls={panelId}
          aria-expanded={open}
          data-review-pending={review?.checkpoint?.decision === "pending" || undefined}
          {...actionButton("aiReview", () => setDrawer(open ? null : "review"))}
        >
          {review?.checkpoint?.decision === "pending" ? "Checkpoint" : "AI status"}
        </button>
        {replay ? (
          <button
            ref={replayOpener}
            type="button"
            aria-controls={replayId}
            aria-expanded={replayOpen}
            {...actionButton("replay", () => {
              if (!replayOpen) replay.onOpen();
              setDrawer(replayOpen ? null : "replay");
            })}
          >
            Replay
          </button>
        ) : null}
        <span className="sr-only" role="status">
          {stopping ? "Stopping AI…" : connected && review?.stopped ? "AI stopped." : ""}
        </span>
      </section>
      {drawer === null && stopError ? (
        <p className="ai-review-stop-error" role="alert">
          {stopError}
        </p>
      ) : null}
      <aside
        id={panelId}
        className="ai-review-drawer"
        aria-label="AI status"
        hidden={!open}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          runAction("closeDialog", close);
        }}
      >
        {open ? (
          <>
            <div className="ai-review-heading">
              <h2>AI status</h2>
              <button type="button" {...actionButton("closeDialog", close)}>
                Close
              </button>
            </div>
            <div className="ai-review-content">
              <div className="ai-review-section">
                <p role="status">
                  {!connected
                    ? "Disconnected · waiting to reconnect"
                    : review
                      ? (review.status?.text ?? "No AI work reported yet.")
                      : readError
                        ? "AI status unavailable."
                        : "Loading AI status…"}
                </p>
                {review?.status?.reason ? (
                  <p className="ai-review-muted">Why: {review.status.reason}</p>
                ) : null}
                {connected && review?.stopped ? (
                  <p className="ai-review-muted">AI edits stopped.</p>
                ) : null}
              </div>
              {readError ? (
                <div className="ai-review-section">
                  <p role="alert">{readError}</p>
                  <button
                    type="button"
                    disabled={!connected}
                    {...actionButton("aiReview", connection.refresh)}
                  >
                    Retry
                  </button>
                </div>
              ) : null}
              {stopError ? <p role="alert">{stopError}</p> : null}
              {actionError ? <p role="alert">{actionError}</p> : null}
              {review?.checkpoint ? (
                <Checkpoint checkpoint={review.checkpoint} disabled={disabled} send={send} />
              ) : null}
              {review?.proposal ? (
                <section className="ai-review-section" aria-label="Change proposal">
                  <h3>Change proposal</h3>
                  <p>
                    <strong>{review.proposal.label}</strong>
                  </p>
                  <p className="ai-review-muted">
                    {
                      {
                        pending: "Awaiting a decision on the canvas.",
                        accepted: "Accepted",
                        rejected: "Rejected",
                        stale: "Expired because the shared document or AI session changed.",
                      }[review.proposal.decision]
                    }
                  </p>
                </section>
              ) : null}
              {review ? (
                <>
                  <section className="ai-review-section" aria-label="AI plan">
                    <h3>AI plan</h3>
                    {review.plan.length ? (
                      <ol className="ai-review-plan">
                        {review.plan.map(({ id, title, state }) => (
                          <li key={id} data-step={state}>
                            <span>{title}</span>
                            <small>{steps[state]}</small>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="ai-review-muted">No plan reported.</p>
                    )}
                  </section>
                  <section className="ai-review-section" aria-label="Layer notes">
                    <h3>Layer notes</h3>
                    {review.layerNotes.length ? (
                      <dl className="ai-review-notes">
                        {review.layerNotes.map(({ layerId, note }) => (
                          <div key={layerId}>
                            <dt>{layers.get(layerId) ?? layerId}</dt>
                            <dd>{note}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <p className="ai-review-muted">No layer notes.</p>
                    )}
                  </section>
                  <section className="ai-review-section" aria-label="AI review settings">
                    <h3>Settings</h3>
                    <label className="ai-review-select">
                      AI mode
                      <select
                        {...actionAttributes("aiReviewSettings")}
                        disabled={disabled}
                        value={review.mode}
                        onChange={(event) =>
                          runAction(
                            "aiReviewSettings",
                            () =>
                              void send({
                                type: "configure",
                                mode: event.currentTarget.value as AiReviewState["mode"],
                              }),
                          )
                        }
                      >
                        {Object.entries(modes).map(([mode, label]) => (
                          <option key={mode} value={mode}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <ScopeSettings
                      scope={review.scope}
                      sprite={sprite}
                      sprites={sprites}
                      layers={layers}
                      disabled={disabled}
                      onChange={(scope) => void send({ type: "configure", scope })}
                    />
                  </section>
                  <section className="ai-review-section" aria-label="Snapshot history">
                    <h3>Snapshot history</h3>
                    {review.snapshots.length ? (
                      <ul className="ai-review-snapshots">
                        {review.snapshots.map(({ id, name, revision, thumbnail }) => (
                          <li key={id}>
                            <Preview src={thumbnail} alt={`Artwork in ${name}`} />
                            <strong>{name}</strong>
                            <small>Revision {revision}</small>
                            <button
                              type="button"
                              disabled={disabled}
                              aria-label={`Restore ${name}`}
                              {...actionButton("aiRestoreSnapshot", () => {
                                if (
                                  window.confirm(
                                    `Restore “${name}”? This will replace the current artwork.`,
                                  )
                                )
                                  void send({ type: "restore", id });
                              })}
                            >
                              Restore
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="ai-review-muted">No snapshots saved.</p>
                    )}
                    <VariantPicker
                      variants={review.variants}
                      sprites={sprites}
                      spriteId={sprite?.id}
                      onView={onViewVariant}
                    />
                  </section>
                </>
              ) : null}
            </div>
          </>
        ) : null}
      </aside>
      {replay ? (
        <aside
          id={replayId}
          className="ai-review-drawer replay-drawer"
          aria-label="Making-of replay"
          hidden={!replayOpen}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            runAction("closeDialog", close);
          }}
        >
          {replayOpen ? (
            <>
              <div className="ai-review-heading">
                <h2>Making-of replay</h2>
                <button type="button" {...actionButton("closeDialog", close)}>
                  Close
                </button>
              </div>
              {stopError ? (
                <p className="replay-stop-error" role="alert">
                  {stopError}
                </p>
              ) : null}
              <ReplayPanel
                key={JSON.stringify([sprite?.id, replay.frame])}
                {...replay}
                editable={editable}
                sprite={sprite}
              />
            </>
          ) : null}
        </aside>
      ) : null}
    </>
  );
}
