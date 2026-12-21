import { useCallback, useEffect, useRef, useState } from "react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { dayWords } from "../lib/pickupDesk";
import { windowLoadWords } from "../lib/storeVisits";
import type { PickupDeskPickup } from "../types/admin";
import type { StoreVisitDays, StoreVisitWindow } from "../types/visits";
import { Button, Dialog, Field, InlineStatus, Select } from "../ui";
import { cx } from "../ui/cx";

/**
 * Slice R4: staff book a waiting or missed visit into another day and time at the same store
 * (the member asked at the counter or by phone). Staff may book any time that hasn't ended, even
 * inside the members' same-day cutoff; a full time stays closed. The points stay used, and the
 * change is in the Activity log.
 */

function reasonWords(w: StoreVisitWindow) {
  if (w.reason === "full") return "Full";
  if (w.reason === "ended") return "Over";
  if (w.reason === "too_soon") return "Too soon";
  if (w.reason === "closed") return "Closed";
  return "";
}

function errorText(err: unknown, fallback: string) {
  if (err instanceof AdminApiError) {
    if (err.status === 0) return "No connection. Check the store Wi-Fi and try again.";
    return err.message || fallback;
  }
  return fallback;
}

export function VisitRebookDialog({
  api,
  pickup,
  onClose,
  onRebooked,
}: {
  api: AdminApiClient;
  pickup: PickupDeskPickup | null;
  onClose: () => void;
  onRebooked: (pickup: PickupDeskPickup) => void;
}) {
  const storeId = pickup?.pickup_store?.id ?? null;
  const [date, setDate] = useState<string | null>(null);
  const [data, setData] = useState<StoreVisitDays | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [windowId, setWindowId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(
    async (day: string | null) => {
      if (storeId === null) return;
      const mine = ++seq.current;
      setLoadError(null);
      setData(null);
      try {
        let res = await api.getPickupVisits(storeId, day);
        if (mine !== seq.current) return;
        // With no day asked, the API answers for today. If today can't be booked (closed, not a
        // pickup day, or over), start on the first day that can.
        const first = res.days[0]?.date;
        if (day === null && first && !res.days.some((d) => d.date === res.date)) {
          res = await api.getPickupVisits(storeId, first);
          if (mine !== seq.current) return;
        }
        setData(res);
        setDate(res.date);
      } catch (err) {
        if (mine === seq.current) setLoadError(errorText(err, "Couldn't load the open times."));
      }
    },
    [api, storeId],
  );

  // Opening for a pickup starts on the first open day; closing forgets the choice.
  const pickupId = pickup?.id ?? null;
  useEffect(() => {
    setWindowId(null);
    setSaveError(null);
    setDate(null);
    setData(null);
    if (pickupId !== null) void load(null);
  }, [pickupId, load]);

  if (!pickup) return null;

  const same = (w: StoreVisitWindow) =>
    !pickup.visit_missed_at && date === pickup.pickup_date && w.id === pickup.pickup_window;
  const chosen = data?.windows.find((w) => w.id === windowId) ?? null;
  const canSave = Boolean(chosen && chosen.open && !same(chosen) && !saving);

  async function save() {
    if (!pickup || !date || !windowId || !canSave) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await api.rebookPickup(pickup.id, { pickupDate: date, pickupWindow: windowId });
      onRebooked(res.pickup);
    } catch (err) {
      setSaveError(errorText(err, "That didn't save. Try again."));
      if (err instanceof AdminApiError && (err.status === 409 || err.status === 422)) {
        setWindowId(null);
        void load(date);
      }
    } finally {
      setSaving(false);
    }
  }

  const days = data?.days ?? [];
  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      title={`Rebook ${pickup.confirmation_code}`}
      description={`Now: ${dayWords(pickup.pickup_date)}, ${pickup.pickup_window_label ?? ""} at ${pickup.pickup_store?.name ?? "this store"}${pickup.visit_missed_at ? " (missed)" : ""}.`}
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={saving}
            loadingLabel="Saving…"
            disabled={!canSave}
            onClick={() => void save()}
            data-testid="rebook-save"
          >
            Rebook
          </Button>
        </div>
      }
    >
      <div className="space-y-4" data-testid="rebook-dialog">
        {loadError ? (
          <InlineStatus
            tone="error"
            action={<Button onClick={() => void load(date)}>Try again</Button>}
          >
            {loadError}
          </InlineStatus>
        ) : null}
        {days.length > 0 ? (
          <Field label="Day">
            <Select
              value={date ?? ""}
              onChange={(e) => {
                setWindowId(null);
                setSaveError(null);
                void load(e.target.value);
              }}
            >
              {!days.some((d) => d.date === date) && date ? (
                <option value={date}>{dayWords(date)}</option>
              ) : null}
              {days.map((d) => (
                <option key={d.date} value={d.date}>
                  {dayWords(d.date)}
                  {d.waiting ? ` (${d.waiting} waiting)` : ""}
                </option>
              ))}
            </Select>
          </Field>
        ) : data ? (
          <InlineStatus tone="warning">This store has no open pickup days right now.</InlineStatus>
        ) : null}
        {data ? (
          data.windows.length ? (
            <div role="radiogroup" aria-label="Pickup time" className="grid gap-2">
              {data.windows.map((w) => {
                const disabled = !w.open || same(w);
                return (
                  <label
                    key={w.id}
                    className={cx(
                      "flex min-h-12 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-[15px]",
                      disabled
                        ? "cursor-not-allowed border-neutral-200 bg-neutral-50 text-neutral-500"
                        : "cursor-pointer border-neutral-300 bg-white has-[:checked]:border-ink has-[:checked]:bg-neutral-100",
                    )}
                  >
                    <span className="flex items-center gap-3">
                      <input
                        type="radio"
                        name="rebook-window"
                        className="h-5 w-5"
                        disabled={disabled}
                        checked={windowId === w.id}
                        onChange={() => setWindowId(w.id)}
                      />
                      <span className="font-medium">{w.label}</span>
                    </span>
                    <span className="text-sm">
                      {same(w) ? "Current time" : reasonWords(w) || windowLoadWords(w)}
                    </span>
                  </label>
                );
              })}
            </div>
          ) : (
            <InlineStatus tone="info">
              {data.closed ? "The store is closed that day." : "No pickup times that day."}
            </InlineStatus>
          )
        ) : loadError ? null : (
          <p className="text-[15px] text-neutral-600">Loading open times…</p>
        )}
        {saveError ? <InlineStatus tone="error">{saveError}</InlineStatus> : null}
      </div>
    </Dialog>
  );
}
