import type { AdminRewardRules } from "../types/admin";
import type { StoreVisitWindow } from "../types/visits";

/** Slice R4: the store visit rules as the admin forms use them, and their words. */
export interface VisitRules {
  window: number;
  daysAhead: number;
  /** Members may book a visit for today (staff always can). */
  sameDay: boolean;
  lead: number;
  missed: "hold" | "refund";
}

/**
 * Today's behavior, until staff change a rule: two-hour windows, from tomorrow up to 21 days
 * ahead, no extra cutoff, and a missed pickup expires 7 days after its window with its points back.
 */
export const VISIT_RULE_DEFAULTS: VisitRules = {
  window: 120,
  daysAhead: 21,
  sameDay: false,
  lead: 0,
  missed: "refund",
};

export const WINDOW_CHOICES = [60, 90, 120, 150, 180, 240];
export const LEAD_CHOICES = [0, 30, 60, 90, 120, 180, 240, 1440];

/** "2 hours", "90 minutes", "1 day". */
export function minutesWords(minutes: number) {
  if (minutes === 0) return "No cutoff";
  if (minutes === 1440) return "1 day";
  if (minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? "" : "s"}`;
  return `${minutes} minutes`;
}

export function visitRulesFrom(rules: AdminRewardRules): VisitRules {
  return {
    window: rules.rewards_visit_window_minutes ?? VISIT_RULE_DEFAULTS.window,
    daysAhead: rules.rewards_visit_days_ahead ?? VISIT_RULE_DEFAULTS.daysAhead,
    sameDay: rules.rewards_visit_same_day ?? VISIT_RULE_DEFAULTS.sameDay,
    lead: rules.rewards_visit_lead_minutes ?? VISIT_RULE_DEFAULTS.lead,
    missed: rules.rewards_missed_visit_policy ?? VISIT_RULE_DEFAULTS.missed,
  };
}

/** "3 of 8 booked", or "3 booked" when the store sets no limit. */
export function windowLoadWords(w: StoreVisitWindow) {
  const booked = w.booked ?? 0;
  if (w.capacity) return `${booked} of ${w.capacity} booked`;
  return booked === 1 ? "1 booked" : `${booked} booked`;
}
