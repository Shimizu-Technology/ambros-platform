import type {
  AssignmentScopeKind,
  PermissionMap,
  PermissionScopeSet,
  RoleAssignment,
} from "../types/admin";

/** Synthetic built-in roles as the API serializes them (ids are fixture values). */
const ROLES = {
  owner: { role_id: 1, role_name: "Owner", is_owner: true },
  "ambros-site-editor": { role_id: 2, role_name: "Ambros site editor", is_owner: false },
  "current-guam-marketing": { role_id: 3, role_name: "Current Guam marketing", is_owner: false },
  hr: { role_id: 4, role_name: "HR", is_owner: false },
  "island-manager": { role_id: 5, role_name: "Island manager", is_owner: false },
  "inquiries-desk": { role_id: 6, role_name: "Inquiries desk", is_owner: false },
  "pickup-staff": { role_id: 7, role_name: "Pickup staff", is_owner: false },
  "read-only": { role_id: 8, role_name: "Read-only", is_owner: false },
} as const;

export type FixtureRoleSlug = keyof typeof ROLES;

export function fixtureAssignment(
  slug: FixtureRoleSlug,
  extra: Partial<RoleAssignment> & { id?: number } = {},
): RoleAssignment {
  const branchId = extra.branch_id ?? null;
  const storeId = extra.pickup_store_id ?? null;
  const scope: AssignmentScopeKind = branchId ? "branch" : storeId ? "store" : "all";
  return {
    ...ROLES[slug],
    role_slug: slug,
    scope,
    branch_id: branchId,
    pickup_store_id: storeId,
    ...extra,
  };
}

export const ALL_PERMISSION_KEYS = [
  "ambros.brands",
  "ambros.history",
  "ambros.leadership",
  "ambros.community",
  "ambros.events",
  "ambros.homepage",
  "ambros.announcements",
  "ambros.contact_desks",
  "ambros.branches",
  "media.assets",
  "media.rights",
  "current.events",
  "current.promotions",
  "current.rewards_catalog",
  "current.qr_batches",
  "current.redemptions",
  "current.members",
  "current.member_points",
  "current.member_accounts",
  "careers.jobs",
  "careers.templates",
  "careers.applications",
  "inquiries",
  "pickup.fulfill",
  "admin.site_settings",
  "admin.audit_logs",
] as const;

const EVERYWHERE: PermissionScopeSet = { all: true, branch_ids: [], pickup_store_ids: [] };

export function branchScope(...branchIds: number[]): PermissionScopeSet {
  return { all: false, branch_ids: branchIds, pickup_store_ids: [] };
}

/** { key: { view, manage } } with the same scope for both levels. */
export function permissionMap(
  entries: Partial<Record<(typeof ALL_PERMISSION_KEYS)[number], PermissionScopeSet>>,
): PermissionMap {
  return Object.fromEntries(
    Object.entries(entries).map(([key, scope]) => [key, { view: scope!, manage: scope! }]),
  );
}

/** What /admin/me returns for an Owner: everything, everywhere. */
export const OWNER_PERMISSIONS: PermissionMap = permissionMap(
  Object.fromEntries(ALL_PERMISSION_KEYS.map((key) => [key, EVERYWHERE])),
);

export { EVERYWHERE };
