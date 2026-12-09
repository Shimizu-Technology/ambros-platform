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
 * field above that needs a fix, and each name moves focus to that field.
 *
 * One live region only: the summary itself is the `role="alert"`, with no wrapping
 * `aria-live`, so screen readers announce it once.
 */
export function FormErrorSummary({ message, fields, testId }: FormErrorSummaryProps) {
  const hasContent = Boolean(message) || fields.length > 0;
  return (
    <div className="form-summary">
      {hasContent ? (
        <p role="alert" data-testid={testId} className="m-0 flex items-start gap-2">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {message ? `${message} ` : null}
            {fields.length > 0 ? (
              <>
                {fields.length === 1
                  ? "Check this field above: "
                  : `Check these ${fields.length} fields above: `}
                {fields.map((field, index) => (
                  <span key={field.key}>
                    {index > 0 ? ", " : null}
                    <button
                      type="button"
                      onClick={() => document.getElementById(field.id)?.focus()}
                    >
                      {field.label}
                    </button>
                  </span>
                ))}
                .
              </>
            ) : null}
          </span>
        </p>
      ) : null}
    </div>
  );
}
