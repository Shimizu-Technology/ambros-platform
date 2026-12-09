import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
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
import { createRewardsApi, type ConsumerSummary, type RewardsApi } from "../lib/rewardsApi";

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

export interface AppData {
  status: "loading" | "ready" | "error";
  events: CurrentEvent[];
  promotions: PromotionsPayload;
  catalog: Catalog;
  stores: PickupStore[];
}

const EMPTY: AppData = {
  status: "loading",
  events: [],
  promotions: { drops: [], promotions: [], pastDrops: [] },
  catalog: { items: [], ladderIds: [], raffleIds: [], categories: [] },
  stores: [],
};

interface AppStateValue {
  /** True while a stored Rewards session is being restored on load. */
  restoring: boolean;
  clients: DataClients;
  rewardsApi: RewardsApi;
  data: AppData;
  reload: () => void;
  /** True when any screen shows fixture data (drives the demo-data label). */
  demoData: boolean;
  session: Session;
  isMember: boolean;
  points: number;
  addPoints: (delta: number) => void;
  setLiveMember: (account: ConsumerSummary) => void;
  setDemoMember: (on: boolean) => void;
  signOut: () => Promise<void>;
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

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      clients.events.listEvents(),
      clients.promotions.getPromotions(),
      clients.catalog.getCatalog(),
      clients.pickup.listStores(),
    ])
      .then(([events, promotions, catalog, stores]) => {
        if (!cancelled) setData({ status: "ready", events, promotions, catalog, stores });
      })
      .catch(() => {
        if (!cancelled) setData((prev) => ({ ...prev, status: "error" }));
      });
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
        if (account) setSession({ status: "member", kind: "live", account });
      })
      .finally(() => setRestoring(false));
  }, [rewardsApi, initialSession]);

  const resetMemberState = () => {
    setNotifiedState(new Set());
    setOrders([]);
    setEntries({});
  };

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
      rewardsApi,
      data,
      reload: () => {
        setData(EMPTY);
        setAttempt((n) => n + 1);
      },
      demoData,
      session,
      isMember: session.status === "member",
      // Points come from the QR-claim ledger in p2.05; until then the balance is a demo balance.
      points,
      addPoints: (delta) => setPoints((p) => Math.max(0, p + delta)),
      setLiveMember: (account) => {
        setSession({ status: "member", kind: "live", account });
        setPoints(0);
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
        setSession({ status: "visitor" });
        setPoints(0);
      },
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
    rewardsApi,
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
