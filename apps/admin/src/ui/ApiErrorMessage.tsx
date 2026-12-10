import type { ReactNode } from "react";
import { friendlyApiError } from "./apiErrors";
import { InlineStatus } from "./InlineStatus";

export interface ApiErrorMessageProps {
  /** The caught error, or null for nothing. */
  error: unknown;
  /** Sentence used when the error says nothing useful ("That didn't save. Try again."). */
  fallback: string;
  action?: ReactNode;
  className?: string;
}

/** A red box with the plain-language version of an API error. */
export function ApiErrorMessage({ error, fallback, action, className }: ApiErrorMessageProps) {
  if (error === null || error === undefined) return null;
  return (
    <InlineStatus tone="error" action={action} className={className}>
      {friendlyApiError(error, fallback)}
    </InlineStatus>
  );
}
