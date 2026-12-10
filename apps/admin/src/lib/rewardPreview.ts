/**
 * Rules the admin's member preview shares with the API, so it shows what members will get from
 * the unsaved form (apps/admin RewardItemPreview).
 */

/**
 * An https link with a real host and a port a browser accepts: RewardItem.openable_rules_url?
 * (the same pattern as its database check, then a parsed host and a port from 1 to 65535).
 * "https:///rules" has no host: the browser's parser would read "rules" as one, Ruby doesn't.
 */
export function openableRulesUrl(url: string): boolean {
  const text = url.trim();
  if (!/^https:\/\/[^/?#\s]+([/?#]\S*)?$/.test(text)) return false;
  try {
    const parsed = new URL(text);
    // An explicit ":0" leaves `port` "0"; the parser itself refuses anything over 65535.
    return parsed.protocol === "https:" && parsed.hostname !== "" && parsed.port !== "0";
  } catch {
    return false;
  }
}

/**
 * The demo notice a drawing shows (RewardItem#raffle_notice): every drawing carries it, except on
 * the live site once it has an openable rules link and free-entry instructions.
 */
export function drawingDemoNotice({
  drawing,
  notice,
  platformMode,
  rulesUrl,
  freeEntry,
}: {
  drawing: boolean;
  notice: string | null | undefined;
  platformMode: string | null | undefined;
  rulesUrl: string;
  freeEntry: string;
}): string | null {
  if (!drawing || !notice) return null;
  if (platformMode === "production" && openableRulesUrl(rulesUrl) && freeEntry.trim()) return null;
  return notice;
}
