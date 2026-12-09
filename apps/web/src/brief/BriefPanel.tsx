import { type ArtBrief, artBriefSchema, MAX_DIMENSION } from "@dottery/core";
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from "react";
import { actionAttributes, actionButton } from "../actions/registry.js";
import type { DocumentState } from "../document/store.js";
import type { PanelCommand } from "../panels/types.js";
import "./brief.css";

type ChoiceField =
  | "purpose"
  | "lightDirection"
  | "outlineRule"
  | "ditheringAllowed"
  | "cameraAngle";

const choices = {
  purpose: {
    "game-character": "Game character",
    tile: "Tile",
    icon: "Icon",
    ui: "UI",
    vfx: "VFX",
  },
  lightDirection: {
    top: "Top",
    "top-right": "Top right",
    right: "Right",
    "bottom-right": "Bottom right",
    bottom: "Bottom",
    "bottom-left": "Bottom left",
    left: "Left",
    "top-left": "Top left",
  },
  outlineRule: { none: "None", black: "Black", colored: "Colored", selective: "Selective" },
  ditheringAllowed: { true: "Yes", false: "No" },
  cameraAngle: {
    side: "Side",
    "three-quarter": "Three-quarter",
    "top-down": "Top-down",
    isometric: "Isometric",
  },
} satisfies { [Field in ChoiceField]: Record<`${NonNullable<ArtBrief[Field]>}`, string> };

const changedMessage = "The saved brief changed. Copy any notes you want to keep, then reload it.";

function formValues(brief: ArtBrief | null) {
  return {
    subject: brief?.subject ?? "",
    purpose: brief?.purpose ?? "",
    width: String(brief?.canvasSize?.width ?? ""),
    height: String(brief?.canvasSize?.height ?? ""),
    colorLimit: String(brief?.colorLimit ?? ""),
    stylePreset: brief?.stylePreset ?? "",
    lightDirection: brief?.lightDirection ?? "",
    mood: brief?.mood ?? "",
    outlineRule: brief?.outlineRule ?? "",
    shadingLevels: String(brief?.shadingLevels ?? ""),
    ditheringAllowed: String(brief?.ditheringAllowed ?? ""),
    cameraAngle: brief?.cameraAngle ?? "",
    animationNeeds: brief?.animationNeeds ?? "",
    doNotes: brief?.doNotes ?? "",
    dontNotes: brief?.dontNotes ?? "",
  };
}

type FormValues = ReturnType<typeof formValues>;
type Draft = {
  baseline: ArtBrief | null;
  values: FormValues;
  saving?: string;
  error?: string;
};

function parseBrief(values: FormValues): ArtBrief | null {
  const { width, height, colorLimit, shadingLevels, ditheringAllowed, ...text } = values;
  const textFields = Object.entries(text)
    .map(([key, value]) => [key, value.trim()] as const)
    .filter(([, value]) => value !== "");
  const brief = artBriefSchema.parse({
    ...Object.fromEntries(textFields),
    ...(width || height ? { canvasSize: { width: Number(width), height: Number(height) } } : {}),
    ...(colorLimit ? { colorLimit: Number(colorLimit) } : {}),
    ...(shadingLevels ? { shadingLevels: Number(shadingLevels) } : {}),
    ...(ditheringAllowed ? { ditheringAllowed: ditheringAllowed === "true" } : {}),
  });
  return Object.keys(brief).length ? brief : null;
}

function canonicalBrief(brief: ArtBrief | undefined): ArtBrief | null {
  return brief === undefined ? null : artBriefSchema.parse(brief);
}

export function BriefPanel({
  document,
  getDocument,
  onCommand,
}: {
  document: DocumentState;
  getDocument: () => DocumentState;
  onCommand: PanelCommand;
}) {
  const { project, pending, status, error } = document;
  const confirmed = canonicalBrief(project.artBrief);
  const confirmedKey = JSON.stringify(confirmed);
  const confirmedValues = formValues(confirmed);
  const [draft, setDraft] = useState<Draft | null>(null);
  const subject = useRef<HTMLInputElement>(null);
  const values = draft?.values ?? confirmedValues;
  const saving = draft?.saving;
  const conflict =
    !!draft && saving === undefined && JSON.stringify(draft.baseline) !== confirmedKey;
  const editable = status === "ready" && !pending;

  // Retain edits until the store confirms the new brief, including when a shared save fails.
  useEffect(() => {
    if (saving === undefined || pending) return;
    setDraft((previous) => {
      if (!previous || previous.saving !== saving) return previous;
      if (saving === confirmedKey && status === "ready") return null;
      return {
        baseline: previous.baseline,
        values: previous.values,
        error: error ?? "Could not save the brief. Try again.",
      };
    });
  }, [confirmedKey, error, pending, saving, status]);

  function field(name: keyof FormValues) {
    return {
      value: values[name],
      onChange: ({
        currentTarget,
      }: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
        const next = { ...values, [name]: currentTarget.value };
        setDraft(
          JSON.stringify(confirmedValues) === JSON.stringify(next)
            ? null
            : { baseline: draft ? draft.baseline : confirmed, values: next },
        );
      },
    };
  }

  function choice(name: ChoiceField, label: string) {
    return (
      <label className="select-field">
        {label}
        <select {...field(name)}>
          <option value="">Not set</option>
          {Object.entries(choices[name]).map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      </label>
    );
  }

  function numberField(
    name: "width" | "height" | "colorLimit" | "shadingLevels",
    label: string,
    max: number,
    required = false,
  ) {
    return (
      <label className="select-field">
        {label}
        <input type="number" min={1} max={max} step={1} required={required} {...field(name)} />
      </label>
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving !== undefined) return;
    const latest = getDocument();
    if (latest.status !== "ready" || latest.pending) return;
    const baselineKey = JSON.stringify(draft.baseline);
    if (
      latest.project.id !== project.id ||
      JSON.stringify(canonicalBrief(latest.project.artBrief)) !== baselineKey
    ) {
      setDraft({ ...draft, error: changedMessage });
      return;
    }
    try {
      const brief = parseBrief(draft.values);
      const nextKey = JSON.stringify(brief);
      if (nextKey === baselineKey) {
        setDraft(null);
        return;
      }
      onCommand(
        { type: "SetArtBrief", params: { brief, expectedBrief: draft.baseline } },
        "Save art brief",
      );
      setDraft({ baseline: draft.baseline, values: draft.values, saving: nextKey });
    } catch (cause) {
      setDraft({
        ...draft,
        error: cause instanceof Error ? cause.message : "Could not save the brief. Try again.",
      });
    }
  }

  let message =
    confirmed && Object.keys(confirmed).length ? "Art brief saved." : "No art brief yet.";
  if (draft) {
    if (saving !== undefined) message = "Saving art brief…";
    else if (conflict) message = changedMessage;
    else if (status !== "ready") message = "Reconnect to save your draft.";
    else message = draft.error ?? "Unsaved changes.";
  }

  return (
    <form className="panel-section brief-form" aria-label="Art brief" onSubmit={submit}>
      <p className="field-hint">Set the target for this project. All fields are optional.</p>
      <fieldset className="brief-group" disabled={saving !== undefined}>
        <legend>Direction</legend>
        <label className="select-field">
          Subject
          <input ref={subject} maxLength={256} {...field("subject")} />
        </label>
        {choice("purpose", "Purpose")}
        <label className="select-field">
          Style preset
          <input maxLength={256} {...field("stylePreset")} />
        </label>
        <label className="select-field">
          Mood
          <input maxLength={256} {...field("mood")} />
        </label>
        {choice("cameraAngle", "Camera angle")}
      </fieldset>
      <fieldset className="brief-group" disabled={saving !== undefined}>
        <legend>Pixel rules</legend>
        <div className="panel-grid">
          {numberField("width", "Canvas width", MAX_DIMENSION, values.height !== "")}
          {numberField("height", "Canvas height", MAX_DIMENSION, values.width !== "")}
          {numberField("colorLimit", "Color count limit", 256)}
          {numberField("shadingLevels", "Shading levels", 32)}
        </div>
        {choice("lightDirection", "Light direction")}
        {choice("outlineRule", "Outline rule")}
        {choice("ditheringAllowed", "Dithering allowed")}
      </fieldset>
      <fieldset className="brief-group" disabled={saving !== undefined}>
        <legend>Notes</legend>
        {(
          [
            ["animationNeeds", "Animation needs"],
            ["doNotes", "Do"],
            ["dontNotes", "Don’t"],
          ] as const
        ).map(([name, label]) => (
          <label className="select-field" key={name}>
            {label}
            <textarea rows={2} maxLength={2048} {...field(name)} />
          </label>
        ))}
      </fieldset>
      <p className="field-hint" role="status">
        {message}
      </p>
      <div className="panel-actions">
        <button
          className="button"
          type="submit"
          disabled={!editable || !draft || conflict || saving !== undefined}
          {...actionAttributes("SetArtBrief")}
        >
          Save brief
        </button>
        {conflict ? (
          <button
            type="button"
            {...actionButton("closeDialog", () => {
              setDraft(null);
              subject.current?.focus();
            })}
          >
            Reload saved brief
          </button>
        ) : null}
      </div>
    </form>
  );
}
