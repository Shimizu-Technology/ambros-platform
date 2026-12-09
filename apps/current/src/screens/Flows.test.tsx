// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import type { ScanClient } from "../data/claims";
import type { ClaimResult } from "../data/types";
import { createFixtureClients, type DataClients } from "../data/clients";
import { EventMarker } from "../flows/EventSheet";
import type { CurrentEvent } from "../data/types";
import { RewardsApiError, tokenStore, type RewardsApi } from "../lib/rewardsApi";
import { peekPendingScanCode, setPendingScanCode } from "../lib/scanCode";
import type { Session } from "../state/AppState";

afterEach(() => {
  cleanup();
  setPendingScanCode(null);
  tokenStore.clear();
});

const DEMO: Session = { status: "member", kind: "demo" };

function api(overrides: Partial<RewardsApi> = {}): RewardsApi {
  const sent = {
    status: "otp_sent" as const,
    message: "",
    preview_mode: true,
    expires_in_seconds: 600,
  };
  return {
    available: true,
    signup: vi.fn(async () => sent),
    requestCode: vi.fn(async () => sent),
    verify: vi.fn(),
    restore: vi.fn(async () => null),
    me: vi.fn(),
    refresh: vi.fn(async () => "ended" as const),
    signOut: vi.fn(async () => undefined),
    ...overrides,
  } as RewardsApi;
}

function renderApp(
  path: string,
  opts: { session?: Session; clients?: DataClients; rewardsApi?: RewardsApi } = {},
) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App
        initialSession={opts.session}
        clients={opts.clients}
        rewardsApi={opts.rewardsApi ?? api()}
      />
    </MemoryRouter>,
  );
}

describe("Notify me and Join copy (TCPA)", () => {
  it("sends a visitor to Join with the SMS opt-in unchecked and no promise of a text", async () => {
    renderApp("/");
    fireEvent.click(await screen.findByTestId("notify-me"));
    const form = await screen.findByTestId("join-form");
    const boxes = within(form).getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes[1]!.checked).toBe(false);
    expect(form.textContent).toContain("we’ll save your interest in the drop");
    // The only text promised is the sign-in code; nothing about the drop.
    expect(form.textContent).not.toMatch(/text you when|let you know|on the list/i);
  });

  it("links Terms and Privacy from Join", async () => {
    renderApp("/rewards");
    fireEvent.click(await screen.findByRole("button", { name: "Join, it’s free" }));
    const form = await screen.findByTestId("join-form");
    expect(within(form).getByRole("link", { name: "Terms" }).getAttribute("href")).toBe("/terms");
    expect(within(form).getByRole("link", { name: "Privacy Policy" }).getAttribute("href")).toBe(
      "/privacy",
    );
  });

  it("Change on the code step goes back to sign-in when that is where it came from", async () => {
    renderApp("/rewards");
    fireEvent.click(await screen.findByRole("button", { name: "Join, it’s free" }));
    fireEvent.click(await screen.findByRole("button", { name: "Already a member? Sign in" }));
    const signin = await screen.findByTestId("join-signin");
    fireEvent.change(within(signin).getByLabelText("Mobile number"), {
      target: { value: "6710000000" },
    });
    fireEvent.click(within(signin).getByRole("button", { name: "Text me a code" }));
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    expect(await screen.findByTestId("join-signin")).toBeTruthy();
  });
});

describe("async failures are shown inline", () => {
  it("a failed raffle entry shows a message and spends no points", async () => {
    const clients = createFixtureClients();
    clients.pickup.enterRaffle = vi.fn(async () => Promise.reject(new Error("down")));
    renderApp("/rewards", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("rung-raffle-canopy"));
    const detail = await screen.findByTestId("item-detail");
    fireEvent.click(within(detail).getByRole("button", { name: /Enter/ }));
    expect(await within(detail).findByText(/We couldn’t enter you in the draw/)).toBeTruthy();
    expect(within(screen.getByTestId("site-header")).getByText("85")).toBeTruthy();
  });

  it("a failed Notify me rolls back to Notify me", async () => {
    const clients = createFixtureClients();
    clients.promotions.requestDropNotify = vi.fn(async () => Promise.reject(new Error("down")));
    renderApp("/", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("notify-me"));
    await waitFor(() => expect(screen.getByTestId("notify-me")).toBeTruthy());
  });
});

describe("Scan claims a captured code once the session and data are ready", () => {
  it("shows a format error for a malformed code", async () => {
    setPendingScanCode("NOT-A-CODE");
    renderApp("/scan", { session: DEMO });
    expect(await screen.findByText("Check the code")).toBeTruthy();
  });

  it("earns once, then reports the same code as already scanned", async () => {
    const clients = createFixtureClients();
    setPendingScanCode("7K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A");
    renderApp("/scan", { session: DEMO, clients });
    expect(await screen.findByTestId("scan-result")).toBeTruthy();
    expect(await clients.scan.claim("7K2M9QXR4HTW3N8DPZ6V1BC5JE0A")).toMatchObject({
      replayed: true,
    });
  });

  it("waits for a stored session to finish restoring before it claims", async () => {
    let finish: (v: null) => void = () => {};
    const restore = vi.fn(() => new Promise<null>((r) => (finish = r)));
    setPendingScanCode("7K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A");
    renderApp("/scan", { rewardsApi: api({ restore }) });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId("join-form")).toBeNull();
    finish(null);
    expect(await screen.findByTestId("join-form")).toBeTruthy();
  });
});

describe("Scan with live claims", () => {
  const CODE = "7K2M9QXR4HTW3N8DPZ6V1BC5JE0A";
  const account = {
    public_reference: "cg_t",
    status: "active",
    phone_masked: "•••-•••-0000",
    age_verified: true,
    sms_marketing_opt_in: false,
    points_balance: null,
  };

  function liveClients(claim: ScanClient["claim"]) {
    const clients = createFixtureClients();
    clients.scan = {
      source: "live",
      label: "test-live",
      accepts: (c) => c.replace(/[^A-Za-z0-9]/g, "").length === 28,
      claim: vi.fn(claim),
    };
    return clients;
  }

  const headerPoints = () =>
    within(screen.getByTestId("site-header")).getByRole("link", { name: /points, open Rewards/ });

  it("a restored member's balance comes from /me, then from the claim", async () => {
    const clients = liveClients(async () => ({
      ok: true,
      points: 25,
      balance: 160,
      replayed: false,
    }));
    const rewardsApi = api({
      restore: vi.fn(async () => ({ ...account, points_balance: 135 })),
    });
    setPendingScanCode(CODE);
    renderApp("/scan", { clients, rewardsApi });
    expect(await screen.findByTestId("scan-result")).toBeTruthy();
    // The count-up runs from the real earned points (the settled text is for screen readers).
    expect(screen.getByText("Plus 25 points")).toBeTruthy();
    expect(clients.scan.claim).toHaveBeenCalledWith(CODE);
    await waitFor(() => expect(headerPoints().textContent).toContain("160"));
    // Live members don't get the simulated-camera shutter.
    expect(screen.queryByTestId("scan-shutter")).toBeNull();
  });

  it("keeps a visitor's code through a closed Join, then claims it once they're in", async () => {
    const clients = liveClients(async () => ({
      ok: true,
      points: 10,
      balance: 10,
      replayed: false,
    }));
    const rewardsApi = api({
      verify: vi.fn(async () => account),
      me: vi.fn(async () => ({ ...account, points_balance: 0 })),
    });
    setPendingScanCode(CODE);
    renderApp("/scan", { clients, rewardsApi });
    expect(await screen.findByTestId("join-form")).toBeTruthy();
    fireEvent.click(within(screen.getByTestId("sheet")).getByRole("button", { name: "Close" }));
    const held = await screen.findByTestId("scan-held");
    expect(clients.scan.claim).not.toHaveBeenCalled();

    fireEvent.click(within(held).getByRole("button", { name: "Join or sign in" }));
    fireEvent.click(await screen.findByRole("button", { name: "Already a member? Sign in" }));
    const signin = await screen.findByTestId("join-signin");
    fireEvent.change(within(signin).getByLabelText("Mobile number"), {
      target: { value: "6710000000" },
    });
    fireEvent.click(within(signin).getByRole("button", { name: "Text me a code" }));
    fireEvent.change(await screen.findByLabelText("6-digit code"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    expect(await screen.findByTestId("scan-result")).toBeTruthy();
    expect(clients.scan.claim).toHaveBeenCalledTimes(1);
    expect(clients.scan.claim).toHaveBeenCalledWith(CODE);
    expect(screen.getByText("Your first points are in")).toBeTruthy();
    expect(screen.queryByTestId("join-done")).toBeNull();
    await waitFor(() => expect(headerPoints().textContent).toContain("10"));
  });

  it("an ended session clears the tokens, holds the code and opens Sign in", async () => {
    const clients = liveClients(async () => ({ ok: false, reason: "signed_out" }));
    const rewardsApi = api({ restore: vi.fn(async () => ({ ...account, points_balance: 40 })) });
    tokenStore.set("acc-ended", "cgr_stub_ended");
    setPendingScanCode(CODE);
    renderApp("/scan", { clients, rewardsApi });
    const signin = await screen.findByTestId("join-signin");
    expect(within(signin).getByTestId("signin-lead").textContent).toContain(
      "Your session ended. Sign in again",
    );
    expect(await screen.findByTestId("scan-held")).toBeTruthy();
    expect(peekPendingScanCode()).toBe(CODE);
    expect(tokenStore.access).toBeNull();
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBeNull();
    expect(
      within(screen.getByTestId("site-header")).getByRole("button", { name: "Join" }),
    ).toBeTruthy();
  });

  it("under 21 drops the held code", async () => {
    const clients = liveClients(async () => ({ ok: false, reason: "network" }));
    const rewardsApi = api({
      signup: vi.fn(async () => Promise.reject(new RewardsApiError("under_21", 422))),
    });
    setPendingScanCode(CODE);
    renderApp("/scan", { clients, rewardsApi });
    const form = await screen.findByTestId("join-form");
    fireEvent.change(within(form).getByLabelText("Mobile number"), {
      target: { value: "6710000000" },
    });
    fireEvent.change(within(form).getByLabelText("Month, 2 digits"), { target: { value: "06" } });
    fireEvent.change(within(form).getByLabelText("Day, 2 digits"), { target: { value: "15" } });
    fireEvent.change(within(form).getByLabelText("Year, 4 digits"), { target: { value: "2010" } });
    fireEvent.click(within(form).getAllByRole("checkbox")[0]!);
    fireEvent.click(within(form).getByRole("button", { name: "Text me a code" }));
    expect(await screen.findByTestId("join-under-21")).toBeTruthy();
    expect(peekPendingScanCode()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to browsing" }));
    await waitFor(() => expect(screen.queryByTestId("scan-held")).toBeNull());
    expect(clients.scan.claim).not.toHaveBeenCalled();
  });

  it("the typed-code sheet takes only the 28-character printed code on live claims", async () => {
    const clients = liveClients(async () => ({
      ok: true,
      points: 10,
      balance: 50,
      replayed: false,
    }));
    const rewardsApi = api({ restore: vi.fn(async () => ({ ...account, points_balance: 40 })) });
    renderApp("/scan", { clients, rewardsApi });
    fireEvent.click(await screen.findByRole("button", { name: "Type the code instead" }));
    const sheet = await screen.findByTestId("code-sheet");
    const field = within(sheet).getByLabelText("12-pack code") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "ABC-DEF-GHJ" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Add my points" }));
    expect(within(sheet).getByRole("alert").textContent).toContain("28 letters and numbers");
    expect(clients.scan.claim).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "7K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Add my points" }));
    expect(await screen.findByTestId("scan-result")).toBeTruthy();
    expect(clients.scan.claim).toHaveBeenCalledTimes(1);
    expect(field.value).toBe("");
  });

  /** Signs in through the Join sheet's Sign in step (the sheet must be open on Join). */
  async function signInThroughSheet() {
    fireEvent.click(await screen.findByRole("button", { name: "Already a member? Sign in" }));
    const signin = await screen.findByTestId("join-signin");
    fireEvent.change(within(signin).getByLabelText("Mobile number"), {
      target: { value: "6710000000" },
    });
    fireEvent.click(within(signin).getByRole("button", { name: "Text me a code" }));
    fireEvent.change(await screen.findByLabelText("6-digit code"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
  }

  it("a held code is claimed when the visitor joins from an item instead", async () => {
    const clients = liveClients(async () => ({
      ok: true,
      points: 10,
      balance: 10,
      replayed: false,
    }));
    const rewardsApi = api({
      verify: vi.fn(async () => account),
      me: vi.fn(async () => ({ ...account, points_balance: 0 })),
    });
    setPendingScanCode(CODE); // scanned earlier, Join closed, then wandered to Rewards
    renderApp("/rewards", { clients, rewardsApi });
    fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
    fireEvent.click(await screen.findByRole("button", { name: /Join Rewards to redeem/ }));
    await signInThroughSheet();
    expect(await screen.findByRole("button", { name: "Back to the item" })).toBeTruthy();
    await waitFor(() => expect(clients.scan.claim).toHaveBeenCalledWith(CODE));
    expect(clients.scan.claim).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(headerPoints().textContent).toContain("10"));
    expect(peekPendingScanCode()).toBeNull();
  });

  it("a held code is claimed when the visitor joins from Notify me, and interest is saved", async () => {
    const clients = liveClients(async () => ({ ok: false, reason: "network" }));
    const notify = vi.fn(async () => ({ status: "recorded" as const }));
    clients.promotions.requestDropNotify = notify;
    const rewardsApi = api({ verify: vi.fn(async () => account) });
    setPendingScanCode(CODE);
    renderApp("/", { clients, rewardsApi });
    fireEvent.click(await screen.findByTestId("notify-me"));
    await signInThroughSheet();
    expect(await screen.findByTestId("join-done")).toBeTruthy();
    await waitFor(() => expect(clients.scan.claim).toHaveBeenCalledWith(CODE));
    expect(notify).toHaveBeenCalledTimes(1);
    // A network failure keeps the code for the Scan tab.
    await waitFor(() => expect(peekPendingScanCode()).toBe(CODE));
  });

  it("an older claim answering late never rolls the balance back", async () => {
    let finishFirst: (r: ClaimResult) => void = () => {};
    const replies: Array<() => Promise<ClaimResult>> = [
      () => new Promise<ClaimResult>((r) => (finishFirst = r)),
      async () => ({ ok: true, points: 10, balance: 120, replayed: false }),
    ];
    const clients = liveClients(async () => replies.shift()!());
    const rewardsApi = api({ restore: vi.fn(async () => ({ ...account, points_balance: 100 })) });
    setPendingScanCode(CODE);
    renderApp("/scan", { clients, rewardsApi });
    await waitFor(() => expect(clients.scan.claim).toHaveBeenCalledTimes(1));
    // Leave Scan while the first claim is out, come back, claim another code.
    fireEvent.click(within(screen.getByRole("navigation", { name: "Tabs" })).getByText("Rewards"));
    fireEvent.click(within(screen.getByRole("navigation", { name: "Tabs" })).getByText("Scan"));
    fireEvent.click(await screen.findByRole("button", { name: "Type the code instead" }));
    const sheet = await screen.findByTestId("code-sheet");
    fireEvent.change(within(sheet).getByLabelText("12-pack code"), {
      target: { value: "9K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A" },
    });
    fireEvent.click(within(sheet).getByRole("button", { name: "Add my points" }));
    await waitFor(() => expect(headerPoints().textContent).toContain("120"));
    finishFirst({ ok: true, points: 10, balance: 110, replayed: false });
    await new Promise((r) => setTimeout(r, 20));
    expect(headerPoints().textContent).toContain("120");
  });

  it.each<[string, ClaimResult]>([
    ["a late success", { ok: true, points: 10, balance: 999, replayed: false }],
    ["a late signed_out", { ok: false, reason: "signed_out" }],
  ])("%s from before sign-out doesn't touch the next member's session", async (_label, late) => {
    let finishFirst: (r: ClaimResult) => void = () => {};
    const clients = liveClients(() => new Promise<ClaimResult>((r) => (finishFirst = r)));
    const rewardsApi = api({
      restore: vi.fn(async () => ({ ...account, points_balance: 100 })),
      verify: vi.fn(async () => account),
      me: vi.fn(async () => ({ ...account, points_balance: 0 })),
    });
    setPendingScanCode(CODE);
    renderApp("/scan", { clients, rewardsApi });
    await waitFor(() => expect(clients.scan.claim).toHaveBeenCalledTimes(1));
    fireEvent.click(within(screen.getByRole("navigation", { name: "Tabs" })).getByText("Rewards"));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    fireEvent.click(await screen.findByRole("button", { name: "Join, it’s free" }));
    await signInThroughSheet();
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    await waitFor(() => expect(headerPoints().textContent).toContain("0"));
    tokenStore.set("acc-member-b", "cgr_stub_b");

    finishFirst(late);
    await new Promise((r) => setTimeout(r, 30));
    // Still member B, with B's balance and tokens: the old claim changed nothing.
    expect(headerPoints().textContent).toMatch(/^0/);
    expect(screen.queryByTestId("join-signin")).toBeNull();
    expect(tokenStore.access).toBe("acc-member-b");
  });

  it("overlapping claims settle on the ledger balance, whatever order they answer in", async () => {
    // The server ran B (100 → 110) before A (110 → 120), but A was started first. A's answer
    // (seq 1) arrives after B's (seq 2), so the ordering check keeps 110 until the reconcile.
    let finishA: (r: ClaimResult) => void = () => {};
    let finishB: (r: ClaimResult) => void = () => {};
    const replies: Array<() => Promise<ClaimResult>> = [
      () => new Promise<ClaimResult>((r) => (finishA = r)),
      () => new Promise<ClaimResult>((r) => (finishB = r)),
    ];
    const clients = liveClients(() => replies.shift()!());
    const me = vi.fn(async () => ({ ...account, points_balance: 120 }));
    const rewardsApi = api({
      restore: vi.fn(async () => ({ ...account, points_balance: 100 })),
      me,
    });
    setPendingScanCode(CODE);
    renderApp("/scan", { clients, rewardsApi });
    await waitFor(() => expect(clients.scan.claim).toHaveBeenCalledTimes(1));
    fireEvent.click(within(screen.getByRole("navigation", { name: "Tabs" })).getByText("Rewards"));
    fireEvent.click(within(screen.getByRole("navigation", { name: "Tabs" })).getByText("Scan"));
    fireEvent.click(await screen.findByRole("button", { name: "Type the code instead" }));
    const sheet = await screen.findByTestId("code-sheet");
    fireEvent.change(within(sheet).getByLabelText("12-pack code"), {
      target: { value: "9K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A" },
    });
    fireEvent.click(within(sheet).getByRole("button", { name: "Add my points" }));
    await waitFor(() => expect(clients.scan.claim).toHaveBeenCalledTimes(2));

    finishB({ ok: true, points: 10, balance: 110, replayed: false });
    await waitFor(() => expect(headerPoints().textContent).toContain("110"));
    expect(me).not.toHaveBeenCalled();
    finishA({ ok: true, points: 10, balance: 120, replayed: false });
    await waitFor(() => expect(headerPoints().textContent).toContain("120"));
    expect(me).toHaveBeenCalledTimes(1);
  });

  it("a background claim settling last applies its balance before the reconcile runs", async () => {
    // H: the held code, claimed in the background after an item Join (starts first).
    // S: a code typed on the Scan tab while H is still out (overlaps, settles first, no balance).
    // H then settles with 110. Its balance must land before the /me reconcile, whose 120 (the
    // ledger after both) is the final word.
    let finishH: (r: ClaimResult) => void = () => {};
    let finishS: (r: ClaimResult) => void = () => {};
    const replies: Array<() => Promise<ClaimResult>> = [
      () => new Promise<ClaimResult>((r) => (finishH = r)),
      () => new Promise<ClaimResult>((r) => (finishS = r)),
    ];
    const clients = liveClients(() => replies.shift()!());
    let ledger = 0;
    const me = vi.fn(async () => ({ ...account, points_balance: ledger }));
    const rewardsApi = api({ verify: vi.fn(async () => account), me });
    setPendingScanCode(CODE);
    renderApp("/rewards", { clients, rewardsApi });
    fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
    fireEvent.click(await screen.findByRole("button", { name: /Join Rewards to redeem/ }));
    await signInThroughSheet();
    await waitFor(() => expect(clients.scan.claim).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(me).toHaveBeenCalledTimes(1)); // the post-verify balance load
    fireEvent.click(within(screen.getByTestId("sheet")).getByRole("button", { name: "Close" }));

    fireEvent.click(within(screen.getByRole("navigation", { name: "Tabs" })).getByText("Scan"));
    fireEvent.click(await screen.findByRole("button", { name: "Type the code instead" }));
    const sheet = await screen.findByTestId("code-sheet");
    fireEvent.change(within(sheet).getByLabelText("12-pack code"), {
      target: { value: "9K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A" },
    });
    fireEvent.click(within(sheet).getByRole("button", { name: "Add my points" }));
    await waitFor(() => expect(clients.scan.claim).toHaveBeenCalledTimes(2));

    finishS({ ok: false, reason: "rate_limited" });
    expect(await screen.findByText("Too many tries")).toBeTruthy();
    expect(me).toHaveBeenCalledTimes(1);

    ledger = 120;
    finishH({ ok: true, points: 10, balance: 110, replayed: false });
    await waitFor(() => expect(me).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(headerPoints().textContent).toContain("120"));
    await new Promise((r) => setTimeout(r, 20));
    expect(headerPoints().textContent).toContain("120");
  });

  it("a new member's reconcile doesn't wait on the previous member's abandoned claim", async () => {
    // Member A's claim never answers. A signs out, B signs in and makes two overlapping
    // claims. Once both of B's settle, B's balance reconciles from /me.
    let finishB1: (r: ClaimResult) => void = () => {};
    let finishB2: (r: ClaimResult) => void = () => {};
    const replies: Array<() => Promise<ClaimResult>> = [
      () => new Promise<ClaimResult>(() => {}), // A's, abandoned
      () => new Promise<ClaimResult>((r) => (finishB1 = r)),
      () => new Promise<ClaimResult>((r) => (finishB2 = r)),
    ];
    const clients = liveClients(() => replies.shift()!());
    let ledger = 0;
    const me = vi.fn(async () => ({ ...account, points_balance: ledger }));
    const rewardsApi = api({
      restore: vi.fn(async () => ({ ...account, points_balance: 100 })),
      verify: vi.fn(async () => account),
      me,
    });
    setPendingScanCode(CODE);
    renderApp("/scan", { clients, rewardsApi });
    await waitFor(() => expect(clients.scan.claim).toHaveBeenCalledTimes(1));
    const tabs = () => within(screen.getByRole("navigation", { name: "Tabs" }));
    fireEvent.click(tabs().getByText("Rewards"));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    fireEvent.click(await screen.findByRole("button", { name: "Join, it’s free" }));
    await signInThroughSheet();
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    await waitFor(() => expect(me).toHaveBeenCalledTimes(1)); // B's post-verify load

    const typeCode = async (value: string) => {
      fireEvent.click(tabs().getByText("Rewards"));
      fireEvent.click(tabs().getByText("Scan"));
      fireEvent.click(await screen.findByRole("button", { name: "Type the code instead" }));
      const sheet = await screen.findByTestId("code-sheet");
      fireEvent.change(within(sheet).getByLabelText("12-pack code"), { target: { value } });
      fireEvent.click(within(sheet).getByRole("button", { name: "Add my points" }));
    };
    await typeCode("9K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A");
    await waitFor(() => expect(clients.scan.claim).toHaveBeenCalledTimes(2));
    await typeCode("8K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A");
    await waitFor(() => expect(clients.scan.claim).toHaveBeenCalledTimes(3));

    ledger = 20;
    finishB2({ ok: true, points: 10, balance: 20, replayed: false });
    finishB1({ ok: true, points: 10, balance: 10, replayed: false });
    await waitFor(() => expect(me).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(headerPoints().textContent).toContain("20"));
  });

  it("an ended session during a background claim goes back to visitor and keeps the code", async () => {
    const clients = liveClients(async () => ({ ok: false, reason: "signed_out" }));
    const rewardsApi = api({ verify: vi.fn(async () => account) });
    setPendingScanCode(CODE);
    renderApp("/rewards", { clients, rewardsApi });
    fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
    fireEvent.click(await screen.findByRole("button", { name: /Join Rewards to redeem/ }));
    await signInThroughSheet();
    await waitFor(() => expect(clients.scan.claim).toHaveBeenCalledWith(CODE));
    await waitFor(() =>
      expect(
        within(screen.getByTestId("site-header")).getByRole("button", { name: "Join" }),
      ).toBeTruthy(),
    );
    expect(peekPendingScanCode()).toBe(CODE);
    expect(tokenStore.access).toBeNull();
    expect(sessionStorage.getItem("cg_rewards_refresh_v1")).toBeNull();
  });

  it("the demo member keeps fixture claims and points even when claims are live", async () => {
    const clients = liveClients(async () => ({ ok: false, reason: "network" }));
    renderApp("/scan", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("scan-shutter"));
    expect(await screen.findByTestId("scan-result")).toBeTruthy();
    expect(clients.scan.claim).not.toHaveBeenCalled();
    await waitFor(() => expect(headerPoints().textContent).toContain("95"));
  });
});

describe("EventMarker", () => {
  it("always shows 21+ on an alcohol event, even a drop event", () => {
    const event = { adultOnly: true, isDrop: true, isFree: true } as CurrentEvent;
    render(<EventMarker event={event} />);
    expect(screen.getByText("21+")).toBeTruthy();
    expect(screen.queryByText("Drop")).toBeNull();
  });
});
