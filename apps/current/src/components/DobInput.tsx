import {
  useRef,
  type ClipboardEvent,
  type Dispatch,
  type KeyboardEvent,
  type SetStateAction,
} from "react";
import { flushSync } from "react-dom";
import { cleanDobField, DOB_MAX_LENGTHS, splitPastedDob } from "../lib/dob";
import { holdTaps } from "./tapShield";

const FIELDS = [
  {
    id: "dobM",
    autoComplete: "bday-month",
    placeholder: "MM",
    label: "Month, 2 digits",
    className: "",
  },
  {
    id: "dobD",
    autoComplete: "bday-day",
    placeholder: "DD",
    label: "Day, 2 digits",
    className: "",
  },
  {
    id: "dobY",
    autoComplete: "bday-year",
    placeholder: "YYYY",
    label: "Year, 4 digits",
    className: "y",
  },
] as const;

export type DobPartId = (typeof FIELDS)[number]["id"];

/**
 * MM / DD / YYYY as three numeric text fields: `inputmode="numeric"`, 20px text (no iOS zoom),
 * `autocomplete` identifies each part. The cursor moves on when a field is
 * full and back on Backspace in an empty field; a pasted full date fills all three.
 */
export function DobInput({
  value,
  onChange,
  invalid = [],
  describedBy,
}: {
  value: [string, string, string];
  /** A state setter: each edit is applied to the latest value, never a stale render's copy. */
  onChange: Dispatch<SetStateAction<[string, string, string]>>;
  /** The ids of the parts an error is about, and the id of its message. */
  invalid?: readonly DobPartId[];
  describedBy?: string;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  const set = (index: 0 | 1 | 2, raw: string) => {
    const clean = cleanDobField(raw, index);
    // Rendered before focus moves on, so the next part isn't read out with an error this edit clears.
    flushSync(() =>
      onChange((prev) => {
        const next = [...prev] as [string, string, string];
        next[index] = clean;
        return next;
      }),
    );
    if (clean.length === DOB_MAX_LENGTHS[index] && index < 2) refs.current[index + 1]?.focus();
  };

  const onKeyDown = (index: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && e.currentTarget.value === "" && index > 0)
      refs.current[index - 1]?.focus();
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const parts = splitPastedDob(e.clipboardData.getData("text"));
    if (!parts) return;
    e.preventDefault();
    flushSync(() =>
      onChange([
        cleanDobField(parts[0], 0),
        cleanDobField(parts[1], 1),
        cleanDobField(parts[2], 2),
      ]),
    );
    refs.current[2]?.focus();
  };

  return (
    <div className="dob" data-testid="dob-input">
      {FIELDS.map((f, i) => (
        <span key={f.id} className="dob-f">
          {i > 0 ? (
            <span className="dob-sep" aria-hidden="true" ref={holdTaps}>
              /
            </span>
          ) : null}
          <input
            ref={(el) => {
              refs.current[i] = el;
            }}
            id={f.id}
            className={f.className}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete={f.autoComplete}
            placeholder={f.placeholder}
            aria-label={f.label}
            aria-invalid={invalid.includes(f.id) || undefined}
            aria-describedby={invalid.includes(f.id) ? describedBy : undefined}
            maxLength={DOB_MAX_LENGTHS[i]}
            value={value[i]}
            onChange={(e) => set(i as 0 | 1 | 2, e.target.value)}
            onKeyDown={onKeyDown(i)}
            onPaste={onPaste}
          />
        </span>
      ))}
    </div>
  );
}
