/** biome-ignore-all lint/suspicious/noArrayIndexKey: Palette indices identify document entries, including duplicate colors. */
import type { Palette, RGBA } from "@dottery/core";
import { hexToRgba, hsvToRgba, rgbaToHex, rgbaToHsv } from "@dottery/core/color";
import type { CommandData } from "@dottery/core/commands";
import {
  exportPalette,
  generateRamp,
  type PaletteFormat,
  starterPalettes,
} from "@dottery/core/palette";
import { useEffect, useId, useRef, useState } from "react";
import { actionAttributes, actionButton, type UIActionId } from "../actions/registry.js";
import {
  colorModeCommand,
  paletteEditCommand,
  paletteHasIndexedUsers,
  plainRgba,
  rampPaletteCommand,
  readPaletteFile,
  recentColors,
  reorderPaletteCommand,
  replacementPaletteCommand,
} from "./color-palette.js";
import type { ColorPanelProps, PalettePanelProps } from "./types.js";

const message = (cause: unknown): string =>
  cause instanceof Error ? cause.message : "The palette action could not be completed.";
const keyCompletes = (key: string): boolean =>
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
  ].includes(key);
const library = starterPalettes();
const formats: { value: PaletteFormat; label: string; accept: string }[] = [
  { value: "hex", label: "Hex text", accept: ".hex,.txt" },
  { value: "gpl", label: "GIMP GPL", accept: ".gpl" },
  { value: "pal", label: "JASC PAL", accept: ".pal" },
  { value: "png", label: "PNG strip", accept: ".png" },
  { value: "json", label: "JSON", accept: ".json" },
];

function ChannelControl({
  label,
  value,
  min,
  max,
  onDraft,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onDraft: (value: number) => void;
  onCommit: () => void;
}) {
  const id = useId();
  const [input, setInput] = useState(String(value));
  const [invalid, setInvalid] = useState(false);
  const inputRef = useRef(input);
  const dirty = useRef(false);
  useEffect(() => {
    setInput(String(value));
    inputRef.current = String(value);
    setInvalid(false);
  }, [value]);
  const valid = (raw: string): boolean =>
    raw.trim() !== "" && Number.isInteger(Number(raw)) && Number(raw) >= min && Number(raw) <= max;
  function stage(raw: string) {
    inputRef.current = raw;
    setInput(raw);
    dirty.current = true;
    setInvalid(false);
    if (valid(raw)) onDraft(Number(raw));
  }
  function finish() {
    if (!dirty.current) return;
    if (!valid(inputRef.current)) {
      setInvalid(true);
      return;
    }
    dirty.current = false;
    onCommit();
  }
  return (
    <div className="channel-control form-field">
      <label htmlFor={id}>{label}</label>
      <input
        {...actionAttributes("tool_options")}
        type="range"
        aria-label={`${label} slider`}
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(event) => stage(event.currentTarget.value)}
        onPointerUp={finish}
        onBlur={finish}
        onKeyUp={(event) => {
          if (keyCompletes(event.key)) finish();
        }}
      />
      <input
        {...actionAttributes("tool_options")}
        id={id}
        type="number"
        aria-label={label}
        min={min}
        max={max}
        step={1}
        value={input}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        onChange={(event) => stage(event.currentTarget.value)}
        onBlur={finish}
        onKeyUp={(event) => {
          if (keyCompletes(event.key)) finish();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
      {invalid ? (
        <small id={`${id}-error`} role="alert">
          Use a whole number from {min} to {max}.
        </small>
      ) : null}
    </div>
  );
}

function HexField({
  action,
  label,
  color,
  onCommit,
  error,
}: {
  action: UIActionId;
  label: string;
  color: RGBA;
  onCommit: (color: RGBA) => void;
  error: (message: string) => void;
}) {
  const id = useId();
  const hex = rgbaToHex(plainRgba(color));
  const [draft, setDraft] = useState(hex);
  const [invalid, setInvalid] = useState(false);
  const dirty = useRef(false);
  useEffect(() => {
    setDraft(hex);
    setInvalid(false);
    dirty.current = false;
  }, [hex]);
  function commit() {
    if (!dirty.current) return;
    try {
      const next = hexToRgba(draft.trim());
      if (rgbaToHex(next) !== hex) onCommit(next);
      dirty.current = false;
      setDraft(rgbaToHex(next));
      setInvalid(false);
    } catch (cause) {
      setInvalid(true);
      error(message(cause));
    }
  }
  return (
    <div className="color-field form-field">
      <label htmlFor={id}>{label}</label>
      <div className="color-input">
        <i className="color-preview" aria-hidden="true" style={{ backgroundColor: hex }} />
        <input
          {...actionAttributes(action)}
          id={id}
          aria-label={label}
          data-tour-action={label === "Color hex" ? "color" : undefined}
          value={draft}
          maxLength={9}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          onChange={(event) => {
            dirty.current = true;
            setDraft(event.currentTarget.value);
            setInvalid(false);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
            if (event.key === "Escape") {
              dirty.current = false;
              setDraft(hex);
              setInvalid(false);
            }
          }}
        />
      </div>
      {invalid ? (
        <small id={`${id}-error`} role="alert">
          Use a valid hex color. Indexed entry zero must stay transparent; locked colors cannot
          change.
        </small>
      ) : null}
    </div>
  );
}

function ColorEditor({
  color,
  onCommit,
  error,
}: {
  color: RGBA;
  onCommit: (color: RGBA) => void;
  error: (message: string) => void;
}) {
  const source = rgbaToHex(plainRgba(color));
  const [draft, setDraft] = useState(() => plainRgba(color));
  const [hsv, setHsv] = useState(() => rgbaToHsv(plainRgba(color)));
  const draftRef = useRef(draft);
  useEffect(() => {
    const next = hexToRgba(source);
    draftRef.current = next;
    setDraft(next);
    setHsv(rgbaToHsv(next));
  }, [source]);
  function stageRgba(next: RGBA) {
    draftRef.current = next;
    setDraft(next);
    setHsv(rgbaToHsv(next));
  }
  function stageHsv(next: typeof hsv) {
    const rgba = hsvToRgba(next);
    draftRef.current = rgba;
    setDraft(rgba);
    setHsv(next);
  }
  const commit = () => onCommit(plainRgba(draftRef.current));
  return (
    <>
      <HexField
        action="tool_options"
        label="Color hex"
        color={draft}
        error={error}
        onCommit={(next) => {
          stageRgba(next);
          onCommit(next);
        }}
      />
      <fieldset className="panel-grid color-advanced" aria-label="HSV picker">
        <legend>HSV picker</legend>
        <ChannelControl
          label="Hue"
          min={0}
          max={359}
          value={Math.round(hsv.h) % 360}
          onDraft={(h) => stageHsv({ ...hsv, h })}
          onCommit={commit}
        />
        <ChannelControl
          label="Saturation"
          min={0}
          max={100}
          value={Math.round(hsv.s * 100)}
          onDraft={(s) => stageHsv({ ...hsv, s: s / 100 })}
          onCommit={commit}
        />
        <ChannelControl
          label="Value"
          min={0}
          max={100}
          value={Math.round(hsv.v * 100)}
          onDraft={(v) => stageHsv({ ...hsv, v: v / 100 })}
          onCommit={commit}
        />
      </fieldset>
      <fieldset className="panel-grid color-advanced" aria-label="RGBA channels">
        <legend>RGBA</legend>
        {(
          [
            ["r", "Red"],
            ["g", "Green"],
            ["b", "Blue"],
            ["a", "Alpha"],
          ] as const
        ).map(([channel, label]) => (
          <ChannelControl
            key={channel}
            label={label}
            min={0}
            max={255}
            value={draft[channel]}
            onDraft={(value) => stageRgba({ ...draftRef.current, [channel]: value })}
            onCommit={commit}
          />
        ))}
      </fieldset>
    </>
  );
}

export function ColorPanel({
  simple = false,
  primary,
  secondary,
  recent,
  onColor,
  palette,
  onCommand,
  error,
}: ColorPanelProps) {
  const [secondarySlot, setSecondarySlot] = useState(false);
  const [rampLength, setRampLength] = useState("5");
  const [hueShift, setHueShift] = useState(0.25);
  const count = Number(rampLength);
  const validRamp =
    rampLength.trim() !== "" && Number.isInteger(count) && count >= 1 && count <= 256;
  const color = secondarySlot ? secondary : primary;
  const ramp = validRamp ? generateRamp(plainRgba(color), count, { hueShift }) : [];
  return (
    <section className="panel-section" aria-label="Color panel">
      <h3>Color</h3>
      <div className="panel-actions">
        {[
          { label: "Primary", color: primary, secondary: false },
          { label: "Secondary", color: secondary, secondary: true },
        ].map((slot) => (
          <button
            key={slot.label}
            type="button"
            aria-label={`Edit ${slot.label.toLowerCase()} swatch`}
            aria-pressed={secondarySlot === slot.secondary}
            {...actionButton("paletteView", () => setSecondarySlot(slot.secondary))}
          >
            <i
              className="color-preview"
              aria-hidden="true"
              style={{ backgroundColor: rgbaToHex(plainRgba(slot.color)) }}
            />
            {slot.label}
          </button>
        ))}
      </div>
      <ColorEditor
        key={secondarySlot ? "secondary" : "primary"}
        color={color}
        onCommit={(next) => onColor(next, secondarySlot)}
        error={error}
      />
      {simple ? (
        <fieldset className="palette-grid beginner-swatches" aria-label="Palette colors">
          <legend>{palette.name}</legend>
          {palette.colors.map((entry, index) => {
            const hex = rgbaToHex(plainRgba(entry));
            return (
              <button
                key={index}
                type="button"
                className="palette-swatch"
                aria-label={`Use color ${entry.name ?? hex}`}
                aria-pressed={hex === rgbaToHex(plainRgba(color))}
                title={`${entry.name ? `${entry.name} · ` : ""}${hex}`}
                style={{ backgroundColor: hex }}
                {...actionButton("tool_options", () => onColor(entry, secondarySlot))}
              />
            );
          })}
        </fieldset>
      ) : null}
      <h4>Recent colors</h4>
      <fieldset className="palette-grid" aria-label="Recent colors">
        {recentColors(recent).map((entry) => (
          <button
            key={rgbaToHex(entry)}
            type="button"
            className="palette-swatch"
            aria-label={`Use recent color ${rgbaToHex(entry)}`}
            title={`${rgbaToHex(entry)} · right-click for secondary`}
            style={{ backgroundColor: rgbaToHex(entry) }}
            {...actionButton("tool_options", () => onColor(entry, secondarySlot))}
            onContextMenu={(event) => {
              event.preventDefault();
              onColor(entry, true);
            }}
          />
        ))}
      </fieldset>
      {recent.length === 0 ? <p className="field-hint">Chosen colors appear here.</p> : null}
      <h4 className="color-advanced">Color ramp</h4>
      <div className="panel-grid color-advanced">
        <label className="select-field form-field">
          Ramp length
          <input
            type="number"
            aria-label="Ramp length"
            min={1}
            max={256}
            step={1}
            value={rampLength}
            aria-invalid={!validRamp}
            onChange={(event) => setRampLength(event.currentTarget.value)}
          />
        </label>
        <label className="select-field form-field">
          Hue shift
          <select
            aria-label="Ramp hue shift"
            value={hueShift}
            onChange={(event) => setHueShift(Number(event.currentTarget.value))}
          >
            <option value={0}>None</option>
            <option value={0.25}>Soft</option>
            <option value={0.5}>Strong</option>
          </select>
        </label>
      </div>
      <fieldset className="palette-grid color-advanced" aria-label="Ramp preview">
        {ramp.map((entry, index) => (
          <button
            key={index}
            type="button"
            className="palette-swatch"
            aria-label={`Use ramp shade ${index + 1}: ${rgbaToHex(entry)}`}
            title={rgbaToHex(entry)}
            style={{ backgroundColor: rgbaToHex(entry) }}
            {...actionButton("tool_options", () => onColor(entry, secondarySlot))}
          />
        ))}
      </fieldset>
      <button
        type="button"
        className="color-advanced"
        disabled={!validRamp || palette.colors.length + count > 256}
        {...actionButton("SetPalette", () => {
          try {
            onCommand(rampPaletteCommand(palette, color, count, { hueShift }), "Add color ramp");
          } catch (cause) {
            error(message(cause));
          }
        })}
      >
        Add ramp to palette
      </button>
      <p className="field-hint color-advanced">
        {!validRamp
          ? "Use a ramp length from 1 to 256."
          : `${count} shades · ${256 - palette.colors.length} palette slots available.`}
      </p>
    </section>
  );
}

function downloadPalette(palette: Palette, format: PaletteFormat) {
  const payload = exportPalette(palette, format);
  const blob = new Blob([typeof payload === "string" ? payload : new Uint8Array(payload)], {
    type:
      format === "png"
        ? "image/png"
        : format === "json"
          ? "application/json"
          : "text/plain;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  try {
    anchor.href = url;
    anchor.download = `${palette.name.replace(/[^a-z0-9_-]+/gi, "-").replace(/^-|-$/g, "") || "palette"}.${format}`;
    document.body.append(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

export function PalettePanel(props: PalettePanelProps) {
  const { palette, project, sprite, revision, primary, onColor, onCommand, error } = props;
  const [selection, setSelection] = useState({ paletteId: palette.id, index: 0 });
  const [format, setFormat] = useState<PaletteFormat>("hex");
  const [starter, setStarter] = useState(library[0]?.id ?? "");
  const [importing, setImporting] = useState(false);
  const selected =
    selection.paletteId === palette.id ? Math.min(selection.index, palette.colors.length - 1) : 0;
  const entry = palette.colors[selected];
  const protectedZero = paletteHasIndexedUsers(project, palette.id);
  const targetRef = useRef({ project, sprite, palette, revision });
  targetRef.current = { project, sprite, palette, revision };
  const importRequest = useRef(0);
  const alive = useRef(true);
  const drag = useRef<{
    index: number;
    paletteId: string;
    spriteId: string;
    revision: number;
  } | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      importRequest.current += 1;
    };
  }, []);
  const select = (index: number) => setSelection({ paletteId: palette.id, index });
  function perform(action: () => void) {
    try {
      action();
    } catch (cause) {
      error(message(cause));
    }
  }
  function command(build: () => CommandData, label: string) {
    perform(() => onCommand(build(), label));
  }
  function move(from: number, to: number) {
    perform(() => {
      onCommand(reorderPaletteCommand(palette, from, to, protectedZero), "Reorder palette");
      select(to);
    });
  }
  async function importFile(file: File) {
    const target = targetRef.current;
    const request = ++importRequest.current;
    const current = () =>
      alive.current &&
      request === importRequest.current &&
      targetRef.current.project === target.project &&
      targetRef.current.sprite.id === target.sprite.id &&
      targetRef.current.palette.id === target.palette.id &&
      targetRef.current.revision === target.revision;
    setImporting(true);
    try {
      const imported = await readPaletteFile(file, format, target.palette, current);
      if (!current() || !imported) {
        if (alive.current && request === importRequest.current)
          error(
            "Palette import canceled because the target or history changed. Choose the file again.",
          );
        return;
      }
      onCommand(
        replacementPaletteCommand(targetRef.current.project, targetRef.current.palette, imported),
        "Import palette",
      );
      select(0);
    } catch (cause) {
      if (current()) error(`Palette import failed: ${message(cause)}`);
    } finally {
      if (alive.current && request === importRequest.current) setImporting(false);
    }
  }
  return (
    <section className="panel-section" aria-label="Palette panel">
      <h3>Palette</h3>
      <p className="field-hint">
        {palette.name} · {palette.colors.length}/256 colors
      </p>
      <fieldset className="palette-grid" aria-label="Palette colors">
        {palette.colors.map((color, index) => {
          const hex = rgbaToHex(plainRgba(color));
          return (
            <button
              key={index}
              type="button"
              className="palette-swatch"
              aria-label={`Palette color ${index}: ${color.name ? `${color.name} ` : ""}${hex}`}
              aria-pressed={selected === index}
              title={`${index}: ${hex}${protectedZero && index === 0 ? " · reserved transparency" : " · drag to reorder"}`}
              style={{ backgroundColor: hex }}
              draggable={!(protectedZero && index === 0)}
              {...actionButton("tool_options", () => {
                select(index);
                onColor(plainRgba(color));
              })}
              onContextMenu={(event) => {
                event.preventDefault();
                select(index);
                onColor(plainRgba(color), true);
              }}
              onDragStart={(event) => {
                if (protectedZero && index === 0) {
                  event.preventDefault();
                  return;
                }
                drag.current = { index, paletteId: palette.id, spriteId: sprite.id, revision };
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", String(index));
              }}
              onDragOver={(event) => {
                if (drag.current && !(protectedZero && index === 0)) event.preventDefault();
              }}
              onDragEnd={() => {
                drag.current = null;
              }}
              onDrop={(event) => {
                event.preventDefault();
                const source = drag.current;
                drag.current = null;
                if (
                  source &&
                  source.paletteId === palette.id &&
                  source.spriteId === sprite.id &&
                  source.revision === revision &&
                  source.index !== index
                )
                  move(source.index, index);
              }}
            />
          );
        })}
      </fieldset>
      <p className="field-hint">
        Left-click: primary. Right-click: secondary. Drag to reorder, or use the move buttons.
      </p>
      {entry ? (
        <>
          <p className="field-hint">
            Selected index {selected}
            {protectedZero && selected === 0 ? " · transparent zero is reserved" : ""}
          </p>
          <HexField
            action="EditPalette"
            key={`${palette.id}:${selected}:${revision}`}
            label="Palette entry hex"
            color={entry}
            error={error}
            onCommit={(color) =>
              onCommand(
                paletteEditCommand(
                  palette,
                  {
                    type: "set",
                    index: selected,
                    color: entry.name === undefined ? color : { ...color, name: entry.name },
                  },
                  protectedZero,
                ),
                "Edit palette color",
              )
            }
          />
          <div className="panel-actions">
            <button
              type="button"
              {...actionButton("tool_options", () => onColor(plainRgba(entry), true))}
            >
              Use selected as secondary
            </button>
            <button
              type="button"
              disabled={protectedZero && selected === 0 && primary.a !== 0}
              {...actionButton("EditPalette", () =>
                command(
                  () =>
                    paletteEditCommand(
                      palette,
                      {
                        type: "set",
                        index: selected,
                        color:
                          entry.name === undefined
                            ? plainRgba(primary)
                            : { ...plainRgba(primary), name: entry.name },
                      },
                      protectedZero,
                    ),
                  "Edit palette color",
                ),
              )}
            >
              Set entry from primary
            </button>
          </div>
        </>
      ) : null}
      <div className="panel-actions">
        <button
          type="button"
          disabled={palette.colors.length === 256}
          {...actionButton("EditPalette", () =>
            command(
              () =>
                paletteEditCommand(
                  palette,
                  { type: "add", color: plainRgba(primary) },
                  protectedZero,
                ),
              "Add palette color",
            ),
          )}
        >
          Add primary to palette
        </button>
        <button
          type="button"
          disabled={palette.colors.length === 1 || (protectedZero && selected === 0)}
          {...actionButton("EditPalette", () =>
            perform(() => {
              onCommand(
                paletteEditCommand(palette, { type: "remove", index: selected }, protectedZero),
                "Remove palette color",
              );
              select(Math.max(0, selected - 1));
            }),
          )}
        >
          Remove palette color
        </button>
        <button
          type="button"
          disabled={selected <= (protectedZero ? 1 : 0)}
          {...actionButton("SetPalette", () => move(selected, selected - 1))}
        >
          Move palette color earlier
        </button>
        <button
          type="button"
          disabled={selected >= palette.colors.length - 1 || (protectedZero && selected === 0)}
          {...actionButton("SetPalette", () => move(selected, selected + 1))}
        >
          Move palette color later
        </button>
      </div>
      <label className="select-field form-field">
        Color mode
        <select
          {...actionAttributes("ConvertColorMode")}
          aria-label="Palette color mode"
          value={sprite.colorMode}
          onChange={(event) => {
            const colorMode = event.currentTarget.value === "indexed" ? "indexed" : "rgba";
            command(() => colorModeCommand(sprite, palette, colorMode), "Convert color mode");
          }}
        >
          <option value="rgba">RGBA</option>
          <option value="indexed">Indexed</option>
        </select>
      </label>
      <p className="field-hint">
        Indexed conversion matches this palette and can lose colors. Undo restores the original.
      </p>
      <label className="select-field form-field">
        Starter palette
        <select
          aria-label="Starter palette"
          value={starter}
          onChange={(event) => setStarter(event.currentTarget.value)}
        >
          {library.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        {...actionButton("SetPalette", () => {
          const chosen = library.find((item) => item.id === starter);
          if (chosen)
            command(
              () => replacementPaletteCommand(project, palette, chosen),
              "Load starter palette",
            );
        })}
      >
        Load starter palette
      </button>
      <label className="select-field form-field">
        Palette format
        <select
          {...actionAttributes("paletteExport")}
          aria-label="Palette format"
          value={format}
          onChange={(event) => setFormat(event.currentTarget.value as PaletteFormat)}
        >
          {formats.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <label className="select-field form-field">
        Import palette
        <input
          {...actionAttributes("SetPalette")}
          type="file"
          aria-label="Import palette"
          accept={formats.find((item) => item.value === format)?.accept}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void importFile(file);
          }}
        />
      </label>
      <button
        type="button"
        {...actionButton("paletteExport", () => perform(() => downloadPalette(palette, format)))}
      >
        Export palette
      </button>
      <p className="field-hint" role="status">
        {importing
          ? "Reading palette…"
          : "Imports replace this palette and remap every indexed user. Maximum file size: 64 KiB."}
      </p>
      {format === "gpl" || format === "pal" ? (
        <p className="field-hint">
          GPL and PAL store RGB only; export drops alpha. Indexed imports reserve transparent zero.
        </p>
      ) : null}
    </section>
  );
}
