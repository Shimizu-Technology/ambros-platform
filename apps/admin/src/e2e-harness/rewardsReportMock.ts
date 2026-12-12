import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminRewardRules, AdminRewardsReport } from "../types/admin";

/**
 * The Rewards report and the daily points limit (slice TB-dash), synthetic. `?report=empty` is a
 * program with nobody in it yet (every number 0). The member list download counts its calls in
 * `requests` and refuses the sixth, as the API's hourly limit does.
 */
export interface RewardsReportRequests {
  exports: Array<{ wholePhoneNumbers: boolean }>;
  rules: Array<number | null>;
}

function weeks(scans: number[]): AdminRewardsReport["weeks"] {
  const monday = new Date();
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return scans.map((count, back) => {
    const day = new Date(monday);
    day.setUTCDate(day.getUTCDate() - back * 7);
    return {
      week_starts_on: day.toISOString().slice(0, 10),
      this_week: back === 0,
      scans: count,
      points_issued: count * 25,
    };
  });
}

export function createRewardsReportMock(
  requests: RewardsReportRequests,
  empty: boolean,
): Pick<
  AdminApiClient,
  "getRewardsReport" | "exportMembers" | "getRewardRules" | "updateRewardRules"
> {
  let cap: number | null = null;
  const rules = (): { reward_rules: AdminRewardRules } => ({
    reward_rules: { rewards_daily_points_cap: cap, updated_at: new Date().toISOString() },
  });
  const report = (): AdminRewardsReport =>
    empty
      ? {
          generated_at: new Date().toISOString(),
          week_starts_on: weeks([0])[0]!.week_starts_on,
          members: { total: 0, paused: 0, new_this_week: 0 },
          active: { last_30_days: 0, last_90_days: 0 },
          points_outstanding: 0,
          weeks: weeks([0, 0, 0, 0, 0]),
          batches: [],
          promotions: [],
          pickups_this_week: { booked: 0, collected: 0, no_show: 0, waiting_now: 0 },
          drawings: [],
          can_export_members: true,
          daily_points_cap: cap,
        }
      : {
          generated_at: new Date().toISOString(),
          week_starts_on: weeks([0])[0]!.week_starts_on,
          members: { total: 12_480, paused: 7, new_this_week: 132 },
          active: { last_30_days: 4_215, last_90_days: 8_904 },
          points_outstanding: 1_824_350,
          weeks: weeks([1_140, 2_310, 1_985, 2_402, 1_760]),
          batches: [
            {
              id: 1,
              label: "Synthetic holiday twelve-pack cards for every island store",
              brand: "Synthetic Lager",
              cards: 5000,
              points_each: 25,
              claimed: 1250,
              claimed_this_week: 310,
              status: "live",
              created_at: "2026-12-01T00:00:00Z",
            },
            {
              id: 2,
              label: "Synthetic autumn cards",
              brand: "Synthetic Light",
              cards: 1000,
              points_each: 50,
              claimed: 1000,
              claimed_this_week: 0,
              status: "expired",
              created_at: "2026-10-01T00:00:00Z",
            },
          ],
          promotions: [
            {
              id: 1,
              title: "Synthetic Game Day Watch Party with a very long name for small phones",
              starts_at: "2026-12-01T00:00:00Z",
              ends_at: "2027-01-15T00:00:00Z",
              status: "running",
              claims: 12_400,
              members: 3_110,
            },
          ],
          pickups_this_week: { booked: 86, collected: 61, no_show: 4, waiting_now: 39 },
          drawings: [
            {
              id: 1,
              title: "Synthetic Cooler Drawing",
              draw_at: "2026-12-20T09:00:00Z",
              status: "open",
              entries: 2_380,
              members: 911,
            },
            {
              id: 2,
              title: "Synthetic Grill Drawing",
              draw_at: "2026-11-01T09:00:00Z",
              status: "waiting_to_draw",
              entries: 140,
              members: 61,
            },
          ],
          can_export_members: true,
          daily_points_cap: cap,
        };

  return {
    getRewardsReport: async () => report(),
    exportMembers: async ({ wholePhoneNumbers = false } = {}) => {
      requests.exports.push({ wholePhoneNumbers });
      if (requests.exports.length > 5) {
        throw new AdminApiError({
          status: 429,
          error: "rate_limited",
          code: "rate_limited",
          message: "You've downloaded the member list 5 times in the last hour. Try again later.",
        });
      }
      return {
        blob: new Blob(['﻿"Member code"\r\n'], { type: "text/csv" }),
        filename: "rewards-members.csv",
        contentType: "text/csv",
      };
    },
    getRewardRules: async () => rules(),
    updateRewardRules: async (next) => {
      requests.rules.push(next);
      cap = next;
      return rules();
    },
  };
}
