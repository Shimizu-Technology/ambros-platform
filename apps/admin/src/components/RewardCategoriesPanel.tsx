import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, Pencil, Plus, RefreshCw, Tags, Trash2 } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminRewardCategory } from "../types/admin";
import {
  applyOrder,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  InlineStatus,
  ReorderableList,
  TextInput,
  Toggle,
  useReplyOrder,
  useUnsavedChangesWarning,
} from "../ui";

/**
 * The Rewards shop's categories (slice C1-Shop): the "Shop all" rows members see on Current Guam,
 * in this order. Staff add one, rename it, move it with the arrows, or hide it. The web address is
 * made from the first name and never changes, so links keep working after a rename.
 *
 * "New this week" (from each item's New setting) and "All" aren't stored rows, so they aren't
 * listed. Prize drawings is built in: it can be renamed or hidden, never deleted. A category any
 * item uses can't be deleted either: the screen says so and offers Hide, and the server checks
 * again.
 */
const NAME_MAX = 40;

interface CategoryForm {
  name: string;
  active: boolean;
}

const EMPTY_FORM: CategoryForm = { name: "", active: true };

function message(err: unknown, fallback: string) {
  return err instanceof AdminApiError ? err.message : fallback;
}

function itemCount(count: number) {
  return count === 1 ? "1 item" : `${count} items`;
}

/** Why a category in use can't be deleted (the server sends the same words). */
function inUseMessage(category: AdminRewardCategory): string {
  if (category.system)
    return "Prize drawings is built in, so it can't be deleted. You can rename it or hide it.";
  const uses = category.item_count === 1 ? "1 item uses" : `${category.item_count} items use`;
  return `${uses} this category, so it can't be deleted. Hide it instead: members stop seeing the row and nothing is lost. Or move the items to another category first.`;
}

export function RewardCategoriesPanel({
  api,
  canManage,
  onDirtyChange,
}: {
  api: AdminApiClient;
  canManage: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [categories, setCategories] = useState<AdminRewardCategory[]>([]);
  const [serverManage, setServerManage] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Late replies never overwrite newer changes (the rule every reorderable list shares).
  const replies = useReplyOrder();
  const [reordering, setReordering] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const result = await replies.loadLatest("*", () => api.listRewardCategories());
    if (result === null) return;
    if (result.ok) {
      setCategories(result.value.reward_categories);
      setServerManage(result.value.can_manage);
    } else {
      setLoadError(message(result.error, "We couldn't load the categories."));
    }
    setLoading(false);
  }, [api, replies]);
  useEffect(() => {
    void load();
  }, [load]);
  const refreshList = useCallback(
    () =>
      replies.refreshLatest(
        "list",
        () => api.listRewardCategories(),
        (res) => setCategories(res.reward_categories),
      ),
    [api, replies],
  );

  const manage = canManage && serverManage;
  const [editingId, setEditingId] = useState<number | "new" | null>(null);
  const [form, setForm] = useState<CategoryForm>(EMPTY_FORM);
  const [opened, setOpened] = useState<CategoryForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rowNote, setRowNote] = useState<{ id: number; text: string } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AdminRewardCategory | null>(null);
  const [pendingEdit, setPendingEdit] = useState<AdminRewardCategory | "new" | "close" | null>(
    null,
  );

  const dirty =
    editingId !== null &&
    (form.name.trim() !== opened.name.trim() || form.active !== opened.active);
  useUnsavedChangesWarning(dirty);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  function open(category: AdminRewardCategory | "new") {
    const initial =
      category === "new" ? EMPTY_FORM : { name: category.name, active: category.active };
    setEditingId(category === "new" ? "new" : category.id);
    setForm(initial);
    setOpened(initial);
    setFormError(null);
    setNotice(null);
    setRowNote(null);
  }

  /** Opening another category (or closing) with unsaved changes asks first. */
  function requestOpen(next: AdminRewardCategory | "new" | "close") {
    if (saving) return;
    if (dirty) {
      setPendingEdit(next);
      return;
    }
    if (next === "close") setEditingId(null);
    else open(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // One change at a time: a Hide or Delete still out would race this save's reply.
    if (saving || busyId !== null || editingId === null) return;
    const name = form.name.trim();
    if (!name) {
      setFormError("Give the category a name, like “Drinkware”.");
      return;
    }
    setSaving(true);
    setFormError(null);
    replies.begin("write");
    try {
      if (editingId === "new") {
        const res = await api.createRewardCategory({ name, active: form.active });
        // A Refresh may already have brought it in: replace it then, never list it twice.
        setCategories((prev) =>
          prev.some((c) => c.id === res.reward_category.id)
            ? prev.map((c) => (c.id === res.reward_category.id ? res.reward_category : c))
            : [...prev, res.reward_category],
        );
        setNotice(
          `Added ${res.reward_category.name}. It's at the end of the list: move it with the arrows.`,
        );
      } else {
        const changes: Partial<CategoryForm> = {};
        if (name !== opened.name.trim()) changes.name = name;
        if (form.active !== opened.active) changes.active = form.active;
        const res = await api.updateRewardCategory(editingId, changes);
        setCategories((prev) =>
          prev.map((c) => (c.id === res.reward_category.id ? res.reward_category : c)),
        );
        setNotice(`Saved ${res.reward_category.name}.`);
      }
      setEditingId(null);
    } catch (err) {
      setFormError(message(err, "We couldn't save the category. Try again."));
    } finally {
      setSaving(false);
    }
  }

  async function setShown(category: AdminRewardCategory, active: boolean) {
    // One change at a time: a rename, a reorder or another row's change is still saving.
    if (saving || busyId !== null || reordering) return;
    setBusyId(category.id);
    setRowNote(null);
    setNotice(null);
    replies.begin("write");
    try {
      const res = await api.updateRewardCategory(category.id, { active });
      setCategories((prev) =>
        prev.map((c) => (c.id === res.reward_category.id ? res.reward_category : c)),
      );
      // The rename form open on this row follows, unless staff already changed its toggle.
      if (editingId === category.id) {
        const was = opened.active;
        setOpened((prev) => ({ ...prev, active }));
        setForm((prev) => (prev.active === was ? { ...prev, active } : prev));
      }
      setNotice(
        active
          ? `${category.name} shows to members again.`
          : `${category.name} is hidden. Its items still show under All.`,
      );
    } catch (err) {
      setRowNote({ id: category.id, text: message(err, "We couldn't change it. Try again.") });
    } finally {
      setBusyId(null);
    }
  }

  function askDelete(category: AdminRewardCategory) {
    setNotice(null);
    if (category.in_use) {
      setRowNote({ id: category.id, text: inUseMessage(category) });
      return;
    }
    setRowNote(null);
    setConfirmDelete(category);
  }

  async function remove(category: AdminRewardCategory) {
    if (saving || busyId !== null || reordering) return;
    setBusyId(category.id);
    replies.begin("write");
    try {
      await api.deleteRewardCategory(category.id);
      setCategories((prev) => prev.filter((c) => c.id !== category.id));
      if (editingId === category.id) setEditingId(null);
      setNotice(`Deleted ${category.name}.`);
    } catch (err) {
      // An item was given this category meanwhile: the server says to hide it instead.
      setRowNote({ id: category.id, text: message(err, "We couldn't delete the category.") });
      void refreshList().catch(() => undefined);
    } finally {
      setConfirmDelete(null);
      setBusyId(null);
    }
  }

  // One request per move; the API refuses a stale list with list_changed.
  async function saveOrder(ids: number[], previousIds: number[]) {
    setNotice(null);
    setRowNote(null);
    setReordering(true);
    const ticket = replies.begin("order");
    try {
      const res = await api.reorderRewardCategories(ids, previousIds);
      if (!replies.isCurrent(ticket)) return;
      const saved = new Map(res.reward_categories.map((c) => [c.id, c.sort_order]));
      setCategories((prev) =>
        applyOrder(
          prev,
          res.reward_categories.map((c) => c.id),
          (c) => c.id,
          (c) => ({ ...c, sort_order: saved.get(c.id) ?? c.sort_order }),
        ),
      );
    } finally {
      setReordering(false);
    }
  }

  const editor = (title: string) => (
    <form
      onSubmit={(e) => void submit(e)}
      aria-label={title}
      className="space-y-4 rounded-xl border border-hairline bg-white p-4 sm:p-5"
      data-testid="reward-category-editor"
    >
      <fieldset disabled={saving} className="space-y-4">
        <Field
          label="Category name"
          help="Members see this as a row in Shop all, like “Drinkware”."
        >
          <TextInput
            maxLength={NAME_MAX}
            value={form.name}
            onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
          />
        </Field>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span
            id={`category-shown-${editingId}`}
            className="text-sm font-semibold text-neutral-800"
          >
            Members can see this row
          </span>
          <Toggle
            labelledBy={`category-shown-${editingId}`}
            checked={form.active}
            onText="Shown"
            offText="Hidden"
            onChange={(next) => setForm((prev) => ({ ...prev, active: next }))}
          />
        </div>
      </fieldset>
      {formError ? <InlineStatus tone="error">{formError}</InlineStatus> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-neutral-200 pt-4 sm:flex-row sm:justify-end">
        <Button disabled={saving} onClick={() => requestOpen("close")} fullWidthOnMobile>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          loading={saving}
          loadingLabel="Saving…"
          fullWidthOnMobile
        >
          {editingId === "new" ? "Add category" : "Save category"}
        </Button>
      </div>
    </form>
  );

  return (
    <div className="space-y-4" data-testid="reward-categories-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-[15px] text-neutral-700">
          These are the rows members see under Shop all, in this order. “New this week” always comes
          first and “All” last. A category that items use can be hidden but not deleted.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button icon={<RefreshCw className="h-4 w-4" />} onClick={() => void load()}>
            Refresh
          </Button>
          {manage ? (
            <Button
              variant="primary"
              icon={<Plus className="h-4 w-4" />}
              onClick={() => requestOpen("new")}
            >
              New category
            </Button>
          ) : null}
        </div>
      </div>

      {manage && editingId === "new" ? editor("New category") : null}
      {notice ? <InlineStatus tone="success">{notice}</InlineStatus> : null}
      {loadError ? (
        <InlineStatus tone="error" action={<Button onClick={() => void load()}>Try again</Button>}>
          {loadError}
        </InlineStatus>
      ) : null}

      {loading && categories.length === 0 ? (
        <p className="rounded-xl border border-hairline bg-white p-8 text-center text-sm text-neutral-600">
          Loading categories…
        </p>
      ) : (
        <div className="space-y-2">
          {manage && categories.length > 1 ? (
            <p className="text-sm text-neutral-600">
              Use the arrows to move a category. Each move saves right away.
            </p>
          ) : null}
          <ReorderableList
            items={categories}
            getId={(c) => c.id}
            getLabel={(c) => c.name}
            label="Category order"
            canReorder={manage}
            locked={busyId !== null || saving}
            onReorder={saveOrder}
            onListChanged={refreshList}
            itemTestId={(c) => `reward-category-row-${c.slug}`}
            emptyState={
              <EmptyState icon={<Tags className="h-6 w-6" />}>No categories yet.</EmptyState>
            }
            renderItem={(category) => {
              // Row buttons wait while the rename form saves, so replies can't cross.
              const busy = busyId !== null || reordering || saving;
              return (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-neutral-950">
                      <span className="break-words">{category.name}</span>
                      {category.active ? null : <Badge>Hidden</Badge>}
                      {category.system ? <Badge>Built in</Badge> : null}
                    </p>
                    <p className="text-sm text-neutral-600" data-testid="reward-category-count">
                      {itemCount(category.item_count)}
                      {category.system ? " · Prize drawings only" : ""}
                    </p>
                  </div>
                  {manage ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        icon={<Pencil className="h-4 w-4" />}
                        disabled={saving || busy}
                        onClick={() => requestOpen(category)}
                        aria-label={`Rename ${category.name}`}
                      >
                        Rename
                      </Button>
                      <Button
                        icon={
                          category.active ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )
                        }
                        loading={busyId === category.id}
                        disabled={busy}
                        onClick={() => void setShown(category, !category.active)}
                        aria-label={`${category.active ? "Hide" : "Show"} ${category.name}`}
                      >
                        {category.active ? "Hide" : "Show"}
                      </Button>
                      {category.system ? null : (
                        <Button
                          variant="danger"
                          icon={<Trash2 className="h-4 w-4" />}
                          disabled={busy}
                          onClick={() => askDelete(category)}
                          aria-label={`Delete ${category.name}`}
                        >
                          Delete
                        </Button>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            }}
            renderBelow={(category) => (
              <>
                {rowNote?.id === category.id ? (
                  <div className="pt-3" data-testid="reward-category-note">
                    <InlineStatus
                      tone="error"
                      action={
                        manage && category.active && category.in_use && !category.system ? (
                          <Button
                            disabled={busyId !== null || reordering || saving}
                            onClick={() => void setShown(category, false)}
                          >
                            Hide it
                          </Button>
                        ) : undefined
                      }
                    >
                      {rowNote.text}
                    </InlineStatus>
                  </div>
                ) : null}
                {manage && editingId === category.id ? (
                  <div className="pt-3">{editor(`Rename ${category.name}`)}</div>
                ) : null}
              </>
            )}
          />
        </div>
      )}

      <ConfirmDialog
        open={confirmDelete !== null}
        title={`Delete ${confirmDelete?.name ?? "this category"}?`}
        message="No items use it, so nothing is lost. Members stop seeing the row right away."
        confirmLabel="Delete category"
        busy={busyId !== null}
        busyLabel="Deleting…"
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (confirmDelete) void remove(confirmDelete);
        }}
      />
      <ConfirmDialog
        open={pendingEdit !== null}
        title="Leave without saving?"
        message="Your changes to this category haven't been saved. If you leave now, they're lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        onCancel={() => setPendingEdit(null)}
        onConfirm={() => {
          const next = pendingEdit;
          setPendingEdit(null);
          if (next === "close") setEditingId(null);
          else if (next) open(next);
        }}
      />
    </div>
  );
}
