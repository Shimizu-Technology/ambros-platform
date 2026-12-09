import type {
  AdminMeResponse,
  AssignmentScopeKind,
  CatalogPermission,
  PermissionKey,
  PermissionLevel,
  PermissionScopeSet,
} from "../types/admin";

/**
 * Screen-level checks read `/admin/me` permissions only, never role names (spec §3a). The API
 * still checks every request; these only decide what to show.
 */
function scopeFor(
  me: Pick<AdminMeResponse, "permissions"> | null | undefined,
  key: PermissionKey,
  level: PermissionLevel,
): PermissionScopeSet | null {
  return me?.permissions?.[key]?.[level] ?? null;
}

/** Some single assignment grants the key at this level for at least one target. */
export function canAny(
  me: Pick<AdminMeResponse, "permissions"> | null | undefined,
  key: PermissionKey,
  level: PermissionLevel,
): boolean {
  const scope = scopeFor(me, key, level);
  return Boolean(
    scope && (scope.all || scope.branch_ids.length > 0 || scope.pickup_store_ids.length > 0),
  );
}

/** An all-scope assignment grants the key at this level (every branch, store, or global record). */
export function canEverywhere(
  me: Pick<AdminMeResponse, "permissions"> | null | undefined,
  key: PermissionKey,
  level: PermissionLevel,
): boolean {
  return scopeFor(me, key, level)?.all === true;
}

/** Branch-scoped check for one record (`branchId` null means a record with no branch). */
export function canForBranch(
  me: Pick<AdminMeResponse, "permissions"> | null | undefined,
  key: PermissionKey,
  level: PermissionLevel,
  branchId: number | null,
): boolean {
  const scope = scopeFor(me, key, level);
  if (!scope) return false;
  if (scope.all) return true;
  return branchId !== null && scope.branch_ids.includes(branchId);
}

/** "Island manager · Saipan": a role name (data from the API) plus its scope. */
export function assignmentLabel(assignment: {
  role_name: string;
  branch_name?: string | null;
  pickup_store_name?: string | null;
}): string {
  if (assignment.branch_name) return `${assignment.role_name} · ${assignment.branch_name}`;
  if (assignment.pickup_store_name) {
    return `${assignment.role_name} · ${assignment.pickup_store_name}`;
  }
  return assignment.role_name;
}

/**
 * Which of a role's permissions an assignment scope would drop (the fail-closed matrix):
 * a branch scope keeps only branch permissions, a store scope only store permissions.
 */
export function permissionsDroppedByScope(
  rolePermissions: Record<PermissionKey, PermissionLevel>,
  catalog: CatalogPermission[],
  scope: AssignmentScopeKind,
): CatalogPermission[] {
  if (scope === "all") return [];
  return Object.keys(rolePermissions)
    .map((key) => catalog.find((permission) => permission.key === key))
    .filter((permission): permission is CatalogPermission => Boolean(permission))
    .filter((permission) => permission.scope !== scope);
}
