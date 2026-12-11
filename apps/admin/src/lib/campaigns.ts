import type {
  AdminCampaign,
  CampaignSegment,
  CampaignSegmentKind,
  CampaignStatus,
} from "../types/admin";

/** The audience choices, in the order the picker shows them. */
export const SEGMENT_KINDS: Array<{ kind: CampaignSegmentKind; label: string }> = [
  { kind: "all_opted_in", label: "Everyone who said yes to emails" },
  { kind: "island", label: "Members on one island" },
  { kind: "drawing_entrants", label: "Entered a prize drawing" },
  { kind: "redeemed_recently", label: "Got a prize or entered a drawing lately" },
  { kind: "notify_waiting", label: "Waiting on Notify me for something" },
  { kind: "inactive", label: "Haven't earned or spent points lately" },
  { kind: "list", label: "On a list you imported" },
];

export const STATUS_TONE: Record<CampaignStatus, "neutral" | "success" | "warning" | "danger"> = {
  draft: "neutral",
  awaiting_approval: "warning",
  approved: "success",
  scheduled: "success",
  sending: "warning",
  sent: "success",
  stopped: "danger",
};

/** A segment the server will accept, or null while a choice is still missing. */
export function completeSegment(segment: CampaignSegment): CampaignSegment | null {
  switch (segment.kind) {
    case "all_opted_in":
      return { kind: "all_opted_in" };
    case "island":
      return segment.branch_id ? { kind: "island", branch_id: segment.branch_id } : null;
    case "drawing_entrants":
      return { kind: "drawing_entrants", reward_item_id: segment.reward_item_id ?? null };
    case "redeemed_recently":
    case "inactive": {
      const days = segment.days ?? 0;
      return days >= 1 && days <= 365 ? { kind: segment.kind, days } : null;
    }
    case "notify_waiting":
      return segment.target_type && segment.target_id
        ? { kind: "notify_waiting", target_type: segment.target_type, target_id: segment.target_id }
        : null;
    case "list":
      return segment.member_list_id
        ? { kind: "list", member_list_id: segment.member_list_id }
        : null;
    default:
      return null;
  }
}

/** A fresh segment of this kind, with sensible days filled in. */
export function segmentOfKind(kind: CampaignSegmentKind): CampaignSegment {
  if (kind === "redeemed_recently") return { kind, days: 30 };
  if (kind === "inactive") return { kind, days: 60 };
  return { kind };
}

export function guamTime(iso: string | null): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Pacific/Guam",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

/** A datetime-local value ("2026-12-20T09:00"), read as Guam time (UTC+10, no daylight saving). */
export function guamLocalToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00+10:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** The one line under a campaign in the list. */
export function campaignSummary(campaign: AdminCampaign): string {
  const { counts } = campaign;
  switch (campaign.status) {
    case "scheduled":
      return `Goes out ${guamTime(campaign.scheduled_for)} (Guam time)`;
    case "sending":
      return `Sending: ${counts.sent} sent, ${counts.waiting} to go`;
    case "sent":
    case "stopped":
      return `${counts.sent} sent · ${counts.skipped} skipped${counts.failed ? ` · ${counts.failed} didn't send` : ""}`;
    case "awaiting_approval":
      return `Sent for approval by ${campaign.submitted_by ?? "someone"}`;
    case "approved":
      return `Approved by ${campaign.approved_by ?? "someone"}. Ready to send.`;
    default:
      return `Draft by ${campaign.last_edited_by ?? campaign.created_by ?? "someone"}`;
  }
}
