import type { PickupStore } from "../data/types";
import { DAY_MS, dayLonger, guamDay, monthDay, startOfGuamDay, weekdayShort } from "./time";

export interface PickupDay {
  /** YYYY-MM-DD in Guam */
  iso: string;
  dow: string;
  label: string;
  long: string;
}

/** "Pick it up at one of 7 stores." from the stores staff list; "a store" when there's one or none. */
export const pickupWhereLine = (storeCount: number) =>
  `Pick it up at ${storeCount > 1 ? `one of ${storeCount} stores` : "a store"}.`;

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const storeDaysLabel = (store: PickupStore) =>
  store.weekdays.map((n) => WEEKDAY_NAMES[n]).join(", ");

/** The next `count` pickup days at a store, starting tomorrow (Guam). */
export function pickupDays(store: PickupStore, now: number, count = 5): PickupDay[] {
  const out: PickupDay[] = [];
  const today = startOfGuamDay(now);
  for (let i = 1; out.length < count && i <= 21; i += 1) {
    const at = today + i * DAY_MS + 12 * 3600 * 1000;
    const d = guamDay(at);
    if (!store.weekdays.includes(d.weekday)) continue;
    out.push({
      iso: `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`,
      dow: weekdayShort(at),
      label: monthDay(at),
      long: dayLonger(at),
    });
  }
  return out;
}
