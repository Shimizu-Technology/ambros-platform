import { useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import { useSheet } from "../components/Sheet";
import { Footer } from "../components/Shell";
import { JoinFlow } from "../flows/JoinFlow";
import { ItemFlow } from "../flows/ItemFlow";
import { redirectToRewards, rewardsMode, rewardsUrl } from "../lib/rewardsMode";
import { peekPendingScanCode, scanCodeFromUrl, takePendingScanCode } from "../lib/scanCode";
import { useAppState } from "../state/AppState";
import { RewardsScreen } from "./RewardsScreen";

/** Native Join and item views are sheets over Rewards. Open once, after session restore. */
export function RewardsLanding() {
  const { id } = useParams();
  const { data, restoring, isMember } = useAppState();
  const { open, hasLayer } = useSheet();
  const opened = useRef<string | undefined | null>(null);
  useEffect(() => {
    if (hasLayer || opened.current === id || restoring || (id && data.status !== "ready")) return;
    opened.current = id;
    if (id) open(<ItemFlow key={id} itemId={id} />, "Reward", { parent: "/rewards" });
    else if (!isMember) open(<JoinFlow pending={null} />, "Join Rewards", { parent: "/rewards" });
  }, [id, data.status, restoring, isMember, hasLayer, open]);
  return <RewardsScreen />;
}

export function RewardsHandoff() {
  const location = useLocation();
  // main.tsx has already stripped printed codes from a cold load. Also handle SPA navigation.
  // Keep a cold-load code on this page only, so returning to Scan cannot forward it again.
  const [printedCode] = useState(peekPendingScanCode);
  const code = scanCodeFromUrl(location) ?? (location.pathname === "/scan" ? printedCode : null);
  const href = rewardsUrl(code);
  useEffect(() => {
    takePendingScanCode();
    if (rewardsMode() === "external") redirectToRewards(href);
  }, [href]);

  return (
    <div className="wrap legal">
      <p className="k">Current Guam</p>
      <h1 className="dh">Rewards</h1>
      <p className="line">Current Guam Rewards is still on the main Current Guam site.</p>
      <p>
        <a className="btn btn-primary" href={href} rel="noreferrer">
          Go to Rewards
        </a>
      </p>
      <Footer />
    </div>
  );
}
