import { drawingStatus } from "../lib/ladder";
import { rewardsMode } from "../lib/rewardsMode";
import { useAppState, useNow } from "./AppState";

export function useLiveDrawing() {
  const { data } = useAppState();
  const now = useNow(60_000);
  return (
    rewardsMode() === "native" &&
    data.status === "ready" &&
    data.catalog.items.some((item) => drawingStatus(item, now) === "live")
  );
}
