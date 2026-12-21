import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { rewardsMode } from "../lib/rewardsMode";
import { createFixtureScanClient, type ScanClient } from "../data/claims";
import { afterFirstScreen } from "../lib/afterFirstScreen";
import type { ClaimResult } from "../data/types";
import { createFixtureClients, type DataClients } from "../data/clients";
import { DEMO_MEMBER_POINTS } from "../data/fixtures";
import {
  createFixturePickupClient,
  type MemberRedemption,
  type MemberWin,
  type PickupClient,
} from "../data/rewards";
import type {
  Catalog,
  CurrentEvent,
  PickupStore,
  PromotionsPayload,
  RewardItem,
} from "../data/types";
import type { DropPhase } from "../lib/dropState";
import {
  createRewardsApi,
  notifyKey,
  parseNotifyKey,
  RewardsApiError,
  tokenStore,
  type ApiHistoryRow,
  type ConsumerSummary,
  type RewardsApi,
} from "../lib/rewardsApi";
import {
  commitNotice,
  FIRST_LOOK_WINDOW_MS,
  previewNotice,
  recordVisit,
  seenHistory,
  type PendingNotice,
} from "../lib/memberNotices";

/** The longest a returning member's restore is held after the app starts (see `restoreHeld`). */
export const RESTORE_HOLD_MAX_MS = 2000;

/** How many history pages the notice check reads at most, looking for unseen changes. */
const NOTICE_PAGES = 4;
import { peekPendingScanCode, setPendingScanCode, takePendingScanCode } from "../lib/scanCode";

export interface PickupOrder {
  code: string;
  item: RewardItem;
  size: string | null;
  storeName: string;
  dayLabel: string;
  windowLabel: string;
  /** Live pickups only: the server's status, and whether it can still be cancelled. */
  status?: MemberRedemption["status"];
  cancellable?: boolean;
  /** Live pickups only: when the store stops holding it (ISO). */
  expiresAt?: string | null;
  /** A drawing winner's free prize pickup (slice D1): no points to give back. */
  prize?: boolean;
  /** Slice R4: the store visit (store id and address, Guam day, window) and what the member can do. */
  storeId?: string | null;
  storeAddress?: string | null;
  day?: string | null;
  windowId?: string | null;
  reschedulable?: boolean;
  visitMissed?: boolean;
}

export type Session =
  | { status: "visitor" }
  | { status: "member"; kind: "live"; account: ConsumerSummary }
  | { status: "member"; kind: "demo" };

/**
 * Who started a claim and in what order. A claim's response only updates the balance (or ends
 * the session) while the same member is signed in, and never with an older claim's balance than
 * one already shown, even across Scan tab mounts.
 */
export interface ClaimTicket {
  session: number;
  seq: number;
}

export interface AppData {
  status: "loading" | "ready" | "error";
  /**
   * Events load on their own, outside `status`: a slow or failed events feed never holds up the
   * Drop, Rewards or Shop tabs. The events client has a deadline, so this always settles, and the
   * Events screen shows a calm "couldn't load" state with a retry on error (UX-02).
   */
  eventsStatus: "loading" | "ready" | "error";
  events: CurrentEvent[];
  /**
   * Promotions (and the demo drops) load on their own too (p2.03), starting from an empty list:
   * a stalled or failed promotions feed never holds up Drop, Rewards, Shop or Events.
   */
  promotionsStatus: "loading" | "ready" | "error";
  /**
   * The page's first read of the feed was inconclusive and the app is asking again. A shared promo
   * link's own lookup doesn't wait for that.
   */
  promotionsAskingAgain: boolean;
  promotions: PromotionsPayload;
  catalog: Catalog;
  stores: PickupStore[];
}

const EMPTY: AppData = {
  status: "loading",
  eventsStatus: "loading",
  events: [],
  promotionsStatus: "loading",
  promotionsAskingAgain: false,
  promotions: { drops: [], promotions: [], pastDrops: [] },
  catalog: { items: [], ladderIds: [], raffleIds: [], categories: [] },
  stores: [],
};

interface AppStateValue {
  /** True while a stored Rewards session is being restored on load. */
  restoring: boolean;
  /**
   * True while restoring a member this tab has a refresh token for. Screens that differ for
   * members hold the member's space instead of flashing the visitor version (no layout shift).
   */
  restoringMember: boolean;
  clients: DataClients;
  /** The claim client for this session: live for members, the fixture for the demo member. */
  scanClient: ScanClient;
  /** Bookings for this session: live for members, the local fixture for the demo member. */
  pickupClient: PickupClient;
  /** Sets the balance from a server answer (a booking, entry or cancel). */
  setBalance: (balance: number) => void;
  /** Cancels a pending pickup: points back, the order leaves the list. */
  cancelOrder: (code: string) => Promise<void>;
  /** Slice R4: moves a waiting visit to another day and window at the same store. */
  rescheduleOrder: (
    code: string,
    visit: { day: string; windowId: string; windowLabel: string },
  ) => Promise<void>;
  /** Re-reads the catalog (stock) without a loading screen, after a booking or cancel. */
  refreshCatalog: () => void;
  /**
   * True when a balance reconcile (/me after overlapping changes) failed: the header may be out
   * of date, and `refreshBalance` retries it.
   */
  balanceStale: boolean;
  refreshBalance: () => void;
  /** The member's pickups list from the server: "error" offers a retry, keeping what showed. */
  ordersStatus: "idle" | "loading" | "ready" | "error";
  retryOrders: () => void;
  /** The live member's own prize drawing wins (slice D1), from the same load as the pickups. */
  wins: MemberWin[];
  rewardsApi: RewardsApi;
  data: AppData;
  reload: () => void;
  /** True when any screen shows fixture data (drives the demo-data label). */
  demoData: boolean;
  session: Session;
  isMember: boolean;
  /** Live members: the ledger balance (`/me`, then each claim). Demo member: fixture points. */
  points: number;
  addPoints: (delta: number) => void;
  /** Starts a claim: the ticket its response must present. Pair with `finishClaim`. */
  startClaim: () => ClaimTicket;
  /**
   * Marks a claim settled. When claims overlapped, the last to settle reloads the balance from
   * `/me`, since overlapping answers can arrive in a different order than the server ran them.
   */
  finishClaim: (ticket: ClaimTicket) => void;
  /** True while the member who started the claim is still the one signed in. */
  claimIsCurrent: (ticket: ClaimTicket) => boolean;
  /**
   * Sets the balance from a claim response. Ignored for another member's claim or one older
   * than the last applied; a `/me` load already in flight won't overwrite it. Returns whether
   * it applied.
   */
  setClaimBalance: (ticket: ClaimTicket, balance: number) => boolean;
  /**
   * Claims a held scan code without the Scan tab (after a Join that started from an item or
   * Notify me). Failures that might pass (network, rate limit, session ended) keep the code.
   */
  claimHeldCode: () => Promise<ClaimResult | null>;
  setLiveMember: (account: ConsumerSummary) => void;
  /** The same member's saved preferences (slice N2): same session, balance left alone. */
  updateLiveAccount: (account: ConsumerSummary) => void;
  setDemoMember: (on: boolean) => void;
  signOut: () => Promise<void>;
  /** The server ended the session (refresh refused): back to visitor, nothing sent. */
  endSession: () => void;
  /**
   * What the member asked to be told about: "promotion:12" or "reward_item:34" (slice N3, saved
   * on the server and loaded at sign-in), or a demo drop's id (kept on this device only).
   */
  notified: Set<string>;
  /**
   * Saves or takes back a Notify me. Shows the change at once and undoes it if the server
   * refuses (the promise then rejects with the RewardsApiError). "dropped": the member's session
   * ended first and it wasn't saved.
   */
  requestNotify: (key: string, on: boolean) => Promise<"saved" | "dropped">;
  orders: PickupOrder[];
  addOrder: (order: PickupOrder) => void;
  entries: Record<string, number>;
  /** Raffle entries just made, by confirmation code (so the server's copy never doubles them). */
  addEntries: (itemId: string, n: number, code: string) => void;
  /**
   * How many of each item this member has toward its per-member limit, as far as the app knows:
   * waiting and collected pickups, and drawing entries (slice M6). The server's rule is the real one.
   */
  heldCounts: Record<string, number>;
  /** One-time status notice for the signed-in member (slice M5), or null. */
  notice: string | null;
  /** The notice is on screen: record it as seen for this member on this device. */
  noticeShown: () => void;
  dismissNotice: () => void;
  dropOverride: DropPhase | null;
  setDropOverride: (phase: DropPhase | null) => void;
  itemById: (id: string) => RewardItem | undefined;
}

const AppStateContext = createContext<AppStateValue | null>(null);

export function useAppState(): AppStateValue {
  const value = useContext(AppStateContext);
  if (!value) throw new Error("useAppState must be used inside <AppStateProvider>");
  return value;
}

/** Re-renders every `intervalMs` with the current time (the drop clock). */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function AppStateProvider({
  children,
  clients: injectedClients,
  rewardsApi: injectedApi,
  initialSession,
  initialDropOverride = null,
}: {
  children: ReactNode;
  clients?: DataClients;
  rewardsApi?: RewardsApi;
  initialSession?: Session;
  initialDropOverride?: DropPhase | null;
}) {
  const clients = useMemo(() => injectedClients ?? createFixtureClients(), [injectedClients]);
  const rewardsApi = useMemo(() => injectedApi ?? createRewardsApi(), [injectedApi]);
  // The demo member's fixture claims exist only in demo-content builds (compiled out elsewhere).
  const demoScan = useMemo(() => (__DEMO_CONTENT__ ? createFixtureScanClient() : null), []);
  const [data, setData] = useState<AppData>(EMPTY);
  const [attempt, setAttempt] = useState(0);
  const [session, setSession] = useState<Session>(initialSession ?? { status: "visitor" });
  const [points, setPoints] = useState(
    initialSession?.status === "member" && initialSession.kind === "demo" ? DEMO_MEMBER_POINTS : 0,
  );
  const [notified, setNotifiedState] = useState<Set<string>>(() => new Set());
  // This session's own Notify me taps (key → on), so a list load that left before a tap landed
  // can't undo it.
  const notifyEdits = useRef(new Map<string, boolean>());
  // Each key's requests run one after another (on, then off, reach the server in that order), and
  // only the newest may undo the button on failure.
  const notifyChains = useRef(new Map<string, { tail: Promise<void>; seq: number }>());
  const [orders, setOrders] = useState<PickupOrder[]>([]);
  const [entries, setEntries] = useState<{ code: string; itemId: string; n: number }[]>([]);
  const [ordersStatus, setOrdersStatus] = useState<AppStateValue["ordersStatus"]>("idle");
  const [ordersAttempt, setOrdersAttempt] = useState(0);
  // The member's own pickups and entries from the server (live members), mapped to orders below
  // once the catalog is in.
  const [serverRedemptions, setServerRedemptions] = useState<MemberRedemption[] | null>(null);
  const [wins, setWins] = useState<MemberWin[]>([]);
  const [notice, setNotice] = useState<PendingNotice | null>(null);
  const [dropOverride, setDropOverride] = useState<DropPhase | null>(initialDropOverride);

  // Each balance write bumps this, so a `/me` response that left before a claim can't roll the
  // balance back to its older number.
  const balanceVersion = useRef(0);
  // Claim ordering (see ClaimTicket): `sessionGen` changes with the member, `claimSeq` counts
  // claims started, `claimApplied` is the newest claim whose balance is showing.
  const sessionGen = useRef(0);
  const claimSeq = useRef(0);
  const claimApplied = useRef(0);
  // This session's claims still out, and whether any two were out at once since the last
  // reconcile. Per session: a new or ended session starts a fresh count, so one member's
  // abandoned claim never holds up another member's reconcile.
  const claimTrack = useRef({ session: 0, inFlight: 0, overlapped: false });
  /** A new member session (sign-in, sign-out, session end, demo switch). */
  const nextSession = () => {
    sessionGen.current += 1;
    claimTrack.current = { session: sessionGen.current, inFlight: 0, overlapped: false };
  };
  const liveMember = useRef(false);
  liveMember.current = session.status === "member" && session.kind === "live";
  const applyBalance = useCallback((balance: number) => {
    balanceVersion.current += 1;
    setPoints(Math.max(0, balance));
  }, []);
  const [balanceStale, setBalanceStale] = useState(false);
  /**
   * Reloads the ledger balance. A reconcile (`reconcile`) that fails leaves `balanceStale` set,
   * so the member gets a Refresh instead of a header stuck on an older answer.
   */
  const loadBalance = useCallback(
    (reconcile = false) => {
      const version = balanceVersion.current;
      const generation = sessionGen.current;
      Promise.resolve()
        .then(() => rewardsApi.me())
        .then((account) => {
          if (sessionGen.current !== generation) return;
          // Only a read that applies clears the warning: an older, obsolete read must not hide
          // a newer reconcile's failure.
          if (typeof account?.points_balance === "number" && balanceVersion.current === version) {
            applyBalance(account.points_balance);
            setBalanceStale(false);
          }
        })
        .catch(() => {
          // The header keeps its last number; a reconcile that failed offers a retry.
          if (reconcile && sessionGen.current === generation) setBalanceStale(true);
        });
    },
    [rewardsApi, applyBalance],
  );

  // Catalog reads (the first load and every quiet refresh) are numbered: an older answer that
  // arrives late never replaces a snapshot from a newer read.
  const catalogRead = useRef(0);
  const catalogShown = useRef(0);

  useEffect(() => {
    if (rewardsMode() !== "native") {
      setData((prev) => ({ ...prev, status: "ready" }));
      return;
    }
    let cancelled = false;
    const read = ++catalogRead.current;
    Promise.all([clients.catalog.getCatalog(), clients.pickup.listStores()])
      .then(([catalog, stores]) => {
        if (cancelled || read < catalogShown.current) return;
        catalogShown.current = read;
        setData((prev) => ({ ...prev, status: "ready", catalog, stores }));
      })
      .catch(() => {
        if (!cancelled) setData((prev) => ({ ...prev, status: "error" }));
      });
    return () => {
      cancelled = true;
    };
  }, [clients, attempt]);

  useEffect(() => {
    let cancelled = false;
    setData((prev) => ({ ...prev, promotionsStatus: "loading", promotionsAskingAgain: false }));
    const askingAgain = () => {
      if (!cancelled) setData((prev) => ({ ...prev, promotionsAskingAgain: true }));
    };
    clients.promotions.getPromotions(askingAgain).then(
      (promotions) => {
        if (!cancelled)
          setData((prev) => ({
            ...prev,
            promotionsStatus: "ready",
            promotionsAskingAgain: false,
            // A merch drop requires a native catalog. Public promotions stand alone.
            promotions:
              rewardsMode() === "native" ? promotions : { ...promotions, drops: [], pastDrops: [] },
          }));
      },
      () => {
        if (!cancelled)
          setData((prev) => ({ ...prev, promotionsStatus: "error", promotionsAskingAgain: false }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [clients, attempt]);

  useEffect(() => {
    let cancelled = false;
    clients.events.listEvents().then(
      (events) => {
        if (!cancelled) setData((prev) => ({ ...prev, eventsStatus: "ready", events }));
      },
      () => {
        if (!cancelled) setData((prev) => ({ ...prev, eventsStatus: "error", events: [] }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [clients, attempt]);

  // A member signed in earlier on this device (the API cookie) is restored. Screens that act for
  // the member on arrival (the /scan claim) wait until this settles. A device with no stored-
  // session hint has nothing to restore (its restore sends nothing), so nothing waits for it.
  const [hadStoredSession] = useState(() => tokenStore.hinted());
  const [restoring, setRestoring] = useState(
    () => !initialSession && rewardsApi.available && hadStoredSession,
  );
  const restored = useRef(false);

  // A returning member's restore is held until the first screen is on the display: the public
  // feeds have settled and the screen's content has painted (afterFirstScreen). On a phone its
  // chain (token refresh, then `/me` and its CORS preflight, then the member's pickups, history
  // and Notify me list) otherwise runs ahead of the screen's largest paint and pushes it back.
  // Meanwhile the screens hold the member's place (`restoringMember`) and never offer Join.
  // RESTORE_HOLD_MAX_MS from start is the one deadline for the whole hold. Nothing is held for a
  // visitor (their restore sends nothing) or for a scan arrival (/scan claims for the member as
  // soon as the restore settles, and needs only the catalog).
  const [restoreHeld, setRestoreHeld] = useState(
    () =>
      !initialSession &&
      rewardsApi.available &&
      hadStoredSession &&
      peekPendingScanCode() === null &&
      !/^\/(scan|s)(\/|$)/.test(window.location.pathname),
  );
  useEffect(() => {
    if (!restoreHeld) return;
    const deadline = setTimeout(() => setRestoreHeld(false), RESTORE_HOLD_MAX_MS);
    return () => clearTimeout(deadline);
    // One deadline from start: it doesn't restart when the feeds settle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const firstFeedsSettled =
    data.status !== "loading" &&
    data.promotionsStatus !== "loading" &&
    data.eventsStatus !== "loading";
  useEffect(() => {
    if (!restoreHeld || !firstFeedsSettled) return;
    return afterFirstScreen(
      () => setRestoreHeld(false),
      () => document.getElementById("main"),
    );
  }, [restoreHeld, firstFeedsSettled]);

  /**
   * An explicit session change (sign-in, sign-out, the demo member, the server ending the
   * session): an on-load restore that hasn't started never will, and one in flight is dropped
   * when it answers (the restore effect checks the session generation).
   */
  const supersedeRestore = useCallback(() => {
    restored.current = true;
    setRestoreHeld(false);
    setRestoring(false);
  }, []);

  useEffect(() => {
    if (restored.current || initialSession || !rewardsApi.available || restoreHeld) return;
    restored.current = true;
    const generation = sessionGen.current;
    const version = balanceVersion.current;
    void rewardsApi
      .restore()
      .then((account) => {
        // Someone signed in or out (or switched to the demo member) while it was out: this
        // answer is about the session before, so it changes nothing.
        if (!account || sessionGen.current !== generation) return;
        setSession({ status: "member", kind: "live", account });
        if (typeof account.points_balance === "number" && balanceVersion.current === version) {
          applyBalance(account.points_balance);
        }
      })
      .finally(() => {
        if (sessionGen.current === generation) setRestoring(false);
      });
  }, [rewardsApi, initialSession, applyBalance, restoreHeld]);

  const resetMemberState = useCallback(() => {
    balanceVersion.current += 1;
    nextSession();
    // Not a live member any more (until setLiveMember), so no reconcile runs for this session.
    liveMember.current = false;
    setNotifiedState(new Set());
    notifyEdits.current = new Map();
    notifyChains.current = new Map();
    setOrders([]);
    setEntries([]);
    setServerRedemptions(null);
    setWins([]);
    setOrdersStatus("idle");
    setNotice(null);
  }, []);

  /** The server ended the session: clear both tokens and go back to visitor. */
  const endSessionNow = useCallback(() => {
    tokenStore.clear();
    supersedeRestore();
    resetMemberState();
    setSession({ status: "visitor" });
    setPoints(0);
  }, [resetMemberState, supersedeRestore]);

  // A live member's pickups and raffle entries come from the server (they survive a reload).
  const liveAccountRef =
    session.status === "member" && session.kind === "live"
      ? session.account.public_reference
      : null;
  useEffect(() => {
    if (!liveAccountRef || clients.pickup.source !== "live") return;
    let cancelled = false;
    const generation = sessionGen.current;
    setOrdersStatus("loading");
    clients.pickup.listRedemptions().then(
      (res) => {
        if (cancelled || sessionGen.current !== generation) return;
        setServerRedemptions(res.redemptions);
        setWins(res.wins ?? []);
        setOrdersStatus("ready");
      },
      () => {
        // Whatever showed stays; the Rewards tab offers a retry.
        if (!cancelled && sessionGen.current === generation) setOrdersStatus("error");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [liveAccountRef, clients, ordersAttempt]);

  // Once per sign-in or app open: anything that changed without the member (a missed or expired
  // pickup, a staff cancel or adjustment, staff unpausing the account, a drawing win) shows once
  // as a notice. This only previews; the device records it as seen once MemberNotice has it on
  // screen.
  const reopenedAt =
    session.status === "member" && session.kind === "live"
      ? (session.account.reopened_at ?? null)
      : null;
  const wonAt =
    session.status === "member" && session.kind === "live"
      ? (session.account.won_at ?? null)
      : null;
  const notifyNotice =
    session.status === "member" && session.kind === "live"
      ? (session.account.notify_notice ?? null)
      : null;
  const notifyAt = notifyNotice?.at ?? null;
  const notifyText = notifyNotice?.text ?? null;
  useEffect(() => {
    if (!liveAccountRef) return;
    let cancelled = false;
    const generation = sessionGen.current;
    const current = () => !cancelled && sessionGen.current === generation;
    const show = (rows: ApiHistoryRow[], loaded: boolean) => {
      if (!current()) return;
      const told = notifyAt && notifyText ? { at: notifyAt, text: notifyText } : null;
      const pending = previewNotice(liveAccountRef, rows, reopenedAt, Date.now(), wonAt, told);
      if (pending) setNotice(pending);
      // Nothing to show: the visit still counts, so later changes aren't a "first look".
      else if (loaded) recordVisit(liveAccountRef, rows, reopenedAt, Date.now(), wonAt, notifyAt);
    };
    const listHistory = clients.pickup.listHistory;
    if (clients.pickup.source !== "live" || !listHistory) {
      show([], false);
      return;
    }
    // Reads older pages until it reaches what this device has seen (or the first-look window),
    // so a notice behind a run of newer scans isn't missed.
    const collect = async () => {
      const seen = seenHistory(liveAccountRef);
      let page = await listHistory();
      const rows = [...page.rows];
      for (let pages = 1; page.next && pages < NOTICE_PAGES && current(); pages += 1) {
        const oldest = rows[rows.length - 1];
        if (!oldest) break;
        const reached = seen.known
          ? seen.id !== null && oldest.id <= seen.id
          : Date.now() - Date.parse(oldest.created_at) > FIRST_LOOK_WINDOW_MS;
        if (reached) break;
        page = await listHistory(page.next);
        rows.push(...page.rows);
      }
      return rows;
    };
    collect().then(
      (rows) => show(rows, true),
      () => show([], false),
    );
    return () => {
      cancelled = true;
    };
  }, [liveAccountRef, reopenedAt, wonAt, notifyAt, notifyText, clients]);

  // Slice N3: a live member's Notify me list comes from the server, so it shows saved on any
  // device. Demo drop ids stay as they were.
  useEffect(() => {
    if (!liveAccountRef) return;
    let cancelled = false;
    const generation = sessionGen.current;
    rewardsApi.notifyInterests().then(
      (targets) => {
        if (cancelled || sessionGen.current !== generation) return;
        setNotifiedState((prev) => {
          const next = new Set([
            ...[...prev].filter((key) => parseNotifyKey(key) === null),
            ...targets.map(notifyKey),
          ]);
          // Taps made while the list was loading win over what it says.
          for (const [key, on] of notifyEdits.current) {
            if (on) next.add(key);
            else next.delete(key);
          }
          return next;
        });
      },
      () => {
        // Not loaded: the buttons show "Notify me", and tapping one saves it again (no harm).
      },
    );
    return () => {
      cancelled = true;
    };
  }, [liveAccountRef, rewardsApi]);

  const setNotified = useCallback((key: string, on: boolean) => {
    notifyEdits.current.set(key, on);
    setNotifiedState((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  // Stock changes with every booking and cancel: re-read the catalog quietly (no loading state).
  const refreshCatalogNow = useCallback(() => {
    const read = ++catalogRead.current;
    Promise.all([clients.catalog.getCatalog(), clients.pickup.listStores()]).then(
      ([catalog, stores]) => {
        if (read < catalogShown.current) return;
        catalogShown.current = read;
        setData((prev) => ({ ...prev, catalog, stores }));
      },
      () => {
        // Keep what's showing; the server still refuses an oversell.
      },
    );
  }, [clients]);

  const demoPickup = useMemo(
    () => createFixturePickupClient(data.stores, clients.pickup.windows()),
    [data.stores, clients],
  );

  const startClaim = useCallback((): ClaimTicket => {
    claimSeq.current += 1;
    const track = claimTrack.current;
    if (track.session !== sessionGen.current) {
      claimTrack.current = { session: sessionGen.current, inFlight: 0, overlapped: false };
    }
    if (claimTrack.current.inFlight > 0) claimTrack.current.overlapped = true;
    claimTrack.current.inFlight += 1;
    return { session: sessionGen.current, seq: claimSeq.current };
  }, []);

  const finishClaim = useCallback(
    (ticket: ClaimTicket) => {
      const track = claimTrack.current;
      // A claim from a session that has since ended counts for nothing here.
      if (ticket.session !== sessionGen.current || track.session !== ticket.session) return;
      track.inFlight = Math.max(0, track.inFlight - 1);
      if (track.inFlight > 0 || !track.overlapped) return;
      track.overlapped = false;
      // Overlapping claims can answer in a different order than the server ran them, so the
      // ordering check may have kept an older number. The ledger is the truth: reload it.
      // loadBalance ignores the answer if the member changes meanwhile.
      if (liveMember.current) loadBalance(true);
    },
    [loadBalance],
  );

  const value = useMemo<AppStateValue>(() => {
    const demoData = [
      clients.events,
      clients.promotions,
      clients.catalog,
      clients.scan,
      clients.pickup,
    ].some((c) => c.source === "demo");
    return {
      restoring,
      restoringMember: restoring && hadStoredSession,
      clients,
      scanClient:
        demoScan &&
        session.status === "member" &&
        session.kind === "demo" &&
        clients.scan.source === "live"
          ? demoScan
          : clients.scan,
      // The demo member books locally when the shop is live (never on the ledger).
      pickupClient:
        session.status === "member" && session.kind === "demo" && clients.pickup.source === "live"
          ? demoPickup
          : clients.pickup,
      setBalance: (balance) => applyBalance(balance),
      cancelOrder: async (code) => {
        const demo =
          session.status === "member" &&
          session.kind === "demo" &&
          clients.pickup.source === "live";
        // A balance ticket, like a claim: an answer for a member who has since signed out changes
        // nothing, and overlapping balance changes reload /me once they all settle.
        const ticket = startClaim();
        try {
          let res: { balance: number | null };
          try {
            res = await (demo ? demoPickup : clients.pickup).cancelPickup(code);
          } catch (error) {
            // An answer for a member who has since signed out (a late 401 included) is dropped:
            // it must never end the next member's session.
            if (ticket.session !== sessionGen.current) return;
            if (error instanceof RewardsApiError && error.code === "not_pending") {
              // Staff or the expiry already settled it: the local copy goes (the server list is the truth now), and reload the
              // list and the balance (no local refund for a terminal refusal).
              setOrders((prev) => prev.filter((o) => o.code !== code));
              setServerRedemptions((prev) =>
                prev ? prev.map((r) => (r.code === code ? { ...r, cancellable: false } : r)) : prev,
              );
              setOrdersAttempt((n) => n + 1);
              if (liveMember.current) loadBalance();
            } else if (error instanceof RewardsApiError && error.code === "visit_started") {
              // Slice R4: the visit's window has started, so it can no longer be changed or
              // cancelled here. The pickup stays; its buttons go, and the list reloads.
              const closed = { cancellable: false, reschedulable: false };
              setOrders((prev) => prev.map((o) => (o.code === code ? { ...o, ...closed } : o)));
              setServerRedemptions((prev) =>
                prev ? prev.map((r) => (r.code === code ? { ...r, ...closed } : r)) : prev,
              );
              setOrdersAttempt((n) => n + 1);
            }
            throw error;
          }
          if (ticket.session !== sessionGen.current) return;
          if (res.balance !== null) {
            if (ticket.seq >= claimApplied.current) {
              claimApplied.current = ticket.seq;
              applyBalance(res.balance);
            }
          } else {
            const order = orders.find((o) => o.code === code);
            if (order) setPoints((p) => p + order.item.points);
          }
        } finally {
          finishClaim(ticket);
        }
        refreshCatalogNow();
        setOrders((prev) =>
          prev.map((o) =>
            o.code === code ? { ...o, status: "cancelled", cancellable: false } : o,
          ),
        );
        setServerRedemptions((prev) =>
          prev
            ? prev.map((r) =>
                r.code === code ? { ...r, status: "cancelled", cancellable: false } : r,
              )
            : prev,
        );
      },
      rescheduleOrder: async (code, visit) => {
        const demo =
          session.status === "member" &&
          session.kind === "demo" &&
          clients.pickup.source === "live";
        const generation = sessionGen.current;
        const updated = await (demo ? demoPickup : clients.pickup).reschedulePickup(code, {
          day: visit.day,
          windowId: visit.windowId,
        });
        // An answer for a member who has since signed out changes nothing.
        if (generation !== sessionGen.current) return;
        const moved = {
          day: visit.day,
          dayLabel: dayLabel(visit.day),
          windowId: visit.windowId,
          windowLabel: updated?.windowLabel ?? visit.windowLabel,
          visitMissed: false,
          ...(updated
            ? {
                expiresAt: updated.expiresAt ?? null,
                cancellable: updated.cancellable,
                reschedulable: updated.reschedulable === true,
              }
            : {}),
        };
        setOrders((prev) => prev.map((o) => (o.code === code ? { ...o, ...moved } : o)));
        if (updated) {
          setServerRedemptions((prev) =>
            prev ? prev.map((r) => (r.code === code ? updated : r)) : prev,
          );
        }
      },
      refreshCatalog: refreshCatalogNow,
      balanceStale,
      refreshBalance: () => loadBalance(true),
      ordersStatus,
      retryOrders: () => setOrdersAttempt((n) => n + 1),
      wins,
      rewardsApi,
      data,
      reload: () => {
        setData(EMPTY);
        setAttempt((n) => n + 1);
      },
      demoData,
      session,
      isMember: session.status === "member",
      points,
      // Redemptions are still fixtures (p2.06), so spending points stays local for now.
      addPoints: (delta) => setPoints((p) => Math.max(0, p + delta)),
      startClaim,
      finishClaim,
      claimIsCurrent: (ticket) => ticket.session === sessionGen.current,
      setClaimBalance: (ticket, balance) => {
        if (ticket.session !== sessionGen.current || ticket.seq < claimApplied.current) {
          return false;
        }
        claimApplied.current = ticket.seq;
        applyBalance(balance);
        return true;
      },
      claimHeldCode: async () => {
        const code = takePendingScanCode();
        if (!code) return null;
        const ticket = startClaim();
        try {
          let res: ClaimResult;
          try {
            res = await clients.scan.claim(code);
          } catch {
            res = { ok: false, reason: "network" };
          }
          if (ticket.session !== sessionGen.current) return res;
          if (res.ok) {
            if (res.balance !== null && ticket.seq >= claimApplied.current) {
              claimApplied.current = ticket.seq;
              applyBalance(res.balance);
            }
          } else if (
            res.reason === "network" ||
            res.reason === "rate_limited" ||
            res.reason === "signed_out"
          ) {
            // Worth another try from the Scan tab; keep the code (in memory) unless a newer one
            // is already waiting.
            if (!peekPendingScanCode()) setPendingScanCode(code);
            // The claim client already cleared the tokens: show a visitor, not a member with none.
            if (res.reason === "signed_out") endSessionNow();
          }
          return res;
        } finally {
          // Only after this claim's own balance is applied: a reconcile it starts must be the
          // last word, not something this claim's older number then overwrites.
          finishClaim(ticket);
        }
      },
      setLiveMember: (account) => {
        supersedeRestore();
        nextSession();
        liveMember.current = true;
        setSession({ status: "member", kind: "live", account });
        // Verify carries no balance, so it comes from `/me`.
        if (typeof account.points_balance === "number") applyBalance(account.points_balance);
        else {
          applyBalance(0);
          loadBalance();
        }
      },
      updateLiveAccount: (account) =>
        setSession((current) =>
          current.status === "member" &&
          current.kind === "live" &&
          current.account.public_reference === account.public_reference
            ? {
                ...current,
                account: { ...account, points_balance: current.account.points_balance },
              }
            : current,
        ),
      setDemoMember: (on) => {
        supersedeRestore();
        resetMemberState();
        if (on) {
          setSession({ status: "member", kind: "demo" });
          setPoints(DEMO_MEMBER_POINTS);
        } else {
          setSession({ status: "visitor" });
          setPoints(0);
        }
      },
      signOut: async () => {
        supersedeRestore();
        if (session.status === "member" && session.kind === "live") await rewardsApi.signOut();
        resetMemberState();
        // Signing out on purpose drops a scanned code waiting to be claimed.
        setPendingScanCode(null);
        setSession({ status: "visitor" });
        setPoints(0);
      },
      // Clears both tokens so a reload can't restore it. A held scan code stays, so signing in
      // again still claims it.
      endSession: endSessionNow,
      notified,
      requestNotify: async (key, on) => {
        const target = parseNotifyKey(key);
        // The ref, not `session`, so a call right after Join (same render) already counts as the
        // live member. Nobody signed in, or a live session that just ended (`session` still shows
        // it until the next render): nothing to save it to.
        const live = liveMember.current;
        const demo = session.status === "member" && session.kind === "demo";
        if (target && !live && !demo) return "dropped";
        setNotified(key, on);
        // A demo drop, or the demo member: this device only.
        if (!target || !live) return "saved";
        const generation = sessionGen.current;
        const chains = notifyChains.current;
        const previous = chains.get(key) ?? { tail: Promise.resolve(), seq: 0 };
        const seq = previous.seq + 1;
        // It may have waited behind an earlier request: if the member changed meanwhile, sending it
        // now would save it to the next member's account, so it's dropped.
        const run = previous.tail.then(async () => {
          if (sessionGen.current !== generation) return "dropped" as const;
          await rewardsApi.setNotifyInterest(target, on);
          return "saved" as const;
        });
        chains.set(key, {
          tail: run.then(
            () => undefined,
            () => undefined,
          ),
          seq,
        });
        try {
          return await run;
        } catch (err) {
          // Signed out or in as someone else meanwhile: this answer belongs to the old session.
          if (sessionGen.current !== generation) return "dropped";
          // A later tap on this key already decided what the button shows.
          if (chains.get(key)?.seq === seq) setNotified(key, !on);
          if (err instanceof RewardsApiError && err.status === 401) endSessionNow();
          throw err;
        }
      },
      orders: mergeOrders(orders, serverRedemptions, data.catalog.items),
      addOrder: (order) => setOrders((prev) => [order, ...prev]),
      entries: mergeEntries(entries, serverRedemptions),
      heldCounts: heldCounts(orders, serverRedemptions, mergeEntries(entries, serverRedemptions)),
      // Only the signed-in member's own notice ever shows.
      notice: notice && notice.memberRef === liveAccountRef ? notice.text : null,
      noticeShown: () => {
        if (notice && notice.memberRef === liveAccountRef) commitNotice(notice);
      },
      dismissNotice: () => setNotice(null),
      addEntries: (itemId, n, code) =>
        setEntries((prev) =>
          prev.some((e) => e.code === code) ? prev : [...prev, { code, itemId, n }],
        ),
      dropOverride,
      setDropOverride,
      itemById: (id) => data.catalog.items.find((i) => i.id === id),
    };
  }, [
    restoring,
    hadStoredSession,
    supersedeRestore,
    clients,
    demoScan,
    rewardsApi,
    applyBalance,
    loadBalance,
    resetMemberState,
    endSessionNow,
    startClaim,
    finishClaim,
    data,
    session,
    points,
    notified,
    setNotified,
    orders,
    entries,
    serverRedemptions,
    wins,
    notice,
    liveAccountRef,
    ordersStatus,
    refreshCatalogNow,
    balanceStale,
    demoPickup,
    dropOverride,
  ]);

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Fri Dec 18" for a Guam calendar date (YYYY-MM-DD), without any time zone shift. */
function dayLabel(iso: string | null): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DOW[wd]} ${MONTHS[m - 1]} ${d}`;
}

/** Slice R4: a server pickup's visit fields, as the Your pickups card shows them. */
function visitFields(r: MemberRedemption) {
  return {
    storeId: r.storeId ?? null,
    storeAddress: r.storeAddress ?? null,
    day: r.day,
    windowId: r.windowId ?? null,
    reschedulable: r.reschedulable === true,
    visitMissed: r.visitMissed === true,
  };
}

/**
 * This session's bookings first, then the server's pickups that aren't already listed. Only
 * pickups still pending show; cancelled and expired ones drop off the list.
 */
function mergeOrders(
  local: PickupOrder[],
  server: MemberRedemption[] | null,
  items: RewardItem[],
): PickupOrder[] {
  const seen = new Set(local.map((o) => o.code));
  const fromServer: PickupOrder[] = [];
  for (const r of server ?? []) {
    if (r.kind !== "pickup" || seen.has(r.code) || r.status !== "pending_pickup") continue;
    // An item that left the public catalog still shows, from the redemption's own fields.
    const item: RewardItem = items.find((i) => i.id === r.itemId) ?? {
      id: r.itemId,
      name: r.itemName,
      shortName: r.itemShortName,
      points: r.itemPoints,
      category: "hats",
      image: {
        path: r.imagePath ?? "",
        ...(r.imageUrl ? { url: r.imageUrl } : {}),
        alt: r.imageAlt,
      },
    };
    fromServer.push({
      code: r.code,
      item,
      size: r.size,
      storeName: r.storeName ?? "",
      dayLabel: dayLabel(r.day),
      windowLabel: r.windowLabel ?? "",
      status: r.status,
      cancellable: r.cancellable,
      expiresAt: r.expiresAt,
      prize: r.prize === true,
      ...visitFields(r),
    });
  }
  // A pickup booked in this session takes its hold date, and (slice R4) its visit as the server
  // now has it (moved by the store, marked missed), from the server's copy once it's in.
  const byCode = new Map((server ?? []).map((r) => [r.code, r]));
  return [
    ...local
      .filter((o) => o.status !== "cancelled")
      .map((o) => {
        const r = byCode.get(o.code);
        if (!r) return o;
        const visit = r.day
          ? {
              ...visitFields(r),
              dayLabel: dayLabel(r.day),
              windowLabel: r.windowLabel ?? o.windowLabel,
              cancellable: r.cancellable,
            }
          : {};
        // The server's hold date wins: a store rebook or a rule change moves it.
        return { ...o, expiresAt: r.expiresAt ?? o.expiresAt, ...visit };
      }),
    ...fromServer,
  ];
}

/** Per item: waiting and collected pickups, plus drawing entries (what counts toward a limit). */
function heldCounts(
  local: PickupOrder[],
  server: MemberRedemption[] | null,
  entriesByItem: Record<string, number>,
): Record<string, number> {
  const pickups = new Map<string, string>();
  for (const r of server ?? []) {
    if (r.kind === "pickup" && (r.status === "pending_pickup" || r.status === "fulfilled"))
      pickups.set(r.code, r.itemId);
  }
  const known = new Set((server ?? []).map((r) => r.code));
  for (const o of local) {
    if (!known.has(o.code) && o.status !== "cancelled") pickups.set(o.code, o.item.id);
  }
  const out: Record<string, number> = { ...entriesByItem };
  for (const itemId of pickups.values()) out[itemId] = (out[itemId] ?? 0) + 1;
  return out;
}

/** Raffle entries per item, one count per confirmation code (the server's and this session's). */
function mergeEntries(
  local: { code: string; itemId: string; n: number }[],
  server: MemberRedemption[] | null,
): Record<string, number> {
  const byCode = new Map<string, { itemId: string; n: number }>();
  for (const r of server ?? []) {
    if (r.kind === "raffle_entry") byCode.set(r.code, { itemId: r.itemId, n: r.entries });
  }
  for (const e of local) if (!byCode.has(e.code)) byCode.set(e.code, e);
  const out: Record<string, number> = {};
  for (const { itemId, n } of byCode.values()) out[itemId] = (out[itemId] ?? 0) + n;
  return out;
}
