import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Copy, Eye, KeyRound, Lock, Plus, RotateCcw, Save, Trash2, X } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import { permissionsDroppedByScope } from "../lib/permissions";
import { SECTIONS } from "../lib/sections";
import type {
  AdminSectionId,
  AdminStaffRole,
  AssignmentScopeKind,
  PermissionCatalog,
  PermissionKey,
  PermissionLevel,
  StaffRolePreview,
} from "../types/admin";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  Field,
  IconButton,
  InlineStatus,
  SegmentedControl,
  Select,
  StatusSlot,
  TabRow,
  TextArea,
  TextInput,
  Toast,
  friendlyApiError,
  useUnsavedChangesWarning,
  type SegmentOption,
} from "../ui";
import { ScreenHeader } from "./ScreenHeader";
import { AccessSummaryList, OwnerCountWarning } from "./StaffAccessParts";
import { OptionList } from "../ui/OptionList";

interface RolesViewProps {
  api: AdminApiClient;
  activeOwnerCount?: number;
}

type LevelChoice = PermissionLevel | "none";

// The API value stays `manage`; staff read "Edit" (decision §9.1).
const LEVEL_LABEL: Record<LevelChoice, string> = { none: "None", view: "View", manage: "Edit" };
const LEVEL_SPOKEN: Record<LevelChoice, string> = {
  none: "No access",
  view: "View",
  manage: "Edit",
};

const SECTION_LABELS: Record<string, string> = {
  dashboard: "Overview",
  media: "Photos",
  staff: "Staff",
  roles: "Roles",
  homepage: "Homepage",
  site_settings: "Legal pages",
  audit_logs: "Activity log",
  branches: "Branches",
  announcements: "Announcements",
  inquiries: "Inquiries",
  brands: "Brands",
  history: "History Timeline",
  leadership: "Leadership",
  contact_desks: "Contact Desks",
  events: "Community & Events",
  this_week: "This Week on Guam",
  careers: "Careers",
  applications: "Applications",
  promotions: "Promotions",
  rewards_qr: "QR Batches",
  rewards_pickup: "Rewards Pickup",
  members: "Members",
};

const SCOPE_TYPE_NOTE: Record<string, string> = {
  global: "",
  branch: "Can be limited to one island",
  store: "Can be limited to one pickup store",
};

const SCOPE_NOUN: Record<AssignmentScopeKind, string> = {
  all: "everywhere",
  branch: "island",
  store: "pickup store",
};

function sameLevels(
  a: Record<PermissionKey, PermissionLevel>,
  b: Record<PermissionKey, PermissionLevel>,
): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if (a[key] !== b[key]) return false;
  return true;
}

// The document scrolls behind the sticky actions. The unsaved note can add a second row.
function reserveActions(footer: HTMLDivElement | null) {
  if (!footer || typeof ResizeObserver === "undefined") return;
  const root = document.documentElement;
  const previous = root.style.scrollPaddingBottom;
  const observer = new ResizeObserver(() => {
    root.style.scrollPaddingBottom = `${footer.offsetHeight}px`;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.closest("[data-role-permissions]")) {
      focused.scrollIntoView({ block: "nearest" });
    }
  });
  observer.observe(footer, { box: "border-box" });
  return () => {
    observer.disconnect();
    root.style.scrollPaddingBottom = previous;
  };
}

/**
 * Owner-only Roles screen (spec §3a): each role as a checklist grouped by area, offering only
 * the levels the catalog allows, with who holds it; copy, reset to default, delete; and a
 * read-only Preview as role built by the API from the role and a sample scope.
 */
export function RolesView({ api, activeOwnerCount }: RolesViewProps) {
  const [roles, setRoles] = useState<AdminStaffRole[]>([]);
  const [catalog, setCatalog] = useState<PermissionCatalog>({ areas: [], permissions: [] });
  const [branches, setBranches] = useState<{ id: number; name: string }[]>([]);
  const [stores, setStores] = useState<{ id: number; name: string }[]>([]);
  // The Owner's "Require two-step sign-in" switch; off (and missing) means sensitive permissions
  // are only marked sensitive, never "needs two-step sign-in".
  const [mfaOn, setMfaOn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const [draftName, setDraftName] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [draftLevels, setDraftLevels] = useState<Record<PermissionKey, PermissionLevel>>({});
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // An action waiting on "You have unsaved changes" (switching roles, creating or copying one).
  const [pendingLeave, setPendingLeave] = useState<{ run: () => void } | null>(null);

  const [previewScope, setPreviewScope] = useState<AssignmentScopeKind>("all");
  const [previewTargetId, setPreviewTargetId] = useState<number | null>(null);
  const [preview, setPreview] = useState<StaffRolePreview | null>(null);
  // The Preview button is busy (disabled) while the preview loads, so the dialog can't rely on
  // whatever had focus when it opened; it returns focus here instead.
  const previewButtonRef = useRef<HTMLButtonElement | null>(null);
  const previewCloseRef = useRef<HTMLButtonElement | null>(null);

  const selected = roles.find((role) => role.id === selectedId) ?? null;
  const locked = selected?.is_owner === true;

  const dirty =
    selected !== null &&
    !locked &&
    (draftName !== selected.name ||
      draftDescription !== (selected.description ?? "") ||
      !sameLevels(draftLevels, selected.permissions));
  useUnsavedChangesWarning(dirty);

  const hydrate = useCallback((role: AdminStaffRole) => {
    setSelectedId(role.id);
    setDraftName(role.name);
    setDraftDescription(role.description ?? "");
    setDraftLevels({ ...role.permissions });
    setConfirmDelete(false);
    setPreview(null);
    setError(null);
    // Owner can only be previewed (and assigned) for everything.
    if (role.is_owner) {
      setPreviewScope("all");
      setPreviewTargetId(null);
    }
  }, []);

  const load = useCallback(
    async (keepId?: number) => {
      setLoading(true);
      setLoadError(null);
      try {
        const response = await api.listStaffRoles();
        setRoles(response.staff_roles);
        setCatalog(response.catalog);
        setBranches(response.branches);
        setStores(response.pickup_stores);
        setMfaOn(response.staff_security?.require_staff_mfa === true);
        const next =
          response.staff_roles.find((role) => role.id === keepId) ??
          response.staff_roles.find((role) => !role.is_owner) ??
          response.staff_roles[0];
        if (next) hydrate(next);
      } catch (err) {
        setLoadError(friendlyApiError(err, "We couldn't load the roles. Try again."));
      } finally {
        setLoading(false);
      }
    },
    [api, hydrate],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const permissionsByArea = useMemo(
    () =>
      catalog.areas
        .map((area) => ({
          area,
          permissions: catalog.permissions.filter((p) => p.area === area.slug),
        }))
        .filter((group) => group.permissions.length > 0),
    [catalog],
  );
  const hasSensitive = catalog.permissions.some((permission) => permission.sensitive);

  /** Runs `next` now, or after the Owner agrees to drop unsaved edits. */
  function leaveDraft(next: () => void) {
    if (dirty) setPendingLeave({ run: next });
    else next();
  }

  async function act(work: () => Promise<{ staff_role?: AdminStaffRole }>, done: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await work();
      setConfirmDelete(false);
      setToast(done);
      await load(result.staff_role?.id ?? selected?.id);
    } catch (err) {
      setError(friendlyApiError(err, "That didn't save. Try again."));
    } finally {
      setBusy(false);
    }
  }

  function setLevel(key: PermissionKey, choice: LevelChoice) {
    setDraftLevels((prev) => {
      const next = { ...prev };
      if (choice === "none") delete next[key];
      else next[key] = choice;
      return next;
    });
  }

  async function runPreview() {
    if (!selected) return;
    if (previewScope !== "all" && previewTargetId === null) {
      setError(`Pick ${previewScope === "branch" ? "an island" : "a pickup store"} to preview.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await api.previewStaffRole(selected.id, {
        branch_id: previewScope === "branch" ? previewTargetId : null,
        pickup_store_id: previewScope === "store" ? previewTargetId : null,
      });
      setPreview(response.preview);
    } catch (err) {
      setError(friendlyApiError(err, "We couldn't build the preview. Try again."));
    } finally {
      setBusy(false);
    }
  }

  if (loading && roles.length === 0) {
    return <p className="p-8 text-center text-[15px] text-neutral-600">Loading roles…</p>;
  }

  // Only a failed first load replaces the screen; a failed refresh after a save keeps the
  // editor and offers a retry (the save itself is never repeated).
  if (loadError && roles.length === 0) {
    return (
      <InlineStatus tone="error" action={<Button onClick={() => void load()}>Try again</Button>}>
        {loadError}
      </InlineStatus>
    );
  }

  const droppedForPreview =
    selected && previewScope !== "all"
      ? permissionsDroppedByScope(selected.permissions, catalog.permissions, previewScope)
      : [];

  const previewOptions: SegmentOption<AssignmentScopeKind>[] = [
    { value: "all", label: "Everywhere" },
    {
      value: "branch",
      label: "One island",
      hidden: locked,
      disabled: branches.length === 0,
      disabledReason: "No islands set up yet.",
    },
    {
      value: "store",
      label: "One pickup store",
      hidden: locked,
      disabled: stores.length === 0,
      disabledReason: "No pickup stores set up yet.",
    },
  ];

  const previewPlace =
    preview && preview.scope.kind === "branch"
      ? branches.find((b) => b.id === preview.scope.branch_id)?.name
      : preview && preview.scope.kind === "store"
        ? stores.find((s) => s.id === preview.scope.pickup_store_id)?.name
        : undefined;

  return (
    <section className="space-y-6">
      <ScreenHeader
        section="roles"
        actions={
          <Button
            variant="primary"
            icon={<Plus className="h-4 w-4" aria-hidden="true" />}
            disabled={busy}
            onClick={() =>
              leaveDraft(
                () =>
                  void act(
                    () =>
                      api.createStaffRole({
                        name: `New role ${roles.length + 1}`,
                        permissions: {},
                      }),
                    "New role created. Name it and pick what it can do.",
                  ),
              )
            }
          >
            New role
          </Button>
        }
      />

      {loadError && (
        <InlineStatus
          tone="error"
          action={<Button onClick={() => void load(selectedId ?? undefined)}>Refresh roles</Button>}
        >
          {loadError}
        </InlineStatus>
      )}

      <OwnerCountWarning count={activeOwnerCount} />

      <TabRow
        label="Roles"
        value={selectedId}
        onSelect={(id) => {
          if (id === selectedId) return;
          const role = roles.find((r) => r.id === id);
          if (role) leaveDraft(() => hydrate(role));
        }}
        items={roles.map((role) => ({
          value: role.id,
          label: role.name,
          meta: role.holders.length,
          icon: role.is_owner ? (
            <Lock className="h-4 w-4" aria-hidden="true" />
          ) : (
            <KeyRound className="h-4 w-4" aria-hidden="true" />
          ),
        }))}
      >
        {selected && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Card className={locked ? "space-y-6" : "space-y-6 pb-0 sm:pb-0"}>
              <div className="flex flex-wrap items-center gap-2">
                <Badge>{selected.built_in ? "Built-in" : "Custom"}</Badge>
                {locked && (
                  <span className="text-sm text-neutral-600">
                    Owner can do everything and is fixed. It can&apos;t be edited or deleted.
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-start gap-2" data-testid="role-actions">
                <Button
                  icon={<Copy className="h-4 w-4" aria-hidden="true" />}
                  disabled={busy}
                  onClick={() =>
                    leaveDraft(
                      () =>
                        void act(
                          () => api.createStaffRole({ copy_from_role_id: selected.id }),
                          `Copied ${selected.name}. The copy is a custom role you can edit.`,
                        ),
                    )
                  }
                >
                  Copy
                </Button>
                {selected.built_in && !locked && (
                  <Button
                    icon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}
                    disabled={busy}
                    onClick={() =>
                      leaveDraft(
                        () =>
                          void act(
                            () => api.resetStaffRole(selected.id),
                            `${selected.name} reset to default.`,
                          ),
                      )
                    }
                  >
                    Reset to default
                  </Button>
                )}
                {!selected.built_in && (
                  <Button
                    icon={<Trash2 className="h-4 w-4 text-red-700" aria-hidden="true" />}
                    disabled={busy || selected.holders.length > 0}
                    disabledReason={
                      selected.holders.length > 0
                        ? "To delete this role, remove it from everyone who has it first."
                        : undefined
                    }
                    onClick={() => setConfirmDelete(true)}
                  >
                    Delete
                  </Button>
                )}
              </div>

              <div className="grid gap-4">
                <Field label="Role name" id="role-name">
                  <TextInput
                    value={draftName}
                    disabled={locked}
                    onChange={(e) => setDraftName(e.target.value)}
                  />
                </Field>
                <Field label="Description" id="role-description">
                  <TextArea
                    rows={2}
                    value={draftDescription}
                    disabled={locked}
                    onChange={(e) => setDraftDescription(e.target.value)}
                  />
                </Field>
              </div>

              {!locked && (
                <div
                  className="space-y-6 [&_button]:scroll-mb-2 [&_select]:scroll-mb-2 [&_button]:scroll-mt-18 [&_select]:scroll-mt-18"
                  onFocus={(event) => event.target.scrollIntoView?.({ block: "nearest" })}
                  data-role-permissions=""
                  data-testid="role-checklist"
                >
                  {hasSensitive && (
                    <p className="text-sm text-neutral-600" data-testid="sensitive-explainer">
                      &ldquo;Sensitive&rdquo; means it lets them see private details, such as
                      applicants&apos; résumés.
                    </p>
                  )}
                  {permissionsByArea.map(({ area, permissions }) => (
                    <fieldset key={area.slug} className="space-y-2">
                      <legend className="mb-2 text-base font-bold text-neutral-950">
                        {area.label}
                      </legend>
                      <ul className="divide-y divide-hairline rounded-xl border border-hairline">
                        {permissions.map((permission) => {
                          const current: LevelChoice = draftLevels[permission.key] ?? "none";
                          const choices: LevelChoice[] = ["none", ...permission.levels];
                          return (
                            <li
                              key={permission.key}
                              className="@container"
                              data-testid="permission-row"
                            >
                              <div className="flex flex-col gap-3 px-4 py-3 @lg:flex-row @lg:items-center @lg:justify-between">
                                <div className="min-w-0 flex-1 space-y-1">
                                  <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-neutral-900">
                                    <span>{permission.label}</span>
                                    {permission.sensitive &&
                                      (mfaOn ? (
                                        <Badge tone="warning">Needs two-step sign-in</Badge>
                                      ) : (
                                        <Badge>Sensitive</Badge>
                                      ))}
                                  </p>
                                  {SCOPE_TYPE_NOTE[permission.scope] && (
                                    <p className="text-sm text-neutral-600">
                                      {SCOPE_TYPE_NOTE[permission.scope]}
                                    </p>
                                  )}
                                </div>
                                <SegmentedControl
                                  className="shrink-0"
                                  name={`level-${permission.key}`}
                                  label={permission.label}
                                  value={current}
                                  onChange={(choice) => setLevel(permission.key, choice)}
                                  options={choices.map((choice) => ({
                                    value: choice,
                                    label: LEVEL_LABEL[choice],
                                    ariaLabel: `${permission.label}: ${LEVEL_SPOKEN[choice]}`,
                                  }))}
                                />
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </fieldset>
                  ))}
                </div>
              )}

              <StatusSlot>{error && <InlineStatus tone="error">{error}</InlineStatus>}</StatusSlot>

              {/* Save stays in view while scrolling a long checklist. */}
              {!locked && (
                <div
                  ref={reserveActions}
                  className="sticky bottom-0 -mx-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline bg-white px-5 py-4 sm:-mx-6 sm:px-6"
                >
                  <Button
                    variant="primary"
                    icon={<Save className="h-4 w-4" aria-hidden="true" />}
                    loading={busy}
                    loadingLabel="Saving…"
                    onClick={() =>
                      void act(
                        () =>
                          api.updateStaffRole(selected.id, {
                            name: draftName.trim(),
                            description: draftDescription.trim() || null,
                            permissions: draftLevels,
                          }),
                        "Role saved. People with this role get the change right away.",
                      )
                    }
                  >
                    Save role
                  </Button>
                  {dirty && (
                    <p className="text-sm font-semibold text-amber-800" data-testid="unsaved-note">
                      You have unsaved changes.
                    </p>
                  )}
                </div>
              )}
            </Card>

            <aside className="space-y-6">
              <Card className="space-y-3">
                <h2 className="text-base font-bold text-neutral-950">
                  Who has it ({selected.holders.length})
                </h2>
                {selected.holders.length === 0 ? (
                  <p className="text-[15px] text-neutral-600">Nobody yet.</p>
                ) : (
                  <ul
                    className="space-y-1.5 text-[15px] text-neutral-800"
                    data-testid="role-holders"
                  >
                    {selected.holders.map((holder) => (
                      <li key={holder.assignment_id}>
                        {holder.full_name}
                        <span className="text-neutral-600">
                          {" · "}
                          {holder.branch_name ?? holder.pickup_store_name ?? "Everywhere"}
                          {holder.active ? "" : " · deactivated"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card className="space-y-4">
                <div className="space-y-1">
                  <h2 className="text-base font-bold text-neutral-950">Preview as role</h2>
                  <p className="text-sm text-neutral-600">
                    See what someone with this role would see, without signing in as them. Uses the
                    saved role.
                  </p>
                </div>
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-neutral-800">Where they work</p>
                  <SegmentedControl
                    name="preview-scope"
                    label="Preview where they work"
                    options={previewOptions}
                    value={previewScope}
                    onChange={(value) => {
                      setPreviewScope(value);
                      setPreviewTargetId(
                        value === "branch"
                          ? (branches[0]?.id ?? null)
                          : value === "store"
                            ? (stores[0]?.id ?? null)
                            : null,
                      );
                    }}
                  />
                  {locked && (
                    <p className="text-sm text-neutral-600">Owner always works everywhere.</p>
                  )}
                </div>
                {previewScope !== "all" && (
                  <Field
                    label={previewScope === "branch" ? "Island" : "Pickup store"}
                    id="preview-target"
                  >
                    <Select
                      value={previewTargetId ?? ""}
                      onChange={(e) => setPreviewTargetId(Number(e.target.value))}
                    >
                      <OptionList
                        items={previewScope === "branch" ? branches : stores}
                        getId={(option) => option.id}
                        getText={(option) => option.name}
                      />
                    </Select>
                  </Field>
                )}
                {droppedForPreview.length > 0 && (
                  <InlineStatus tone="warning">
                    Limited to one {SCOPE_NOUN[previewScope]}, this role can&apos;t do:{" "}
                    {droppedForPreview.map((p) => p.label).join(", ")}.
                  </InlineStatus>
                )}
                <Button
                  ref={previewButtonRef}
                  icon={<Eye className="h-4 w-4" aria-hidden="true" />}
                  disabled={busy}
                  onClick={() => void runPreview()}
                >
                  Preview
                </Button>
              </Card>
            </aside>
          </div>
        )}
      </TabRow>

      <Toast message={toast} onDismiss={() => setToast(null)} />

      <ConfirmDialog
        open={confirmDelete && selected !== null}
        title={selected ? `Delete the "${selected.name}" role?` : "Delete this role?"}
        message="It's removed right away. Nobody has it, so no one loses access."
        confirmLabel="Delete role"
        busy={busy}
        busyLabel="Deleting…"
        status={error ? <InlineStatus tone="error">{error}</InlineStatus> : null}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() =>
          selected &&
          void act(async () => {
            await api.deleteStaffRole(selected.id);
            return {};
          }, `Deleted ${selected.name}.`)
        }
      />

      <ConfirmDialog
        open={pendingLeave !== null}
        title="Leave without saving?"
        message={`You changed ${selected?.name ?? "this role"} but haven't saved it. If you continue, those changes are lost.`}
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onCancel={() => setPendingLeave(null)}
        onConfirm={() => {
          const next = pendingLeave;
          setPendingLeave(null);
          next?.run();
        }}
      />

      <Dialog
        open={preview !== null}
        onClose={() => setPreview(null)}
        title={preview ? `Preview: ${preview.role.name}` : "Preview"}
        ariaLabel={preview ? `Preview: ${preview.role.name}` : undefined}
        size="md"
        initialFocusRef={previewCloseRef}
        returnFocusRef={previewButtonRef}
        header={
          preview ? (
            // Persistent read-only banner for the whole preview.
            <div
              data-testid="preview-banner"
              className="flex items-center justify-between gap-3 bg-ink py-2 pl-5 pr-2 text-[15px] font-semibold text-white"
            >
              <span>
                Previewing {preview.role.name}
                {preview.scope.kind !== "all"
                  ? ` for ${previewPlace ?? `one ${SCOPE_NOUN[preview.scope.kind]}`} only`
                  : ""}{" "}
                · Read-only
              </span>
              <IconButton
                ref={previewCloseRef}
                label="Close preview"
                icon={<X className="h-5 w-5" aria-hidden="true" />}
                className="text-white hover:bg-white/10"
                onClick={() => setPreview(null)}
              />
            </div>
          ) : undefined
        }
      >
        {preview && (
          <>
            <section className="space-y-2">
              <h3 className="text-base font-bold text-neutral-950">Screens they&apos;d see</h3>
              <ul className="flex flex-wrap gap-1.5">
                {preview.permitted_sections.map((section) => (
                  <li key={section}>
                    <Badge>
                      {SECTION_LABELS[section] ??
                        SECTIONS[section as AdminSectionId]?.label ??
                        section}
                    </Badge>
                  </li>
                ))}
              </ul>
            </section>
            <section className="space-y-2">
              <h3 className="text-base font-bold text-neutral-950">In plain words</h3>
              <AccessSummaryList summary={preview.access_summary} />
            </section>
            {preview.dropped_by_scope.length > 0 && (
              <InlineStatus tone="warning">
                {preview.dropped_by_scope.length === 1
                  ? "1 thing this role can't do"
                  : `${preview.dropped_by_scope.length} things this role can't do`}{" "}
                when limited to one {SCOPE_NOUN[preview.scope.kind]}.
              </InlineStatus>
            )}
          </>
        )}
      </Dialog>
    </section>
  );
}
