import { MAX_DIMENSION } from "@dottery/core";
import { rgbaToHex } from "@dottery/core/color";
import { animationQuickStarts } from "@dottery/core/timeline";
import { type FormEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { actionAttributes, actionButton } from "../actions/registry.js";
import {
  isStarterDimension,
  type StarterArt,
  starterGuideColor,
  starterGuideRects,
  starterPaletteChoices,
  starterTemplates,
  type WizardOptions,
} from "./starter.js";
import "./starter.css";

function pixelArt(rows: readonly string[]) {
  const fills = new Map<number, string>();
  rows.forEach((row, y) => {
    [...row].forEach((pixel, x) => {
      if (pixel === ".") return;
      const index = Number(pixel);
      fills.set(index, `${fills.get(index) ?? ""}M${x} ${y}h1v1h-1z`);
    });
  });
  return { width: rows[0]?.length ?? 1, height: rows.length, fills: [...fills] };
}

const specimens = {
  character: pixelArt([
    "....1111....",
    "...144441...",
    "..14455441..",
    "..14444441..",
    ".1111111111.",
    "..1255521...",
    "..1251511...",
    "..1255551...",
    "...11111....",
    "..1777771...",
    ".177474771..",
    ".117777711..",
    "...11111....",
    "...11.11....",
  ]),
  tile: pixelArt([
    "8888888888888888",
    "8878888888788888",
    "8877887888778878",
    "8887787888877778",
    "2288888828888822",
    "3228888222228223",
    "3332232333332333",
    "3333333333333333",
    "3334433333333333",
    "3334333334433333",
    "3333333333333333",
    "2333333333333332",
    "2223333333333222",
    "2222222332222222",
    "1112222222222211",
    "1111111111111111",
  ]),
  icon: pixelArt([
    "....1111....",
    "...155551...",
    "..15666551..",
    ".1546664451.",
    "155444444551",
    "111111111111",
    ".1433443341.",
    "..14344341..",
    "...143341...",
    "....1441....",
    ".....11.....",
  ]),
  button: pixelArt([
    ".11111111111111.",
    "1555555555555551",
    "1544444144444431",
    "1544411114444431",
    "1544444144444431",
    "1544444444444431",
    "1333333333333331",
    ".11111111111111.",
  ]),
};

const palettes = starterPaletteChoices.map((palette) => ({
  id: palette.id,
  name: palette.name,
  colors: palette.colors.map(rgbaToHex),
}));
const guideFill = rgbaToHex({ ...starterGuideColor, a: 255 });
type Specimen = {
  art: StarterArt;
  width: number;
  height: number;
  colors: readonly string[];
  guides: boolean;
};

function PixelSpecimen({ art, width, height, colors, guides }: Specimen) {
  const sample = art === "empty" ? null : specimens[art];
  const zoom = sample
    ? Math.min(Math.floor(width / sample.width), Math.floor(height / sample.height))
    : 1;
  const x = sample ? Math.floor((width - sample.width * zoom) / 2) : 0;
  const y = sample ? Math.floor((height - sample.height * zoom) / 2) : 0;
  return (
    <>
      {sample && (
        <g transform={`translate(${x} ${y}) scale(${zoom})`}>
          {sample.fills.map(([index, path]) => (
            <path key={index} d={path} fill={colors[index]} />
          ))}
        </g>
      )}
      {guides && (
        <path
          fill={guideFill}
          opacity={starterGuideColor.a / 255}
          d={starterGuideRects(art, width, height)
            .map(({ x, y, width, height }) => `M${x} ${y}h${width}v${height}h-${width}z`)
            .join("")}
        />
      )}
    </>
  );
}

function SizePreview({ scale, specimen }: { scale: 1 | 4; specimen: Specimen }) {
  const { width, height } = specimen;
  const label = `${scale}× pixel preview`;
  return (
    <figure>
      <figcaption>{scale}×</figcaption>
      <section
        className="starter-pixel-viewport"
        aria-label={label}
        tabIndex={Math.max(width, height) * scale > 64 ? 0 : undefined}
      >
        <svg
          aria-hidden="true"
          width={width * scale}
          height={height * scale}
          viewBox={`0 0 ${width} ${height}`}
          shapeRendering="crispEdges"
        >
          <PixelSpecimen {...specimen} />
        </svg>
      </section>
    </figure>
  );
}

function ScenePreview({ specimen }: { specimen: Specimen }) {
  // Fit large custom canvases in the scene. The two zoomed views still show exact sizes.
  const side = Math.max(64, specimen.width, specimen.height);
  const width = Math.max(1, Math.floor((specimen.width * 64) / side));
  const height = Math.max(1, Math.floor((specimen.height * 64) / side));
  return (
    <figure className="starter-scene">
      <figcaption>In a game scene</figcaption>
      <svg
        aria-hidden="true"
        width="224"
        height="152"
        viewBox="0 0 112 76"
        shapeRendering="crispEdges"
      >
        <rect width="112" height="76" fill="#30364a" />
        <path d="M85 8h9v2h2v9h-2v2h-9v-2h-2v-9h2z" fill="#e1ab82" />
        <path
          d="M0 40h7v-5h8v-8h9v-5h7v6h7v8h9v8h15v-7h7v-8h7v-5h8v5h8v8h8v5h12v29H0z"
          fill="#465769"
        />
        <path d="M0 52h10v-5h10v4h12v5h22v-3h12v-7h14v4h15v5h17v17H0z" fill="#536e75" />
        <path
          d="M8 61h2v-5H7v-2h2v-3h2v-3h2v3h2v3h2v2h-3v5h3v4H6v-4zm92 1h2v-4h-3v-2h2v-3h2v-3h2v3h2v3h2v2h-3v4h3v3H97v-3z"
          fill="#344e55"
        />
        <path d="M0 66h112v10H0z" fill="#27393f" />
        <path d="M0 66h112v2h-11v1h-8v-1H24v1h-8v-1H0z" fill="#74968e" />
        <path d="M10 72h9v1h-9zm19 1h6v1h-6zm50-2h10v1H79zm20 2h6v1h-6z" fill="#455962" />
        <g transform={`translate(${Math.floor((112 - width) / 2)} ${66 - height})`}>
          {specimen.art === "empty" && (
            <rect
              width={width}
              height={height}
              fill="none"
              stroke="#ecbaa0"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
          )}
          <PixelSpecimen {...specimen} width={width} height={height} />
        </g>
      </svg>
    </figure>
  );
}

export function SpriteWizard({
  kind,
  onCreate,
  onClose,
}: {
  kind: WizardOptions["kind"];
  onCreate: (options: WizardOptions) => Promise<void> | void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const templateInput = useRef<HTMLSelectElement>(null);
  const submitting = useRef(false);
  const title = useId();
  const hint = useId();
  const [templateId, setTemplateId] = useState<WizardOptions["template"]>("character-16");
  const [name, setName] = useState(kind === "animation" ? "Untitled animation" : "Untitled sprite");
  const [customWidth, setCustomWidth] = useState("32");
  const [customHeight, setCustomHeight] = useState("32");
  const [paletteId, setPaletteId] = useState(palettes[0]?.id ?? "");
  const [guides, setGuides] = useState(false);
  const [animationPreset, setAnimationPreset] = useState<WizardOptions["animationPreset"]>();
  const [walkFrames, setWalkFrames] = useState<4 | 6>(4);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const template = starterTemplates.find(({ id }) => id === templateId) ?? starterTemplates[0];
  const custom = template.id === "empty";
  const width = custom ? Number(customWidth) : template.width;
  const height = custom ? Number(customHeight) : template.height;
  const palette = palettes.find(({ id }) => id === paletteId);
  const trimmedName = name.trim();
  const validWidth = isStarterDimension(width);
  const validHeight = isStarterDimension(height);
  const validName = trimmedName.length > 0 && trimmedName.length <= 256;
  const specimen =
    validWidth && validHeight && palette
      ? { art: template.art, width, height, colors: palette.colors, guides }
      : null;

  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const opener = document.activeElement;
    node.showModal();
    templateInput.current?.focus();
    return () => {
      node.close();
      if (opener instanceof HTMLElement)
        (opener.closest("details")?.querySelector("summary") ?? opener).focus();
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setChecked(true);
    setError(null);
    if (!validName || !validWidth || !validHeight || !palette) {
      const field = !validName
        ? "name"
        : !validWidth
          ? "width"
          : !validHeight
            ? "height"
            : "palette";
      const input = event.currentTarget.elements.namedItem(field);
      if (input instanceof HTMLElement) input.focus();
      return;
    }

    submitting.current = true;
    setBusy(true);
    try {
      await onCreate({
        kind,
        template: template.id,
        name: trimmedName,
        width,
        height,
        paletteId,
        guides,
        ...(kind === "animation" && animationPreset ? { animationPreset, walkFrames } : {}),
      });
    } catch (cause) {
      if (dialog.current)
        setError(
          cause instanceof Error ? cause.message : "Could not create the sprite. Try again.",
        );
    } finally {
      submitting.current = false;
      if (dialog.current) setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="starter-dialog starter-wizard"
      aria-labelledby={title}
      aria-describedby={hint}
      onCancel={(event) => {
        event.preventDefault();
        if (!submitting.current) onClose();
      }}
    >
      <form noValidate onSubmit={submit} onChange={() => setError(null)}>
        <header className="starter-wizard-header">
          <h2 id={title}>{kind === "animation" ? "New animation" : "New sprite"}</h2>
          <p id={hint}>Choose a canvas and colors to start drawing.</p>
        </header>

        <div className="starter-wizard-body">
          <fieldset className="starter-settings" disabled={busy} aria-label="Sprite settings">
            <div className="starter-field">
              <label htmlFor={`${title}-template`}>Template</label>
              <select
                id={`${title}-template`}
                ref={templateInput}
                value={templateId}
                onChange={(event) =>
                  setTemplateId(event.currentTarget.value as WizardOptions["template"])
                }
              >
                {starterTemplates.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            {kind === "animation" ? (
              <>
                <label className="starter-field">
                  Animation quick start
                  <select
                    value={animationPreset ?? ""}
                    onChange={(event) =>
                      setAnimationPreset(
                        animationQuickStarts.find(({ id }) => id === event.currentTarget.value)?.id,
                      )
                    }
                  >
                    <option value="">Empty animation</option>
                    {animationQuickStarts.map(({ id, label }) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {animationPreset === "walk" ? (
                  <label className="starter-field">
                    Walk frames
                    <select
                      value={walkFrames}
                      onChange={(event) => setWalkFrames(event.currentTarget.value === "6" ? 6 : 4)}
                    >
                      <option value={4}>4</option>
                      <option value={6}>6</option>
                    </select>
                  </label>
                ) : null}
                {animationPreset ? (
                  <p className="starter-hint">
                    Creates editable example poses, timing, a tag, and onion skins.
                  </p>
                ) : null}
              </>
            ) : null}

            <div className="starter-field">
              <label htmlFor={`${title}-name`}>Name</label>
              <input
                id={`${title}-name`}
                name="name"
                value={name}
                required
                maxLength={256}
                aria-invalid={checked && !validName ? true : undefined}
                aria-describedby={checked && !validName ? `${title}-name-error` : undefined}
                onChange={(event) => setName(event.currentTarget.value)}
              />
              {checked && !validName && (
                <span className="starter-error" id={`${title}-name-error`} role="alert">
                  Enter a sprite name.
                </span>
              )}
            </div>

            {custom && (
              <div className="starter-dimensions">
                {[
                  {
                    key: "width",
                    label: "Width",
                    value: customWidth,
                    valid: validWidth,
                    setValue: setCustomWidth,
                  },
                  {
                    key: "height",
                    label: "Height",
                    value: customHeight,
                    valid: validHeight,
                    setValue: setCustomHeight,
                  },
                ].map(({ key, label, value, valid, setValue }) => (
                  <div className="starter-field" key={key}>
                    <label htmlFor={`${title}-${key}`}>{label} (px)</label>
                    <input
                      id={`${title}-${key}`}
                      name={key}
                      type="number"
                      required
                      value={value}
                      min={1}
                      max={MAX_DIMENSION}
                      step={1}
                      aria-invalid={checked && !valid ? true : undefined}
                      aria-describedby={checked && !valid ? `${title}-${key}-error` : undefined}
                      onChange={(event) => setValue(event.currentTarget.value)}
                    />
                    {checked && !valid && (
                      <span className="starter-error" id={`${title}-${key}-error`} role="alert">
                        Use whole pixels (1–{MAX_DIMENSION}).
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="starter-field">
              <label htmlFor={`${title}-palette`}>Starter palette</label>
              <select
                id={`${title}-palette`}
                name="palette"
                value={paletteId}
                onChange={(event) => setPaletteId(event.currentTarget.value)}
              >
                {palettes.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              <div className="starter-swatches" aria-hidden="true">
                {palette?.colors.slice(1).map((color) => (
                  <span key={color} style={{ backgroundColor: color }} />
                ))}
              </div>
            </div>

            <label className="starter-guide">
              <input
                type="checkbox"
                checked={guides}
                onChange={(event) => setGuides(event.currentTarget.checked)}
              />
              <span>Add guide layer</span>
            </label>
            <p className="starter-hint">
              Guides help with placement and stay out of artwork exports.
            </p>
          </fieldset>

          <section className="starter-previews" aria-label="Sprite previews">
            <h3>Size preview{specimen ? `: ${width} × ${height} px` : ""}</h3>
            {specimen ? (
              <>
                <div className="starter-exact-previews">
                  <SizePreview scale={1} specimen={specimen} />
                  <SizePreview scale={4} specimen={specimen} />
                </div>
                <ScenePreview specimen={specimen} />
                <p className="starter-hint">Your artwork layer starts blank.</p>
              </>
            ) : (
              <p className="starter-hint">Enter dimensions in whole pixels to see your canvas.</p>
            )}
          </section>
        </div>

        {error && (
          <p className="starter-error starter-submit-error" role="alert">
            {error}
          </p>
        )}
        <footer className="starter-actions">
          <button
            className="starter-secondary"
            type="button"
            disabled={busy}
            {...actionButton("closeDialog", onClose)}
          >
            Cancel
          </button>
          <button
            className="starter-create"
            type="submit"
            {...actionAttributes(kind === "animation" ? "animationQuickStart" : "createProject")}
            aria-disabled={busy || undefined}
          >
            {busy ? "Creating sprite…" : "Create sprite"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
