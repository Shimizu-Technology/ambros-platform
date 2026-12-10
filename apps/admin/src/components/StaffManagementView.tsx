import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronRight, Mail, ShieldCheck, UserCheck, UserPlus, UserX, X } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { assignmentLabel } from "../lib/permissions";
import type {
  BranchRef,
  CatalogPermission,
  PickupStoreRef,
  RoleAssignmentInput,
  StaffRoleOption,
  StaffSecuritySettings,
  StaffUser,
} from "../types/admin";
import { AccessSummaryList, AssignmentsEditor, OwnerCountWarning } from "./StaffAccessParts";
import { StaffSecurityPanel } from "./StaffSecurityPanel";

interface StaffManagementViewProps {
  api: AdminApiClient;
  currentStaffUserId: number;
}

function toInputs(user: StaffUser): RoleAssignmentInput[] {
  return user.roles.map((r) => ({
    role_id: r.role_id,
    branch_id: r.branch_id,
    pickup_store_id: r.pickup_store_id,
  }));
}

const PANEL_STYLE = {
  backgroundColor: "var(--ambros-white)",
  borderColor: "var(--ambros-hairline)",
};

/**
 * Owner-only Staff screen (spec §3a): the list, invites, and the Person screen with assignments,
 * scope-drop warnings and the person's access in plain words. Nobody can change their own roles
 * or deactivate themselves; the API refuses it too.
 */
export function StaffManagementView({ api, currentStaffUserId }: StaffManagementViewProps) {
  const [staffUsers, setStaffUsers] = useState<StaffUser[]>([]);
  const [roles, setRoles] = useState<StaffRoleOption[]>([]);
  const [catalog, setCatalog] = useState<CatalogPermission[]>([]);
  const [branches, setBranches] = useState<BranchRef[]>([]);
  const [pickupStores, setPickupStores] = useState<PickupStoreRef[]>([]);
  const [activeOwnerCount, setActiveOwnerCount] = useState<number | undefined>(undefined);
  const [staffSecurity, setStaffSecurity] = useState<StaffSecuritySettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [personId, setPersonId] = useState<number | null>(null);
  // The person whose editor is open now; a response for someone else never touches this draft.
  const openPersonIdRef = useRef<number | null>(null);
  const [personDraft, setPersonDraft] = useState<RoleAssignmentInput[]>([]);
  const [personBusy, setPersonBusy] = useState(false);
  const [personError, setPersonError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"deactivate" | "reactivate" | null>(null);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteAssignments, setInviteAssignments] = useState<RoleAssignmentInput[]>([]);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const response = await api.listStaffUsers();
      setStaffUsers(response.staff_users);
      setRoles(response.roles ?? []);
      setCatalog(response.catalog?.permissions ?? []);
      setBranches(response.branches);
      setPickupStores(response.pickup_stores);
      setActiveOwnerCount(response.active_owner_count);
      setStaffSecurity(response.staff_security ?? null);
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

  const person = staffUsers.find((user) => user.id === personId) ?? null;
  const isSelf = person?.id === currentStaffUserId;
  const defaultRole = roles.find((role) => !role.is_owner) ?? roles[0];

  function openPerson(user: StaffUser) {
    openPersonIdRef.current = user.id;
    setPersonId(user.id);
    setPersonDraft(toInputs(user));
    setPersonError(null);
    setConfirming(null);
  }

  function replaceUser(updated: StaffUser) {
    setStaffUsers((prev) => prev.map((user) => (user.id === updated.id ? updated : user)));
    if (openPersonIdRef.current === updated.id) setPersonDraft(toInputs(updated));
  }

  async function runPersonAction(action: () => Promise<{ staff_user: StaffUser }>, done: string) {
    const actedOn = openPersonIdRef.current;
    setPersonBusy(true);
    setPersonError(null);
    try {
      const { staff_user: updated } = await action();
      replaceUser(updated);
      setToastMessage(done);
      if (openPersonIdRef.current === actedOn) setConfirming(null);
      // Owner counts and summaries can change with any staff change.
      void loadStaff();
    } catch (err) {
      if (openPersonIdRef.current === actedOn) {
        setPersonError(err instanceof AdminApiError ? err.message : "That didn't save. Try again.");
      }
    } finally {
      setPersonBusy(false);
    }
  }

  async function handleInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!inviteName.trim() || !inviteEmail.trim()) {
      setInviteError("Full name and work email are required.");
      return;
    }
    if (inviteAssignments.length === 0) {
      setInviteError("Give them at least one role.");
      return;
    }
    setInviting(true);
    setInviteError(null);
    try {
      await api.createStaffUser({
        email: inviteEmail.trim(),
        full_name: inviteName.trim(),
        role_assignments: inviteAssignments,
      });
      setToastMessage(`Invite sent to ${inviteName.trim()}.`);
      setInviteOpen(false);
      await loadStaff();
    } catch (err) {
      setInviteError(err instanceof AdminApiError ? err.message : "Unable to send the invite.");
    } finally {
      setInviting(false);
    }
  }

  function openInvite() {
    setInviteName("");
    setInviteEmail("");
    setInviteAssignments(
      defaultRole ? [{ role_id: defaultRole.id, branch_id: null, pickup_store_id: null }] : [],
    );
    setInviteError(null);
    setInviteOpen(true);
  }

  return (
    <section className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-neutral-950">Staff Accounts</h2>
          <p className="mt-1 text-sm text-neutral-600">
            Invite staff and give each person roles for everything, one branch or one store.
          </p>
        </div>
        <button
          type="button"
          onClick={openInvite}
          disabled={roles.length === 0}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white transition-transform duration-150 active:scale-[0.97] disabled:opacity-60"
          style={{ backgroundColor: "var(--ambros-crimson)" }}
        >
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          Invite Staff
        </button>
      </div>

      <OwnerCountWarning count={activeOwnerCount} />

      {staffSecurity && (
        <StaffSecurityPanel
          api={api}
          settings={staffSecurity}
          onSaved={(saved) => {
            setStaffSecurity(saved);
            setToastMessage(
              saved.require_staff_mfa
                ? "Two-step sign-in is now required."
                : "Two-step sign-in is turned off.",
            );
            // Every person's two-step badge and summary follow the switch.
            void loadStaff();
          }}
        />
      )}

      <div className="min-h-[44px]" aria-live="polite">
        {toastMessage && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900"
          >
            <span>{toastMessage}</span>
            <button
              type="button"
              onClick={() => setToastMessage(null)}
              aria-label="Dismiss notification"
              className="inline-flex h-11 w-11 items-center justify-center rounded hover:bg-emerald-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        >
          {errorMessage}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border" style={PANEL_STYLE}>
        {loading ? (
          <div className="p-8 text-center text-sm text-neutral-600">Loading staff accounts...</div>
        ) : staffUsers.length === 0 ? (
          <div className="p-8 text-center text-sm text-neutral-600">
            No staff accounts yet. Use Invite Staff to add your first team member.
          </div>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {staffUsers.map((user) => (
              <li key={user.id}>
                <button
                  type="button"
                  onClick={() => openPerson(user)}
                  aria-label={`Open ${user.full_name}`}
                  className="flex w-full min-h-16 items-center gap-4 px-4 py-3 text-left hover:bg-neutral-50"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-neutral-950">{user.full_name}</span>
                      <StatusPill status={user.status} />
                      {user.mfa_required && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-600">
                          <ShieldCheck
                            className="h-3.5 w-3.5 text-emerald-700"
                            aria-hidden="true"
                          />
                          Two-step sign-in
                        </span>
                      )}
                    </div>
                    <div className="truncate text-xs text-neutral-600">{user.email}</div>
                    <div className="flex flex-nowrap gap-1.5 overflow-x-auto" data-scroll-row>
                      {user.roles.map((r, idx) => (
                        <span
                          key={`${user.id}-${r.role_slug}-${idx}`}
                          className="inline-flex shrink-0 items-center rounded-md border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-xs font-medium text-neutral-800"
                        >
                          {assignmentLabel(r)}
                        </span>
                      ))}
                      {user.roles.length === 0 && (
                        <span className="text-xs text-neutral-500">No roles</span>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-neutral-500" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {person && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Person: ${person.full_name}`}
        >
          <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-xl bg-white p-5 shadow-xl space-y-5 sm:rounded-xl sm:p-6">
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-3">
              <div className="min-w-0">
                <h3 className="text-lg font-bold text-neutral-950">{person.full_name}</h3>
                <p className="truncate text-sm text-neutral-600">{person.email}</p>
                <div className="mt-1">
                  <StatusPill status={person.status} />
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  openPersonIdRef.current = null;
                  setPersonId(null);
                }}
                aria-label="Close person"
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <section className="space-y-2">
              {person.status === "deactivated" ? (
                <>
                  <h4 className="text-sm font-bold text-neutral-950">What they can do</h4>
                  <p className="text-sm text-neutral-800" data-testid="deactivated-no-access">
                    Nothing right now. They can&apos;t sign in while deactivated.
                  </p>
                  <h4 className="pt-2 text-sm font-bold text-neutral-950">
                    If you reactivate them, they could
                  </h4>
                </>
              ) : (
                <h4 className="text-sm font-bold text-neutral-950">What they can do</h4>
              )}
              <AccessSummaryList summary={person.access_summary} />
            </section>

            <section className="space-y-3">
              <h4 className="text-sm font-bold text-neutral-950">Roles</h4>
              {isSelf && (
                <p className="rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-700">
                  You can&apos;t change your own roles or deactivate yourself. Ask another Owner.
                </p>
              )}
              <AssignmentsEditor
                idPrefix="person-assignment"
                assignments={personDraft}
                roles={roles}
                catalog={catalog}
                branches={branches}
                pickupStores={pickupStores}
                disabled={isSelf || personBusy}
                allowEmpty={!person.active}
                onChange={setPersonDraft}
              />
              {!isSelf && (
                <button
                  type="button"
                  disabled={personBusy}
                  onClick={() =>
                    void runPersonAction(
                      () => api.updateStaffUser(person.id, { role_assignments: personDraft }),
                      `Updated roles for ${person.full_name}.`,
                    )
                  }
                  className="inline-flex min-h-11 items-center justify-center rounded-lg px-5 text-sm font-semibold text-white disabled:opacity-60"
                  style={{ backgroundColor: "var(--ambros-crimson)" }}
                >
                  {personBusy ? "Saving..." : "Save roles"}
                </button>
              )}
            </section>

            <div className="min-h-[24px]" aria-live="polite">
              {personError && (
                <p role="alert" className="text-sm font-medium text-red-700">
                  {personError}
                </p>
              )}
            </div>

            {!isSelf && (
              <section className="space-y-3 border-t border-neutral-200 pt-4">
                {confirming === "reactivate" ? (
                  <div className="space-y-3 rounded-lg border border-neutral-200 bg-neutral-50 p-4">
                    <p className="text-sm text-neutral-800">
                      These roles come back when you reactivate:
                    </p>
                    <ul
                      className="list-disc pl-5 text-sm text-neutral-800"
                      data-testid="reactivate-roles"
                    >
                      {person.roles.length === 0 ? (
                        <li>No roles (they&apos;ll have no access until you add one).</li>
                      ) : (
                        person.roles.map((r, idx) => <li key={idx}>{assignmentLabel(r)}</li>)
                      )}
                    </ul>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={personBusy}
                        onClick={() =>
                          void runPersonAction(
                            () =>
                              api.reactivateStaffUser(
                                person.id,
                                person.roles.map((r) => ({
                                  role_id: r.role_id,
                                  branch_id: r.branch_id,
                                  pickup_store_id: r.pickup_store_id,
                                })),
                              ),
                            `Reactivated ${person.full_name}.`,
                          )
                        }
                        className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-neutral-950 px-4 text-sm font-semibold text-white disabled:opacity-60"
                      >
                        Confirm reactivation
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirming(null)}
                        className="inline-flex min-h-11 items-center rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : confirming === "deactivate" ? (
                  <div className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-4">
                    <p className="text-sm text-red-900">
                      {person.full_name} loses access right away. Their roles stay, so you can
                      reactivate them later.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={personBusy}
                        onClick={() =>
                          void runPersonAction(
                            () => api.deactivateStaffUser(person.id),
                            `Deactivated ${person.full_name}.`,
                          )
                        }
                        className="inline-flex min-h-11 items-center rounded-lg bg-red-700 px-4 text-sm font-semibold text-white disabled:opacity-60"
                      >
                        Confirm deactivation
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirming(null)}
                        className="inline-flex min-h-11 items-center rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {person.active && person.status === "invited" && (
                      <button
                        type="button"
                        disabled={personBusy}
                        onClick={() =>
                          void runPersonAction(
                            () => api.resendInvite(person.id),
                            `Invite refreshed for ${person.full_name}.`,
                          )
                        }
                        className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold text-neutral-800 hover:bg-neutral-50"
                      >
                        <Mail className="h-4 w-4" aria-hidden="true" />
                        Resend invite
                      </button>
                    )}
                    {person.active ? (
                      <button
                        type="button"
                        onClick={() => setConfirming("deactivate")}
                        className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 text-sm font-semibold text-red-800 hover:bg-red-100"
                      >
                        <UserX className="h-4 w-4" aria-hidden="true" />
                        Deactivate
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirming("reactivate")}
                        className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold text-neutral-800 hover:bg-neutral-50"
                      >
                        <UserCheck className="h-4 w-4" aria-hidden="true" />
                        Reactivate
                      </button>
                    )}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      )}

      {inviteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Invite Staff Member"
        >
          <form
            onSubmit={(e) => void handleInvite(e)}
            className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-xl bg-white p-5 shadow-xl space-y-4 sm:rounded-xl sm:p-6"
            noValidate
          >
            <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
              <h3 className="text-lg font-bold text-neutral-950">Invite Staff Member</h3>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                aria-label="Close dialog"
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1.5" htmlFor="invite-name">
                <span className="block text-xs font-semibold uppercase tracking-wider text-neutral-700">
                  Full Name
                </span>
                <input
                  id="invite-name"
                  type="text"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  className="w-full min-h-11 rounded-lg border border-neutral-300 px-3 text-sm"
                />
              </label>
              <label className="block space-y-1.5" htmlFor="invite-email">
                <span className="block text-xs font-semibold uppercase tracking-wider text-neutral-700">
                  Work Email
                </span>
                <input
                  id="invite-email"
                  type="email"
                  autoComplete="off"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="w-full min-h-11 rounded-lg border border-neutral-300 px-3 text-sm"
                />
              </label>
            </div>
            <AssignmentsEditor
              idPrefix="invite-assignment"
              assignments={inviteAssignments}
              roles={roles}
              catalog={catalog}
              branches={branches}
              pickupStores={pickupStores}
              disabled={inviting}
              onChange={setInviteAssignments}
            />
            <div className="min-h-[24px]" aria-live="polite">
              {inviteError && (
                <p role="alert" className="text-sm font-medium text-red-700">
                  {inviteError}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={inviting}
                className="inline-flex min-h-11 items-center rounded-lg px-5 text-sm font-semibold text-white disabled:opacity-60"
                style={{ backgroundColor: "var(--ambros-crimson)" }}
              >
                {inviting ? "Sending..." : "Send Staff Invite"}
              </button>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="inline-flex min-h-11 items-center rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

function StatusPill({ status }: { status: StaffUser["status"] }) {
  const style =
    status === "active"
      ? "bg-emerald-100 text-emerald-800"
      : status === "invited"
        ? "bg-amber-100 text-amber-800"
        : "bg-neutral-200 text-neutral-700";
  const label = status === "active" ? "Active" : status === "invited" ? "Invited" : "Deactivated";
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${style}`}>
      {label}
    </span>
  );
}
