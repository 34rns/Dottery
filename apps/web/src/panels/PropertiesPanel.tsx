import type { Palette, Sprite } from "@dottery/core";
import { useEffect, useState } from "react";
import { actionAttributes } from "../actions/registry.js";
import { IntegerField } from "../IntegerField.js";
import { colorModeCommand } from "./color-palette.js";
import type { PanelCommand } from "./types.js";

export function PropertiesPanel({
  sprite,
  palette,
  revision,
  onCommand,
  error,
}: {
  sprite: Sprite;
  palette: Palette;
  revision: number;
  onCommand: PanelCommand;
  error: (message: string) => void;
}) {
  const [name, setName] = useState(sprite.name);
  const [width, setWidth] = useState(String(sprite.width));
  const [height, setHeight] = useState(String(sprite.height));
  useEffect(() => {
    void revision;
    setName(sprite.name);
    setWidth(String(sprite.width));
    setHeight(String(sprite.height));
  }, [sprite.name, sprite.width, sprite.height, revision]);
  function perform(action: () => void) {
    try {
      action();
    } catch (cause) {
      error(cause instanceof Error ? cause.message : "Could not change sprite properties.");
    }
  }
  function metadata(properties: {
    name?: string;
    gridSettings?: Sprite["gridSettings"];
    pixelAspect?: Sprite["pixelAspect"];
  }) {
    perform(() =>
      onCommand(
        { type: "SetSpriteProperties", params: { spriteId: sprite.id, ...properties } },
        "Change sprite properties",
      ),
    );
  }
  const saveName = () => {
    if (name !== sprite.name) metadata({ name });
  };
  return (
    <section className="panel-section" aria-label="Sprite properties">
      <h3>Properties</h3>
      <label className="select-field">
        Sprite name
        <input
          {...actionAttributes("SetSpriteProperties")}
          aria-label="Sprite name"
          value={name}
          maxLength={256}
          onChange={(event) => setName(event.currentTarget.value)}
          onBlur={saveName}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
            if (event.key === "Escape") setName(sprite.name);
          }}
        />
      </label>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          perform(() => {
            if (!/^\d+$/.test(width) || !/^\d+$/.test(height))
              throw new Error("Use whole canvas dimensions from 1 to 2048.");
            onCommand(
              {
                type: "ResizeCanvas",
                params: {
                  spriteId: sprite.id,
                  width: Number(width),
                  height: Number(height),
                  anchor: "top-left",
                },
              },
              "Resize canvas",
            );
          });
        }}
      >
        <div className="panel-grid">
          <label className="select-field">
            Width
            <input
              aria-label="Sprite width"
              type="number"
              min={1}
              max={2048}
              step={1}
              required
              value={width}
              onChange={(event) => setWidth(event.currentTarget.value)}
            />
          </label>
          <label className="select-field">
            Height
            <input
              aria-label="Sprite height"
              type="number"
              min={1}
              max={2048}
              step={1}
              required
              value={height}
              onChange={(event) => setHeight(event.currentTarget.value)}
            />
          </label>
        </div>
        <button className="button" type="submit" {...actionAttributes("ResizeCanvas")}>
          Resize canvas
        </button>
        <p className="field-hint">
          Keeps the top-left origin and off-canvas pixels. Undo restores the size.
        </p>
      </form>
      <label className="select-field">
        Color mode
        <select
          {...actionAttributes("ConvertColorMode")}
          aria-label="Sprite color mode"
          value={sprite.colorMode}
          onChange={(event) =>
            perform(() =>
              onCommand(
                colorModeCommand(
                  sprite,
                  palette,
                  event.currentTarget.value === "indexed" ? "indexed" : "rgba",
                ),
                "Convert color mode",
              ),
            )
          }
        >
          <option value="rgba">RGBA</option>
          <option value="indexed">Indexed</option>
        </select>
      </label>
      <h4>Document grid</h4>
      <div className="panel-grid">
        {(
          [
            ["w", "Width", 1, 2048],
            ["h", "Height", 1, 2048],
            ["offsetX", "Offset X", -1000000, 1000000],
            ["offsetY", "Offset Y", -1000000, 1000000],
          ] as const
        ).map(([key, label, min, max]) => (
          <IntegerField
            action="SetSpriteProperties"
            key={key}
            label={label}
            name={`Document grid ${label.toLowerCase()}`}
            value={sprite.gridSettings[key]}
            min={min}
            max={max}
            onCommit={(value) =>
              metadata({ gridSettings: { ...sprite.gridSettings, [key]: value } })
            }
          />
        ))}
      </div>
      <h4>Pixel aspect</h4>
      <div className="panel-grid">
        {(["x", "y"] as const).map((axis) => (
          <IntegerField
            action="SetSpriteProperties"
            key={axis}
            label={axis.toUpperCase()}
            name={`Pixel aspect ${axis.toUpperCase()}`}
            value={sprite.pixelAspect[axis]}
            min={1}
            max={Number.MAX_SAFE_INTEGER}
            onCommit={(value) =>
              metadata({ pixelAspect: { ...sprite.pixelAspect, [axis]: value } })
            }
          />
        ))}
      </div>
      <p className="field-hint">
        Aspect is document metadata. The editing grid keeps square pixels.
      </p>
    </section>
  );
}
