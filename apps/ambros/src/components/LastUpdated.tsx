/** "Last updated <Guam date>." under a legal page's heading; nothing when the date isn't known. */
export function LastUpdated({ label, testId }: { label: string | null; testId: string }) {
  if (!label) return null;
  return (
    <p className="m-0 text-[14px] leading-[1.5] text-ink-2" data-testid={testId}>
      {label}.
    </p>
  );
}
