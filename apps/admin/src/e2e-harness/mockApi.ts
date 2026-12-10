import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AccessSummary,
  AdminLeadershipProfile,
  AdminMeResponse,
  AdminStaffRole,
  PermissionCatalog,
  PermissionKey,
  PermissionLevel,
  StaffRoleOption,
  StaffUser,
  StaffUsersListResponse,
} from "../types/admin";

// Synthetic fixtures only (public repo): the permission catalog mirrors
// api/app/services/staff_permission_catalog.rb so row labels have their real lengths.
const BOTH: PermissionLevel[] = ["view", "manage"];
const CATALOG: PermissionCatalog = {
  areas: [
    { slug: "ambros", label: "Ambros site" },
    { slug: "media", label: "Shared" },
    { slug: "current", label: "Current Guam" },
    { slug: "careers", label: "Careers and HR" },
    { slug: "inquiries", label: "Inquiries" },
    { slug: "pickup", label: "Rewards pickup" },
    { slug: "admin", label: "Admin" },
  ],
  permissions: (
    [
      ["ambros.brands", "ambros", "Brands and brand categories", "global", BOTH, false],
      ["ambros.history", "ambros", "History timeline", "global", BOTH, false],
      ["ambros.leadership", "ambros", "Leadership profiles", "global", BOTH, false],
      ["ambros.community", "ambros", "Community initiatives", "global", BOTH, false],
      ["ambros.events", "ambros", "Ambros events", "global", BOTH, false],
      [
        "ambros.homepage",
        "ambros",
        "Homepage hero, mosaic, photos and copy",
        "global",
        BOTH,
        false,
      ],
      ["ambros.announcements", "ambros", "Announcements", "branch", BOTH, false],
      ["ambros.contact_desks", "ambros", "Contact desks", "branch", BOTH, false],
      ["ambros.branches", "ambros", "Branch profiles and hours", "branch", BOTH, false],
      ["media.assets", "media", "Media library", "global", BOTH, false],
      [
        "current.events",
        "current",
        "Current Guam events and HåfaPass picks",
        "global",
        BOTH,
        false,
      ],
      ["current.promotions", "current", "Promotions and drops", "global", BOTH, false],
      [
        "current.rewards_catalog",
        "current",
        "Rewards shop items and pickup stores",
        "global",
        BOTH,
        false,
      ],
      ["current.qr_batches", "current", "Rewards QR batches", "global", BOTH, false],
      [
        "current.redemptions",
        "current",
        "Redemption oversight (cancel, no-show)",
        "global",
        BOTH,
        false,
      ],
      ["careers.jobs", "careers", "Job postings", "branch", BOTH, false],
      ["careers.templates", "careers", "Application form templates", "branch", BOTH, false],
      ["careers.applications", "careers", "Applicants and résumé downloads", "branch", BOTH, true],
      ["inquiries", "inquiries", "Customer inquiries", "branch", BOTH, false],
      ["pickup.fulfill", "pickup", "Look up and fulfill pickups", "store", ["manage"], false],
      ["admin.site_settings", "admin", "Legal copy and compliance settings", "global", BOTH, true],
      ["admin.audit_logs", "admin", "Audit log", "global", ["view"], true],
    ] as const
  ).map(([key, area, label, scope, levels, sensitive]) => ({
    key,
    area,
    label,
    scope,
    levels: [...levels],
    sensitive,
  })),
};

const ALL_MANAGE = Object.fromEntries(
  CATALOG.permissions.map((p) => [p.key, p.levels.includes("manage") ? "manage" : "view"]),
) as Record<PermissionKey, PermissionLevel>;

const SUMMARY: AccessSummary = {
  owner: false,
  sentences: ["Can edit Current Guam events and promotions.", "Can't see the Ambros site or HR."],
  can_edit: [],
  can_view: [],
  hidden_areas: [],
  mfa_required: false,
};

function role(
  id: number,
  slug: string,
  name: string,
  permissions: Record<PermissionKey, PermissionLevel>,
  extra: Partial<AdminStaffRole> = {},
): AdminStaffRole {
  return {
    id,
    slug,
    name,
    description: null,
    built_in: true,
    is_owner: false,
    permissions,
    default_permissions: permissions,
    holders: [],
    ...extra,
  };
}

const ROLES: AdminStaffRole[] = [
  role(1, "owner", "Owner", ALL_MANAGE, { is_owner: true }),
  role(2, "ambros-site-editor", "Ambros site editor", {
    "ambros.brands": "manage",
    "ambros.homepage": "manage",
  }),
  role(3, "current-guam-marketing", "Current Guam marketing", {
    "current.events": "manage",
    "current.promotions": "manage",
  }),
  role(4, "hr", "HR", { "careers.applications": "manage", "careers.jobs": "manage" }),
  role(5, "island-manager", "Island manager", { "ambros.branches": "manage", inquiries: "manage" }),
  role(6, "inquiries-desk", "Inquiries desk", { inquiries: "manage" }),
  role(7, "pickup-staff", "Pickup staff", { "pickup.fulfill": "manage" }),
  role(8, "read-only", "Read-only", { "ambros.brands": "view" }),
  role(
    9,
    "custom-9",
    "Weekend events and promotions helpers",
    { "current.events": "view" },
    {
      built_in: false,
    },
  ),
];

const BRANCHES = [
  { id: 1, slug: "guam", name: "Guam Branch", territory_code: "GU", timezone: "Pacific/Guam" },
  {
    id: 2,
    slug: "saipan",
    name: "Saipan Branch",
    territory_code: "MP",
    timezone: "Pacific/Saipan",
  },
];

function person(id: number, fullName: string, email: string, roleId: number): StaffUser {
  const r = ROLES.find((x) => x.id === roleId)!;
  return {
    id,
    clerk_user_id: `user_${id}`,
    email,
    full_name: fullName,
    active: true,
    status: id === 3 ? "invited" : "active",
    invited_at: "2026-12-08T01:00:00Z",
    mfa_required: false,
    mfa_verified_at: null,
    deactivated_at: null,
    is_owner: r.is_owner,
    roles: [
      {
        role_id: r.id,
        role_slug: r.slug,
        role_name: r.name,
        is_owner: r.is_owner,
        scope: "all",
        branch_id: null,
        pickup_store_id: null,
      },
    ],
    access_summary: SUMMARY,
    created_at: "2026-12-08T01:00:00Z",
    updated_at: "2026-12-08T01:00:00Z",
  };
}

const STAFF: StaffUser[] = [
  person(1, "Synthetic Owner", "owner@example.test", 1),
  person(2, "Synthetic Marketer With A Long Name", "marketing.team.lead@example.test", 3),
  person(3, "Synthetic Invitee", "invitee@example.test", 6),
];

const OPTIONS: StaffRoleOption[] = ROLES.map((r) => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  description: r.description,
  built_in: r.built_in,
  is_owner: r.is_owner,
  permissions: r.permissions,
}));

function leader(id: number, name: string, title: string): AdminLeadershipProfile {
  return {
    id,
    slug: `synthetic-leader-${id}`,
    name,
    title,
    generation_label: id === 1 ? "Second generation" : null,
    photo_media_id: null,
    photo: null,
    position: id * 10,
    active: true,
    created_at: "2026-12-08T01:00:00Z",
    updated_at: "2026-12-08T01:00:00Z",
  };
}

const LEADERS: AdminLeadershipProfile[] = [
  leader(1, "Synthetic Leader One", "President"),
  leader(2, "Synthetic Leader With A Rather Long Name", "Vice President, Sales and Marketing"),
  leader(3, "Synthetic Leader Three", "General Manager"),
];

/**
 * Test hooks for e2e/admin-reorder.spec.ts: every reorder request the screen sent, and a way to
 * change the stored order as if another browser tab had (the next stale request then gets 409).
 */
export interface HarnessHooks {
  reorderRequests: { ids: number[]; expectedIds: number[] }[];
  reorderLeadersElsewhere: (ids: number[]) => void;
}

declare global {
  interface Window {
    __ambrosHarness?: HarnessHooks;
  }
}

/** In-memory admin API: just enough for the shell, Staff, Roles and Leadership screens. */
export function createHarnessApi(): AdminApiClient {
  let leaders = [...LEADERS];
  const hooks: HarnessHooks = {
    reorderRequests: [],
    reorderLeadersElsewhere: (ids) => {
      leaders = ids.map((id) => leaders.find((l) => l.id === id)!);
    },
  };
  if (typeof window !== "undefined") window.__ambrosHarness = hooks;

  const me: AdminMeResponse = {
    staff_user: STAFF[0]!,
    mfa_required: false,
    mfa_verified: true,
    is_owner: true,
    permitted_sections: ["dashboard", "staff", "roles", "leadership"],
    active_owner_count: 1,
  };
  const staffList = (): StaffUsersListResponse => ({
    staff_users: STAFF,
    roles: OPTIONS,
    catalog: CATALOG,
    active_owner_count: 1,
    staff_security: {
      require_staff_mfa: false,
      updated_at: null,
      updated_by: null,
      sensitive_permissions: [
        { key: "careers.applications", label: "Applicants", noun: "applicants and résumés" },
        { key: "admin.audit_logs", label: "Audit log", noun: "the audit log" },
      ],
    },
    branches: BRANCHES,
    pickup_stores: [],
  });

  const api: Partial<AdminApiClient> = {
    getMe: async () => me,
    // A real network wait, so a reload after list_changed can't hide behind a microtask.
    listLeadershipProfiles: async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return { leadership_profiles: [...leaders] };
    },
    listMediaAssets: async () => ({ media_assets: [] }),
    // Mirrors the API: the order the screen showed must still be the stored one.
    reorderLeadershipProfiles: async (ids, expectedIds) => {
      hooks.reorderRequests.push({ ids, expectedIds });
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (expectedIds.join() !== leaders.map((l) => l.id).join()) {
        throw new AdminApiError({
          status: 409,
          error: "conflict",
          code: "list_changed",
          message:
            "Someone else changed this list at the same time. We reloaded it, so check the order and try again.",
        });
      }
      leaders = ids.map((id) => leaders.find((l) => l.id === id)!);
      return { leadership_profiles: [...leaders] };
    },
    subscribeMfaRequired: () => () => {},
    listStaffUsers: async () => staffList(),
    listStaffRoles: async () => ({
      staff_roles: ROLES,
      catalog: CATALOG,
      staff_security: { require_staff_mfa: false },
      branches: BRANCHES,
      pickup_stores: [],
    }),
    updateStaffRole: async (id) => ({ staff_role: ROLES.find((r) => r.id === id)! }),
    previewStaffRole: async (id) => ({
      preview: {
        read_only: true,
        role: { id, slug: "x", name: ROLES.find((r) => r.id === id)!.name },
        scope: { kind: "all", branch_id: null, pickup_store_id: null },
        permitted_sections: ["dashboard", "events", "this_week", "promotions"],
        permissions: {},
        mfa_required: false,
        access_summary: SUMMARY,
        dropped_by_scope: [],
      },
    }),
    // Clerk's answer to a mistyped address, as the API relayed it before it mapped the error.
    createStaffUser: async (input) => {
      if (input.email.includes("typo")) {
        throw new AdminApiError({
          status: 502,
          error: "upstream_error",
          code: "clerk_invitation_failed",
          message: "Clerk invitation API rejected request (HTTP 422: is invalid).",
        });
      }
      return { staff_user: STAFF[2]! };
    },
  };
  return api as AdminApiClient;
}
