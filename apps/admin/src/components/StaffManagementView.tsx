import { forwardRef, useCallback, useEffect, useRef, useState } from "react";
import { Mail, ShieldCheck, UserCheck, UserPlus, Users, UserX, X } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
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
import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  INVALID_EMAIL_MESSAGE,
  InlineStatus,
  ListRow,
  PageHeader,
  StatusSlot,
  TextInput,
  Toast,
  friendlyApiError,
} from "../ui";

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
  const personCloseRef = useRef<HTMLButtonElement | null>(null);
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
      setErrorMessage(friendlyApiError(err, "We couldn't load the staff list. Try again."));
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

  function closePerson() {
    openPersonIdRef.current = null;
    setPersonId(null);
    setConfirming(null);
  }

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
        setPersonError(friendlyApiError(err, "That didn't save. Try again."));
      }
    } finally {
      setPersonBusy(false);
    }
  }

  async function handleInvite() {
    if (!inviteName.trim() || !inviteEmail.trim()) {
      setInviteError("Enter their full name and work email.");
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
      setInviteError(friendlyApiError(err, "We couldn't send the invite. Try again."));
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

  const reactivationRoles =
    person?.roles.map((r) => ({
      role_id: r.role_id,
      branch_id: r.branch_id,
      pickup_store_id: r.pickup_store_id,
    })) ?? [];

  return (
    <section className="space-y-6">
      <PageHeader
        title="Staff accounts"
        description="Invite people and choose what each person can do, everywhere or for one island or pickup store."
        actions={
          <Button
            variant="primary"
            icon={<UserPlus className="h-4 w-4" aria-hidden="true" />}
            onClick={openInvite}
            disabled={roles.length === 0 && !loading}
            disabledReason="Create a role on the Roles screen first."
          >
            Invite staff
          </Button>
        }
      />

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

      <Toast message={toastMessage} onDismiss={() => setToastMessage(null)} />

      {errorMessage && (
        <InlineStatus
          tone="error"
          action={
            <Button size="md" onClick={() => void loadStaff()}>
              Try again
            </Button>
          }
        >
          {errorMessage}
        </InlineStatus>
      )}

      <div className="overflow-hidden rounded-xl border border-hairline bg-white">
        {loading && staffUsers.length === 0 ? (
          <p className="p-8 text-center text-[15px] text-neutral-600">Loading staff accounts…</p>
        ) : staffUsers.length === 0 ? (
          <EmptyState
            icon={<Users aria-hidden="true" />}
            action={
              roles.length > 0 ? (
                <Button variant="primary" onClick={openInvite}>
                  Invite the first person
                </Button>
              ) : undefined
            }
          >
            No staff accounts yet.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-hairline">
            {staffUsers.map((user) => (
              <ListRow
                key={user.id}
                onOpen={() => openPerson(user)}
                openLabel={`Open ${user.full_name}`}
                title={user.full_name}
                badges={
                  <>
                    <StatusPill status={user.status} />
                    {user.mfa_required && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-neutral-600">
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                        Two-step sign-in
                      </span>
                    )}
                  </>
                }
                meta={
                  <>
                    <div className="truncate">{user.email}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {user.roles.map((r, idx) => (
                        <Badge key={`${user.id}-${r.role_slug}-${idx}`}>{assignmentLabel(r)}</Badge>
                      ))}
                      {user.roles.length === 0 && <span>No roles</span>}
                    </div>
                  </>
                }
              />
            ))}
          </ul>
        )}
      </div>

      <Dialog
        open={person !== null}
        onClose={closePerson}
        title={person?.full_name ?? ""}
        ariaLabel={person ? `Person: ${person.full_name}` : undefined}
        closeLabel="Close person"
        initialFocusRef={personCloseRef}
        header={
          person ? (
            <div className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4 sm:px-6">
              <div className="min-w-0 space-y-1 pt-1">
                <h2 className="text-lg font-bold text-neutral-950">{person.full_name}</h2>
                <p className="truncate text-[15px] text-neutral-600">{person.email}</p>
                <StatusPill status={person.status} />
              </div>
              <PersonCloseButton ref={personCloseRef} onClose={closePerson} />
            </div>
          ) : undefined
        }
        footer={
          person && !isSelf ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <Button
                variant="primary"
                loading={personBusy}
                loadingLabel="Saving…"
                onClick={() =>
                  void runPersonAction(
                    () => api.updateStaffUser(person.id, { role_assignments: personDraft }),
                    `Updated roles for ${person.full_name}.`,
                  )
                }
              >
                Save roles
              </Button>
              <div className="flex flex-wrap gap-2">
                {person.active && person.status === "invited" && (
                  <Button
                    icon={<Mail className="h-4 w-4" aria-hidden="true" />}
                    disabled={personBusy}
                    onClick={() =>
                      void runPersonAction(
                        () => api.resendInvite(person.id),
                        `Invite sent again to ${person.full_name}.`,
                      )
                    }
                  >
                    Resend invite
                  </Button>
                )}
                {person.active ? (
                  <Button
                    icon={<UserX className="h-4 w-4 text-red-700" aria-hidden="true" />}
                    disabled={personBusy}
                    onClick={() => setConfirming("deactivate")}
                  >
                    Deactivate
                  </Button>
                ) : (
                  <Button
                    icon={<UserCheck className="h-4 w-4" aria-hidden="true" />}
                    disabled={personBusy}
                    onClick={() => setConfirming("reactivate")}
                  >
                    Reactivate
                  </Button>
                )}
              </div>
            </div>
          ) : undefined
        }
      >
        {person && (
          <>
            <section className="space-y-2">
              {person.status === "deactivated" ? (
                <>
                  <h3 className="text-base font-bold text-neutral-950">What they can do</h3>
                  <p className="text-[15px] text-neutral-800" data-testid="deactivated-no-access">
                    Nothing right now. They can&apos;t sign in while deactivated.
                  </p>
                  <h3 className="pt-2 text-base font-bold text-neutral-950">
                    If you reactivate them, they could
                  </h3>
                </>
              ) : (
                <h3 className="text-base font-bold text-neutral-950">What they can do</h3>
              )}
              <AccessSummaryList summary={person.access_summary} />
            </section>

            <section className="space-y-3">
              <h3 className="text-base font-bold text-neutral-950">Roles</h3>
              {isSelf && (
                <InlineStatus tone="info">
                  You can&apos;t change your own roles or deactivate yourself. Ask another Owner.
                </InlineStatus>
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
            </section>

            <StatusSlot>
              {personError && !confirming && (
                <InlineStatus tone="error">{personError}</InlineStatus>
              )}
            </StatusSlot>
          </>
        )}
      </Dialog>

      <ConfirmDialog
        open={person !== null && confirming === "deactivate"}
        title={person ? `Deactivate ${person.full_name}?` : "Deactivate?"}
        message={
          person
            ? `${person.full_name} loses access right away. Their roles stay, so you can reactivate them later.`
            : null
        }
        confirmLabel="Confirm deactivation"
        busy={personBusy}
        busyLabel="Deactivating…"
        status={personError ? <InlineStatus tone="error">{personError}</InlineStatus> : null}
        onCancel={() => setConfirming(null)}
        onConfirm={() =>
          person &&
          void runPersonAction(
            () => api.deactivateStaffUser(person.id),
            `Deactivated ${person.full_name}.`,
          )
        }
      />

      <ConfirmDialog
        open={person !== null && confirming === "reactivate"}
        title={person ? `Reactivate ${person.full_name}?` : "Reactivate?"}
        message="These roles come back when you reactivate:"
        confirmLabel="Confirm reactivation"
        tone="primary"
        busy={personBusy}
        busyLabel="Reactivating…"
        status={personError ? <InlineStatus tone="error">{personError}</InlineStatus> : null}
        onCancel={() => setConfirming(null)}
        onConfirm={() =>
          person &&
          void runPersonAction(
            () => api.reactivateStaffUser(person.id, reactivationRoles),
            `Reactivated ${person.full_name}.`,
          )
        }
      >
        <ul
          className="list-disc space-y-1 pl-5 text-[15px] text-neutral-800"
          data-testid="reactivate-roles"
        >
          {!person || person.roles.length === 0 ? (
            <li>No roles (they&apos;ll have no access until you add one).</li>
          ) : (
            person.roles.map((r, idx) => <li key={idx}>{assignmentLabel(r)}</li>)
          )}
        </ul>
      </ConfirmDialog>

      <Dialog
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite a staff member"
        description="They get an email with a link to set up their sign-in."
        closeLabel="Close dialog"
        onSubmit={() => void handleInvite()}
        footer={
          <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button onClick={() => setInviteOpen(false)} fullWidthOnMobile>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={inviting}
              loadingLabel="Sending…"
              fullWidthOnMobile
            >
              Send invite
            </Button>
          </div>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" id="invite-name">
            <TextInput
              value={inviteName}
              autoComplete="off"
              onChange={(e) => setInviteName(e.target.value)}
            />
          </Field>
          <Field label="Work email" id="invite-email" error={inviteEmailError(inviteError)}>
            <TextInput
              type="email"
              inputMode="email"
              autoComplete="off"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
            />
          </Field>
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
        <StatusSlot>
          {inviteError && !inviteEmailError(inviteError) && (
            <InlineStatus tone="error">{inviteError}</InlineStatus>
          )}
        </StatusSlot>
      </Dialog>
    </section>
  );
}

/** The friendly "email looks wrong" sentence belongs under the email field, not at the bottom. */
function inviteEmailError(message: string | null): string | null {
  return message === INVALID_EMAIL_MESSAGE ? message : null;
}

const PersonCloseButton = forwardRef<HTMLButtonElement, { onClose: () => void }>(
  function PersonCloseButton({ onClose }, ref) {
    return (
      <IconButton
        ref={ref}
        label="Close person"
        icon={<X className="h-5 w-5" aria-hidden="true" />}
        onClick={onClose}
      />
    );
  },
);

function StatusPill({ status }: { status: StaffUser["status"] }) {
  const tone = status === "active" ? "success" : status === "invited" ? "warning" : "neutral";
  const label = status === "active" ? "Active" : status === "invited" ? "Invited" : "Deactivated";
  return <Badge tone={tone}>{label}</Badge>;
}
