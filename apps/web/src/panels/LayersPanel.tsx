import { blendModeSchema, type Layer, type Palette, type Sprite } from "@dottery/core";
import { useEffect, useRef, useState } from "react";
import { actionAttributes, actionButton } from "../actions/registry.js";
import {
  addLayerAction,
  deleteLayerAction,
  duplicateLayerAction,
  type LayerAction,
  layerRows,
  layerSubtree,
  layerThumbnail,
  mergeLayerAction,
  moveLayerAction,
  parentLayerAction,
  propertyLayerAction,
  renameLayerAction,
  reorderLayerAction,
  submitLayerAction,
} from "./layers.js";
import type { LayersPanelProps } from "./types.js";

function LayerGlyph({ type, enabled }: { type: "eye" | "lock"; enabled: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {type === "eye" ? (
        <>
          <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
          {!enabled && <path d="m3 3 18 18" />}
        </>
      ) : (
        <>
          <path d="M5 10h14v11H5V10Zm7 4v3" />
          <path d={enabled ? "M8 10V6a4 4 0 0 1 8 0v4" : "M8 10V6a4 4 0 0 1 8 0"} />
        </>
      )}
    </svg>
  );
}

function LayerThumbnail({
  sprite,
  palette,
  layer,
  revision,
  frameIndex,
}: {
  sprite: Sprite;
  palette: Palette;
  layer: Layer;
  revision: number;
  frameIndex: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [failure, setFailure] = useState("");
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) =>
      setVisible(entry?.isIntersecting ?? false),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    const element = canvas.current;
    if (!element) return;
    try {
      const context = element.getContext("2d");
      if (!context) throw new Error("Canvas 2D is unavailable.");
      context.imageSmoothingEnabled = false;
      context.clearRect(0, 0, 32, 32);
      const image = layerThumbnail(sprite, palette, layer.id, frameIndex);
      context.putImageData(
        new ImageData(new Uint8ClampedArray(image.data), image.width, image.height),
        0,
        0,
      );
      element.dataset.revision = String(revision);
      setFailure("");
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Cannot render this layer.");
    }
  }, [visible, sprite, palette, layer.id, revision, frameIndex]);
  return (
    <span className="layer-preview">
      <canvas
        ref={canvas}
        className="layer-thumbnail"
        width="32"
        height="32"
        role="img"
        aria-label={`${layer.name} thumbnail`}
        style={{ imageRendering: "pixelated" }}
      />
      {failure && <small role="status">Preview unavailable: {failure}</small>}
    </span>
  );
}

type Perform = (action: () => LayerAction | undefined) => boolean;

function LayerSettings({
  sprite,
  layer,
  revision,
  renaming,
  onRename,
  perform,
}: {
  sprite: Sprite;
  layer: Layer;
  revision: number;
  renaming: boolean;
  onRename: (open: boolean) => void;
  perform: Perform;
}) {
  const [opacity, setOpacity] = useState(layer.opacity);
  const pendingOpacity = useRef<{ value: number; revision: number } | null>(null);
  const [name, setName] = useState(layer.name);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setOpacity(layer.opacity);
    if (pendingOpacity.current?.revision !== revision) pendingOpacity.current = null;
  }, [layer.opacity, revision]);
  useEffect(() => {
    if (renaming) {
      setName(layer.name);
      nameInput.current?.focus();
      nameInput.current?.select();
    }
  }, [layer.name, renaming]);
  const descendants = layerSubtree(sprite, layer.id);
  function commitOpacity() {
    const draft = pendingOpacity.current;
    pendingOpacity.current = null;
    if (!draft || draft.revision !== revision || draft.value === layer.opacity) return;
    if (!perform(() => propertyLayerAction(sprite, layer.id, { opacity: draft.value })))
      setOpacity(layer.opacity);
  }
  return (
    <div className="layer-settings">
      <label className="select-field">
        Opacity <output>{opacity} / 255</output>
        <input
          {...actionAttributes("SetLayerProperties")}
          aria-label="Layer opacity"
          type="range"
          min="0"
          max="255"
          step="1"
          value={opacity}
          onChange={(event) => {
            const value = Number(event.currentTarget.value);
            setOpacity(value);
            pendingOpacity.current = { value, revision };
          }}
          onPointerUp={commitOpacity}
          onPointerCancel={() => {
            pendingOpacity.current = null;
            setOpacity(layer.opacity);
          }}
          onBlur={commitOpacity}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              pendingOpacity.current = null;
              setOpacity(layer.opacity);
            }
          }}
          onKeyUp={(event) => {
            if (
              [
                "ArrowLeft",
                "ArrowRight",
                "ArrowUp",
                "ArrowDown",
                "Home",
                "End",
                "PageUp",
                "PageDown",
                "Enter",
              ].includes(event.key)
            )
              commitOpacity();
          }}
        />
      </label>
      <label className="select-field">
        Blend
        <select
          {...actionAttributes("SetLayerProperties")}
          aria-label="Layer blend mode"
          value={layer.blendMode}
          onChange={(event) => {
            const blendMode = blendModeSchema.parse(event.currentTarget.value);
            perform(() => propertyLayerAction(sprite, layer.id, { blendMode }));
          }}
        >
          {blendModeSchema.options.map((mode) => (
            <option key={mode} value={mode}>
              {mode[0]?.toUpperCase()}
              {mode.slice(1)}
            </option>
          ))}
        </select>
      </label>
      <label className="select-field">
        Parent
        <select
          {...actionAttributes("ReorderLayer")}
          aria-label="Parent group"
          value={layer.parentId ?? ""}
          onChange={(event) => {
            const parentId = event.currentTarget.value || null;
            if (parentId !== (layer.parentId ?? null))
              perform(() => parentLayerAction(sprite, layer.id, parentId));
          }}
        >
          <option value="">No group</option>
          {sprite.layers
            .filter((entry) => entry.type === "group" && !descendants.has(entry.id))
            .map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
        </select>
      </label>
      {renaming ? (
        <form
          className="layer-rename"
          onSubmit={(event) => {
            event.preventDefault();
            if (
              name.trim() === layer.name ||
              perform(() => renameLayerAction(sprite, layer.id, name))
            )
              onRename(false);
          }}
        >
          <label className="select-field">
            Name
            <input
              ref={nameInput}
              aria-label="Layer name"
              value={name}
              maxLength={256}
              required
              onChange={(event) => setName(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  onRename(false);
                }
              }}
            />
          </label>
          <button type="submit" className="button" {...actionAttributes("RenameLayer")}>
            Save name
          </button>
          <button
            type="button"
            className="button"
            {...actionButton("closeDialog", () => onRename(false))}
          >
            Cancel rename
          </button>
        </form>
      ) : (
        <button
          type="button"
          className="button"
          aria-label="Rename layer"
          {...actionButton("RenameLayer", () => onRename(true))}
        >
          Rename
        </button>
      )}
    </div>
  );
}

export function LayersPanel({
  simple = false,
  sprite,
  palette,
  activeId,
  revision,
  frameIndex = 0,
  watchLayerId,
  onSelect,
  onCommand,
  error,
}: LayersPanelProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [renameId, setRenameId] = useState<string | null>(null);
  const dragging = useRef<{ id: string; spriteId: string; revision: number } | null>(null);
  const active = sprite.layers.find((layer) => layer.id === activeId);
  const rows = layerRows(sprite, collapsed);
  const up = active && moveLayerAction(sprite, active.id, "up");
  const down = active && moveLayerAction(sprite, active.id, "down");
  const merge = active && mergeLayerAction(sprite, active.id);
  const canDelete = active && layerSubtree(sprite, active.id).size < sprite.layers.length;

  function perform(build: () => LayerAction | undefined) {
    try {
      const action = build();
      if (!action) return false;
      submitLayerAction(action, onCommand, onSelect);
      return true;
    } catch (failure) {
      error(failure instanceof Error ? failure.message : "Cannot change this layer.");
      return false;
    }
  }
  function add(type: "image" | "group") {
    const parentId = active?.type === "group" ? active.id : active?.parentId;
    if (perform(() => addLayerAction(sprite, type, parentId, frameIndex)) && parentId) {
      setCollapsed((previous) => {
        const next = new Set(previous);
        next.delete(parentId);
        return next;
      });
    }
  }
  return (
    <section className="panel-section layers-panel" aria-label="Layers">
      <h3>Layers</h3>
      <div className="panel-actions layer-actions">
        <button
          type="button"
          className="button"
          aria-label="Add image layer"
          data-tour-action="layer"
          {...actionButton("AddLayer", () => add("image"))}
        >
          Add layer
        </button>
        <button
          type="button"
          className="button"
          aria-label="Add group"
          hidden={simple}
          {...actionButton("AddLayer", () => add("group"))}
        >
          Add group
        </button>
      </div>
      <ul className="layer-list" aria-label="Layer stack">
        {rows.map(({ layer, depth }) => (
          <li
            key={layer.id}
            className={`layer-row${layer.id === activeId ? " is-active" : ""}`}
            data-active={layer.id === activeId}
            data-watch-added={layer.id === watchLayerId ? "true" : undefined}
            style={{ paddingInlineStart: Math.min(depth, 6) * 12 }}
            draggable={!simple}
            onDragStart={(event) => {
              dragging.current = { id: layer.id, spriteId: sprite.id, revision };
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", layer.id);
            }}
            onDragEnd={() => {
              dragging.current = null;
            }}
            onDragOver={(event) => {
              if (dragging.current?.spriteId === sprite.id) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
              }
            }}
            onDrop={(event) => {
              event.preventDefault();
              const source = dragging.current;
              dragging.current = null;
              if (source?.spriteId !== sprite.id || source.revision !== revision) return;
              perform(() => reorderLayerAction(sprite, source.id, layer.id));
            }}
          >
            <button
              type="button"
              className="icon-button"
              aria-label={`${layer.visible ? "Hide" : "Show"} ${layer.name}`}
              aria-pressed={layer.visible}
              title={layer.visible ? "Hide layer" : "Show layer"}
              {...actionButton("SetLayerProperties", () =>
                perform(() => propertyLayerAction(sprite, layer.id, { visible: !layer.visible })),
              )}
            >
              <LayerGlyph type="eye" enabled={layer.visible} />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={`${layer.locked ? "Unlock" : "Lock"} ${layer.name}`}
              aria-pressed={layer.locked}
              title={layer.locked ? "Unlock layer" : "Lock layer"}
              {...actionButton("SetLayerProperties", () =>
                perform(() => propertyLayerAction(sprite, layer.id, { locked: !layer.locked })),
              )}
            >
              <LayerGlyph type="lock" enabled={layer.locked} />
            </button>
            {layer.type === "group" && (
              <button
                type="button"
                className="icon-button"
                aria-label={`${collapsed.has(layer.id) ? "Expand" : "Collapse"} ${layer.name}`}
                aria-expanded={!collapsed.has(layer.id)}
                {...actionButton("menu", () =>
                  setCollapsed((previous) => {
                    const next = new Set(previous);
                    if (next.has(layer.id)) next.delete(layer.id);
                    else next.add(layer.id);
                    return next;
                  }),
                )}
              >
                {collapsed.has(layer.id) ? "▸" : "▾"}
              </button>
            )}
            <button
              type="button"
              className="layer-select"
              aria-label={`Select ${layer.name}`}
              aria-pressed={layer.id === activeId}
              {...actionButton("active_target", () => onSelect(layer.id))}
              onDoubleClick={() => {
                if (simple) return;
                onSelect(layer.id);
                setRenameId(layer.id);
              }}
            >
              <LayerThumbnail
                sprite={sprite}
                palette={palette}
                layer={layer}
                revision={revision}
                frameIndex={frameIndex}
              />
              <span className="layer-name">{layer.name}</span>
              {layer.type === "group" && <small>Group</small>}
            </button>
          </li>
        ))}
      </ul>
      <div className="panel-actions layer-actions layer-advanced" hidden={simple}>
        <button
          type="button"
          className="button"
          aria-label="Move layer up"
          disabled={!up}
          {...actionButton("ReorderLayer", () =>
            perform(() => active && moveLayerAction(sprite, active.id, "up")),
          )}
        >
          Up
        </button>
        <button
          type="button"
          className="button"
          aria-label="Move layer down"
          disabled={!down}
          {...actionButton("ReorderLayer", () =>
            perform(() => active && moveLayerAction(sprite, active.id, "down")),
          )}
        >
          Down
        </button>
        <button
          type="button"
          className="button"
          aria-label="Duplicate layer"
          disabled={!active}
          {...actionButton("DuplicateLayer", () =>
            perform(() => active && duplicateLayerAction(sprite, active.id)),
          )}
        >
          Duplicate
        </button>
        <button
          type="button"
          className="button"
          aria-label="Delete layer"
          disabled={!canDelete}
          {...actionButton("RemoveLayer", () =>
            perform(() => active && deleteLayerAction(sprite, active.id)),
          )}
        >
          Delete
        </button>
        <button
          type="button"
          className="button"
          aria-label="Merge down"
          disabled={!merge}
          {...actionButton("MergeDown", () =>
            perform(() => active && mergeLayerAction(sprite, active.id)),
          )}
        >
          Merge down
        </button>
      </div>
      {!simple &&
        (active ? (
          <LayerSettings
            key={`${sprite.id}:${active.id}`}
            sprite={sprite}
            layer={active}
            revision={revision}
            renaming={renameId === active.id}
            onRename={(open) => setRenameId(open ? active.id : null)}
            perform={perform}
          />
        ) : (
          <p className="field-hint">Select a layer to edit its properties.</p>
        ))}
      <p className="field-hint" hidden={simple}>
        Top layers appear first. Drag onto a row to reorder; use Up / Down or Parent for keyboard
        access. Previews show the active frame.
      </p>
    </section>
  );
}
