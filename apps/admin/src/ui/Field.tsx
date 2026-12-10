import {
  createContext,
  forwardRef,
  useContext,
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { cx } from "./cx";

interface FieldContextValue {
  id: string;
  describedBy?: string;
  invalid: boolean;
}

const FieldContext = createContext<FieldContextValue | null>(null);

export interface FieldProps {
  label: ReactNode;
  /** One line under the label that says what to type or why it matters. */
  help?: ReactNode;
  /** Shown in red under the input; also marks the input `aria-invalid`. */
  error?: string | null;
  /** The input id; generated when left out. */
  id?: string;
  className?: string;
  children: ReactNode;
}

/**
 * Label, help text, input and error wired together: the input gets the id, `aria-describedby`
 * and `aria-invalid` from the field. Labels are 14px semibold, sentence case.
 */
export function Field({ label, help, error, id, className, children }: FieldProps) {
  const autoId = useId();
  const inputId = id ?? `field-${autoId}`;
  const helpId = help ? `${inputId}-help` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [helpId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cx("space-y-1.5", className)}>
      <label htmlFor={inputId} className="block text-sm font-semibold text-neutral-800">
        {label}
      </label>
      {help && (
        <p id={helpId} className="text-sm text-neutral-600">
          {help}
        </p>
      )}
      <FieldContext.Provider value={{ id: inputId, describedBy, invalid: Boolean(error) }}>
        {children}
      </FieldContext.Provider>
      {error && (
        <p id={errorId} className="text-sm font-medium text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

function useFieldProps<T extends { id?: string; "aria-describedby"?: string }>(props: T) {
  const field = useContext(FieldContext);
  if (!field) return { id: props.id, describedBy: props["aria-describedby"], invalid: false };
  return {
    id: props.id ?? field.id,
    describedBy:
      [field.describedBy, props["aria-describedby"]].filter(Boolean).join(" ") || undefined,
    invalid: field.invalid,
  };
}

// 16px text so iOS Safari never zooms on focus; 44px tall.
const CONTROL =
  "w-full rounded-lg border border-neutral-300 bg-white px-3 text-base text-neutral-950 placeholder:text-neutral-400 disabled:cursor-not-allowed disabled:bg-neutral-100 disabled:text-neutral-600 aria-[invalid=true]:border-red-600";

export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function TextInput({ className, type = "text", ...rest }, ref) {
    const { id, describedBy, invalid } = useFieldProps(rest);
    return (
      <input
        ref={ref}
        type={type}
        {...rest}
        id={id}
        aria-describedby={describedBy}
        aria-invalid={invalid || rest["aria-invalid"] || undefined}
        className={cx(CONTROL, "min-h-11", className)}
      />
    );
  },
);

export const TextArea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(function TextArea({ className, rows = 3, ...rest }, ref) {
  const { id, describedBy, invalid } = useFieldProps(rest);
  return (
    <textarea
      ref={ref}
      rows={rows}
      {...rest}
      id={id}
      aria-describedby={describedBy}
      aria-invalid={invalid || rest["aria-invalid"] || undefined}
      className={cx(CONTROL, "min-h-11 py-2.5 leading-relaxed", className)}
    />
  );
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, children, ...rest }, ref) {
    const { id, describedBy, invalid } = useFieldProps(rest);
    return (
      <select
        ref={ref}
        {...rest}
        id={id}
        aria-describedby={describedBy}
        aria-invalid={invalid || rest["aria-invalid"] || undefined}
        className={cx(CONTROL, "min-h-11", className)}
      >
        {children}
      </select>
    );
  },
);
