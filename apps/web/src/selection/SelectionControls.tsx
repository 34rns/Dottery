import type { Symmetry, TileMode } from "@dottery/core/symmetry";
import { actionAttributes, actionButton } from "../actions/registry.js";
import { IntegerField } from "../IntegerField.js";

export type SymmetrySettings = { mode: Symmetry["mode"]; x2: number; y2: number; count: number };
export function symmetryValue(settings: SymmetrySettings): Symmetry {
  switch (settings.mode) {
    case "horizontal":
      return { mode: settings.mode, axisX2: settings.x2 };
    case "vertical":
      return { mode: settings.mode, axisY2: settings.y2 };
    case "both":
      return { mode: settings.mode, axisX2: settings.x2, axisY2: settings.y2 };
    case "radial":
      return {
        mode: settings.mode,
        centerX2: settings.x2,
        centerY2: settings.y2,
        count: settings.count,
      };
    default:
      return { mode: "none" };
  }
}

export function SelectionControls({
  tolerance,
  contiguous,
  onWandChange,
  symmetry,
  onSymmetryChange,
  tile,
  onTileChange,
  onDragAxis,
  floating,
  onCommit,
  onCancel,
  onNudge,
}: {
  tolerance: number;
  contiguous: boolean;
  onWandChange: (tolerance: number, contiguous: boolean) => void;
  symmetry: SymmetrySettings;
  onSymmetryChange: (value: SymmetrySettings) => void;
  tile: TileMode;
  onTileChange: (value: TileMode) => void;
  onDragAxis: () => void;
  floating: boolean;
  onCommit: () => void;
  onCancel: () => void;
  onNudge: (dx: number, dy: number) => void;
}) {
  return (
    <>
      <section className="panel-section" aria-label="Selection settings">
        <h3>Selection</h3>
        <IntegerField
          label="Tolerance"
          name="Wand tolerance"
          action="tool_options"
          value={tolerance}
          min={0}
          max={255}
          onCommit={(value) => onWandChange(value, contiguous)}
        />
        <label className="toggle-row">
          <span>Contiguous wand</span>
          <input
            {...actionAttributes("tool_options")}
            type="checkbox"
            checked={contiguous}
            onChange={(event) => onWandChange(tolerance, event.currentTarget.checked)}
          />
        </label>
        <p className="field-hint">
          Shift adds; Ctrl subtracts; both intersect. Move with the pointer or arrow keys; Enter
          applies, Escape cancels.
        </p>
        <fieldset className="selection-actions" aria-label="Move selection">
          <button
            type="button"
            {...actionButton("Transform", () => onNudge(-1, 0))}
            aria-label="Move selection left"
          >
            ←
          </button>
          <button
            type="button"
            {...actionButton("Transform", () => onNudge(1, 0))}
            aria-label="Move selection right"
          >
            →
          </button>
          <button
            type="button"
            {...actionButton("Transform", () => onNudge(0, -1))}
            aria-label="Move selection up"
          >
            ↑
          </button>
          <button
            type="button"
            {...actionButton("Transform", () => onNudge(0, 1))}
            aria-label="Move selection down"
          >
            ↓
          </button>
        </fieldset>
        <div className="selection-actions">
          <button type="button" disabled={!floating} {...actionButton("Batch", onCommit)}>
            Apply floating
          </button>
          <button type="button" disabled={!floating} {...actionButton("cancelFloating", onCancel)}>
            Cancel floating
          </button>
        </div>
      </section>
      <section className="panel-section" aria-label="Symmetry settings">
        <h3>Symmetry</h3>
        <label className="select-field">
          Mode
          <select
            {...actionAttributes("tool_options")}
            aria-label="Symmetry mode"
            value={symmetry.mode}
            onChange={(event) =>
              onSymmetryChange({ ...symmetry, mode: event.currentTarget.value as Symmetry["mode"] })
            }
          >
            <option value="none">None</option>
            <option value="horizontal">Horizontal</option>
            <option value="vertical">Vertical</option>
            <option value="both">Both</option>
            <option value="radial">Radial</option>
          </select>
        </label>
        {symmetry.mode !== "none" ? (
          <>
            <div className="brush-fields">
              <IntegerField
                action="tool_options"
                label="Axis X ×2"
                name="Symmetry axis X doubled"
                value={symmetry.x2}
                min={-2000000}
                max={2000000}
                onCommit={(x2) => onSymmetryChange({ ...symmetry, x2 })}
              />
              <IntegerField
                action="tool_options"
                label="Axis Y ×2"
                name="Symmetry axis Y doubled"
                value={symmetry.y2}
                min={-2000000}
                max={2000000}
                onCommit={(y2) => onSymmetryChange({ ...symmetry, y2 })}
              />
            </div>
            {symmetry.mode === "radial" ? (
              <IntegerField
                action="tool_options"
                label="Spokes"
                name="Radial spokes"
                value={symmetry.count}
                min={2}
                max={64}
                onCommit={(count) => onSymmetryChange({ ...symmetry, count })}
              />
            ) : null}
            <p className="field-hint">
              Axis: {symmetry.x2 / 2}, {symmetry.y2 / 2} px. Doubled values allow half-pixel
              centers.
            </p>
            <button type="button" {...actionButton("drawingContext", onDragAxis)}>
              Drag symmetry axis
            </button>
          </>
        ) : null}
        <label className="select-field">
          Tiled drawing
          <select
            {...actionAttributes("tool_options")}
            aria-label="Tiled drawing"
            value={tile}
            onChange={(event) => onTileChange(event.currentTarget.value as TileMode)}
          >
            <option value="none">Off</option>
            <option value="x">Wrap X</option>
            <option value="y">Wrap Y</option>
            <option value="both">Wrap X and Y</option>
          </select>
        </label>
      </section>
    </>
  );
}
