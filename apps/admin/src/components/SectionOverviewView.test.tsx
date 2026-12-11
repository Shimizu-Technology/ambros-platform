// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AdminApiClient } from "../lib/api";
import {
  OWNER_PERMISSIONS,
  EVERYWHERE,
  fixtureAssignment,
  permissionMap,
} from "../test/roleFixtures";
import type { AdminMeResponse, AdminOverviewResponse, OverviewCountKey } from "../types/admin";
import { SectionOverviewView } from "./SectionOverviewView";

const NONE = { all: false, branch_ids: [], pickup_store_ids: [] };

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  window.sessionStorage.clear();
});

function ownerMe(extra: Partial<AdminMeResponse> = {}): AdminMeResponse {
  return {
    staff_user: {
      id: 1,
      clerk_user_id: "user_owner",
      email: "owner@example.test",
      full_name: "Synthetic Owner",
      active: true,
      status: "active",
      invited_at: null,
      mfa_required: false,
      mfa_verified_at: null,
      deactivated_at: null,
      roles: [fixtureAssignment("owner", { id: 1 })],
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
    mfa_required: false,
    mfa_verified: true,
    is_owner: true,
    permissions: OWNER_PERMISSIONS,
    permitted_sections: [
      "dashboard",
      "staff",
      "roles",
      "announcements",
      "inquiries",
      "careers",
      "applications",
      "this_week",
      "rewards_shop",
      "rewards_pickup",
      "notifications",
    ],
    ...extra,
  };
}

type OverviewCounts = Partial<Record<OverviewCountKey, number>>;
type OverviewApi = Pick<AdminApiClient, "getOverview" | "markWelcomeSeen">;

/** By default the person can act on every number they see (`needs` = `counts`). */
function overviewApi(counts: OverviewCounts | Error, needs?: OverviewCounts): OverviewApi {
  const getOverview =
    counts instanceof Error
      ? vi.fn().mockRejectedValue(counts)
      : vi.fn().mockResolvedValue({
          counts,
          needs: needs ?? counts,
          ending_soon_days: 7,
          low_stock_at: 5,
        } satisfies AdminOverviewResponse);
  return { getOverview, markWelcomeSeen: vi.fn().mockResolvedValue(undefined) };
}

function renderOverview(me: AdminMeResponse, api: OverviewApi, onNavigate = vi.fn()) {
  render(<SectionOverviewView me={me} api={api as AdminApiClient} onNavigate={onNavigate} />);
  return onNavigate;
}

describe("Overview: Needs you now (slice O1)", () => {
  it("lists only waiting work, most urgent first, and each line opens the screen that fixes it", async () => {
    const onNavigate = renderOverview(
      ownerMe(),
      overviewApi({
        new_inquiries: 3,
        assigned_to_me: 2,
        new_applications: 0,
        pickups_today: 1,
        sold_out_items: 1,
        low_stock_items: 4,
        events_to_review: 5,
        announcements_ending_soon: 0,
        stale_invites: 2,
        failed_alerts: 0,
      }),
    );
    const row = within(await screen.findByTestId("needs-you-now"));
    expect(row.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "1 pickup due today",
      "2 inquiries given to you",
      "3 new inquiries nobody has picked up",
      "5 HåfaPass events to review",
      "1 prize sold out",
      "4 prizes running low",
      "2 invited people haven't signed in yet",
    ]);

    fireEvent.click(row.getByRole("button", { name: "2 inquiries given to you" }));
    expect(onNavigate).toHaveBeenLastCalledWith("inquiries");
    expect(new URLSearchParams(window.location.search).get("inq_tab")).toBe("mine");

    fireEvent.click(row.getByRole("button", { name: "2 invited people haven't signed in yet" }));
    expect(onNavigate).toHaveBeenLastCalledWith("staff");
  });

  // Slice M-Rights: the approval queue, for the people who can approve (media.rights, manage).
  it("lists photos waiting for approval for rights holders only, opening the approval queue", async () => {
    const rights = ownerMe({
      is_owner: false,
      permissions: permissionMap({ "media.rights": EVERYWHERE, "media.assets": EVERYWHERE }),
      permitted_sections: ["dashboard", "media"],
    });
    const onNavigate = renderOverview(rights, overviewApi({ photos_to_clear: 3 }));
    const row = within(await screen.findByTestId("needs-you-now"));
    fireEvent.click(row.getByRole("button", { name: "3 photos waiting for your approval" }));
    expect(onNavigate).toHaveBeenLastCalledWith("media");
    expect(new URLSearchParams(window.location.search).get("status")).toBe("not_cleared");
    cleanup();

    // Library staff without media.rights never get the line, even if a number came back.
    const library = ownerMe({
      is_owner: false,
      permissions: permissionMap({ "media.assets": EVERYWHERE }),
      permitted_sections: ["dashboard", "media"],
    });
    renderOverview(library, overviewApi({ photos_to_clear: 3, new_inquiries: 1 }));
    await screen.findByRole("heading", { level: 2, name: "What do you want to do?" });
    expect(screen.queryByText(/waiting for your approval/)).toBeNull();
  });

  it("splits sold out from running low on the Rewards shop tile", async () => {
    renderOverview(ownerMe(), overviewApi({ sold_out_items: 2, low_stock_items: 1 }));
    expect((await screen.findByTestId("rewards_shop-count")).textContent).toBe("2 sold out");
    expect(screen.getByTestId("rewards_shop-low_stock_items-count").textContent).toBe(
      "1 running low",
    );
  });

  it("leaves out what someone can only look at", async () => {
    // Read-only on announcements and the rewards shop: the numbers show on tiles, not as to-dos.
    const viewer = ownerMe({
      is_owner: false,
      permissions: {
        "ambros.announcements": { view: EVERYWHERE, manage: NONE },
        "current.rewards_catalog": { view: EVERYWHERE, manage: NONE },
      },
      permitted_sections: ["dashboard", "announcements", "rewards_shop"],
    });
    renderOverview(
      viewer,
      // Even if the numbers came back as actionable, the client checks too.
      overviewApi({ announcements_ending_soon: 2, low_stock_items: 3, sold_out_items: 1 }),
    );
    expect((await screen.findByTestId("announcements-count")).textContent).toBe(
      "2 ending within a week",
    );
    expect(screen.queryByTestId("needs-you-now")).toBeNull();
  });

  it("lists only what the API says this person can act on (their islands), not every number", async () => {
    // Manages Guam, views every island: 3 new inquiries on the tile, 1 of them theirs to act on.
    renderOverview(
      ownerMe(),
      overviewApi({ new_inquiries: 3, assigned_to_me: 2 }, { new_inquiries: 1 }),
    );
    expect((await screen.findByTestId("inquiries-count")).textContent).toBe("3 new");
    expect(
      within(screen.getByTestId("needs-you-now"))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["1 new inquiry nobody has picked up"]);
  });

  it("keeps an inquiry given to someone who can only look at inquiries out of the row", async () => {
    const viewer = ownerMe({
      is_owner: false,
      permissions: { inquiries: { view: EVERYWHERE, manage: NONE } },
      permitted_sections: ["dashboard", "inquiries"],
    });
    renderOverview(viewer, overviewApi({ assigned_to_me: 1 }));
    expect((await screen.findByTestId("inquiries-count")).textContent).toBe("1 yours");
    expect(screen.queryByTestId("needs-you-now")).toBeNull();
  });

  it("says nothing is waiting when every number is zero", async () => {
    renderOverview(ownerMe(), overviewApi({ new_inquiries: 0, pickups_today: 0 }));
    expect((await screen.findByTestId("nothing-waiting")).textContent).toBe(
      "Nothing is waiting on you right now.",
    );
  });

  it("says when the numbers couldn't load, and tries again", async () => {
    const api = overviewApi(new Error("offline"));
    renderOverview(ownerMe(), api);
    const notice = await screen.findByTestId("counts-failed");
    expect(notice.textContent).toContain("We couldn't load today's numbers");
    expect(screen.queryByTestId("nothing-waiting")).toBeNull();

    vi.mocked(api.getOverview).mockResolvedValueOnce({
      counts: { new_inquiries: 1 },
      ending_soon_days: 7,
      low_stock_at: 5,
    });
    fireEvent.click(within(notice).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByTestId("counts-failed")).toBeNull());
    expect(screen.getByTestId("inquiries-count").textContent).toBe("1 new");
  });

  it("tells someone with no screens to ask an Owner", () => {
    renderOverview(
      ownerMe({ is_owner: false, permissions: {}, permitted_sections: ["dashboard"] }),
      overviewApi({}),
    );
    expect(
      screen.getByText(/Your role doesn't include any screens yet. Ask an Owner./),
    ).toBeTruthy();
  });
});

describe("Overview: first-visit welcome (slice SI1)", () => {
  const desk = () =>
    ownerMe({
      is_owner: false,
      first_sign_in: true,
      help_contact: { name: "Synthetic Owner", email: "owner@example.test" },
      staff_user: {
        ...ownerMe().staff_user,
        id: 7,
        full_name: "Synthetic Desk Person",
        roles: [fixtureAssignment("inquiries-desk", { id: 7 })],
      },
      permissions: permissionMap({ inquiries: EVERYWHERE }),
      permitted_sections: ["dashboard", "inquiries"],
    });

  it("welcomes a new person by first name, names what they can do and who to ask, once", async () => {
    const api = overviewApi({});
    renderOverview(desk(), api);
    const card = within(screen.getByTestId("welcome-card"));
    expect(card.getByRole("heading", { level: 2, name: "Welcome, Synthetic" })).toBeTruthy();
    expect(card.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Check new inquiries",
    ]);
    expect(screen.getByTestId("welcome-card").textContent).toContain(
      "Questions? Ask Synthetic Owner.",
    );

    fireEvent.click(card.getByRole("button", { name: "Got it" }));
    expect(screen.queryByTestId("welcome-card")).toBeNull();
    // Closing it is what tells the server, so loading the page never uses it up.
    expect(api.markWelcomeSeen).toHaveBeenCalledTimes(1);

    // Back on the Overview later in the same visit: it stays closed.
    cleanup();
    renderOverview(desk(), overviewApi({}));
    expect(screen.queryByTestId("welcome-card")).toBeNull();
  });

  it("shows the card on every load until it's closed (overlapping loads, a retry)", () => {
    const api = overviewApi({});
    renderOverview(desk(), api);
    expect(screen.getByTestId("welcome-card")).toBeTruthy();
    cleanup();
    renderOverview(desk(), api);
    expect(screen.getByTestId("welcome-card")).toBeTruthy();
    expect(api.markWelcomeSeen).not.toHaveBeenCalled();
  });

  it("closes the card even when telling the server fails", async () => {
    const api = overviewApi({});
    vi.mocked(api.markWelcomeSeen!).mockRejectedValueOnce(new Error("offline"));
    renderOverview(desk(), api);
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(screen.queryByTestId("welcome-card")).toBeNull();
    await waitFor(() => expect(api.markWelcomeSeen).toHaveBeenCalledTimes(1));
  });

  it("doesn't show the card after the first visit", () => {
    renderOverview({ ...desk(), first_sign_in: false }, overviewApi({}));
    expect(screen.queryByTestId("welcome-card")).toBeNull();
  });
});
