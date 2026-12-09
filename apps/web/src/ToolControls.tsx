/** biome-ignore-all lint/suspicious/noArrayIndexKey: Palette indices identify entries, including duplicate colors. */
import type { RGBA } from "@dottery/core";
import { useEffect, useId, useState } from "react";
import { actionAttributes, actionButton, runAction } from "./actions/registry.js";
import { IntegerField } from "./IntegerField.js";
import type { ToolSettings } from "./tools/types.js";

export const rgbaHex = (color: RGBA): string =>
  `#${[color.r, color.g, color.b, color.a].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;

function ColorField({
  label,
  color,
  onChange,
}: {
  label: string;
  color: RGBA;
  onChange: (color: RGBA) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(rgbaHex(color));
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setDraft(rgbaHex(color));
    setInvalid(false);
  }, [color]);
  function commit() {
    if (!/^#[\da-f]{8}$/i.test(draft)) {
      setInvalid(true);
      return;
    }
    const bytes = [1, 3, 5, 7].map((offset) =>
      Number.parseInt(draft.slice(offset, offset + 2), 16),
    );
    onChange({ r: bytes[0] ?? 0, g: bytes[1] ?? 0, b: bytes[2] ?? 0, a: bytes[3] ?? 0 });
    setInvalid(false);
  }
  return (
    <div className="color-field">
      <label htmlFor={id}>{label}</label>
      <div className="color-input">
        <i
          aria-hidden="true"
          style={{ backgroundColor: `rgba(${color.r},${color.g},${color.b},${color.a / 255})` }}
        />
        <input
          {...actionAttributes("tool_options")}
          id={id}
          aria-label={label}
          value={draft}
          spellCheck={false}
          maxLength={9}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
      </div>
      {invalid ? (
        <small id={`${id}-error`} role="alert">
          Use #rrggbbaa, including alpha.
        </small>
      ) : null}
    </div>
  );
}

export function ToolControls({
  settings,
  onChange,
  colors,
  indexed,
}: {
  settings: ToolSettings;
  onChange: (settings: Partial<Omit<ToolSettings, "name">>) => void;
  colors: readonly RGBA[];
  indexed: boolean;
}) {
  const update = <K extends keyof Omit<ToolSettings, "name">>(key: K, value: ToolSettings[K]) =>
    onChange({ [key]: value });
  return (
    <section className="panel-section tool-settings" aria-label="Drawing settings">
      <h3>Draw</h3>
      <div className="brush-fields">
        <IntegerField
          action="tool_options"
          label="Size"
          name="Brush size"
          value={settings.size}
          min={1}
          max={64}
          onCommit={(size) => update("size", size)}
        />
        <label className="select-field">
          Shape
          <select
            {...actionAttributes("tool_options")}
            aria-label="Brush shape"
            value={settings.shape}
            onChange={(event) => update("shape", event.currentTarget.value as "square" | "circle")}
          >
            <option value="square">Square</option>
            <option value="circle">Circle</option>
          </select>
        </label>
      </div>
      {(
        [
          ["pixelPerfect", "Pixel-perfect"],
          ["pressure", "Pressure size"],
          ["filled", "Filled shapes"],
        ] as const
      ).map(([key, label]) => (
        <label className="toggle-row" key={key}>
          <span>{label}</span>
          <input
            {...actionAttributes("tool_options")}
            type="checkbox"
            checked={settings[key]}
            onChange={(event) => update(key, event.currentTarget.checked)}
          />
        </label>
      ))}
      <p className="field-hint">
        Shift constrains lines and shapes. Ctrl draws shapes from their center.
      </p>
      {indexed ? (
        (["primary", "secondary"] as const).map((key) => (
          <label key={key} className="select-field">
            {key === "primary" ? "Primary" : "Secondary"} color
            <select
              {...actionAttributes("tool_options")}
              aria-label={`${key === "primary" ? "Primary" : "Secondary"} color`}
              value={Math.max(
                0,
                colors.findIndex((color) => rgbaHex(color) === rgbaHex(settings[key])),
              )}
              onChange={(event) => {
                const color = colors[Number(event.currentTarget.value)];
                if (color) update(key, color);
              }}
            >
              {colors.map((color, index) => (
                <option key={`${index}-${rgbaHex(color)}`} value={index}>
                  {index}: {rgbaHex(color)}
                </option>
              ))}
            </select>
          </label>
        ))
      ) : (
        <>
          <ColorField
            label="Primary color"
            color={settings.primary}
            onChange={(color) => update("primary", color)}
          />
          <ColorField
            label="Secondary color"
            color={settings.secondary}
            onChange={(color) => update("secondary", color)}
          />
        </>
      )}
      <fieldset className="drawing-swatches" aria-label="Drawing colors">
        {colors.map((color, index) => (
          <button
            type="button"
            key={`${index}-${rgbaHex(color)}`}
            aria-label={`Use color ${index}: ${rgbaHex(color)}`}
            title={`${rgbaHex(color)} · right-click for secondary`}
            style={{ backgroundColor: `rgba(${color.r},${color.g},${color.b},${color.a / 255})` }}
            {...actionButton("tool_options", () => update("primary", color))}
            onContextMenu={(event) => {
              event.preventDefault();
              runAction("tool_options", () => update("secondary", color));
            }}
          />
        ))}
      </fieldset>
      <p className="field-hint">
        Left: primary. Right: secondary. Alt-click picks a color. Escape cancels a preview.
      </p>
    </section>
  );
}
