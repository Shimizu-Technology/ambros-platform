import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Printer, RefreshCw, Truck, Undo2 } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { guamDatePlus } from "../lib/guamDate";
import { WAREHOUSE, guamDay, guamShortDate, photoSrc } from "../lib/rewardPickups";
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
} from "../ui";

/**
 * "To send to stores" (slice R5): the warehouse's pick list. Waiting pickups for a day (or a few
 * days), grouped by store, then item and size, so the truck to each store carries the right
 * things. Printable. The Rewards team ticks each line "Sent to store" when it goes on the truck;
 * the pickup desk then shows "Sent from Harmon <date>". Members never see this.
 */
function message(err: unknown, fallback: string) {
  return err instanceof AdminApiError ? err.message : fallback;
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

function rangeWords(from: string, to: string) {
  return from === to ? guamDay(from) : `${guamDay(from)} to ${guamDay(to)}`;
}

export function RewardPickListPanel({ api }: { api: AdminApiClient }) {
  const [from, setFrom] = useState(() => guamDatePlus(1));
  const [to, setTo] = useState(() => guamDatePlus(1));
  const [storeId, setStoreId] = useState<number | null>(null);
  const [data, setData] = useState<AdminPickListResponse | null>(null);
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
      if (id === latest.current) setData(res);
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

  async function mark(store: AdminPickListStore, ids: number[], sent: boolean, key: string) {
    if (ids.length === 0) return;
    setBusyKey(key);
    setRowError(null);
    setNotice(null);
    try {
      const res = await api.markPickListSent(store.store.id, ids, sent);
      setNotice(
        sent
          ? `Marked ${plural(res.changed, "pickup", "pickups")} as sent to ${store.store.name}.`
          : `${plural(res.changed, "pickup", "pickups")} at ${store.store.name} marked not sent yet.`,
      );
      await load();
    } catch (err) {
      setRowError(message(err, "We couldn't save that. Try again."));
    } finally {
      setBusyKey(null);
    }
  }

  const canMark = data?.can_mark_sent === true;
  const stores = data?.stores ?? [];

  function lineRow(store: AdminPickListStore, line: AdminPickListLine, index: number) {
    const key = `${store.store.id}-${index}`;
    const allSent = line.waiting_count === 0;
    return (
      <li
        key={key}
        className="@container px-4 py-3 print:break-inside-avoid print:px-0 print:py-2"
        data-testid="pick-list-line"
        data-sent={allSent ? "true" : "false"}
      >
        <div className="flex flex-col gap-3 @lg:flex-row @lg:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span
              aria-hidden="true"
              className="hidden h-6 w-6 shrink-0 rounded border-2 border-neutral-700 print:inline-block"
            />
            <ListThumb src={photoSrc(line.item.image, data?.platform_mode)} emptyLabel="No photo" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-[15px] font-semibold text-neutral-950">
                <span className="tabular-nums">{line.count} ×</span> {line.item.title}
                {line.size ? ` · Size ${line.size}` : ""}
              </p>
              <p className="text-sm text-neutral-600">
                For {line.pickup_dates.map((d) => guamDay(d)).join(", ")}
              </p>
              <div className="flex flex-wrap gap-1.5" data-testid="pick-list-line-status">
                {allSent ? (
                  <Badge tone="success">
                    Sent {line.last_sent_at ? guamShortDate(line.last_sent_at) : ""}
                  </Badge>
                ) : line.sent_count > 0 ? (
                  <Badge tone="warning">
                    {line.sent_count} sent · {line.waiting_count} still to send
                  </Badge>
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
                  aria-label={`Mark ${line.item.title}${line.size ? ` size ${line.size}` : ""} sent to ${store.store.name}`}
                >
                  Mark sent
                </Button>
              ) : null}
              {line.sent_ids.length > 0 ? (
                <Button
                  variant="quiet"
                  icon={<Undo2 className="h-4 w-4" />}
                  disabled={busyKey !== null}
                  onClick={() => void mark(store, line.sent_ids, false, `${key}-undo`)}
                  aria-label={`Undo sent for ${line.item.title}${line.size ? ` size ${line.size}` : ""} at ${store.store.name}`}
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
        <p className="max-w-3xl text-[15px] text-neutral-700">
          What to send from {WAREHOUSE} to each store for the pickups members booked. Print it for
          the warehouse, and mark each line sent when it goes on the truck. The store counter then
          sees it’s on the way. Members never see this.
        </p>
        <div
          className="grid gap-3 rounded-xl border border-hairline bg-white p-4 sm:grid-cols-2 lg:grid-cols-4"
          data-testid="pick-list-controls"
        >
          <Field label="Pickup day">
            <TextInput
              type="date"
              value={from}
              onChange={(e) => {
                const next = e.target.value;
                if (!next) return;
                setFrom(next);
                if (!to || to < next) setTo(next);
              }}
            />
          </Field>
          <Field label="Through">
            <TextInput
              type="date"
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value || from)}
            />
          </Field>
          <Field label="Store">
            <Select
              value={storeId ?? ""}
              onChange={(e) => setStoreId(e.target.value ? Number(e.target.value) : null)}
            >
              {(data?.store_choices.length ?? 0) > 1 || storeId === null ? (
                <option value="">All stores</option>
              ) : null}
              {(data?.store_choices ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex flex-wrap items-end gap-2">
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
          <div className="flex flex-wrap gap-2">
            <Button icon={<RefreshCw className="h-4 w-4" />} onClick={() => void load()}>
              Refresh
            </Button>
            <Button
              variant="primary"
              icon={<Printer className="h-4 w-4" />}
              disabled={!data || stores.length === 0}
              onClick={() => window.print()}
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
          <h2 className="hidden text-xl font-bold text-neutral-950 print:block">
            To send from {WAREHOUSE}: pickups for {rangeWords(data.from, data.to)}
          </h2>
        ) : null}
        {loading && !data ? (
          <p className="p-8 text-center text-sm text-neutral-600">Loading the pick list…</p>
        ) : data && stores.length === 0 ? (
          <div className="rounded-xl border border-hairline bg-white">
            <EmptyState icon={<CheckCircle2 className="h-6 w-6" />}>
              Nothing to send for {rangeWords(data.from, data.to)}. No waiting pickups.
            </EmptyState>
          </div>
        ) : (
          stores.map((store) => {
            const toSend = store.total - store.sent;
            const allWaiting = store.lines.flatMap((line) => line.waiting_ids);
            return (
              <section
                key={store.store.id}
                aria-label={store.store.name}
                className="overflow-hidden rounded-xl border border-hairline bg-white print:break-inside-avoid-page print:rounded-none print:border-0 print:border-t-2 print:border-neutral-900"
                data-testid="pick-list-store"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-4 py-3 print:px-0">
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
                      {plural(store.total, "item", "items")} ·{" "}
                      {toSend === 0 ? "all sent" : `${toSend} still to send`}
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
