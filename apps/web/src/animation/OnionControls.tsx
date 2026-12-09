import { hexToRgba, rgbaToHex } from "@dottery/core/color";
import { actionAttributes } from "../actions/registry.js";
import type { OnionControlsProps, OnionSettings } from "./types.js";

export function OnionControls({ sprite, settings, onChange }: OnionControlsProps) {
  const update = (change: Partial<OnionSettings>) => onChange({ ...settings, ...change });
  return (
    <details className="onion-controls">
      <summary {...actionAttributes("menu")}>Onion skins</summary>
      <label className="check-field">
        <input
          {...actionAttributes("onion")}
          type="checkbox"
          checked={settings.enabled}
          onChange={(event) => update({ enabled: event.currentTarget.checked })}
        />
        Show onion skins when paused
      </label>
      <fieldset disabled={!settings.enabled}>
        <legend>Ghost frames</legend>
        <div className="onion-fields">
          {(["previous", "next"] as const).map((side) => (
            <label key={side} className="select-field">
              {side === "previous" ? "Previous frames" : "Next frames"}
              <input
                {...actionAttributes("onion")}
                type="number"
                min={0}
                max={32}
                step={1}
                value={settings[side]}
                onChange={(event) => {
                  const value = event.currentTarget.valueAsNumber;
                  if (Number.isInteger(value) && value >= 0 && value <= 32)
                    update({ [side]: value });
                }}
              />
            </label>
          ))}
          {(["previousTint", "nextTint"] as const).map((side) => (
            <label key={side} className="select-field">
              {side === "previousTint" ? "Previous tint" : "Next tint"}
              <input
                {...actionAttributes("onion")}
                type="color"
                value={rgbaToHex(hexToRgba(settings[side])).slice(0, 7)}
                onChange={(event) => update({ [side]: event.currentTarget.value })}
              />
            </label>
          ))}
          <label className="select-field">
            Ghost opacity ({Math.round((settings.opacity / 255) * 100)}%)
            <input
              {...actionAttributes("onion")}
              type="range"
              min={0}
              max={255}
              step={1}
              value={settings.opacity}
              onChange={(event) => update({ opacity: Number(event.currentTarget.value) })}
            />
          </label>
          <label className="select-field">
            Ghost position
            <select
              {...actionAttributes("onion")}
              value={settings.position}
              onChange={(event) =>
                update({ position: event.currentTarget.value === "over" ? "over" : "under" })
              }
            >
              <option value="under">Under current frame</option>
              <option value="over">Over current frame</option>
            </select>
          </label>
        </div>
        <fieldset className="onion-layers">
          <legend>Include layers in ghosts</legend>
          {sprite.layers.map((layer) => (
            <label key={layer.id} className="check-field">
              <input
                {...actionAttributes("onion")}
                type="checkbox"
                checked={!settings.excludedLayers.includes(layer.id)}
                onChange={(event) =>
                  update({
                    excludedLayers: event.currentTarget.checked
                      ? settings.excludedLayers.filter((id) => id !== layer.id)
                      : [...settings.excludedLayers, layer.id],
                  })
                }
              />
              {layer.name}
              {layer.type === "group" ? " (group)" : ""}
            </label>
          ))}
        </fieldset>
      </fieldset>
    </details>
  );
}
