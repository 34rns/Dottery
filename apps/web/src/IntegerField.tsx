import { useEffect, useId, useState } from "react";
import { actionAttributes, runAction, type UIActionId } from "./actions/registry.js";

export function IntegerField({
  label,
  name,
  value,
  min,
  max,
  onCommit,
  action,
}: {
  label: string;
  name: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
  action?: UIActionId;
}) {
  const id = useId();
  const [draft, setDraft] = useState(String(value));
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setDraft(String(value));
    setInvalid(false);
  }, [value]);
  function commit() {
    const number = Number(draft);
    if (!/^-?\d+$/.test(draft) || !Number.isSafeInteger(number) || number < min || number > max) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setDraft(String(number));
    if (action) runAction(action, () => onCommit(number));
    else onCommit(number);
  }
  return (
    <div className="integer-field">
      <label htmlFor={id}>{label}</label>
      <div className="number-input">
        <input
          {...(action ? actionAttributes(action) : {})}
          id={id}
          aria-label={name}
          type="text"
          inputMode="numeric"
          value={draft}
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
        <span aria-hidden="true">px</span>
      </div>
      {invalid ? (
        <small id={`${id}-error`} role="alert">
          Use a whole number from {min} to {max}.
        </small>
      ) : null}
    </div>
  );
}
