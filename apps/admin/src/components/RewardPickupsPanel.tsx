import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Ban, Download, PackageSearch, RefreshCw, Search } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import {
  STATUS_CHIPS,
  guamDay,
  guamTime,
  isMemberCode,
  photoSrc,
  statusChip,
  tidyMemberCode,
} from "../lib/rewardPickups";
import type {
  AdminRewardRedemption,
  AdminRewardRedemptionFilters,
  AdminRewardRedemptionsResponse,
} from "../types/admin";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  InlineStatus,
  ListThumb,
  Select,
  TextInput,
} from "../ui";

/**
 * Who got what (slice R5, `current.redemptions`). Every pickup and drawing entry, newest first,
 * filtered by status, item, store, booked dates, pickup code or an exact member code, a page at a
 * time. Members show by a masked code only, never a phone or email; the download is the same
 * filtered list, masked the same way, and each download is written to the activity log.
 */
export interface PickupFilters {
  status: string;
  itemId: number | null;
  storeId: number | null;
  from: string;
  to: string;
  code: string;
  member: string;
}

const EMPTY_FILTERS: PickupFilters = {
  status: "pending_pickup",
  itemId: null,
  storeId: null,
  from: "",
  to: "",
  code: "",
  member: "",
};

function toApiFilters(filters: PickupFilters): AdminRewardRedemptionFilters {
  return {
    status: filters.status || undefined,
    item_id: filters.itemId,
    store_id: filters.storeId,
    from: filters.from || undefined,
    to: filters.to || undefined,
    q: filters.code || undefined,
    member: filters.member || undefined,
  };
}

function message(err: unknown, fallback: string) {
  return err instanceof AdminApiError ? err.message : fallback;
}

/** The times that matter for one row, in Guam time. */
function timeline(r: AdminRewardRedemption): string[] {
  const out = [`Booked ${guamTime(r.created_at)}`];
  if (r.collected_at) out.push(`Picked up ${guamTime(r.collected_at)}`);
  if (r.no_show_at) out.push(`No-show ${guamTime(r.no_show_at)}`);
  if (r.cancelled_at)
    out.push(
      `Cancelled ${guamTime(r.cancelled_at)}${r.cancel_source === "consumer" ? " by the member" : ""}`,
    );
  if (r.expired_at) out.push(`Expired ${guamTime(r.expired_at)}`);
  if (r.status === "pending_pickup")
    out.push(
      r.dispatched_at ? `Sent to store ${guamTime(r.dispatched_at)}` : "Not sent to the store yet",
    );
  return out;
}

function downloadBlob(blob: Blob, filename: string) {
  if (typeof URL.createObjectURL !== "function") return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function RewardPickupsPanel({
  api,
  canManage,
  initialFilters,
}: {
  api: AdminApiClient;
  canManage: boolean;
  /** Opened from an item's counts: start filtered to that item. */
  initialFilters?: Partial<PickupFilters>;
}) {
  const [filters, setFilters] = useState<PickupFilters>({ ...EMPTY_FILTERS, ...initialFilters });
  const [codeInput, setCodeInput] = useState(filters.code);
  const [memberInput, setMemberInput] = useState(filters.member);
  const [memberError, setMemberError] = useState<string | null>(null);
  // Each answer carries the filter it was loaded for: rows (and their Cancel) show only under that
  // same filter, never under one whose own request is still loading or failed.
  const [loaded, setLoaded] = useState<(AdminRewardRedemptionsResponse & { key: string }) | null>(
    null,
  );
  const filterKey = JSON.stringify(filters);
  const data = loaded && loaded.key === filterKey ? loaded : null;
  // The filter showing now, for a cancel that finishes after the filter changed.
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const [choices, setChoices] = useState<
    Pick<AdminRewardRedemptionsResponse, "filter_items" | "filter_stores">
  >({});
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  // A failed "Show more" is shown next to that button, not above the list.
  const [moreError, setMoreError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [confirm, setConfirm] = useState<AdminRewardRedemption | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  // Only the newest request's answer is shown: a slow answer for an old filter is dropped.
  const latest = useRef(0);

  const load = useCallback(
    async (next: PickupFilters) => {
      const id = ++latest.current;
      setLoading(true);
      setError(null);
      setRowError(null);
      setMoreError(null);
      try {
        const res = await api.listRewardRedemptions(toApiFilters(next));
        if (id !== latest.current) return;
        setLoaded({ ...res, key: JSON.stringify(next) });
        if (res.filter_items || res.filter_stores)
          setChoices({ filter_items: res.filter_items, filter_stores: res.filter_stores });
      } catch (err) {
        // Rows already loaded stay only if they are for this same filter (the key check above).
        if (id === latest.current) setError(message(err, "We couldn't load the pickups."));
      } finally {
        if (id === latest.current) setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    void load(filters);
  }, [load, filters]);

  async function loadMore() {
    // Never while the first page is reloading: its cursor would belong to the old answer.
    if (!data?.next_cursor || loadingMore || loading) return;
    const id = latest.current;
    setMoreError(null);
    setLoadingMore(true);
    try {
      const res = await api.listRewardRedemptions({
        ...toApiFilters(filters),
        cursor: data.next_cursor,
      });
      if (id !== latest.current) return;
      setLoaded((prev) =>
        prev
          ? {
              ...prev,
              reward_redemptions: [...prev.reward_redemptions, ...res.reward_redemptions],
              next_cursor: res.next_cursor,
            }
          : prev,
      );
    } catch (err) {
      if (id !== latest.current) return;
      setMoreError(message(err, "We couldn't load more pickups."));
      // A refused page link (out of date, or from a changed search) can't work again: drop it so
      // "Show more" isn't offered with it, and offer the first page instead.
      if (err instanceof AdminApiError && err.status === 422)
        setLoaded((prev) => (prev ? { ...prev, next_cursor: null } : prev));
    } finally {
      setLoadingMore(false);
    }
  }

  function change(patch: Partial<PickupFilters>) {
    setNotice(null);
    setRowError(null);
    setFilters((prev) => ({ ...prev, ...patch }));
  }

  function findCodes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const member = tidyMemberCode(memberInput);
    if (member && !isMemberCode(member)) {
      setMemberError("Type the whole member code, like CGR-AB12CD34EF.");
      return;
    }
    setMemberError(null);
    setMemberInput(member);
    change({ code: codeInput.trim().toUpperCase(), member });
  }

  function clearAll() {
    setCodeInput("");
    setMemberInput("");
    setMemberError(null);
    change({ ...EMPTY_FILTERS, status: "" });
  }

  async function download() {
    setExporting(true);
    setRowError(null);
    setNotice(null);
    try {
      const file = await api.exportRewardRedemptions(toApiFilters(filters));
      downloadBlob(file.blob, file.filename);
      setNotice("The spreadsheet is downloading. Members show by code only.");
    } catch (err) {
      setRowError(message(err, "We couldn't make the spreadsheet. Try again."));
    } finally {
      setExporting(false);
    }
  }

  async function cancel(redemption: AdminRewardRedemption) {
    setBusyId(redemption.id);
    setRowError(null);
    try {
      const res = await api.cancelRewardRedemption(redemption.id);
      setConfirm(null);
      setNotice(
        redemption.prize
          ? "Prize pickup cancelled. The winner can book another time until their claim date."
          : "Pickup cancelled. The member got their points back.",
      );
      // Show the refund at once, even if the reload below fails: the row is no longer waiting.
      const updated = res.reward_redemption;
      setLoaded((prev) =>
        prev
          ? {
              ...prev,
              reward_redemptions: prev.reward_redemptions.flatMap((r) =>
                r.id !== updated.id
                  ? [r]
                  : !filtersRef.current.status || filtersRef.current.status === updated.status
                    ? [updated]
                    : [],
              ),
            }
          : prev,
      );
      await load(filtersRef.current);
    } catch (err) {
      setConfirm(null);
      setRowError(message(err, "We couldn't cancel the pickup."));
    } finally {
      setBusyId(null);
    }
  }

  const manage = canManage && data?.can_manage !== false;
  const counts = data?.status_counts ?? {};
  const total = Object.values(counts).reduce((sum, n) => sum + (n ?? 0), 0);
  const rows = data?.reward_redemptions ?? [];
  const filtering =
    filters.itemId !== null ||
    filters.storeId !== null ||
    Boolean(filters.from || filters.to || filters.code || filters.member);

  return (
    <div className="space-y-4" data-testid="reward-redemptions-panel">
      <p className="max-w-3xl text-[15px] text-neutral-700">
        Every pickup and prize drawing entry. Members are shown by a code, never their phone or
        email. Cancelling a waiting pickup gives the member’s points back and puts the item back in
        stock. Pickups nobody collects expire 7 days after their pickup time.
      </p>

      <div
        role="group"
        aria-label="Show pickups by status"
        data-scroll-row="true"
        className="-mx-1 flex snap-x flex-nowrap gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        data-testid="pickup-status-chips"
      >
        {[{ value: "", label: "All", tone: "neutral" as const }, ...STATUS_CHIPS].map((chip) => {
          const selected = filters.status === chip.value;
          const count = chip.value ? (counts[chip.value as keyof typeof counts] ?? 0) : total;
          return (
            <Button
              key={chip.value || "all"}
              variant={selected ? "primary" : "secondary"}
              aria-pressed={selected}
              className="snap-start"
              onClick={() => change({ status: chip.value })}
            >
              {chip.label}{" "}
              <span className="text-sm font-medium tabular-nums opacity-80">
                {data ? count : "…"}
              </span>
            </Button>
          );
        })}
      </div>

      <form
        onSubmit={findCodes}
        role="search"
        aria-label="Find pickups"
        className="grid gap-3 rounded-xl border border-hairline bg-white p-4 sm:grid-cols-2 lg:grid-cols-3"
        data-testid="pickup-filters"
      >
        <Field label="Item">
          <Select
            value={filters.itemId ?? ""}
            onChange={(e) => change({ itemId: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">All items</option>
            {(choices.filter_items ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
                {item.kind === "raffle" ? " (prize drawing)" : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Store">
          <Select
            value={filters.storeId ?? ""}
            onChange={(e) => change({ storeId: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">All stores</option>
            {(choices.filter_stores ?? []).map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Booked from">
            <TextInput
              type="date"
              value={filters.from}
              max={filters.to || undefined}
              onChange={(e) => change({ from: e.target.value })}
            />
          </Field>
          <Field label="Booked to">
            <TextInput
              type="date"
              value={filters.to}
              min={filters.from || undefined}
              onChange={(e) => change({ to: e.target.value })}
            />
          </Field>
        </div>
        <Field label="Pickup code">
          <TextInput
            placeholder="CG-7K3QXM"
            autoCapitalize="characters"
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value)}
          />
        </Field>
        <Field label="Member code" help="The whole code from the member’s app." error={memberError}>
          <TextInput
            placeholder="CGR-AB12CD34EF"
            autoCapitalize="characters"
            value={memberInput}
            onChange={(e) => setMemberInput(e.target.value)}
          />
        </Field>
        <div className="flex flex-wrap items-end gap-2">
          <Button type="submit" icon={<Search className="h-4 w-4" />}>
            Find
          </Button>
          {filtering || filters.status !== "" ? (
            <Button variant="quiet" onClick={clearAll}>
              Clear filters
            </Button>
          ) : null}
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-neutral-700" aria-live="polite" data-testid="pickup-count">
          {data
            ? `${filters.status ? (counts[filters.status as keyof typeof counts] ?? 0) : total} matching`
            : ""}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button icon={<RefreshCw className="h-4 w-4" />} onClick={() => void load(filters)}>
            Refresh
          </Button>
          <Button
            icon={<Download className="h-4 w-4" />}
            loading={exporting}
            loadingLabel="Preparing…"
            disabled={!data || rows.length === 0}
            onClick={() => void download()}
          >
            Download spreadsheet
          </Button>
        </div>
      </div>

      {notice ? <InlineStatus tone="success">{notice}</InlineStatus> : null}
      {rowError ? <InlineStatus tone="error">{rowError}</InlineStatus> : null}
      {error ? (
        <InlineStatus
          tone="error"
          action={<Button onClick={() => void load(filters)}>Try again</Button>}
        >
          {error}
        </InlineStatus>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-hairline bg-white">
        {loading && !data ? (
          <p className="p-8 text-center text-sm text-neutral-600">Loading pickups…</p>
        ) : rows.length === 0 ? (
          <EmptyState icon={<PackageSearch className="h-6 w-6" />}>
            {data ? "No pickups match. Try fewer filters." : "Nothing to show."}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-neutral-200" aria-busy={loading}>
            {rows.map((r) => {
              const chip = statusChip(r.status);
              return (
                <li
                  key={r.id}
                  className="@container px-4 py-3"
                  data-testid="reward-redemption-row"
                  data-status={r.status}
                >
                  <div className="flex flex-col gap-3 @lg:flex-row @lg:items-center">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <ListThumb
                        src={photoSrc(r.item.image, data?.platform_mode)}
                        emptyLabel="No photo"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-[15px] font-semibold text-neutral-950">
                            {r.item.title}
                            {r.selected_size ? ` · ${r.selected_size}` : ""}
                          </span>
                          <Badge tone={chip.tone}>{chip.label}</Badge>
                        </div>
                        <p className="text-sm text-neutral-700 tabular-nums">
                          <span className="font-semibold">{r.confirmation_code}</span> · Member{" "}
                          {r.member_reference} ·{" "}
                          {r.prize ? "Drawing prize (free)" : `${r.points_spent} pts`}
                        </p>
                        <p className="text-sm text-neutral-600">
                          {r.pickup_store
                            ? `${r.pickup_store.name} · ${guamDay(r.pickup_date)} ${r.pickup_window_label ?? ""}`
                            : `${r.entries} ${r.entries === 1 ? "entry" : "entries"}`}
                        </p>
                        <p className="text-sm text-neutral-600" data-testid="redemption-times">
                          {timeline(r).join(" · ")}
                        </p>
                      </div>
                    </div>
                    {manage && r.status === "pending_pickup" ? (
                      <Button
                        icon={<Ban className="h-4 w-4" />}
                        disabled={busyId !== null}
                        onClick={() => setConfirm(r)}
                        aria-label={`Cancel pickup ${r.confirmation_code}`}
                      >
                        Cancel pickup
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {moreError ? (
        <InlineStatus
          tone="error"
          action={<Button onClick={() => void load(filters)}>Start from the first page</Button>}
        >
          {moreError}
        </InlineStatus>
      ) : null}
      {data?.next_cursor ? (
        <div className="flex justify-center">
          <Button
            loading={loadingMore}
            loadingLabel="Loading…"
            disabled={loading}
            onClick={() => void loadMore()}
            fullWidthOnMobile
          >
            Show more
          </Button>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirm !== null}
        title={`Cancel pickup ${confirm?.confirmation_code ?? ""}?`}
        message={
          confirm?.prize
            ? "This is a drawing prize, so there are no points to give back. The winner can book another time until their claim date."
            : "The member gets their points back and the item goes back in stock. This can't be undone."
        }
        confirmLabel={confirm?.prize ? "Cancel the pickup" : "Cancel and refund"}
        cancelLabel="Keep the pickup"
        busy={busyId !== null}
        busyLabel="Cancelling…"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm) void cancel(confirm);
        }}
      />
    </div>
  );
}
