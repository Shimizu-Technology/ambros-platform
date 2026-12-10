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
import { createFixtureScanClient, type ScanClient } from "../data/claims";
import type { ClaimResult } from "../data/types";
import { createFixtureClients, type DataClients } from "../data/clients";
import { DEMO_MEMBER_POINTS } from "../data/fixtures";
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
  tokenStore,
  type ConsumerSummary,
  type RewardsApi,
} from "../lib/rewardsApi";
import { peekPendingScanCode, setPendingScanCode, takePendingScanCode } from "../lib/scanCode";

export interface PickupOrder {
  code: string;
  item: RewardItem;
  size: string | null;
  storeName: string;
  dayLabel: string;
  windowLabel: string;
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
  promotions: PromotionsPayload;
  catalog: Catalog;
  stores: PickupStore[];
}

const EMPTY: AppData = {
  status: "loading",
  eventsStatus: "loading",
  events: [],
  promotionsStatus: "loading",
  promotions: { drops: [], promotions: [], pastDrops: [] },
  catalog: { items: [], ladderIds: [], raffleIds: [], categories: [] },
  stores: [],
};

interface AppStateValue {
  /** True while a stored Rewards session is being restored on load. */
  restoring: boolean;
  clients: DataClients;
  /** The claim client for this session: live for members, the fixture for the demo member. */
  scanClient: ScanClient;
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
  setDemoMember: (on: boolean) => void;
  signOut: () => Promise<void>;
  /** The server ended the session (refresh refused): back to visitor, nothing sent. */
  endSession: () => void;
  notified: Set<string>;
  setNotified: (dropId: string, on: boolean) => void;
  orders: PickupOrder[];
  addOrder: (order: PickupOrder) => void;
  entries: Record<string, number>;
  addEntries: (itemId: string, n: number) => void;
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
  // The demo member's fixture claims exist only outside production (compiled out there).
  const demoScan = useMemo(
    () => (__PLATFORM_MODE__ !== "production" ? createFixtureScanClient() : null),
    [],
  );
  const [data, setData] = useState<AppData>(EMPTY);
  const [attempt, setAttempt] = useState(0);
  const [session, setSession] = useState<Session>(initialSession ?? { status: "visitor" });
  const [points, setPoints] = useState(
    initialSession?.status === "member" && initialSession.kind === "demo" ? DEMO_MEMBER_POINTS : 0,
  );
  const [notified, setNotifiedState] = useState<Set<string>>(() => new Set());
  const [orders, setOrders] = useState<PickupOrder[]>([]);
  const [entries, setEntries] = useState<Record<string, number>>({});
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
  const loadBalance = useCallback(() => {
    const version = balanceVersion.current;
    const generation = sessionGen.current;
    Promise.resolve()
      .then(() => rewardsApi.me())
      .then((account) => {
        if (
          typeof account?.points_balance === "number" &&
          balanceVersion.current === version &&
          sessionGen.current === generation
        ) {
          applyBalance(account.points_balance);
        }
      })
      .catch(() => {
        // The header keeps its last number; the next claim brings the real balance.
      });
  }, [rewardsApi, applyBalance]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([clients.catalog.getCatalog(), clients.pickup.listStores()])
      .then(([catalog, stores]) => {
        if (!cancelled) setData((prev) => ({ ...prev, status: "ready", catalog, stores }));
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
    setData((prev) => ({ ...prev, promotionsStatus: "loading" }));
    clients.promotions.getPromotions().then(
      (promotions) => {
        if (!cancelled) setData((prev) => ({ ...prev, promotionsStatus: "ready", promotions }));
      },
      () => {
        if (!cancelled) setData((prev) => ({ ...prev, promotionsStatus: "error" }));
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

  // A refresh token from earlier in this tab restores the live session. Screens that act for
  // the member on arrival (the /scan claim) wait until this settles.
  const [restoring, setRestoring] = useState(() => !initialSession && rewardsApi.available);
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || initialSession || !rewardsApi.available) return;
    restored.current = true;
    void rewardsApi
      .restore()
      .then((account) => {
        if (account) {
          setSession({ status: "member", kind: "live", account });
          if (typeof account.points_balance === "number") applyBalance(account.points_balance);
        }
      })
      .finally(() => setRestoring(false));
  }, [rewardsApi, initialSession, applyBalance]);

  const resetMemberState = useCallback(() => {
    balanceVersion.current += 1;
    nextSession();
    // Not a live member any more (until setLiveMember), so no reconcile runs for this session.
    liveMember.current = false;
    setNotifiedState(new Set());
    setOrders([]);
    setEntries({});
  }, []);

  /** The server ended the session: clear both tokens and go back to visitor. */
  const endSessionNow = useCallback(() => {
    tokenStore.clear();
    resetMemberState();
    setSession({ status: "visitor" });
    setPoints(0);
  }, [resetMemberState]);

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
      if (liveMember.current) loadBalance();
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
      clients,
      scanClient:
        demoScan &&
        session.status === "member" &&
        session.kind === "demo" &&
        clients.scan.source === "live"
          ? demoScan
          : clients.scan,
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
      setDemoMember: (on) => {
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
      setNotified: (dropId, on) =>
        setNotifiedState((prev) => {
          const next = new Set(prev);
          if (on) next.add(dropId);
          else next.delete(dropId);
          return next;
        }),
      orders,
      addOrder: (order) => setOrders((prev) => [order, ...prev]),
      entries,
      addEntries: (itemId, n) =>
        setEntries((prev) => ({ ...prev, [itemId]: (prev[itemId] ?? 0) + n })),
      dropOverride,
      setDropOverride,
      itemById: (id) => data.catalog.items.find((i) => i.id === id),
    };
  }, [
    restoring,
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
    orders,
    entries,
    dropOverride,
  ]);

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}
