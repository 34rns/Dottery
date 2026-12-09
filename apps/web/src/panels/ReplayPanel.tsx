import { useEffect, useRef, useState } from "react";
import { actionAttributes, actionButton, runAction } from "../actions/registry.js";
import type { AuditConnection, AuditImage, ReplayFile, ReplayFormat } from "../document/audit.js";
import { errorMessage } from "../document/protocol.js";
import { usePrefersReducedMotion } from "../watch/useWatchPlayback.js";
import "./replay.css";

export type ReplaySource = {
  connection: AuditConnection;
  connected: boolean;
  documentRevision: number;
  frame: number;
  preferReducedMotion: boolean;
};

type Preview = { revision: number; image: AuditImage | null; error?: string };
type Download = { filename: string; url: string };

const delayAtNormalSpeed = 250;
const speeds = [0.5, 1, 2];

function downloadLink({ filename, mime, base64 }: ReplayFile): Download {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < bytes.length; index++) bytes[index] = binary.charCodeAt(index);
  return { filename, url: URL.createObjectURL(new Blob([bytes], { type: mime })) };
}

export function ReplayPanel({
  connection,
  connected,
  documentRevision,
  frame,
  preferReducedMotion,
  editable,
  sprite,
}: ReplaySource & { editable: boolean; sprite: { id: string; name: string } | undefined }) {
  const motionPreference = usePrefersReducedMotion();
  const reduceMotion = preferReducedMotion || motionPreference;
  const spriteId = sprite?.id;
  const [audit, setAudit] = useState<Awaited<ReturnType<AuditConnection["list"]>> | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [retryList, setRetryList] = useState(0);
  const [retryPreview, setRetryPreview] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [playThrough, setPlayThrough] = useState<number | null>(null);
  const [speed, setSpeed] = useState(1);
  const [working, setWorking] = useState<"export" | "restore" | null>(null);
  const [status, setStatus] = useState("");
  const [actionError, setActionError] = useState("");
  const [downloads, setDownloads] = useState<Download[]>([]);
  const exportRequest = useRef<AbortController | null>(null);

  const viewed = audit
    ? Math.min(audit.revision, Math.max(selected ?? audit.revision, audit.baseRevision))
    : undefined;
  const playing = playThrough !== null;
  const currentPreview = preview?.revision === viewed ? preview : null;
  // Keep the last painted frame while the next requested PNG arrives during playback.
  const image = (currentPreview ?? (playing ? preview : null))?.image;
  const canPlay =
    connected && !reduceMotion && !!spriteId && !!audit && audit.baseRevision < audit.revision;
  const canRestore =
    editable &&
    connected &&
    !listError &&
    audit?.revision === documentRevision &&
    viewed !== undefined &&
    viewed < documentRevision;
  const next =
    playing && viewed !== undefined
      ? audit?.entries.find(({ revision }) => revision > viewed && revision <= playThrough)
          ?.revision
      : undefined;

  // biome-ignore lint/correctness/useExhaustiveDependencies: Retry starts a new request for the same revision.
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    const { signal } = controller;
    void connection.list(signal).then(
      (result) => {
        if (signal.aborted) return;
        if (result.revision < documentRevision) {
          setListError("The audit trail is behind the shared project. Refresh the audit trail.");
          return;
        }
        setAudit(result);
        setSelected((previous) => previous ?? result.revision);
        setListError(null);
      },
      (cause: unknown) => {
        if (!signal.aborted) setListError(errorMessage(cause));
      },
    );
    return () => controller.abort();
  }, [connection, connected, documentRevision, retryList]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Retry starts a new request for the same preview.
  useEffect(() => {
    if (!connected || !spriteId || viewed === undefined) return;
    const controller = new AbortController();
    const { signal } = controller;
    void connection.image(viewed, spriteId, frame, signal).then(
      (image) => {
        if (!signal.aborted) setPreview({ revision: viewed, image });
      },
      (cause: unknown) => {
        if (!signal.aborted)
          setPreview({ revision: viewed, image: null, error: errorMessage(cause) });
      },
    );
    return () => controller.abort();
  }, [connection, connected, viewed, spriteId, frame, retryPreview]);

  useEffect(() => {
    if (!playing) return;
    if (!canPlay) {
      setPlayThrough(null);
      return;
    }
    if (!currentPreview) return;
    const timer = window.setTimeout(() => {
      if (next === undefined) setPlayThrough(null);
      else setSelected(next);
    }, delayAtNormalSpeed / speed);
    return () => window.clearTimeout(timer);
  }, [canPlay, currentPreview, next, playing, speed]);

  useEffect(() => () => exportRequest.current?.abort(), []);
  useEffect(
    () => () => {
      for (const file of downloads) URL.revokeObjectURL(file.url);
    },
    [downloads],
  );

  function seek(revision: number) {
    setPlayThrough(null);
    setSelected(revision);
  }

  function togglePlayback() {
    if (playing) setPlayThrough(null);
    else if (canPlay) {
      if (viewed === audit.revision) setSelected(audit.baseRevision);
      setPlayThrough(audit.revision);
    }
  }

  async function restore() {
    if (!canRestore || working) return;
    if (
      !window.confirm(
        `Restore revision ${viewed}? This replaces the shared project artwork. You can undo the restore.`,
      )
    )
      return;
    setPlayThrough(null);
    setWorking("restore");
    setActionError("");
    setStatus("Restoring revision…");
    try {
      const restored = await connection.restore(viewed, documentRevision);
      setSelected(restored.revision);
      setStatus(`Restored revision ${viewed}.`);
    } catch (cause) {
      setStatus("");
      setActionError(errorMessage(cause));
    } finally {
      setWorking(null);
    }
  }

  async function exportReplay(format: ReplayFormat) {
    if (!spriteId || !connected || working || exportRequest.current) return;
    const controller = new AbortController();
    exportRequest.current = controller;
    const { signal } = controller;
    setWorking("export");
    setDownloads([]);
    setActionError("");
    setStatus("Preparing replay download…");
    const links: Download[] = [];
    try {
      const result = await connection.export(format, spriteId, frame, speed, signal);
      if (signal.aborted) return;
      for (const file of result.files) links.push(downloadLink(file));
      const gif = format === "gif" ? links[0] : undefined;
      if (gif) {
        const link = document.createElement("a");
        link.href = gif.url;
        link.download = gif.filename;
        link.click();
      }
      setDownloads(links);
      setStatus(`Replay through revision ${result.revision} is ready.`);
    } catch (cause) {
      for (const link of links) URL.revokeObjectURL(link.url);
      if (!signal.aborted) {
        setStatus("");
        setActionError(errorMessage(cause));
      }
    } finally {
      exportRequest.current = null;
      if (!signal.aborted) setWorking(null);
    }
  }

  return (
    <div className="ai-review-content replay-content">
      <p className="ai-review-muted">
        {sprite ? `${sprite.name} · Frame ${frame + 1}` : "Select a sprite to preview the replay."}
      </p>
      <div className="ai-review-image replay-image">
        {image ? (
          <img
            src={image.image}
            alt={`Artwork at revision ${image.revision}`}
            width={image.width}
            height={image.height}
          />
        ) : (
          <small>{currentPreview?.error ? "Preview unavailable" : "No preview to display"}</small>
        )}
      </div>
      <div className="ai-review-buttons replay-playback">
        <button
          type="button"
          disabled={!canPlay || working === "restore"}
          {...actionButton("replay", togglePlayback)}
        >
          {playing ? "Pause replay" : "Play replay"}
        </button>
        <label>
          Replay speed
          <select
            {...actionAttributes("replay")}
            value={speed}
            onChange={(event) =>
              runAction("replay", () => setSpeed(Number(event.currentTarget.value)))
            }
          >
            {speeds.map((option) => (
              <option key={option} value={option}>
                {option}×
              </option>
            ))}
          </select>
        </label>
      </div>
      {reduceMotion ? (
        <p className="ai-review-muted">Reduced motion is on. Select a revision to view it.</p>
      ) : null}
      <p className="ai-review-muted" role="status">
        {!connected
          ? "Disconnected. Replay will refresh after reconnecting."
          : playing
            ? "Playing replay…"
            : listError
              ? "Audit trail unavailable."
              : viewed === undefined
                ? "Loading audit trail…"
                : !currentPreview && sprite
                  ? `Loading revision ${viewed}…`
                  : `Viewing revision ${viewed}.`}
      </p>
      {listError ? (
        <div className="ai-review-buttons">
          <p role="alert">{listError}</p>
          <button
            type="button"
            disabled={!connected}
            {...actionButton("replay", () => setRetryList((value) => value + 1))}
          >
            Retry audit trail
          </button>
        </div>
      ) : null}
      {currentPreview?.error && !playing ? (
        <div className="ai-review-buttons">
          <p role="alert">{currentPreview.error}</p>
          <button
            type="button"
            disabled={!connected}
            {...actionButton("replay", () => setRetryPreview((value) => value + 1))}
          >
            Retry preview
          </button>
        </div>
      ) : null}
      <section className="ai-review-section">
        <h3>Audit trail</h3>
        {audit ? (
          <>
            {audit.truncated ? (
              <p className="ai-review-muted">Earlier edits are no longer in the replay.</p>
            ) : null}
            {audit.entries.length === 0 ? (
              <p className="ai-review-muted">Edits will appear here.</p>
            ) : null}
            <ol className="replay-audit" aria-label="Audit trail">
              {[...audit.entries]
                .reverse()
                .map(({ revision, timestamp, origin, label, rationale }) => (
                  <li key={revision}>
                    <button
                      type="button"
                      disabled={revision < audit.baseRevision}
                      aria-current={revision === viewed ? true : undefined}
                      {...actionButton("replay", () => seek(revision))}
                    >
                      <small>
                        Revision {revision} ·{" "}
                        {origin === "user" ? "User" : `AI (${origin.slice(3)})`}
                      </small>
                      <strong>{label}</strong>
                      {rationale ? <span>{rationale}</span> : null}
                      <time dateTime={timestamp}>{new Date(timestamp).toLocaleString()}</time>
                    </button>
                  </li>
                ))}
              {!audit.entries.some(({ revision }) => revision === audit.baseRevision) ? (
                <li>
                  <button
                    type="button"
                    aria-current={audit.baseRevision === viewed ? true : undefined}
                    {...actionButton("replay", () => seek(audit.baseRevision))}
                  >
                    <small>Revision {audit.baseRevision}</small>
                    <strong>
                      {audit.truncated ? "Earliest retained point" : "Starting point"}
                    </strong>
                  </button>
                </li>
              ) : null}
            </ol>
          </>
        ) : null}
      </section>
      <div className="ai-review-buttons">
        <button
          type="button"
          disabled={!canRestore || working !== null || playing}
          aria-label={viewed === undefined ? undefined : `Restore revision ${viewed}`}
          {...actionButton("restoreReplayRevision", () => void restore())}
        >
          Restore revision
        </button>
      </div>
      <section className="ai-review-section">
        <h3>Export replay</h3>
        <div className="ai-review-buttons">
          <button
            type="button"
            disabled={!connected || !audit || !spriteId || working !== null}
            {...actionButton("exportReplay", () => void exportReplay("gif"))}
          >
            Download GIF
          </button>
          <button
            type="button"
            disabled={!connected || !audit || !spriteId || working !== null}
            {...actionButton("exportReplay", () => void exportReplay("sequence"))}
          >
            Download PNG sequence
          </button>
        </div>
        {downloads.length ? (
          <ul className="replay-files" aria-label="Replay files">
            {downloads.map(({ filename, url }) => (
              <li key={url}>
                <a href={url} download={filename} {...actionAttributes("exportReplay")}>
                  {filename}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <p role="status" className={status ? undefined : "sr-only"}>
        {status}
      </p>
      {actionError ? <p role="alert">{actionError}</p> : null}
    </div>
  );
}
