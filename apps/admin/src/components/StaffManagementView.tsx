import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Mail, Pencil, Plus, ShieldCheck, Trash2, UserPlus, UserX, X } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import {
  STAFF_ROLE_LABELS,
  type BranchRef,
  type PickupStoreRef,
  type RoleAssignmentInput,
  type StaffRole,
  type StaffUser,
} from "../types/admin";

const ALL_ROLES: StaffRole[] = [
  "super_admin",
  "hr_manager",
  "marketing",
  "branch_manager",
  "rewards_ops",
];

interface StaffManagementViewProps {
  api: AdminApiClient;
  currentStaffUserId: number;
}

interface StaffFormState {
  email: string;
  fullName: string;
  assignments: RoleAssignmentInput[];
}

function defaultAssignmentForRole(role: StaffRole, branches: BranchRef[]): RoleAssignmentInput {
  if (role === "branch_manager") {
    return { role, branch_id: branches[0]?.id ?? null, pickup_store_id: null };
  }
  return { role, branch_id: null, pickup_store_id: null };
}

function validateAssignments(assignments: RoleAssignmentInput[]): string | null {
  if (assignments.length === 0) {
    return "Assign at least one role.";
  }
  for (const item of assignments) {
    if (item.role === "branch_manager" && !item.branch_id) {
      return "Branch Manager requires a branch assignment.";
    }
    if (
      (item.role === "super_admin" || item.role === "marketing") &&
      (item.branch_id || item.pickup_store_id)
    ) {
      return `${STAFF_ROLE_LABELS[item.role]} must be global with no branch or store scope.`;
    }
  }
  return null;
}

export function StaffManagementView({ api, currentStaffUserId }: StaffManagementViewProps) {
  const [staffUsers, setStaffUsers] = useState<StaffUser[]>([]);
  const [branches, setBranches] = useState<BranchRef[]>([]);
  const [pickupStores, setPickupStores] = useState<PickupStoreRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [modalMode, setModalMode] = useState<"invite" | "edit" | null>(null);
  const [editingUser, setEditingUser] = useState<StaffUser | null>(null);
  const [form, setForm] = useState<StaffFormState>({
    email: "",
    fullName: "",
    assignments: [{ role: "marketing", branch_id: null, pickup_store_id: null }],
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [deactivateTarget, setDeactivateTarget] = useState<StaffUser | null>(null);
  const [busyUserId, setBusyUserId] = useState<number | null>(null);

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const data = await api.listStaffUsers();
      setStaffUsers(data.staff_users);
      setBranches(data.branches);
      setPickupStores(data.pickup_stores);
    } catch (err) {
      setErrorMessage(
        err instanceof AdminApiError ? err.message : "Unable to load staff accounts.",
      );
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadStaff();
  }, [loadStaff]);

  function openInviteModal() {
    setEditingUser(null);
    setFormError(null);
    setForm({
      email: "",
      fullName: "",
      assignments: [{ role: "marketing", branch_id: null, pickup_store_id: null }],
    });
    setModalMode("invite");
  }

  function openEditModal(user: StaffUser) {
    setEditingUser(user);
    setFormError(null);
    setForm({
      email: user.email,
      fullName: user.full_name,
      assignments:
        user.roles.length > 0
          ? user.roles.map((r) => ({
              role: r.role,
              branch_id: r.branch_id,
              pickup_store_id: r.pickup_store_id,
            }))
          : [{ role: "marketing", branch_id: null, pickup_store_id: null }],
    });
    setModalMode("edit");
  }

  function updateAssignment(index: number, next: RoleAssignmentInput) {
    setForm((prev) => ({
      ...prev,
      assignments: prev.assignments.map((item, idx) => (idx === index ? next : item)),
    }));
  }

  function addAssignmentRow() {
    setForm((prev) => ({
      ...prev,
      assignments: [
        ...prev.assignments,
        { role: "marketing", branch_id: null, pickup_store_id: null },
      ],
    }));
  }

  function removeAssignmentRow(index: number) {
    setForm((prev) => ({
      ...prev,
      assignments: prev.assignments.filter((_, idx) => idx !== index),
    }));
  }

  async function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);

    if (!form.fullName.trim()) {
      setFormError("Full name is required.");
      return;
    }
    if (modalMode === "invite" && !form.email.trim()) {
      setFormError("Work email is required.");
      return;
    }

    const validationError = validateAssignments(form.assignments);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setSubmitting(true);
    try {
      if (modalMode === "invite") {
        await api.createStaffUser({
          email: form.email.trim(),
          full_name: form.fullName.trim(),
          role_assignments: form.assignments,
        });
        setToastMessage(`Invited ${form.fullName.trim()}.`);
      } else if (modalMode === "edit" && editingUser) {
        await api.updateStaffUser(editingUser.id, {
          full_name: form.fullName.trim(),
          role_assignments: form.assignments,
        });
        setToastMessage(`Updated roles for ${form.fullName.trim()}.`);
      }
      setModalMode(null);
      await loadStaff();
    } catch (err) {
      setFormError(err instanceof AdminApiError ? err.message : "Unable to save staff user.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendInvite(user: StaffUser) {
    setBusyUserId(user.id);
    setErrorMessage(null);
    try {
      await api.resendInvite(user.id);
      setToastMessage(`Invite refreshed for ${user.full_name}.`);
      await loadStaff();
    } catch (err) {
      setErrorMessage(err instanceof AdminApiError ? err.message : "Unable to resend invite.");
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleConfirmDeactivate() {
    if (!deactivateTarget) return;
    setBusyUserId(deactivateTarget.id);
    setErrorMessage(null);
    try {
      await api.deactivateStaffUser(deactivateTarget.id);
      setToastMessage(`Deactivated ${deactivateTarget.full_name}.`);
      setDeactivateTarget(null);
      await loadStaff();
    } catch (err) {
      setErrorMessage(
        err instanceof AdminApiError ? err.message : "Unable to deactivate staff user.",
      );
    } finally {
      setBusyUserId(null);
    }
  }

  return (
    <section className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-neutral-950">Staff Accounts</h2>
          <p className="mt-1 text-sm text-neutral-600">
            Invite staff, manage 5-role branch and store scopes, resend invites, or revoke access.
          </p>
        </div>

        <button
          type="button"
          onClick={openInviteModal}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white transition-transform duration-150 active:scale-[0.97]"
          style={{ backgroundColor: "var(--ambros-crimson)" }}
        >
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          Invite Staff
        </button>
      </div>

      {/* Reserved toast/status region to avoid layout shift (UI-07) */}
      {toastMessage && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            aria-label="Dismiss notification"
            className="rounded p-1 hover:bg-emerald-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        >
          {errorMessage}
        </div>
      )}

      <div
        className="overflow-hidden rounded-xl border"
        style={{
          backgroundColor: "var(--ambros-white)",
          borderColor: "var(--ambros-hairline)",
        }}
      >
        {loading ? (
          <div className="p-8 text-center text-sm text-neutral-600">Loading staff accounts...</div>
        ) : staffUsers.length === 0 ? (
          <div className="p-8 text-center text-sm text-neutral-600">
            No staff accounts found. Use Invite Staff to add your first team member.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-neutral-200 text-left text-sm">
              <thead className="bg-neutral-50 text-xs font-semibold uppercase tracking-wider text-neutral-600">
                <tr>
                  <th className="px-4 py-3">Staff Member</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Roles &amp; Scopes</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 bg-white">
                {staffUsers.map((user) => {
                  const isSelf = user.id === currentStaffUserId;
                  const isBusy = busyUserId === user.id;
                  return (
                    <tr key={user.id} className="align-top">
                      <td className="px-4 py-4">
                        <div className="font-semibold text-neutral-950">{user.full_name}</div>
                        <div className="text-xs text-neutral-600">{user.email}</div>
                        {user.mfa_required && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-neutral-600">
                            <ShieldCheck
                              className="h-3.5 w-3.5 text-emerald-700"
                              aria-hidden="true"
                            />
                            MFA Required
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-4">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            user.status === "active"
                              ? "bg-emerald-100 text-emerald-800"
                              : user.status === "invited"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-neutral-200 text-neutral-700"
                          }`}
                        >
                          {user.status === "active"
                            ? "Active"
                            : user.status === "invited"
                              ? "Invited"
                              : "Deactivated"}
                        </span>
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex flex-wrap gap-1.5">
                          {user.roles.map((r, idx) => (
                            <span
                              key={`${user.id}-${r.role}-${idx}`}
                              className="inline-flex items-center rounded-md border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-xs font-medium text-neutral-800"
                            >
                              {STAFF_ROLE_LABELS[r.role]}
                              {r.branch_name ? ` · ${r.branch_name}` : ""}
                              {r.pickup_store_name ? ` · ${r.pickup_store_name}` : ""}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openEditModal(user)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            Edit
                          </button>
                          {user.active && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleResendInvite(user)}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
                            >
                              <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                              Resend Invite
                            </button>
                          )}
                          {user.active && !isSelf && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setDeactivateTarget(user)}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50"
                            >
                              <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                              Deactivate
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Invite / Edit Modal */}
      {modalMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={modalMode === "invite" ? "Invite Staff Member" : "Edit Staff Member"}
        >
          <div className="w-full max-w-xl rounded-xl bg-white p-6 shadow-xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
              <h3 className="text-lg font-bold text-neutral-950">
                {modalMode === "invite" ? "Invite Staff Member" : "Edit Staff Member"}
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                aria-label="Close dialog"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={(e) => void handleFormSubmit(e)} className="space-y-4">
              {formError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900"
                >
                  {formError}
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1 text-sm">
                  <span className="font-medium text-neutral-800">Full Name</span>
                  <input
                    type="text"
                    required
                    value={form.fullName}
                    onChange={(e) => setForm((prev) => ({ ...prev, fullName: e.target.value }))}
                    className="w-full min-h-10 rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-950"
                    placeholder="Jordan Reyes"
                  />
                </label>

                <label className="block space-y-1 text-sm">
                  <span className="font-medium text-neutral-800">Work Email</span>
                  <input
                    type="email"
                    required
                    disabled={modalMode === "edit"}
                    value={form.email}
                    onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))}
                    className="w-full min-h-10 rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-950 disabled:bg-neutral-100"
                    placeholder="staff@example.test"
                  />
                </label>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-neutral-900">Role Assignments</span>
                  <button
                    type="button"
                    onClick={addAssignmentRow}
                    className="inline-flex items-center gap-1 rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-semibold text-neutral-800 hover:bg-neutral-50"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add Role
                  </button>
                </div>

                {form.assignments.map((assignment, idx) => (
                  <div
                    key={idx}
                    className="grid gap-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3 sm:grid-cols-12"
                  >
                    <label className="block space-y-1 text-xs sm:col-span-5">
                      <span className="font-medium text-neutral-700">Role</span>
                      <select
                        value={assignment.role}
                        onChange={(e) =>
                          updateAssignment(
                            idx,
                            defaultAssignmentForRole(e.target.value as StaffRole, branches),
                          )
                        }
                        className="w-full min-h-9 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-950"
                      >
                        {ALL_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {STAFF_ROLE_LABELS[role]}
                          </option>
                        ))}
                      </select>
                    </label>

                    <div className="sm:col-span-6">
                      {(assignment.role === "branch_manager" ||
                        assignment.role === "hr_manager") && (
                        <label className="block space-y-1 text-xs">
                          <span className="font-medium text-neutral-700">
                            {assignment.role === "branch_manager"
                              ? "Branch (Required)"
                              : "Branch Scope"}
                          </span>
                          <select
                            value={assignment.branch_id ?? ""}
                            onChange={(e) =>
                              updateAssignment(idx, {
                                ...assignment,
                                branch_id: e.target.value ? Number(e.target.value) : null,
                                pickup_store_id: null,
                              })
                            }
                            className="w-full min-h-9 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-950"
                          >
                            {assignment.role === "hr_manager" && (
                              <option value="">All Branches (Global HR)</option>
                            )}
                            {branches.map((branch) => (
                              <option key={branch.id} value={branch.id}>
                                {branch.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      {assignment.role === "rewards_ops" && (
                        <label className="block space-y-1 text-xs">
                          <span className="font-medium text-neutral-700">Pickup Store Scope</span>
                          <select
                            value={assignment.pickup_store_id ?? ""}
                            onChange={(e) =>
                              updateAssignment(idx, {
                                ...assignment,
                                branch_id: null,
                                pickup_store_id: e.target.value ? Number(e.target.value) : null,
                              })
                            }
                            className="w-full min-h-9 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-950"
                          >
                            <option value="">All Pickup Stores (HQ)</option>
                            {pickupStores.map((store) => (
                              <option key={store.id} value={store.id}>
                                {store.name} ({store.village})
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      {(assignment.role === "super_admin" || assignment.role === "marketing") && (
                        <div className="space-y-1 text-xs">
                          <span className="font-medium text-neutral-700">Scope</span>
                          <p className="min-h-9 flex items-center text-xs text-neutral-600">
                            Global across all territories
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="flex items-end justify-end sm:col-span-1">
                      {form.assignments.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeAssignmentRow(idx)}
                          aria-label="Remove role assignment"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-200 hover:text-neutral-900"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-3 border-t border-neutral-200 pt-4">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="min-h-10 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-800 hover:bg-neutral-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-10 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                  style={{ backgroundColor: "var(--ambros-crimson)" }}
                >
                  {submitting
                    ? "Saving..."
                    : modalMode === "invite"
                      ? "Send Staff Invite"
                      : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Deactivate Confirmation Modal */}
      {deactivateTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm staff deactivation"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4">
            <h3 className="text-lg font-bold text-neutral-950">Deactivate Staff Account?</h3>
            <p className="text-sm text-neutral-600">
              <strong>{deactivateTarget.full_name}</strong> ({deactivateTarget.email}) will
              immediately lose access to all Ambros Admin API endpoints.
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeactivateTarget(null)}
                className="min-h-10 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-800 hover:bg-neutral-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyUserId === deactivateTarget.id}
                onClick={() => void handleConfirmDeactivate()}
                className="min-h-10 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                style={{ backgroundColor: "var(--ambros-crimson)" }}
              >
                Confirm Deactivate
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
