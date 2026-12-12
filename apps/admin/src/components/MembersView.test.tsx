// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { classifyLookup, formatPoints, redemptionTimeline, signedPoints } from "../lib/members";
import type { AdminMemberDetail, AdminMemberRedemption } from "../types/admin";
import { MembersView } from "./MembersView";

afterEach(cleanup);

// A reserved demo number (the 555 demo range), built at runtime so none is committed to this public repo.
const PHONE = ["671", "555", ["01", "23"].join("")].join(" ");

const pickup: AdminMemberRedemption = {
  id: 5,
  confirmation_code: "CG-HAT234",
  kind: "pickup",
  status: "fulfilled",
  item_title: "Synthetic Hat",
  selected_size: "M",
  entries: 1,
  points_spent: 100,
  pickup_store: { id: 1, name: "Synthetic Store A" },
  pickup_date: "2026-12-12",
  pickup_window_label: "1 – 3 PM",
  expires_at: "2026-12-19T05:00:00Z",
  created_at: "2026-12-10T02:00:00Z",
  collected_at: "2026-12-12T04:00:00Z",
  collected_by: "Ana Example",
  no_show_at: null,
  no_show_by: null,
  cancelled_at: null,
  cancel_source: null,
  cancelled_by: null,
  expired_at: null,
};

const detail: AdminMemberDetail = {
  member: {
    id: "token-1",
    member_reference: "CGR-•••••Q7Z",
    phone_masked: "•••-•••-••23",
    status: "active",
    status_label: "Active",
    joined_at: "2026-11-02T01:00:00Z",
    points_balance: 340,
    points_earned: 440,
    points_spent: 100,
    points_returned: 0,
    points_adjusted: 0,
    waiting_pickups: 1,
    suspension: null,
  },
  ledger: [
    {
      id: 2,
      kind: "redemption",
      points: -100,
      description: "Booked Synthetic Hat for pickup",
      brand: null,
      batch_label: null,
      pickup_code: "CG-HAT234",
      redemption_id: 5,
      created_at: "2026-12-10T02:00:00Z",
    },
  ],
  ledger_next: "2",
  redemptions: [pickup],
  redemptions_next: null,
};

function apiWith(overrides: Partial<AdminApiClient> = {}): AdminApiClient {
  return {
    lookupMember: vi.fn().mockResolvedValue({ member: { id: "token-1" } }),
    getMember: vi.fn().mockResolvedValue(detail),
    listMemberLedger: vi.fn().mockResolvedValue({
      ledger: [
        {
          id: 1,
          kind: "qr_claim",
          points: 440,
          description: "Scanned a Synthetic Lager card",
          brand: "Synthetic Lager",
          batch_label: "Launch cards",
          pickup_code: null,
          redemption_id: null,
          created_at: "2026-12-01T02:00:00Z",
        },
      ],
      ledger_next: null,
    }),
    listMemberRedemptions: vi.fn(),
    ...overrides,
  } as unknown as AdminApiClient;
}

function lookUp(text: string) {
  fireEvent.change(screen.getByLabelText("Phone number, member code or pickup code"), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Look up" }));
}

describe("classifyLookup", () => {
  it("tells a member code, a pickup code and a phone number apart", () => {
    expect(classifyLookup(" cgr-synth00q7z ")).toEqual({ member_code: "CGR-SYNTH00Q7Z" });
    expect(classifyLookup("CG-HAT234")).toEqual({ pickup_code: "CG-HAT234" });
    expect(classifyLookup("hat234")).toEqual({ pickup_code: "HAT234" });
    expect(classifyLookup(PHONE)).toEqual({ phone: PHONE });
    const dashed = `(671) ${PHONE.slice(4).replace(" ", "-")}`;
    expect(classifyLookup(dashed)).toEqual({ phone: dashed });
  });

  it("turns pasted en and em dashes into plain ones", () => {
    const pasted = PHONE.replace(" ", "–").replace(" ", "—");
    expect(classifyLookup(pasted)).toEqual({ phone: PHONE.replace(/ /g, "-") });
    expect(classifyLookup("CG–HAT234")).toEqual({ pickup_code: "CG-HAT234" });
  });

  it("takes an international number of 8 to 15 digits after a +", () => {
    expect(classifyLookup("+44 20 7946 0958")).toEqual({ phone: "+44 20 7946 0958" });
    expect(classifyLookup("+6912345678")).toEqual({ phone: "+6912345678" });
    expect(classifyLookup("+1234567")).toBeNull();
    expect(classifyLookup("+1234567890123456")).toBeNull();
  });

  it("refuses part of a number or code, and words", () => {
    expect(classifyLookup("")).toBeNull();
    expect(classifyLookup("0123")).toBeNull();
    expect(classifyLookup("12345678")).toBeNull();
    expect(classifyLookup("CGR-SYN")).toBeNull();
    expect(classifyLookup("Jane Example")).toBeNull();
  });
});

describe("member words", () => {
  it("signs points with a real minus sign, separators, and a plain zero", () => {
    expect(signedPoints(10)).toBe("+10");
    expect(signedPoints(-30)).toBe("−30");
    expect(signedPoints(0)).toBe("0");
    expect(signedPoints(-1250)).toBe("−1,250");
    expect(formatPoints(12500)).toBe("12,500");
  });

  it("words a drawing entry as an entry, not a booking", () => {
    const entry: AdminMemberRedemption = {
      ...pickup,
      kind: "raffle_entry",
      status: "entered",
      entries: 3,
      pickup_store: null,
      pickup_date: null,
      pickup_window_label: null,
      collected_at: null,
      collected_by: null,
    };
    const lines = redemptionTimeline(entry);
    expect(lines[0]).toMatch(/^Entered the drawing /);
    expect(lines).toHaveLength(1);
  });

  it("tells a pickup's story in order", () => {
    const lines = redemptionTimeline(pickup);
    expect(lines[0]).toMatch(/^Booked /);
    expect(lines[1]).toContain("at Synthetic Store A");
    expect(lines[2]).toMatch(/^Picked up .* by Ana Example$/);
    expect(
      redemptionTimeline({
        ...pickup,
        status: "cancelled",
        collected_at: null,
        cancelled_at: "2026-12-11T00:00:00Z",
        cancel_source: "consumer",
      }).at(-1),
    ).toMatch(/by the member$/);
  });
});

describe("MembersView", () => {
  it("looks a member up by member code, clears the box, and shows points, history and pickups", async () => {
    const api = apiWith();
    const onOpenPickup = vi.fn();
    render(<MembersView api={api} onOpenPickup={onOpenPickup} />);
    lookUp("cgr-synth00q7z");

    await screen.findByTestId("member-detail");
    expect(api.lookupMember).toHaveBeenCalledWith({ member_code: "CGR-SYNTH00Q7Z" });
    expect(api.getMember).toHaveBeenCalledWith("token-1");
    expect(
      (screen.getByLabelText("Phone number, member code or pickup code") as HTMLInputElement).value,
    ).toBe("");
    expect(screen.getByRole("heading", { name: "CGR-•••••Q7Z" })).toBeTruthy();
    expect(screen.getByText(/Phone •••-•••-••23 · Member since Nov 2026/)).toBeTruthy();
    expect(screen.getByTestId("member-balance").textContent).toBe("340 points");

    const points = screen.getByTestId("member-points");
    expect(within(points).getByText("Earned from QR cards").nextSibling?.textContent).toBe("+440");

    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    const history = screen.getByTestId("member-history");
    expect(within(history).getByText("−100")).toBeTruthy();
    expect(within(history).getByText("Booked Synthetic Hat for pickup")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    await within(history).findByText("Scanned a Synthetic Lager card");
    expect(api.listMemberLedger).toHaveBeenCalledWith("token-1", "2");
    expect(within(history).getByText(/Card batch: Launch cards/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Pickups" }));
    const pickups = screen.getByTestId("member-pickups");
    expect(within(pickups).getByText("Picked up")).toBeTruthy();
    fireEvent.click(within(pickups).getByRole("button", { name: /Open pickup CG-HAT234/ }));
    expect(onOpenPickup).toHaveBeenCalledWith("CG-HAT234");
  });

  it("shows texts and email status and the consent record, with no way to change them", async () => {
    const api = apiWith({
      getMember: vi.fn().mockResolvedValue({
        ...detail,
        member: {
          ...detail.member,
          consent: {
            sms: {
              opted_in: true,
              sendable: true,
              status_label: "On",
              since: "2026-12-01T02:00:00Z",
            },
            email: {
              opted_in: false,
              sendable: false,
              status_label: "Off: this contact unsubscribed",
              since: null,
            },
            email_on_file: true,
            email_verified: false,
            history: [
              {
                id: 2,
                channel: "email",
                action: "opt_out",
                source: "unsubscribe_link",
                source_label: "Unsubscribe link",
                consent_text_version: null,
                other_account: false,
                occurred_at: "2026-12-05T02:00:00Z",
              },
              {
                id: 1,
                channel: "sms",
                action: "opt_in",
                source: "signup",
                source_label: "When they joined",
                consent_text_version: "sms-signup-2026-12-11",
                other_account: false,
                occurred_at: "2026-12-01T02:00:00Z",
              },
            ],
          },
        },
      }),
    });
    render(<MembersView api={api} />);
    lookUp("cgr-synth00q7z");
    await screen.findByTestId("member-detail");
    fireEvent.click(screen.getByRole("tab", { name: "Texts and email" }));

    const status = screen.getByTestId("member-consent");
    expect(within(status).getByText("Marketing texts").nextSibling?.textContent).toContain("On");
    expect(within(status).getByText("Off: this contact unsubscribed")).toBeTruthy();
    expect(within(status).getByText("On file, not confirmed yet")).toBeTruthy();
    const history = screen.getByTestId("member-consent-history");
    expect(within(history).getByText("Marketing emails off · Unsubscribe link")).toBeTruthy();
    expect(within(history).getByText(/Wording sms-signup-2026-12-11/)).toBeTruthy();
    expect(within(history).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("sends a phone number as typed and a pickup code as a pickup code", async () => {
    const api = apiWith();
    render(<MembersView api={api} />);
    lookUp(PHONE);
    await screen.findByTestId("member-detail");
    expect(api.lookupMember).toHaveBeenCalledWith({ phone: PHONE });
    lookUp("cg-hat234");
    await waitFor(() =>
      expect(api.lookupMember).toHaveBeenLastCalledWith({ pickup_code: "CG-HAT234" }),
    );
  });

  it("asks for a whole number or code before calling the API", () => {
    const api = apiWith();
    render(<MembersView api={api} />);
    lookUp("0123");
    expect(api.lookupMember).not.toHaveBeenCalled();
    expect(screen.getByText(/Type the whole phone number, a member code/)).toBeTruthy();
  });

  it("says plainly when no member is found, and shows nothing about anyone", async () => {
    const api = apiWith({
      lookupMember: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 404,
          error: "not_found",
          code: "member_not_found",
          message: "No member found. Check the number or code and try again.",
        }),
      ),
    });
    render(<MembersView api={api} />);
    lookUp("CGR-ZZZZZZZZZZ");
    expect((await screen.findByTestId("member-not-found")).textContent).toContain(
      "No member found. Check the number or code and try again.",
    );
    expect(screen.queryByTestId("member-detail")).toBeNull();
    expect(api.getMember).not.toHaveBeenCalled();
  });

  it("shows the lookup limit message", async () => {
    const api = apiWith({
      lookupMember: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 429,
          error: "rate_limited",
          code: "lookup_limited",
          message:
            "That's a lot of lookups in a few minutes. Wait about 10 minutes, then try again.",
        }),
      ),
    });
    render(<MembersView api={api} />);
    lookUp("CGR-ZZZZZZZZZZ");
    expect(await screen.findByText(/Wait about 10 minutes/)).toBeTruthy();
  });

  it("keeps a failed Show more on its own tab and drops it after a new lookup", async () => {
    const api = apiWith({
      listMemberLedger: vi
        .fn()
        .mockRejectedValue(
          new AdminApiError({ status: 0, error: "unavailable", code: "x", message: "Offline." }),
        ),
    });
    render(<MembersView api={api} />);
    lookUp("CGR-SYNTH00Q7Z");
    await screen.findByTestId("member-detail");
    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Offline.")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Pickups" }));
    expect(screen.queryByText("Offline.")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    expect(screen.getByText("Offline.")).toBeTruthy();

    lookUp("CGR-SYNTH00Q7Z");
    await waitFor(() => expect(api.getMember).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    expect(screen.queryByText("Offline.")).toBeNull();
  });

  it("has no link to Pickups for staff who can't see that list", async () => {
    render(<MembersView api={apiWith()} />);
    lookUp("CGR-SYNTH00Q7Z");
    await screen.findByTestId("member-detail");
    fireEvent.click(screen.getByRole("tab", { name: "Pickups" }));
    expect(screen.queryByRole("button", { name: /Open pickup/ })).toBeNull();
  });
});

describe("MembersView changes (slice M2)", () => {
  const adjusted: AdminMemberDetail = {
    ...detail,
    member: { ...detail.member, points_balance: 300, points_adjusted: -40 },
    ledger: [
      {
        id: 9,
        kind: "staff_adjustment",
        points: -40,
        description: "Adjusted by Current Guam: correction",
        brand: null,
        batch_label: null,
        pickup_code: null,
        redemption_id: null,
        adjustment: { reason: "correction", note: "Claimed twice", by: "Ana Example" },
        created_at: "2026-12-11T02:00:00Z",
      },
      ...detail.ledger,
    ],
  };

  async function openMember(api: AdminApiClient, props: Record<string, boolean> = {}) {
    render(<MembersView api={api} {...props} />);
    lookUp("CGR-SYNTH00Q7Z");
    await screen.findByTestId("member-detail");
  }

  function fill(testId: string, value: string) {
    fireEvent.change(screen.getByTestId(testId), { target: { value } });
  }

  it("shows no change buttons without the permissions", async () => {
    await openMember(apiWith());
    expect(screen.queryByTestId("member-actions")).toBeNull();
  });

  it("takes points away after a review step, with one request key however many taps", async () => {
    const adjust = vi.fn().mockResolvedValue(adjusted);
    await openMember(apiWith({ adjustMemberPoints: adjust }), { canAdjust: true });
    expect(screen.queryByRole("button", { name: "Pause account" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Change points" }));
    fireEvent.click(screen.getByRole("radio", { name: "Take away points" }));
    fill("points-amount", "600");
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.getByText(/at most 250 points at a time/)).toBeTruthy();
    expect(screen.getByText("Pick a reason.")).toBeTruthy();
    expect(screen.getByText(/Add a short note/)).toBeTruthy();

    fill("points-amount", "40");
    fill("points-reason", "correction");
    fill("points-note", "Claimed twice");
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.getByTestId("change-points-review").textContent).toContain(
      "Take away 40 points (correction). They’ll have 300 points.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save change" }));
    expect(await screen.findByTestId("member-saved")).toBeTruthy();
    expect(screen.getByTestId("member-saved").textContent).toContain("Took away 40 points");
    expect(adjust).toHaveBeenCalledTimes(1);
    const [id, input] = adjust.mock.calls[0]!;
    expect(id).toBe("token-1");
    expect(input).toMatchObject({ points: -40, reason: "correction", note: "Claimed twice" });
    expect(input.request_key).toMatch(/^[A-Za-z0-9_-]{8,64}$/);

    expect(screen.getByTestId("member-balance").textContent).toBe("300 points");
    expect(
      within(screen.getByTestId("member-points")).getByText("Changed by Current Guam staff")
        .nextSibling?.textContent,
    ).toBe("−40");
    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    const history = screen.getByTestId("member-history");
    expect(within(history).getByText("Adjusted by Current Guam: correction")).toBeTruthy();
    expect(within(history).getByText("Note: Claimed twice")).toBeTruthy();
  });

  it("lets a non-Owner change exactly 250 points, and stops them at 251", async () => {
    await openMember(apiWith({ adjustMemberPoints: vi.fn().mockResolvedValue(adjusted) }), {
      canAdjust: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Change points" }));
    fireEvent.click(screen.getByRole("radio", { name: "Add points" }));
    fill("points-reason", "goodwill");
    fill("points-note", "Boundary check");

    fill("points-amount", "251");
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.getByText(/at most 250 points at a time/)).toBeTruthy();
    expect(screen.queryByTestId("change-points-review")).toBeNull();

    fill("points-amount", "250");
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.queryByText(/at most 250 points at a time/)).toBeNull();
    expect(screen.getByTestId("change-points-review")).toBeTruthy();
  });

  it("won't take away more points than they have, and lets an Owner go past 250", async () => {
    const adjust = vi.fn().mockResolvedValue(detail);
    await openMember(apiWith({ adjustMemberPoints: adjust }), { canAdjust: true, isOwner: true });
    fireEvent.click(screen.getByRole("button", { name: "Change points" }));
    fireEvent.click(screen.getByRole("radio", { name: "Take away points" }));
    fill("points-amount", "341");
    fill("points-reason", "correction");
    fill("points-note", "x");
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.getByText(/you can take away at most that many/)).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Add points" }));
    fill("points-amount", "900");
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.getByTestId("change-points-review")).toBeTruthy();
  });

  it("pauses with a reason and an optional pickup cancel, then unpauses", async () => {
    const paused: AdminMemberDetail = {
      ...detail,
      member: {
        ...detail.member,
        status: "suspended",
        status_label: "Paused",
        suspension: {
          suspended_at: "2026-12-11T02:00:00Z",
          reason: "Card farming",
          by: "Ana Example",
        },
      },
    };
    const suspend = vi.fn().mockResolvedValue(paused);
    const unsuspend = vi.fn().mockResolvedValue(detail);
    await openMember(apiWith({ suspendMember: suspend, unsuspendMember: unsuspend }), {
      canManageAccount: true,
    });
    expect(screen.queryByRole("button", { name: "Change points" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Pause account" }));
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Pause account" }));
    expect(within(dialog).getByText("Say why you're pausing this account.")).toBeTruthy();
    expect(suspend).not.toHaveBeenCalled();

    fill("pause-reason", "Card farming");
    expect(within(dialog).getByText(/Also cancel their 1 waiting pickup/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("pause-cancel-pickups"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Pause account" }));
    await screen.findByTestId("member-paused");
    expect(suspend).toHaveBeenCalledWith("token-1", {
      reason: "Card farming",
      cancel_pickups: true,
    });
    expect(screen.getByTestId("member-paused").textContent).toContain(
      "by Ana Example: Card farming",
    );

    fireEvent.click(screen.getByRole("button", { name: "Unpause account" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Unpause account" }),
    );
    await waitFor(() => expect(screen.queryByTestId("member-paused")).toBeNull());
    expect(unsuspend).toHaveBeenCalledWith("token-1");
  });

  it("closes an account after a plain warning and goes back to the search box", async () => {
    const close = vi.fn().mockResolvedValue({ closed: true });
    await openMember(apiWith({ closeMember: close }), { canManageAccount: true });
    fireEvent.click(screen.getByRole("button", { name: "Close account" }));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("removes their phone number and email for good");
    expect(dialog.textContent).toContain("Their 1 waiting pickup is cancelled");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close account" }));
    expect((await screen.findByTestId("member-not-found")).textContent).toContain(
      "Account closed.",
    );
    expect(screen.queryByTestId("member-detail")).toBeNull();
    expect(close).toHaveBeenCalledWith("token-1");
  });
});
