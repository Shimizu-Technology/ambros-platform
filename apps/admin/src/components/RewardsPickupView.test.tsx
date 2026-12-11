// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { PickupDeskPickup, PickupDeskResponse } from "../types/admin";
import { classifySearch, closedSentence, whenWords } from "../lib/pickupDesk";
import { RewardsPickupView } from "./RewardsPickupView";

afterEach(cleanup);
beforeEach(() => window.localStorage.clear());

// Reserved demo numbers (555-01xx), built at runtime so none is committed to this public repo.
const LINE = ["01", "23"].join("");
const TYPED = `(671) 555-${LINE}`;
const TYPED_E164_STYLE = `+1 671 555 ${LINE}`;

const STORE_A = { id: 5, name: "Synthetic Store A", village: "Tamuning", active: true };
const STORE_B = { id: 6, name: "Synthetic Store B", village: "Dededo", active: true };

function pickup(overrides: Partial<PickupDeskPickup> = {}): PickupDeskPickup {
  return {
    id: 9,
    confirmation_code: "CG-ABC234",
    status: "pending_pickup",
    member_reference: "CGR-•••••XYZ",
    item_title: "Synthetic Hat",
    selected_size: "M",
    pickup_store: { id: 5, name: "Synthetic Store A" },
    pickup_date: "2026-12-10",
    pickup_window_label: "1 – 3 PM",
    pickup_window_ends_at: "2026-12-10T05:00:00Z",
    window_over: false,
    expires_at: "2026-12-17T05:00:00Z",
    collected_at: null,
    collected_by: null,
    no_show_at: null,
    no_show_by: null,
    cancelled_at: null,
    expired_at: null,
    ...overrides,
  };
}

function deskFor(
  storeId: number | null,
  extra: Partial<PickupDeskResponse> = {},
): PickupDeskResponse {
  return {
    stores: [STORE_A],
    store_fixed: true,
    store_id: storeId,
    today: "2026-12-10",
    pending: [],
    done_today: [],
    ...extra,
  };
}

function makeApi(overrides: Partial<AdminApiClient> = {}) {
  return {
    getPickupDesk: vi.fn().mockResolvedValue(deskFor(5)),
    lookupPickups: vi.fn().mockResolvedValue({ pickups: [pickup()] }),
    fulfillPickup: vi.fn().mockResolvedValue({
      pickup: pickup({
        status: "fulfilled",
        collected_at: new Date().toISOString(),
        collected_by: "Sam Example",
      }),
      replayed: false,
    }),
    markPickupNoShow: vi.fn().mockResolvedValue({
      pickup: pickup({
        status: "no_show",
        no_show_at: new Date().toISOString(),
        no_show_by: "Sam Example",
      }),
      replayed: false,
    }),
    ...overrides,
  } as unknown as AdminApiClient;
}

async function find(api: AdminApiClient, text = "cg-abc234") {
  render(<RewardsPickupView api={api} refreshMs={0} />);
  const input = await screen.findByLabelText("Pickup code or phone number");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Find pickup" }));
  return input as HTMLInputElement;
}

describe("classifySearch", () => {
  it("treats anything with letters or six digits or fewer as a code, the rest as a phone number", () => {
    expect(classifySearch("CG-ABC234")).toEqual({ code: "CG-ABC234" });
    expect(classifySearch(" abc234 ")).toEqual({ code: "abc234" });
    expect(classifySearch("234567")).toEqual({ code: "234567" });
    expect(classifySearch("CGR-SYNTHETIC1")).toEqual({ code: "CGR-SYNTHETIC1" });
    expect(classifySearch(TYPED)).toEqual({ phone: TYPED });
    expect(classifySearch(TYPED_E164_STYLE)).toEqual({ phone: TYPED_E164_STYLE });
    expect(classifySearch("   ")).toBeNull();
  });
});

describe("plain sentences", () => {
  it("says who collected a pickup and when, in Guam time", () => {
    const now = new Date("2026-12-10T04:00:00Z"); // 2:00 PM in Guam
    expect(whenWords("2026-12-10T04:14:00Z", now)).toBe("at 2:14 PM");
    expect(whenWords("2026-12-09T04:14:00Z", now)).toBe("on Dec 9 at 2:14 PM");
    expect(closedSentence(pickup({ status: "expired" }))).toBe(
      "Expired. The points went back to the member.",
    );
    expect(closedSentence(pickup())).toBeNull();
  });
});

describe("RewardsPickupView", () => {
  it("shows a store-scoped person their store and today's pickups in plain groups", async () => {
    const api = makeApi({
      getPickupDesk: vi.fn().mockResolvedValue(
        deskFor(5, {
          pending: [
            pickup({
              id: 1,
              confirmation_code: "CG-LATE22",
              window_over: true,
              pickup_date: "2026-12-09",
            }),
            pickup({ id: 2, confirmation_code: "CG-TODAY2" }),
            pickup({ id: 3, confirmation_code: "CG-LATER2", pickup_date: "2026-12-12" }),
          ],
          done_today: [pickup({ id: 4, confirmation_code: "CG-DONE22", status: "fulfilled" })],
        }),
      ),
    });
    render(<RewardsPickupView api={api} refreshMs={0} />);
    expect((await screen.findByTestId("pickup-store-fixed")).textContent).toContain(
      "Your store: Synthetic Store A",
    );
    expect(screen.queryByLabelText("Which store are you at?")).toBeNull();
    expect(screen.getByText("Pickup time has passed (1)")).toBeTruthy();
    expect(screen.getByText("Due today (1)")).toBeTruthy();
    expect(screen.getByText("Coming up (1)")).toBeTruthy();
    expect(screen.getByText("Done today (1)")).toBeTruthy();

    fireEvent.click(screen.getByText(/CG-TODAY2/));
    const card = await screen.findByTestId("pickup-card");
    expect(within(card).getByText("CG-TODAY2")).toBeTruthy();
  });

  it("asks an Owner to pick a store, remembers it, and loads that store's list", async () => {
    const getPickupDesk = vi
      .fn()
      .mockImplementation(async (id?: number | null) =>
        deskFor(id ?? null, { stores: [STORE_A, STORE_B], store_fixed: false }),
      );
    render(<RewardsPickupView api={makeApi({ getPickupDesk })} refreshMs={0} />);
    const select = await screen.findByLabelText("Which store are you at?");
    expect(screen.queryByLabelText("Pickup code or phone number")).toBeNull();
    fireEvent.change(select, { target: { value: "6" } });
    await waitFor(() => expect(getPickupDesk).toHaveBeenLastCalledWith(6));
    expect(await screen.findByText("Today at Synthetic Store B")).toBeTruthy();
    expect(window.localStorage.getItem("ambros.pickupDesk.store")).toBe("6");
  });

  it("sends a phone number as a phone lookup, then clears it from the box", async () => {
    const api = makeApi();
    const input = await find(api, TYPED);
    await waitFor(() =>
      expect(api.lookupPickups).toHaveBeenCalledWith({ storeId: 5, phone: TYPED }),
    );
    await screen.findByTestId("pickup-card");
    expect(input.value).toBe("");
    expect(document.body.textContent).not.toContain(`555-${LINE}`);
  });

  it("keeps Mark collected off until the ID check is ticked, then hands over and says who and when", async () => {
    const api = makeApi();
    await find(api);
    const card = await screen.findByTestId("pickup-card");
    const collect = within(card).getByRole("button", { name: "Mark collected" });
    expect((collect as HTMLButtonElement).disabled).toBe(true);
    const hint = within(card).getByTestId("id-check-hint");
    expect(hint.textContent).toBe("Tick the ID check first.");
    expect(collect.getAttribute("aria-describedby")).toBe(hint.id);

    fireEvent.click(within(card).getByLabelText("I checked a photo ID and they are 21 or older"));
    const enabled = within(card).getByRole("button", { name: "Mark collected" });
    expect((enabled as HTMLButtonElement).disabled).toBe(false);
    // The hint keeps its line (no layout shift) but is hidden and no longer describes the button.
    expect(within(card).getByTestId("id-check-hint")).toBe(hint);
    expect(hint.getAttribute("aria-hidden")).toBe("true");
    expect(hint.className).toContain("invisible");
    expect(enabled).toBe(collect);
    expect(enabled.getAttribute("aria-describedby")).toBeNull();
    fireEvent.click(enabled);

    await waitFor(() => expect(api.fulfillPickup).toHaveBeenCalledTimes(1));
    const [id, input] = (api.fulfillPickup as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(id).toBe(9);
    expect(input.idChecked).toBe(true);
    expect(input.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    // Our own hand-over reads "Collected"; "Already collected" is for someone else's.
    expect(await screen.findByText(/^Collected at .* by Sam Example\.$/)).toBeTruthy();
    expect(screen.queryByText(/Already collected/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark collected" })).toBeNull();
  });

  it("retries with the same key after a lost answer, and shows another device's hand-over on a 409", async () => {
    const offline = new AdminApiError({
      status: 0,
      error: "unavailable",
      code: "api_unreachable",
      message: "Unable to reach the Ambros Admin API.",
    });
    const taken = new AdminApiError({
      status: 409,
      error: "already_collected",
      code: "already_collected",
      message: "Already collected at 2:14 PM by Ana Example.",
    });
    const fulfillPickup = vi.fn().mockRejectedValueOnce(offline).mockRejectedValueOnce(taken);
    const lookupPickups = vi
      .fn()
      .mockResolvedValueOnce({ pickups: [pickup()] })
      .mockResolvedValue({
        pickups: [
          pickup({
            status: "fulfilled",
            collected_at: "2026-12-10T04:14:00Z",
            collected_by: "Ana Example",
          }),
        ],
      });
    const api = makeApi({ fulfillPickup, lookupPickups });
    await find(api);
    const card = await screen.findByTestId("pickup-card");
    fireEvent.click(within(card).getByLabelText("I checked a photo ID and they are 21 or older"));
    fireEvent.click(within(card).getByRole("button", { name: "Mark collected" }));
    expect(
      await screen.findByText("No connection. Check the store Wi-Fi and try again."),
    ).toBeTruthy();

    fireEvent.click(within(card).getByRole("button", { name: "Mark collected" }));
    await waitFor(() => expect(fulfillPickup).toHaveBeenCalledTimes(2));
    const keys = fulfillPickup.mock.calls.map((call) => call[1].idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
    await waitFor(() =>
      expect(lookupPickups).toHaveBeenLastCalledWith({ storeId: 5, code: "CG-ABC234" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Mark collected" })).toBeNull(),
    );
    // Said once, by the card's own status line.
    expect(screen.getAllByText(/Already collected .* by Ana Example\./)).toHaveLength(1);
  });

  it("warns before an early no-show and sends the override only after confirming", async () => {
    const api = makeApi();
    await find(api);
    const card = await screen.findByTestId("pickup-card");
    fireEvent.click(within(card).getByRole("button", { name: "No-show" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Their pickup time hasn't ended yet");
    expect(dialog.textContent).toContain("This can't be undone.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep waiting" }));
    expect(api.markPickupNoShow).not.toHaveBeenCalled();

    fireEvent.click(within(card).getByRole("button", { name: "No-show" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Mark no-show anyway",
      }),
    );
    await waitFor(() => expect(api.markPickupNoShow).toHaveBeenCalledTimes(1));
    expect(
      (api.markPickupNoShow as ReturnType<typeof vi.fn>).mock.calls[0]![1].overrideWindow,
    ).toBe(true);
    expect(
      await screen.findByText(/Marked as a no-show .* The points went back to the member\./),
    ).toBeTruthy();
  });

  it("asks a plain question for a no-show after the pickup time, without the override", async () => {
    const api = makeApi({
      lookupPickups: vi.fn().mockResolvedValue({ pickups: [pickup({ window_over: true })] }),
    });
    await find(api);
    fireEvent.click(
      within(await screen.findByTestId("pickup-card")).getByRole("button", { name: "No-show" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Mark CG-ABC234 as a no-show?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark no-show" }));
    await waitFor(() => expect(api.markPickupNoShow).toHaveBeenCalledTimes(1));
    expect(
      (api.markPickupNoShow as ReturnType<typeof vi.fn>).mock.calls[0]![1].overrideWindow,
    ).toBe(false);
  });

  it("says a pickup belongs to another store without naming it, and says when nothing was found", async () => {
    const wrong = new AdminApiError({
      status: 403,
      error: "forbidden",
      code: "wrong_store",
      message: "This pickup is for another store.",
    });
    const api = makeApi({
      lookupPickups: vi.fn().mockRejectedValueOnce(wrong).mockResolvedValue({ pickups: [] }),
    });
    const input = await find(api);
    expect(await screen.findByText("This pickup is for another store.")).toBeTruthy();
    fireEvent.change(input, { target: { value: TYPED_E164_STYLE } });
    fireEvent.click(screen.getByRole("button", { name: "Find pickup" }));
    expect(
      await screen.findByText("No pickups waiting at Synthetic Store A for that phone number."),
    ).toBeTruthy();
  });

  it("loads a single-store desk once on mount", async () => {
    const api = makeApi();
    render(<RewardsPickupView api={api} refreshMs={0} />);
    await screen.findByTestId("pickup-store-fixed");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(api.getPickupDesk).toHaveBeenCalledTimes(1);
  });

  it("keeps the key after a server error (outcome unknown) and drops it after a definite refusal", async () => {
    const serverError = new AdminApiError({
      status: 503,
      error: "unavailable",
      code: "http_503",
      message: "Try again.",
    });
    const refused = new AdminApiError({
      status: 422,
      error: "x",
      code: "id_check_required",
      message: "Tick the box.",
    });
    const fulfillPickup = vi
      .fn()
      .mockRejectedValueOnce(serverError)
      .mockRejectedValueOnce(refused)
      .mockRejectedValueOnce(refused);
    await find(makeApi({ fulfillPickup }));
    const card = await screen.findByTestId("pickup-card");
    fireEvent.click(within(card).getByLabelText("I checked a photo ID and they are 21 or older"));
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      fireEvent.click(within(card).getByRole("button", { name: "Mark collected" }));
      await waitFor(() => expect(fulfillPickup).toHaveBeenCalledTimes(attempt));
      await waitFor(() =>
        expect(
          (within(card).getByRole("button", { name: "Mark collected" }) as HTMLButtonElement)
            .disabled,
        ).toBe(false),
      );
    }
    const keys = fulfillPickup.mock.calls.map((call) => call[1].idempotencyKey);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it("brings an open card up to date when the list reloads, keeping the tick while still waiting", async () => {
    const getPickupDesk = vi
      .fn()
      .mockResolvedValueOnce(deskFor(5, { pending: [pickup()] }))
      .mockResolvedValueOnce(
        deskFor(5, { pending: [pickup({ member_reference: "CGR-•••••NEW" })] }),
      )
      .mockResolvedValueOnce(
        deskFor(5, {
          done_today: [
            pickup({
              status: "fulfilled",
              collected_at: "2026-12-10T04:14:00Z",
              collected_by: "Ana Example",
            }),
          ],
        }),
      );
    await find(makeApi({ getPickupDesk }));
    const card = await screen.findByTestId("pickup-card");
    const box = within(card).getByLabelText(
      "I checked a photo ID and they are 21 or older",
    ) as HTMLInputElement;
    fireEvent.click(box);

    const refresh = screen.getByRole("button", { name: "Refresh" });
    fireEvent.click(refresh);
    expect(refresh.getAttribute("aria-busy")).toBe("true");
    expect(await within(card).findByText("CGR-•••••NEW")).toBeTruthy();
    expect(
      (
        within(card).getByLabelText(
          "I checked a photo ID and they are 21 or older",
        ) as HTMLInputElement
      ).checked,
    ).toBe(true);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Refresh" }).getAttribute("aria-busy")).toBeNull(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText(/Already collected .* by Ana Example\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mark collected" })).toBeNull();
  });

  it("refreshes when the page comes back, and skips the timer while it is hidden", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let state: DocumentVisibilityState = "visible";
    const spy = vi.spyOn(document, "visibilityState", "get").mockImplementation(() => state);
    try {
      const api = makeApi();
      render(<RewardsPickupView api={api} refreshMs={1000} />);
      await screen.findByTestId("pickup-store-fixed");
      expect(api.getPickupDesk).toHaveBeenCalledTimes(1);

      state = "hidden";
      await vi.advanceTimersByTimeAsync(3500);
      expect(api.getPickupDesk).toHaveBeenCalledTimes(1);

      state = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      await waitFor(() => expect(api.getPickupDesk).toHaveBeenCalledTimes(2));
      // The next tick comes too soon after that load and is skipped; the one after runs.
      await vi.advanceTimersByTimeAsync(500);
      expect(api.getPickupDesk).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1000);
      await waitFor(() => expect(api.getPickupDesk).toHaveBeenCalledTimes(3));
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("doesn't reload on every flip of a flapping page, nor at all with refresh off", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let state: DocumentVisibilityState = "visible";
    const spy = vi.spyOn(document, "visibilityState", "get").mockImplementation(() => state);
    const flap = async (times: number) => {
      for (let i = 0; i < times; i += 1) {
        state = "hidden";
        document.dispatchEvent(new Event("visibilitychange"));
        state = "visible";
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(200);
      }
    };
    try {
      const api = makeApi();
      render(<RewardsPickupView api={api} refreshMs={60_000} />);
      await screen.findByTestId("pickup-store-fixed");
      await flap(20); // 4 seconds of flapping, inside the 10-second cooldown
      expect(api.getPickupDesk).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(7_000);
      await flap(20); // the first flip past 10 seconds reloads once, the rest wait again
      expect(api.getPickupDesk).toHaveBeenCalledTimes(2);
      cleanup();

      const off = makeApi();
      render(<RewardsPickupView api={off} refreshMs={0} />);
      await screen.findByTestId("pickup-store-fixed");
      await vi.advanceTimersByTimeAsync(20_000);
      await flap(3);
      expect(off.getPickupDesk).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("looks a waiting card up again when it drops off both lists, and clears its error", async () => {
    const getPickupDesk = vi
      .fn()
      .mockResolvedValueOnce(deskFor(5, { pending: [pickup()] }))
      // Cancelled by the member: in neither list now.
      .mockResolvedValueOnce(deskFor(5, { pending: [], done_today: [] }));
    const offline = new AdminApiError({
      status: 0,
      error: "unavailable",
      code: "api_unreachable",
      message: "x",
    });
    const lookupPickups = vi
      .fn()
      .mockResolvedValueOnce({ pickups: [pickup()] })
      .mockResolvedValue({
        pickups: [pickup({ status: "cancelled", cancelled_at: "2026-12-10T03:00:00Z" })],
      });
    const api = makeApi({
      getPickupDesk,
      lookupPickups,
      fulfillPickup: vi.fn().mockRejectedValue(offline),
    });
    await find(api);
    const card = await screen.findByTestId("pickup-card");
    fireEvent.click(within(card).getByLabelText("I checked a photo ID and they are 21 or older"));
    fireEvent.click(within(card).getByRole("button", { name: "Mark collected" }));
    expect(
      await screen.findByText("No connection. Check the store Wi-Fi and try again."),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() =>
      expect(lookupPickups).toHaveBeenLastCalledWith({ storeId: 5, code: "CG-ABC234" }),
    );
    expect(await screen.findByText("Cancelled. The points went back to the member.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mark collected" })).toBeNull();
    expect(screen.queryByText("No connection. Check the store Wi-Fi and try again.")).toBeNull();
  });

  it("clears a typed phone number after too many lookups or a server error, but not after a typo", async () => {
    const error = (status: number, code: string) =>
      new AdminApiError({ status, error: code, code, message: code });
    const lookupPickups = vi
      .fn()
      .mockRejectedValueOnce(error(422, "invalid_phone"))
      .mockRejectedValueOnce(error(429, "lookup_limited"))
      .mockRejectedValueOnce(error(500, "http_500"));
    const input = await find(makeApi({ lookupPickups }), TYPED);
    await waitFor(() => expect(lookupPickups).toHaveBeenCalledTimes(1));
    await screen.findByText("invalid_phone");
    expect(input.value).toBe(TYPED);

    fireEvent.click(screen.getByRole("button", { name: "Find pickup" }));
    await screen.findByText("lookup_limited");
    expect(input.value).toBe("");

    fireEvent.change(input, { target: { value: TYPED } });
    fireEvent.click(screen.getByRole("button", { name: "Find pickup" }));
    await screen.findByText("http_500");
    expect(input.value).toBe("");
  });

  it("tells staff with no store where an Owner adds one", async () => {
    const api = makeApi({
      getPickupDesk: vi.fn().mockResolvedValue(deskFor(null, { stores: [], store_fixed: false })),
    });
    render(<RewardsPickupView api={api} refreshMs={0} />);
    expect(
      await screen.findByText(/Ask an Owner to add a pickup store in Rewards\s+shop\./),
    ).toBeTruthy();
  });
});

describe("RewardsPickupView: a sign-in that ran out (slice M-Q1 review)", () => {
  it("stops the background refresh after a 401 instead of asking every minute", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const getPickupDesk = vi.fn().mockResolvedValueOnce(deskFor(5));
      getPickupDesk.mockRejectedValue(
        new AdminApiError({
          status: 401,
          error: "unauthorized",
          code: "invalid_staff_token",
          message: "Staff session token has expired",
        }),
      );
      render(<RewardsPickupView api={makeApi({ getPickupDesk })} refreshMs={1000} />);
      await screen.findByTestId("pickup-store-fixed");
      expect(getPickupDesk).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1500);
      await vi.waitFor(() => expect(getPickupDesk).toHaveBeenCalledTimes(2));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(getPickupDesk).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
