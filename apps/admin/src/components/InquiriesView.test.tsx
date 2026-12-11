// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminShell } from "../App";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminInquiry, AdminMeResponse } from "../types/admin";
import { InquiriesView } from "./InquiriesView";
import { branchScope, fixtureAssignment, permissionMap } from "../test/roleFixtures";

const SAMPLE_INQUIRIES: AdminInquiry[] = [
  {
    id: 101,
    public_reference: "INQ-20261209-SPN101",
    kind: "sponsorship",
    kind_label: "Sponsorship / Community Event",
    assigned_team: "marketing_community",
    assigned_team_label: "Marketing & Community",
    branch_id: 2,
    branch_slug: "saipan-marpac",
    branch_name: "Saipan Branch",
    contact_name: "Synthetic Coach",
    contact_email: "coach@example.test",
    contact_phone: "+1 (670) 000-0201",
    organization_name: "Synthetic Island Club",
    message: "Single team uniform sponsorship request for weekend league.",
    details_json: {
      sponsorship_scope: "individual_team",
      event_name: "Saipan Summer Cup",
    },
    attested_21_plus: false,
    is_individual_team_request: true,
    status: "new",
    assigned_to_staff_user_id: null,
    assigned_to_staff_user_name: null,
    internal_notes: null,
    is_sample: false,
    created_at: "2026-12-09T01:00:00Z",
    updated_at: "2026-12-09T01:00:00Z",
  },
  {
    id: 102,
    public_reference: "INQ-20261209-BLK102",
    kind: "bulk_event",
    kind_label: "Bulk / Event Beverage Order",
    assigned_team: "events_orders",
    assigned_team_label: "Events & Bulk Orders",
    branch_id: 1,
    branch_slug: "guam-hq",
    branch_name: "Guam Headquarters",
    contact_name: "Synthetic Event Host",
    contact_email: "host@example.test",
    contact_phone: "+1 (671) 000-0202",
    organization_name: "Synthetic Gala Committee",
    message: "Requesting beverage quote for 200 guests.",
    details_json: {
      event_date: "2027-01-20",
      estimated_headcount: 200,
      estimated_cases: 40,
    },
    attested_21_plus: true,
    is_individual_team_request: false,
    status: "assigned",
    assigned_to_staff_user_id: 1,
    assigned_to_staff_user_name: "Synthetic Super Admin",
    internal_notes: "Initial quote drafted.",
    is_sample: false,
    created_at: "2026-12-09T02:00:00Z",
    updated_at: "2026-12-09T02:00:00Z",
  },
];

function buildMockApi(overrides: Partial<AdminApiClient> = {}): AdminApiClient {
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
      roles: [fixtureAssignment("owner", { id: 1 })],
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
    mfa_required: true,
    mfa_verified: true,
    permitted_sections: ["dashboard", "inquiries"],
  };

  return {
    getMe: vi.fn().mockResolvedValue(defaultMe),
    listInquiries: vi.fn().mockResolvedValue({
      inquiries: SAMPLE_INQUIRIES,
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
          timezone: "Pacific/Saipan",
        },
      ],
      assignable_staff: [
        { id: 1, full_name: "Synthetic Super Admin" },
        { id: 2, full_name: "Synthetic Marketing Lead" },
      ],
      can_view_all_branches: true,
      meta: {
        page: 1,
        per_page: 25,
        total_count: 2,
        total_pages: 1,
      },
      counts: {
        total: 2,
        new: 1,
        assigned: 1,
        closed: 0,
        individual_team_requests: 1,
      },
    }),
    getInquiry: vi.fn().mockResolvedValue({ inquiry: SAMPLE_INQUIRIES[0]! }),
    updateInquiry: vi.fn().mockImplementation(async (id, payload) => {
      const target = SAMPLE_INQUIRIES.find((item) => item.id === id) ?? SAMPLE_INQUIRIES[0]!;
      return {
        inquiry: {
          ...target,
          status: payload.status ?? target.status,
          assigned_to_staff_user_id:
            payload.assigned_to_staff_user_id !== undefined
              ? payload.assigned_to_staff_user_id
              : target.assigned_to_staff_user_id,
          assigned_to_staff_user_name:
            payload.assigned_to_staff_user_id === 2
              ? "Synthetic Marketing Lead"
              : target.assigned_to_staff_user_name,
          internal_notes:
            payload.internal_notes !== undefined ? payload.internal_notes : target.internal_notes,
        },
      };
    }),
    ...overrides,
  } as unknown as AdminApiClient;
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

describe("Admin InquiriesView & Role Gating", () => {
  it("highlights individual-team sponsorship requests, persists filters to URL, and expands inline detail directly below row", async () => {
    const api = buildMockApi();

    render(<InquiriesView api={api} />);

    await waitFor(() => {
      expect(screen.getByTestId("inquiry-row-101")).toBeTruthy();
    });

    // Individual-team badge rendered on sponsorship inquiry #101 only
    const row101 = screen.getByTestId("inquiry-row-101");
    expect(within(row101).getByTestId("individual-team-badge").textContent).toMatch(
      /Individual Team Request/i,
    );
    const row102 = screen.getByTestId("inquiry-row-102");
    expect(within(row102).queryByTestId("individual-team-badge")).toBeNull();

    // Filter by status & kind -> syncs URL search params (UX-05)
    fireEvent.click(screen.getByTestId("inquiry-status-filter-new"));
    fireEvent.change(screen.getByLabelText(/Inquiry Door/i), {
      target: { value: "sponsorship" },
    });
    fireEvent.click(screen.getByTestId("individual-team-filter-toggle"));

    await waitFor(() => {
      expect(window.location.search).toContain("inq_status=new");
      expect(window.location.search).toContain("inq_kind=sponsorship");
      expect(window.location.search).toContain("inq_team_only=true");
    });

    expect(api.listInquiries).toHaveBeenLastCalledWith({
      status: "new",
      kind: "sponsorship",
      branch_id: "",
      individual_team_only: true,
      page: 1,
    });

    // Inline expand opens directly inside the row <li> below summary (UI-07)
    fireEvent.click(screen.getByTestId("inquiry-toggle-101"));
    const detailPanel = within(row101).getByTestId("inquiry-detail-panel-101");
    expect(detailPanel.textContent).toContain("coach@example.test");
    expect(detailPanel.textContent).toContain("Saipan Summer Cup");
    expect(screen.getByTestId("inquiry-save-btn-101").className).toContain("min-w-[132px]");

    // Update status, assignee, and internal notes inline
    fireEvent.change(within(detailPanel).getByLabelText(/^Status$/i), {
      target: { value: "closed" },
    });
    fireEvent.change(within(detailPanel).getByLabelText(/Assigned Staff Member/i), {
      target: { value: "2" },
    });
    fireEvent.change(within(detailPanel).getByLabelText(/Internal Staff Notes/i), {
      target: { value: "Sent sponsorship guidelines reply." },
    });

    fireEvent.click(screen.getByTestId("inquiry-save-btn-101"));

    await waitFor(() => {
      expect(screen.getByTestId("inquiry-save-feedback-101").textContent).toMatch(
        /Saved \(closed\)/i,
      );
    });

    expect(api.updateInquiry).toHaveBeenCalledWith(101, {
      status: "closed",
      assigned_to_staff_user_id: 2,
      internal_notes: "Sent sponsorship guidelines reply.",
    });
  });

  it("opens the inquiry an alert email links to (?inquiry=<id>), fetching it when it isn't on the page", async () => {
    window.history.replaceState(null, "", "/?section=inquiries&inquiry=102");
    const onPage = buildMockApi();
    render(<InquiriesView api={onPage} />);
    expect(await screen.findByTestId("inquiry-detail-panel-102")).toBeTruthy();
    expect(onPage.getInquiry).not.toHaveBeenCalled();
    expect(new URLSearchParams(window.location.search).get("inquiry")).toBeNull();
    cleanup();

    const elsewhere: AdminInquiry = {
      ...SAMPLE_INQUIRIES[0]!,
      id: 777,
      public_reference: "INQ-20261201-OLD777",
    };
    window.history.replaceState(null, "", "/?section=inquiries&inquiry=777");
    const offPage = buildMockApi({
      getInquiry: vi.fn().mockResolvedValue({ inquiry: elsewhere }),
      updateInquiry: vi.fn().mockImplementation(async (_id, payload) => ({
        inquiry: { ...elsewhere, status: payload.status },
      })),
    });
    render(<InquiriesView api={offPage} />);
    expect(await screen.findByTestId("inquiry-detail-panel-777")).toBeTruthy();
    expect(offPage.getInquiry).toHaveBeenCalledWith(777);

    // Saving reloads the page of inquiries; the linked one stays, with its "Saved" message.
    fireEvent.click(screen.getByTestId("inquiry-save-btn-777"));
    await waitFor(() => expect(offPage.listInquiries).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId("inquiry-save-feedback-777")).toBeTruthy();
    expect(screen.getByTestId("inquiry-row-777")).toBeTruthy();
    expect(screen.getByTestId("inquiry-detail-panel-777")).toBeTruthy();
  });

  it.each([
    [403, "forbidden", "insufficient_permission"],
    [404, "not_found", "inquiry_not_found"],
  ])("says plainly when a linked inquiry answers %i", async (status, error, code) => {
    window.history.replaceState(null, "", "/?section=inquiries&inquiry=888");
    const api = buildMockApi({
      getInquiry: vi
        .fn()
        .mockRejectedValue(new AdminApiError({ status, error, code, message: "raw server words" })),
    });
    render(<InquiriesView api={api} />);
    expect(
      await screen.findByText(
        "That inquiry couldn't be opened. It may have been removed, or it's for an island you can't see.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("raw server words")).toBeNull();
    expect(screen.getByTestId("inquiry-row-101")).toBeTruthy();
  });

  it("locks branch filter for branch_manager without double initial fetch, drops stale ?inq_branch=, and hides Inquiries nav for hr_manager", async () => {
    window.history.replaceState(null, "", "/?inq_branch=1");
    const listInquiriesSpy = vi.fn().mockResolvedValue({
      inquiries: [SAMPLE_INQUIRIES[0]!],
      branches: [
        {
          id: 2,
          slug: "saipan-marpac",
          name: "Saipan Branch",
          territory_code: "MP",
          timezone: "Pacific/Saipan",
        },
      ],
      assignable_staff: [{ id: 3, full_name: "Synthetic Saipan Manager" }],
      can_view_all_branches: false,
      meta: { page: 1, per_page: 25, total_count: 1, total_pages: 1 },
      counts: { total: 1, new: 1, assigned: 0, closed: 0, individual_team_requests: 1 },
    });
    const branchManagerApi = buildMockApi({
      listInquiries: listInquiriesSpy,
    });

    render(
      <InquiriesView
        api={branchManagerApi}
        me={{ permissions: permissionMap({ inquiries: branchScope(2) }) }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("branch-scope-locked-badge").textContent).toContain(
        "Saipan Branch",
      );
    });
    expect(screen.queryByLabelText(/^Island company$/i)).toBeNull();
    expect(listInquiriesSpy).toHaveBeenCalledTimes(1);
    expect(listInquiriesSpy).toHaveBeenCalledWith({
      status: "",
      kind: "",
      branch_id: "",
      individual_team_only: false,
      page: 1,
    });
    expect(window.location.search).not.toContain("inq_branch=");

    // Verify AdminShell hides "Inquiries" section for hr_manager
    cleanup();
    const hrApi = buildMockApi({
      getMe: vi.fn().mockResolvedValue({
        staff_user: {
          id: 4,
          clerk_user_id: "user_hr",
          email: "hr@example.test",
          full_name: "Synthetic HR Manager",
          active: true,
          status: "active",
          invited_at: null,
          mfa_required: true,
          mfa_verified_at: "2026-12-08T00:00:00Z",
          deactivated_at: null,
          roles: [fixtureAssignment("hr", { id: 4 })],
          created_at: "2026-12-08T00:00:00Z",
          updated_at: "2026-12-08T00:00:00Z",
        },
        mfa_required: true,
        mfa_verified: true,
        permitted_sections: ["dashboard", "careers", "applications"],
      }),
    });

    render(
      <AdminShell
        isLoaded
        isSignedIn
        userEmail="hr@example.test"
        api={hrApi}
        onSignOut={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Careers" })).toBeTruthy();
    });
    expect(screen.queryByRole("button", { name: "Inquiries" })).toBeNull();
  });

  it("paginates the admin inquiry queue via Previous / Next buttons and syncs ?inq_page= in the URL", async () => {
    const listInquiriesMock = vi.fn().mockImplementation(async (filters) => {
      const currentPage = filters?.page ?? 1;
      return {
        inquiries: currentPage === 1 ? [SAMPLE_INQUIRIES[0]!] : [SAMPLE_INQUIRIES[1]!],
        branches: [],
        assignable_staff: [],
        can_view_all_branches: true,
        meta: {
          page: currentPage,
          per_page: 1,
          total_count: 2,
          total_pages: 2,
        },
        counts: { total: 2, new: 1, assigned: 1, closed: 0, individual_team_requests: 1 },
      };
    });

    const api = buildMockApi({ listInquiries: listInquiriesMock });
    render(<InquiriesView api={api} />);

    await waitFor(() => {
      expect(screen.getByTestId("inquiry-row-101")).toBeTruthy();
    });
    expect(screen.getByTestId("inquiries-pagination").textContent).toContain("Page 1 of 2");
    expect((screen.getByTestId("inquiries-pagination-prev") as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.click(screen.getByTestId("inquiries-pagination-next"));

    await waitFor(() => {
      expect(screen.getByTestId("inquiry-row-102")).toBeTruthy();
    });
    expect(window.location.search).toContain("inq_page=2");
    expect(listInquiriesMock).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));

    fireEvent.click(screen.getByTestId("inquiries-pagination-prev"));

    await waitFor(() => {
      expect(screen.getByTestId("inquiry-row-101")).toBeTruthy();
    });
    expect(window.location.search).not.toContain("inq_page=");
  });

  it("makes triage read-only on branches the person can only view", async () => {
    const api = buildMockApi();
    const none = { all: false, branch_ids: [], pickup_store_ids: [] };
    render(
      <InquiriesView
        api={api}
        me={{
          permissions: {
            inquiries: {
              view: { all: true, branch_ids: [], pickup_store_ids: [] },
              manage: { ...none, branch_ids: [2] },
            },
          },
        }}
      />,
    );

    await screen.findByTestId("inquiry-row-101");
    fireEvent.click(screen.getByTestId("inquiry-toggle-101"));
    expect(
      ((await screen.findByTestId("inquiry-triage-fields-101")) as HTMLFieldSetElement).disabled,
    ).toBe(false);
    fireEvent.click(screen.getByTestId("inquiry-toggle-102"));
    expect(
      ((await screen.findByTestId("inquiry-triage-fields-102")) as HTMLFieldSetElement).disabled,
    ).toBe(true);
  });
});
