// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { RolesView } from "./RolesView";
import type { AdminApiClient } from "../lib/api";
import type { AdminStaffRole, StaffRolesResponse } from "../types/admin";
import { canClip, undersizedTargets } from "../test/touchTargets";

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
    ).toEqual(["None", "Edit"]);
    const audit = within(checklist).getByRole("radiogroup", { name: "Audit log" });
    expect(
      within(audit)
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["None", "View"]);
    expect(within(checklist).getByText("Needs two-step sign-in")).toBeTruthy();

    expect(screen.getByTestId("role-holders").textContent).toContain(
      "Synthetic Marketer · Everywhere",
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
    expect(screen.getByText(/Owner can do everything and is fixed/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Save role/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Reset to default/i })).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /CG events team/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Delete$/ }));
    const confirm = screen.getByRole("alertdialog", { name: 'Delete the "CG events team" role?' });
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete role" }));
    await waitFor(() => {
      expect(api.deleteStaffRole).toHaveBeenCalledWith(12);
    });
  });

  it("previews a role at a sample scope in a read-only view with a persistent banner", async () => {
    const api = mockApi();
    render(<RolesView api={api} />);
    await screen.findByTestId("role-checklist");

    fireEvent.click(screen.getByRole("radio", { name: "One island" }));
    expect(screen.getByText(/this role can't do/).textContent).toContain("Current Guam events");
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

  it("shortens a long pickup store name in the preview's store list", async () => {
    const api = mockApi();
    const long =
      "Synthetic Village Convenience Store And Gas Station Next To The Long Beach Park Pavilion";
    (api.listStaffRoles as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...(await api.listStaffRoles()),
      pickup_stores: [{ id: 1, slug: "store", name: long }],
    });
    render(<RolesView api={api} />);
    await screen.findByTestId("role-checklist");
    fireEvent.click(screen.getByRole("radio", { name: "One pickup store" }));
    const option = screen
      .getAllByRole("option")
      .find((o) => o.textContent?.startsWith("Synthetic"));
    expect(option?.textContent?.length).toBeLessThanOrEqual(60);
    expect(option?.textContent).toContain("… ");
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

  it("resets the preview scope for Owner and explains scopes with nothing to pick", async () => {
    const api = mockApi();
    (api.listStaffRoles as ReturnType<typeof vi.fn>).mockResolvedValue({
      staff_roles: [OWNER, CG, CUSTOM],
      catalog: CATALOG,
      branches: [{ id: 2, slug: "saipan", name: "Saipan Branch" }],
      pickup_stores: [],
    });
    render(<RolesView api={api} />);
    await screen.findByTestId("role-checklist");

    expect(
      (screen.getByRole("radio", { name: "One pickup store" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    // A disabled option says why in visible text, not a hover title.
    expect(screen.getByTestId("segment-reasons").textContent).toBe(
      "One pickup store: No pickup stores set up yet.",
    );
    fireEvent.click(screen.getByRole("radio", { name: "One island" }));
    fireEvent.click(screen.getByRole("tab", { name: /Owner/ }));
    expect(screen.getByRole("radio", { name: "Everywhere" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    // Owner always works everywhere, so the other choices are hidden with a note instead.
    expect(screen.queryByRole("radio", { name: "One island" })).toBeNull();
    expect(screen.getByText("Owner always works everywhere.")).toBeTruthy();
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
  it("asks before dropping unsaved role edits when switching roles, creating or copying", async () => {
    const api = mockApi();
    render(<RolesView api={api} />);
    await screen.findByTestId("role-checklist");
    expect(screen.queryByTestId("unsaved-note")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Brands and brand categories: Edit" }));
    expect(screen.getByTestId("unsaved-note").textContent).toBe("You have unsaved changes.");

    // Keep editing: still on the same role, edit intact.
    fireEvent.click(screen.getByRole("tab", { name: /CG events team/ }));
    let prompt = screen.getByRole("alertdialog", { name: "Leave without saving?" });
    expect(prompt.textContent).toContain("You changed Current Guam marketing");
    fireEvent.click(within(prompt).getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(
      screen.getByRole("tab", { name: /Current Guam marketing/ }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      screen
        .getByRole("radio", { name: "Brands and brand categories: Edit" })
        .getAttribute("aria-checked"),
    ).toBe("true");

    // New role and Copy ask too, and nothing is created until the Owner agrees.
    fireEvent.click(screen.getByRole("button", { name: "New role" }));
    prompt = screen.getByRole("alertdialog", { name: "Leave without saving?" });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(api.createStaffRole).not.toHaveBeenCalled();

    // Discard: switches and drops the edit.
    fireEvent.click(screen.getByRole("tab", { name: /CG events team/ }));
    prompt = screen.getByRole("alertdialog", { name: "Leave without saving?" });
    fireEvent.click(within(prompt).getByRole("button", { name: "Discard changes" }));
    expect(screen.getByRole("tab", { name: /CG events team/ }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.queryByTestId("unsaved-note")).toBeNull();

    // Switching back with no edits doesn't ask.
    fireEvent.click(screen.getByRole("tab", { name: /Current Guam marketing/ }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(
      screen
        .getByRole("radio", { name: "Brands and brand categories: No access" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("closes the delete confirm with Escape and returns focus to Delete", async () => {
    const api = mockApi();
    render(<RolesView api={api} />);
    await screen.findByTestId("role-checklist");
    fireEvent.click(screen.getByRole("tab", { name: /CG events team/ }));

    const deleteButton = screen.getByRole("button", { name: /^Delete$/ });
    deleteButton.focus();
    fireEvent.click(deleteButton);
    const confirm = screen.getByRole("alertdialog", { name: 'Delete the "CG events team" role?' });
    // Focus starts on Cancel, so Enter never deletes by accident.
    expect(document.activeElement).toBe(within(confirm).getByRole("button", { name: "Cancel" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(document.activeElement).toBe(deleteButton);
    expect(api.deleteStaffRole).not.toHaveBeenCalled();
  });

  it("shows why Delete is unavailable in visible text when people still have the role", async () => {
    const api = mockApi();
    const inUse = { ...CUSTOM, holders: CG.holders };
    (api.listStaffRoles as ReturnType<typeof vi.fn>).mockResolvedValue({
      staff_roles: [OWNER, CG, inUse],
      catalog: CATALOG,
      branches: [],
      pickup_stores: [],
    });
    render(<RolesView api={api} />);
    await screen.findByTestId("role-checklist");
    fireEvent.click(screen.getByRole("tab", { name: /CG events team/ }));
    const deleteButton = screen.getByRole("button", { name: /^Delete$/ }) as HTMLButtonElement;
    expect(deleteButton.disabled).toBe(true);
    expect(deleteButton.getAttribute("title")).toBeNull();
    expect(screen.getByTestId("disabled-reason").textContent).toBe(
      "To delete this role, remove it from everyone who has it first.",
    );
  });

  it("keeps every target at 44px or more, and never clips a level label or wraps New role", async () => {
    const api = mockApi();
    render(<RolesView api={api} activeOwnerCount={1} />);
    const checklist = await screen.findByTestId("role-checklist");

    expect(undersizedTargets()).toEqual([]);

    const newRole = screen.getByRole("button", { name: "New role" });
    expect(canClip(newRole, document.body)).toBe(false);

    const rows = within(checklist).getAllByTestId("permission-row");
    expect(rows).toHaveLength(CATALOG.permissions.length);
    for (const row of rows) {
      for (const segment of within(row).getAllByRole("radio")) {
        expect(["None", "View", "Edit"]).toContain(segment.textContent);
        expect(canClip(segment, row)).toBe(false);
      }
    }

    // The preview dialog's targets too.
    fireEvent.click(screen.getByRole("button", { name: /^Preview$/ }));
    await screen.findByRole("dialog", { name: "Preview: Current Guam marketing" });
    expect(undersizedTargets()).toEqual([]);
  });
});
