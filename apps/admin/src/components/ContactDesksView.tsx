import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Mail,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { mailtoHref, telHref } from "@ambros/contact-links";
import { namesForSlugs } from "../lib/contentLists";
import { canForBranch } from "../lib/permissions";
import { applyOrder, Badge, Button, ReorderableList, useReplyOrder } from "../ui";
import { slugify } from "../lib/slug";
import type {
  AdminContactDesk,
  AdminContactDeskInput,
  AdminContactDesksResponse,
  AdminMeResponse,
} from "../types/admin";
import { ScreenHeader } from "./ScreenHeader";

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
  active: boolean;
  is_demo_placeholder: boolean;
}

const INPUT =
  "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950";

function emptyForm(branchId: number | null): DeskFormState {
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
    active: desk.active,
    is_demo_placeholder: desk.is_demo_placeholder,
  };
}

/**
 * Applies a reload to one island without touching other islands' newer order: the island takes
 * its desks from the reload; a desk the reload now places on this island leaves the island it
 * was shown on; a desk that left this island for another moves to the end of that island.
 */
function reconcileIsland(
  current: AdminContactDesk[],
  branchId: number,
  reloaded: AdminContactDesk[],
): AdminContactDesk[] {
  const fresh = reloaded.filter((desk) => desk.branch_id === branchId);
  const freshIds = new Set(fresh.map((desk) => desk.id));
  const shownHere = new Set(
    current.filter((desk) => desk.branch_id === branchId).map((desk) => desk.id),
  );
  const leftForElsewhere = reloaded.filter(
    (desk) => desk.branch_id !== branchId && shownHere.has(desk.id),
  );
  let next = replaceIsland(
    current.filter((desk) => desk.branch_id === branchId || !freshIds.has(desk.id)),
    branchId,
    fresh,
  );
  for (const desk of leftForElsewhere) {
    const island = next.filter((other) => other.branch_id === desk.branch_id);
    next = replaceIsland(next, desk.branch_id, [...island, desk]);
  }
  return next;
}

/** Puts `desks` in place of one island's desks, where that island's block was. */
function replaceIsland(
  all: AdminContactDesk[],
  branchId: number,
  desks: AdminContactDesk[],
): AdminContactDesk[] {
  const at = all.findIndex((desk) => desk.branch_id === branchId);
  const others = all.filter((desk) => desk.branch_id !== branchId);
  const insertAt = at < 0 ? others.length : at;
  return [...others.slice(0, insertAt), ...desks, ...others.slice(insertAt)];
}

const CHANNEL_LINK =
  "inline-flex min-h-11 items-center gap-1.5 rounded-lg px-1 text-sm font-semibold text-neutral-900 underline decoration-neutral-300 underline-offset-4 hover:decoration-neutral-900 [overflow-wrap:anywhere]";

/** One tap to call or write: the phone, main line and email as tel: and mailto: links (W1). */
function DeskChannels({ desk }: { desk: AdminContactDesk }) {
  const phoneHref = telHref(desk.phone);
  const mainHref = desk.uses_main_line ? telHref(desk.main_line_phone) : null;
  const emailHref = mailtoHref(desk.email);
  const hasAny = desk.phone || desk.whatsapp_e164 || desk.email || desk.uses_main_line;
  if (!hasAny) {
    return (
      <p className="text-sm text-neutral-600">No phone or email yet (the desk shows text only).</p>
    );
  }
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-x-3"
      data-testid={`desk-channels-${desk.id}`}
    >
      {desk.phone ? (
        phoneHref ? (
          <a
            href={phoneHref}
            className={CHANNEL_LINK}
            aria-label={`Call ${desk.name}: ${desk.phone}`}
          >
            <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
            {desk.phone}
          </a>
        ) : (
          <span className="text-sm text-neutral-700">Phone: {desk.phone}</span>
        )
      ) : null}
      {desk.uses_main_line ? (
        mainHref ? (
          <a
            href={mainHref}
            className={CHANNEL_LINK}
            aria-label={`Call the main line for ${desk.name}: ${desk.main_line_phone}`}
          >
            <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
            Main line {desk.main_line_phone}
          </a>
        ) : desk.main_line_phone ? (
          // A stored number that isn't a callable phone number: show it as typed, no link.
          <span className="text-sm text-neutral-700">Main line: {desk.main_line_phone}</span>
        ) : (
          <span className="text-sm text-neutral-700">Main line (the island has no phone yet)</span>
        )
      ) : null}
      {desk.email ? (
        emailHref ? (
          <a
            href={emailHref}
            className={CHANNEL_LINK}
            aria-label={`Email ${desk.name}: ${desk.email}`}
          >
            <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
            {desk.email}
          </a>
        ) : (
          <span className="text-sm text-neutral-700 [overflow-wrap:anywhere]">
            Email: {desk.email}
          </span>
        )
      ) : null}
      {desk.whatsapp_e164 ? (
        <span className="text-sm text-neutral-700">WhatsApp {desk.whatsapp_e164}</span>
      ) : null}
    </div>
  );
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
  const [form, setForm] = useState<DeskFormState>(() => emptyForm(null));
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Late replies never overwrite newer changes (one rule for every list screen). Each island is
  // its own list ("island:<id>"); a full load or a desk write touches them all ("*"). The tickets
  // live here, so they survive Refresh remounting the island lists.
  const replies = useReplyOrder();

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const result = await replies.loadLatest("*", () => api.listContactDesks());
    // A newer load owns the desks (and the loading state).
    if (result === null) return;
    if (result.ok) {
      setData(result.value);
    } else {
      setLoadError(
        result.error instanceof AdminApiError
          ? result.error.message
          : "Unable to load contact desks right now.",
      );
    }
    setLoading(false);
  }, [api, replies]);

  useEffect(() => {
    void load();
  }, [load]);

  // After a list_changed answer on one island: reload, but apply it to that island (and any
  // desk that crossed to or from it), so another island's newer order is never overwritten by
  // an older snapshot. No loading state, so the conflict message stays up; a failed reload is
  // reported by the list.
  const refreshIsland = useCallback(
    (branchId: number) =>
      replies.refreshLatest(
        `island:${branchId}`,
        () => api.listContactDesks(),
        (res) =>
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  contact_desks: reconcileIsland(prev.contact_desks, branchId, res.contact_desks),
                }
              : res,
          ),
      ),
    [api, replies],
  );

  const desks = useMemo(() => data?.contact_desks ?? [], [data]);
  // Desks are ordered per island: one list per island, in the API's island order.
  const islands = useMemo(() => {
    const groups = new Map<number, { name: string; desks: AdminContactDesk[] }>();
    for (const desk of desks) {
      const group = groups.get(desk.branch_id) ?? {
        name: desk.branch?.name ?? "Unknown island",
        desks: [],
      };
      group.desks.push(desk);
      groups.set(desk.branch_id, group);
    }
    // Islands this person edits stay listed with no desks, so an island emptied by a reload
    // keeps its list (and any conflict message) on screen, in its place in the API's island
    // order: right after the island before it, or first.
    const ordered = [...groups.entries()].map(([branchId, group]) => ({ branchId, ...group }));
    const branchOrder = data?.branches ?? [];
    branchOrder.forEach((branch, index) => {
      if (groups.has(branch.id)) return;
      const before = branchOrder
        .slice(0, index)
        .reverse()
        .map((earlier) => ordered.findIndex((island) => island.branchId === earlier.id))
        .find((at) => at >= 0);
      const empty = { branchId: branch.id, name: branch.name, desks: [] as AdminContactDesk[] };
      ordered.splice(before === undefined ? 0 : before + 1, 0, empty);
      groups.set(branch.id, empty);
    });
    // Islands this person edits follow the API's island order, even after a reload moved a
    // desk onto an island that had none (its block was added at the end). Other islands keep
    // their places.
    const rank = new Map(branchOrder.map((branch, index) => [branch.id, index]));
    const slots = ordered
      .map((island, index) => (rank.has(island.branchId) ? index : -1))
      .filter((index) => index >= 0);
    const editable = slots
      .map((index) => ordered[index]!)
      .sort((a, b) => rank.get(a.branchId)! - rank.get(b.branchId)!);
    slots.forEach((slot, i) => {
      ordered[slot] = editable[i]!;
    });
    return ordered;
  }, [desks, data?.branches]);

  const saveIslandOrder = async (branchId: number, ids: number[], previousIds: number[]) => {
    const ticket = replies.begin("order", `island:${branchId}`);
    const res = await api.reorderContactDesks(branchId, ids, previousIds);
    if (!replies.isCurrent(ticket)) return;
    const saved = res.contact_desks.map((desk) => desk.id);
    // Apply the order to the island as it is now: a desk moved to another island, added or
    // deleted while the request was out keeps that change.
    setData((prev) => {
      if (!prev) return prev;
      const island = prev.contact_desks.filter((desk) => desk.branch_id === branchId);
      return {
        ...prev,
        contact_desks: replaceIsland(
          prev.contact_desks,
          branchId,
          applyOrder(island, saved, (desk) => desk.id),
        ),
      };
    });
  };
  const branches = data?.branches ?? [];
  const canManageDesk = (branchId: number | null) =>
    !me?.permissions || canForBranch(me, "ambros.contact_desks", "manage", branchId);
  const manageableBranches = branches.filter((b) => canManageDesk(b.id));
  const categories = data?.brand_categories ?? [];
  const selectedBranch = branches.find((b) => String(b.id) === form.branch_id) ?? null;

  // A new desk goes to the end of its island's list (the API places it).
  const openCreate = () => {
    setForm(emptyForm(manageableBranches[0]?.id ?? null));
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
      active: form.active,
      is_demo_placeholder: form.is_demo_placeholder,
    };

    setSaving(true);
    // Only a request that is really sent takes a ticket (validation above may stop here).
    replies.begin("write", "*");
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
    replies.begin("write", "*");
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
        <h2 className="text-base font-bold text-neutral-950">
          {editingId === "new" ? "New contact desk" : "Edit contact desk"}
        </h2>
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
      <ScreenHeader
        section="contact_desks"
        note={
          <>
            They show on the Contact page and under the matching Brands sections, as text only.
            {data && !data.can_manage_all_branches
              ? " You can manage your own island's desks."
              : ""}
          </>
        }
        actions={
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Refresh
            </button>
            {manageableBranches.length > 0 && (
              <button
                type="button"
                onClick={openCreate}
                disabled={saving}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
                style={{ backgroundColor: "var(--ambros-crimson)" }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                New desk
              </button>
            )}
          </div>
        }
      />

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
      ) : islands.length === 0 ? (
        <p className="text-sm text-neutral-600">No desks yet. Add the first one.</p>
      ) : (
        <div className="space-y-6">
          {islands.map((island) => (
            <section
              key={island.branchId}
              className="space-y-2"
              aria-labelledby={`desk-island-${island.branchId}`}
              data-testid={`desk-island-${island.branchId}`}
            >
              <div className="space-y-0.5">
                <h2
                  id={`desk-island-${island.branchId}`}
                  className="text-base font-bold text-neutral-950"
                >
                  {island.name}
                </h2>
                {canManageDesk(island.branchId) && island.desks.length > 1 ? (
                  <p className="text-sm text-neutral-600">
                    Desks show on the site in this order. Use the arrows to move one; each change
                    saves right away.
                  </p>
                ) : null}
              </div>
              <ReorderableList
                items={island.desks}
                getId={(desk) => desk.id}
                getLabel={(desk) => desk.name}
                label={`${island.name} desks order`}
                canReorder={canManageDesk(island.branchId)}
                onReorder={(ids, previousIds) => saveIslandOrder(island.branchId, ids, previousIds)}
                onListChanged={() => refreshIsland(island.branchId)}
                savedMessage={`${island.name} order saved.`}
                emptyState={
                  <p className="text-sm text-neutral-600">No desks on this island yet.</p>
                }
                itemTestId={(desk) => `admin-desk-${desk.slug}`}
                renderBelow={(desk) =>
                  editingId === desk.id ? <div className="px-4 pb-4">{formEl}</div> : null
                }
                renderItem={(desk) => (
                  <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                    <div className="min-w-0 flex-1 space-y-1 md:min-w-[260px]" data-list-content>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-neutral-950 [overflow-wrap:anywhere]">
                          {desk.name}
                        </p>
                        {desk.is_demo_placeholder ? (
                          <Badge tone="warning">Demo number</Badge>
                        ) : null}
                        {desk.active ? null : <Badge>Hidden</Badge>}
                      </div>
                      <p className="text-sm text-neutral-600">
                        {[
                          desk.branch?.name ?? "Island not set",
                          desk.brand_category_slugs.length > 0
                            ? namesForSlugs(
                                desk.brand_category_slugs,
                                data?.brand_categories ?? [],
                              ).join(", ")
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <DeskChannels desk={desk} />
                    </div>
                    {canManageDesk(desk.branch_id) ? (
                      <div className="flex min-w-0 flex-wrap gap-2">
                        <Button
                          onClick={() => openEdit(desk)}
                          aria-label={`Edit ${desk.name}`}
                          disabled={saving}
                          icon={<Pencil className="h-4 w-4" aria-hidden="true" />}
                        >
                          Edit
                        </Button>
                        {confirmDeleteId === desk.id ? (
                          <Button variant="danger" onClick={() => void handleDelete(desk)}>
                            Confirm delete
                          </Button>
                        ) : (
                          <Button
                            onClick={() => setConfirmDeleteId(desk.id)}
                            aria-label={`Delete ${desk.name}`}
                            className="text-red-800"
                            icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                          >
                            Delete
                          </Button>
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
                )}
              />
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
