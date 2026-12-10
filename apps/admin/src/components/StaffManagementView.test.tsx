// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AdminApiClient } from "../lib/api";
import type { StaffSecuritySettings, StaffUser, StaffUsersListResponse } from "../types/admin";
import { StaffManagementView } from "./StaffManagementView";
import { fixtureAssignment } from "../test/roleFixtures";

function person(overrides: Partial<StaffUser>): StaffUser {
  return {
    id: 0,
    clerk_user_id: null,
    email: "person@example.test",
    full_name: "Synthetic Person",
    active: true,
    status: "active",
    invited_at: "2026-12-08T01:00:00Z",
    mfa_required: false,
    mfa_verified_at: null,
    deactivated_at: null,
    roles: [],
    access_summary: {
      owner: false,
      sentences: ["Can view the Ambros site."],
      can_edit: [],
      can_view: [],
      hidden_areas: [],
      mfa_required: false,
    },
    created_at: "2026-12-08T01:00:00Z",
    updated_at: "2026-12-08T01:00:00Z",
    ...overrides,
  };
}

const READ_ONLY = fixtureAssignment("read-only", { id: 10 });
const OWNER = fixtureAssignment("owner", { id: 11 });

function listWith(staff: StaffUser[]): StaffUsersListResponse {
  return {
    staff_users: staff,
    roles: [
      {
        id: OWNER.role_id,
        slug: "owner",
        name: "Owner",
        description: null,
        built_in: true,
        is_owner: true,
        permissions: {},
      },
      {
        id: READ_ONLY.role_id,
        slug: "read-only",
        name: "Read-only",
        description: null,
        built_in: true,
        is_owner: false,
        permissions: { "ambros.brands": "view" },
      },
    ],
    catalog: { areas: [], permissions: [] },
    active_owner_count: 2,
    branches: [],
    pickup_stores: [],
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("StaffManagementView", () => {
  it("never applies a late response for one person to another person's open draft", async () => {
    const a = person({ id: 21, full_name: "Person A", status: "invited", roles: [READ_ONLY] });
    const b = person({
      id: 22,
      full_name: "Person B",
      clerk_user_id: "user_b",
      roles: [READ_ONLY],
    });
    let finishResend: (value: { staff_user: StaffUser }) => void = () => {};
    const api = {
      listStaffUsers: vi.fn().mockResolvedValue(listWith([a, b])),
      resendInvite: vi.fn(
        () =>
          new Promise<{ staff_user: StaffUser }>((resolve) => {
            finishResend = resolve;
          }),
      ),
      updateStaffUser: vi.fn().mockResolvedValue({ staff_user: b }),
    } as unknown as AdminApiClient;

    render(<StaffManagementView api={api} currentStaffUserId={1} />);
    fireEvent.click(await screen.findByRole("button", { name: "Open Person A" }));
    fireEvent.click(screen.getByRole("button", { name: /Resend invite/ }));

    fireEvent.click(screen.getByRole("button", { name: "Close person" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Person B" }));
    await act(async () => {
      finishResend({ staff_user: { ...a, roles: [OWNER] } });
    });

    const dialog = screen.getByRole("dialog", { name: "Person: Person B" });
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Save roles" })).toBeTruthy();
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save roles" }));
    await waitFor(() => {
      expect(api.updateStaffUser).toHaveBeenCalled();
    });
    expect(api.updateStaffUser).toHaveBeenCalledWith(22, {
      role_assignments: [{ role_id: READ_ONLY.role_id, branch_id: null, pickup_store_id: null }],
    });
  });

  it("reactivates with the roles the Owner confirmed, and says a deactivated person has no access now", async () => {
    const c = person({
      id: 23,
      full_name: "Person C",
      clerk_user_id: "user_c",
      active: false,
      status: "deactivated",
      deactivated_at: "2026-12-09T01:00:00Z",
      roles: [READ_ONLY],
    });
    const api = {
      listStaffUsers: vi.fn().mockResolvedValue(listWith([c])),
      reactivateStaffUser: vi.fn().mockResolvedValue({
        staff_user: { ...c, active: true, status: "active", deactivated_at: null },
      }),
    } as unknown as AdminApiClient;

    render(<StaffManagementView api={api} currentStaffUserId={1} />);
    fireEvent.click(await screen.findByRole("button", { name: "Open Person C" }));
    expect(screen.getByTestId("deactivated-no-access").textContent).toContain("Nothing right now");
    expect(screen.getByText("If you reactivate them, they could")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Reactivate$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm reactivation" }));
    await waitFor(() => {
      expect(api.reactivateStaffUser).toHaveBeenCalledWith(23, [
        { role_id: READ_ONLY.role_id, branch_id: null, pickup_store_id: null },
      ]);
    });
  });

  describe("Require two-step sign-in switch", () => {
    const SECURITY_OFF: StaffSecuritySettings = {
      require_staff_mfa: false,
      updated_at: null,
      updated_by: null,
      sensitive_permissions: [
        { key: "careers.applications", label: "Applicants", noun: "applicants and résumés" },
        { key: "admin.audit_logs", label: "Audit log", noun: "the audit log" },
      ],
    };
    const SECURITY_ON: StaffSecuritySettings = {
      ...SECURITY_OFF,
      require_staff_mfa: true,
      updated_at: "2026-12-10T02:00:00Z",
      updated_by: { id: 1, full_name: "Synthetic Owner" },
    };
    const hr = person({ id: 31, full_name: "Synthetic HR", clerk_user_id: "user_hr" });

    function apiWith(security: StaffSecuritySettings, mfaRequired: boolean) {
      return {
        listStaffUsers: vi.fn().mockResolvedValue({
          ...listWith([{ ...hr, mfa_required: mfaRequired }]),
          staff_security: security,
        }),
        updateStaffSecuritySettings: vi.fn(),
      };
    }

    it("is off by default, lists what the catalog marks sensitive, and hides the two-step badge", async () => {
      const api = apiWith(SECURITY_OFF, false);
      render(<StaffManagementView api={api as unknown as AdminApiClient} currentStaffUserId={1} />);

      const toggle = await screen.findByRole("switch", { name: "Require two-step sign-in" });
      expect(toggle.getAttribute("aria-checked")).toBe("false");
      expect(screen.getByTestId("staff-security-panel").textContent).toContain(
        "(applicants and résumés and the audit log) must use an authenticator app.",
      );
      expect(screen.getByTestId("staff-security-last-change").textContent).toBe(
        "Off. Nobody has changed it yet.",
      );
      const row = screen.getByRole("button", { name: "Open Synthetic HR" });
      expect(within(row).queryByText("Two-step sign-in")).toBeNull();
    });

    it("asks before turning it on, and cancelling saves nothing", async () => {
      const api = apiWith(SECURITY_OFF, false);
      api.updateStaffSecuritySettings.mockResolvedValue({ staff_security_settings: SECURITY_ON });
      api.listStaffUsers
        .mockResolvedValueOnce({ ...listWith([hr]), staff_security: SECURITY_OFF })
        .mockResolvedValue({
          ...listWith([{ ...hr, mfa_required: true }]),
          staff_security: SECURITY_ON,
        });
      render(<StaffManagementView api={api as unknown as AdminApiClient} currentStaffUserId={1} />);

      fireEvent.click(await screen.findByRole("switch", { name: "Require two-step sign-in" }));
      const confirm = screen.getByRole("alertdialog", { name: "Turn on two-step sign-in?" });
      expect(confirm.textContent).toContain("will be asked to set one up");
      fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
      expect(api.updateStaffSecuritySettings).not.toHaveBeenCalled();
      expect(screen.queryByRole("alertdialog")).toBeNull();

      fireEvent.click(screen.getByRole("switch", { name: "Require two-step sign-in" }));
      fireEvent.click(screen.getByRole("button", { name: "Turn on two-step sign-in" }));
      await waitFor(() => {
        expect(api.updateStaffSecuritySettings).toHaveBeenCalledWith({ require_staff_mfa: true });
      });
      await waitFor(() => {
        expect(
          screen
            .getByRole("switch", { name: "Require two-step sign-in" })
            .getAttribute("aria-checked"),
        ).toBe("true");
      });
      expect(screen.getByTestId("staff-security-last-change").textContent).toContain(
        "Turned on by Synthetic Owner",
      );
      const row = await screen.findByRole("button", { name: "Open Synthetic HR" });
      await waitFor(() => {
        expect(within(row).getByText("Two-step sign-in")).toBeTruthy();
      });
    });

    it("turns it off without asking", async () => {
      const api = apiWith(SECURITY_ON, true);
      api.updateStaffSecuritySettings.mockResolvedValue({
        staff_security_settings: { ...SECURITY_ON, require_staff_mfa: false },
      });
      render(<StaffManagementView api={api as unknown as AdminApiClient} currentStaffUserId={1} />);

      fireEvent.click(await screen.findByRole("switch", { name: "Require two-step sign-in" }));
      expect(screen.queryByRole("alertdialog")).toBeNull();
      await waitFor(() => {
        expect(api.updateStaffSecuritySettings).toHaveBeenCalledWith({ require_staff_mfa: false });
      });
    });

    it("is not shown when the staff list carries no switch (it is Owner-only in the API)", async () => {
      const api = { listStaffUsers: vi.fn().mockResolvedValue(listWith([hr])) };
      render(<StaffManagementView api={api as unknown as AdminApiClient} currentStaffUserId={1} />);
      await screen.findByRole("button", { name: "Open Synthetic HR" });
      expect(screen.queryByRole("switch", { name: "Require two-step sign-in" })).toBeNull();
    });
  });
});
