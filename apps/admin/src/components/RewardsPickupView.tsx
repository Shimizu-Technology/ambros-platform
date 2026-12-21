import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ImageOff,
  RefreshCw,
  Search,
  Truck,
  Undo2,
  UserX,
} from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  PickupDeskLookup,
  PickupDeskPickup,
  PickupDeskResponse,
  PickupDeskStore,
} from "../types/admin";
import {
  Badge,
  Button,
  Card,
  ListThumb,
  ConfirmDialog,
  EmptyState,
  Field,
  InlineStatus,
  ListRow,
  OptionList,
  Select,
  TextInput,
} from "../ui";
import { cx } from "../ui/cx";
import { ScreenHeader } from "./ScreenHeader";
import { classifySearch, closedSentence, dayWords, shortDay } from "../lib/pickupDesk";
import { WAREHOUSE, photoSrc, sentBadgeText } from "../lib/rewardPickups";
import { RewardPickListPanel } from "./RewardPickListPanel";
import { VisitRebookDialog } from "./VisitRebookDialog";
import { VisitSchedulePanel } from "./VisitSchedulePanel";

/**
 * Slice R5: whether the warehouse has sent this pickup to the store. Shown on waiting pickups only;
 * members never see it.
 */
function SentBadge({ pickup }: { pickup: PickupDeskPickup }) {
  if (pickup.status !== "pending_pickup") return null;
  return (
    <span data-testid="pickup-sent-badge" data-sent={pickup.dispatched_at ? "true" : "false"}>
      <Badge tone={pickup.dispatched_at ? "success" : "warning"}>
        {sentBadgeText(pickup.dispatched_at)}
      </Badge>
    </span>
  );
}

/**
 * The item's photo on the desk card, big enough to match the item on the shelf. Its box has a fixed
 * size (smaller on phones), so the card never moves while the picture loads or fails.
 */
function DeskPhoto({ pickup, platformMode }: { pickup: PickupDeskPickup; platformMode?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const src = photoSrc(pickup.item_image, platformMode);
  const shown = src && src !== failed ? src : null;
  return (
    <span
      className="flex aspect-square h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-neutral-200 bg-[#f2ece2] sm:h-24 sm:w-24"
      data-testid="pickup-photo"
      data-empty={shown ? undefined : "true"}
    >
      {shown ? (
        <img
          src={shown}
          alt={pickup.item_image?.alt ?? pickup.item_title}
          width={96}
          height={96}
          className="h-full w-full object-contain"
          onError={() => setFailed(shown)}
        />
      ) : (
        <>
          <ImageOff className="h-6 w-6 text-neutral-400" aria-hidden="true" />
          <span className="sr-only">No photo of this item</span>
        </>
      )}
    </span>
  );
}

/**
 * Rewards pickup (p2.07): the store counter, on a phone or tablet. Staff find a pickup by its code,
 * the member's phone number (typed, never shown) or member reference, tick the 21+ ID check, and
 * mark it collected. A pickup nobody came for is marked no-show, which gives the points back (the
 * default, as it has always worked). Slice R4: under the optional "hold" rule a missed visit keeps
 * its points instead: the card says Missed, and staff rebook it (another day and time) or return
 * the points (a prize: close it as a no-show). Visits by day
 * lists one store's visits on one day, time by time.
 *
 * Every action sends a key that stays the same until the server answers, so a retry on weak store
 * Wi-Fi (or a double tap) never acts twice.
 */
interface RewardsPickupViewProps {
  api: AdminApiClient;
  /** How often "Today at my store" refreshes, in ms. */
  refreshMs?: number;
}

const STORE_KEY = "ambros.pickupDesk.store";
const BIG = "min-h-14 text-base";
/** The longest a background refresh (timer or page coming back) waits after the last load. */
const MAX_REFRESH_GAP_MS = 10_000;

function readSavedStore(): number | null {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    const id = raw ? Number(raw) : NaN;
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

function saveStore(id: number) {
  try {
    window.localStorage.setItem(STORE_KEY, String(id));
  } catch {
    // Private windows can refuse storage; the picker still works for this visit.
  }
}

/**
 * The newer of two answers about one pickup. A closed pickup never reopens, so an answer that
 * still says "waiting" (a list or lookup that started before the hand-over) never replaces one
 * that says how it ended.
 */
function newer(current: PickupDeskPickup, incoming: PickupDeskPickup) {
  return current.status !== "pending_pickup" && incoming.status === "pending_pickup"
    ? current
    : incoming;
}

function errorText(err: unknown, fallback: string) {
  if (err instanceof AdminApiError) {
    if (err.status === 0) return "No connection. Check the store Wi-Fi and try again.";
    return err.message || fallback;
  }
  return fallback;
}

function newKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `desk-${crypto.randomUUID()}`;
  }
  return `desk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

type DeskAction = "fulfill" | "no_show" | "return_points";

const STATUS_BADGE: Record<
  PickupDeskPickup["status"],
  { label: string; tone: "neutral" | "success" | "warning" | "danger" }
> = {
  pending_pickup: { label: "Waiting", tone: "warning" },
  fulfilled: { label: "Collected", tone: "success" },
  no_show: { label: "No-show", tone: "danger" },
  expired: { label: "Expired", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

interface PickupCardProps {
  pickup: PickupDeskPickup;
  storeId: number | null;
  busy: DeskAction | null;
  error: string | null;
  /** This screen just handed it over ("Collected at …", not "Already collected at …"). */
  own: boolean;
  onFulfill: (pickup: PickupDeskPickup) => void;
  onNoShow: (pickup: PickupDeskPickup) => void;
  /** Slice R4: "hold" keeps a missed visit's points; staff rebook it or return them. */
  holdMissed: boolean;
  onRebook: (pickup: PickupDeskPickup) => void;
  onReturnPoints: (pickup: PickupDeskPickup) => void;
  platformMode?: string;
}

function PickupCard({
  pickup,
  storeId,
  busy,
  error,
  own,
  onFulfill,
  onNoShow,
  holdMissed,
  onRebook,
  onReturnPoints,
  platformMode,
}: PickupCardProps) {
  const missed = pickup.status === "pending_pickup" && Boolean(pickup.visit_missed_at);
  const [idChecked, setIdChecked] = useState(false);
  const closed = closedSentence(pickup, { own });
  const badge = STATUS_BADGE[pickup.status];
  const otherStore = pickup.pickup_store && storeId !== null && pickup.pickup_store.id !== storeId;
  const checkId = `pickup-${pickup.id}-id-check`;
  const hintId = `pickup-${pickup.id}-id-hint`;

  return (
    <Card className="space-y-4 p-4 sm:p-5" data-testid="pickup-card">
      <div className="flex items-start gap-3">
        <DeskPhoto pickup={pickup} platformMode={platformMode} />
        <div className="min-w-0 flex-1">
          <p className="text-2xl font-bold tracking-wide text-neutral-950 tabular-nums">
            {pickup.confirmation_code}
          </p>
          <p className="mt-1 text-lg font-semibold text-neutral-900">
            {pickup.item_title}
            {pickup.selected_size ? (
              <span className="font-normal text-neutral-700"> · Size {pickup.selected_size}</span>
            ) : null}
          </p>
          <div className="mt-1 flex min-h-6 flex-wrap items-center gap-1.5">
            <Badge tone={badge.tone}>{badge.label}</Badge>
            {pickup.prize ? <Badge tone="success">Drawing prize</Badge> : null}
            {missed ? (
              <span data-testid="pickup-missed-badge">
                <Badge tone="danger">Missed</Badge>
              </span>
            ) : null}
            <SentBadge pickup={pickup} />
          </div>
        </div>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[15px]">
        <dt className="text-neutral-600">Member</dt>
        <dd className="font-medium text-neutral-900 tabular-nums">{pickup.member_reference}</dd>
        <dt className="text-neutral-600">Pickup</dt>
        <dd className="text-neutral-900">
          {dayWords(pickup.pickup_date)} · {pickup.pickup_window_label}
        </dd>
        <dt className="text-neutral-600">Store</dt>
        <dd className="text-neutral-900">{pickup.pickup_store?.name}</dd>
        {/* Under the hold rule nothing expires on its own, so there's no date to show. */}
        {!holdMissed && pickup.status === "pending_pickup" && pickup.expires_at ? (
          <>
            <dt className="text-neutral-600">Expires</dt>
            <dd className="text-neutral-900">{shortDay(pickup.expires_at)}</dd>
          </>
        ) : null}
      </dl>
      {otherStore ? (
        <InlineStatus tone="warning">
          This pickup is for {pickup.pickup_store?.name}, not the store you picked.
        </InlineStatus>
      ) : null}
      {closed ? (
        <InlineStatus tone={pickup.status === "fulfilled" ? "success" : "info"}>
          {closed}
        </InlineStatus>
      ) : null}
      {missed ? (
        <InlineStatus tone="warning">
          {pickup.prize
            ? "They missed this visit. Rebook a new time, close it as a no-show, or hand it over if they're here now."
            : "They missed this visit. Their points are held: rebook a new time, return the points, or hand it over if they're here now."}
        </InlineStatus>
      ) : null}
      {error ? <InlineStatus tone="error">{error}</InlineStatus> : null}
      {pickup.status === "pending_pickup" ? (
        <div className="space-y-3">
          <label
            htmlFor={checkId}
            className={cx(
              "flex min-h-14 cursor-pointer items-center gap-3 rounded-lg border-2 px-4 py-3 text-base font-semibold",
              idChecked
                ? "border-emerald-600 bg-emerald-50 text-emerald-950"
                : "border-neutral-300 bg-white text-neutral-900",
            )}
          >
            <input
              id={checkId}
              type="checkbox"
              className="h-6 w-6 shrink-0 accent-emerald-700"
              checked={idChecked}
              onChange={(e) => setIdChecked(e.target.checked)}
            />
            I checked a photo ID and they are 21 or older
          </label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button
              variant="primary"
              size="lg"
              className={cx(BIG, "w-full sm:flex-1")}
              icon={<CheckCircle2 className="h-5 w-5" aria-hidden="true" />}
              disabled={!idChecked || busy !== null}
              aria-describedby={idChecked ? undefined : hintId}
              loading={busy === "fulfill"}
              loadingLabel="Saving…"
              onClick={() => onFulfill(pickup)}
            >
              Mark collected
            </Button>
            {missed ? null : (
              <Button
                variant="secondary"
                size="lg"
                className={cx(BIG, "w-full sm:w-auto")}
                icon={<UserX className="h-5 w-5" aria-hidden="true" />}
                disabled={busy !== null}
                loading={busy === "no_show"}
                loadingLabel="Saving…"
                onClick={() => onNoShow(pickup)}
              >
                {holdMissed ? "Missed visit" : "No-show"}
              </Button>
            )}
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button
              variant="secondary"
              className="w-full sm:w-auto"
              icon={<CalendarClock className="h-4 w-4" aria-hidden="true" />}
              disabled={busy !== null || !pickup.pickup_store}
              onClick={() => onRebook(pickup)}
            >
              Rebook
            </Button>
            {missed ? (
              // A prize has no points: closing it is how staff end a missed prize visit.
              <Button
                variant="secondary"
                className="w-full sm:w-auto"
                icon={<Undo2 className="h-4 w-4" aria-hidden="true" />}
                disabled={busy !== null}
                loading={busy === "return_points"}
                loadingLabel="Saving…"
                onClick={() => onReturnPoints(pickup)}
              >
                {pickup.prize ? "Close as no-show" : "Return points"}
              </Button>
            ) : null}
          </div>
          {/* Always takes its line, so ticking the box never moves the buttons or the list. */}
          <p
            id={hintId}
            aria-hidden={idChecked || undefined}
            data-testid="id-check-hint"
            className={cx("text-sm text-neutral-600", idChecked && "invisible")}
          >
            Tick the ID check first.
          </p>
        </div>
      ) : null}
    </Card>
  );
}

function PickupRow({
  pickup,
  onOpen,
  platformMode,
}: {
  pickup: PickupDeskPickup;
  onOpen: () => void;
  platformMode?: string;
}) {
  const badge = STATUS_BADGE[pickup.status];
  return (
    <ListRow
      data-testid="pickup-row"
      onOpen={onOpen}
      openLabel={`Open ${pickup.confirmation_code}, ${pickup.item_title}`}
      title={
        <span className="inline-flex items-center gap-3">
          <ListThumb src={photoSrc(pickup.item_image, platformMode)} emptyLabel="No photo" />
          <span className="tabular-nums">
            {pickup.confirmation_code} · {pickup.item_title}
            {pickup.selected_size ? ` · ${pickup.selected_size}` : ""}
          </span>
        </span>
      }
      badges={
        <>
          <Badge tone={badge.tone}>{badge.label}</Badge>
          <SentBadge pickup={pickup} />
        </>
      }
      meta={
        <span className="tabular-nums">
          {pickup.member_reference} · {dayWords(pickup.pickup_date)} · {pickup.pickup_window_label}
          {pickup.status === "pending_pickup" && pickup.visit_missed_at ? " · Missed" : ""}
        </span>
      }
    />
  );
}

function TodayGroup({
  title,
  pickups,
  onOpen,
  platformMode,
}: {
  title: string;
  pickups: PickupDeskPickup[];
  onOpen: (pickup: PickupDeskPickup) => void;
  platformMode?: string;
}) {
  if (pickups.length === 0) return null;
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-semibold uppercase tracking-wide text-neutral-600">
        {title} ({pickups.length})
      </h4>
      <ul className="divide-y divide-neutral-200 overflow-hidden rounded-lg border border-neutral-200 bg-white">
        {pickups.map((p) => (
          <PickupRow key={p.id} pickup={p} onOpen={() => onOpen(p)} platformMode={platformMode} />
        ))}
      </ul>
    </div>
  );
}

export function RewardsPickupView({ api, refreshMs = 60_000 }: RewardsPickupViewProps) {
  // Slice R5: the desk, or what the warehouse is sending (read-only for one-store staff).
  const [view, setView] = useState<"desk" | "visits" | "pick_list">("desk");
  // Slice R4: the visit being rebooked, a missed visit whose points may go back, and a counter
  // that makes Visits by day read again after a desk action.
  const [rebooking, setRebooking] = useState<PickupDeskPickup | null>(null);
  const [returning, setReturning] = useState<PickupDeskPickup | null>(null);
  const [visitsReload, setVisitsReload] = useState(0);
  const [desk, setDesk] = useState<PickupDeskResponse | null>(null);
  const [deskError, setDeskError] = useState<string | null>(null);
  const [storeId, setStoreId] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<PickupDeskPickup[] | null>(null);
  const [busy, setBusy] = useState<{ id: number; action: DeskAction } | null>(null);
  const [cardErrors, setCardErrors] = useState<Record<number, string>>({});
  const [confirm, setConfirm] = useState<PickupDeskPickup | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Pickups this screen handed over itself (said as "Collected at …").
  const [ownCollected, setOwnCollected] = useState<ReadonlySet<number>>(() => new Set());
  // The last desk answer, read synchronously so a store the answer itself chose isn't fetched
  // a second time.
  const deskRef = useRef<PickupDeskResponse | null>(null);
  // One key per pickup and action, kept until the server answers (a retry reuses it).
  const keys = useRef(new Map<string, string>());
  const loadSeq = useRef(0);
  const resultsRef = useRef<HTMLDivElement | null>(null);

  // When the desk was last asked for, so background refreshes don't pile up.
  const lastLoadedAt = useRef(0);
  // The sign-in ran out (401): the background refresh stops asking until a load works again
  // (staff press Refresh after signing in), instead of failing every minute.
  const signedOut = useRef(false);
  // The open cards and the refresher for one card, read from inside loadDesk.
  const resultsMirror = useRef<PickupDeskPickup[] | null>(null);
  resultsMirror.current = results;
  const refreshPickupRef = useRef<(pickup: PickupDeskPickup) => Promise<void>>(async () => {});

  const loadDesk = useCallback(
    async (id: number | null) => {
      const seq = ++loadSeq.current;
      lastLoadedAt.current = Date.now();
      try {
        const res = await api.getPickupDesk(id);
        if (seq !== loadSeq.current) return;
        signedOut.current = false;
        setDeskError(null);
        deskRef.current = res;
        setDesk(res);
        // Open cards follow the list: a pickup collected or closed elsewhere shows as such.
        const fresh = new Map(
          [...(res.pending ?? []), ...(res.done_today ?? [])].map((p) => [p.id, p]),
        );
        setResults((prev) =>
          prev
            ? prev.map((p) => {
                const incoming = fresh.get(p.id);
                return incoming ? newer(p, incoming) : p;
              })
            : prev,
        );
        // A waiting card that left both lists (cancelled, expired, a no-show before today, or
        // past the done list's length) is looked up again, so it shows how it ended.
        for (const open of resultsMirror.current ?? []) {
          const now = fresh.get(open.id);
          if (now && now.status !== "pending_pickup") {
            setCardErrors((prev) => {
              if (!(open.id in prev)) return prev;
              const next = { ...prev };
              delete next[open.id];
              return next;
            });
          } else if (
            !now &&
            open.status === "pending_pickup" &&
            res.store_id !== null &&
            open.pickup_store?.id === res.store_id
          ) {
            void refreshPickupRef.current(open);
          }
        }
        if (res.store_id === null && res.stores.length > 1 && id === null) {
          const saved = readSavedStore();
          if (saved && res.stores.some((s) => s.id === saved)) setStoreId(saved);
          return;
        }
        if (res.store_id !== null) setStoreId(res.store_id);
      } catch (err) {
        // Only the latest load speaks for the sign-in: an older one's 401 doesn't stop the
        // refresh after a newer load worked.
        if (seq !== loadSeq.current) return;
        if (err instanceof AdminApiError && err.status === 401) signedOut.current = true;
        setDeskError(errorText(err, "Couldn't load today's pickups."));
      }
    },
    [api],
  );

  useEffect(() => {
    // The answer that set this store already carries its list (single-store staff).
    if (storeId !== null && deskRef.current?.store_id === storeId) return;
    void loadDesk(storeId);
  }, [loadDesk, storeId]);

  // "Today at my store" stays fresh on a counter tablet left open all day: every minute while
  // the page is showing, and at once when it comes back from the background.
  // Both share one cooldown: nothing reloads within min(refreshMs, 10s) of the last load, and
  // nothing at all when refresh is off (refreshMs <= 0).
  useEffect(() => {
    if (storeId === null || refreshMs <= 0) return undefined;
    const gap = Math.min(refreshMs, MAX_REFRESH_GAP_MS);
    const backgroundReload = () => {
      if (document.visibilityState === "hidden" || signedOut.current) return;
      if (Date.now() - lastLoadedAt.current < gap) return;
      void loadDesk(storeId);
    };
    const timer = window.setInterval(backgroundReload, refreshMs);
    document.addEventListener("visibilitychange", backgroundReload);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", backgroundReload);
    };
  }, [loadDesk, storeId, refreshMs]);

  async function refreshNow() {
    setRefreshing(true);
    try {
      await loadDesk(storeId);
    } finally {
      setRefreshing(false);
    }
  }

  const stores: PickupDeskStore[] = desk?.stores ?? [];
  const storeFixed = desk?.store_fixed ?? false;
  const store = stores.find((s) => s.id === storeId) ?? null;

  function pickStore(id: number) {
    setStoreId(id);
    saveStore(id);
    setResults(null);
    setSearchError(null);
  }

  async function search(event?: FormEvent) {
    event?.preventDefault();
    const kind = classifySearch(query);
    if (!kind) {
      setSearchError("Type a pickup code or the member's phone number.");
      return;
    }
    setSearching(true);
    setSearchError(null);
    try {
      const res = await api.lookupPickups({ storeId, ...kind } as PickupDeskLookup);
      setResults(res.pickups);
      if (res.pickups.length === 0) {
        setSearchError(
          kind.phone !== undefined
            ? `No pickups waiting at ${store?.name ?? "this store"} for that phone number.`
            : `No pickups waiting at ${store?.name ?? "this store"} for that member.`,
        );
      }
      // A phone number is cleared from the box once it has been used.
      if (kind.phone !== undefined) setQuery("");
    } catch (err) {
      setResults(null);
      setSearchError(errorText(err, "Couldn't search right now. Try again."));
      // Also once it was refused for any reason but a typo (too many lookups, a server error),
      // so it doesn't sit on a shared counter screen.
      if (
        kind.phone !== undefined &&
        err instanceof AdminApiError &&
        (err.status === 429 || err.status >= 500)
      ) {
        setQuery("");
      }
    } finally {
      setSearching(false);
    }
  }

  function showPickup(pickup: PickupDeskPickup) {
    setResults([pickup]);
    setSearchError(null);
    // The card opens above the list; bring it into view on a phone.
    window.requestAnimationFrame(() => resultsRef.current?.scrollIntoView?.({ block: "start" }));
  }

  function replace(updated: PickupDeskPickup) {
    const apply = (list: PickupDeskPickup[] | null) =>
      list ? list.map((p) => (p.id === updated.id ? newer(p, updated) : p)) : list;
    // The mirror too, so a list reload started right after an action sees the new state.
    resultsMirror.current = apply(resultsMirror.current);
    setResults(apply);
  }

  // After a refusal, or when a waiting card left the list, show the pickup as it is now
  // (collected elsewhere, expired, cancelled, a no-show).
  refreshPickupRef.current = refreshPickup;
  async function refreshPickup(pickup: PickupDeskPickup) {
    try {
      const res = await api.lookupPickups({ storeId, code: pickup.confirmation_code });
      const fresh = res.pickups.find((p) => p.id === pickup.id);
      if (!fresh) return;
      replace(fresh);
      // The card now says what happened ("Already collected at 2:14 PM by …"); drop the error.
      if (fresh.status !== "pending_pickup") {
        setCardErrors((prev) => {
          const next = { ...prev };
          delete next[pickup.id];
          return next;
        });
      }
    } catch {
      // The error line already says what happened.
    }
  }

  async function act(pickup: PickupDeskPickup, action: DeskAction) {
    const slot = `${pickup.id}:${action}`;
    const key = keys.current.get(slot) ?? newKey();
    keys.current.set(slot, key);
    setBusy({ id: pickup.id, action });
    setCardErrors((prev) => {
      const next = { ...prev };
      delete next[pickup.id];
      return next;
    });
    try {
      const res =
        action === "fulfill"
          ? await api.fulfillPickup(pickup.id, { idempotencyKey: key, idChecked: true })
          : await api.markPickupNoShow(pickup.id, {
              idempotencyKey: key,
              overrideWindow: !pickup.window_over,
              ...(action === "return_points" ? { returnPoints: true } : {}),
            });
      keys.current.delete(slot);
      replace(res.pickup);
      if (action === "fulfill") setOwnCollected((prev) => new Set(prev).add(pickup.id));
      setConfirm(null);
      setReturning(null);
      setVisitsReload((n) => n + 1);
      void loadDesk(storeId);
    } catch (err) {
      // Drop the key only on a definite refusal (a 4xx). With no answer or a server error the
      // outcome is unknown, so a retry reuses it and can't act twice.
      if (err instanceof AdminApiError && err.status >= 1 && err.status <= 499) {
        keys.current.delete(slot);
      }
      setConfirm(null);
      setReturning(null);
      setCardErrors((prev) => ({
        ...prev,
        [pickup.id]: errorText(err, "That didn't save. Try again."),
      }));
      if (err instanceof AdminApiError && (err.status === 409 || err.status === 422)) {
        void refreshPickup(pickup);
        void loadDesk(storeId);
      }
    } finally {
      setBusy(null);
    }
  }

  const pending = desk && desk.store_id === storeId ? (desk.pending ?? []) : [];
  const doneToday = desk && desk.store_id === storeId ? (desk.done_today ?? []) : [];
  const today = desk?.today ?? "";
  const overdue = pending.filter((p) => p.window_over);
  const dueToday = pending.filter((p) => !p.window_over && p.pickup_date === today);
  const later = pending.filter((p) => !p.window_over && p.pickup_date !== today);
  const holdMissed = (desk?.missed_visit_policy ?? "refund") === "hold";
  const noShowOutcome =
    holdMissed && !confirm?.prize
      ? "Their points stay held. Afterwards you can rebook a new time or return the points."
      : holdMissed
        ? "The prize stays theirs. Afterwards you can rebook a new time or close it as a no-show."
        : confirm?.prize
          ? "The prize pickup closes as a no-show. This can't be undone."
          : "The member gets their points back and the item goes back on the shelf. This can't be undone.";

  return (
    <section className="mx-auto max-w-3xl space-y-6" data-testid="rewards-pickup-view">
      <ScreenHeader section="rewards_pickup" />
      <div
        role="group"
        aria-label="Rewards pickup views"
        data-scroll-row="true"
        className="-mx-1 flex snap-x flex-nowrap gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] print:hidden [&::-webkit-scrollbar]:hidden"
      >
        <Button
          variant={view === "desk" ? "primary" : "secondary"}
          aria-pressed={view === "desk"}
          onClick={() => setView("desk")}
        >
          Pickup desk
        </Button>
        <Button
          variant={view === "visits" ? "primary" : "secondary"}
          aria-pressed={view === "visits"}
          icon={<CalendarDays className="h-4 w-4" />}
          onClick={() => setView("visits")}
        >
          Visits by day
        </Button>
        <Button
          variant={view === "pick_list" ? "primary" : "secondary"}
          aria-pressed={view === "pick_list"}
          icon={<Truck className="h-4 w-4" />}
          onClick={() => setView("pick_list")}
        >
          Coming from {WAREHOUSE}
        </Button>
      </div>
      {/* Mounted only while shown, so printing the desk never prints a hidden pick list. */}
      {view === "pick_list" ? <RewardPickListPanel api={api} /> : null}
      {view === "visits" ? (
        <VisitSchedulePanel
          api={api}
          storeId={storeId}
          storeName={store?.name ?? null}
          reloadKey={visitsReload}
          onOpen={(p) => {
            setView("desk");
            showPickup(p);
          }}
        />
      ) : null}
      <div hidden={view !== "desk"} className="space-y-6" data-testid="pickup-desk-view">
        {deskError && !desk ? (
          <InlineStatus
            tone="error"
            action={
              <Button
                onClick={() => void loadDesk(storeId)}
                icon={<RefreshCw className="h-4 w-4" />}
              >
                Try again
              </Button>
            }
          >
            {deskError}
          </InlineStatus>
        ) : null}

        {desk && stores.length === 0 ? (
          <InlineStatus tone="warning">
            No pickup store is set up for you yet. Ask an Owner to add a pickup store in Rewards
            shop.
          </InlineStatus>
        ) : null}

        {desk && stores.length > 0 ? (
          storeFixed ? (
            <p className="text-[15px] text-neutral-700" data-testid="pickup-store-fixed">
              Your store: <span className="font-semibold text-neutral-950">{store?.name}</span>
            </p>
          ) : (
            <Field label="Which store are you at?">
              <Select
                className="min-h-14 text-lg"
                value={storeId ?? ""}
                onChange={(e) => pickStore(Number(e.target.value))}
              >
                <option value="" disabled>
                  Pick your store
                </option>
                <OptionList
                  items={stores}
                  getId={(s) => s.id}
                  getText={(s) => (s.village ? `${s.name} (${s.village})` : s.name)}
                />
              </Select>
            </Field>
          )
        ) : null}

        {storeId !== null ? (
          <>
            <form className="space-y-3" onSubmit={(e) => void search(e)} role="search">
              <Field
                label="Pickup code or phone number"
                help="Codes look like CG-7K3QXM. You can also type the member's phone number; it is never shown."
                error={searchError}
              >
                <TextInput
                  className="min-h-14 text-lg"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  enterKeyHint="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </Field>
              <Button
                type="submit"
                variant="primary"
                size="lg"
                className={cx(BIG, "w-full sm:w-auto")}
                icon={<Search className="h-5 w-5" aria-hidden="true" />}
                loading={searching}
                loadingLabel="Searching…"
              >
                Find pickup
              </Button>
            </form>

            {results && results.length > 0 ? (
              <div ref={resultsRef} className="scroll-mt-4 space-y-4" aria-live="polite">
                {results.map((pickup) => (
                  <PickupCard
                    key={`${pickup.id}:${pickup.status}`}
                    pickup={pickup}
                    storeId={storeId}
                    busy={busy?.id === pickup.id ? busy.action : null}
                    error={cardErrors[pickup.id] ?? null}
                    own={ownCollected.has(pickup.id)}
                    onFulfill={(p) => void act(p, "fulfill")}
                    onNoShow={(p) => setConfirm(p)}
                    holdMissed={holdMissed}
                    onRebook={(p) => setRebooking(p)}
                    onReturnPoints={(p) => setReturning(p)}
                    platformMode={desk?.platform_mode}
                  />
                ))}
              </div>
            ) : null}

            <section className="space-y-4" aria-labelledby="pickup-today-heading">
              <div className="flex items-center justify-between gap-3">
                <h3 id="pickup-today-heading" className="text-lg font-bold text-neutral-950">
                  Today at {store?.name ?? "my store"}
                </h3>
                <Button
                  variant="quiet"
                  icon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
                  loading={refreshing}
                  loadingLabel="Refreshing…"
                  onClick={() => void refreshNow()}
                >
                  Refresh
                </Button>
              </div>
              {deskError && desk ? <InlineStatus tone="error">{deskError}</InlineStatus> : null}
              {desk && desk.store_id === storeId ? (
                pending.length === 0 && doneToday.length === 0 ? (
                  <EmptyState>No pickups waiting at this store right now.</EmptyState>
                ) : (
                  <div className="space-y-5" data-testid="pickup-today">
                    <TodayGroup
                      title="Pickup time has passed"
                      pickups={overdue}
                      onOpen={showPickup}
                      platformMode={desk?.platform_mode}
                    />
                    <TodayGroup
                      title="Due today"
                      pickups={dueToday}
                      onOpen={showPickup}
                      platformMode={desk?.platform_mode}
                    />
                    <TodayGroup
                      title="Coming up"
                      pickups={later}
                      onOpen={showPickup}
                      platformMode={desk?.platform_mode}
                    />
                    <TodayGroup
                      title="Done today"
                      pickups={doneToday}
                      onOpen={showPickup}
                      platformMode={desk?.platform_mode}
                    />
                  </div>
                )
              ) : (
                <p className="text-[15px] text-neutral-600">Loading pickups…</p>
              )}
            </section>
          </>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirm !== null}
        title={
          confirm && !confirm.window_over
            ? "Their pickup time hasn't ended yet"
            : holdMissed
              ? `Mark ${confirm?.confirmation_code ?? "this visit"} as missed?`
              : `Mark ${confirm?.confirmation_code ?? "this pickup"} as a no-show?`
        }
        message={
          confirm && !confirm.window_over ? (
            <>
              <p>
                {confirm.confirmation_code} is booked for {dayWords(confirm.pickup_date)},{" "}
                {confirm.pickup_window_label}. Only mark it now if you're sure they aren't coming.
              </p>
              <p className="mt-2">{noShowOutcome}</p>
            </>
          ) : (
            noShowOutcome
          )
        }
        confirmLabel={
          confirm && !confirm.window_over
            ? holdMissed
              ? "Mark missed anyway"
              : "Mark no-show anyway"
            : holdMissed
              ? "Mark missed"
              : "Mark no-show"
        }
        cancelLabel="Keep waiting"
        busy={busy?.action === "no_show"}
        busyLabel="Saving…"
        onConfirm={() => confirm && void act(confirm, "no_show")}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={returning !== null}
        title={
          returning?.prize
            ? `Close ${returning.confirmation_code} as a no-show?`
            : `Return the points for ${returning?.confirmation_code ?? "this pickup"}?`
        }
        message={
          returning?.prize
            ? "The prize pickup closes as a no-show and won't be rebooked. This can't be undone."
            : "The member gets their points back, the item goes back on the shelf and the pickup closes as a no-show. This can't be undone."
        }
        confirmLabel={returning?.prize ? "Close as no-show" : "Return points"}
        cancelLabel="Keep it held"
        busy={busy?.action === "return_points"}
        busyLabel="Saving…"
        onConfirm={() => returning && void act(returning, "return_points")}
        onCancel={() => setReturning(null)}
      />
      <VisitRebookDialog
        api={api}
        pickup={rebooking}
        onClose={() => setRebooking(null)}
        onRebooked={(p) => {
          replace(p);
          setRebooking(null);
          setCardErrors((prev) => {
            const next = { ...prev };
            delete next[p.id];
            return next;
          });
          setVisitsReload((n) => n + 1);
          void loadDesk(storeId);
        }}
      />
    </section>
  );
}
