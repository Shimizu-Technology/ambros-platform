import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Copy, Eye, KeyRound, Lock, Plus, RotateCcw, Save, Trash2, X } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { permissionsDroppedByScope } from "../lib/permissions";
import type {
  AdminStaffRole,
  AssignmentScopeKind,
  PermissionCatalog,
  PermissionKey,
  PermissionLevel,
  StaffRolePreview,
} from "../types/admin";
import { AccessSummaryList, OwnerCountWarning } from "./StaffAccessParts";

interface RolesViewProps {
  api: AdminApiClient;
  activeOwnerCount?: number;
}

type LevelChoice = PermissionLevel | "none";

const SECTION_LABELS: Record<string, string> = {
  dashboard: "Overview",
  staff: "Staff",
  roles: "Roles",
  homepage: "Homepage",
  site_settings: "Site Settings",
  audit_logs: "Audit Logs",
  branches: "Branches",
  announcements: "Announcements",
  inquiries: "Inquiries",
  brands: "Brands",
  history: "History Timeline",
  leadership: "Leadership",
  contact_desks: "Contact Desks",
  events: "Community & Events",
  careers: "Careers",
  applications: "Applications",
  promotions: "Promotions",
  rewards_qr: "QR Batches",
  rewards_pickup: "Rewards Pickup",
};

const SCOPE_TYPE_NOTE: Record<string, string> = {
  global: "",
  branch: "Can be limited to a branch",
  store: "Can be limited to a store",
};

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
  const [feedback, setFeedback] = useState<{ kind: "saved" | "error"; message: string } | null>(
    null,
  );
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [previewScope, setPreviewScope] = useState<AssignmentScopeKind>("all");
  const [previewTargetId, setPreviewTargetId] = useState<number | null>(null);
  const [preview, setPreview] = useState<StaffRolePreview | null>(null);

  const selected = roles.find((role) => role.id === selectedId) ?? null;

  // The preview is a modal: focus moves into it, Tab stays inside, Escape closes it, and focus
  // returns to what opened it.
  const previewDialogRef = useRef<HTMLDivElement | null>(null);
  const previewCloseRef = useRef<HTMLButtonElement | null>(null);
  // Captured when Preview is clicked: the button is disabled while the preview loads, and a
  // disabled button loses focus, so activeElement at open time may already be the body.
  const previewOpenerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!preview) return;
    const opener = previewOpenerRef.current;
    previewCloseRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setPreview(null);
        return;
      }
      if (event.key !== "Tab" || !previewDialogRef.current) return;
      const focusable = Array.from(
        previewDialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !previewDialogRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (active === last || !previewDialogRef.current.contains(active))
      ) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      opener?.focus();
    };
  }, [preview]);

  const hydrate = useCallback((role: AdminStaffRole) => {
    setSelectedId(role.id);
    setDraftName(role.name);
    setDraftDescription(role.description ?? "");
    setDraftLevels({ ...role.permissions });
    setConfirmDelete(false);
    setPreview(null);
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
        setLoadError(err instanceof AdminApiError ? err.message : "Unable to load roles.");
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

  async function act(work: () => Promise<{ staff_role?: AdminStaffRole }>, done: string) {
    setBusy(true);
    setFeedback(null);
    try {
      const result = await work();
      setFeedback({ kind: "saved", message: done });
      await load(result.staff_role?.id ?? selected?.id);
    } catch (err) {
      setFeedback({
        kind: "error",
        message: err instanceof AdminApiError ? err.message : "That didn't save. Try again.",
      });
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
    previewOpenerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (previewScope !== "all" && previewTargetId === null) {
      setFeedback({
        kind: "error",
        message: `Pick a ${previewScope === "branch" ? "branch" : "store"} to preview.`,
      });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const response = await api.previewStaffRole(selected.id, {
        branch_id: previewScope === "branch" ? previewTargetId : null,
        pickup_store_id: previewScope === "store" ? previewTargetId : null,
      });
      setPreview(response.preview);
    } catch (err) {
      setFeedback({
        kind: "error",
        message: err instanceof AdminApiError ? err.message : "Unable to build the preview.",
      });
    } finally {
      setBusy(false);
    }
  }

  if (loading && roles.length === 0) {
    return <div className="p-8 text-center text-sm text-neutral-600">Loading roles...</div>;
  }

  // Only a failed first load replaces the screen; a failed refresh after a save keeps the
  // editor and offers a retry (the save itself is never repeated).
  if (loadError && roles.length === 0) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900"
      >
        {loadError}
      </div>
    );
  }

  const locked = selected?.is_owner === true;
  const droppedForPreview =
    selected && previewScope !== "all"
      ? permissionsDroppedByScope(selected.permissions, catalog.permissions, previewScope)
      : [];

  return (
    <section className="space-y-6">
      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void load(selectedId ?? undefined)}
            className="inline-flex min-h-10 items-center rounded-lg border border-red-300 bg-white px-3 text-sm font-semibold text-red-900"
          >
            Refresh roles
          </button>
        </div>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-neutral-950">Roles</h2>
          <p className="mt-1 text-sm text-neutral-600">
            A role is a checklist of what someone can see and change. Assign roles on the Staff
            screen, for everything or for one branch or store.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void act(
              () => api.createStaffRole({ name: `New role ${roles.length + 1}`, permissions: {} }),
              "New role created. Name it and pick what it can do.",
            )
          }
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-60"
          style={{ backgroundColor: "var(--ambros-crimson)" }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New role
        </button>
      </div>

      <OwnerCountWarning count={activeOwnerCount} />

      {/* Role picker: one horizontally scrolling row of ≥44px chips, never wrapping. */}
      <div
        role="tablist"
        aria-label="Roles"
        data-scroll-row
        className="flex flex-nowrap gap-2 overflow-x-auto pb-1"
      >
        {roles.map((role) => (
          <button
            key={role.id}
            type="button"
            role="tab"
            aria-selected={role.id === selectedId}
            onClick={() => hydrate(role)}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-4 text-sm font-semibold ${
              role.id === selectedId
                ? "border-neutral-950 bg-neutral-950 text-white"
                : "border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50"
            }`}
          >
            {role.is_owner ? (
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{role.name}</span>
            <span className="text-xs font-medium opacity-70">{role.holders.length}</span>
          </button>
        ))}
      </div>

      {selected && (
        <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          <div
            className="rounded-xl border p-5 space-y-5"
            style={{
              backgroundColor: "var(--ambros-white)",
              borderColor: "var(--ambros-hairline)",
            }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-neutral-700">
                {selected.built_in ? "Built-in" : "Custom"}
              </span>
              {locked && (
                <span className="text-xs text-neutral-600">
                  Owner holds everything and is fixed. It can&apos;t be edited or deleted.
                </span>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1.5" htmlFor="role-name">
                <span className="block text-xs font-semibold uppercase tracking-wider text-neutral-700">
                  Role name
                </span>
                <input
                  id="role-name"
                  value={draftName}
                  disabled={locked}
                  onChange={(e) => setDraftName(e.target.value)}
                  className="w-full min-h-11 rounded-lg border border-neutral-300 px-3 text-sm disabled:bg-neutral-50"
                />
              </label>
              <label className="block space-y-1.5 sm:col-span-2" htmlFor="role-description">
                <span className="block text-xs font-semibold uppercase tracking-wider text-neutral-700">
                  Description
                </span>
                <textarea
                  id="role-description"
                  rows={2}
                  value={draftDescription}
                  disabled={locked}
                  onChange={(e) => setDraftDescription(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm disabled:bg-neutral-50"
                />
              </label>
            </div>

            {!locked && (
              <div className="space-y-5" data-testid="role-checklist">
                {permissionsByArea.map(({ area, permissions }) => (
                  <fieldset key={area.slug} className="space-y-2">
                    <legend className="text-sm font-bold text-neutral-950">{area.label}</legend>
                    <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200">
                      {permissions.map((permission) => {
                        const current: LevelChoice = draftLevels[permission.key] ?? "none";
                        const choices: LevelChoice[] = ["none", ...permission.levels];
                        return (
                          <li
                            key={permission.key}
                            className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-neutral-900">
                                {permission.label}
                                {permission.sensitive &&
                                  (mfaOn ? (
                                    <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">
                                      Needs two-step sign-in
                                    </span>
                                  ) : (
                                    <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] font-semibold text-neutral-700">
                                      Sensitive
                                    </span>
                                  ))}
                              </p>
                              {SCOPE_TYPE_NOTE[permission.scope] && (
                                <p className="text-xs text-neutral-500">
                                  {SCOPE_TYPE_NOTE[permission.scope]}
                                </p>
                              )}
                            </div>
                            <div
                              role="radiogroup"
                              aria-label={permission.label}
                              data-scroll-row
                              className="flex flex-nowrap gap-1.5 overflow-x-auto"
                            >
                              {choices.map((choice) => (
                                <button
                                  key={choice}
                                  type="button"
                                  role="radio"
                                  aria-checked={current === choice}
                                  aria-label={`${permission.label}: ${choice === "none" ? "No access" : choice === "view" ? "View" : "Manage"}`}
                                  onClick={() => setLevel(permission.key, choice)}
                                  className={`inline-flex min-h-11 min-w-[72px] shrink-0 items-center justify-center rounded-lg border px-3 text-sm font-semibold ${
                                    current === choice
                                      ? "border-neutral-950 bg-neutral-950 text-white"
                                      : "border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50"
                                  }`}
                                >
                                  {choice === "none"
                                    ? "None"
                                    : choice === "view"
                                      ? "View"
                                      : "Manage"}
                                </button>
                              ))}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </fieldset>
                ))}
              </div>
            )}

            <div className="min-h-[24px]" aria-live="polite">
              {feedback && (
                <p
                  role={feedback.kind === "error" ? "alert" : "status"}
                  className={`text-sm font-medium ${feedback.kind === "error" ? "text-red-700" : "text-emerald-700"}`}
                >
                  {feedback.message}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-2 border-t border-neutral-200 pt-4">
              {!locked && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void act(
                      () =>
                        api.updateStaffRole(selected.id, {
                          name: draftName.trim(),
                          description: draftDescription.trim() || null,
                          permissions: draftLevels,
                        }),
                      "Role saved. People holding it get the change on their next request.",
                    )
                  }
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-60"
                  style={{ backgroundColor: "var(--ambros-crimson)" }}
                >
                  <Save className="h-4 w-4" aria-hidden="true" />
                  Save role
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void act(
                    () => api.createStaffRole({ copy_from_role_id: selected.id }),
                    `Copied ${selected.name}. The copy is a custom role you can edit.`,
                  )
                }
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold text-neutral-800 hover:bg-neutral-50"
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
                Copy
              </button>
              {selected.built_in && !locked && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void act(
                      () => api.resetStaffRole(selected.id),
                      `${selected.name} reset to default.`,
                    )
                  }
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold text-neutral-800 hover:bg-neutral-50"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Reset to default
                </button>
              )}
              {!selected.built_in &&
                (confirmDelete ? (
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          await api.deleteStaffRole(selected.id);
                          return {};
                        }, `Deleted ${selected.name}.`)
                      }
                      className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white"
                    >
                      Confirm delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="inline-flex min-h-11 items-center rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold"
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={busy || selected.holders.length > 0}
                    title={
                      selected.holders.length > 0
                        ? "Remove this role from everyone who holds it first."
                        : undefined
                    }
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 text-sm font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    Delete
                  </button>
                ))}
            </div>
            {!selected.built_in && selected.holders.length > 0 && (
              <p className="text-xs text-neutral-600">
                To delete this role, remove it from everyone who holds it first.
              </p>
            )}
          </div>

          <aside className="space-y-5">
            <div
              className="rounded-xl border p-5 space-y-3"
              style={{
                backgroundColor: "var(--ambros-white)",
                borderColor: "var(--ambros-hairline)",
              }}
            >
              <h3 className="text-sm font-bold text-neutral-950">
                Who holds it ({selected.holders.length})
              </h3>
              {selected.holders.length === 0 ? (
                <p className="text-sm text-neutral-600">Nobody yet.</p>
              ) : (
                <ul className="space-y-1.5 text-sm text-neutral-800" data-testid="role-holders">
                  {selected.holders.map((holder) => (
                    <li key={holder.assignment_id}>
                      {holder.full_name}
                      <span className="text-neutral-500">
                        {" · "}
                        {holder.branch_name ?? holder.pickup_store_name ?? "Everything"}
                        {holder.active ? "" : " · deactivated"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div
              className="rounded-xl border p-5 space-y-3"
              style={{
                backgroundColor: "var(--ambros-white)",
                borderColor: "var(--ambros-hairline)",
              }}
            >
              <h3 className="text-sm font-bold text-neutral-950">Preview as role</h3>
              <p className="text-xs text-neutral-600">
                See what someone with this role would see, without signing in as them. Uses the
                saved role.
              </p>
              <div
                role="radiogroup"
                aria-label="Preview scope"
                data-scroll-row
                className="flex flex-nowrap gap-2 overflow-x-auto"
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
                    aria-checked={previewScope === value}
                    disabled={
                      (locked && value !== "all") ||
                      (value === "branch" && branches.length === 0) ||
                      (value === "store" && stores.length === 0)
                    }
                    onClick={() => {
                      setPreviewScope(value);
                      setPreviewTargetId(
                        value === "branch"
                          ? (branches[0]?.id ?? null)
                          : value === "store"
                            ? (stores[0]?.id ?? null)
                            : null,
                      );
                    }}
                    className={`inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-lg border px-3 text-sm font-semibold ${
                      previewScope === value
                        ? "border-neutral-950 bg-neutral-950 text-white"
                        : "border-neutral-300 bg-white text-neutral-800"
                    } disabled:opacity-40`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {previewScope !== "all" && (
                <select
                  aria-label={previewScope === "branch" ? "Preview branch" : "Preview store"}
                  value={previewTargetId ?? ""}
                  onChange={(e) => setPreviewTargetId(Number(e.target.value))}
                  className="w-full min-h-11 rounded-lg border border-neutral-300 bg-white px-3 text-sm"
                >
                  {(previewScope === "branch" ? branches : stores).map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </select>
              )}
              {droppedForPreview.length > 0 && (
                <p role="note" className="text-xs text-amber-900">
                  At this scope the role loses: {droppedForPreview.map((p) => p.label).join(", ")}.
                </p>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void runPreview()}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold text-neutral-800 hover:bg-neutral-50"
              >
                <Eye className="h-4 w-4" aria-hidden="true" />
                Preview
              </button>
            </div>
          </aside>
        </div>
      )}

      {preview && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
          ref={previewDialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={`Preview: ${preview.role.name}`}
        >
          <div className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-t-xl bg-white shadow-xl sm:rounded-xl">
            {/* Persistent read-only banner for the whole preview. */}
            <div
              data-testid="preview-banner"
              className="sticky top-0 flex items-center justify-between gap-3 bg-neutral-950 px-5 py-3 text-sm font-semibold text-white"
            >
              <span>
                Previewing {preview.role.name}
                {preview.scope.kind !== "all" ? " (one " + preview.scope.kind + ")" : ""} ·
                Read-only
              </span>
              <button
                type="button"
                ref={previewCloseRef}
                onClick={() => setPreview(null)}
                aria-label="Close preview"
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-white/10"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-5 p-5">
              <section className="space-y-2">
                <h4 className="text-sm font-bold text-neutral-950">Screens they&apos;d see</h4>
                <ul className="flex flex-nowrap gap-1.5 overflow-x-auto" data-scroll-row>
                  {preview.permitted_sections.map((section) => (
                    <li
                      key={section}
                      className="shrink-0 rounded-md border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-xs font-semibold text-neutral-800"
                    >
                      {SECTION_LABELS[section] ?? section}
                    </li>
                  ))}
                </ul>
              </section>
              <section className="space-y-2">
                <h4 className="text-sm font-bold text-neutral-950">In plain words</h4>
                <AccessSummaryList summary={preview.access_summary} />
              </section>
              {preview.dropped_by_scope.length > 0 && (
                <p role="note" className="text-xs text-amber-900">
                  {preview.dropped_by_scope.length} permission(s) don&apos;t apply at this scope.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
