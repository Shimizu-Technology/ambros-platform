// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { StaffSecuritySettings, StaffUser, StaffUsersListResponse } from "../types/admin";
import { StaffManagementView } from "./StaffManagementView";
import { fixtureAssignment } from "../test/roleFixtures";
import { undersizedTargets } from "../test/touchTargets";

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
  describe("dialogs, plain words and touch targets", () => {
    const d = person({
      id: 41,
      full_name: "Person D",
      clerk_user_id: "user_d",
      roles: [READ_ONLY],
    });

    function staffApi(extra: Record<string, unknown> = {}) {
      return {
        listStaffUsers: vi.fn().mockResolvedValue({
          ...listWith([d]),
          branches: [{ id: 2, slug: "saipan", name: "Saipan Branch" }],
          staff_security: {
            require_staff_mfa: false,
            updated_at: null,
            updated_by: null,
            sensitive_permissions: [],
          },
        }),
        createStaffUser: vi.fn(),
        deactivateStaffUser: vi.fn(),
        ...extra,
      } as unknown as AdminApiClient;
    }

    it("closes the Person dialog with Escape and returns focus to the row that opened it", async () => {
      render(<StaffManagementView api={staffApi()} currentStaffUserId={1} />);
      const row = await screen.findByRole("button", { name: "Open Person D" });
      row.focus();
      fireEvent.click(row);
      const dialog = screen.getByRole("dialog", { name: "Person: Person D" });
      expect(dialog.contains(document.activeElement)).toBe(true);

      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(row);
    });

    it("puts focus on Close person when the Person dialog opens", async () => {
      render(<StaffManagementView api={staffApi()} currentStaffUserId={1} />);
      fireEvent.click(await screen.findByRole("button", { name: "Open Person D" }));
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close person" }));
    });

    it("hides the island and pickup store choices for an Owner role, with a note", async () => {
      const owner = person({
        id: 42,
        full_name: "Person O",
        clerk_user_id: "user_o",
        roles: [OWNER],
      });
      const api = {
        listStaffUsers: vi.fn().mockResolvedValue({
          ...listWith([owner]),
          branches: [{ id: 2, slug: "saipan", name: "Saipan Branch" }],
        }),
      } as unknown as AdminApiClient;
      render(<StaffManagementView api={api} currentStaffUserId={1} />);
      fireEvent.click(await screen.findByRole("button", { name: "Open Person O" }));
      const dialog = screen.getByRole("dialog", { name: "Person: Person O" });
      const where = within(dialog).getByRole("radiogroup", { name: "Where can they work?" });
      expect(
        within(where)
          .getAllByRole("radio")
          .map((radio) => radio.textContent),
      ).toEqual(["Everywhere"]);
      expect(within(dialog).getByText("Owner always works everywhere.")).toBeTruthy();
      expect(within(dialog).queryByTestId("segment-reasons")).toBeNull();
    });

    it("closes only the deactivate confirm on Escape, leaving the Person dialog open", async () => {
      const api = staffApi();
      render(<StaffManagementView api={api} currentStaffUserId={1} />);
      fireEvent.click(await screen.findByRole("button", { name: "Open Person D" }));
      const deactivate = screen.getByRole("button", { name: "Deactivate" });
      deactivate.focus();
      fireEvent.click(deactivate);
      const confirm = screen.getByRole("alertdialog", { name: "Deactivate Person D?" });
      expect(confirm.textContent).toContain("loses access right away");

      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(screen.getByRole("dialog", { name: "Person: Person D" })).toBeTruthy();
      expect(document.activeElement).toBe(deactivate);
      expect(api.deactivateStaffUser).not.toHaveBeenCalled();
    });

    it("closes the Invite dialog with Escape and returns focus to Invite staff", async () => {
      render(<StaffManagementView api={staffApi()} currentStaffUserId={1} />);
      await screen.findByRole("button", { name: "Open Person D" });
      const invite = screen.getByRole("button", { name: "Invite staff" });
      invite.focus();
      fireEvent.click(invite);
      expect(screen.getByRole("dialog", { name: "Invite a staff member" })).toBeTruthy();

      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(invite);
    });

    it("asks where they can work in plain words and says why a choice is unavailable", async () => {
      render(<StaffManagementView api={staffApi()} currentStaffUserId={1} />);
      await screen.findByRole("button", { name: "Open Person D" });
      fireEvent.click(screen.getByRole("button", { name: "Invite staff" }));
      const dialog = screen.getByRole("dialog", { name: "Invite a staff member" });
      const where = within(dialog).getByRole("radiogroup", { name: "Where can they work?" });
      expect(
        within(where)
          .getAllByRole("radio")
          .map((radio) => radio.textContent),
      ).toEqual(["Everywhere", "One island", "One pickup store"]);
      expect(
        (within(where).getByRole("radio", { name: "One pickup store" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
      expect(within(dialog).getByTestId("segment-reasons").textContent).toBe(
        "One pickup store: No pickup stores set up yet.",
      );

      fireEvent.click(within(where).getByRole("radio", { name: "One island" }));
      expect((within(dialog).getByLabelText("Island") as HTMLSelectElement).value).toBe("2");
    });

    it.each([
      [
        "the API's mapped answer",
        new AdminApiError({
          status: 422,
          error: "validation_failed",
          code: "invite_email_invalid",
          message: "That email address doesn't look right. Check it for typos.",
        }),
      ],
      [
        "Clerk's raw 422 is invalid",
        new AdminApiError({
          status: 502,
          error: "upstream_error",
          code: "clerk_invitation_failed",
          message: "Clerk invitation API rejected request (HTTP 422: is invalid).",
        }),
      ],
    ])("turns a mistyped invite email (%s) into a plain sentence", async (_label, failure) => {
      const api = staffApi({ createStaffUser: vi.fn().mockRejectedValue(failure) });
      render(<StaffManagementView api={api} currentStaffUserId={1} />);
      await screen.findByRole("button", { name: "Open Person D" });
      fireEvent.click(screen.getByRole("button", { name: "Invite staff" }));
      const dialog = screen.getByRole("dialog", { name: "Invite a staff member" });
      fireEvent.change(within(dialog).getByLabelText("Full name"), {
        target: { value: "Synthetic Typo" },
      });
      fireEvent.change(within(dialog).getByLabelText("Work email"), {
        target: { value: "typo@exmaple.test" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "Send invite" }));

      await waitFor(() => {
        expect(
          within(dialog).getByText("That email address doesn't look right. Check it for typos."),
        ).toBeTruthy();
      });
      const email = within(dialog).getByLabelText("Work email");
      expect(email.getAttribute("aria-invalid")).toBe("true");
      expect(dialog.textContent).not.toMatch(/Clerk|HTTP|422|502|status/);
    });

    it("keeps every Staff target at 44px or more, in the list, the security panel and both dialogs", async () => {
      render(<StaffManagementView api={staffApi()} currentStaffUserId={1} />);
      fireEvent.click(await screen.findByRole("button", { name: "Open Person D" }));
      expect(screen.getByRole("switch", { name: "Require two-step sign-in" })).toBeTruthy();
      expect(undersizedTargets()).toEqual([]);
      fireEvent.click(screen.getByRole("button", { name: "Close person" }));
      fireEvent.click(screen.getByRole("button", { name: "Invite staff" }));
      expect(undersizedTargets()).toEqual([]);
    });
  });
});
