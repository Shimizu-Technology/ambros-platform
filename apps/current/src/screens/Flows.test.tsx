// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import type { ScanClient } from "../data/claims";
import type { ClaimResult } from "../data/types";
import {
  createFixtureClients,
  type DataClients,
  type MemberRedemption,
  type PickupClient,
} from "../data/clients";
import { EventMarker } from "../flows/EventSheet";
import type { CurrentEvent } from "../data/types";
import { ERROR_COPY, RewardsApiError, tokenStore, type RewardsApi } from "../lib/rewardsApi";
import { peekPendingScanCode, setPendingScanCode } from "../lib/scanCode";
import type { Session } from "../state/AppState";

afterEach(() => {
  cleanup();
  setPendingScanCode(null);
  tokenStore.clear();
});

const DEMO: Session = { status: "member", kind: "demo" };

/** Slice R6: a row's Cancel asks first; this answers "Cancel pickup". */
function confirmCancel() {
  const dialog = screen.getByRole("alertdialog", { name: "Cancel this pickup?" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel pickup" }));
}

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
    notifyInterests: vi.fn(async () => []),
    setNotifyInterest: vi.fn(async () => undefined),
    resendEmailConfirmation: vi.fn(async () => "sent" as const),
    ...overrides,
  } as RewardsApi;
}

/**
 * The stored session is restored once the first screen is up (AppState holds the restore until
 * then): waits for the restore to be asked for and to settle.
 */
async function restoredBy(rewardsApi: RewardsApi) {
  await waitFor(() => expect(rewardsApi.restore).toHaveBeenCalled());
  await act(async () => {});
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

/**
 * Slice R4: the open visit days load after the day step shows. Picks the last one listed, which is
 * never today, so every window on it is open whatever time the suite runs.
 */
async function laterVisitDay(scope: HTMLElement): Promise<HTMLElement> {
  const group = await within(scope).findByRole("group", { name: "Pickup day" });
  return within(group).getAllByRole("button").at(-1)!;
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
    // The join line, and each marketing box's own "See Terms and Privacy." (slice N2).
    const terms = within(form).getAllByRole("link", { name: "Terms" });
    expect(terms).toHaveLength(3);
    for (const link of terms) expect(link.getAttribute("href")).toBe("/terms");
    expect(within(form).getByRole("link", { name: "Privacy Policy" }).getAttribute("href")).toBe(
      "/privacy",
    );
    for (const link of within(form).getAllByRole("link", { name: "Privacy" })) {
      expect(link.getAttribute("href")).toBe("/privacy");
    }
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
  it("a refused raffle entry says no points were used", async () => {
    const clients = createFixtureClients();
    clients.pickup.enterRaffle = vi.fn(async () =>
      Promise.reject(new RewardsApiError("service_unavailable", 503)),
    );
    renderApp("/rewards", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("rung-raffle-canopy"));
    const detail = await screen.findByTestId("item-detail");
    fireEvent.click(within(detail).getByRole("button", { name: /Enter/ }));
    expect(await within(detail).findByText(/We couldn’t enter you in the draw/)).toBeTruthy();
    expect(within(screen.getByTestId("site-header")).getByText("85")).toBeTruthy();
  });

  it("a lost answer never claims the points weren't used, and the retry reuses the intent key", async () => {
    const clients = createFixtureClients();
    const enter = vi
      .fn()
      .mockRejectedValueOnce(new Error("connection reset"))
      .mockResolvedValueOnce({ confirmationCode: "CG-RTY234", balance: null });
    clients.pickup.enterRaffle = enter;
    renderApp("/rewards", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("rung-raffle-canopy"));
    const detail = await screen.findByTestId("item-detail");
    fireEvent.click(within(detail).getByRole("button", { name: /Enter/ }));
    const alert = await within(detail).findByText(/couldn’t confirm that went through/);
    expect(alert.textContent).not.toContain("weren’t used");
    fireEvent.click(within(detail).getByRole("button", { name: /Enter/ }));
    await screen.findByTestId("raffle-done");
    const [, , first] = enter.mock.calls[0] as [
      string,
      number,
      { requestKey: string; expectedPoints: number },
    ];
    const [, , second] = enter.mock.calls[1] as [string, number, { requestKey: string }];
    expect(first.requestKey).toMatch(/^cg[A-Z0-9]{22}$/);
    expect(second.requestKey).toBe(first.requestKey);
    expect(first.expectedPoints).toBe(20);
  });

  it("a demo drop's Notify me stays on this device and never calls the API", async () => {
    const rewardsApi = api();
    renderApp("/", { session: DEMO, rewardsApi });
    fireEvent.click(await screen.findByTestId("notify-me"));
    expect(await screen.findByRole("button", { name: /Interest saved/ })).toBeTruthy();
    expect(rewardsApi.setNotifyInterest).not.toHaveBeenCalled();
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
    // A stored session: this device had a member.
    tokenStore.writeHint(true);
    setPendingScanCode("7K2M-9QXR-4HTW-3N8D-PZ6V-1BC5-JE0A");
    renderApp("/scan", { rewardsApi: api({ restore }) });
    await waitFor(() => expect(restore).toHaveBeenCalled());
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
    within(screen.getByTestId("site-header")).getByRole("link", { name: /pts, open Rewards/ });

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

  it("keeps the case of an older code in the typing sheet and sends it to the legacy claim path", async () => {
    const clients = liveClients(async () => ({
      ok: true,
      points: 35,
      balance: 35,
      replayed: false,
    }));
    const code = "SYN-aBc123456789";
    clients.scan.accepts = (text) => text === code;
    const rewardsApi = api({ restore: vi.fn(async () => ({ ...account, points_balance: 0 })) });
    renderApp("/scan", { clients, rewardsApi });
    const submit = await typeCode(code);
    submit();
    expect(await screen.findByTestId("scan-result")).toBeTruthy();
    expect(clients.scan.claim).toHaveBeenCalledWith("legacy:" + code);
  });

  it("refuses a malformed legacy link before Join and never saves it", async () => {
    const clients = liveClients(async () => ({ ok: false, reason: "network" }));
    setPendingScanCode("legacy:");
    renderApp("/scan", { clients });
    expect(await screen.findByText("Code not recognized")).toBeTruthy();
    expect(screen.queryByTestId("join-form")).toBeNull();
    expect(peekPendingScanCode()).toBeNull();
    expect(sessionStorage.getItem("cg_pending_scan_v1")).toBeNull();
    expect(clients.scan.claim).not.toHaveBeenCalled();
  });

  it("lets a visitor cancel a held scan and clears this tab", async () => {
    const clients = liveClients(async () => ({ ok: false, reason: "network" }));
    setPendingScanCode("legacy:SYN-aBc123456789");
    renderApp("/scan", { clients });
    await screen.findByTestId("join-form");
    expect(sessionStorage.getItem("cg_pending_scan_v1")).toContain("SYN-aBc123456789");
    fireEvent.click(within(screen.getByTestId("sheet")).getByRole("button", { name: "Close" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel scan" }));
    expect(peekPendingScanCode()).toBeNull();
    expect(sessionStorage.getItem("cg_pending_scan_v1")).toBeNull();
    expect(screen.queryByTestId("scan-held")).toBeNull();
    expect(clients.scan.claim).not.toHaveBeenCalled();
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
    tokenStore.set("acc-ended");
    setPendingScanCode(CODE);
    renderApp("/scan", { clients, rewardsApi });
    const signin = await screen.findByTestId("join-signin");
    expect(within(signin).getByTestId("signin-lead").textContent).toContain(
      "Your session ended. Sign in again",
    );
    expect(await screen.findByTestId("scan-held")).toBeTruthy();
    expect(peekPendingScanCode()).toBe(CODE);
    expect(tokenStore.access).toBeNull();
    expect(localStorage.getItem("cg_rewards_member_v1")).toBeNull();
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

  /** A device that had a member, whose restore answers when the test says so. */
  function slowRestore() {
    tokenStore.writeHint(true);
    type Restored = Awaited<ReturnType<RewardsApi["restore"]>>;
    let finish: (v: Restored) => void = () => {};
    const rewardsApi = api({ restore: vi.fn(() => new Promise<Restored>((r) => (finish = r))) });
    return { rewardsApi, finish: (v: Restored) => finish(v) };
  }

  async function typeCode(code: string) {
    fireEvent.click(await screen.findByRole("button", { name: "Type the code instead" }));
    const sheet = await screen.findByTestId("code-sheet");
    return () => {
      fireEvent.change(within(sheet).getByLabelText("12-pack code"), { target: { value: code } });
      fireEvent.click(within(sheet).getByRole("button", { name: "Add my points" }));
    };
  }

  it("a code typed while the stored session comes back is claimed once it's back", async () => {
    const clients = liveClients(async () => ({
      ok: true,
      points: 10,
      balance: 50,
      replayed: false,
    }));
    const { rewardsApi, finish } = slowRestore();
    renderApp("/scan", { clients, rewardsApi });
    const submit = await typeCode(CODE);
    submit();
    await new Promise((r) => setTimeout(r, 50));
    expect(clients.scan.claim).not.toHaveBeenCalled();
    expect(screen.queryByTestId("join-form")).toBeNull();

    await waitFor(() => expect(rewardsApi.restore).toHaveBeenCalled());
    await act(async () => finish({ ...account, points_balance: 40 }));
    expect(await screen.findByTestId("scan-result")).toBeTruthy();
    expect(clients.scan.claim).toHaveBeenCalledTimes(1);
  });

  it("a code sheet opened during the restore and submitted after it settles claims at once", async () => {
    const clients = liveClients(async () => ({
      ok: true,
      points: 10,
      balance: 50,
      replayed: false,
    }));
    const { rewardsApi, finish } = slowRestore();
    renderApp("/scan", { clients, rewardsApi });
    const submit = await typeCode(CODE);
    await waitFor(() => expect(rewardsApi.restore).toHaveBeenCalled());
    await act(async () => finish({ ...account, points_balance: 40 }));
    await screen.findByRole("link", { name: /pts, open Rewards/ });
    submit();
    expect(await screen.findByTestId("scan-result")).toBeTruthy();
    expect(clients.scan.claim).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("join-form")).toBeNull();
  });

  it("the typed-code sheet rejects demo codes on live claims", async () => {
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
    const rewardsApi = api({ verify: vi.fn(async () => account) });
    setPendingScanCode(CODE);
    renderApp("/", { clients, rewardsApi });
    fireEvent.click(await screen.findByTestId("notify-me"));
    await signInThroughSheet();
    expect(await screen.findByTestId("join-done")).toBeTruthy();
    await waitFor(() => expect(clients.scan.claim).toHaveBeenCalledWith(CODE));
    expect(screen.getByTestId("join-done").textContent).toContain(
      "We saved your interest in the drop",
    );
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
    tokenStore.set("acc-member-b");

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
    expect(localStorage.getItem("cg_rewards_member_v1")).toBeNull();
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

describe("Rewards shop (p2.06)", () => {
  it("books a pickup in four steps (store, day, time, confirm), shows the code, and cancels it", async () => {
    renderApp("/rewards", { session: DEMO });
    fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
    const detail = await screen.findByTestId("item-detail");
    fireEvent.click(within(detail).getByRole("button", { name: /Redeem · 80 pts/ }));

    const storeStep = await screen.findByTestId("pickup-store");
    expect(within(storeStep).getByText("Step 1 of 4")).toBeTruthy();
    fireEvent.click(within(storeStep).getAllByRole("button", { pressed: false })[0]!);
    fireEvent.click(within(storeStep).getByRole("button", { name: "Continue" }));

    const dayStep = await screen.findByTestId("pickup-day");
    expect(within(dayStep).getByText("Step 2 of 4")).toBeTruthy();
    const continueDay = within(dayStep).getByRole("button", {
      name: "Continue",
    }) as HTMLButtonElement;
    expect(continueDay.disabled).toBe(true);
    fireEvent.click(await laterVisitDay(dayStep));
    fireEvent.click(continueDay);

    const windowStep = await screen.findByTestId("pickup-window");
    expect(within(windowStep).getByText("Step 3 of 4")).toBeTruthy();
    fireEvent.click(within(windowStep).getByRole("button", { name: /1 – 3 PM/ }));
    fireEvent.click(within(windowStep).getByRole("button", { name: "Continue" }));

    const review = await screen.findByTestId("pickup-review");
    expect(within(review).getByText("Step 4 of 4")).toBeTruthy();
    fireEvent.click(within(review).getByRole("button", { name: "Confirm pickup" }));

    const done = await screen.findByTestId("pickup-done");
    const code = within(done).getByLabelText(/Confirmation code/).textContent ?? "";
    expect(code).toMatch(/^CG-[A-Z0-9]{6}$/);
    expect(within(screen.getByTestId("site-header")).getByText("5")).toBeTruthy();
    fireEvent.click(within(done).getByRole("button", { name: "Done" }));

    const order = await screen.findByTestId(`order-${code}`);
    fireEvent.click(within(order).getByRole("button", { name: `Cancel pickup ${code}` }));
    confirmCancel();
    await waitFor(() => expect(screen.queryByTestId(`order-${code}`)).toBeNull());
    expect(within(screen.getByTestId("site-header")).getByText("85")).toBeTruthy();
  });

  it("refuses a malformed receipt email before booking", async () => {
    renderApp("/rewards", { session: DEMO });
    fireEvent.click(await screen.findByTestId("rung-fokai-towel"));
    fireEvent.click(
      within(await screen.findByTestId("item-detail")).getByRole("button", { name: /Redeem/ }),
    );
    const storeStep = await screen.findByTestId("pickup-store");
    fireEvent.click(within(storeStep).getAllByRole("button", { pressed: false })[0]!);
    fireEvent.click(within(storeStep).getByRole("button", { name: "Continue" }));
    const dayStep = await screen.findByTestId("pickup-day");
    fireEvent.click(await laterVisitDay(dayStep));
    fireEvent.click(within(dayStep).getByRole("button", { name: "Continue" }));
    const windowStep = await screen.findByTestId("pickup-window");
    fireEvent.click(within(windowStep).getByRole("button", { name: /10 AM/ }));
    fireEvent.click(within(windowStep).getByRole("button", { name: "Continue" }));
    const review = await screen.findByTestId("pickup-review");
    fireEvent.change(within(review).getByTestId("receipt-email"), { target: { value: "nope" } });
    fireEvent.click(within(review).getByRole("button", { name: "Confirm pickup" }));
    expect(await within(review).findByText(/valid email address/)).toBeTruthy();
    expect(screen.queryByTestId("pickup-done")).toBeNull();
  });

  it("marks a sold-out item and won't redeem it, even with enough points", async () => {
    const clients = createFixtureClients();
    const base = await clients.catalog.getCatalog();
    clients.catalog.getCatalog = async () => ({
      ...base,
      items: base.items.map((i) =>
        i.id === "bl-trucker" ? { ...i, soldOut: true, stockLeft: 0 } : i,
      ),
    });
    renderApp("/rewards", { session: DEMO, clients });
    const rung = await screen.findByTestId("rung-bl-trucker");
    expect(rung.getAttribute("data-sold-out")).toBe("true");
    expect(rung.getAttribute("data-can-get")).toBe("false");
    expect(within(rung).getByText("Out of stock")).toBeTruthy();
    fireEvent.click(rung);
    const detail = await screen.findByTestId("item-detail");
    expect((within(detail).getByTestId("item-sold-out") as HTMLButtonElement).disabled).toBe(true);
    expect(within(detail).queryByRole("button", { name: /Redeem/ })).toBeNull();
  });

  it("a live member asks to be told when a sold-out item is back (slice N3)", async () => {
    const clients = createFixtureClients();
    const base = await clients.catalog.getCatalog();
    clients.catalog.getCatalog = async () => ({
      ...base,
      items: base.items.map((i) =>
        i.id === "bl-trucker" ? { ...i, soldOut: true, stockLeft: 0, numericId: 34 } : i,
      ),
    });
    const rewardsApi = api();
    const session: Session = {
      status: "member",
      kind: "live",
      account: {
        public_reference: "CGR-SYNTHETIC3",
        status: "active",
        phone_masked: "•••-•••-0000",
        age_verified: true,
        sms_marketing_opt_in: false,
        points_balance: 500,
      },
    };
    renderApp("/rewards", { session, clients, rewardsApi });
    fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
    const detail = await screen.findByTestId("item-detail");
    const button = within(detail).getByTestId("item-notify-restock");
    expect(button.textContent).toContain("Notify me when it’s back");
    fireEvent.click(button);
    await waitFor(() =>
      expect(rewardsApi.setNotifyInterest).toHaveBeenCalledWith(
        { type: "reward_item", id: 34 },
        true,
      ),
    );
    await waitFor(() => expect(button.textContent).toContain("We’ll tell you when it’s back"));
  });

  it("while a returning member's session comes back, an item's Notify me waits instead of opening Join", async () => {
    const clients = createFixtureClients();
    const base = await clients.catalog.getCatalog();
    clients.catalog.getCatalog = async () => ({
      ...base,
      items: base.items.map((i) =>
        i.id === "bl-trucker" ? { ...i, soldOut: true, stockLeft: 0, numericId: 34 } : i,
      ),
    });
    tokenStore.writeHint(true);
    let finish: (v: null) => void = () => {};
    const rewardsApi = api({ restore: vi.fn(() => new Promise<null>((r) => (finish = r))) });
    renderApp("/rewards", { clients, rewardsApi });
    fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
    const detail = await screen.findByTestId("item-detail");
    const button = within(detail).getByTestId("item-notify-restock") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(screen.queryByTestId("join-form")).toBeNull();

    // The restore found no session: now it's a visitor's button, and it offers Join.
    await waitFor(() => expect(rewardsApi.restore).toHaveBeenCalled());
    await act(async () => finish(null));
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    expect(await screen.findByTestId("join-form")).toBeTruthy();
  });

  it("tells a member with zero points how to get started", async () => {
    const session: Session = {
      status: "member",
      kind: "live",
      account: {
        public_reference: "CGR-SYNTHETIC1",
        status: "active",
        phone_masked: "•••-•••-0000",
        age_verified: true,
        sms_marketing_opt_in: false,
        points_balance: 0,
      },
    };
    renderApp("/rewards", { session });
    expect(await screen.findByTestId("rewards-zero")).toBeTruthy();
    fireEvent.click(await screen.findByTestId("rung-fokai-towel"));
    const detail = await screen.findByTestId("item-detail");
    expect((within(detail).getByTestId("item-short") as HTMLButtonElement).disabled).toBe(true);
    expect(within(detail).getByText(/You have 0 points so far/)).toBeTruthy();
  });

  it("shows a raffle's official rules link and free-entry text, and closes entries when the server says so", async () => {
    const clients = createFixtureClients();
    const base = await clients.catalog.getCatalog();
    clients.catalog.getCatalog = async () => ({
      ...base,
      items: base.items.map((i) =>
        i.id === "raffle-canopy"
          ? {
              ...i,
              officialRulesUrl: "https://example.test/rules",
              freeEntry: "Mail a 3 x 5 card with a SASE.",
            }
          : i.id === "raffle-cooler"
            ? { ...i, entriesOpen: false }
            : i,
      ),
    });
    renderApp("/rewards", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("rung-raffle-canopy"));
    const legal = await screen.findByTestId("raffle-legal");
    expect(within(legal).getByRole("link", { name: "Official rules" }).getAttribute("href")).toBe(
      "https://example.test/rules",
    );
    expect(legal.textContent).toContain("Mail a 3 x 5 card with a SASE.");
    cleanup();

    renderApp("/rewards/shop/raffle", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("tile-raffle-cooler"));
    const detail = await screen.findByTestId("item-detail");
    expect((within(detail).getByTestId("raffle-closed") as HTMLButtonElement).disabled).toBe(true);
    expect(within(detail).queryByRole("button", { name: /^Enter/ })).toBeNull();
  });
});

describe("Shop all rows come from the API (slice C1-Shop)", () => {
  it("uses the first unused photo in category order and reuses a sole option", async () => {
    const clients = createFixtureClients();
    const base = await clients.catalog.getCatalog();
    const hats = base.items
      .filter((item) => item.category === "hats")
      .slice(0, 3)
      .map((item, index) => ({ ...item, id: `sample-hat-${index}` }));
    const [first, second, third] = hats;
    clients.catalog.getCatalog = async () => ({
      ...base,
      items: hats.map((item, index) => ({
        ...item,
        isNew: index === 0,
        alsoIn: index === 0 ? ["special"] : [],
      })),
      categories: [
        { id: "new", label: "New" },
        { id: "hats", label: "Hats" },
        { id: "special", label: "Special" },
        { id: "all", label: "All" },
      ],
      raffleIds: [],
    });
    renderApp("/rewards", { session: DEMO, clients });
    const rows = await screen.findByTestId("shop-categories");
    const photos = [...rows.querySelectorAll("img")].map((image) => image.src);
    expect(photos).toEqual(
      [first, second, first, third].map((item) => expect.stringContaining(item!.image.path)),
    );
  });

  it("shows the API's rows in its order, a staff-made category with its items, and All", async () => {
    const clients = createFixtureClients();
    const base = await clients.catalog.getCatalog();
    const [first, second, third] = base.items.filter((i) => i.category !== "raffle");
    clients.catalog.getCatalog = async () => ({
      ...base,
      items: base.items.map((i) =>
        i.id === first!.id
          ? { ...i, category: "beach-gear", alsoIn: [] }
          : i.id === second!.id
            ? // Its category is hidden (not a row): never moved to another row.
              { ...i, category: "drinkware", alsoIn: [] }
            : i,
      ),
      categories: [
        { id: "new", label: "New this week" },
        { id: "beach-gear", label: "Beach Gear" },
        { id: "shirts", label: "Shirts" },
        { id: "all", label: "All" },
      ],
    });
    renderApp("/rewards", { session: DEMO, clients });
    const rows = await screen.findByTestId("shop-categories");
    expect(
      within(rows)
        .getAllByRole("link")
        .map((a) => a.querySelector("b")?.textContent),
    ).toEqual(["Featured", "Beach Gear", "Shirts", "All"]);
    const photo = within(rows)
      .getByRole("link", { name: /^Beach Gear/ })
      .querySelector("img");
    expect(photo?.getAttribute("src")).toContain(first!.image.path);
    expect(photo?.getAttribute("alt")).toBe("");
    cleanup();

    renderApp("/rewards/shop", { session: DEMO, clients });
    const chips = await screen.findByTestId("shop-chips");
    expect(within(chips).getByRole("link", { name: /^All/ }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(screen.getByText("Every item, lowest points first.")).toBeTruthy();
    fireEvent.click(within(chips).getByRole("link", { name: /^Featured/ }));
    expect(await screen.findByRole("heading", { name: "Featured" })).toBeTruthy();
    expect(screen.getByText("A few picks from the shop.")).toBeTruthy();
    expect(screen.queryByText("Every item, lowest points first.")).toBeNull();
    cleanup();

    renderApp("/rewards/shop/beach-gear", { session: DEMO, clients });
    expect(await screen.findByRole("heading", { name: "Beach Gear" })).toBeTruthy();
    expect(screen.queryByText("Every item, lowest points first.")).toBeNull();
    expect(screen.getByText("Lowest points first.")).toBeTruthy();
    const grid = await screen.findByTestId("shop-grid");
    expect(within(grid).getByTestId(`tile-${first!.id}`)).toBeTruthy();
    expect(within(grid).queryByTestId(`tile-${second!.id}`)).toBeNull();
    cleanup();

    // A link to a row that isn't shown (the hidden "drinkware") lands on All, where its items are.
    renderApp("/rewards/shop/drinkware", { session: DEMO, clients });
    const all = await screen.findByTestId("shop-grid");
    expect(
      within(screen.getByTestId("shop-chips"))
        .getByRole("link", { name: /^All/ })
        .getAttribute("aria-current"),
    ).toBe("page");
    expect(within(all).getByTestId(`tile-${second!.id}`)).toBeTruthy();
    expect(within(all).getByTestId(`tile-${third!.id}`)).toBeTruthy();
  });
});

describe("Shop all leaves out categories with nothing in them", () => {
  async function without(keep: (category: string) => boolean) {
    const clients = createFixtureClients();
    const base = await clients.catalog.getCatalog();
    clients.catalog.getCatalog = async () => ({
      ...base,
      items: base.items.filter((i) => keep(i.category)),
      raffleIds: keep("raffle") ? base.raffleIds : [],
      categories: [
        { id: "raffle", label: "Prize drawings" },
        { id: "hats", label: "Hats" },
        { id: "all", label: "All" },
      ],
    });
    return clients;
  }

  it("on Rewards and in the Shop, where an old link to one lands on All", async () => {
    const clients = await without((c) => c !== "raffle");
    renderApp("/rewards", { session: DEMO, clients });
    const rows = await screen.findByTestId("shop-categories");
    expect([...rows.querySelectorAll("a b")].map((b) => b.textContent)).toEqual(["Hats", "All"]);
    cleanup();

    renderApp("/rewards/shop/raffle", { session: DEMO, clients });
    const chips = await screen.findByTestId("shop-chips");
    const links = within(chips).getAllByRole("link");
    expect(links.map((a) => a.textContent!.replace(/[\s\d]+$/, ""))).toEqual(["All", "Hats"]);
    expect(links[0]!.getAttribute("aria-current")).toBe("page");
  });

  it("with nothing in the shop at all, says so", async () => {
    const clients = await without(() => false);
    renderApp("/rewards", { session: DEMO, clients });
    await screen.findByTestId("rewards-lists");
    expect(screen.queryByTestId("shop-categories")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Shop all" })).toBeNull();
    cleanup();

    renderApp("/rewards/shop", { session: DEMO, clients });
    expect((await screen.findByTestId("shop-empty")).textContent).toBe(
      "Nothing in the shop right now. Check back soon.",
    );
    expect(screen.queryByTestId("shop-chips")).toBeNull();
  });
});

describe("Rewards shop: session, reconcile and list edge cases (p2.06 review)", () => {
  const ACCOUNT = {
    public_reference: "CGR-SYNTHETIC2",
    status: "active",
    phone_masked: "•••-•••-0000",
    age_verified: true,
    sms_marketing_opt_in: false,
    points_balance: 200,
  };

  function deferred<T>() {
    let resolve: (v: T) => void = () => {};
    let reject: (e: unknown) => void = () => {};
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  function pickupRow(code: string, itemId: string, extra: Partial<MemberRedemption> = {}) {
    return {
      code,
      kind: "pickup" as const,
      status: "pending_pickup" as const,
      itemId,
      itemName: "Retired Synthetic Cap",
      itemShortName: "retired cap",
      itemPoints: 90,
      imagePath: null,
      imageUrl: null,
      imageAlt: "A cap",
      size: null,
      entries: 1,
      storeName: "Tamuning Pickup Point",
      day: "2027-01-04",
      windowLabel: "1 – 3 PM",
      cancellable: true,
      ...extra,
    };
  }

  /** A live shop: the pickup client is `live`, so a signed-in member's list loads from it. */
  function liveClients(overrides: Partial<PickupClient> = {}) {
    const clients = createFixtureClients();
    clients.pickup = {
      ...clients.pickup,
      source: "live",
      listRedemptions: vi.fn(async () => ({ redemptions: [], balance: null })),
      ...overrides,
    } as PickupClient;
    return clients;
  }

  const restoring = (me = vi.fn(async () => ACCOUNT)) =>
    api({ restore: vi.fn(async () => ACCOUNT), me });

  it("holds the session restore and the member's reads until the first screen's feeds are in", async () => {
    const promotions = deferred<Awaited<ReturnType<DataClients["promotions"]["getPromotions"]>>>();
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [pickupRow("CG-LATE234", "retired-cap")],
        balance: 200,
      })),
    });
    const base = clients.promotions;
    clients.promotions = { ...base, getPromotions: vi.fn(() => promotions.promise) };
    // A device that had a member: only then is the restore held.
    tokenStore.writeHint(true);
    const rewardsApi = restoring();
    const history = vi.fn(async () => ({ rows: [], next: null }));
    clients.pickup.listHistory = history;
    renderApp("/rewards", { clients, rewardsApi });
    await new Promise((r) => setTimeout(r, 100));
    expect(rewardsApi.restore).not.toHaveBeenCalled();
    expect(clients.pickup.listRedemptions).not.toHaveBeenCalled();
    expect(rewardsApi.notifyInterests).not.toHaveBeenCalled();
    expect(history).not.toHaveBeenCalled();

    promotions.resolve(await base.getPromotions());
    // The member and their pickups still arrive once the screen is up.
    expect(await screen.findByTestId("order-CG-LATE234")).toBeTruthy();
    expect(rewardsApi.restore).toHaveBeenCalledTimes(1);
    expect(rewardsApi.notifyInterests).toHaveBeenCalledTimes(1);
    expect(history).toHaveBeenCalled();
  });

  it("a public feed that never answers holds the restore only so long", async () => {
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [pickupRow("CG-SLOW234", "retired-cap")],
        balance: 200,
      })),
    });
    clients.events = { ...clients.events, listEvents: vi.fn(() => new Promise<never>(() => {})) };
    tokenStore.writeHint(true);
    const rewardsApi = restoring();
    renderApp("/rewards", { clients, rewardsApi });
    expect(await screen.findByTestId("order-CG-SLOW234", {}, { timeout: 4000 })).toBeTruthy();
    expect(rewardsApi.restore).toHaveBeenCalledTimes(1);
  });

  it("a member whose pickups fail to load sees them loading, then the error, and Try again reads again", async () => {
    const list = deferred<{ redemptions: MemberRedemption[]; balance: number | null }>();
    const clients = liveClients({ listRedemptions: vi.fn(() => list.promise) });
    const rewardsApi = restoring();
    renderApp("/rewards", { clients, rewardsApi });
    await restoredBy(rewardsApi);
    expect(await screen.findByTestId("pickups-loading")).toBeTruthy();
    list.reject(new Error("offline"));
    expect(await screen.findByTestId("pickups-error")).toBeTruthy();
    // Try again still reads the list.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(clients.pickup.listRedemptions).toHaveBeenCalledTimes(2));
  });

  it("asks before cancelling a pickup, and Keep my pickup leaves it as it was", async () => {
    const cancelPickup = vi.fn();
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [pickupRow("CG-ASK234", "retired-cap")],
        balance: 200,
      })),
      cancelPickup,
    });
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    const order = await screen.findByTestId("order-CG-ASK234");
    const cancel = within(order).getByRole("button", { name: "Cancel pickup CG-ASK234" });
    fireEvent.click(cancel);
    const dialog = screen.getByRole("alertdialog", { name: "Cancel this pickup?" });
    expect(dialog.textContent).toContain("goes back to the shop and your points come back");
    // The safe choice has focus, so a second tap or Enter doesn't cancel.
    expect(document.activeElement?.textContent).toBe("Keep my pickup");
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep my pickup" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(cancelPickup).not.toHaveBeenCalled();
    expect(screen.getByTestId("order-CG-ASK234")).toBeTruthy();

    fireEvent.click(cancel);
    // The page behind can't scroll while it asks.
    expect(document.documentElement.classList.contains("confirm-open")).toBe(true);
    // Focus that strayed outside comes back in on Tab.
    (document.querySelector("#h-ladder") as HTMLElement).focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement?.textContent).toBe("Keep my pickup");
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement?.textContent).toBe("Cancel pickup");
    // Escape works wherever focus is.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(document.documentElement.classList.contains("confirm-open")).toBe(false);
    expect(cancelPickup).not.toHaveBeenCalled();
  });

  it("after a cancel, moves focus to the next pickup's Cancel, then to the Rewards heading", async () => {
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [pickupRow("CG-FST234", "retired-cap"), pickupRow("CG-SND234", "retired-cap")],
        balance: 200,
      })),
      cancelPickup: vi.fn(async () => ({ balance: 290 })),
    });
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-FST234" }));
    confirmCancel();
    await waitFor(() => expect(screen.queryByTestId("order-CG-FST234")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Cancel pickup CG-SND234"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel pickup CG-SND234" }));
    confirmCancel();
    await waitFor(() => expect(screen.queryByTestId("order-CG-SND234")).toBeNull());
    await waitFor(() => expect(document.activeElement?.id).toBe("h-ladder"));
  });

  it("shows the member their CGR- member code, and no fixed points-per-entry heading", async () => {
    renderApp("/rewards", { clients: liveClients(), rewardsApi: restoring() });
    expect((await screen.findByTestId("member-code")).textContent).toBe(
      "Member code CGR-SYNTHETIC2",
    );
    expect(screen.queryByText("20 pts an entry")).toBeNull();
  });

  it("tells a winner once, and books their prize pickup for free from the You won card (slice D1)", async () => {
    window.localStorage.clear();
    const wonAt = new Date(Date.now() - 3600_000).toISOString();
    const winner = { ...ACCOUNT, won_at: wonAt };
    const bookPrize = vi.fn(async () => ({ confirmationCode: "CG-WIN234", balance: 200 }));
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [],
        balance: 200,
        wins: [
          {
            id: 5,
            itemTitle: "Synthetic Cooler",
            status: "choose_pickup" as const,
            claimBy: new Date(Date.now() + 10 * 86400_000).toISOString(),
            pickupCode: null,
          },
        ],
      })),
      bookPrize,
    });
    renderApp("/rewards", {
      clients,
      rewardsApi: api({ restore: vi.fn(async () => winner), me: vi.fn(async () => winner) }),
    });
    expect((await screen.findByTestId("member-notice")).textContent).toContain(
      "You won a prize drawing!",
    );
    const card = await screen.findByTestId("win-5");
    expect(card.textContent).toContain("You won the Synthetic Cooler drawing!");
    fireEvent.click(within(card).getByRole("button", { name: "Choose a pickup" }));

    const stores = await screen.findByRole("group", { name: "Pickup store" });
    fireEvent.click(within(stores).getAllByRole("button")[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(await laterVisitDay(document.body));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Pickup time" })).getAllByRole("button")[0]!,
    );
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByTestId("prize-review").textContent).toContain("Free");
    fireEvent.click(screen.getByRole("button", { name: "Confirm pickup" }));

    expect((await screen.findByTestId("prize-done")).textContent).toContain("CG-WIN234");
    expect(bookPrize).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        storeId: expect.any(String),
        day: expect.any(String),
        windowId: expect.any(String),
      }),
    );
  });

  describe("prize pickup booking (slice D1)", () => {
    const win = {
      id: 5,
      itemTitle: "Synthetic Cooler",
      status: "choose_pickup" as const,
      claimBy: new Date(Date.now() + 10 * 86400_000).toISOString(),
      pickupCode: null,
    };

    it.each(["prize", "pickup"] as const)(
      "clears the day and time after stale %s hours and disables stores without times",
      async (flow) => {
        const slot = { id: "1400-1600", label: "2 – 4 PM" };
        const replacement = { id: "1415-1630", label: "2:15 – 4:30 PM" };
        const book = vi
          .fn()
          .mockRejectedValueOnce(new RewardsApiError("invalid_pickup_window", 422));
        const listStores = vi.fn(async () => {
          const time = book.mock.calls.length ? replacement : slot;
          return [
            {
              id: "available",
              name: "Inarajan Papa Niyoc",
              weekdays: [3],
              windows: [time],
              hours: time.label,
            },
            { id: "closed", name: "Closed store", weekdays: [3], windows: [] },
          ];
        });
        const clients = liveClients({
          listStores,
          listRedemptions: vi.fn(async () => ({ redemptions: [], balance: 200, wins: [win] })),
          bookPickup: book,
          bookPrize: book,
        });
        renderApp("/rewards", { clients, rewardsApi: restoring() });
        await waitFor(() =>
          expect(screen.getByTestId("rewards-points").textContent).toContain("200"),
        );
        if (flow === "prize") {
          fireEvent.click(await screen.findByRole("button", { name: "Choose a pickup" }));
        } else {
          fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
          fireEvent.click(
            within(await screen.findByTestId("item-detail")).getByRole("button", {
              name: /Redeem/,
            }),
          );
        }

        async function choose(label: string) {
          const stores = within(await screen.findByTestId(`${flow}-store`));
          expect(
            (stores.getByRole("button", { name: /Closed store/ }) as HTMLButtonElement).disabled,
          ).toBe(true);
          const option = stores.getByRole("button", { name: /Inarajan/ });
          expect(option.textContent).toContain(label);
          // Continue with the selected store after a refresh. Tapping it again resets the day itself.
          if (option.getAttribute("aria-pressed") !== "true") fireEvent.click(option);
          fireEvent.click(stores.getByRole("button", { name: "Continue" }));
          const days = within(await screen.findByTestId(`${flow}-day`));
          expect(days.queryByRole("button", { pressed: true })).toBeNull();
          expect(
            (days.getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled,
          ).toBe(true);
          fireEvent.click(within(days.getByRole("group")).getAllByRole("button")[0]!);
          fireEvent.click(days.getByRole("button", { name: "Continue" }));
          const times = within(await screen.findByTestId(`${flow}-window`));
          expect(
            (times.getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled,
          ).toBe(true);
          expect(within(times.getByRole("group")).getAllByRole("button")).toHaveLength(1);
          fireEvent.click(times.getByText(label));
          fireEvent.click(times.getByRole("button", { name: "Continue" }));
          return within(await screen.findByTestId(`${flow}-review`));
        }

        const review = await choose(slot.label);
        fireEvent.click(review.getByRole("button", { name: "Confirm pickup" }));
        expect((await screen.findByTestId(`${flow}-notice`)).textContent).toContain(
          "Pickup hours changed",
        );
        await waitFor(() =>
          expect(screen.getByTestId(`${flow}-store`).textContent).toContain(replacement.label),
        );
        const refreshed = await choose(replacement.label);
        expect(refreshed.getByRole("alert").textContent).toBe("");
        expect(book).toHaveBeenCalledTimes(1);
      },
    );

    it.each(["prize", "pickup"] as const)(
      "sends the %s flow back to the days when the day closes, and Back to stores drops the notice (slice R4)",
      async (flow) => {
        const book = vi.fn().mockRejectedValueOnce(new RewardsApiError("invalid_pickup_day", 422));
        const clients = liveClients({
          listRedemptions: vi.fn(async () => ({ redemptions: [], balance: 200, wins: [win] })),
          bookPickup: book,
          bookPrize: book,
        });
        renderApp("/rewards", { clients, rewardsApi: restoring() });
        await waitFor(() =>
          expect(screen.getByTestId("rewards-points").textContent).toContain("200"),
        );
        if (flow === "prize") {
          fireEvent.click(await screen.findByRole("button", { name: "Choose a pickup" }));
        } else {
          fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
          fireEvent.click(
            within(await screen.findByTestId("item-detail")).getByRole("button", {
              name: /Redeem/,
            }),
          );
        }
        const stores = within(await screen.findByTestId(`${flow}-store`));
        fireEvent.click(stores.getAllByRole("button", { pressed: false })[0]!);
        fireEvent.click(stores.getByRole("button", { name: "Continue" }));
        const dayStep = await screen.findByTestId(`${flow}-day`);
        fireEvent.click(await laterVisitDay(dayStep));
        fireEvent.click(within(dayStep).getByRole("button", { name: "Continue" }));
        const times = within(await screen.findByTestId(`${flow}-window`));
        fireEvent.click(within(times.getByRole("group")).getAllByRole("button")[0]!);
        fireEvent.click(times.getByRole("button", { name: "Continue" }));
        fireEvent.click(
          within(await screen.findByTestId(`${flow}-review`)).getByRole("button", {
            name: "Confirm pickup",
          }),
        );

        const back = await screen.findByTestId(`${flow}-day`);
        expect(within(back).getByTestId(`${flow}-day-notice`).textContent).toBe(
          ERROR_COPY.invalid_pickup_day,
        );
        expect(within(back).queryByRole("button", { pressed: true })).toBeNull();
        fireEvent.click(within(back).getByRole("button", { name: "Back" }));
        await screen.findByTestId(`${flow}-store`);
        expect(screen.queryByTestId(`${flow}-notice`)).toBeNull();
        expect(book).toHaveBeenCalledTimes(1);
      },
    );

    async function toPrizeReview(windowIndex = 0) {
      fireEvent.click(await screen.findByRole("button", { name: "Choose a pickup" }));
      const stores = await screen.findByRole("group", { name: "Pickup store" });
      fireEvent.click(within(stores).getAllByRole("button")[0]!);
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      fireEvent.click(await laterVisitDay(document.body));
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      fireEvent.click(
        within(screen.getByRole("group", { name: "Pickup time" })).getAllByRole("button")[
          windowIndex
        ]!,
      );
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      return screen.findByTestId("prize-review");
    }

    it("retries an unchanged choice with the same key, and a changed choice with a new one", async () => {
      const bookPrize = vi
        .fn()
        .mockRejectedValueOnce(new RewardsApiError("network", 0))
        .mockRejectedValueOnce(new RewardsApiError("network", 0))
        .mockResolvedValue({
          confirmationCode: "CG-WIN567",
          balance: 200,
          status: "pending_pickup",
        });
      const clients = liveClients({
        listRedemptions: vi.fn(async () => ({ redemptions: [], balance: 200, wins: [win] })),
        bookPrize,
      });
      renderApp("/rewards", { clients, rewardsApi: restoring() });
      let review = await toPrizeReview(0);
      fireEvent.click(within(review).getByRole("button", { name: "Confirm pickup" }));
      await within(review).findByText(/couldn’t confirm that went through/);
      fireEvent.click(within(review).getByRole("button", { name: "Confirm pickup" }));
      await waitFor(() => expect(bookPrize).toHaveBeenCalledTimes(2));
      const key = (n: number) => (bookPrize.mock.calls[n]![1] as { requestKey: string }).requestKey;
      expect(key(1)).toBe(key(0));

      // A different time: a new intent, so never the earlier booking back.
      fireEvent.click(within(review).getByRole("button", { name: "Back" }));
      fireEvent.click(
        within(screen.getByRole("group", { name: "Pickup time" })).getAllByRole("button")[1]!,
      );
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      review = await screen.findByTestId("prize-review");
      fireEvent.click(within(review).getByRole("button", { name: "Confirm pickup" }));
      expect((await screen.findByTestId("prize-done")).textContent).toContain("CG-WIN567");
      expect(key(2)).not.toBe(key(0));
    });

    it("says so when a retried booking comes back already ended", async () => {
      const clients = liveClients({
        listRedemptions: vi.fn(async () => ({ redemptions: [], balance: 200, wins: [win] })),
        bookPrize: vi.fn(async () => ({
          confirmationCode: "CG-OLD234",
          balance: 200,
          status: "cancelled" as const,
        })),
      });
      renderApp("/rewards", { clients, rewardsApi: restoring() });
      const review = await toPrizeReview(0);
      fireEvent.click(within(review).getByRole("button", { name: "Confirm pickup" }));
      expect(
        await within(review).findByText(/already booked, and it has since been cancelled/),
      ).toBeTruthy();
      expect(screen.queryByTestId("prize-done")).toBeNull();
    });
  });

  it("lists the member's history in plain words, newest first, with older pages on request (slice M5)", async () => {
    window.localStorage.clear();
    const listHistory = vi.fn(async (before?: string | null) =>
      before
        ? {
            rows: [
              {
                id: 1,
                kind: "qr_claim" as const,
                points: 10,
                title: "Scanned a Synthetic Lager card",
                detail: null,
                notice: null,
                created_at: "2026-12-01T02:00:00Z",
              },
            ],
            next: null,
          }
        : {
            rows: [
              {
                id: 3,
                kind: "staff_adjustment" as const,
                points: 1_500,
                title: "Adjusted by Current Guam: scan failed",
                detail: null,
                notice: "Current Guam added 1,500 points (scan failed).",
                created_at: "2026-12-09T02:00:00Z",
              },
              {
                id: 2,
                kind: "redemption" as const,
                points: -1_200,
                title: "Retired Synthetic Cap pickup CG-HIS234",
                detail: "Picked up Dec 9 at Tamuning Pickup Point",
                notice: null,
                created_at: "2026-12-05T02:00:00Z",
              },
            ],
            next: "2",
          },
    );
    renderApp("/rewards", { clients: liveClients({ listHistory }), rewardsApi: restoring() });
    const history = await screen.findByTestId("rewards-history");
    await within(history).findByText("Adjusted by Current Guam: scan failed");
    expect(within(history).getByTestId("history-3").textContent).toContain("+1,500");
    expect(within(history).getByTestId("history-2").textContent).toContain(
      "Picked up Dec 9 at Tamuning Pickup Point",
    );
    expect(within(history).getByTestId("history-2").textContent).toContain("−1,200");
    fireEvent.click(within(history).getByRole("button", { name: "Show older" }));
    await within(history).findByText("Scanned a Synthetic Lager card");
    expect(listHistory).toHaveBeenCalledWith("2");
    expect(within(history).queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("shows a change the member didn't make once, then never again on this device (slice M5)", async () => {
    window.localStorage.clear();
    const row = (id: number, notice: string | null) => ({
      id,
      kind: "redemption_refund" as const,
      points: 90,
      title: "Points back: Retired Synthetic Cap pickup",
      detail: "Not picked up in time: points returned Dec 18",
      notice,
      created_at: new Date().toISOString(),
    });
    const listHistory = vi.fn(async () => ({
      rows: [row(7, "Your Retired Synthetic Cap pickup expired. 90 points are back.")],
      next: null,
    }));
    renderApp("/rewards", { clients: liveClients({ listHistory }), rewardsApi: restoring() });
    const notice = await screen.findByTestId("member-notice");
    expect(notice.textContent).toContain(
      "Your Retired Synthetic Cap pickup expired. 90 points are back.",
    );
    fireEvent.click(within(notice).getByRole("button", { name: "OK" }));
    expect(screen.queryByTestId("member-notice")).toBeNull();
    cleanup();

    renderApp("/rewards", { clients: liveClients({ listHistory }), rewardsApi: restoring() });
    await screen.findByTestId("rewards-history");
    await waitFor(() => expect(listHistory.mock.calls.length).toBeGreaterThanOrEqual(3));
    expect(screen.queryByTestId("member-notice")).toBeNull();
  });

  it("says the account is open again once, from the server's reopened_at (slice M5)", async () => {
    window.localStorage.clear();
    const reopened = { ...ACCOUNT, reopened_at: new Date().toISOString() };
    const rewardsApi = () =>
      api({ restore: vi.fn(async () => reopened), me: vi.fn(async () => reopened) });
    renderApp("/rewards", { clients: liveClients(), rewardsApi: rewardsApi() });
    expect((await screen.findByTestId("member-notice")).textContent).toContain(
      "Your account is open again.",
    );
    cleanup();

    renderApp("/rewards", { clients: liveClients(), rewardsApi: rewardsApi() });
    await screen.findByTestId("member-code");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId("member-notice")).toBeNull();
  });

  it("under StrictMode the notice still shows once, and is only recorded once shown (slice M5)", async () => {
    window.localStorage.clear();
    const listHistory = vi.fn(async () => ({
      rows: [
        {
          id: 11,
          kind: "staff_adjustment" as const,
          points: 5,
          title: "Adjusted by Current Guam: goodwill",
          detail: null,
          notice: "Current Guam added 5 points (goodwill).",
          created_at: new Date().toISOString(),
        },
      ],
      next: null,
    }));
    render(
      <StrictMode>
        <MemoryRouter initialEntries={["/rewards"]}>
          <App clients={liveClients({ listHistory })} rewardsApi={restoring()} />
        </MemoryRouter>
      </StrictMode>,
    );
    expect((await screen.findByTestId("member-notice")).textContent).toContain(
      "Current Guam added 5 points (goodwill).",
    );
    // MemberNotice records the notice in an effect after the commit that put it on screen. The
    // notice arrives from a promise, outside act(), so that effect can run a task after findBy
    // sees the DOM (more often under StrictMode's double render): wait for the write.
    await waitFor(() =>
      expect(
        JSON.parse(window.localStorage.getItem("cg_member_seen_v3") ?? "{}")["CGR-SYNTHETIC2"],
      ).toMatchObject({ id: 11 }),
    );
  });

  it("never shows one member's history to the next member on the same phone (slice M5)", async () => {
    window.localStorage.clear();
    const memberB = { ...ACCOUNT, public_reference: "CGR-SYNTHETIC3" };
    let who: "A" | "B" = "A";
    let failForB = false;
    const listHistory = vi.fn(async () => {
      if (who === "B" && failForB) throw new Error("history down");
      return {
        rows: [
          {
            id: who === "A" ? 21 : 31,
            kind: "redemption" as const,
            points: -90,
            title: who === "A" ? "Member A cap pickup CG-AAA234" : "Member B scan",
            detail: null,
            notice: null,
            created_at: new Date().toISOString(),
          },
        ],
        next: null,
      };
    });
    for (const fail of [false, true]) {
      who = "A";
      failForB = fail;
      const rewardsApi = api({
        restore: vi.fn(async () => ACCOUNT),
        me: vi.fn(async () => (who === "A" ? ACCOUNT : memberB)),
        verify: vi.fn(async () => {
          who = "B";
          return memberB;
        }),
      });
      renderApp("/rewards", { clients: liveClients({ listHistory }), rewardsApi });
      await screen.findByText("Member A cap pickup CG-AAA234");
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      await waitFor(() => expect(screen.queryByTestId("rewards-history")).toBeNull());
      fireEvent.click(await screen.findByRole("button", { name: "Join, it’s free" }));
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
      const history = await screen.findByTestId("rewards-history");
      if (fail) await within(history).findByText(/We couldn’t load your history/);
      else await within(history).findByText("Member B scan");
      expect(screen.queryByText("Member A cap pickup CG-AAA234")).toBeNull();
      expect(document.body.textContent).not.toContain("CG-AAA234");
      cleanup();
    }
  });

  it("ignores member A's history load that settles after member B signs in (slice M5)", async () => {
    window.localStorage.clear();
    const memberB = { ...ACCOUNT, public_reference: "CGR-SYNTHETIC3" };
    const rowFor = (id: number, title: string) => ({
      rows: [
        {
          id,
          kind: "redemption" as const,
          points: -90,
          title,
          detail: null,
          notice: id === 21 ? "Late notice for A." : null,
          created_at: new Date().toISOString(),
        },
      ],
      next: null,
    });
    const slowA = deferred<ReturnType<typeof rowFor>>();
    let signedInB = false;
    const listHistory = vi.fn(() =>
      signedInB ? Promise.resolve(rowFor(31, "Member B scan")) : slowA.promise,
    );
    const rewardsApi = api({
      restore: vi.fn(async () => ACCOUNT),
      me: vi.fn(async () => (signedInB ? memberB : ACCOUNT)),
      verify: vi.fn(async () => {
        signedInB = true;
        return memberB;
      }),
    });
    renderApp("/rewards", { clients: liveClients({ listHistory }), rewardsApi });
    await screen.findByTestId("rewards-history");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    fireEvent.click(await screen.findByRole("button", { name: "Join, it’s free" }));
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
    const history = await screen.findByTestId("rewards-history");
    await within(history).findByText("Member B scan");

    // A's load lands late: neither its rows nor its notice reach B.
    slowA.resolve(rowFor(21, "Member A cap pickup CG-AAA234"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.body.textContent).not.toContain("CG-AAA234");
    expect(screen.queryByText("Late notice for A.")).toBeNull();
  });

  it("keeps the rows and says so when an older page fails (slice M5)", async () => {
    window.localStorage.clear();
    const first = {
      rows: [
        {
          id: 40,
          kind: "qr_claim" as const,
          points: 10,
          title: "Scanned a Synthetic Lager card",
          detail: null,
          notice: null,
          created_at: new Date().toISOString(),
        },
      ],
      next: "40",
    };
    const listHistory = vi.fn(async (before?: string | null) => {
      if (before) throw new RewardsApiError("service_unavailable", 503);
      return first;
    });
    renderApp("/rewards", { clients: liveClients({ listHistory }), rewardsApi: restoring() });
    const history = await screen.findByTestId("rewards-history");
    await within(history).findByText("Scanned a Synthetic Lager card");
    fireEvent.click(within(history).getByRole("button", { name: "Show older" }));
    expect((await within(history).findByTestId("history-more-error")).textContent).toContain(
      "We couldn’t load older history.",
    );
    expect(within(history).getByText("Scanned a Synthetic Lager card")).toBeTruthy();
    expect(within(history).getByRole("button", { name: "Show older" })).toBeTruthy();
  });

  it("finds an unseen notice behind a page of newer scans (slice M5)", async () => {
    window.localStorage.setItem(
      "cg_member_seen_v3",
      JSON.stringify({ "CGR-SYNTHETIC2": { id: 100, reopenedAt: null, at: 1 } }),
    );
    const scan = (id: number) => ({
      id,
      kind: "qr_claim" as const,
      points: 10,
      title: "Scanned a Synthetic Lager card",
      detail: null,
      notice: null,
      created_at: new Date().toISOString(),
    });
    const listHistory = vi.fn(async (before?: string | null) =>
      before
        ? {
            rows: [
              {
                ...scan(101),
                kind: "staff_adjustment" as const,
                notice: "Current Guam added 10 points (goodwill).",
              },
              scan(100),
            ],
            next: "100",
          }
        : { rows: Array.from({ length: 25 }, (_, i) => scan(126 - i)), next: "102" },
    );
    renderApp("/rewards", { clients: liveClients({ listHistory }), rewardsApi: restoring() });
    expect((await screen.findByTestId("member-notice")).textContent).toContain(
      "Current Guam added 10 points (goodwill).",
    );
    expect(listHistory).toHaveBeenCalledWith("102");
    expect(listHistory).not.toHaveBeenCalledWith("100");
  });

  it("re-reads pickups when an item opens at its limit, so a staff cancel frees it (slice M6)", async () => {
    let cancelledByStaff = false;
    const listRedemptions = vi.fn(async () => ({
      redemptions: [
        pickupRow("CG-STL234", "bl-trucker", {
          status: cancelledByStaff ? ("cancelled" as const) : ("pending_pickup" as const),
          cancellable: !cancelledByStaff,
        }),
      ],
      balance: 200,
    }));
    const clients = liveClients({ listRedemptions });
    const fixtureCatalog = clients.catalog.getCatalog;
    clients.catalog = {
      ...clients.catalog,
      getCatalog: async () => {
        const catalog = await fixtureCatalog();
        return {
          ...catalog,
          items: catalog.items.map((i) =>
            i.id === "bl-trucker" ? { ...i, perMemberLimit: 1 } : i,
          ),
        };
      },
    };
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    await screen.findByTestId("order-CG-STL234");
    cancelledByStaff = true;
    fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
    expect(await screen.findByText("Limit 1 per member")).toBeTruthy();
    await waitFor(() => expect(listRedemptions).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId("item-at-limit")).toBeNull());
    expect(
      within(screen.getByTestId("item-detail")).getByRole("button", { name: /Redeem · 80 pts/ }),
    ).toBeTruthy();
  });

  it("shows how long a waiting pickup is held, with the photo ID reminder (slice M5)", async () => {
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [pickupRow("CG-HLD234", "retired-cap", { expiresAt: "2026-12-18T08:00:00Z" })],
        balance: 200,
      })),
    });
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    expect((await screen.findByTestId("order-hold-CG-HLD234")).textContent).toBe(
      "Bring a photo ID. Held until Dec 18.",
    );
  });

  it("turns Redeem off once the member has the most an item allows (slice M6)", async () => {
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [
          pickupRow("CG-LIM234", "bl-trucker", { status: "fulfilled", cancellable: false }),
        ],
        balance: 200,
      })),
    });
    const fixtureCatalog = clients.catalog.getCatalog;
    clients.catalog = {
      ...clients.catalog,
      getCatalog: async () => {
        const catalog = await fixtureCatalog();
        return {
          ...catalog,
          items: catalog.items.map((i) =>
            i.id === "bl-trucker" ? { ...i, perMemberLimit: 1 } : i,
          ),
        };
      },
    };
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    await waitFor(() => expect(screen.getByTestId("rewards-points").textContent).toContain("200"));
    fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
    const button = await screen.findByTestId("item-at-limit");
    expect(button.textContent).toBe("You’ve got the most this item allows");
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("ignores a booking answer that lands after the member signed out", async () => {
    const clients = createFixtureClients();
    const late = deferred<{ confirmationCode: string; balance: number | null }>();
    clients.pickup.bookPickup = vi.fn(() => late.promise);
    renderApp("/rewards", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
    fireEvent.click(
      within(await screen.findByTestId("item-detail")).getByRole("button", { name: /Redeem/ }),
    );
    const storeStep = await screen.findByTestId("pickup-store");
    fireEvent.click(within(storeStep).getAllByRole("button", { pressed: false })[0]!);
    fireEvent.click(within(storeStep).getByRole("button", { name: "Continue" }));
    const dayStep = await screen.findByTestId("pickup-day");
    fireEvent.click(await laterVisitDay(dayStep));
    fireEvent.click(within(dayStep).getByRole("button", { name: "Continue" }));
    const windowStep = await screen.findByTestId("pickup-window");
    fireEvent.click(within(windowStep).getByRole("button", { name: /10 AM/ }));
    fireEvent.click(within(windowStep).getByRole("button", { name: "Continue" }));
    fireEvent.click(
      within(await screen.findByTestId("pickup-review")).getByRole("button", {
        name: "Confirm pickup",
      }),
    );

    // The demo member switches off (a sign-out), then back on, before the answer arrives.
    fireEvent.click(screen.getAllByTestId("demo-member-switch")[0]!);
    fireEvent.click(screen.getAllByTestId("demo-member-switch")[0]!);
    late.resolve({ confirmationCode: "CG-OLD234", balance: 5 });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId("order-CG-OLD234")).toBeNull();
    expect(screen.queryByTestId("pickup-done")).toBeNull();
    expect(within(screen.getByTestId("site-header")).getByText("85")).toBeTruthy();
  });

  it("re-reads the catalog after a booking, so stock is current", async () => {
    const clients = createFixtureClients();
    const getCatalog = vi.spyOn(clients.catalog, "getCatalog");
    renderApp("/rewards", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("rung-fokai-towel"));
    fireEvent.click(
      within(await screen.findByTestId("item-detail")).getByRole("button", { name: /Redeem/ }),
    );
    const storeStep = await screen.findByTestId("pickup-store");
    fireEvent.click(within(storeStep).getAllByRole("button", { pressed: false })[0]!);
    fireEvent.click(within(storeStep).getByRole("button", { name: "Continue" }));
    const dayStep = await screen.findByTestId("pickup-day");
    fireEvent.click(await laterVisitDay(dayStep));
    fireEvent.click(within(dayStep).getByRole("button", { name: "Continue" }));
    const windowStep = await screen.findByTestId("pickup-window");
    fireEvent.click(within(windowStep).getByRole("button", { name: /10 AM/ }));
    fireEvent.click(within(windowStep).getByRole("button", { name: "Continue" }));
    const before = getCatalog.mock.calls.length;
    fireEvent.click(
      within(await screen.findByTestId("pickup-review")).getByRole("button", {
        name: "Confirm pickup",
      }),
    );
    await screen.findByTestId("pickup-done");
    await waitFor(() => expect(getCatalog.mock.calls.length).toBe(before + 1));
  });

  it("moves a booked visit to another time with Change time, and shows the store address (slice R4)", async () => {
    const reschedulePickup = vi.fn(
      async (code: string, visit: { day: string; windowId: string }) => ({
        ...pickupRow(code, "retired-cap", {
          storeId: "day-buy-day",
          storeName: "Day Buy Day",
          day: visit.day,
          windowId: visit.windowId,
          windowLabel: "4 – 6 PM",
          reschedulable: true,
        }),
      }),
    );
    const visitDays = vi.fn(async () => [
      {
        iso: "2027-01-06",
        dow: "Wed",
        label: "Jan 6",
        long: "Wednesday, Jan 6",
        windows: [
          { id: "am", label: "10 AM – 12 PM", open: false, reason: "full" as const },
          { id: "pm", label: "4 – 6 PM", open: true, reason: null },
        ],
      },
    ]);
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [
          pickupRow("CG-MOV234", "retired-cap", {
            storeId: "day-buy-day",
            storeName: "Day Buy Day",
            storeAddress: "1 Sample Road, Piti",
            windowId: "mid",
            reschedulable: true,
          }),
        ],
        balance: 200,
      })),
      visitDays,
      reschedulePickup,
    });
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    expect((await screen.findByTestId("order-address-CG-MOV234")).textContent).toBe(
      "1 Sample Road, Piti",
    );
    fireEvent.click(screen.getByTestId("order-reschedule-CG-MOV234"));
    const dayStep = await screen.findByTestId("reschedule-day");
    expect(within(dayStep).getByTestId("reschedule-current").textContent).toContain("1 – 3 PM");
    fireEvent.click(await laterVisitDay(dayStep));
    fireEvent.click(within(dayStep).getByRole("button", { name: "Continue" }));
    const windowStep = await screen.findByTestId("reschedule-window");
    const full = within(windowStep).getByRole("button", { name: /10 AM/ }) as HTMLButtonElement;
    expect(full.disabled).toBe(true);
    expect(full.textContent).toContain("Full");
    fireEvent.click(within(windowStep).getByRole("button", { name: /4 – 6 PM/ }));
    fireEvent.click(within(windowStep).getByTestId("reschedule-save"));
    expect((await screen.findByTestId("reschedule-done")).textContent).toContain(
      "Wednesday, January 6, 4 – 6 PM at Day Buy Day",
    );
    expect(reschedulePickup).toHaveBeenCalledWith("CG-MOV234", {
      day: "2027-01-06",
      windowId: "pm",
    });
    expect(screen.getByTestId("order-CG-MOV234").textContent).toContain("4 – 6 PM");
  });

  it("says a missed visit keeps its points and offers no Change time (slice R4)", async () => {
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [
          pickupRow("CG-MIS234", "retired-cap", {
            storeId: "day-buy-day",
            visitMissed: true,
            reschedulable: false,
            cancellable: false,
          }),
        ],
        balance: 200,
      })),
    });
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    expect((await screen.findByTestId("order-missed-CG-MIS234")).textContent).toContain(
      "Your points are held",
    );
    expect(screen.queryByTestId("order-reschedule-CG-MIS234")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel pickup CG-MIS234" })).toBeNull();
  });

  it("drops the held-until date under the hold rule, and words a missed prize (slice R4)", async () => {
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [
          pickupRow("CG-HLR234", "retired-cap", { expiresAt: "2026-12-18T08:00:00Z" }),
          pickupRow("CG-PRZ234", "retired-cap", {
            prize: true,
            visitMissed: true,
            reschedulable: false,
            cancellable: false,
          }),
        ],
        balance: 200,
      })),
    });
    const fixtureCatalog = clients.catalog.getCatalog;
    clients.catalog = {
      ...clients.catalog,
      getCatalog: async () => ({ ...(await fixtureCatalog()), holdMissed: true }),
    };
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    await waitFor(() =>
      expect(screen.getByTestId("order-hold-CG-HLR234").textContent).toBe("Bring a photo ID."),
    );
    const prize = screen.getByTestId("order-missed-CG-PRZ234").textContent ?? "";
    expect(prize).toContain("new time for your prize");
    expect(prize).not.toContain("points");
  });

  it("keeps a pickup whose time has started, says why, and drops its buttons (slice R4)", async () => {
    // The reload stays in flight: the buttons go on the refusal itself, not on the new list.
    const listRedemptions = vi
      .fn()
      .mockResolvedValueOnce({
        redemptions: [
          pickupRow("CG-STR234", "bl-trucker", { reschedulable: true, storeId: "day-buy-day" }),
        ],
        balance: 200,
      })
      .mockReturnValue(new Promise(() => {}));
    const clients = liveClients({
      listRedemptions,
      cancelPickup: vi.fn(async () => Promise.reject(new RewardsApiError("visit_started", 409))),
    });
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-STR234" }));
    confirmCancel();
    const order = await screen.findByTestId("order-CG-STR234");
    expect((await within(order).findByRole("alert")).textContent).toBe(ERROR_COPY.visit_started);
    await waitFor(() => expect(listRedemptions).toHaveBeenCalledTimes(2));
    expect(within(order).queryByRole("button", { name: "Cancel pickup CG-STR234" })).toBeNull();
    expect(screen.queryByTestId("order-reschedule-CG-STR234")).toBeNull();
  });

  it("sends Change time back to the days when the picked day closes, and reads them again (slice R4)", async () => {
    const day = (iso: string, long: string) => ({
      iso,
      dow: "Wed",
      label: iso,
      long,
      windows: [{ id: "pm", label: "4 – 6 PM", open: true, reason: null }],
    });
    const visitDays = vi
      .fn()
      .mockResolvedValueOnce([day("2027-01-06", "Wednesday, Jan 6")])
      .mockResolvedValue([day("2027-01-07", "Thursday, Jan 7")]);
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [
          pickupRow("CG-CLS234", "retired-cap", {
            storeId: "day-buy-day",
            windowId: "mid",
            reschedulable: true,
          }),
        ],
        balance: 200,
      })),
      visitDays,
      reschedulePickup: vi.fn(async () =>
        Promise.reject(new RewardsApiError("invalid_pickup_day", 422)),
      ),
    });
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    fireEvent.click(await screen.findByTestId("order-reschedule-CG-CLS234"));
    const dayStep = await screen.findByTestId("reschedule-day");
    fireEvent.click(await within(dayStep).findByRole("button", { name: /Jan 6/ }));
    fireEvent.click(within(dayStep).getByRole("button", { name: "Continue" }));
    const windowStep = await screen.findByTestId("reschedule-window");
    fireEvent.click(within(windowStep).getByRole("button", { name: /4 – 6 PM/ }));
    fireEvent.click(within(windowStep).getByTestId("reschedule-save"));
    const back = await screen.findByTestId("reschedule-day");
    expect(within(back).getByTestId("reschedule-day-error").textContent).toBe(
      ERROR_COPY.invalid_pickup_day,
    );
    await within(back).findByRole("button", { name: /Jan 7/ });
    expect(within(back).queryByRole("button", { name: /Jan 6/ })).toBeNull();
    expect(visitDays).toHaveBeenCalledTimes(2);
  });

  it("says no open times without offering another store in Change time (slice R4)", async () => {
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [
          pickupRow("CG-NON234", "retired-cap", { storeId: "day-buy-day", reschedulable: true }),
        ],
        balance: 200,
      })),
      visitDays: vi.fn(async () => []),
    });
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    fireEvent.click(await screen.findByTestId("order-reschedule-CG-NON234"));
    const none = await screen.findByTestId("visit-days-none");
    expect(none.textContent).toContain("Your pickup stays booked");
    expect(none.textContent).not.toContain("another store");
  });

  it("shows a pending pickup whose item left the catalog, with its code and Cancel", async () => {
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [pickupRow("CG-GONE23", "retired-cap")],
        balance: 200,
      })),
    });
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    const order = await screen.findByTestId("order-CG-GONE23");
    expect(order.textContent).toContain("Retired Synthetic Cap");
    expect(within(order).getByRole("button", { name: "Cancel pickup CG-GONE23" })).toBeTruthy();
  });

  it("shows a pending pickup's chosen photo after its item left the catalog", async () => {
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [
          pickupRow("CG-GONE24", "retired-cap", {
            imageUrl: "https://media.current-e2e.invalid/media/2026/cap-medium.webp",
          }),
        ],
        balance: 200,
      })),
    });
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    const order = await screen.findByTestId("order-CG-GONE24");
    expect(order.querySelector("img")?.getAttribute("src")).toBe(
      "https://media.current-e2e.invalid/media/2026/cap-medium.webp",
    );
    expect(within(order).queryByTestId("item-photo-placeholder")).toBeNull();
  });

  it("offers a retry when the pickups list fails to load", async () => {
    const listRedemptions = vi
      .fn()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce({ redemptions: [pickupRow("CG-BACK23", "bl-trucker")], balance: 200 });
    const clients = liveClients({ listRedemptions });
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    const failed = await screen.findByTestId("pickups-error");
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("order-CG-BACK23")).toBeTruthy();
    expect(screen.queryByTestId("pickups-error")).toBeNull();
  });

  it("reloads the balance from /me after two cancels answer out of order", async () => {
    const first = deferred<{ balance: number | null }>();
    const second = deferred<{ balance: number | null }>();
    const cancelPickup = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [pickupRow("CG-ONE234", "bl-trucker"), pickupRow("CG-TWO234", "fokai-towel")],
        balance: 40,
      })),
      cancelPickup,
    });
    const reconcile = deferred<typeof ACCOUNT>();
    const me = vi.fn(() => reconcile.promise);
    renderApp("/rewards", {
      clients,
      rewardsApi: api({ restore: vi.fn(async () => ({ ...ACCOUNT, points_balance: 40 })), me }),
    });
    await waitFor(() =>
      expect(within(screen.getByTestId("site-header")).getByText("40")).toBeTruthy(),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-ONE234" }));
    confirmCancel();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-TWO234" }));
    confirmCancel();
    // The second cancel started later but its answer (80) arrives first; the first's (120) is
    // older by start order and is ignored, so only /me can settle it.
    second.resolve({ balance: 80 });
    first.resolve({ balance: 120 });
    await waitFor(() => expect(me).toHaveBeenCalled());
    expect(within(screen.getByTestId("site-header")).getByText("80")).toBeTruthy();
    reconcile.resolve({ ...ACCOUNT, points_balance: 120 });
    await waitFor(() =>
      expect(within(screen.getByTestId("site-header")).getByText("120")).toBeTruthy(),
    );
  });

  it("counts a raffle entry once when the server's list already includes it", async () => {
    const list = deferred<{ redemptions: MemberRedemption[]; balance: number | null }>();
    const clients = liveClients({
      listRedemptions: vi.fn(() => list.promise),
      enterRaffle: vi.fn(async () => ({ confirmationCode: "CG-RAF234", balance: 180 })),
    });
    const rewardsApi = restoring();
    renderApp("/rewards", { clients, rewardsApi });
    fireEvent.click(await screen.findByTestId("rung-raffle-canopy"));
    const detail = await screen.findByTestId("item-detail");
    fireEvent.click(within(detail).getByRole("button", { name: /Enter/ }));
    await screen.findByTestId("raffle-done");
    list.resolve({
      redemptions: [
        {
          ...pickupRow("CG-RAF234", "raffle-canopy"),
          kind: "raffle_entry",
          status: "entered",
          entries: 1,
          cancellable: false,
        },
        pickupRow("CG-PKP234", "bl-trucker"),
      ],
      balance: 180,
    });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    // The server list has rendered (its pickup is showing) before the count is checked.
    await screen.findByTestId("order-CG-PKP234");
    expect(screen.getAllByText(/You have 1 entry/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/You have 2 entries/)).toBeNull();
  });

  it("labels only demo raffles as demo on the entry confirmation", async () => {
    const clients = createFixtureClients();
    const base = await clients.catalog.getCatalog();
    clients.catalog.getCatalog = async () => ({
      ...base,
      items: base.items.map((i) => (i.id === "raffle-canopy" ? { ...i, raffleNotice: null } : i)),
    });
    renderApp("/rewards", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("rung-raffle-canopy"));
    const detail = await screen.findByTestId("item-detail");
    expect(detail.textContent).not.toContain("Demo — Official Rules");
    expect(detail.textContent).not.toContain("demo date");
    fireEvent.click(within(detail).getByRole("button", { name: /Enter/ }));
    await screen.findByTestId("raffle-done");
    expect(screen.queryByTestId("raffle-done-demo")).toBeNull();
  });

  async function toReview(itemTestId: string) {
    fireEvent.click(await screen.findByTestId(itemTestId));
    fireEvent.click(
      within(await screen.findByTestId("item-detail")).getByRole("button", { name: /Redeem/ }),
    );
    const storeStep = await screen.findByTestId("pickup-store");
    fireEvent.click(within(storeStep).getAllByRole("button", { pressed: false })[0]!);
    fireEvent.click(within(storeStep).getByRole("button", { name: "Continue" }));
    const dayStep = await screen.findByTestId("pickup-day");
    fireEvent.click(await laterVisitDay(dayStep));
    fireEvent.click(within(dayStep).getByRole("button", { name: "Continue" }));
    const windowStep = await screen.findByTestId("pickup-window");
    fireEvent.click(within(windowStep).getByRole("button", { name: /10 AM/ }));
    fireEvent.click(within(windowStep).getByRole("button", { name: "Continue" }));
    return screen.findByTestId("pickup-review");
  }

  it("sends the confirmed price and intent key, and explains a price change", async () => {
    const clients = createFixtureClients();
    const book = vi.fn(async (booking: unknown) => {
      void booking;
      return Promise.reject(new RewardsApiError("price_changed", 409));
    });
    clients.pickup.bookPickup = book;
    renderApp("/rewards", { session: DEMO, clients });
    const review = await toReview("rung-bl-trucker");
    fireEvent.click(within(review).getByRole("button", { name: "Confirm pickup" }));
    expect(await within(review).findByText(/price changed since you checked it/)).toBeTruthy();
    expect(book.mock.calls[0]![0]).toMatchObject({
      expectedPoints: 80,
      requestKey: expect.stringMatching(/^cg/),
    });
  });

  it("clears the email error once the address is edited", async () => {
    renderApp("/rewards", { session: DEMO });
    const review = await toReview("rung-fokai-towel");
    fireEvent.change(within(review).getByTestId("receipt-email"), { target: { value: "nope" } });
    fireEvent.click(within(review).getByRole("button", { name: "Confirm pickup" }));
    expect(await within(review).findByText(/valid email address/)).toBeTruthy();
    fireEvent.change(within(review).getByTestId("receipt-email"), { target: { value: "" } });
    expect(within(review).queryByText(/valid email address/)).toBeNull();
  });

  it("tells the member when the receipt couldn't be sent, without offering to book again", async () => {
    const clients = liveClients({
      bookPickup: vi.fn(async () => ({
        confirmationCode: "CG-RCP234",
        balance: 120,
        receiptQueued: false,
      })),
    });
    const rewardsApi = restoring();
    renderApp("/rewards", { clients, rewardsApi });
    const review = await toReview("rung-bl-trucker");
    fireEvent.change(within(review).getByTestId("receipt-email"), {
      target: { value: "member@example.test" },
    });
    fireEvent.click(within(review).getByRole("button", { name: "Confirm pickup" }));
    const done = await screen.findByTestId("pickup-done");
    expect(within(done).getByTestId("receipt-failed").textContent).toContain(
      "couldn’t send the receipt",
    );
    expect(within(done).queryByRole("button", { name: /Confirm|Redeem/ })).toBeNull();
  });

  it("shows the entries actually submitted, even if + was pressed while sending", async () => {
    const clients = createFixtureClients();
    const late = deferred<{ confirmationCode: string; balance: number | null }>();
    clients.pickup.enterRaffle = vi.fn(() => late.promise);
    renderApp("/rewards", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("rung-raffle-canopy"));
    const detail = await screen.findByTestId("item-detail");
    fireEvent.click(within(detail).getByRole("button", { name: /Enter/ }));
    fireEvent.click(within(detail).getByRole("button", { name: "One more entry" }));
    late.resolve({ confirmationCode: "CG-QTY234", balance: null });
    const done = await screen.findByTestId("raffle-done");
    expect(done.textContent).toContain("1 entry for the");
  });

  it("says pickup is unavailable when no store takes pickups", async () => {
    const clients = createFixtureClients();
    clients.pickup.listStores = vi.fn(async () => []);
    renderApp("/rewards", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
    const detail = await screen.findByTestId("item-detail");
    expect((within(detail).getByTestId("pickup-unavailable") as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(detail.textContent).not.toMatch(/one of \d+ stores/);
  });

  it("says pickup is unavailable when admin has set no pickup times (none are invented)", async () => {
    const clients = createFixtureClients();
    clients.pickup.windows = vi.fn(() => []);
    renderApp("/rewards", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
    const detail = await screen.findByTestId("item-detail");
    expect((within(detail).getByTestId("pickup-unavailable") as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(detail.textContent).toContain("No pickup times are set right now.");
    expect(detail.textContent).not.toMatch(/\d+ (AM|PM)/);
  });

  it("a sold-out item with no pickup times still offers Notify me when it's back", async () => {
    const clients = createFixtureClients();
    clients.pickup.windows = vi.fn(() => []);
    const base = await clients.catalog.getCatalog();
    clients.catalog.getCatalog = async () => ({
      ...base,
      items: base.items.map((i) =>
        i.id === "bl-trucker" ? { ...i, soldOut: true, stockLeft: 0, numericId: 34 } : i,
      ),
    });
    renderApp("/rewards", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
    const detail = await screen.findByTestId("item-detail");
    expect((within(detail).getByTestId("item-sold-out") as HTMLButtonElement).disabled).toBe(true);
    expect(within(detail).getByTestId("item-notify-restock").textContent).toContain(
      "Notify me when it’s back",
    );
    expect(within(detail).queryByTestId("pickup-unavailable")).toBeNull();
    expect(within(detail).queryByRole("button", { name: /Redeem/ })).toBeNull();
  });

  it("starts over at the store step if the chosen store leaves the list", async () => {
    let stores = (await createFixtureClients().pickup.listStores()).slice(0, 1);
    const clients = liveClients({
      listStores: vi.fn(async () => stores),
      listRedemptions: vi.fn(async () => ({
        redemptions: [pickupRow("CG-OLD234", "fokai-towel")],
        balance: 200,
      })),
      cancelPickup: vi.fn(async () => ({ balance: 240 })),
    });
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    await screen.findByTestId("order-CG-OLD234");
    fireEvent.click(await screen.findByTestId("rung-bl-trucker"));
    fireEvent.click(
      within(await screen.findByTestId("item-detail")).getByRole("button", { name: /Redeem/ }),
    );
    const storeStep = await screen.findByTestId("pickup-store");
    fireEvent.click(within(storeStep).getAllByRole("button", { pressed: false })[0]!);
    fireEvent.click(within(storeStep).getByRole("button", { name: "Continue" }));
    await screen.findByTestId("pickup-day");
    stores = [];
    // A cancel elsewhere refreshes the catalog; the chosen store is gone.
    fireEvent.click(screen.getByRole("button", { name: "Cancel pickup CG-OLD234" }));
    confirmCancel();
    expect(await screen.findByTestId("pickup-notice")).toBeTruthy();
    expect(screen.queryByTestId("raffle-done")).toBeNull();
  });

  it("drops a late 401 from a cancel after the member switched, keeping the new session", async () => {
    const late = deferred<{ balance: number | null }>();
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [pickupRow("CG-LTE234", "bl-trucker")],
        balance: 200,
      })),
      cancelPickup: vi.fn(() => late.promise),
    });
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-LTE234" }));
    confirmCancel();
    fireEvent.click(screen.getAllByRole("button", { name: "Sign out" })[0]!);
    fireEvent.click((await screen.findAllByTestId("demo-member-switch"))[0]!);
    await waitFor(() =>
      expect(within(screen.getByTestId("site-header")).getByText("85")).toBeTruthy(),
    );
    late.reject(new RewardsApiError("invalid_consumer_token", 401));
    await new Promise((r) => setTimeout(r, 20));
    expect(within(screen.getByTestId("site-header")).getByText("85")).toBeTruthy();
  });

  it("removes Cancel when the server says the pickup is no longer pending, and reloads", async () => {
    const listRedemptions = vi
      .fn()
      .mockResolvedValueOnce({ redemptions: [pickupRow("CG-NPD234", "bl-trucker")], balance: 200 })
      .mockResolvedValue({ redemptions: [], balance: 290 });
    const me = vi.fn(async () => ({ ...ACCOUNT, points_balance: 290 }));
    const clients = liveClients({
      listRedemptions,
      cancelPickup: vi.fn(async () => Promise.reject(new RewardsApiError("not_pending", 409))),
    });
    renderApp("/rewards", { clients, rewardsApi: restoring(me) });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-NPD234" }));
    confirmCancel();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Cancel pickup CG-NPD234" })).toBeNull(),
    );
    await waitFor(() => expect(listRedemptions).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(within(screen.getByTestId("site-header")).getByText("290")).toBeTruthy(),
    );
  });

  it("shows that pickups are loading rather than an empty list", async () => {
    const list = deferred<{ redemptions: MemberRedemption[]; balance: number | null }>();
    const clients = liveClients({ listRedemptions: vi.fn(() => list.promise) });
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    expect(await screen.findByTestId("pickups-loading")).toBeTruthy();
    list.resolve({ redemptions: [pickupRow("CG-LDG234", "bl-trucker")], balance: 200 });
    await screen.findByTestId("order-CG-LDG234");
    expect(screen.queryByTestId("pickups-loading")).toBeNull();
  });

  it("never lets an older catalog read overwrite a newer one", async () => {
    const base = await createFixtureClients().catalog.getCatalog();
    const soldOutTrucker = {
      ...base,
      items: base.items.map((i) => (i.id === "bl-trucker" ? { ...i, soldOut: true } : i)),
    };
    const older = deferred<typeof base>();
    const newer = deferred<typeof base>();
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [pickupRow("CG-AAA234", "fokai-towel"), pickupRow("CG-BBB234", "bud-stein")],
        balance: 200,
      })),
      cancelPickup: vi.fn(async () => ({ balance: 240 })),
    });
    clients.catalog.getCatalog = vi
      .fn()
      .mockResolvedValueOnce(base)
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise);
    renderApp("/rewards", { clients, rewardsApi: restoring() });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-AAA234" }));
    confirmCancel();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-BBB234" }));
    confirmCancel();
    await waitFor(() => expect(clients.catalog.getCatalog).toHaveBeenCalledTimes(3));
    newer.resolve(base);
    await new Promise((r) => setTimeout(r, 10));
    older.resolve(soldOutTrucker);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId("rung-bl-trucker").getAttribute("data-sold-out")).toBeNull();
  });

  it("offers a balance refresh when the reconcile read fails", async () => {
    const first = deferred<{ balance: number | null }>();
    const second = deferred<{ balance: number | null }>();
    const me = vi
      .fn()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce({ ...ACCOUNT, points_balance: 120 });
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [pickupRow("CG-ONE234", "bl-trucker"), pickupRow("CG-TWO234", "fokai-towel")],
        balance: 40,
      })),
      cancelPickup: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise),
    });
    renderApp("/rewards", {
      clients,
      rewardsApi: api({ restore: vi.fn(async () => ({ ...ACCOUNT, points_balance: 40 })), me }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-ONE234" }));
    confirmCancel();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-TWO234" }));
    confirmCancel();
    second.resolve({ balance: 80 });
    first.resolve({ balance: 120 });
    const stale = await screen.findByTestId("balance-stale");
    fireEvent.click(within(stale).getByRole("button", { name: "Refresh" }));
    await waitFor(() =>
      expect(within(screen.getByTestId("site-header")).getByText("120")).toBeTruthy(),
    );
    expect(screen.queryByTestId("balance-stale")).toBeNull();
  });

  it("shows a placeholder instead of requesting the media folder when an item has no photo", async () => {
    const clients = createFixtureClients();
    const base = await clients.catalog.getCatalog();
    clients.catalog.getCatalog = async () => ({
      ...base,
      items: base.items.map((i) =>
        i.id === "bl-trucker" ? { ...i, image: { path: "", alt: "Trucker hat" } } : i,
      ),
    });
    renderApp("/rewards", { session: DEMO, clients });
    const rung = await screen.findByTestId("rung-bl-trucker");
    expect(rung.querySelector("img")).toBeNull();
    expect(within(rung).getByTestId("item-photo-placeholder")).toBeTruthy();
  });

  it("doesn't report a receipt failure for a replayed booking (outcome unknown)", async () => {
    const clients = liveClients({
      bookPickup: vi.fn(async () => ({
        confirmationCode: "CG-RPL234",
        balance: 120,
        receiptQueued: null,
        status: "pending_pickup" as const,
        replayed: true,
      })),
    });
    const rewardsApi = restoring();
    renderApp("/rewards", { clients, rewardsApi });
    const review = await toReview("rung-bl-trucker");
    fireEvent.change(within(review).getByTestId("receipt-email"), {
      target: { value: "member@example.test" },
    });
    fireEvent.click(within(review).getByRole("button", { name: "Confirm pickup" }));
    const done = await screen.findByTestId("pickup-done");
    expect(within(done).queryByTestId("receipt-failed")).toBeNull();
  });

  it("says a replayed booking that was since cancelled is over, without adding a live pickup", async () => {
    const clients = liveClients({
      bookPickup: vi.fn(async () => ({
        confirmationCode: "CG-GON234",
        balance: 200,
        receiptQueued: null,
        status: "cancelled" as const,
        replayed: true,
      })),
    });
    const rewardsApi = restoring();
    renderApp("/rewards", { clients, rewardsApi });
    const review = await toReview("rung-bl-trucker");
    fireEvent.click(within(review).getByRole("button", { name: "Confirm pickup" }));
    expect(
      await within(review).findByText(/already booked, and it has since been cancelled/),
    ).toBeTruthy();
    expect(screen.queryByTestId("pickup-done")).toBeNull();
    expect(screen.queryByTestId("order-CG-GON234")).toBeNull();
  });

  it("shows a raffle whose draw has passed as closed, not as waiting for rules", async () => {
    const clients = createFixtureClients();
    const base = await clients.catalog.getCatalog();
    clients.catalog.getCatalog = async () => ({
      ...base,
      items: base.items.map((i) =>
        i.id === "raffle-canopy"
          ? { ...i, entriesOpen: false, entriesClosedReason: "draw_passed" as const }
          : i,
      ),
    });
    renderApp("/rewards", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("rung-raffle-canopy"));
    const detail = await screen.findByTestId("item-detail");
    expect(within(detail).getByTestId("raffle-ended").textContent).toContain("Draw closed");
    expect(within(detail).queryByTestId("raffle-closed")).toBeNull();
  });

  it("shows a called-off drawing as closed, with its points back and no way to enter (slice D1)", async () => {
    const clients = createFixtureClients();
    const base = await clients.catalog.getCatalog();
    clients.catalog.getCatalog = async () => ({
      ...base,
      items: base.items.map((i) =>
        i.id === "raffle-canopy"
          ? { ...i, entriesOpen: false, entriesClosedReason: "called_off" as const }
          : i,
      ),
    });
    renderApp("/rewards", { session: DEMO, clients });
    fireEvent.click(await screen.findByTestId("rung-raffle-canopy"));
    const detail = await screen.findByTestId("item-detail");
    const closed = within(detail).getByTestId("raffle-called-off") as HTMLButtonElement;
    expect(closed.textContent).toContain("Drawing called off");
    expect(closed.disabled).toBe(true);
    expect(detail.textContent).toContain("Everyone’s points went back.");
    expect(within(detail).queryByRole("button", { name: /^Enter/ })).toBeNull();
    expect(within(detail).queryByTestId("raffle-closed")).toBeNull();
  });

  it("drops a pickup booked in this tab once the server says it's no longer pending", async () => {
    const listRedemptions = vi.fn(async () => ({ redemptions: [], balance: 120 }));
    const clients = liveClients({
      listRedemptions,
      bookPickup: vi.fn(async () => ({
        confirmationCode: "CG-TAB234",
        balance: 120,
        status: "pending_pickup" as const,
      })),
      cancelPickup: vi.fn(async () => Promise.reject(new RewardsApiError("not_pending", 409))),
    });
    const rewardsApi = restoring();
    renderApp("/rewards", { clients, rewardsApi });
    const review = await toReview("rung-bl-trucker");
    fireEvent.click(within(review).getByRole("button", { name: "Confirm pickup" }));
    fireEvent.click(
      within(await screen.findByTestId("pickup-done")).getByRole("button", { name: "Done" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-TAB234" }));
    confirmCancel();
    await waitFor(() => expect(screen.queryByTestId("order-CG-TAB234")).toBeNull());
  });

  it("keeps the stale-balance warning when an older reconcile read lands after a newer one failed", async () => {
    const [a, b, c, d] = [0, 1, 2, 3].map(() => deferred<{ balance: number | null }>());
    const olderRead = deferred<typeof ACCOUNT>();
    const me = vi
      .fn()
      .mockReturnValueOnce(olderRead.promise)
      .mockRejectedValueOnce(new Error("down"));
    const clients = liveClients({
      listRedemptions: vi.fn(async () => ({
        redemptions: [
          pickupRow("CG-AAA234", "bl-trucker"),
          pickupRow("CG-BBB234", "fokai-towel"),
          pickupRow("CG-CCC234", "bud-stein"),
          pickupRow("CG-DDD234", "bud-corduroy-hat"),
        ],
        balance: 40,
      })),
      cancelPickup: vi
        .fn()
        .mockReturnValueOnce(a!.promise)
        .mockReturnValueOnce(b!.promise)
        .mockReturnValueOnce(c!.promise)
        .mockReturnValueOnce(d!.promise),
    });
    renderApp("/rewards", {
      clients,
      rewardsApi: api({ restore: vi.fn(async () => ({ ...ACCOUNT, points_balance: 40 })), me }),
    });
    // Pair 1 overlaps and starts reconcile #1 (its /me stays pending).
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-AAA234" }));
    confirmCancel();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-BBB234" }));
    confirmCancel();
    a!.resolve({ balance: 80 });
    b!.resolve({ balance: 120 });
    await waitFor(() => expect(me).toHaveBeenCalledTimes(1));
    // Pair 2 overlaps, applies a newer balance, and its reconcile #2 fails.
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-CCC234" }));
    confirmCancel();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel pickup CG-DDD234" }));
    confirmCancel();
    c!.resolve({ balance: 160 });
    d!.resolve({ balance: 200 });
    await screen.findByTestId("balance-stale");
    // The older read finally lands: obsolete, so it must not clear the warning.
    olderRead.resolve({ ...ACCOUNT, points_balance: 120 });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId("balance-stale")).toBeTruthy();
  });
});
