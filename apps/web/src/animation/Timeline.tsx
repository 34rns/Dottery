import type { Sprite, Tag } from "@dottery/core";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { actionAttributes, actionButton, runAction } from "../actions/registry.js";
import { isCelLayer, layerRows } from "../panels/layers.js";
import {
  deleteCelAction,
  deleteFrameAction,
  deleteTagAction,
  duplicateFrameAction,
  durationAction,
  type FrameAction,
  linkPreviousCelAction,
  moveFrameAction,
  newCelAction,
  newEmptyFrameAction,
  pingPongAction,
  reverseFramesAction,
  submitFrameAction,
  tagAction,
  tweenOffsetAction,
  unlinkCelAction,
} from "./frame-actions.js";
import type { TimelineProps, TimelineSpeed } from "./types.js";

type Perform = (build: () => FrameAction | undefined) => boolean;
const tagColors = ["#829bc7", "#bd91c9", "#7daf9b", "#c8a16d", "#c3848e", "#85b3c7"];
const playbackSpeeds = [0.25, 0.5, 1, 2, 4] as const satisfies readonly TimelineSpeed[];

function TagForm({
  sprite,
  tag,
  from,
  to,
  perform,
  onSaved,
  onDeleted,
}: {
  sprite: Sprite;
  tag: Tag | undefined;
  from: number;
  to: number;
  perform: Perform;
  onSaved: (name: string) => void;
  onDeleted: () => void;
}) {
  const [name, setName] = useState(tag?.name ?? "");
  const [first, setFirst] = useState(String((tag?.from ?? from) + 1));
  const [last, setLast] = useState(String((tag?.to ?? to) + 1));
  const [direction, setDirection] = useState<Tag["direction"]>(tag?.direction ?? "forward");
  const [repeat, setRepeat] = useState(String(tag?.repeat ?? 0));
  return (
    <form
      className="timeline-tag-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (
          perform(() =>
            tagAction(
              sprite,
              {
                name,
                from: Number(first) - 1,
                to: Number(last) - 1,
                direction,
                repeat: Number(repeat),
              },
              tag?.name,
            ),
          )
        )
          onSaved(name.trim());
      }}
    >
      <label>
        Tag name
        <input
          aria-label="Tag name"
          required
          maxLength={256}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      </label>
      <label>
        From
        <input
          aria-label="Tag from frame"
          type="number"
          min={1}
          max={sprite.frames.length}
          step={1}
          required
          value={first}
          onChange={(event) => setFirst(event.currentTarget.value)}
        />
      </label>
      <label>
        To
        <input
          aria-label="Tag to frame"
          type="number"
          min={1}
          max={sprite.frames.length}
          step={1}
          required
          value={last}
          onChange={(event) => setLast(event.currentTarget.value)}
        />
      </label>
      <label>
        Direction
        <select
          aria-label="Tag direction"
          value={direction}
          onChange={(event) => setDirection(event.currentTarget.value as Tag["direction"])}
        >
          <option value="forward">Forward</option>
          <option value="reverse">Reverse</option>
          <option value="pingpong">Ping-pong</option>
        </select>
      </label>
      <label>
        Repeat (0 = forever)
        <input
          aria-label="Tag repeat"
          type="number"
          min={0}
          step={1}
          required
          value={repeat}
          onChange={(event) => setRepeat(event.currentTarget.value)}
        />
      </label>
      <button type="submit" {...actionAttributes(tag ? "EditTag" : "CreateTag")}>
        {tag ? "Save tag" : "Create tag"}
      </button>
      {tag && (
        <button
          type="button"
          {...actionButton("DeleteTag", () => {
            if (perform(() => deleteTagAction(sprite, tag.name))) onDeleted();
          })}
        >
          Delete tag
        </button>
      )}
    </form>
  );
}

export function Timeline(props: TimelineProps) {
  const { sprite, frameIndex, layerId, revision, onSelect, onCommand, error } = props;
  const [cellWidth, setCellWidth] = useState(48);
  const [selected, setSelected] = useState([frameIndex]);
  const selectedRef = useRef(selected);
  const anchor = useRef(frameIndex);
  const scrub = useRef(false);
  const drag = useRef<{ frameIndex: number; revision: number } | null>(null);
  const [durationOpen, setDurationOpen] = useState(false);
  const [duration, setDuration] = useState(String(sprite.frames[frameIndex]?.durationMs ?? 100));
  const [editingTag, setEditingTag] = useState("");
  const [tweenFrom, setTweenFrom] = useState("1");
  const [tweenTo, setTweenTo] = useState(String(sprite.frames.length));
  const durationDialog = useRef<HTMLDialogElement>(null);
  const rows = layerRows(sprite, new Set()).filter(
    ({ layer }) => !props.simple || layer.id === layerId,
  );
  const cels = new Map(
    sprite.cels.map((cel) => [JSON.stringify([cel.layerId, cel.frameIndex]), cel]),
  );
  const layer = sprite.layers.find((entry) => entry.id === layerId);
  const activeCel = cels.get(JSON.stringify([layerId, frameIndex]));
  const previousCel = cels.get(JSON.stringify([layerId, frameIndex - 1]));
  const imageLayer = isCelLayer(layer);
  const currentTag = sprite.tags.find((tag) => tag.name === editingTag);
  const selectedFrames = selected.filter((index) => index < sprite.frames.length);
  const firstSelected = Math.min(...selectedFrames);
  const lastSelected = Math.max(...selectedFrames);
  const style = { "--timeline-cell-width": `${cellWidth}px` } as CSSProperties;

  function selectFrames(frames: number[]) {
    selectedRef.current = frames;
    setSelected(frames);
  }

  useEffect(() => {
    if (!selectedRef.current.includes(frameIndex)) {
      selectedRef.current = [frameIndex];
      setSelected([frameIndex]);
      anchor.current = frameIndex;
    }
  }, [frameIndex]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Only a sprite switch or frame count change invalidates the structural selection.
  useEffect(() => {
    // Structural edits and document switches invalidate the old range/drag/form target.
    anchor.current = frameIndex;
    selectedRef.current = [frameIndex];
    setSelected([frameIndex]);
    setTweenFrom("1");
    setTweenTo(String(sprite.frames.length));
    scrub.current = false;
    drag.current = null;
  }, [sprite.id, sprite.frames.length]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: A committed revision invalidates open duration drafts even if the sprite identity stays stable.
  useEffect(() => {
    setDurationOpen(false);
    drag.current = null;
  }, [revision, sprite.id]);
  useEffect(() => {
    if (!durationOpen) return;
    const element = durationDialog.current;
    element?.showModal();
    return () => {
      if (element?.open) element.close();
    };
  }, [durationOpen]);

  function perform(build: () => FrameAction | undefined): boolean {
    try {
      const action = build();
      if (!action) return false;
      submitFrameAction(action, onCommand, onSelect, layerId);
      if (action.frameIndex !== undefined) {
        anchor.current = action.frameIndex;
        selectFrames([action.frameIndex]);
      }
      return true;
    } catch (failure) {
      error(failure instanceof Error ? failure.message : "Cannot edit this animation.");
      return false;
    }
  }

  function choose(index: number, selectedLayer = layerId, range = false) {
    if (range) {
      const from = Math.min(anchor.current, index);
      const to = Math.max(anchor.current, index);
      selectFrames(Array.from({ length: to - from + 1 }, (_, offset) => from + offset));
    } else {
      anchor.current = index;
      selectFrames([index]);
    }
    onSelect(selectedLayer, index);
  }

  function openDuration() {
    props.onPause();
    setDuration(String(sprite.frames[frameIndex]?.durationMs ?? 100));
    setDurationOpen(true);
  }

  return (
    <section
      className="timeline-panel"
      aria-label="Animation timeline"
      style={style}
      data-revision={revision}
      data-timeline-simple={props.simple || undefined}
    >
      <div className="timeline-toolbar">
        <button
          type="button"
          aria-label="Previous frame"
          disabled={frameIndex <= 0}
          {...actionButton("timeline", () => choose(frameIndex - 1))}
        >
          Previous
        </button>
        <button
          type="button"
          aria-label={props.playing ? "Pause animation" : "Play animation"}
          data-tour-action="play"
          aria-pressed={props.playing}
          {...actionButton("timeline", props.onTogglePlay)}
        >
          {props.playing ? "Pause" : "Play"}
        </button>
        <button
          type="button"
          aria-label="Next frame"
          disabled={frameIndex >= sprite.frames.length - 1}
          {...actionButton("timeline", () => choose(frameIndex + 1))}
        >
          Next
        </button>
        <label>
          <input
            {...actionAttributes("timeline_options")}
            type="checkbox"
            checked={props.loop}
            onChange={(event) =>
              runAction("timeline_options", () => props.onLoop(event.currentTarget.checked))
            }
          />
          Loop
        </label>
        <label data-timeline-advanced>
          Speed
          <select
            {...actionAttributes("timeline_options")}
            aria-label="Playback speed"
            value={props.speed}
            onChange={(event) => {
              const speed = playbackSpeeds.find(
                (value) => String(value) === event.currentTarget.value,
              );
              if (speed !== undefined) runAction("timeline_options", () => props.onSpeed(speed));
            }}
          >
            {playbackSpeeds.map((speed) => (
              <option key={speed} value={speed}>
                {speed}×
              </option>
            ))}
          </select>
        </label>
        <label data-timeline-advanced>
          Playback tag
          <select
            {...actionAttributes("timeline_options")}
            aria-label="Playback tag"
            value={props.tagName}
            onChange={(event) =>
              runAction("timeline_options", () => props.onTag(event.currentTarget.value))
            }
          >
            <option value="">All frames</option>
            {sprite.tags.map((tag) => (
              <option key={tag.name} value={tag.name}>
                {tag.name}
              </option>
            ))}
          </select>
        </label>
        <output aria-label="Current frame">
          Frame {frameIndex + 1} / {sprite.frames.length} · {sprite.frames[frameIndex]?.durationMs}{" "}
          ms
        </output>
        <label data-timeline-advanced>
          Zoom
          <input
            {...actionAttributes("timelineView")}
            aria-label="Timeline zoom"
            type="range"
            min={32}
            max={96}
            step={8}
            value={cellWidth}
            onChange={(event) =>
              runAction("timelineView", () => setCellWidth(Number(event.currentTarget.value)))
            }
          />
        </label>
      </div>
      <div className="timeline-toolbar timeline-frame-tools">
        <button
          type="button"
          data-tour-action="frame"
          {...actionButton("AddFrame", () =>
            perform(() => newEmptyFrameAction(sprite, frameIndex + 1)),
          )}
        >
          New empty frame
        </button>
        <button
          type="button"
          {...actionButton("DuplicateFrame", () =>
            perform(() => duplicateFrameAction(sprite, frameIndex)),
          )}
        >
          New frame from copy
        </button>
        {props.simple && imageLayer && !activeCel ? (
          <button
            type="button"
            {...actionButton("SetCel", () =>
              perform(() => newCelAction(sprite, layerId, frameIndex)),
            )}
          >
            Enable drawing in this frame
          </button>
        ) : null}
        <button
          type="button"
          disabled={sprite.frames.length === 1}
          {...actionButton("RemoveFrame", () =>
            perform(() => deleteFrameAction(sprite, frameIndex)),
          )}
        >
          Delete frame
        </button>
        <button
          type="button"
          data-timeline-advanced
          disabled={frameIndex === 0}
          {...actionButton("MoveFrame", () =>
            perform(() => moveFrameAction(sprite, frameIndex, frameIndex - 1)),
          )}
        >
          Move frame earlier
        </button>
        <button
          type="button"
          data-timeline-advanced
          disabled={frameIndex === sprite.frames.length - 1}
          {...actionButton("MoveFrame", () =>
            perform(() => moveFrameAction(sprite, frameIndex, frameIndex + 1)),
          )}
        >
          Move frame later
        </button>
        <button
          type="button"
          data-timeline-advanced
          {...actionButton("SetFrameDuration", openDuration)}
        >
          Set duration{selectedFrames.length > 1 ? ` (${selectedFrames.length} frames)` : ""}
        </button>
        <button
          type="button"
          data-timeline-advanced
          disabled={sprite.frames.length < 2}
          {...actionButton("Batch", () =>
            perform(() => {
              const action = reverseFramesAction(sprite);
              return action && { ...action, frameIndex: sprite.frames.length - 1 - frameIndex };
            }),
          )}
        >
          Reverse frames
        </button>
        <button
          type="button"
          data-timeline-advanced
          disabled={sprite.frames.length < 3}
          {...actionButton("Batch", () => perform(() => pingPongAction(sprite)))}
        >
          Ping-pong expand
        </button>
      </div>
      <section className="timeline-grid" aria-label="Scrollable timeline">
        {sprite.tags.length > 0 && (
          <div
            className="timeline-tags"
            style={{
              display: "grid",
              gridTemplateColumns: `144px repeat(${sprite.frames.length}, ${cellWidth}px)`,
            }}
          >
            <span
              className="timeline-tags-label"
              style={{ gridRow: `1 / span ${sprite.tags.length}` }}
            >
              Tags
            </span>
            {sprite.tags.map((tag, index) => (
              <button
                type="button"
                key={tag.name}
                className="timeline-tag"
                aria-label={`Edit tag ${tag.name}, frames ${tag.from + 1} to ${tag.to + 1}`}
                aria-pressed={editingTag === tag.name}
                style={
                  {
                    gridColumn: `${tag.from + 2} / span ${tag.to - tag.from + 1}`,
                    gridRow: index + 1,
                    "--tag-color": tagColors[index % tagColors.length],
                  } as CSSProperties
                }
                {...actionButton("timeline_options", () => {
                  setEditingTag(tag.name);
                  props.onTag(tag.name);
                })}
              >
                {tag.name}
              </button>
            ))}
          </div>
        )}
        <table className="timeline-table">
          <caption className="sr-only">
            Layers by frame. Shift-click selects a frame range. Drag a frame handle to reorder; move
            buttons work with a keyboard.
          </caption>
          <colgroup>
            <col style={{ width: 144 }} />
            {sprite.frames.map((frame) => (
              <col key={frame.index} style={{ width: cellWidth }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th scope="col">Layer / frame</th>
              {sprite.frames.map((frame) => (
                <th
                  scope="col"
                  key={frame.index}
                  className={selectedFrames.includes(frame.index) ? "selected" : ""}
                  onDragOver={(event) => {
                    if (drag.current?.revision === revision) event.preventDefault();
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const source = drag.current;
                    drag.current = null;
                    if (source?.revision === revision)
                      perform(() => moveFrameAction(sprite, source.frameIndex, frame.index));
                  }}
                >
                  <button
                    type="button"
                    className="timeline-frame-header"
                    data-scrub-frame={frame.index}
                    aria-label={`Select frame ${frame.index + 1}, ${frame.durationMs} milliseconds`}
                    aria-pressed={frame.index === frameIndex}
                    {...actionButton("timeline", (event) => {
                      if (event.detail === 0) choose(frame.index, layerId, event.shiftKey);
                    })}
                    onDoubleClick={openDuration}
                    onPointerDown={(event) => {
                      if (event.button !== 0) return;
                      scrub.current = true;
                      event.currentTarget.setPointerCapture(event.pointerId);
                      choose(frame.index, layerId, event.shiftKey);
                    }}
                    onPointerMove={(event) => {
                      if (!scrub.current || event.buttons !== 1) return;
                      const hit = document
                        .elementFromPoint(event.clientX, event.clientY)
                        ?.closest<HTMLElement>("[data-scrub-frame]");
                      if (!hit || !event.currentTarget.closest("table")?.contains(hit)) return;
                      const index = Number(hit.dataset.scrubFrame);
                      if (index !== frameIndex) choose(index, layerId, event.shiftKey);
                    }}
                    onPointerUp={() => {
                      scrub.current = false;
                    }}
                    onPointerCancel={() => {
                      scrub.current = false;
                    }}
                    onLostPointerCapture={() => {
                      scrub.current = false;
                    }}
                  >
                    <span>{frame.index + 1}</span>
                    <small>{frame.durationMs} ms</small>
                  </button>
                  <button
                    {...actionAttributes("MoveFrame")}
                    type="button"
                    draggable
                    className="timeline-frame-drag"
                    aria-label={`Drag frame ${frame.index + 1}`}
                    title="Drag to reorder; use Move frame earlier/later with keyboard"
                    onDragStart={(event) => {
                      drag.current = { frameIndex: frame.index, revision };
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", String(frame.index));
                    }}
                    onDragEnd={() => {
                      drag.current = null;
                    }}
                    onClick={() => runAction("timeline", () => choose(frame.index))}
                  >
                    ↔
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ layer: row, depth }) => (
              <tr
                key={row.id}
                data-layer-id={row.id}
                className={row.id === layerId ? "selected-layer" : ""}
              >
                <th scope="row">
                  <button
                    type="button"
                    style={{ paddingInlineStart: 8 + depth * 12 }}
                    {...actionButton("active_target", () => choose(frameIndex, row.id))}
                  >
                    {row.type === "group" ? "▾ " : ""}
                    {row.name}
                    {row.locked ? " 🔒" : ""}
                  </button>
                </th>
                {sprite.frames.map((frame) => {
                  const cel = cels.get(JSON.stringify([row.id, frame.index]));
                  const kind =
                    row.type === "group"
                      ? "group"
                      : cel?.linkedTo
                        ? "linked"
                        : cel
                          ? "cel"
                          : "empty";
                  const active = row.id === layerId && frame.index === frameIndex;
                  return (
                    <td
                      key={frame.index}
                      className={selectedFrames.includes(frame.index) ? "selected" : ""}
                    >
                      <button
                        type="button"
                        className={`timeline-cel ${kind}${active ? " active" : ""}`}
                        aria-label={`${row.name}, frame ${frame.index + 1}, ${kind}`}
                        aria-pressed={active}
                        title={
                          cel
                            ? `Offset ${cel.x}, ${cel.y}${cel.linkedTo ? `; linked to ${cel.linkedTo.layerId}, frame ${cel.linkedTo.frameIndex + 1}` : ""}`
                            : kind === "empty"
                              ? "Empty cell: use New cel to draw here"
                              : row.name
                        }
                        {...actionButton("active_target", (event) =>
                          choose(frame.index, row.id, event.shiftKey),
                        )}
                      >
                        {kind === "group"
                          ? "—"
                          : kind === "linked"
                            ? "↗"
                            : kind === "cel"
                              ? "●"
                              : "○"}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <div className="timeline-toolbar timeline-cel-tools">
        <span>
          {layer ? layer.name : "No layer selected"} · frame {frameIndex + 1}
        </span>
        <button
          type="button"
          disabled={!imageLayer || !!activeCel}
          {...actionButton("SetCel", () =>
            perform(() => newCelAction(sprite, layerId, frameIndex)),
          )}
        >
          New cel
        </button>
        <button
          type="button"
          disabled={!imageLayer || !activeCel}
          {...actionButton("DeleteCel", () =>
            perform(() => deleteCelAction(sprite, layerId, frameIndex)),
          )}
        >
          Delete cel
        </button>
        <button
          type="button"
          disabled={!imageLayer || !previousCel}
          {...actionButton("LinkCel", () =>
            perform(() => linkPreviousCelAction(sprite, layerId, frameIndex)),
          )}
        >
          Link cel to previous
        </button>
        <button
          type="button"
          disabled={!imageLayer || !activeCel?.linkedTo}
          {...actionButton("UnlinkCel", () =>
            perform(() => unlinkCelAction(sprite, layerId, frameIndex)),
          )}
        >
          Unlink cel
        </button>
      </div>
      <details className="timeline-settings">
        <summary {...actionAttributes("menu")}>Tags and tween offsets</summary>
        <label>
          Edit tag
          <select
            aria-label="Tag to edit"
            value={currentTag?.name ?? ""}
            onChange={(event) => setEditingTag(event.currentTarget.value)}
          >
            <option value="">New tag</option>
            {sprite.tags.map((tag) => (
              <option key={tag.name} value={tag.name}>
                {tag.name}
              </option>
            ))}
          </select>
        </label>
        <TagForm
          key={`${sprite.id}:${revision}:${currentTag?.name ?? "new"}:${firstSelected}:${lastSelected}`}
          sprite={sprite}
          tag={currentTag}
          from={firstSelected}
          to={lastSelected}
          perform={perform}
          onSaved={(name) => {
            setEditingTag(name);
            props.onTag(name);
          }}
          onDeleted={() => {
            setEditingTag("");
            if (props.tagName === currentTag?.name) props.onTag("");
          }}
        />
        <form
          className="timeline-tween-form"
          onSubmit={(event) => {
            event.preventDefault();
            perform(() =>
              tweenOffsetAction(sprite, layerId, Number(tweenFrom) - 1, Number(tweenTo) - 1),
            );
          }}
        >
          <label>
            First keyframe
            <input
              aria-label="Tween first keyframe"
              type="number"
              min={1}
              max={sprite.frames.length}
              step={1}
              required
              value={tweenFrom}
              onChange={(event) => setTweenFrom(event.currentTarget.value)}
            />
          </label>
          <label>
            Last keyframe
            <input
              aria-label="Tween last keyframe"
              type="number"
              min={1}
              max={sprite.frames.length}
              step={1}
              required
              value={tweenTo}
              onChange={(event) => setTweenTo(event.currentTarget.value)}
            />
          </label>
          <button
            type="submit"
            {...actionAttributes("Batch")}
            disabled={!imageLayer || sprite.frames.length < 3}
          >
            Tween offset
          </button>
          <small>
            Selected layer only. Existing pixels stay intact; empty interior cells copy the first
            key. Offsets round with floor(value + 0.5).
          </small>
        </form>
      </details>
      {durationOpen && (
        <dialog
          ref={durationDialog}
          className="timeline-duration-dialog"
          aria-labelledby="timeline-duration-title"
          onCancel={() => setDurationOpen(false)}
          onClose={() => setDurationOpen(false)}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (perform(() => durationAction(sprite, selectedFrames, Number(duration))))
                setDurationOpen(false);
            }}
          >
            <h3 id="timeline-duration-title">Frame duration</h3>
            <p>
              Apply to {selectedFrames.length} selected frame
              {selectedFrames.length === 1 ? "" : "s"}.
            </p>
            <label>
              Milliseconds
              <input
                aria-label="Frame duration milliseconds"
                type="number"
                min={1}
                step={1}
                required
                autoFocus
                value={duration}
                onChange={(event) => setDuration(event.currentTarget.value)}
              />
            </label>
            <button type="submit" {...actionAttributes("SetFrameDuration")}>
              Apply duration
            </button>
            <button type="button" {...actionButton("closeDialog", () => setDurationOpen(false))}>
              Cancel
            </button>
          </form>
        </dialog>
      )}
    </section>
  );
}
