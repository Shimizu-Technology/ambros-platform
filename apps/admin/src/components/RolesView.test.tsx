// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { RolesView } from "./RolesView";
import type { AdminApiClient } from "../lib/api";
import type { AdminStaffRole, StaffRolesResponse } from "../types/admin";

const CATALOG: StaffRolesResponse["catalog"] = {
  areas: [
    { slug: "ambros", label: "Ambros site" },
    { slug: "current", label: "Current Guam" },
    { slug: "pickup", label: "Rewards pickup" },
    { slug: "admin", label: "Admin" },
  ],
  permissions: [
    {
      key: "ambros.brands",
      area: "ambros",
      label: "Brands and brand categories",
      scope: "global",
      levels: ["view", "manage"],
      sensitive: false,
    },
    {
      key: "current.events",
      area: "current",
      label: "Current Guam events",
      scope: "global",
      levels: ["view", "manage"],
      sensitive: false,
    },
    {
      key: "current.rewards_catalog",
      area: "current",
      label: "Rewards shop items",
      scope: "global",
      levels: ["view", "manage"],
      sensitive: false,
    },
    {
      key: "pickup.fulfill",
      area: "pickup",
      label: "Look up and fulfill pickups",
      scope: "store",
      levels: ["manage"],
      sensitive: false,
    },
    {
      key: "admin.audit_logs",
      area: "admin",
      label: "Audit log",
      scope: "global",
      levels: ["view"],
      sensitive: true,
    },
  ],
};

function role(overrides: Partial<AdminStaffRole>): AdminStaffRole {
  return {
    id: 1,
    slug: "owner",
    name: "Owner",
    description: null,
    built_in: true,
    is_owner: false,
    permissions: {},
    default_permissions: null,
    holders: [],
    ...overrides,
  };
}

const OWNER = role({ id: 1, slug: "owner", name: "Owner", is_owner: true });
const CG = role({
  id: 3,
  slug: "current-guam-marketing",
  name: "Current Guam marketing",
  permissions: { "current.events": "manage", "current.rewards_catalog": "manage" },
  default_permissions: { "current.events": "manage", "current.rewards_catalog": "manage" },
  holders: [
    {
      assignment_id: 9,
      staff_user_id: 4,
      full_name: "Synthetic Marketer",
      active: true,
      scope: "all",
      branch_id: null,
      branch_name: null,
      pickup_store_id: null,
      pickup_store_name: null,
    },
  ],
});
const CUSTOM = role({
  id: 12,
  slug: "custom-12",
  name: "CG events team",
  built_in: false,
  permissions: { "current.events": "manage" },
});

function mockApi({ mfaOn = true }: { mfaOn?: boolean } = {}): AdminApiClient {
  return {
    listStaffRoles: vi.fn().mockResolvedValue({
      staff_roles: [OWNER, CG, CUSTOM],
      catalog: CATALOG,
      staff_security: { require_staff_mfa: mfaOn },
      branches: [{ id: 2, slug: "saipan", name: "Saipan Branch" }],
      pickup_stores: [{ id: 1, slug: "store", name: "Tamuning Store" }],
    }),
    createStaffRole: vi.fn().mockResolvedValue({ staff_role: CUSTOM }),
    updateStaffRole: vi.fn().mockResolvedValue({ staff_role: CG }),
    resetStaffRole: vi.fn().mockResolvedValue({ staff_role: CG }),
    deleteStaffRole: vi.fn().mockResolvedValue({ deleted: true, id: 12 }),
    previewStaffRole: vi.fn().mockResolvedValue({
      preview: {
        read_only: true,
        role: { id: 3, slug: "current-guam-marketing", name: "Current Guam marketing" },
        scope: { kind: "branch", branch_id: 2, pickup_store_id: null },
        permitted_sections: ["dashboard"],
        permissions: {},
        mfa_required: false,
        access_summary: {
          owner: false,
          sentences: ["Has no access yet.", "Can't see the Ambros site or staff and roles."],
          can_edit: [],
          can_view: [],
          hidden_areas: [],
          mfa_required: false,
        },
        dropped_by_scope: ["current.events", "current.rewards_catalog"],
      },
    }),
  } as unknown as AdminApiClient;
}

describe("RolesView", () => {
  afterEach(() => cleanup());

  it("shows the checklist by area with only the allowed levels, and who holds the role", async () => {
    const api = mockApi();
    render(<RolesView api={api} activeOwnerCount={2} />);

    const checklist = await screen.findByTestId("role-checklist");
    expect(within(checklist).getByText("Ambros site")).toBeTruthy();
    expect(within(checklist).getByText("Current Guam")).toBeTruthy();

    const pickup = within(checklist).getByRole("radiogroup", {
      name: "Look up and fulfill pickups",
    });
    expect(
      within(pickup)
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["None", "Manage"]);
    const audit = within(checklist).getByRole("radiogroup", { name: "Audit log" });
    expect(
      within(audit)
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["None", "View"]);
    expect(within(checklist).getByText("Needs two-step sign-in")).toBeTruthy();

    expect(screen.getByTestId("role-holders").textContent).toContain(
      "Synthetic Marketer · Everything",
    );
    expect(screen.queryByTestId("owner-count-warning")).toBeNull();
  });

  it("only says sensitive permissions need two-step sign-in while the Owner switch is on", async () => {
    render(<RolesView api={mockApi({ mfaOn: false })} activeOwnerCount={2} />);
    const checklist = await screen.findByTestId("role-checklist");
    expect(within(checklist).queryByText("Needs two-step sign-in")).toBeNull();
    expect(within(checklist).getByText("Sensitive")).toBeTruthy();
  });

  it("saves a role without the rewards shop, copies it and resets a built-in to default", async () => {
    const api = mockApi();
    render(<RolesView api={api} />);
    await screen.findByTestId("role-checklist");

    fireEvent.click(screen.getByRole("radio", { name: "Rewards shop items: No access" }));
    fireEvent.click(screen.getByRole("radio", { name: "Brands and brand categories: View" }));
    fireEvent.click(screen.getByRole("button", { name: /Save role/i }));
    await waitFor(() => {
      expect(api.updateStaffRole).toHaveBeenCalledWith(3, {
        name: "Current Guam marketing",
        description: null,
        permissions: { "current.events": "manage", "ambros.brands": "view" },
      });
    });

    fireEvent.click(screen.getByRole("button", { name: /^Copy$/ }));
    await waitFor(() => {
      expect(api.createStaffRole).toHaveBeenCalledWith({ copy_from_role_id: 3 });
    });

    fireEvent.click(screen.getByRole("tab", { name: /Current Guam marketing/ }));
    fireEvent.click(screen.getByRole("button", { name: /Reset to default/i }));
    await waitFor(() => {
      expect(api.resetStaffRole).toHaveBeenCalledWith(3);
    });
  });

  it("keeps Owner fixed, blocks deleting an in-use role, and deletes an unused custom role after confirming", async () => {
    const api = mockApi();
    render(<RolesView api={api} activeOwnerCount={1} />);
    await screen.findByTestId("role-checklist");
    expect(screen.getByTestId("owner-count-warning")).toBeTruthy();

    // Built-ins can't be deleted at all.
    expect(screen.queryByRole("button", { name: /^Delete$/ })).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /Owner/ }));
    expect(screen.queryByTestId("role-checklist")).toBeNull();
    expect(screen.getByText(/Owner holds everything and is fixed/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Save role/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Reset to default/i })).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /CG events team/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Delete$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm delete/i }));
    await waitFor(() => {
      expect(api.deleteStaffRole).toHaveBeenCalledWith(12);
    });
  });

  it("previews a role at a sample scope in a read-only view with a persistent banner", async () => {
    const api = mockApi();
    render(<RolesView api={api} />);
    await screen.findByTestId("role-checklist");

    fireEvent.click(screen.getByRole("radio", { name: "One branch" }));
    expect(screen.getByText(/At this scope the role loses/).textContent).toContain(
      "Current Guam events",
    );
    fireEvent.click(screen.getByRole("button", { name: /^Preview$/ }));
    await waitFor(() => {
      expect(api.previewStaffRole).toHaveBeenCalledWith(3, { branch_id: 2, pickup_store_id: null });
    });
    const dialog = await screen.findByRole("dialog", { name: "Preview: Current Guam marketing" });
    expect(within(dialog).getByTestId("preview-banner").textContent).toContain("Read-only");
    expect(within(dialog).getByText("Has no access yet.")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: /Save/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close preview" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("moves focus into the preview, closes it with Escape and returns focus to Preview", async () => {
    const api = mockApi();
    render(<RolesView api={api} />);
    await screen.findByTestId("role-checklist");

    const trigger = screen.getByRole("button", { name: /^Preview$/ });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Preview: Current Guam marketing" });
    expect(document.activeElement).toBe(
      within(dialog).getByRole("button", { name: "Close preview" }),
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("resets the preview scope for Owner and disables scopes with nothing to pick", async () => {
    const api = mockApi();
    (api.listStaffRoles as ReturnType<typeof vi.fn>).mockResolvedValue({
      staff_roles: [OWNER, CG, CUSTOM],
      catalog: CATALOG,
      branches: [{ id: 2, slug: "saipan", name: "Saipan Branch" }],
      pickup_stores: [],
    });
    render(<RolesView api={api} />);
    await screen.findByTestId("role-checklist");

    expect((screen.getByRole("radio", { name: "One store" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole("radio", { name: "One branch" }));
    fireEvent.click(screen.getByRole("tab", { name: /Owner/ }));
    expect(screen.getByRole("radio", { name: "Everything" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: /^Preview$/ }));
    await waitFor(() => {
      expect(api.previewStaffRole).toHaveBeenCalledWith(1, {
        branch_id: null,
        pickup_store_id: null,
      });
    });
  });

  it("keeps the editor and offers a retry when the refresh after a save fails", async () => {
    const api = mockApi();
    render(<RolesView api={api} />);
    await screen.findByTestId("role-checklist");
    (api.listStaffRoles as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("offline"));

    fireEvent.click(screen.getByRole("button", { name: /Save role/i }));
    const retry = await screen.findByRole("button", { name: "Refresh roles" });
    expect(screen.getByTestId("role-checklist")).toBeTruthy();

    fireEvent.click(retry);
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Refresh roles" })).toBeNull();
    });
    expect(api.updateStaffRole).toHaveBeenCalledTimes(1);
  });
});
