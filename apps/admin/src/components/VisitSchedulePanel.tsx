import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, RefreshCw } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { dayWords } from "../lib/pickupDesk";
import type { PickupDeskPickup } from "../types/admin";
import type { StoreVisitDays, StoreVisitScheduleDay } from "../types/visits";
import { Badge, Button, EmptyState, Field, InlineStatus, ListRow, Select } from "../ui";
import { windowLoadWords } from "../lib/storeVisits";

/**
 * Slice R4: the visits booked at one store on one Guam day, time by time, with how many each time
 * holds. Staff open a visit to hand it over, mark it missed, rebook it or give the points back on
 * the Pickup desk. Island and store limits are the desk's: staff see only stores they work. The day
 * list also keeps the last week and any closed day that still has visits, marked past or closed,
 * so a visit left on one is never out of sight.
 */

const STATUS: Record<
  string,
  { label: string; tone: "neutral" | "success" | "warning" | "danger" }
> = {
  pending_pickup: { label: "Waiting", tone: "warning" },
  fulfilled: { label: "Collected", tone: "success" },
};

function errorText(err: unknown, fallback: string) {
  if (err instanceof AdminApiError) {
    if (err.status === 0) return "No connection. Check the store Wi-Fi and try again.";
    return err.message || fallback;
  }
  return fallback;
}

export function VisitSchedulePanel({
  api,
  storeId,
  storeName,
  onOpen,
  reloadKey = 0,
}: {
  api: AdminApiClient;
  storeId: number | null;
  storeName: string | null;
  onOpen: (pickup: PickupDeskPickup) => void;
  /** Changes after a desk action, so the list reads again. */
  reloadKey?: number;
}) {
  const [date, setDate] = useState<string | null>(null);
  const [data, setData] = useState<StoreVisitDays | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  const load = useCallback(
    async (day: string | null) => {
      if (storeId === null) return;
      const mine = ++seq.current;
      setLoading(true);
      setError(null);
      try {
        const res = await api.getPickupVisits(storeId, day);
        if (mine !== seq.current) return;
        setData(res);
        setDate(res.date);
      } catch (err) {
        if (mine === seq.current) setError(errorText(err, "Couldn't load the visits."));
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    },
    [api, storeId],
  );

  // A new store starts on today; a desk action re-reads the day shown.
  const dateRef = useRef(date);
  dateRef.current = date;
  useEffect(() => {
    setData(null);
    setDate(null);
    void load(null);
  }, [load]);
  useEffect(() => {
    if (reloadKey > 0) void load(dateRef.current);
  }, [reloadKey, load]);

  if (storeId === null) {
    return (
      <InlineStatus tone="info">Pick your store on the Pickup desk to see its visits.</InlineStatus>
    );
  }

  // Older APIs send only the bookable days.
  const days: StoreVisitScheduleDay[] =
    data?.schedule_days ??
    (data?.days ?? []).map((d) => ({
      ...d,
      visits: d.waiting,
      bookable: true,
      closed: false,
      past: false,
    }));
  const shown = days.find((d) => d.date === date);
  const visits = data?.visits ?? [];
  const byWindow = (data?.windows ?? []).map((w) => ({
    window: w,
    visits: visits.filter((v) => v.pickup_window === w.id),
  }));
  const listed = new Set(byWindow.flatMap((g) => g.visits.map((v) => v.id)));
  // Visits booked under hours that have since changed keep their own time.
  const others = visits.filter((v) => !listed.has(v.id));

  return (
    <section className="space-y-4" data-testid="visit-schedule" aria-labelledby="visit-day-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 flex-1 sm:max-w-xs">
          <Field label="Day">
            <Select
              value={date ?? ""}
              onChange={(e) => void load(e.target.value)}
              data-testid="visit-day-select"
            >
              {date && !days.some((d) => d.date === date) ? (
                <option value={date}>{dayWords(date)}</option>
              ) : null}
              {days.map((d) => (
                <option key={d.date} value={d.date}>
                  {dayWords(d.date)}
                  {d.date === data?.today ? " (today)" : ""}
                  {d.past ? " (past)" : d.closed ? " (closed)" : ""}
                  {d.waiting ? ` · ${d.waiting} waiting` : ""}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Button
          variant="quiet"
          icon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
          loading={loading && data !== null}
          loadingLabel="Refreshing…"
          onClick={() => void load(date)}
        >
          Refresh
        </Button>
      </div>
      <h3 id="visit-day-heading" className="text-lg font-bold text-neutral-950">
        Visits at {storeName ?? "this store"}
        {date ? `, ${dayWords(date)}` : ""}
      </h3>
      {error ? (
        <InlineStatus
          tone="error"
          action={<Button onClick={() => void load(date)}>Try again</Button>}
        >
          {error}
        </InlineStatus>
      ) : null}
      {data?.closed ? (
        <InlineStatus tone="warning">
          The store is closed this day. Visits still booked on it need a new time.
        </InlineStatus>
      ) : shown?.past && shown.waiting > 0 ? (
        <InlineStatus tone="warning">
          This day has passed. Visits still waiting from it need a new time or a no-show.
        </InlineStatus>
      ) : null}
      {!data ? (
        error ? null : (
          <p className="text-[15px] text-neutral-600">Loading visits…</p>
        )
      ) : visits.length === 0 && byWindow.length === 0 ? (
        <EmptyState icon={<CalendarDays className="h-6 w-6" />}>
          No pickup times this day.
        </EmptyState>
      ) : (
        <div className="space-y-5" data-testid="visit-windows">
          {byWindow.map(({ window: w, visits: list }) => (
            <div key={w.id} className="space-y-2" data-testid="visit-window">
              <h4 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-neutral-700">
                <span className="uppercase tracking-wide">{w.label}</span>
                <span className="font-normal text-neutral-600">{windowLoadWords(w)}</span>
                {w.reason === "full" ? <Badge tone="danger">Full</Badge> : null}
              </h4>
              {list.length ? (
                <VisitList visits={list} onOpen={onOpen} />
              ) : (
                <p className="text-sm text-neutral-600">No visits booked.</p>
              )}
            </div>
          ))}
          {others.length ? (
            <div className="space-y-2">
              <h4 className="text-sm font-semibold uppercase tracking-wide text-neutral-700">
                Other times
              </h4>
              <VisitList visits={others} onOpen={onOpen} />
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

function VisitList({
  visits,
  onOpen,
}: {
  visits: PickupDeskPickup[];
  onOpen: (pickup: PickupDeskPickup) => void;
}) {
  return (
    <ul className="divide-y divide-neutral-200 overflow-hidden rounded-lg border border-neutral-200 bg-white">
      {visits.map((v) => {
        const status = STATUS[v.status] ?? { label: v.status, tone: "neutral" as const };
        return (
          <ListRow
            key={v.id}
            data-testid="visit-row"
            onOpen={() => onOpen(v)}
            openLabel={`Open ${v.confirmation_code}, ${v.item_title}`}
            title={
              <span className="tabular-nums">
                {v.confirmation_code} · {v.item_title}
                {v.selected_size ? ` · ${v.selected_size}` : ""}
              </span>
            }
            badges={
              <>
                <Badge tone={status.tone}>{status.label}</Badge>
                {/* A missed visit later collected says Collected, not Missed. */}
                {v.status === "pending_pickup" && v.visit_missed_at ? (
                  <Badge tone="danger">Missed</Badge>
                ) : null}
              </>
            }
            meta={
              <span className="tabular-nums">
                {v.member_reference} · {v.pickup_window_label}
              </span>
            }
          />
        );
      })}
    </ul>
  );
}
