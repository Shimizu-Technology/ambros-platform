import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Pencil, Plus, RefreshCw, Save, Trash2, X } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { canForBranch } from "../lib/permissions";
import { slugify } from "../lib/slug";
import type {
  AdminContactDesk,
  AdminContactDeskInput,
  AdminContactDesksResponse,
  AdminMeResponse,
} from "../types/admin";

interface ContactDesksViewProps {
  api: AdminApiClient;
  /** /admin/me permissions; desks are written only for branches with contact_desks manage. */
  me?: Pick<AdminMeResponse, "permissions">;
}

interface DeskFormState {
  name: string;
  slug: string;
  branch_id: string;
  brand_category_slugs: string[];
  description: string;
  hours_text: string;
  phone: string;
  whatsapp_e164: string;
  email: string;
  uses_main_line: boolean;
  display_contact_name: string;
  position: string;
  active: boolean;
  is_demo_placeholder: boolean;
}

const INPUT =
  "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950";

function emptyForm(branchId: number | null, position: number): DeskFormState {
  return {
    name: "",
    slug: "",
    branch_id: branchId === null ? "" : String(branchId),
    brand_category_slugs: [],
    description: "",
    hours_text: "",
    phone: "",
    whatsapp_e164: "",
    email: "",
    uses_main_line: false,
    display_contact_name: "",
    position: String(position),
    active: true,
    is_demo_placeholder: false,
  };
}

function toForm(desk: AdminContactDesk): DeskFormState {
  return {
    name: desk.name,
    slug: desk.slug,
    branch_id: String(desk.branch_id),
    brand_category_slugs: [...desk.brand_category_slugs],
    description: desk.description ?? "",
    hours_text: desk.hours_text ?? "",
    phone: desk.phone ?? "",
    whatsapp_e164: desk.whatsapp_e164 ?? "",
    email: desk.email ?? "",
    uses_main_line: desk.uses_main_line,
    display_contact_name: desk.display_contact_name ?? "",
    position: String(desk.position),
    active: desk.active,
    is_demo_placeholder: desk.is_demo_placeholder,
  };
}

function channelSummary(desk: AdminContactDesk): string {
  const parts = [
    desk.phone ? `Call ${desk.phone}` : null,
    desk.whatsapp_e164 ? `WhatsApp ${desk.whatsapp_e164}` : null,
    desk.email ? `Email ${desk.email}` : null,
    desk.uses_main_line
      ? `Main line${desk.main_line_phone ? ` ${desk.main_line_phone}` : " (branch has no phone)"}`
      : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "No channels set (the desk shows text only)";
}

/**
 * "Who to contact for what" desks (spec §2 item 11a). An all-scope `ambros.contact_desks` holder manages every
 * desk; a branch-scoped holder sees and edits only its own branch (the API enforces the same rule).
 */
export function ContactDesksView({ api, me }: ContactDesksViewProps) {
  const [data, setData] = useState<AdminContactDesksResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | "new" | null>(null);
  const [form, setForm] = useState<DeskFormState>(() => emptyForm(null, 10));
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setData(await api.listContactDesks());
    } catch (err) {
      setLoadError(
        err instanceof AdminApiError ? err.message : "Unable to load contact desks right now.",
      );
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const desks = useMemo(() => data?.contact_desks ?? [], [data]);
  const branches = data?.branches ?? [];
  const canManageDesk = (branchId: number | null) =>
    !me?.permissions || canForBranch(me, "ambros.contact_desks", "manage", branchId);
  const manageableBranches = branches.filter((b) => canManageDesk(b.id));
  const categories = data?.brand_categories ?? [];
  const selectedBranch = branches.find((b) => String(b.id) === form.branch_id) ?? null;

  const openCreate = () => {
    const maxPosition = desks.reduce((max, d) => Math.max(max, d.position), 0);
    setForm(emptyForm(manageableBranches[0]?.id ?? null, maxPosition + 10));
    setEditingId("new");
    setFormError(null);
    setFeedback(null);
  };

  const openEdit = (desk: AdminContactDesk) => {
    setForm(toForm(desk));
    setEditingId(desk.id);
    setFormError(null);
    setFeedback(null);
  };

  const close = () => {
    setEditingId(null);
    setFormError(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const position = Number.parseInt(form.position, 10);
    if (!Number.isInteger(position) || position < 0) {
      setFormError("Position must be a whole number, 0 or more.");
      return;
    }
    const branchId = Number.parseInt(form.branch_id, 10);
    if (!Number.isInteger(branchId)) {
      setFormError("Choose the branch this desk belongs to.");
      return;
    }
    const optional = (value: string) => (value.trim() ? value.trim() : null);
    const payload: AdminContactDeskInput = {
      name: form.name.trim(),
      // New desks get a branch-qualified slug, so two branches can each have "Sales".
      // An existing desk keeps its slug.
      slug: (
        form.slug.trim() || slugify(`${selectedBranch?.slug ?? ""} ${form.name}`)
      ).toLowerCase(),
      branch_id: branchId,
      brand_category_slugs: form.brand_category_slugs,
      description: optional(form.description),
      hours_text: optional(form.hours_text),
      phone: optional(form.phone),
      whatsapp_e164: optional(form.whatsapp_e164.replace(/[\s().-]/g, "")),
      email: optional(form.email),
      uses_main_line: form.uses_main_line,
      display_contact_name: optional(form.display_contact_name),
      position,
      active: form.active,
      is_demo_placeholder: form.is_demo_placeholder,
    };

    setSaving(true);
    try {
      if (editingId === "new") {
        const res = await api.createContactDesk(payload);
        setFeedback(`Created "${res.contact_desk.name}".`);
      } else if (typeof editingId === "number") {
        const res = await api.updateContactDesk(editingId, payload);
        setFeedback(`Saved "${res.contact_desk.name}".`);
      }
      setEditingId(null);
      await load();
    } catch (err) {
      setFormError(err instanceof AdminApiError ? err.message : "Could not save this desk.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (desk: AdminContactDesk) => {
    try {
      await api.deleteContactDesk(desk.id);
      setFeedback(`Deleted "${desk.name}".`);
      setConfirmDeleteId(null);
      await load();
    } catch (err) {
      setFeedback(err instanceof AdminApiError ? err.message : "Could not delete this desk.");
    }
  };

  const toggleCategory = (slug: string) => {
    setForm((prev) => ({
      ...prev,
      brand_category_slugs: prev.brand_category_slugs.includes(slug)
        ? prev.brand_category_slugs.filter((s) => s !== slug)
        : [...prev.brand_category_slugs, slug],
    }));
  };

  const formEl = (
    <form
      onSubmit={handleSubmit}
      data-testid="contact-desk-form"
      className="mt-4 space-y-4 rounded-xl border border-neutral-200 bg-neutral-50/80 p-5"
    >
      <div className="flex items-center justify-between gap-4 border-b border-neutral-200 pb-3">
        <h3 className="text-base font-bold text-neutral-950">
          {editingId === "new" ? "New contact desk" : "Edit contact desk"}
        </h3>
        <button
          type="button"
          onClick={close}
          aria-label="Close desk form"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Desk name (a team, not a person)</span>
          <input
            required
            value={form.name}
            onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
            placeholder="e.g. Paper, Cleaning & Hygiene"
            className={INPUT}
          />
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Branch</span>
          <select
            required
            aria-label="Branch"
            value={form.branch_id}
            onChange={(e) => setForm((p) => ({ ...p, branch_id: e.target.value }))}
            className={INPUT}
          >
            {manageableBranches.length === 0 ? (
              <option value="">No branches available</option>
            ) : null}
            {manageableBranches.map((branch) => (
              <option key={branch.id} value={String(branch.id)}>
                {branch.name}
              </option>
            ))}
          </select>
        </label>

        <fieldset className="space-y-1.5 text-sm sm:col-span-2">
          <legend className="font-semibold text-neutral-800">
            Brand divisions this desk handles (shown on those /brands divisions)
          </legend>
          <div className="flex flex-wrap gap-2">
            {categories.map((category) => (
              <label
                key={category.slug}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2"
              >
                <input
                  type="checkbox"
                  checked={form.brand_category_slugs.includes(category.slug)}
                  onChange={() => toggleCategory(category.slug)}
                />
                <span>{category.name}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <label className="space-y-1.5 text-sm sm:col-span-2">
          <span className="font-semibold text-neutral-800">What this desk handles</span>
          <textarea
            rows={2}
            maxLength={280}
            value={form.description}
            onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
            className={INPUT}
          />
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Hours</span>
          <input
            value={form.hours_text}
            maxLength={120}
            onChange={(e) => setForm((p) => ({ ...p, hours_text: e.target.value }))}
            placeholder="e.g. Mon–Fri, 8 AM – 5 PM ChST"
            className={INPUT}
          />
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Named contact (optional)</span>
          <input
            value={form.display_contact_name}
            maxLength={80}
            onChange={(e) => setForm((p) => ({ ...p, display_contact_name: e.target.value }))}
            placeholder="Leave empty for a role-based desk"
            className={INPUT}
          />
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">
            Phone (international, starts with +)
          </span>
          <input
            type="tel"
            value={form.phone}
            onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
            className={INPUT}
          />
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">
            WhatsApp (E.164, e.g. +16710000000)
          </span>
          <input
            type="tel"
            value={form.whatsapp_e164}
            onChange={(e) => setForm((p) => ({ ...p, whatsapp_e164: e.target.value }))}
            className={INPUT}
          />
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Email (company address)</span>
          <input
            type="email"
            value={form.email}
            onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
            className={INPUT}
          />
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Position</span>
          <input
            type="number"
            min={0}
            value={form.position}
            onChange={(e) => setForm((p) => ({ ...p, position: e.target.value }))}
            className={`${INPUT} tabular-nums`}
          />
        </label>

        <div className="space-y-2 text-sm sm:col-span-2">
          <label className="flex items-center gap-2.5 font-semibold text-neutral-800">
            <input
              type="checkbox"
              checked={form.uses_main_line}
              onChange={(e) => setForm((p) => ({ ...p, uses_main_line: e.target.checked }))}
            />
            <span>
              Offer the branch main line
              {selectedBranch?.phone
                ? ` (${selectedBranch.phone})`
                : " (this branch has no phone yet)"}
            </span>
          </label>
          <label className="flex items-center gap-2.5 font-semibold text-neutral-800">
            <input
              type="checkbox"
              checked={form.is_demo_placeholder}
              onChange={(e) => setForm((p) => ({ ...p, is_demo_placeholder: e.target.checked }))}
            />
            <span>
              Demo placeholder number (shows a "demo number" label; refused in production)
            </span>
          </label>
          <label className="flex items-center gap-2.5 font-semibold text-neutral-800">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => setForm((p) => ({ ...p, active: e.target.checked }))}
            />
            <span>Visible on the public site</span>
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4">
        <div className="min-w-0 flex-1" aria-live="polite">
          {formError ? (
            <p
              role="alert"
              data-testid="contact-desk-form-error"
              className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-900"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              {formError}
            </p>
          ) : null}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={close}
            className="min-h-10 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white active:scale-[0.97] disabled:opacity-60"
            style={{ backgroundColor: "var(--ambros-crimson)" }}
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            {saving ? "Saving…" : "Save desk"}
          </button>
        </div>
      </div>
    </form>
  );

  return (
    <section className="space-y-6" data-testid="contact-desks-view">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-2xl font-bold text-neutral-950">Who to contact for what</h2>
          <p className="max-w-2xl text-sm text-neutral-600">
            Role-based desks shown on /contact and under the matching /brands divisions. Desks are
            text only.
            {data && !data.can_manage_all_branches
              ? " You can manage your own branch's desks."
              : ""}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </button>
          {manageableBranches.length > 0 && (
            <button
              type="button"
              onClick={openCreate}
              disabled={saving}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
              style={{ backgroundColor: "var(--ambros-crimson)" }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              New desk
            </button>
          )}
        </div>
      </header>

      {/* Reserved height so the list never shifts when a message appears (UI-07). */}
      <div className="min-h-10" aria-live="polite">
        {feedback ? (
          <p
            role="status"
            className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            {feedback}
          </p>
        ) : null}
      </div>

      {editingId === "new" ? formEl : null}

      {loading ? (
        <p className="text-sm text-neutral-600">Loading contact desks…</p>
      ) : loadError ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900"
        >
          {loadError}
        </div>
      ) : desks.length === 0 ? (
        <p className="text-sm text-neutral-600">No desks yet. Add the first one.</p>
      ) : (
        <ul className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white">
          {desks.map((desk) => (
            <li key={desk.id} className="p-4" data-testid={`admin-desk-${desk.slug}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold text-neutral-950">
                    {desk.name}
                    {desk.is_demo_placeholder ? " · demo number" : ""}
                    {desk.active ? "" : " · hidden"}
                  </p>
                  <p className="text-xs text-neutral-600">
                    {desk.branch?.name ?? "Unknown branch"}
                    {desk.brand_category_slugs.length > 0
                      ? ` · ${desk.brand_category_slugs.join(", ")}`
                      : ""}
                  </p>
                  <p className="text-xs text-neutral-700">{channelSummary(desk)}</p>
                </div>
                {canManageDesk(desk.branch_id) ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => openEdit(desk)}
                      disabled={saving}
                      className="inline-flex min-h-9 disabled:opacity-50 items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit
                    </button>
                    {confirmDeleteId === desk.id ? (
                      <button
                        type="button"
                        onClick={() => void handleDelete(desk)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Confirm delete
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(desk.id)}
                        aria-label={`Delete ${desk.name}`}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-red-800"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Delete
                      </button>
                    )}
                  </div>
                ) : (
                  <span
                    data-testid={`desk-view-only-${desk.id}`}
                    className="text-xs font-medium text-neutral-500"
                  >
                    View only
                  </span>
                )}
              </div>
              {editingId === desk.id ? formEl : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
