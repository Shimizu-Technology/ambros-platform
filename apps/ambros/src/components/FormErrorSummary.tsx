import { AlertCircle } from "lucide-react";

export interface FormErrorField {
  /** Error key (matches the form's error map). */
  key: string;
  /** Id of the element that takes focus for this field. */
  id: string;
  label: string;
}

interface FormErrorSummaryProps {
  /** A form-level message, such as the API's error, shown before the field list. */
  message?: string | null;
  /** Fields above the summary that need a fix, in page order. */
  fields: FormErrorField[];
  testId: string;
}

/**
 * The summary that sits right after a form's submit button. Its space is reserved from the
 * start (`.form-summary`), so the button never moves when it appears (UI-07). It names each
 * field above that needs a fix as a left-aligned list, one 44px target per field, and each
 * name moves focus to that field. A long question label wraps inside its own row, so no
 * separator is ever left alone on a line.
 *
 * One live region only: the summary itself is the `role="alert"`, with no wrapping
 * `aria-live`, so screen readers announce it once.
 */
export function FormErrorSummary({ message, fields, testId }: FormErrorSummaryProps) {
  const hasContent = Boolean(message) || fields.length > 0;
  const lead =
    fields.length === 1
      ? "Check this field above:"
      : fields.length > 1
        ? `Check these ${fields.length} fields above:`
        : null;
  return (
    <div className="form-summary">
      {hasContent ? (
        <div role="alert" data-testid={testId} className="form-summary__body">
          <p className="form-summary__lead">
            <AlertCircle className="form-summary__icon" aria-hidden="true" />
            <span>
              {message}
              {message && lead ? " " : null}
              {lead}
            </span>
          </p>
          {fields.length > 0 ? (
            <ul className="form-summary__list">
              {fields.map((field) => (
                <li key={field.key}>
                  <button type="button" onClick={() => document.getElementById(field.id)?.focus()}>
                    {field.label}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
