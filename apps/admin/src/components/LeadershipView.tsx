import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Pencil, Plus, Save, Trash2, X } from "lucide-react";
import { applyOrder, Button, IconButton, ReorderableList, useReplyOrder } from "../ui";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { canAny } from "../lib/permissions";
import { slugify, uniqueSlug } from "../lib/slug";
import type {
  AdminLeadershipProfile,
  AdminLeadershipProfileInput,
  AdminMeResponse,
} from "../types/admin";
import { nameHint } from "../lib/mediaAnswers";
import { PhotoPicker } from "./PhotoPicker";
import { ScreenHeader } from "./ScreenHeader";
import { usePhotoSaveHold } from "../lib/photoSaveHold";
import { PhotoSaveHoldNote } from "./PhotoSaveHoldNote";

interface LeadershipViewProps {
  api: AdminApiClient;
  /** /admin/me permissions; adding, editing and removing need ambros.leadership manage. */
  me?: Pick<AdminMeResponse, "permissions">;
}

interface ProfileFormState {
  name: string;
  slug: string;
  title: string;
  generation_label: string;
  photo_media_id: number | null;
  active: boolean;
}

const INPUT =
  "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950";

/** A slug no other profile uses (two leaders may share a published name). */

function emptyForm(): ProfileFormState {
  return {
    name: "",
    slug: "",
    title: "",
    generation_label: "",
    photo_media_id: null,
    active: true,
  };
}

function toForm(profile: AdminLeadershipProfile): ProfileFormState {
  return {
    name: profile.name,
    slug: profile.slug,
    title: profile.title,
    generation_label: profile.generation_label ?? "",
    photo_media_id: profile.photo_media_id,
    active: profile.active,
  };
}

/**
 * "Leadership today" (spec §2 item 4a), `ambros.leadership` only. Portraits come only
 * from open-safe media (no alcohol or tobacco, no supplier clearance, no minors); the API
 * refuses anything else with 422 and drops a portrait from the public row once it is flagged.
 * Every name and photo needs Ambros's okay before production.
 */
export function LeadershipView({ api, me }: LeadershipViewProps) {
  const canManage = !me?.permissions || canAny(me, "ambros.leadership", "manage");
  const [profiles, setProfiles] = useState<AdminLeadershipProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | "new" | null>(null);
  // Counts new drafts (see openCreate).
  const [draftCount, setDraftCount] = useState(0);
  const [form, setForm] = useState<ProfileFormState>(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Late replies never overwrite newer changes (one rule for every list screen).
  const replies = useReplyOrder();

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const result = await replies.loadLatest("*", () => api.listLeadershipProfiles());
    // A newer load owns the list (and its loading state).
    if (result === null) return;
    if (result.ok) {
      setProfiles(result.value.leadership_profiles);
    } else {
      const err = result.error;
      setLoadError(err instanceof AdminApiError ? err.message : "Unable to load leadership.");
    }
    setLoading(false);
  }, [api, replies]);

  useEffect(() => {
    void load();
  }, [load]);

  // After a list_changed answer: reload only the list, without the loading state, so the
  // conflict message and the rest of the screen stay up. A
  // failed reload is reported by the list.
  const refreshProfiles = useCallback(
    () =>
      replies.refreshLatest(
        "list",
        () => api.listLeadershipProfiles(),
        (res) => setProfiles(res.leadership_profiles),
      ),
    [api, replies],
  );

  // New leaders go to the end of the row (the API places them); staff reorder with the arrows.
  const openCreate = () => {
    // A new draft is a new record to its portrait field: a photo still uploading for the last one
    // never fills it.
    setDraftCount((n) => n + 1);
    setForm(emptyForm());
    setEditingId("new");
    setFormError(null);
    setFeedback(null);
  };

  const photoHold = usePhotoSaveHold();
  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // A new portrait still uploading (or being checked): Save waits for it.
    if (photoHold.holding) return;
    setFormError(null);
    const photoId = form.photo_media_id;
    const payload: AdminLeadershipProfileInput = {
      name: form.name.trim(),
      slug: (form.slug.trim() || uniqueSlug(slugify(form.name), profiles)).toLowerCase(),
      title: form.title.trim(),
      generation_label: form.generation_label.trim() || null,
      photo_media_id: photoId,
      active: form.active,
    };
    setSaving(true);
    // Only a request that is really sent takes a ticket (validation above may stop here).
    replies.begin("write");
    try {
      if (editingId === "new") {
        await api.createLeadershipProfile(payload);
        setFeedback(`Added ${payload.name}.`);
      } else if (typeof editingId === "number") {
        await api.updateLeadershipProfile(editingId, payload);
        setFeedback(`Saved ${payload.name}.`);
      }
      setEditingId(null);
      await load();
    } catch (err) {
      setFormError(err instanceof AdminApiError ? err.message : "Could not save this profile.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (profile: AdminLeadershipProfile) => {
    replies.begin("write");
    try {
      await api.deleteLeadershipProfile(profile.id);
      setConfirmDeleteId(null);
      setFeedback(`Removed ${profile.name}.`);
      await load();
    } catch (err) {
      setFeedback(err instanceof AdminApiError ? err.message : "Could not remove this profile.");
    }
  };

  const editing = typeof editingId === "number" ? profiles.find((p) => p.id === editingId) : null;
  const attachedPhoto = editing?.photo ?? null;

  const formEl = (
    <form
      onSubmit={handleSubmit}
      data-testid="leadership-form"
      className="mt-4 space-y-4 rounded-xl border border-neutral-200 bg-neutral-50/80 p-5"
    >
      <div className="flex items-center justify-between gap-4 border-b border-neutral-200 pb-3">
        <h2 className="text-base font-bold text-neutral-950">
          {editingId === "new" ? "Add a leader" : "Edit leader"}
        </h2>
        <IconButton
          label="Close leadership form"
          icon={<X className="h-4 w-4" aria-hidden="true" />}
          onClick={() => setEditingId(null)}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Name</span>
          <input
            required
            maxLength={80}
            value={form.name}
            onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
            className={INPUT}
          />
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Title (as published)</span>
          <input
            required
            maxLength={120}
            value={form.title}
            onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
            className={INPUT}
          />
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="font-semibold text-neutral-800">Generation label (optional)</span>
          <input
            maxLength={40}
            value={form.generation_label}
            onChange={(e) => setForm((p) => ({ ...p, generation_label: e.target.value }))}
            placeholder="e.g. Third generation"
            className={INPUT}
          />
        </label>
        <div className="sm:col-span-2">
          <PhotoPicker
            api={api}
            slot="leadership"
            label="Portrait"
            help="Only photos that are safe for open pages: no alcohol or tobacco, nobody under 21."
            noneText="No photo (name and title only)"
            value={form.photo_media_id}
            onChange={(id) => setForm((p) => ({ ...p, photo_media_id: id }))}
            recordKey={editingId === "new" || editingId === null ? `new-${draftCount}` : editingId}
            onCheckingChange={photoHold.track("portrait")}
            testId="leadership-portrait"
            altHint={nameHint(form.name, "Portrait of {name}")}
          />
        </div>
        {attachedPhoto && !attachedPhoto.open_page_safe ? (
          <p
            className="text-xs text-amber-800 sm:col-span-2"
            data-testid="leadership-photo-warning"
          >
            The attached portrait is hidden on the public site (
            {attachedPhoto.open_page_refusal_reasons.join(", ")}).
          </p>
        ) : null}
        <label className="flex items-center gap-2.5 text-sm font-semibold text-neutral-800">
          <input
            type="checkbox"
            checked={form.active}
            onChange={(e) => setForm((p) => ({ ...p, active: e.target.checked }))}
          />
          <span>Visible in "Leadership today"</span>
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4">
        <div className="min-w-0 flex-1" aria-live="polite">
          {formError ? (
            <p
              role="alert"
              data-testid="leadership-form-error"
              className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-900"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              {formError}
            </p>
          ) : null}
        </div>
        <PhotoSaveHoldNote reason={photoHold.reason} />
        <Button
          type="submit"
          variant="primary"
          loading={saving}
          loadingLabel="Saving…"
          disabled={photoHold.holding}
          icon={<Save className="h-4 w-4" aria-hidden="true" />}
        >
          Save
        </Button>
      </div>
    </form>
  );

  return (
    <section className="space-y-6" data-testid="leadership-view">
      <ScreenHeader
        section="leadership"
        note="Use titles as published, and get Ambros's okay on every name and photo before going live."
        actions={
          canManage ? (
            <Button
              variant="primary"
              onClick={openCreate}
              disabled={saving}
              icon={<Plus className="h-4 w-4" aria-hidden="true" />}
            >
              Add a leader
            </Button>
          ) : undefined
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
        <p className="text-sm text-neutral-600">Loading leadership…</p>
      ) : loadError ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900"
        >
          {loadError}
        </div>
      ) : (
        <div className="space-y-2">
          {canManage && profiles.length > 1 ? (
            <p className="text-sm text-neutral-600">
              The homepage shows leaders in this order. Use the arrows to move someone; each change
              saves right away.
            </p>
          ) : null}
          <ReorderableList
            items={profiles}
            getId={(profile) => profile.id}
            getLabel={(profile) => profile.name}
            label="Leadership order"
            canReorder={canManage}
            onReorder={async (ids, previousIds) => {
              const ticket = replies.begin("order");
              const res = await api.reorderLeadershipProfiles(ids, previousIds);
              if (!replies.isCurrent(ticket)) return;
              const saved = res.leadership_profiles.map((profile) => profile.id);
              // Apply the order to the list as it is now: a leader removed or added while the
              // request was out stays removed or added.
              setProfiles((prev) => applyOrder(prev, saved, (profile) => profile.id));
            }}
            emptyState={
              <p className="text-sm text-neutral-600">
                No leaders listed. The homepage row stays hidden.
              </p>
            }
            onListChanged={refreshProfiles}
            itemTestId={(profile) => `admin-leader-${profile.slug}`}
            renderBelow={(profile) =>
              editingId === profile.id ? <div className="px-4 pb-4">{formEl}</div> : null
            }
            renderItem={(profile) => (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  {profile.photo?.url ? (
                    <img
                      src={profile.photo.url}
                      alt=""
                      className="h-12 w-12 shrink-0 rounded object-cover"
                    />
                  ) : null}
                  <div className="min-w-0">
                    <p className="font-semibold text-neutral-950">
                      {profile.name}
                      {profile.active ? "" : " · hidden"}
                    </p>
                    <p className="text-sm text-neutral-600">
                      {profile.title}
                      {profile.generation_label ? ` · ${profile.generation_label}` : ""}
                      {profile.photo && !profile.photo.open_page_safe
                        ? " · photo hidden (not open-safe)"
                        : ""}
                    </p>
                  </div>
                </div>
                {canManage && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      onClick={() => {
                        setForm(toForm(profile));
                        setEditingId(profile.id);
                        setFormError(null);
                      }}
                      aria-label={`Edit ${profile.name}`}
                      disabled={saving}
                      icon={<Pencil className="h-4 w-4" aria-hidden="true" />}
                    >
                      Edit
                    </Button>
                    {confirmDeleteId === profile.id ? (
                      <Button variant="danger" onClick={() => void handleDelete(profile)}>
                        Confirm remove
                      </Button>
                    ) : (
                      <Button
                        onClick={() => setConfirmDeleteId(profile.id)}
                        aria-label={`Remove ${profile.name}`}
                        className="text-red-800"
                        icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}
          />
        </div>
      )}
    </section>
  );
}
