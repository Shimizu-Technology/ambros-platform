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
    expect(within(card).getByText("Tick the ID check first.")).toBeTruthy();

    fireEvent.click(within(card).getByLabelText("I checked a photo ID and they are 21 or older"));
    const enabled = within(card).getByRole("button", { name: "Mark collected" });
    expect((enabled as HTMLButtonElement).disabled).toBe(false);
    expect(within(card).queryByText("Tick the ID check first.")).toBeNull();
    fireEvent.click(enabled);

    await waitFor(() => expect(api.fulfillPickup).toHaveBeenCalledTimes(1));
    const [id, input] = (api.fulfillPickup as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(id).toBe(9);
    expect(input.idChecked).toBe(true);
    expect(input.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(await screen.findByText(/Already collected at .* by Sam Example\./)).toBeTruthy();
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

  it("names the other store when a pickup belongs elsewhere, and says when nothing was found", async () => {
    const wrong = new AdminApiError({
      status: 403,
      error: "forbidden",
      code: "wrong_store",
      message: "This pickup is for Synthetic Store B.",
    });
    const api = makeApi({
      lookupPickups: vi.fn().mockRejectedValueOnce(wrong).mockResolvedValue({ pickups: [] }),
    });
    const input = await find(api);
    expect(await screen.findByText("This pickup is for Synthetic Store B.")).toBeTruthy();
    fireEvent.change(input, { target: { value: TYPED_E164_STYLE } });
    fireEvent.click(screen.getByRole("button", { name: "Find pickup" }));
    expect(
      await screen.findByText("No pickups waiting at Synthetic Store A for that phone number."),
    ).toBeTruthy();
  });
});
