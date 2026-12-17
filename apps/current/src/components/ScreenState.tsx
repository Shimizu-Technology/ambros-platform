/**
 * Loading and error states shared by the data screens. `section` is for an error under a screen's
 * own heading.
 */
export function ScreenState({
  status,
  onRetry,
  section = false,
}: {
  status: "loading" | "error";
  onRetry: () => void;
  section?: boolean;
}) {
  const Heading = section ? "h2" : "h1";
  if (status === "loading") {
    return (
      <div className="wrap state" aria-busy="true" data-testid="screen-loading">
        <p className="k">Loading</p>
        <div className="sk sk-h" />
        <div className="sk" />
        <div className="sk" />
      </div>
    );
  }
  return (
    <div className={section ? "rs" : "wrap state"} role="alert" data-testid="screen-error">
      {section ? null : <p className="k">Current Guam</p>}
      <Heading className="sh">We couldn’t load this</Heading>
      <p className="line">Check your connection, then try again.</p>
      <button type="button" className="btn btn-primary" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
