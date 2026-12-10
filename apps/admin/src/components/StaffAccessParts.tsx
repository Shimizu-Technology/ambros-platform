import { Plus, Trash2 } from "lucide-react";
import { permissionsDroppedByScope } from "../lib/permissions";
import { Button, Field, IconButton, InlineStatus, SegmentedControl, Select } from "../ui";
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
    <InlineStatus tone="warning" data-testid="owner-count-warning">
      {count === 1
        ? "There is only one active Owner. Add a second Owner so nobody gets locked out of staff and roles."
        : "There is no active Owner right now. Ask a signed-in Owner to restore access."}
    </InlineStatus>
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
    <ul className="space-y-1.5 text-[15px] text-neutral-800" data-testid="access-summary">
      {summary.sentences.map((sentence) => (
        <li key={sentence} className="leading-relaxed">
          {sentence}
        </li>
      ))}
      {mfaNote && (
        <li className="text-sm font-medium text-neutral-600" data-testid="access-summary-mfa">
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
 * One row per assignment: a role and where they can work (everywhere, one island or one pickup
 * store). Owner is everywhere-only. A scope that drops some of the role's permissions shows a warning.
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

  const scopeOptions = (isOwner: boolean) => [
    { value: "all" as const, label: "Everywhere" },
    {
      value: "branch" as const,
      label: "One island",
      disabled: isOwner || branches.length === 0,
      disabledReason: isOwner
        ? undefined
        : branches.length === 0
          ? "No islands set up yet."
          : undefined,
    },
    {
      value: "store" as const,
      label: "One pickup store",
      disabled: isOwner || pickupStores.length === 0,
      disabledReason: isOwner
        ? undefined
        : pickupStores.length === 0
          ? "No pickup stores set up yet."
          : undefined,
    },
  ];

  return (
    <div className="space-y-3">
      {assignments.map((assignment, index) => {
        const role = roles.find((r) => r.id === assignment.role_id);
        const kind = scopeKindOf(assignment);
        const dropped = role ? permissionsDroppedByScope(role.permissions, catalog, kind) : [];
        const rowId = `${idPrefix}-${index}`;
        const isOwner = role?.is_owner === true;
        return (
          <div
            key={rowId}
            className="space-y-4 rounded-xl border border-hairline bg-stone p-4"
            data-testid={`${idPrefix}-row`}
          >
            <div className="flex items-end gap-3">
              <Field label="Role" id={`${rowId}-role`} className="min-w-0 flex-1">
                <Select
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
                >
                  {roles.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </Select>
              </Field>
              {/* Hidden (not greyed out) when it can't be used: everyone keeps at least one role. */}
              {(allowEmpty || assignments.length > 1) && (
                <IconButton
                  variant="secondary"
                  label={`Remove ${role?.name ?? "role"}`}
                  icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                  disabled={disabled}
                  onClick={() => onChange(assignments.filter((_, i) => i !== index))}
                />
              )}
            </div>

            <div className="space-y-2">
              <p className="text-sm font-semibold text-neutral-800" id={`${rowId}-where`}>
                Where can they work?
              </p>
              <SegmentedControl
                name={`${rowId}-where`}
                label="Where can they work?"
                options={scopeOptions(isOwner)}
                value={kind}
                disabled={disabled}
                onChange={(next) => setScope(index, next)}
              />
              {kind === "branch" && (
                <Field label="Island" id={`${rowId}-branch`}>
                  <Select
                    value={assignment.branch_id ?? ""}
                    disabled={disabled}
                    onChange={(e) => update(index, { branch_id: Number(e.target.value) })}
                  >
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              {kind === "store" && (
                <Field label="Pickup store" id={`${rowId}-store`}>
                  <Select
                    value={assignment.pickup_store_id ?? ""}
                    disabled={disabled}
                    onChange={(e) => update(index, { pickup_store_id: Number(e.target.value) })}
                  >
                    {pickupStores.map((store) => (
                      <option key={store.id} value={store.id}>
                        {store.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              {isOwner && (
                <p className="text-sm text-neutral-600">Owner always works everywhere.</p>
              )}
            </div>

            {dropped.length > 0 && (
              <InlineStatus tone="warning" data-testid="scope-drop-warning">
                Limited to one {kind === "branch" ? "island" : "pickup store"}, this role can&apos;t
                do: {dropped.map((permission) => permission.label).join(", ")}.
              </InlineStatus>
            )}
          </div>
        );
      })}

      <Button
        icon={<Plus className="h-4 w-4" aria-hidden="true" />}
        disabled={disabled || !defaultRole}
        onClick={() =>
          defaultRole &&
          onChange([
            ...assignments,
            { role_id: defaultRole.id, branch_id: null, pickup_store_id: null },
          ])
        }
      >
        Add a role
      </Button>
    </div>
  );
}
