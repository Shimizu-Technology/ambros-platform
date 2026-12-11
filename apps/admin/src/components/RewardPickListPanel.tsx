import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Check, CheckCircle2, Printer, RefreshCw, Truck, Undo2 } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { guamDatePlus } from "../lib/guamDate";
import { WAREHOUSE, guamDay, guamShortDate, guamTime, photoSrc } from "../lib/rewardPickups";
import type { AdminPickListLine, AdminPickListResponse, AdminPickListStore } from "../types/admin";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  InlineStatus,
  ListThumb,
  Select,
  TextInput,
  Toggle,
} from "../ui";

/**
 * "To send to stores" (slice R5): the warehouse's pick list. Waiting pickups for a day (or a few
 * days), grouped by store, then item and size, so the truck to each store carries the right
 * things. Printable. The Rewards team ticks each line "Sent to store" when it goes on the truck;
 * the pickup desk then shows "Sent from Harmon <date>". Members never see this.
 *
 * Reprinting is safe: "Still to send only" (on by default) leaves out what already went, each line
 * leads with the count still to send, sent lines carry a filled check, and the printed sheet is
 * stamped with the time it was printed.
 */

/** The most pickups one "Sent" request may carry (the API's limit); larger sets go in batches. */
const MARK_BATCH = 500;
/** The longest range one list covers (the API's limit). */
const MAX_DAYS = 31;

function message(err: unknown, fallback: string) {
  return err instanceof AdminApiError ? err.message : fallback;
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

function rangeWords(from: string, to: string) {
  return from === to ? guamDay(from) : `${guamDay(from)} to ${guamDay(to)}`;
}

/** YYYY-MM-DD plus `days`, as a plain calendar date. */
function dayPlus(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** What one line says first: how many still have to go on the truck. */
function lineHeadline(line: AdminPickListLine): { count: string; detail: string | null } {
  if (line.waiting_count === 0) return { count: `All ${line.count} sent`, detail: null };
  if (line.sent_count === 0) return { count: `${line.count} to send`, detail: null };
  return {
    count: `${line.waiting_count} still to send`,
    detail: `${line.count} total, ${line.sent_count} sent`,
  };
}

/** Keeps the lines with something still to send (and the stores that have any). */
function stillToSend(stores: AdminPickListStore[]): AdminPickListStore[] {
  return stores
    .map((store) => ({ ...store, lines: store.lines.filter((line) => line.waiting_count > 0) }))
    .filter((store) => store.lines.length > 0);
}

export function RewardPickListPanel({ api }: { api: AdminApiClient }) {
  const [from, setFrom] = useState(() => guamDatePlus(1));
  const [to, setTo] = useState(() => guamDatePlus(1));
  const [storeId, setStoreId] = useState<number | null>(null);
  const [onlyToSend, setOnlyToSend] = useState(true);
  const [printedAt, setPrintedAt] = useState<string | null>(null);
  const [data, setData] = useState<AdminPickListResponse | null>(null);
  // The store choices from the last good answer: a failed reload never empties the Store menu.
  const [storeChoices, setStoreChoices] = useState<AdminPickListResponse["store_choices"]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const id = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getPickList({ from, to: to || from, storeId });
      if (id === latest.current) {
        setData(res);
        setStoreChoices(res.store_choices);
      }
    } catch (err) {
      if (id === latest.current) {
        setData(null);
        setError(message(err, "We couldn't load the pick list."));
      }
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }, [api, from, to, storeId]);

  useEffect(() => {
    void load();
  }, [load]);
  // The newest load (current dates and store), for a save that finishes after they changed.
  const latestLoad = useRef(load);
  latestLoad.current = load;

  // The sheet is stamped with the time it was printed, also when printing from the browser menu.
  useEffect(() => {
    const stamp = () => flushSync(() => setPrintedAt(new Date().toISOString()));
    window.addEventListener("beforeprint", stamp);
    return () => window.removeEventListener("beforeprint", stamp);
  }, []);

  function print() {
    flushSync(() => setPrintedAt(new Date().toISOString()));
    window.print();
  }

  async function mark(store: AdminPickListStore, ids: number[], sent: boolean, key: string) {
    if (ids.length === 0) return;
    setBusyKey(key);
    setRowError(null);
    setNotice(null);
    let changed = 0;
    try {
      // Big stores go in batches the API accepts; each batch counts on its own.
      for (let start = 0; start < ids.length; start += MARK_BATCH) {
        const res = await api.markPickListSent(
          store.store.id,
          ids.slice(start, start + MARK_BATCH),
          sent,
        );
        changed += res.changed;
      }
      setNotice(
        sent
          ? `Marked ${plural(changed, "pickup", "pickups")} as sent to ${store.store.name}.`
          : `${plural(changed, "pickup", "pickups")} at ${store.store.name} marked not sent yet.`,
      );
    } catch (err) {
      setRowError(
        changed > 0
          ? `${plural(changed, "pickup was", "pickups were")} saved, then: ${message(err, "something went wrong. Try again.")}`
          : message(err, "We couldn't save that. Try again."),
      );
    } finally {
      await latestLoad.current();
      setBusyKey(null);
    }
  }

  /** A new start day: a single day stays a single day; a range keeps its end unless it would be before the start. */
  function changeFrom(next: string) {
    if (!next) return;
    const single = from === to;
    setFrom(next);
    if (single || to < next) setTo(next);
    else if (to > dayPlus(next, MAX_DAYS - 1)) setTo(dayPlus(next, MAX_DAYS - 1));
  }

  const canMark = data?.can_mark_sent === true;
  const allStores = data?.stores ?? [];
  const stores = onlyToSend ? stillToSend(allStores) : allStores;

  function lineRow(store: AdminPickListStore, line: AdminPickListLine, index: number) {
    const key = `${store.store.id}-${index}`;
    const allSent = line.waiting_count === 0;
    const headline = lineHeadline(line);
    const name = `${line.item.title}${line.size ? ` size ${line.size}` : ""}`;
    return (
      <li
        key={key}
        className="pick-list-line @container px-4 py-3"
        data-testid="pick-list-line"
        data-sent={allSent ? "true" : "false"}
      >
        <div className="flex flex-col gap-3 @lg:flex-row @lg:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {/* The tick box the warehouse fills in on paper; already sent lines come pre-ticked. */}
            <span
              aria-hidden="true"
              data-testid="pick-list-check"
              className="pick-list-checkbox hidden h-6 w-6 shrink-0 items-center justify-center rounded border-2 border-neutral-900 bg-white text-neutral-950"
            >
              {/* Dark ink on white: printers leave out background colours by default. */}
              {allSent ? <Check className="h-4 w-4 text-neutral-950" strokeWidth={3} /> : null}
            </span>
            <ListThumb
              src={photoSrc(line.item.image, data?.platform_mode)}
              emptyLabel="No photo"
              loading="eager"
            />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-[15px] font-semibold text-neutral-950">
                <span className="tabular-nums" data-testid="pick-list-line-count">
                  {headline.count}
                </span>{" "}
                · {line.item.title}
                {line.size ? ` · Size ${line.size}` : ""}
              </p>
              {headline.detail ? (
                <p className="text-sm font-medium text-neutral-800 tabular-nums">
                  {headline.detail}
                </p>
              ) : null}
              <p className="text-sm text-neutral-600">
                For {line.pickup_dates.map((d) => guamDay(d)).join(", ")}
              </p>
              <div className="flex flex-wrap gap-1.5" data-testid="pick-list-line-status">
                {allSent ? (
                  <Badge tone="success">
                    Sent {line.last_sent_at ? guamShortDate(line.last_sent_at) : ""}
                  </Badge>
                ) : line.sent_count > 0 ? (
                  <Badge tone="warning">Partly sent</Badge>
                ) : (
                  <Badge>Not sent yet</Badge>
                )}
              </div>
            </div>
          </div>
          {canMark ? (
            <div className="flex flex-wrap gap-2 print:hidden">
              {line.waiting_count > 0 ? (
                <Button
                  icon={<Truck className="h-4 w-4" />}
                  loading={busyKey === key}
                  loadingLabel="Saving…"
                  disabled={busyKey !== null}
                  onClick={() => void mark(store, line.waiting_ids, true, key)}
                  aria-label={`Mark ${name} sent to ${store.store.name}`}
                >
                  Mark sent
                </Button>
              ) : null}
              {line.sent_ids.length > 0 ? (
                <Button
                  variant="quiet"
                  icon={<Undo2 className="h-4 w-4" />}
                  loading={busyKey === `${key}-undo`}
                  loadingLabel="Saving…"
                  disabled={busyKey !== null}
                  onClick={() => void mark(store, line.sent_ids, false, `${key}-undo`)}
                  aria-label={`Undo sent for ${name} at ${store.store.name}`}
                >
                  Undo
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </li>
    );
  }

  return (
    <div className="space-y-4" data-testid="pick-list-panel">
      <div className="space-y-4 print:hidden">
        <p className="max-w-3xl text-[15px] text-neutral-700" data-testid="pick-list-intro">
          {data && !data.can_mark_sent
            ? `What ${WAREHOUSE} is sending to your store for the pickups members booked. A line shows "Sent" once it's on the truck. Members never see this.`
            : `What to send from ${WAREHOUSE} to each store for the pickups members booked. Print it for the warehouse, and mark each line sent when it goes on the truck. The store counter then sees it's on the way. Members never see this.`}
        </p>
        <div
          className="grid gap-3 rounded-xl border border-hairline bg-white p-4 sm:grid-cols-2 lg:grid-cols-4"
          data-testid="pick-list-controls"
        >
          <Field label="Pickup day">
            <TextInput type="date" value={from} onChange={(e) => changeFrom(e.target.value)} />
          </Field>
          <Field label="Through" help={`Up to ${MAX_DAYS} days.`}>
            <TextInput
              type="date"
              value={to}
              min={from}
              max={dayPlus(from, MAX_DAYS - 1)}
              onChange={(e) => setTo(e.target.value || from)}
            />
          </Field>
          {storeChoices.length === 1 ? (
            <div className="space-y-1.5">
              <p className="text-sm font-semibold text-neutral-800">Store</p>
              <p
                className="flex min-h-11 items-center text-[15px] text-neutral-950"
                data-testid="pick-list-store-fixed"
              >
                {storeChoices[0]!.name}
              </p>
            </div>
          ) : (
            <Field label="Store">
              <Select
                value={storeId ?? ""}
                onChange={(e) => setStoreId(e.target.value ? Number(e.target.value) : null)}
              >
                {storeChoices.length > 1 || storeId === null ? (
                  <option value="">All stores</option>
                ) : null}
                {storeChoices.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <Button
              onClick={() => {
                setFrom(guamDatePlus(0));
                setTo(guamDatePlus(0));
              }}
            >
              Today
            </Button>
            <Button
              onClick={() => {
                setFrom(guamDatePlus(1));
                setTo(guamDatePlus(1));
              }}
            >
              Tomorrow
            </Button>
            <Button
              onClick={() => {
                setFrom(guamDatePlus(1));
                setTo(guamDatePlus(7));
              }}
            >
              Next 7 days
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-neutral-700" aria-live="polite">
            {data ? `Pickups for ${rangeWords(data.from, data.to)}` : ""}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-2">
              <span id="pick-list-only-label" className="text-sm font-semibold text-neutral-800">
                Still to send only
              </span>
              <Toggle
                labelledBy="pick-list-only-label"
                checked={onlyToSend}
                onChange={setOnlyToSend}
              />
            </span>
            <Button icon={<RefreshCw className="h-4 w-4" />} onClick={() => void load()}>
              Refresh
            </Button>
            <Button
              variant="primary"
              icon={<Printer className="h-4 w-4" />}
              disabled={!data || stores.length === 0}
              onClick={print}
            >
              Print
            </Button>
          </div>
        </div>
        {notice ? <InlineStatus tone="success">{notice}</InlineStatus> : null}
        {rowError ? <InlineStatus tone="error">{rowError}</InlineStatus> : null}
        {error ? (
          <InlineStatus
            tone="error"
            action={<Button onClick={() => void load()}>Try again</Button>}
          >
            {error}
          </InlineStatus>
        ) : null}
      </div>

      <div className="pick-list-print space-y-4" data-testid="pick-list-sheet">
        {data ? (
          <div className="pick-list-print-header hidden space-y-1">
            <h2 className="text-xl font-bold text-neutral-950">
              To send from {WAREHOUSE}: pickups for {rangeWords(data.from, data.to)}
            </h2>
            <p className="text-sm text-neutral-800" data-testid="pick-list-printed">
              Printed {guamTime(printedAt ?? new Date().toISOString())}
              {onlyToSend ? " · Still to send only" : " · Every line, sent ones ticked"}
            </p>
          </div>
        ) : null}
        {loading && !data ? (
          <p className="p-8 text-center text-sm text-neutral-600">Loading the pick list…</p>
        ) : data && stores.length === 0 ? (
          <div className="rounded-xl border border-hairline bg-white">
            <EmptyState icon={<CheckCircle2 className="h-6 w-6" />}>
              {allStores.length > 0
                ? `Everything for ${rangeWords(data.from, data.to)} has been sent.`
                : `Nothing to send for ${rangeWords(data.from, data.to)}. No waiting pickups.`}
            </EmptyState>
          </div>
        ) : (
          stores.map((store) => {
            const toSend = store.lines.reduce((sum, line) => sum + line.waiting_count, 0);
            const allWaiting = store.lines.flatMap((line) => line.waiting_ids);
            return (
              <section
                key={store.store.id}
                aria-label={store.store.name}
                className="pick-list-store overflow-hidden rounded-xl border border-hairline bg-white"
                data-testid="pick-list-store"
              >
                <div className="pick-list-store-header flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-4 py-3">
                  <div className="min-w-0">
                    <h3 className="text-lg font-semibold text-neutral-950">
                      {store.store.name}
                      {store.store.village ? (
                        <span className="font-normal text-neutral-600">
                          {" "}
                          · {store.store.village}
                        </span>
                      ) : null}
                    </h3>
                    <p className="text-sm text-neutral-700" data-testid="pick-list-store-summary">
                      {toSend === 0 ? "All sent" : `${toSend} still to send`} ·{" "}
                      {plural(store.total, "item", "items")} in all
                    </p>
                  </div>
                  {canMark && allWaiting.length > 0 ? (
                    <Button
                      className="print:hidden"
                      icon={<Truck className="h-4 w-4" />}
                      loading={busyKey === `store-${store.store.id}`}
                      loadingLabel="Saving…"
                      disabled={busyKey !== null}
                      onClick={() => void mark(store, allWaiting, true, `store-${store.store.id}`)}
                    >
                      Mark all sent to {store.store.name}
                    </Button>
                  ) : null}
                </div>
                <ul className="divide-y divide-neutral-200">
                  {store.lines.map((line, index) => lineRow(store, line, index))}
                </ul>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
