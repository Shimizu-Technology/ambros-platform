/** Loading and error states shared by the data screens. */
export function ScreenState({
  status,
  onRetry,
}: {
  status: "loading" | "error";
  onRetry: () => void;
}) {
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
    <div className="wrap state" role="alert" data-testid="screen-error">
      <p className="k">Current Guam</p>
      <h1 className="sh">We couldn’t load this</h1>
      <p className="line">Check your connection, then try again.</p>
      <button type="button" className="btn btn-primary" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
