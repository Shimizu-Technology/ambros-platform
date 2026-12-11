import { useEffect } from "react";
import { useAppState } from "../state/AppState";

/**
 * The one-time status notice (slice M5): something changed while the member was away ("Your towel
 * pickup expired. 40 points are back."). Shown once under the header until they tap OK.
 */
export function MemberNotice() {
  const { notice, noticeShown, dismissNotice } = useAppState();
  // Seen once it's on screen, not when it was loaded (a cancelled load never counts).
  useEffect(() => {
    if (notice) noticeShown();
  }, [notice, noticeShown]);
  if (!notice) return null;
  return (
    <div className="mnotice" role="status" data-testid="member-notice">
      <p>{notice}</p>
      <button type="button" className="btn btn-ghost btn-sm" onClick={dismissNotice}>
        OK
      </button>
    </div>
  );
}
