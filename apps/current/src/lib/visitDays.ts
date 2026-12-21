/**
 * Slice R4: dated store visits. A member books a Rewards pickup as a visit to one store on one
 * day, in one window cut from that store's pickup hours. The live client asks the API which days
 * and windows are open (`GET /api/v1/rewards/visit_days`): the server applies every rule (days
 * ahead, the same-day cutoff, closed dates, how many visits each window takes), so the app never
 * guesses. The demo client works the same days out locally with the default rules.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { PickupStore, PickupWindow } from "../data/types";
import {
  DAY_MS,
  dayLonger,
  guamDay,
  guamTime,
  monthDay,
  startOfGuamDay,
  weekdayShort,
} from "./time";

export type VisitWindowReason = "too_soon" | "ended" | "full" | null;

export interface VisitWindow {
  id: string;
  label: string;
  open: boolean;
  reason: VisitWindowReason;
}

export interface VisitDay {
  /** YYYY-MM-DD in Guam. */
  iso: string;
  /** "Tue" */
  dow: string;
  /** "Jan 12" */
  label: string;
  /** "Tuesday, Jan 12" */
  long: string;
  windows: VisitWindow[];
}

/**
 * The rules members book under until staff change them (the API applies the ones set): from
 * tomorrow up to 21 days ahead, any window that hasn't started. The demo client uses these.
 */
export const DEFAULT_VISIT_RULES = { daysAhead: 21, leadMinutes: 0, sameDay: false };

/** Noon in Guam on a Guam calendar date, for the day's labels; NaN for a malformed date. */
function guamNoon(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return Number.NaN;
  return guamTime(y, m, d, 12);
}

/** A Guam calendar date's labels ("Tue", "Jan 12", "Tuesday, Jan 12"). */
export function visitDayLabels(iso: string): Omit<VisitDay, "windows"> {
  const at = guamNoon(iso);
  if (Number.isNaN(at)) return { iso, dow: "", label: iso, long: iso };
  return { iso, dow: weekdayShort(at), label: monthDay(at), long: dayLonger(at) };
}

/** A window id's start in minutes after midnight: am/mid/pm, or "HHMM-HHMM". */
export function windowStartMinutes(id: string): number | null {
  const legacy: Record<string, number> = { am: 600, mid: 780, pm: 960 };
  if (id in legacy) return legacy[id] ?? null;
  const match = /^(\d{2})(\d{2})-\d{4}$/.exec(id);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/**
 * The demo client's days: tomorrow (today with `sameDay`) through `daysAhead` (Guam), the store's
 * pickup weekdays, each window open unless it starts within the cutoff. Nothing is ever full in
 * the demo.
 */
export function demoVisitDays(
  store: PickupStore,
  windows: PickupWindow[],
  now: number,
  rules = DEFAULT_VISIT_RULES,
): VisitDay[] {
  const today = startOfGuamDay(now);
  const out: VisitDay[] = [];
  for (let i = rules.sameDay ? 0 : 1; i <= rules.daysAhead; i += 1) {
    const d = guamDay(today + i * DAY_MS + 12 * 3600 * 1000);
    if (!store.weekdays.includes(d.weekday)) continue;
    const iso = `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
    out.push({
      ...visitDayLabels(iso),
      windows: windows.map((w) => {
        const start = windowStartMinutes(w.id);
        const startsAt =
          start === null ? Number.NaN : guamTime(d.year, d.month, d.day) + start * 60_000;
        const tooSoon = !Number.isNaN(startsAt) && startsAt < now + rules.leadMinutes * 60_000;
        return { id: w.id, label: w.label, open: !tooSoon, reason: tooSoon ? "too_soon" : null };
      }),
    });
  }
  return out;
}

/** The day a member picked, from the loaded days (null once it's no longer bookable). */
export function pickedDay(visits: { days: VisitDay[] }, iso: string | null): VisitDay | null {
  return iso ? (visits.days.find((d) => d.iso === iso) ?? null) : null;
}

/** True when the picked window is still open on the picked day. */
export function windowStillOpen(day: VisitDay | null, windowId: string | null): boolean {
  return Boolean(day && windowId && day.windows.some((w) => w.id === windowId && w.open));
}

/** Days a member can still pick: at least one open window. */
export const bookableDays = (days: VisitDay[]) => days.filter((d) => d.windows.some((w) => w.open));

/** Why a window can't be picked, in a few words. */
export function windowReasonWords(reason: VisitWindowReason): string {
  switch (reason) {
    case "full":
      return "Full";
    case "too_soon":
      return "Starts too soon";
    case "ended":
      return "Over";
    default:
      return "Not available";
  }
}

export interface VisitDaysState {
  status: "idle" | "loading" | "ready" | "error";
  days: VisitDay[];
  reload: () => void;
}

/**
 * One store's visit days, loaded when the store is picked and again on reload() (after a refusal
 * such as "that time just filled up"). An answer for a store no longer picked is dropped.
 */
export function useVisitDays(
  load: ((store: PickupStore) => Promise<VisitDay[]>) | null,
  store: PickupStore | null,
): VisitDaysState {
  const [state, setState] = useState<{ status: VisitDaysState["status"]; days: VisitDay[] }>({
    status: "idle",
    days: [],
  });
  const [attempt, setAttempt] = useState(0);
  const seq = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const storeId = store?.id ?? null;
  const storeRef = useRef(store);
  storeRef.current = store;

  useEffect(() => {
    const current = storeRef.current;
    const fetchDays = loadRef.current;
    if (!current || !fetchDays) {
      setState({ status: "idle", days: [] });
      return;
    }
    const mine = ++seq.current;
    setState({ status: "loading", days: [] });
    fetchDays(current).then(
      (days) => {
        if (mine === seq.current) setState({ status: "ready", days });
      },
      () => {
        if (mine === seq.current) setState({ status: "error", days: [] });
      },
    );
  }, [storeId, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, reload };
}
