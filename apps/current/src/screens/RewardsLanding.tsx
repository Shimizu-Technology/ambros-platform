import { useEffect, useRef } from "react";
import { useLocation, useParams } from "react-router-dom";
import { useSheet } from "../components/Sheet";
import { Footer, useOpenJoin } from "../components/Shell";
import { ItemFlow } from "../flows/ItemFlow";
import { redirectToRewards, rewardsMode, rewardsUrl } from "../lib/rewardsMode";
import { peekPendingScanCode, scanCodeFromUrl } from "../lib/scanCode";
import { useAppState } from "../state/AppState";
import { RewardsScreen } from "./RewardsScreen";

/** Native Join and item views are sheets over Rewards. Open once, after session restore. */
export function RewardsLanding() {
  const { id } = useParams();
  const { data, restoring, isMember } = useAppState();
  const join = useOpenJoin();
  const { open } = useSheet();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || restoring || (id && data.status !== "ready")) return;
    opened.current = true;
    if (id) open(<ItemFlow itemId={id} />, "Reward");
    else if (!isMember) join();
  }, [id, data.status, restoring, isMember, join, open]);
  return <RewardsScreen />;
}

export function RewardsHandoff() {
  const location = useLocation();
  // main.tsx has already stripped printed codes from a cold load. Also handle SPA navigation.
  const code =
    scanCodeFromUrl(location) ?? (location.pathname === "/scan" ? peekPendingScanCode() : null);
  const href = rewardsUrl(code);
  useEffect(() => {
    if (rewardsMode() === "external") redirectToRewards(href);
  }, [href]);

  return (
    <div className="wrap legal">
      <p className="k">Current Guam</p>
      <h1 className="dh">Rewards</h1>
      <p className="line">Rewards is on the current Current Guam site.</p>
      <p>
        <a className="btn btn-primary" href={href} rel="noreferrer">
          Go to Rewards
        </a>
      </p>
      <Footer />
    </div>
  );
}
