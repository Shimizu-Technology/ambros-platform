// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminShell, App } from "./App";
import { AdminApiError, type AdminApiClient } from "./lib/api";
import type {
  AdminCommunityInitiative,
  AdminCuratedEvent,
  AdminMeResponse,
  AdminSiteSettings,
  AuditLogsResponse,
  StaffUsersListResponse,
} from "./types/admin";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

function createMockApi(overrides: Partial<AdminApiClient> = {}): AdminApiClient {
  const defaultMe: AdminMeResponse = {
    staff_user: {
      id: 1,
      clerk_user_id: "user_super_admin",
      email: "super-admin@example.test",
      full_name: "Synthetic Super Admin",
      active: true,
      status: "active",
      invited_at: null,
      mfa_required: true,
      mfa_verified_at: "2026-12-08T00:00:00Z",
      deactivated_at: null,
      roles: [{ id: 1, role: "super_admin", branch_id: null, pickup_store_id: null }],
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
    mfa_required: true,
    mfa_verified: true,
    permitted_sections: [
      "dashboard",
      "staff",
      "site_settings",
      "audit_logs",
      "branches",
      "brands",
      "events",
      "careers",
      "applications",
      "promotions",
      "rewards_pickup",
    ],
  };

  const defaultStaffList: StaffUsersListResponse = {
    staff_users: [
      defaultMe.staff_user,
      {
        id: 2,
        clerk_user_id: null,
        email: "saipan-lead@example.test",
        full_name: "Synthetic Branch Manager",
        active: true,
        status: "invited",
        invited_at: "2026-12-08T01:00:00Z",
        mfa_required: false,
        mfa_verified_at: null,
        deactivated_at: null,
        roles: [
          {
            id: 2,
            role: "branch_manager",
            branch_id: 2,
            branch_slug: "saipan-marpac",
            branch_name: "Saipan Branch",
            pickup_store_id: null,
          },
        ],
        created_at: "2026-12-08T01:00:00Z",
        updated_at: "2026-12-08T01:00:00Z",
      },
    ],
    branches: [
      {
        id: 1,
        slug: "guam-hq",
        name: "Guam Headquarters",
        territory_code: "GU",
        timezone: "Pacific/Guam",
      },
      {
        id: 2,
        slug: "saipan-marpac",
        name: "Saipan Branch",
        territory_code: "MP",
        timezone: "Pacific/Guam",
      },
    ],
    pickup_stores: [
      { id: 1, slug: "guam-tamuning-central", name: "Tamuning Pickup Point", village: "Tamuning" },
    ],
  };

  const defaultAuditLogs: AuditLogsResponse = {
    audit_logs: [
      {
        id: 10,
        actor_staff_user_id: 1,
        actor_role: "super_admin",
        action: "staff.invited",
        target_type: "StaffUser",
        target_id: "2",
        metadata_json: { roles: ["branch_manager"], branch_ids: [2] },
        request_id: "req-abc-123",
        created_at: "2026-12-08T01:00:00Z",
      },
    ],
    pagination: {
      page: 1,
      per_page: 25,
      total_count: 1,
      total_pages: 1,
    },
  };

  const defaultSiteSettings: AdminSiteSettings = {
    id: 1,
    age_gate_copy_version: 1,
    hero_eyebrow: "Est. 1949 · Guam · Saipan · Palau · American Samoa",
    hero_headline: "500 cases in 1949. All of Oceania today.",
    hero_subheadline: "Synthetic subheadline copy.",
    hero_then_label: "Tamuning · 1960s",
    hero_now_label: "Harmon · Today",
    hero_then_media_id: null,
    hero_now_media_id: null,
    responsible_drinking_notice: "21+ · Enjoy responsibly",
    current_guam_bridge_copy: "Current Guam Phase 1 bridge copy.",
    terms_markdown: "# Terms\nIARD compliance.",
    privacy_markdown: "# Privacy\nHost-only cookies.",
    applicant_privacy_notice: "Applicant records are encrypted.",
    footer_greeting: "Håfa Adai!",
    updated_by_staff_user_id: 1,
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
  };

  const defaultInitiatives: AdminCommunityInitiative[] = [
    {
      id: 1,
      slug: "irecycle-guam",
      title: "i*recycle Guam School Program",
      metric_highlight: "11M+ Aluminum Cans Recycled",
      body: "Island school recycling program.",
      media_id: null,
      sort_order: 10,
      active: true,
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
  ];

  const defaultEvents: AdminCuratedEvent[] = [
    {
      id: 1,
      slug: "ambros-wine-soiree",
      title: "Ambros Annual Wine Soiree",
      site_scope: "ambros",
      timezone: "Pacific/Guam",
      starts_at: "2027-09-12T08:00:00Z",
      ends_at: null,
      venue: "Tumon Bay Ballroom",
      summary: "Fine wine showcase for adults 21+.",
      rules_pdf_url: null,
      partner_link_url: null,
      source_kind: "curated",
      age_gate_21: true,
      branch_id: 1,
      branch_name: "Guam Headquarters",
      media_id: null,
      is_sample: false,
      active: true,
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
  ];

  return {
    getMe: vi.fn().mockResolvedValue(defaultMe),
    listStaffUsers: vi.fn().mockResolvedValue(defaultStaffList),
    createStaffUser: vi.fn().mockResolvedValue({ staff_user: defaultStaffList.staff_users[1] }),
    updateStaffUser: vi.fn().mockResolvedValue({ staff_user: defaultStaffList.staff_users[1] }),
    resendInvite: vi.fn().mockResolvedValue({ staff_user: defaultStaffList.staff_users[1] }),
    deactivateStaffUser: vi.fn().mockResolvedValue({
      staff_user: { ...defaultStaffList.staff_users[1], active: false, status: "deactivated" },
    }),
    listAuditLogs: vi.fn().mockResolvedValue(defaultAuditLogs),
    getSiteSettings: vi.fn().mockResolvedValue({ site_settings: defaultSiteSettings }),
    updateSiteSettings: vi.fn().mockImplementation(async (payload) => ({
      site_settings: { ...defaultSiteSettings, ...payload },
    })),
    listCommunityInitiatives: vi.fn().mockResolvedValue({
      community_initiatives: defaultInitiatives,
    }),
    createCommunityInitiative: vi.fn().mockImplementation(async (payload) => ({
      community_initiative: {
        ...defaultInitiatives[0],
        id: 2,
        ...payload,
      },
    })),
    updateCommunityInitiative: vi.fn().mockImplementation(async (id, payload) => ({
      community_initiative: {
        ...defaultInitiatives[0],
        id,
        ...payload,
      },
    })),
    deleteCommunityInitiative: vi.fn().mockResolvedValue({ deleted: true, id: 1 }),
    listCuratedEvents: vi.fn().mockResolvedValue({
      curated_events: defaultEvents,
      branches: defaultStaffList.branches,
    }),
    createCuratedEvent: vi.fn().mockImplementation(async (payload) => ({
      curated_event: {
        ...defaultEvents[0],
        id: 2,
        ...payload,
      },
    })),
    updateCuratedEvent: vi.fn().mockImplementation(async (id, payload) => ({
      curated_event: {
        ...defaultEvents[0],
        id,
        ...payload,
      },
    })),
    deleteCuratedEvent: vi.fn().mockResolvedValue({ deleted: true, id: 1 }),
    ...overrides,
  };
}

describe("apps/admin Clerk shell & RBAC views", () => {
  it("renders an explicit unconfigured state when VITE_CLERK_PUBLISHABLE_KEY is missing", () => {
    render(<App />);
    expect(screen.getByText("Admin authentication is not configured")).toBeTruthy();
  });

  it("renders the signed-out state with the Staff Sign In card", () => {
    const api = createMockApi();
    render(<AdminShell isLoaded={true} isSignedIn={false} api={api} onSignOut={vi.fn()} />);
    expect(screen.getByText("Staff Sign In")).toBeTruthy();
    expect(api.getMe).not.toHaveBeenCalled();
  });

  it("renders a non-looping Access Denied screen with Sign Out for uninvited staff", async () => {
    const onSignOut = vi.fn();
    const api = createMockApi({
      getMe: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 403,
          error: "access_denied",
          code: "staff_not_invited",
          message: "Your account is not authorized for Ambros Staff Admin.",
        }),
      ),
    });

    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="stranger@example.test"
        api={api}
        onSignOut={onSignOut}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Access Denied")).toBeTruthy();
    });
    expect(api.getMe).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Sign Out/i }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("renders the MFA Required screen with Set up MFA in Clerk, Re-check MFA status, and Sign out", async () => {
    const onOpenMfaSetup = vi.fn();
    const onSignOut = vi.fn();
    const api = createMockApi({
      getMe: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 403,
          error: "mfa_required",
          code: "staff_mfa_required",
          message: "Multi-factor authentication is required for your staff role.",
        }),
      ),
    });

    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onOpenMfaSetup={onOpenMfaSetup}
        onSignOut={onSignOut}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("MFA Required")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Set up MFA in Clerk/i }));
    expect(onOpenMfaSetup).toHaveBeenCalledTimes(1);

    expect(screen.getByRole("button", { name: /Re-check MFA status/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Sign out/i }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("renders the Invalid or Expired Session screen when the API returns 401 while signed in", async () => {
    const onSignOut = vi.fn();
    const api = createMockApi({
      getMe: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 401,
          error: "unauthorized",
          code: "invalid_staff_token",
          message: "Staff session token has expired",
        }),
      ),
    });

    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onSignOut={onSignOut}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Invalid or Expired Session")).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: /Retry/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Sign out/i }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("renders the API unavailable state with retry and sign-out", async () => {
    const api = createMockApi({
      getMe: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 0,
          error: "unavailable",
          code: "api_unreachable",
          message: "Unable to reach the Ambros Admin API.",
        }),
      ),
    });

    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText("Admin Session Unavailable")).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: /Retry/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Sign Out/i })).toBeTruthy();
  });

  it("renders authenticated super_admin shell with Staff Management and Audit Logs views", async () => {
    const api = createMockApi();
    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onSignOut={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Staff Administration Overview")).toBeTruthy();
    });

    // Navigate to Staff & Roles
    fireEvent.click(screen.getByRole("button", { name: "Staff & Roles" }));
    await waitFor(() => {
      expect(screen.getByText("Staff Accounts")).toBeTruthy();
      expect(screen.getByText("Synthetic Branch Manager")).toBeTruthy();
    });

    // Open Invite Staff modal and submit
    fireEvent.click(screen.getByRole("button", { name: /Invite Staff/i }));
    fireEvent.change(screen.getByLabelText("Full Name"), {
      target: { value: "Synthetic Ops Clerk" },
    });
    fireEvent.change(screen.getByLabelText("Work Email"), {
      target: { value: "ops@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send Staff Invite" }));

    await waitFor(() => {
      expect(api.createStaffUser).toHaveBeenCalledWith({
        email: "ops@example.test",
        full_name: "Synthetic Ops Clerk",
        role_assignments: [{ role: "marketing", branch_id: null, pickup_store_id: null }],
      });
    });

    // Navigate to Audit Logs
    fireEvent.click(screen.getByRole("button", { name: "Audit Logs" }));
    await waitFor(() => {
      expect(screen.getByText("staff.invited")).toBeTruthy();
      expect(screen.getByText("StaffUser#2")).toBeTruthy();
    });
  });

  it("shows only authorized navigation sections for a branch_manager", async () => {
    const api = createMockApi({
      getMe: vi.fn().mockResolvedValue({
        staff_user: {
          id: 2,
          clerk_user_id: "user_branch_manager",
          email: "saipan-lead@example.test",
          full_name: "Synthetic Branch Manager",
          active: true,
          status: "active",
          invited_at: null,
          mfa_required: false,
          mfa_verified_at: null,
          deactivated_at: null,
          roles: [
            {
              id: 2,
              role: "branch_manager",
              branch_id: 2,
              branch_slug: "saipan-marpac",
              branch_name: "Saipan Branch",
              pickup_store_id: null,
            },
          ],
          created_at: "2026-12-08T01:00:00Z",
          updated_at: "2026-12-08T01:00:00Z",
        },
        mfa_required: false,
        mfa_verified: false,
        permitted_sections: ["dashboard", "branches", "careers"],
      }),
    });

    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Branches" })).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: "Careers" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Staff & Roles" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Site Settings" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Audit Logs" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Community & Events" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Applications" })).toBeNull();
  });

  it("allows super_admin to load and save Site Settings and displays saved feedback", async () => {
    const api = createMockApi();
    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onSignOut={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Site Settings" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Site Settings" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Hero Headline")).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText("Hero Headline"), {
      target: { value: "500 cases in 1949. Updated Oceania." },
    });
    fireEvent.change(screen.getByLabelText("Age Gate Copy Version"), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Site Settings/i }));

    await waitFor(() => {
      expect(api.updateSiteSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          hero_headline: "500 cases in 1949. Updated Oceania.",
          age_gate_copy_version: 2,
        }),
      );
      expect(screen.getByText("Site settings saved and recorded in the audit log.")).toBeTruthy();
    });
  });

  it("allows super_admin or marketing to manage Community Initiatives and Curated Events", async () => {
    const api = createMockApi();
    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onSignOut={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Community & Events" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Community & Events" }));

    await waitFor(() => {
      expect(screen.getByText("i*recycle Guam School Program")).toBeTruthy();
    });

    // Create a new Community Initiative
    fireEvent.click(screen.getByRole("button", { name: /New Initiative/i }));
    fireEvent.change(screen.getByLabelText("Title"), {
      target: { value: "Island Beach Cleanup" },
    });
    fireEvent.change(screen.getByLabelText("Slug"), {
      target: { value: "island-beach-cleanup" },
    });
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "Monthly village beach stewardship drive." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Initiative" }));

    await waitFor(() => {
      expect(api.createCommunityInitiative).toHaveBeenCalledWith(
        expect.objectContaining({
          slug: "island-beach-cleanup",
          title: "Island Beach Cleanup",
        }),
      );
      expect(screen.getByText("Community initiative created.")).toBeTruthy();
    });

    // Switch to Curated Events tab and verify URL query param persistence (UX-05)
    fireEvent.click(screen.getByRole("tab", { name: /Curated Events/i }));
    await waitFor(() => {
      expect(screen.getByText("Ambros Annual Wine Soiree")).toBeTruthy();
    });
    expect(new URLSearchParams(window.location.search).get("tab")).toBe("events");

    // Inline edit opens directly inside the row being edited (UI-07) and preserves exact UTC timestamp
    const eventRow = screen.getByTestId("event-row-1");
    fireEvent.click(
      within(eventRow).getByRole("button", { name: /Edit Ambros Annual Wine Soiree/i }),
    );
    const inlineEditForm = within(eventRow).getByTestId("event-edit-form-1");
    expect(inlineEditForm).toBeTruthy();

    fireEvent.click(within(inlineEditForm).getByRole("button", { name: "Save Event" }));
    await waitFor(() => {
      expect(api.updateCuratedEvent).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          timezone: "Pacific/Guam",
          starts_at: "2027-09-12T08:00:00.000Z",
        }),
      );
    });

    // Inline delete confirmation (UX-01): first click asks confirmation, does not delete yet
    fireEvent.click(
      within(eventRow).getByRole("button", { name: /Delete Ambros Annual Wine Soiree/i }),
    );
    expect(within(eventRow).getByText("Delete this item?")).toBeTruthy();
    expect(api.deleteCuratedEvent).not.toHaveBeenCalled();

    fireEvent.click(within(eventRow).getByRole("button", { name: "Cancel" }));
    expect(within(eventRow).queryByText("Delete this item?")).toBeNull();

    fireEvent.click(
      within(eventRow).getByRole("button", { name: /Delete Ambros Annual Wine Soiree/i }),
    );
    fireEvent.click(within(eventRow).getByRole("button", { name: "Confirm delete" }));
    await waitFor(() => {
      expect(api.deleteCuratedEvent).toHaveBeenCalledWith(1);
    });
  });

  it("restores the Community & Events sub-tab from ?tab=events on reload and confirms initiative deletes inline", async () => {
    window.history.replaceState(null, "", "/?tab=events");
    const api = createMockApi();
    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onSignOut={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Community & Events" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Community & Events" }));

    await waitFor(() => {
      expect(screen.getByText("Ambros Annual Wine Soiree")).toBeTruthy();
    });
    expect(screen.getByRole("tab", { name: /Curated Events/i }).getAttribute("aria-selected")).toBe(
      "true",
    );

    // Switch back to Community Initiatives tab and verify ?tab=initiatives + inline delete confirmation
    fireEvent.click(screen.getByRole("tab", { name: /Community Initiatives/i }));
    expect(new URLSearchParams(window.location.search).get("tab")).toBe("initiatives");

    const initRow = screen.getByTestId("initiative-row-1");
    fireEvent.click(
      within(initRow).getByRole("button", { name: /Edit i\*recycle Guam School Program/i }),
    );
    expect(within(initRow).getByTestId("initiative-edit-form-1")).toBeTruthy();
    fireEvent.click(within(initRow).getByRole("button", { name: "Cancel" }));

    fireEvent.click(
      within(initRow).getByRole("button", { name: /Delete i\*recycle Guam School Program/i }),
    );
    expect(within(initRow).getByText("Delete this item?")).toBeTruthy();
    expect(api.deleteCommunityInitiative).not.toHaveBeenCalled();

    fireEvent.click(within(initRow).getByRole("button", { name: "Confirm delete" }));
    await waitFor(() => {
      expect(api.deleteCommunityInitiative).toHaveBeenCalledWith(1);
    });
  });
});
