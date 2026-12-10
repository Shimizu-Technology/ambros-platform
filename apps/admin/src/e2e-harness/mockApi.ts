import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AccessSummary,
  AdminLegalSettings,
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

// The seeded legal text, exactly as api/app/models/site_setting.rb stores it, so the Playwright
// checks can prove it opens and saves back unchanged.
const SEED_LEGAL: AdminLegalSettings = {
  id: 1,
  age_gate_copy_version: 1,
  age_gate_last_asked_at: null,
  responsible_drinking_notice: "21+ · Enjoy responsibly",
  terms_markdown: `# Terms of Use

These unified Terms of Use govern access to the Ambros Inc. corporate web experience and the Current Guam consumer platform.

## Responsible Beverage Marketing (21+)

Beverage alcohol content is intended strictly for adults aged 21 and older in Guam, Saipan, Palau and American Samoa. Ambros Inc. follows the DISCUS Digital Code, the Beer Institute Advertising & Marketing Code, and International Alliance for Responsible Drinking (IARD) digital guiding principles.

## Tobacco Corporate Information

Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6). Corporate manufacturer listings are informational only and never eligible for consumer promotions or rewards.`,
  privacy_markdown: `# Privacy Policy

Ambros Inc. collects only the information needed to respond to wholesale inquiries, review job applications, and operate authorized 21+ consumer programs.

## Age Verification Cookies

The Ambros Inc. site has no age verification and sets no age cookie. Current Guam stores its age verification status in a host-only cookie (\`cg_age\`) without retaining your date of birth.`,
  applicant_privacy_notice:
    "Information submitted through Ambros Inc. employment applications is encrypted at rest, accessible only to authorized Human Resources staff, and retained in accordance with applicable employment recordkeeping requirements.",
  updated_by_staff_user_id: 1,
  created_at: "2026-12-08T00:00:00Z",
  updated_at: "2026-12-08T00:00:00Z",
};

// Saved legal settings and every PATCH body, kept in sessionStorage so a page reload reads back
// what was saved (the "save, reload, identical" check) and the spec can read the exact payloads.
export const LEGAL_STORE_KEY = "harness.legal";
export const LEGAL_PATCHES_KEY = "harness.legalPatches";

function readLegal(): AdminLegalSettings {
  const raw = window.sessionStorage.getItem(LEGAL_STORE_KEY);
  return raw ? (JSON.parse(raw) as AdminLegalSettings) : SEED_LEGAL;
}

/** In-memory admin API: just enough for the shell, Staff, Roles and Legal pages screens. */
export function createHarnessApi(): AdminApiClient {
  const me: AdminMeResponse = {
    staff_user: STAFF[0]!,
    mfa_required: false,
    mfa_verified: true,
    is_owner: true,
    permitted_sections: ["dashboard", "staff", "roles", "site_settings"],
    permissions: {
      "admin.site_settings": {
        view: { all: true, branch_ids: [], pickup_store_ids: [] },
        manage: { all: true, branch_ids: [], pickup_store_ids: [] },
      },
    },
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
    getSiteSettings: async () => ({ site_settings: readLegal() }),
    updateSiteSettings: async (payload) => {
      const patches = JSON.parse(window.sessionStorage.getItem(LEGAL_PATCHES_KEY) ?? "[]");
      window.sessionStorage.setItem(LEGAL_PATCHES_KEY, JSON.stringify([...patches, payload]));
      const current = readLegal();
      const next: AdminLegalSettings = {
        ...current,
        ...payload,
        ...(payload.age_gate_copy_version !== undefined &&
        payload.age_gate_copy_version !== current.age_gate_copy_version
          ? { age_gate_last_asked_at: "2026-12-10T05:00:00Z" }
          : {}),
      };
      window.sessionStorage.setItem(LEGAL_STORE_KEY, JSON.stringify(next));
      return { site_settings: next };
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
