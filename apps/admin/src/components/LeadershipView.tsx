import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Pencil, Plus, Save, Trash2, X } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { canAny } from "../lib/permissions";
import { slugify, uniqueSlug } from "../lib/slug";
import type {
  AdminLeadershipProfile,
  AdminLeadershipProfileInput,
  AdminMediaAsset,
  AdminMeResponse,
} from "../types/admin";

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
  photo_media_id: string;
  position: string;
  active: boolean;
}

const INPUT =
  "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950";

/** A slug no other profile uses (two leaders may share a published name). */

function emptyForm(position: number): ProfileFormState {
  return {
    name: "",
    slug: "",
    title: "",
    generation_label: "",
    photo_media_id: "",
    position: String(position),
    active: true,
  };
}

function toForm(profile: AdminLeadershipProfile): ProfileFormState {
  return {
    name: profile.name,
    slug: profile.slug,
    title: profile.title,
    generation_label: profile.generation_label ?? "",
    photo_media_id: profile.photo_media_id === null ? "" : String(profile.photo_media_id),
    position: String(profile.position),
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
  const [media, setMedia] = useState<AdminMediaAsset[]>([]);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | "new" | null>(null);
  const [form, setForm] = useState<ProfileFormState>(() => emptyForm(10));
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const [profilesResult, mediaResult] = await Promise.allSettled([
      api.listLeadershipProfiles(),
      api.listMediaAssets({ eligibleFor: "open_page" }),
    ]);
    if (profilesResult.status === "fulfilled") {
      setProfiles(profilesResult.value.leadership_profiles);
    } else {
      const err = profilesResult.reason;
      setLoadError(err instanceof AdminApiError ? err.message : "Unable to load leadership.");
    }
    if (mediaResult.status === "fulfilled") {
      setMedia(mediaResult.value.media_assets);
      setMediaError(null);
    } else {
      const err = mediaResult.reason;
      setMediaError(err instanceof AdminApiError ? err.message : "The photo library did not load.");
    }
    setLoading(false);
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  // Retry only the photo library, keeping any open draft.
  const reloadMedia = async () => {
    try {
      const res = await api.listMediaAssets({ eligibleFor: "open_page" });
      setMedia(res.media_assets);
      setMediaError(null);
    } catch (err) {
      setMediaError(err instanceof AdminApiError ? err.message : "The photo library did not load.");
    }
  };

  const openCreate = () => {
    const maxPosition = profiles.reduce((max, p) => Math.max(max, p.position), 0);
    setForm(emptyForm(maxPosition + 10));
    setEditingId("new");
    setFormError(null);
    setFeedback(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const position = Number.parseInt(form.position, 10);
    if (!Number.isInteger(position) || position < 0) {
      setFormError("Position must be a whole number, 0 or more.");
      return;
    }
    const photoId = form.photo_media_id ? Number.parseInt(form.photo_media_id, 10) : null;
    const payload: AdminLeadershipProfileInput = {
      name: form.name.trim(),
      slug: (form.slug.trim() || uniqueSlug(slugify(form.name), profiles)).toLowerCase(),
      title: form.title.trim(),
      generation_label: form.generation_label.trim() || null,
      photo_media_id: photoId,
      position,
      active: form.active,
    };
    setSaving(true);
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
  const photoMissingFromList =
    attachedPhoto && !media.some((asset) => asset.id === attachedPhoto.id) ? attachedPhoto : null;

  const formEl = (
    <form
      onSubmit={handleSubmit}
      data-testid="leadership-form"
      className="mt-4 space-y-4 rounded-xl border border-neutral-200 bg-neutral-50/80 p-5"
    >
      <div className="flex items-center justify-between gap-4 border-b border-neutral-200 pb-3">
        <h3 className="text-base font-bold text-neutral-950">
          {editingId === "new" ? "Add a leader" : "Edit leader"}
        </h3>
        <button
          type="button"
          onClick={() => setEditingId(null)}
          aria-label="Close leadership form"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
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
        <label className="space-y-1.5 text-sm sm:col-span-2">
          <span className="font-semibold text-neutral-800">Portrait (open-safe photos only)</span>
          <select
            aria-label="Portrait"
            value={form.photo_media_id}
            onChange={(e) => setForm((p) => ({ ...p, photo_media_id: e.target.value }))}
            className={INPUT}
          >
            <option value="">No photo (name and title only)</option>
            {photoMissingFromList ? (
              <option value={String(photoMissingFromList.id)}>
                {photoMissingFromList.alt_text} (currently attached
                {photoMissingFromList.open_page_safe ? "" : ", hidden: no longer open-safe"})
              </option>
            ) : null}
            {media.map((asset) => (
              <option key={asset.id} value={String(asset.id)}>
                {asset.alt_text} ({asset.object_key})
              </option>
            ))}
          </select>
        </label>
        {mediaError ? (
          <p
            className="flex flex-wrap items-center gap-2 text-xs text-amber-800 sm:col-span-2"
            data-testid="leadership-media-error"
          >
            <span>Could not load the photo library ({mediaError}). Your draft is kept.</span>
            <button
              type="button"
              onClick={() => void reloadMedia()}
              className="min-h-9 rounded-lg border border-neutral-300 bg-white px-3 font-semibold text-neutral-800"
            >
              Retry photos
            </button>
          </p>
        ) : null}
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
        <button
          type="submit"
          disabled={saving}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white active:scale-[0.97] disabled:opacity-60"
          style={{ backgroundColor: "var(--ambros-crimson)" }}
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );

  return (
    <section className="space-y-6" data-testid="leadership-view">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-2xl font-bold text-neutral-950">Leadership today</h2>
          <p className="max-w-2xl text-sm text-neutral-600">
            The ruled row after the founder story on the homepage. Use titles as published, and get
            Ambros's okay on every name and photo before production.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={openCreate}
            disabled={saving}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
            style={{ backgroundColor: "var(--ambros-crimson)" }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add a leader
          </button>
        )}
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
        <p className="text-sm text-neutral-600">Loading leadership…</p>
      ) : loadError ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900"
        >
          {loadError}
        </div>
      ) : profiles.length === 0 ? (
        <p className="text-sm text-neutral-600">
          No leaders listed. The homepage row stays hidden.
        </p>
      ) : (
        <ul className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white">
          {profiles.map((profile) => (
            <li key={profile.id} className="p-4" data-testid={`admin-leader-${profile.slug}`}>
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
                    <p className="text-xs text-neutral-600">
                      {profile.title}
                      {profile.generation_label ? ` · ${profile.generation_label}` : ""}
                      {profile.photo && !profile.photo.open_page_safe
                        ? " · photo hidden (not open-safe)"
                        : ""}
                    </p>
                  </div>
                </div>
                {canManage && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setForm(toForm(profile));
                        setEditingId(profile.id);
                        setFormError(null);
                      }}
                      disabled={saving}
                      className="inline-flex min-h-9 disabled:opacity-50 items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit
                    </button>
                    {confirmDeleteId === profile.id ? (
                      <button
                        type="button"
                        onClick={() => void handleDelete(profile)}
                        className="inline-flex min-h-9 items-center rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Confirm remove
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(profile.id)}
                        aria-label={`Remove ${profile.name}`}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-red-800"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Remove
                      </button>
                    )}
                  </div>
                )}
              </div>
              {editingId === profile.id ? formEl : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
