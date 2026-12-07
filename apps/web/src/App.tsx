import { cloneProject, type Project, type RGBA } from "@dottery/core";
import { type CommandData, History } from "@dottery/core/commands";
import { renderFrames } from "@dottery/core/formats";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type CanvasStatus, CanvasView, type CanvasViewHandle } from "./canvas/CanvasView.js";
import { type GuideGrid, ZOOM_LEVELS } from "./canvas/view.js";
import { createDemoProject } from "./demo.js";
import { Icon } from "./Icon.js";
import { IntegerField } from "./IntegerField.js";
import { ToolControls } from "./ToolControls.js";
import { createDrawingTool } from "./tools/drawing.js";
import type { ToolSettings } from "./tools/types.js";

type AppProps = { project?: Project; initialZoom?: number };
const GUIDE: GuideGrid = { enabled: false, spacingX: 8, spacingY: 8, offsetX: 0, offsetY: 0 };

function colorHex(color: NonNullable<CanvasStatus["color"]>): string {
  return `#${[color.r, color.g, color.b, color.a].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

export function App({ project: initialProject, initialZoom }: AppProps) {
  const [project] = useState(() =>
    initialProject ? cloneProject(initialProject) : createDemoProject(),
  );
  const [history] = useState(() => new History(project));
  const [revision, setRevision] = useState(0);
  const [editError, setEditError] = useState<string | null>(null);
  const [settings, setSettings] = useState<ToolSettings>(() => {
    const palette = project.palettes.find((item) => item.id === project.sprites[0]?.paletteId);
    return {
      name: "pan",
      size: 1,
      shape: "square",
      pixelPerfect: false,
      pressure: false,
      filled: false,
      primary: palette?.colors[1] ?? palette?.colors[0] ?? { r: 54, g: 90, b: 90, a: 255 },
      secondary: palette?.colors[2] ?? palette?.colors[0] ?? { r: 207, g: 134, b: 68, a: 255 },
    };
  });
  const [pixelGrid, setPixelGrid] = useState(true);
  const [guide, setGuide] = useState<GuideGrid>(() => ({ ...GUIDE }));
  const [panelsOpen, setPanelsOpen] = useState(false);
  const [status, setStatus] = useState<CanvasStatus>({
    x: null,
    y: null,
    color: null,
    zoom: initialZoom ?? 1,
    pixelScale: initialZoom ?? 1,
    devicePixelRatio: 1,
  });
  const canvasApi = useRef<CanvasViewHandle | null>(null);
  const panelsButton = useRef<HTMLButtonElement | null>(null);
  const sprite = project.sprites[0];
  const cel = sprite?.cels.find(
    (item) =>
      item.frameIndex === 0 &&
      sprite.layers.some((layer) => layer.id === item.layerId && layer.type === "image"),
  );
  const commit = useCallback(
    (command: CommandData, label: string) => {
      history.execute(command, { label });
      setEditError(null);
      setRevision((value) => value + 1);
    },
    [history],
  );
  const pick = useCallback((color: RGBA, secondary: boolean) => {
    setSettings((previous) => ({ ...previous, [secondary ? "secondary" : "primary"]: color }));
  }, []);
  const tool = useMemo(
    () =>
      sprite && cel
        ? createDrawingTool({
            project,
            target: { spriteId: sprite.id, layerId: cel.layerId, frameIndex: 0 },
            getSettings: () => settings,
            commit,
            pick,
            error: setEditError,
          })
        : null,
    [project, sprite, cel, settings, commit, pick],
  );
  const navigateHistory = useCallback(
    (redo: boolean) => {
      tool?.cancel();
      try {
        if (redo) history.redo();
        else history.undo();
        setRevision((value) => value + 1);
        setEditError(null);
      } catch (error) {
        setEditError(error instanceof Error ? error.message : "Could not change history");
      }
    },
    [tool, history],
  );
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        (event.target instanceof Element &&
          event.target.closest("input,select,textarea,[contenteditable=true]"))
      )
        return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      event.preventDefault();
      navigateHistory(key === "y" || event.shiftKey);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [navigateHistory]);
  const rendered = useMemo(() => {
    // History mutates through core commands; its revision invalidates this owned composite.
    void revision;
    const sprite = project.sprites[0];
    if (!sprite) return { image: null, error: null };
    try {
      return {
        image: renderFrames(project, sprite.id, { frames: [0] })[0]?.image ?? null,
        error: null,
      };
    } catch (error) {
      return { image: null, error: error instanceof Error ? error.message : "Invalid sprite" };
    }
  }, [project, revision]);
  const onStatus = useCallback((next: CanvasStatus) => {
    setStatus((previous) =>
      previous.x === next.x &&
      previous.y === next.y &&
      previous.zoom === next.zoom &&
      previous.pixelScale === next.pixelScale &&
      previous.devicePixelRatio === next.devicePixelRatio &&
      previous.color?.r === next.color?.r &&
      previous.color?.g === next.color?.g &&
      previous.color?.b === next.color?.b &&
      previous.color?.a === next.color?.a
        ? previous
        : next,
    );
  }, []);
  const palette = project.palettes.find((item) => item.id === sprite?.paletteId);
  const swatches = useMemo(
    () => [...new Map(palette?.colors.map((color) => [colorHex(color), color] as const) ?? [])],
    [palette],
  );
  const hex = status.color ? colorHex(status.color) : null;
  const zoomOptions = ZOOM_LEVELS.includes(status.zoom)
    ? ZOOM_LEVELS
    : [...ZOOM_LEVELS, status.zoom].sort((a, b) => a - b);
  const updateGuide = <K extends keyof GuideGrid>(key: K, value: GuideGrid[K]) =>
    setGuide((previous) => ({ ...previous, [key]: value }));

  return (
    <div className="editor-shell">
      <a className="skip-link" href="#canvas-workspace">
        Skip to canvas
      </a>
      <header className="menu-bar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          <h1>Dottery</h1>
        </div>
        <nav aria-label="Application menu" className="application-menu">
          <button
            type="button"
            disabled
            className="future-menu"
            title="File operations are not available in this view"
          >
            File
          </button>
          <details className="menu-popover">
            <summary>Edit</summary>
            <div className="menu-content">
              <button
                type="button"
                disabled={history.undoCount === 0}
                onClick={() => navigateHistory(false)}
              >
                Undo <kbd>Ctrl Z</kbd>
              </button>
              <button
                type="button"
                disabled={history.redoCount === 0}
                onClick={() => navigateHistory(true)}
              >
                Redo <kbd>Ctrl Shift Z</kbd>
              </button>
            </div>
          </details>
          <button
            type="button"
            disabled
            className="future-menu"
            title="Sprite editing is not available in this view"
          >
            Sprite
          </button>
          <details className="menu-popover">
            <summary>View</summary>
            <div className="menu-content">
              <button type="button" onClick={() => canvasApi.current?.fit()} disabled={!sprite}>
                Fit canvas <kbd>0</kbd>
              </button>
              <button
                type="button"
                onClick={() => canvasApi.current?.setZoom(1)}
                disabled={!sprite}
              >
                Actual size <kbd>1</kbd>
              </button>
              <button type="button" onClick={() => setPixelGrid((value) => !value)}>
                Toggle pixel grid
              </button>
            </div>
          </details>
          <details className="menu-popover">
            <summary>Help</summary>
            <div className="menu-content shortcut-help">
              <strong>Canvas navigation</strong>
              <p>Drag with the hand, hold Space and drag, or use the middle mouse button.</p>
              <p>Scroll to zoom. Use two fingers to pan or pinch to zoom.</p>
              <dl>
                <dt>Arrow keys</dt>
                <dd>Pan canvas</dd>
                <dt>+ / −</dt>
                <dd>Zoom</dd>
                <dt>0</dt>
                <dd>Fit canvas</dd>
                <dt>1</dt>
                <dd>Actual size</dd>
              </dl>
              <p>Keyboard shortcuts work when the canvas is focused.</p>
              <p>
                Select a drawing tool, then drag to preview and release to apply. Alt-click picks a
                color. Escape cancels.
              </p>
            </div>
          </details>
        </nav>
        <span className="view-only">{history.undoCount > 0 ? "Edited" : "Local document"}</span>
        <button
          className="icon-button panel-toggle"
          type="button"
          ref={panelsButton}
          aria-label="View panels"
          aria-expanded={panelsOpen}
          aria-controls="view-inspector"
          onClick={() => setPanelsOpen((open) => !open)}
        >
          <Icon name="settings" />
        </button>
      </header>

      <div className="document-bar">
        <div className="document-tab">
          <span className="document-dot" aria-hidden="true" />
          <span>{sprite?.name ?? "No document"}</span>
        </div>
        <span className="document-meta">
          {sprite ? `${sprite.width} × ${sprite.height} px` : ""}
        </span>
        <div className="canvas-actions">
          <button
            type="button"
            className="button compact"
            aria-label="Undo"
            title={history.undoLabel ? `Undo ${history.undoLabel}` : "Undo"}
            disabled={history.undoCount === 0}
            onClick={() => navigateHistory(false)}
          >
            ↶
          </button>
          <button
            type="button"
            className="button compact"
            aria-label="Redo"
            title={history.redoLabel ? `Redo ${history.redoLabel}` : "Redo"}
            disabled={history.redoCount === 0}
            onClick={() => navigateHistory(true)}
          >
            ↷
          </button>
          <button
            className="icon-button"
            type="button"
            aria-label="Zoom out"
            title="Zoom out (−)"
            disabled={!sprite}
            onClick={() => canvasApi.current?.zoomOut()}
          >
            <Icon name="minus" />
          </button>
          <label className="zoom-control">
            <span className="sr-only">Zoom</span>
            <select
              aria-label="Zoom"
              value={status.zoom}
              disabled={!sprite}
              onChange={(event) => canvasApi.current?.setZoom(Number(event.currentTarget.value))}
            >
              {zoomOptions.map((zoom) => (
                <option key={zoom} value={zoom}>
                  {zoom * 100}%
                </option>
              ))}
            </select>
          </label>
          <button
            className="icon-button"
            type="button"
            aria-label="Zoom in"
            title="Zoom in (+)"
            disabled={!sprite}
            onClick={() => canvasApi.current?.zoomIn()}
          >
            <Icon name="plus" />
          </button>
          <span className="control-divider" />
          <button
            className="button compact"
            type="button"
            aria-label="Fit canvas"
            title="Fit canvas (0)"
            disabled={!sprite}
            onClick={() => canvasApi.current?.fit()}
          >
            <Icon name="fit" />
            <span>Fit</span>
          </button>
        </div>
      </div>

      <aside className="tool-rail" aria-label="Tools">
        {(
          [
            ["pan", "Pan"],
            ["pencil", "Pencil"],
            ["eraser", "Eraser"],
            ["line", "Line"],
            ["rectangle", "Rectangle"],
            ["ellipse", "Ellipse"],
            ["fill", "Fill"],
            ["picker", "Color picker"],
            ["gradient", "Gradient"],
          ] as const
        ).map(([icon, label]) => (
          <button
            key={label}
            className={`tool-button${settings.name === icon ? " selected" : ""}`}
            type="button"
            aria-label={label}
            aria-pressed={settings.name === icon}
            disabled={!cel}
            title={label}
            onClick={() => {
              tool?.cancel();
              setSettings((previous) => ({ ...previous, name: icon }));
            }}
          >
            <Icon name={icon} />
          </button>
        ))}
        <span className="tool-divider" />
        <button
          type="button"
          className="tool-button"
          aria-label="Selection"
          disabled
          title="Selection tools coming soon"
        >
          <Icon name="selection" />
        </button>
        <span className="rail-spacer" />
        <button
          className="tool-button"
          type="button"
          aria-label="Toggle pixel grid"
          aria-pressed={pixelGrid}
          title="Toggle pixel grid"
          onClick={() => setPixelGrid((value) => !value)}
        >
          <Icon name="grid" />
        </button>
      </aside>

      <main
        id="canvas-workspace"
        aria-label="Canvas workspace"
        className="canvas-workspace"
        tabIndex={-1}
      >
        <CanvasView
          ref={canvasApi}
          image={rendered.image}
          pixelGrid={pixelGrid}
          guide={guide}
          onStatus={onStatus}
          tool={tool}
          {...(initialZoom === undefined ? {} : { initialZoom })}
        />
        {!sprite || rendered.error ? (
          <div className="canvas-empty" role={rendered.error ? "alert" : undefined}>
            <strong>{rendered.error ? "Could not render sprite" : "No sprite loaded"}</strong>
            <p>{rendered.error ?? "A sprite will appear here when a document is loaded."}</p>
          </div>
        ) : null}
        {editError ? (
          <div className="drawing-error" role="alert">
            <span>{editError}</span>
            <button
              type="button"
              aria-label="Dismiss drawing error"
              onClick={() => setEditError(null)}
            >
              ×
            </button>
          </div>
        ) : null}
      </main>

      <aside
        id="view-inspector"
        aria-label="View settings"
        className={`view-inspector${panelsOpen ? " is-open" : ""}`}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setPanelsOpen(false);
            panelsButton.current?.focus();
          }
        }}
      >
        <div className="inspector-heading">
          <h2>View</h2>
          <button
            className="panel-close"
            type="button"
            aria-label="Close panels"
            onClick={() => {
              setPanelsOpen(false);
              panelsButton.current?.focus();
            }}
          >
            ×
          </button>
        </div>
        <ToolControls
          settings={settings}
          onChange={(next) => {
            tool?.cancel();
            setSettings(next);
          }}
          colors={palette?.colors ?? []}
          indexed={sprite?.colorMode === "indexed"}
        />
        <section className="panel-section">
          <h3>Display</h3>
          <label className="toggle-row">
            <span>Pixel grid</span>
            <input
              type="checkbox"
              checked={pixelGrid}
              onChange={(event) => setPixelGrid(event.currentTarget.checked)}
            />
          </label>
          <p className="field-hint">Visible from 600% zoom.</p>
          <label className="toggle-row">
            <span>Guide grid</span>
            <input
              type="checkbox"
              checked={guide.enabled}
              onChange={(event) => updateGuide("enabled", event.currentTarget.checked)}
            />
          </label>
          <fieldset className="guide-fields" disabled={!guide.enabled}>
            <legend className="sr-only">Guide grid geometry</legend>
            <IntegerField
              label="Width"
              name="Guide spacing X"
              value={guide.spacingX}
              min={1}
              max={2048}
              onCommit={(value) => updateGuide("spacingX", value)}
            />
            <IntegerField
              label="Height"
              name="Guide spacing Y"
              value={guide.spacingY}
              min={1}
              max={2048}
              onCommit={(value) => updateGuide("spacingY", value)}
            />
            <IntegerField
              label="Offset X"
              name="Guide offset X"
              value={guide.offsetX}
              min={-1000000}
              max={1000000}
              onCommit={(value) => updateGuide("offsetX", value)}
            />
            <IntegerField
              label="Offset Y"
              name="Guide offset Y"
              value={guide.offsetY}
              min={-1000000}
              max={1000000}
              onCommit={(value) => updateGuide("offsetY", value)}
            />
          </fieldset>
        </section>
        <section className="panel-section">
          <h3>Navigate</h3>
          <fieldset className="pan-pad" aria-label="Pan controls" disabled={!sprite}>
            <button
              type="button"
              aria-label="Pan up"
              onClick={() => canvasApi.current?.panBy(0, -32)}
            >
              ↑
            </button>
            <button
              type="button"
              aria-label="Pan left"
              onClick={() => canvasApi.current?.panBy(-32, 0)}
            >
              ←
            </button>
            <button
              type="button"
              aria-label="Center canvas"
              onClick={() => canvasApi.current?.fit()}
            >
              <Icon name="fit" />
            </button>
            <button
              type="button"
              aria-label="Pan right"
              onClick={() => canvasApi.current?.panBy(32, 0)}
            >
              →
            </button>
            <button
              type="button"
              aria-label="Pan down"
              onClick={() => canvasApi.current?.panBy(0, 32)}
            >
              ↓
            </button>
          </fieldset>
          <p className="field-hint">Space + drag to pan. Scroll to zoom.</p>
        </section>
        <section className="panel-section document-info">
          <h3>Document</h3>
          <dl>
            <dt>Sprite</dt>
            <dd>{sprite?.name ?? "None"}</dd>
            <dt>Size</dt>
            <dd>{sprite ? `${sprite.width} × ${sprite.height} px` : "—"}</dd>
            <dt>Mode</dt>
            <dd>{sprite?.colorMode === "indexed" ? "Indexed" : sprite ? "RGBA" : "—"}</dd>
            <dt>Frame</dt>
            <dd>{sprite ? "1" : "—"}</dd>
          </dl>
          {palette ? (
            <>
              <h4>Document colors</h4>
              <ul className="document-colors" aria-label="Document colors">
                {swatches.map(([key, color]) => (
                  <li key={key} title={key}>
                    <span
                      className="color-swatch"
                      aria-hidden="true"
                      style={{
                        backgroundColor: `rgba(${color.r},${color.g},${color.b},${color.a / 255})`,
                      }}
                    />
                    <span className="sr-only">{key}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      </aside>

      <section className="timeline-area" aria-label="Timeline">
        <div className="timeline-heading">
          <h2>Timeline</h2>
        </div>
        <div className="timeline-empty" />
      </section>
      <footer className="status-bar" role="status" aria-label="Pixel status" aria-live="off">
        <span className="coordinate-status">
          x <b data-testid="pixel-x">{status.x ?? "—"}</b>
          <span>
            y <b data-testid="pixel-y">{status.y ?? "—"}</b>
          </span>
        </span>
        <span className="pixel-color">
          <i
            aria-hidden="true"
            style={{
              backgroundColor: status.color
                ? `rgba(${status.color.r},${status.color.g},${status.color.b},${status.color.a / 255})`
                : "transparent",
            }}
          />
          <span data-testid="pixel-color">{hex ?? "No pixel"}</span>
        </span>
        <span className="status-spacer" />
        <span className="physical-scale">{status.pixelScale} screen px / sprite px</span>
        <span className="status-zoom">{status.zoom * 100}%</span>
      </footer>
    </div>
  );
}
