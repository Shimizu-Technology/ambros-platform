export type RewardsMode = "native" | "off" | "external";

export function rewardsMode(
  value: string | undefined = import.meta.env.VITE_CURRENT_REWARDS_MODE,
): RewardsMode {
  const mode = value?.trim() || "native";
  if (mode !== "native" && mode !== "off" && mode !== "external") {
    throw new Error("VITE_CURRENT_REWARDS_MODE must be native, off or external.");
  }
  return mode;
}

/** Validate at build time. A printed code may only go to the configured HTTPS destination. */
export function checkRewardsSettings(env: Record<string, string | undefined>, siteUrl: string) {
  const mode = rewardsMode(env.VITE_CURRENT_REWARDS_MODE ?? "");
  if (mode === "native") return;
  const url = destination(env.VITE_CURRENT_REWARDS_EXTERNAL_URL, mode);
  if (url.origin === new URL(siteUrl).origin) {
    throw new Error("VITE_CURRENT_REWARDS_EXTERNAL_URL must point to a different site.");
  }
}

function destination(value: string | undefined, mode: RewardsMode): URL {
  const address = value?.trim() || (mode === "off" ? "https://currentguam.com/" : "");
  if (address.startsWith("https://")) {
    const url = new URL(address);
    if (url.protocol === "https:" && !url.username && !url.password) return url;
  }
  throw new Error("Set VITE_CURRENT_REWARDS_EXTERNAL_URL to the HTTPS Rewards page.");
}

export function rewardsUrl(code?: string | null): string {
  const url = destination(import.meta.env.VITE_CURRENT_REWARDS_EXTERNAL_URL, rewardsMode());
  if (code) url.searchParams.set("code", code);
  return url.href;
}

/** A replace keeps Back from bouncing through the handoff. Guard deployed aliases too. */
export function redirectToRewards(href: string) {
  if (new URL(href).origin !== window.location.origin) window.location.replace(href);
}
