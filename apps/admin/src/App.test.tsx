// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminShell, App } from "./App";
import { AdminApiError, type AdminApiClient } from "./lib/api";
import type {
  AdminAnnouncement,
  AdminBranch,
  AdminMeResponse,
  AdminSiteSettings,
  AuditLogsResponse,
  StaffUsersListResponse,
} from "./types/admin";

afterEach(() => {
  cleanup();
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
      "announcements",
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

  const defaultBranches: AdminBranch[] = [
    {
      id: 1,
      slug: "guam-hq",
      name: "Ambros Inc. · Guam Headquarters",
      territory_code: "GU",
      timezone: "Pacific/Guam",
      address: "Harmon Industrial Park, Tamuning, GU 96913",
      map_url: "https://maps.google.com/?q=Harmon+Guam",
      phone: "+1 (671) 000-1949",
      contact_email: "guam-desk@example.test",
      hours_json: {
        warehouse: [{ days: "Mon – Fri", hours: "7:30 AM – 4:30 PM ChST" }],
        office: [{ days: "Mon – Fri", hours: "8:00 AM – 5:00 PM ChST" }],
      },
      external_consumer_url: null,
      external_consumer_label: null,
      crest_media_id: null,
      hero_media_id: null,
      description: "Regional headquarters.",
      sort_order: 1,
      active: true,
      service_markets: [],
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
    {
      id: 2,
      slug: "saipan-marpac",
      name: "MarPac Inc. · Saipan",
      territory_code: "MP",
      timezone: "Pacific/Guam",
      address: "Lower Base Industrial Area, Saipan, MP 96950",
      map_url: "https://maps.google.com/?q=Saipan",
      phone: "+1 (670) 000-1974",
      contact_email: "saipan-desk@example.test",
      hours_json: {
        warehouse: [{ days: "Mon – Fri", hours: "7:30 AM – 4:30 PM ChST" }],
        office: [{ days: "Mon – Fri", hours: "8:00 AM – 5:00 PM ChST" }],
      },
      external_consumer_url: "https://currentcnmi.com",
      external_consumer_label: "Visit Current CNMI",
      crest_media_id: null,
      hero_media_id: null,
      description: "Saipan island branch.",
      sort_order: 2,
      active: true,
      service_markets: [],
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
  ];

  const defaultAnnouncements: AdminAnnouncement[] = [
    {
      id: 50,
      title: "Holiday Warehouse Hours",
      body: "Closing at noon Friday.",
      cta_label: "View Hubs",
      cta_url: "/oceania",
      branch_id: null,
      branch_slug: null,
      branch_name: null,
      timezone: "Pacific/Guam",
      starts_at: "2026-12-08T00:00:00Z",
      ends_at: "2026-12-20T00:00:00Z",
      active: true,
      status: "live",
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
    listBranches: vi.fn().mockResolvedValue({
      branches: defaultBranches,
      can_manage_all_branches: true,
    }),
    updateBranch: vi.fn().mockImplementation(async (id, payload) => {
      const existing = defaultBranches.find((b) => b.id === id) ?? defaultBranches[0]!;
      return { branch: { ...existing, ...payload } };
    }),
    listAnnouncements: vi.fn().mockResolvedValue({
      announcements: defaultAnnouncements,
      branches: defaultStaffList.branches,
      can_manage_global: true,
    }),
    createAnnouncement: vi.fn().mockImplementation(async (payload) => ({
      announcement: {
        id: 51,
        ...payload,
        cta_label: payload.cta_label ?? null,
        cta_url: payload.cta_url ?? null,
        ends_at: payload.ends_at ?? null,
        branch_slug: payload.branch_id === 2 ? "saipan-marpac" : null,
        branch_name: payload.branch_id === 2 ? "MarPac Inc. · Saipan" : null,
        status: "live",
        created_at: "2026-12-09T00:00:00Z",
        updated_at: "2026-12-09T00:00:00Z",
      },
    })),
    updateAnnouncement: vi.fn().mockImplementation(async (id, payload) => ({
      announcement: { ...defaultAnnouncements[0]!, id, ...payload },
    })),
    deleteAnnouncement: vi.fn().mockImplementation(async (id) => ({ deleted: true, id })),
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

  it("scopes BranchesAnnouncementsView to the assigned branch for branch_manager and locks announcement scope", async () => {
    const saipanBranch: AdminBranch = {
      id: 2,
      slug: "saipan-marpac",
      name: "MarPac Inc. · Saipan",
      territory_code: "MP",
      timezone: "Pacific/Guam",
      address: "Lower Base Industrial Area, Saipan, MP 96950",
      map_url: "https://maps.google.com/?q=Saipan",
      phone: "+1 (670) 000-1974",
      contact_email: "saipan-desk@example.test",
      hours_json: {
        warehouse: [{ days: "Mon – Fri", hours: "7:30 AM – 4:30 PM ChST" }],
        office: [{ days: "Mon – Fri", hours: "8:00 AM – 5:00 PM ChST" }],
      },
      external_consumer_url: "https://currentcnmi.com",
      external_consumer_label: "Visit Current CNMI",
      crest_media_id: null,
      hero_media_id: null,
      description: "Saipan island branch.",
      sort_order: 2,
      active: true,
      service_markets: [],
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    };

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
              branch_name: "MarPac Inc. · Saipan",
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
      listBranches: vi.fn().mockResolvedValue({
        branches: [saipanBranch],
        can_manage_all_branches: false,
      }),
      listAnnouncements: vi.fn().mockResolvedValue({
        announcements: [],
        can_manage_global: false,
      }),
    });

    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Branches" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Branches" }));

    await waitFor(() => {
      expect(screen.getByTestId("branch-manager-scope-badge")).toBeTruthy();
    });

    expect(screen.getByTestId("locked-announcement-scope").textContent).toContain(
      "MarPac Inc. · Saipan",
    );
    expect(screen.queryByLabelText("Announcement Scope")).toBeNull();

    // HQ-level fields are disabled for branch_manager
    expect((screen.getByLabelText("Branch Display Name") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText("Island time zone") as HTMLSelectElement).disabled).toBe(true);

    // Active announcement timezone is visibly shown next to Starts At / Ends At (UX-05)
    expect(screen.getByTestId("announcement-starts-timezone").textContent).toBe("Pacific/Guam");
    expect(screen.getByTestId("announcement-ends-timezone").textContent).toBe("Pacific/Guam");

    fireEvent.change(screen.getByLabelText("Announcement Title"), {
      target: { value: "Saipan Will-Call Update" },
    });
    fireEvent.change(screen.getByLabelText("Announcement Message"), {
      target: { value: "Closing at 3 PM for island inventory." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Publish Announcement/i }));

    await waitFor(() => {
      expect(api.createAnnouncement).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Saipan Will-Call Update",
          branch_id: 2,
        }),
      );
      expect(
        screen.getByText("Announcement published and recorded in the audit log."),
      ).toBeTruthy();
    });
  });

  it("shows ONLY the Announcements manager for marketing (no branch editor, no listBranches call) and confirms delete inline", async () => {
    const api = createMockApi({
      getMe: vi.fn().mockResolvedValue({
        staff_user: {
          id: 3,
          clerk_user_id: "user_marketing",
          email: "marketing@example.test",
          full_name: "Synthetic Marketing Lead",
          active: true,
          status: "active",
          invited_at: null,
          mfa_required: false,
          mfa_verified_at: null,
          deactivated_at: null,
          roles: [{ id: 3, role: "marketing", branch_id: null, pickup_store_id: null }],
          created_at: "2026-12-08T01:00:00Z",
          updated_at: "2026-12-08T01:00:00Z",
        },
        mfa_required: false,
        mfa_verified: false,
        permitted_sections: ["dashboard", "announcements", "brands", "events", "promotions"],
      }),
    });

    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Announcements" })).toBeTruthy();
    });
    expect(screen.queryByRole("button", { name: "Branches" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Announcements" }));

    await waitFor(() => {
      expect(screen.getByTestId("announcements-manager-section")).toBeTruthy();
    });

    expect(screen.queryByTestId("branch-profile-section")).toBeNull();
    expect(api.listBranches).not.toHaveBeenCalled();
    expect(api.listAnnouncements).toHaveBeenCalledTimes(1);

    // Inline delete confirmation (no window.confirm)
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByText("Delete this announcement?")).toBeTruthy();
    expect(api.deleteAnnouncement).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Delete this announcement?")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(api.deleteAnnouncement).toHaveBeenCalledWith(50);
    });
  });
});
