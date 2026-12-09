import { type ReactNode, useRef, useState } from "react";
import { actionAttributes, actionButton, runAction } from "../actions/registry.js";

type DockPanel = { id: string; title: string; content: ReactNode; keepMounted?: boolean };
export function PanelDock({ panels, simple = false }: { panels: DockPanel[]; simple?: boolean }) {
  const [order, setOrder] = useState(() => panels.map(({ id }) => id));
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const dragging = useRef<string | null>(null);
  const contents = useRef(new Map<string, HTMLDivElement>());
  function move(id: string, to: number) {
    setOrder((old) => {
      const next = old.filter((entry) => entry !== id);
      next.splice(Math.max(0, Math.min(to, next.length)), 0, id);
      return next;
    });
  }
  return (
    <div className="panel-dock">
      {order.map((id, index) => {
        const hidden = simple && id !== "layers" && id !== "color";
        const panel = panels.find((entry) => entry.id === id);
        if (!panel?.content || (hidden && !panel.keepMounted)) return null;
        const closed = collapsed.includes(id);
        return (
          <section
            key={id}
            aria-label={`${panel.title} dock`}
            className="dock-panel"
            data-panel={id}
            hidden={hidden}
            onDragOver={(event) => {
              if (dragging.current) event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              const source = dragging.current;
              dragging.current = null;
              if (source) runAction("panels", () => move(source, index));
            }}
          >
            <div className="dock-panel-heading">
              <button
                type="button"
                draggable
                onDragStart={(event) => {
                  dragging.current = id;
                  event.dataTransfer.setData("text/plain", id);
                }}
                onDragEnd={() => {
                  dragging.current = null;
                }}
                aria-label={`Toggle ${panel.title} panel`}
                aria-expanded={!closed}
                {...actionButton("panels", () =>
                  setCollapsed((old) =>
                    closed ? old.filter((entry) => entry !== id) : [...old, id],
                  ),
                )}
              >
                {closed ? "▸" : "▾"} {panel.title}
              </button>
              <button
                type="button"
                aria-label={`Move ${panel.title} panel up`}
                disabled={index === 0}
                {...actionButton("panels", () => move(id, index - 1))}
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={`Move ${panel.title} panel down`}
                disabled={index === order.length - 1}
                {...actionButton("panels", () => move(id, index + 1))}
              >
                ↓
              </button>
              <details className="panel-size">
                <summary {...actionAttributes("menu")} aria-label={`Resize ${panel.title} panel`}>
                  Size
                </summary>
                <label>
                  Height
                  <input
                    {...actionAttributes("panels")}
                    aria-label={`${panel.title} panel height`}
                    type="range"
                    min={160}
                    max={1200}
                    step={20}
                    value={heights[id] ?? 400}
                    onChange={(event) => {
                      const height = Number(event.currentTarget.value);
                      runAction("panels", () => setHeights((old) => ({ ...old, [id]: height })));
                    }}
                  />
                </label>
                <button
                  type="button"
                  {...actionButton("panels", () => {
                    contents.current.get(id)?.style.removeProperty("height");
                    setHeights((old) => {
                      const next = { ...old };
                      delete next[id];
                      return next;
                    });
                  })}
                >
                  Fit content
                </button>
              </details>
            </div>
            <div
              ref={(element) => {
                if (element) contents.current.set(id, element);
                else contents.current.delete(id);
              }}
              className="dock-panel-content"
              hidden={closed}
              style={heights[id] ? { height: heights[id] } : undefined}
            >
              {panel.content}
            </div>
          </section>
        );
      })}
    </div>
  );
}
