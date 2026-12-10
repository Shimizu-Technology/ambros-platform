import { AlertTriangle, Plus, Trash2 } from "lucide-react";
import { permissionsDroppedByScope } from "../lib/permissions";
import type {
  AccessSummary,
  AssignmentScopeKind,
  CatalogPermission,
  PickupStoreRef,
  RoleAssignmentInput,
  StaffRoleOption,
} from "../types/admin";

interface ScopeRef {
  id: number;
  name: string;
}

/** Warning only (spec §3a): a POC with one Owner still works. */
export function OwnerCountWarning({ count }: { count: number | undefined }) {
  if (count === undefined || count >= 2) return null;
  return (
    <div
      role="note"
      data-testid="owner-count-warning"
      className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>
        {count === 1
          ? "There is only one active Owner. Add a second Owner so nobody gets locked out of staff and roles."
          : "There is no active Owner right now. Ask a signed-in Owner to restore access."}
      </span>
    </div>
  );
}

/** "Can edit Current Guam events and promotions. Can't see the Ambros site or HR." */
export function AccessSummaryList({ summary }: { summary: AccessSummary | undefined }) {
  if (!summary) return null;
  // The API words the two-step sentence (required, or turned off by the Owner switch).
  const mfaNote =
    summary.mfa_note !== undefined
      ? summary.mfa_note
      : summary.mfa_required
        ? "Needs two-step sign-in for every session."
        : null;
  return (
    <ul className="space-y-1.5 text-sm text-neutral-800" data-testid="access-summary">
      {summary.sentences.map((sentence) => (
        <li key={sentence} className="leading-relaxed">
          {sentence}
        </li>
      ))}
      {mfaNote && (
        <li className="text-xs font-medium text-neutral-600" data-testid="access-summary-mfa">
          {mfaNote}
        </li>
      )}
    </ul>
  );
}

function scopeKindOf(assignment: RoleAssignmentInput): AssignmentScopeKind {
  if (assignment.branch_id) return "branch";
  if (assignment.pickup_store_id) return "store";
  return "all";
}

interface AssignmentsEditorProps {
  idPrefix: string;
  assignments: RoleAssignmentInput[];
  roles: StaffRoleOption[];
  catalog: CatalogPermission[];
  branches: ScopeRef[];
  pickupStores: (ScopeRef | PickupStoreRef)[];
  disabled?: boolean;
  /** A deactivated person may be left with no roles (so an in-use role can be cleared). */
  allowEmpty?: boolean;
  onChange: (next: RoleAssignmentInput[]) => void;
}

/**
 * One row per assignment: a role and one scope (everything, one branch or one store). Owner is
 * everything-only. A scope that drops some of the role's permissions shows a warning.
 */
export function AssignmentsEditor({
  idPrefix,
  assignments,
  roles,
  catalog,
  branches,
  pickupStores,
  disabled = false,
  allowEmpty = false,
  onChange,
}: AssignmentsEditorProps) {
  const defaultRole = roles.find((role) => !role.is_owner) ?? roles[0];

  function update(index: number, patch: Partial<RoleAssignmentInput>) {
    onChange(assignments.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function setScope(index: number, kind: AssignmentScopeKind) {
    if (kind === "branch") {
      update(index, { branch_id: branches[0]?.id ?? null, pickup_store_id: null });
    } else if (kind === "store") {
      update(index, { branch_id: null, pickup_store_id: pickupStores[0]?.id ?? null });
    } else {
      update(index, { branch_id: null, pickup_store_id: null });
    }
  }

  return (
    <div className="space-y-3">
      {assignments.map((assignment, index) => {
        const role = roles.find((r) => r.id === assignment.role_id);
        const kind = scopeKindOf(assignment);
        const dropped = role ? permissionsDroppedByScope(role.permissions, catalog, kind) : [];
        const rowId = `${idPrefix}-${index}`;
        return (
          <div
            key={rowId}
            className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 space-y-3"
            data-testid={`${idPrefix}-row`}
          >
            <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
              <div className="space-y-1">
                <label
                  htmlFor={`${rowId}-role`}
                  className="block text-xs font-semibold uppercase tracking-wider text-neutral-700"
                >
                  Role
                </label>
                <select
                  id={`${rowId}-role`}
                  value={assignment.role_id}
                  disabled={disabled}
                  onChange={(e) => {
                    const next = roles.find((r) => r.id === Number(e.target.value));
                    update(
                      index,
                      next?.is_owner
                        ? {
                            role_id: Number(e.target.value),
                            branch_id: null,
                            pickup_store_id: null,
                          }
                        : { role_id: Number(e.target.value) },
                    );
                  }}
                  className="w-full min-h-11 rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-950 disabled:bg-neutral-100"
                >
                  {roles.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  disabled={disabled || (!allowEmpty && assignments.length <= 1)}
                  onClick={() => onChange(assignments.filter((_, i) => i !== index))}
                  aria-label={`Remove ${role?.name ?? "role"}`}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100 disabled:opacity-40"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <fieldset className="space-y-2" disabled={disabled || role?.is_owner}>
              <legend className="text-xs font-semibold uppercase tracking-wider text-neutral-700">
                Where
              </legend>
              {/* One scrolling row, never wrapping; ≥44px targets. */}
              <div
                role="radiogroup"
                aria-label="Where this role applies"
                data-scroll-row
                className="flex flex-nowrap gap-2 overflow-x-auto pb-1"
              >
                {(
                  [
                    ["all", "Everything"],
                    ["branch", "One branch"],
                    ["store", "One store"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={kind === value}
                    disabled={
                      (value === "branch" && branches.length === 0) ||
                      (value === "store" && pickupStores.length === 0)
                    }
                    onClick={() => setScope(index, value)}
                    className={`inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-lg border px-4 text-sm font-semibold ${
                      kind === value
                        ? "border-neutral-950 bg-neutral-950 text-white"
                        : "border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-100"
                    } disabled:opacity-40`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {kind === "branch" && (
                <select
                  aria-label="Branch"
                  value={assignment.branch_id ?? ""}
                  onChange={(e) => update(index, { branch_id: Number(e.target.value) })}
                  className="w-full min-h-11 rounded-lg border border-neutral-300 bg-white px-3 text-sm"
                >
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
              )}
              {kind === "store" && (
                <select
                  aria-label="Pickup store"
                  value={assignment.pickup_store_id ?? ""}
                  onChange={(e) => update(index, { pickup_store_id: Number(e.target.value) })}
                  className="w-full min-h-11 rounded-lg border border-neutral-300 bg-white px-3 text-sm"
                >
                  {pickupStores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name}
                    </option>
                  ))}
                </select>
              )}
              {role?.is_owner && (
                <p className="text-xs text-neutral-600">Owner always covers everything.</p>
              )}
            </fieldset>

            {dropped.length > 0 && (
              <p
                role="note"
                data-testid="scope-drop-warning"
                className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Limited to one {kind === "branch" ? "branch" : "store"}, this role loses:{" "}
                  {dropped.map((permission) => permission.label).join(", ")}.
                </span>
              </p>
            )}
          </div>
        );
      })}

      <button
        type="button"
        disabled={disabled || !defaultRole}
        onClick={() =>
          defaultRole &&
          onChange([
            ...assignments,
            { role_id: defaultRole.id, branch_id: null, pickup_store_id: null },
          ])
        }
        className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-dashed border-neutral-400 bg-white px-4 text-sm font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-40"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add a role
      </button>
    </div>
  );
}
