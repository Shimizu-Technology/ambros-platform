// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { createFixtureClients, type DataClients } from "../data/clients";
import { EventMarker } from "../flows/EventSheet";
import type { CurrentEvent } from "../data/types";
import type { RewardsApi } from "../lib/rewardsApi";
import { setPendingScanCode } from "../lib/scanCode";
import type { Session } from "../state/AppState";

afterEach(() => {
  cleanup();
  setPendingScanCode(null);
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

describe("EventMarker", () => {
  it("always shows 21+ on an alcohol event, even a drop event", () => {
    const event = { adultOnly: true, isDrop: true, isFree: true } as CurrentEvent;
    render(<EventMarker event={event} />);
    expect(screen.getByText("21+")).toBeTruthy();
    expect(screen.queryByText("Drop")).toBeNull();
  });
});
