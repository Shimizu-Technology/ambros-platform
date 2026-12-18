// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFixtureClients, type DataClients } from "../data/clients";
import { DEMO_MEMBER_POINTS } from "../data/fixtures";
import { tokenStore, type ConsumerSummary, type RewardsApi } from "../lib/rewardsApi";
import { AppStateProvider, useAppState } from "./AppState";

// A returning member's on-load restore is held until the first screen is up (AppState). An
// explicit session change during the hold, or while the restore is out, wins: the restore never
// starts, or its late answer is dropped (synthetic accounts only).

afterEach(() => {
  cleanup();
  tokenStore.clear();
  tokenStore.writeHint(false);
});

const account = (ref: string, points: number): ConsumerSummary => ({
  public_reference: ref,
  status: "active",
  phone_masked: "•••-•••-0000",
  age_verified: true,
  sms_marketing_opt_in: false,
  email: null,
  email_verified: false,
  email_marketing_opt_in: false,
  points_balance: points,
  reopened_at: null,
  won_at: null,
  notify_notice: null,
});
const A = account("CGR-SYNTHETICA", 10);
const B = account("CGR-SYNTHETICB", 500);

function deferred<T>() {
  let resolve: (v: T) => void = () => {};
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

function fakeApi(restore: RewardsApi["restore"]) {
  return {
    available: true,
    restore: vi.fn(restore),
    me: vi.fn(async () => A),
    notifyInterests: vi.fn(async () => []),
    signOut: vi.fn(async () => undefined),
  } as unknown as RewardsApi & { restore: ReturnType<typeof vi.fn> };
}

let app: ReturnType<typeof useAppState>;
function Probe() {
  app = useAppState();
  const s = app.session;
  const who =
    s.status === "visitor" ? "visitor" : s.kind === "demo" ? "demo" : s.account.public_reference;
  return (
    <p data-testid="who">
      {who} restoring={String(app.restoring)} points={app.points}
    </p>
  );
}

function mount(api: RewardsApi, clients: DataClients = createFixtureClients()) {
  render(
    <AppStateProvider clients={clients} rewardsApi={api}>
      <main id="main">
        <Probe />
      </main>
    </AppStateProvider>,
  );
}

/** Clients whose promotions feed waits, so the restore stays held. */
function slowFeed() {
  const clients = createFixtureClients();
  const feed = deferred<Awaited<ReturnType<DataClients["promotions"]["getPromotions"]>>>();
  const base = clients.promotions;
  clients.promotions = { ...base, getPromotions: vi.fn(() => feed.promise) };
  return { clients, release: async () => feed.resolve(await base.getPromotions()) };
}

const who = () => screen.getByTestId("who").textContent;

describe("the on-load restore and explicit session changes", () => {
  it("a device with no stored session isn't held: nothing waits for a restore", async () => {
    const api = fakeApi(async () => null);
    const { clients } = slowFeed();
    mount(api, clients);
    expect(who()).toContain("restoring=false");
    await waitFor(() => expect(api.restore).toHaveBeenCalledTimes(1));
  });

  it("signing in during the hold cancels the restore: no stray refresh or /me later", async () => {
    tokenStore.writeHint(true);
    const api = fakeApi(async () => B);
    const { clients, release } = slowFeed();
    mount(api, clients);
    expect(who()).toContain("restoring=true");
    act(() => app.setLiveMember(A));
    expect(who()).toBe("CGR-SYNTHETICA restoring=false points=10");
    await act(release);
    await new Promise((r) => setTimeout(r, 100));
    expect(api.restore).not.toHaveBeenCalled();
    expect(who()).toBe("CGR-SYNTHETICA restoring=false points=10");
  });

  it("sign in during the wait, then the restore resolves with a different account: ignored", async () => {
    tokenStore.writeHint(true);
    const out = deferred<ConsumerSummary | null>();
    const api = fakeApi(() => out.promise);
    mount(api);
    await waitFor(() => expect(api.restore).toHaveBeenCalledTimes(1));
    act(() => app.setLiveMember(A));
    await act(async () => out.resolve(B));
    expect(who()).toBe("CGR-SYNTHETICA restoring=false points=10");
  });

  it("signing out while the restore is out: its late answer doesn't sign anyone back in", async () => {
    tokenStore.writeHint(true);
    const out = deferred<ConsumerSummary | null>();
    const api = fakeApi(() => out.promise);
    mount(api);
    await waitFor(() => expect(api.restore).toHaveBeenCalledTimes(1));
    await act(() => app.signOut());
    expect(who()).toBe("visitor restoring=false points=0");
    await act(async () => out.resolve(B));
    expect(who()).toBe("visitor restoring=false points=0");
  });

  it("signing out during the hold: the restore never starts", async () => {
    tokenStore.writeHint(true);
    const api = fakeApi(async () => B);
    const { clients, release } = slowFeed();
    mount(api, clients);
    await act(() => app.signOut());
    await act(release);
    await new Promise((r) => setTimeout(r, 100));
    expect(api.restore).not.toHaveBeenCalled();
    expect(who()).toBe("visitor restoring=false points=0");
  });

  it("the demo member during the hold, or while the restore is out, isn't replaced by it", async () => {
    tokenStore.writeHint(true);
    const held = fakeApi(async () => B);
    const { clients, release } = slowFeed();
    mount(held, clients);
    act(() => app.setDemoMember(true));
    await act(release);
    await new Promise((r) => setTimeout(r, 100));
    expect(held.restore).not.toHaveBeenCalled();
    expect(who()).toBe(`demo restoring=false points=${DEMO_MEMBER_POINTS}`);
    cleanup();

    const out = deferred<ConsumerSummary | null>();
    const inFlight = fakeApi(() => out.promise);
    mount(inFlight);
    await waitFor(() => expect(inFlight.restore).toHaveBeenCalledTimes(1));
    act(() => app.setDemoMember(true));
    await act(async () => out.resolve(B));
    expect(who()).toBe(`demo restoring=false points=${DEMO_MEMBER_POINTS}`);
  });

  it("a returning member is restored once the hold ends, even if a feed never answers", async () => {
    tokenStore.writeHint(true);
    const api = fakeApi(async () => B);
    const { clients } = slowFeed();
    mount(api, clients);
    await waitFor(() => expect(who()).toBe("CGR-SYNTHETICB restoring=false points=500"), {
      timeout: 3000,
    });
  });
});
