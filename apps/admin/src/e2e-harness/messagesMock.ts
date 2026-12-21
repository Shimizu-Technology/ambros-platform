import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminCampaign,
  AdminCampaignInput,
  AdminMemberList,
  CampaignSegment,
} from "../types/admin";

/**
 * Member emails for the harness (slice N4): one sent campaign, one waiting for approval written by
 * someone else, and an imported list. Every action changes this in-memory copy only. Synthetic
 * members (masked codes) only.
 */
export function createMessagesMock(): Pick<
  AdminApiClient,
  | "listCampaigns"
  | "getCampaign"
  | "campaignOptions"
  | "previewCampaign"
  | "previewSegment"
  | "createCampaign"
  | "updateCampaign"
  | "deleteCampaign"
  | "campaignAction"
  | "scheduleCampaign"
  | "testSendCampaign"
  | "listMemberLists"
  | "importMemberList"
  | "deleteMemberList"
> {
  const now = new Date().toISOString();
  let nextId = 30;
  const words = (segment: CampaignSegment) =>
    segment.kind === "island" ? "Members on Guam Headquarters" : "Everyone who said yes to emails";
  const base = (extra: Partial<AdminCampaign>): AdminCampaign => ({
    id: ++nextId,
    subject: "Synthetic subject",
    preheader: null,
    body_markdown: "Synthetic body.",
    segment: { kind: "all_opted_in" },
    segment_words: "Everyone who said yes to emails",
    status: "draft",
    status_words: "Draft",
    lock_version: 0,
    created_by: "Synthetic Owner",
    last_edited_by: "Synthetic Owner",
    submitted_by: null,
    submitted_at: null,
    approved_by: null,
    approved_at: null,
    scheduled_for: null,
    send_started_at: null,
    sent_at: null,
    stopped_at: null,
    created_at: now,
    updated_at: now,
    you_wrote_it: true,
    counts: { total: 0, waiting: 0, sent: 0, skipped: 0, failed: 0 },
    ...extra,
  });
  const campaigns: AdminCampaign[] = [
    base({
      subject: "Waiting: Holiday drop",
      status: "awaiting_approval",
      status_words: "Waiting for approval",
      created_by: "Synthetic Marketing",
      last_edited_by: "Synthetic Marketing",
      submitted_by: "Synthetic Marketing",
      submitted_at: now,
      you_wrote_it: false,
    }),
    base({
      subject: "Sent: Summer sips",
      status: "sent",
      status_words: "Sent",
      approved_by: "Synthetic Owner",
      approved_at: now,
      sent_at: now,
      you_wrote_it: false,
      counts: { total: 140, waiting: 0, sent: 128, skipped: 11, failed: 1 },
    }),
  ];
  const lists: AdminMemberList[] = [
    {
      id: 1,
      name: "Synthetic night market",
      rows_total: 52,
      matched_count: 40,
      refused: [{ reason: "not_a_member", words: "Not a Rewards member", count: 12 }],
      created_by: "Synthetic Owner",
      created_at: now,
    },
  ];
  const STATUS_WORDS: Record<string, string> = {
    draft: "Draft",
    awaiting_approval: "Waiting for approval",
    approved: "Approved",
    scheduled: "Scheduled",
    sending: "Sending",
    sent: "Sent",
    stopped: "Stopped",
  };
  const find = (id: number) => {
    const campaign = campaigns.find((c) => c.id === id);
    if (!campaign) {
      throw new AdminApiError({
        status: 404,
        error: "not_found",
        code: "not_found",
        message: "That email no longer exists.",
      });
    }
    return campaign;
  };
  const set = (campaign: AdminCampaign, patch: Partial<AdminCampaign>) => {
    Object.assign(campaign, patch, { lock_version: campaign.lock_version + 1 });
    if (patch.status) campaign.status_words = STATUS_WORDS[patch.status] ?? patch.status;
    return { campaign: { ...campaign } };
  };
  const content = (input: AdminCampaignInput) => ({
    subject: input.subject,
    preheader: input.preheader || null,
    body_markdown: input.body_markdown,
    segment: input.segment,
    segment_words: words(input.segment),
  });

  return {
    listCampaigns: async () => ({
      campaigns: campaigns.map((c) => ({ ...c })),
      can_manage: true,
      can_approve: true,
      is_owner: true,
      can_self_approve: true,
      cap_days: 3,
    }),
    getCampaign: async (id) => {
      const campaign = find(id);
      const { sent, skipped, failed, waiting } = campaign.counts;
      return {
        campaign: { ...campaign },
        report: {
          sent,
          delivered: Math.max(sent - 2, 0),
          opened: Math.round(sent * 0.4),
          clicked: Math.round(sent * 0.1),
          unsubscribed: sent ? 1 : 0,
          bounced: sent ? 2 : 0,
          complained: 0,
          failed,
          waiting,
          skipped,
          skipped_by_reason: skipped
            ? [
                {
                  reason: "frequency_cap",
                  words: "Got another email from us too recently",
                  count: skipped - 1,
                },
                { reason: "suppressed", words: "Unsubscribed or blocked", count: 1 },
              ]
            : [],
        },
      };
    },
    campaignOptions: async () => ({
      islands: [
        { id: 1, name: "Guam Headquarters" },
        { id: 2, name: "Saipan Branch" },
      ],
      drawings: [{ id: 5, title: "Synthetic cooler drawing" }],
      notify_targets: [
        { target_type: "reward_item", target_id: 9, title: "Synthetic hat", waiting: 14 },
      ],
      lists: lists.map((l) => ({ id: l.id, name: l.name, matched_count: l.matched_count })),
    }),
    previewCampaign: async (input) => ({
      subject: input.subject,
      html: `<!doctype html><html><body><h1>Current Guam</h1><p>${input.body_markdown.replace(/[<>&]/g, "")}</p><p>21+ · Enjoy responsibly · Do not forward to anyone under 21</p></body></html>`,
      text: input.body_markdown,
      address_missing: false,
    }),
    previewSegment: async (segment) => ({
      count: segment.kind === "island" ? 220 : 412,
      eligible_count: segment.kind === "island" ? 150 : 301,
      sample: ["CGR-•••••3XQ", "CGR-•••••7KD"],
      not_eligible: [{ reason: "not_opted_in", words: "Said no to emails", count: 90 }],
      words: words(segment),
    }),
    createCampaign: async (input) => {
      const campaign = base(content(input));
      campaigns.unshift(campaign);
      return { campaign: { ...campaign } };
    },
    updateCampaign: async (id, input) =>
      set(find(id), {
        ...content(input),
        status: "draft",
        approved_by: null,
        approved_at: null,
        submitted_at: null,
        you_wrote_it: true,
      }),
    deleteCampaign: async (id) => {
      campaigns.splice(campaigns.indexOf(find(id)), 1);
    },
    campaignAction: async (id, action) => {
      const campaign = find(id);
      const stamp = new Date().toISOString();
      switch (action) {
        case "submit":
          return set(campaign, {
            status: "awaiting_approval",
            submitted_by: "Synthetic Owner",
            submitted_at: stamp,
          });
        case "approve":
          return set(campaign, {
            status: "approved",
            approved_by: "Synthetic Owner",
            approved_at: stamp,
          });
        case "send_back":
          return set(campaign, { status: "draft", submitted_at: null });
        case "unschedule":
          return set(campaign, { status: "approved", scheduled_for: null });
        case "send_now":
          return set(campaign, {
            status: "sending",
            send_started_at: stamp,
            counts: { total: 301, waiting: 301, sent: 0, skipped: 0, failed: 0 },
          });
        case "stop":
          return set(campaign, { status: "stopped", stopped_at: stamp });
      }
    },
    scheduleCampaign: async (id, scheduledFor) =>
      set(find(id), { status: "scheduled", scheduled_for: scheduledFor }),
    testSendCampaign: async () => ({ sent: true, sandboxed: true }),
    listMemberLists: async () => ({
      lists: lists.map((l) => ({ ...l })),
      can_manage: true,
      max_rows: 5000,
    }),
    importMemberList: async (name, csv) => {
      const rows = csv.trim().split(/\r?\n/).slice(1);
      const list: AdminMemberList = {
        id: lists.length + 1,
        name,
        rows_total: rows.length,
        matched_count: rows.length,
        refused: [],
        created_by: "Synthetic Owner",
        created_at: new Date().toISOString(),
      };
      lists.unshift(list);
      return { list: { ...list } };
    },
    deleteMemberList: async (id) => {
      const index = lists.findIndex((l) => l.id === id);
      if (index >= 0) lists.splice(index, 1);
    },
  };
}
