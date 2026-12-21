import type { PickupDeskPickup } from "./admin";

/**
 * Slice R4: dated store visits at the pickup desk. One store's visits on one Guam day, with that
 * day's windows (how many are booked of the limit) and the days ahead with their waiting count.
 */
export interface StoreVisitRules {
  window_minutes: number;
  days_ahead: number;
  same_day?: boolean;
  lead_minutes: number;
  missed_policy: "hold" | "refund";
}

export interface StoreVisitWindow {
  id: string;
  label: string;
  open: boolean;
  /** "closed": the store is closed that day (Visits by day still lists what was booked). */
  reason: "too_soon" | "ended" | "full" | "closed" | null;
  booked?: number;
  capacity?: number | null;
}

export interface StoreVisitDays {
  store_id: number;
  /** The day shown, YYYY-MM-DD in Guam. */
  date: string;
  today: string;
  closed: boolean;
  pickup_day: boolean;
  capacity: number | null;
  rules: StoreVisitRules;
  windows: StoreVisitWindow[];
  /** Bookable days from today, with how many pickups wait on each (the rebook choices). */
  days: { date: string; waiting: number }[];
  /**
   * Visits by day: the bookable days, plus any day in the last week or now closed that still has
   * visits (`visits` counts waiting and collected), marked past or closed. Older APIs leave it out.
   */
  schedule_days?: StoreVisitScheduleDay[];
  visits: PickupDeskPickup[];
}

export interface StoreVisitScheduleDay {
  date: string;
  waiting: number;
  visits: number;
  bookable: boolean;
  closed: boolean;
  past: boolean;
}

export interface StoreVisitRebookResponse {
  pickup: PickupDeskPickup;
  changed: boolean;
}

export type VisitRulesInput = Partial<{
  rewards_visit_window_minutes: number;
  rewards_visit_days_ahead: number;
  rewards_visit_same_day: boolean;
  rewards_visit_lead_minutes: number;
  rewards_missed_visit_policy: "hold" | "refund";
}>;
