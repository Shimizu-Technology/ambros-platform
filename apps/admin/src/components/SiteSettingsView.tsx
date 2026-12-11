import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Eye, RefreshCw, Save } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminHomepageSettings, AdminHomepageUpdateInput } from "../types/admin";
import { HeroMosaicEditor, isValidFocalPoint, type MosaicTileDraft } from "./HeroMosaicEditor";
import { WEBSITE_UPDATE_NOTE } from "../lib/siteLinks";
import { ScreenHeader } from "./ScreenHeader";
import { usePhotoSaveHold } from "../lib/photoSaveHold";
import { PhotoSaveHoldNote } from "./PhotoSaveHoldNote";

/**
 * The Ambros homepage on /admin/homepage (`ambros.homepage`). The same singleton record also
 * holds the legal pages, which have their own screen and permission (LegalPagesView,
 * `admin.site_settings`); each screen sends only its own fields and the API refuses the other
 * screen's fields with 403 (spec §3a).
 */
interface SiteSettingsViewProps {
  api: AdminApiClient;
  canEdit?: boolean;
}

type AnySettings = Partial<AdminHomepageSettings>;

interface FormState {
  hero_eyebrow: string;
  hero_headline: string;
  hero_subheadline: string;
  hero_then_label: string;
  hero_now_label: string;
  current_guam_bridge_copy: string;
  footer_greeting: string;
  hero_then_media_id: number | null;
  hero_now_media_id: number | null;
  hero_mosaic_target_media_id: number | null;
  hero_mosaic_tiles: MosaicTileDraft[];
  brands_door_media_id: number | null;
  team_media_id: number | null;
  hero_mosaic_caption: string;
  team_media_caption: string;
}

const COPY = {
  title: "Homepage",
  save: "Save Homepage",
  saved: `Homepage saved. ${WEBSITE_UPDATE_NOTE}`,
  loadError: "Unable to load the homepage settings right now. Please retry.",
};

/** Stable key for "did the ordered mosaic list change?" (ids, order and focal points). */
function tilesSignature(tiles: MosaicTileDraft[]): string {
  return JSON.stringify(tiles.map((t) => [t.media_asset_id, t.focal_point.trim()]));
}

function toFormState(settings: AnySettings): FormState {
  return {
    hero_eyebrow: settings.hero_eyebrow ?? "",
    hero_headline: settings.hero_headline ?? "",
    hero_subheadline: settings.hero_subheadline ?? "",
    hero_then_label: settings.hero_then_label ?? "",
    hero_now_label: settings.hero_now_label ?? "",
    current_guam_bridge_copy: settings.current_guam_bridge_copy ?? "",
    footer_greeting: settings.footer_greeting ?? "",
    hero_then_media_id: settings.hero_then_media_id ?? null,
    hero_now_media_id: settings.hero_now_media_id ?? null,
    hero_mosaic_target_media_id: settings.hero_mosaic_target_media_id ?? null,
    hero_mosaic_tiles: (settings.hero_mosaic_tiles ?? []).map((tile) => ({
      media_asset_id: tile.media_asset_id,
      focal_point: tile.focal_point ?? "",
      media: tile.media_asset,
    })),
    brands_door_media_id: settings.brands_door_media_id ?? null,
    team_media_id: settings.team_media_id ?? null,
    hero_mosaic_caption: settings.hero_mosaic_caption ?? "",
    team_media_caption: settings.team_media_caption ?? "",
  };
}

const LABEL_CLASS = "block text-xs font-semibold uppercase tracking-wider text-neutral-700";
const INPUT_CLASS =
  "w-full min-h-11 rounded-lg border border-neutral-300 bg-white px-3.5 text-sm text-neutral-950 focus:border-neutral-950 focus:outline-none disabled:bg-neutral-50";
const TEXTAREA_CLASS =
  "w-full rounded-lg border border-neutral-300 bg-white px-3.5 py-2.5 text-sm text-neutral-950 focus:border-neutral-950 focus:outline-none disabled:bg-neutral-50";
const SECTION_STYLE = {
  backgroundColor: "var(--ambros-white)",
  borderColor: "var(--ambros-hairline)",
};

function SiteSettingsViewBody({ api, canEdit = true }: SiteSettingsViewProps) {
  const copy = COPY;
  const [savedRecord, setSavedRecord] = useState<AnySettings | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "idle" | "saved" | "error"; message: string }>({
    kind: "idle",
    message: "",
  });

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const record: AnySettings = (await api.getHomepage()).homepage;
      setSavedRecord(record);
      setForm(toFormState(record));
    } catch (err) {
      setLoadError(err instanceof AdminApiError ? err.message : copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [api, copy.loadError]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const updateField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
    if (feedback.kind !== "idle") {
      setFeedback({ kind: "idle", message: "" });
    }
  };

  const saveHomepage = async (current: FormState) => {
    const badFocal = current.hero_mosaic_tiles.find((tile) => !isValidFocalPoint(tile.focal_point));
    if (badFocal) {
      setFeedback({
        kind: "error",
        message:
          'Mosaic focal points look like "50% 40%" (left, then top). Leave blank for center.',
      });
      return null;
    }
    const payload: AdminHomepageUpdateInput = {
      hero_eyebrow: current.hero_eyebrow.trim(),
      hero_headline: current.hero_headline.trim(),
      hero_subheadline: current.hero_subheadline.trim(),
      hero_then_label: current.hero_then_label.trim(),
      hero_now_label: current.hero_now_label.trim(),
      current_guam_bridge_copy: current.current_guam_bridge_copy.trim(),
      footer_greeting: current.footer_greeting.trim(),
      hero_mosaic_target_media_id: current.hero_mosaic_target_media_id,
      brands_door_media_id: current.brands_door_media_id,
      team_media_id: current.team_media_id,
      hero_mosaic_caption: current.hero_mosaic_caption.trim() || null,
      team_media_caption: current.team_media_caption.trim() || null,
    };
    // The then and now photos go only when they changed, like the mosaic below.
    const saved = savedRecord ? toFormState(savedRecord) : null;
    if (current.hero_then_media_id !== (saved?.hero_then_media_id ?? null)) {
      payload.hero_then_media_id = current.hero_then_media_id;
    }
    if (current.hero_now_media_id !== (saved?.hero_now_media_id ?? null)) {
      payload.hero_now_media_id = current.hero_now_media_id;
    }
    // Only resend the mosaic when it changed, so editing other fields never fails because a
    // saved photo was flagged later (the public site already hides it at read time).
    const savedTiles = savedRecord ? toFormState(savedRecord).hero_mosaic_tiles : [];
    if (tilesSignature(current.hero_mosaic_tiles) !== tilesSignature(savedTiles)) {
      payload.hero_mosaic_tiles = current.hero_mosaic_tiles.map((tile) => ({
        media_asset_id: tile.media_asset_id,
        focal_point: tile.focal_point.trim() || null,
      }));
    }
    return (await api.updateHomepage(payload)).homepage as AnySettings;
  };

  // The homepage's photo fields: Save waits while a new one uploads or is checked (slice M-Q1).
  const photoHold = usePhotoSaveHold();
  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // A new photo still uploading (or being checked): Save waits for it.
    if (!form || !canEdit || photoHold.holding) return;

    setSaving(true);
    setFeedback({ kind: "idle", message: "" });
    try {
      const record = await saveHomepage(form);
      if (record) {
        setSavedRecord(record);
        setForm(toFormState(record));
        setFeedback({ kind: "saved", message: copy.saved });
      }
    } catch (err) {
      setFeedback({
        kind: "error",
        message:
          err instanceof AdminApiError
            ? err.message
            : "Unable to save. Please review your entries and try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <section aria-busy="true" className="rounded-xl border p-6 space-y-4" style={SECTION_STYLE}>
        <div className="h-6 w-48 rounded bg-neutral-200" />
        <div className="h-4 w-80 max-w-full rounded bg-neutral-100" />
        <div className="grid gap-4 pt-2 sm:grid-cols-2">
          <div className="h-12 rounded bg-neutral-100" />
          <div className="h-12 rounded bg-neutral-100" />
        </div>
      </section>
    );
  }

  if (loadError || !form) {
    return (
      <section className="rounded-xl border border-red-200 bg-white p-6 space-y-4" role="alert">
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="text-base font-bold text-neutral-950">Unable to Load {copy.title}</h2>
            <p className="text-sm text-neutral-700">{loadError}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadSettings()}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50 transition-transform duration-150 active:scale-[0.97]"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Retry
        </button>
      </section>
    );
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-6" noValidate>
      {!canEdit && (
        <p
          className="flex items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-neutral-700"
          role="note"
        >
          <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
          You can view this page but not change it.
        </p>
      )}
      <fieldset disabled={!canEdit} className="space-y-6 min-w-0">
        <>
          <section className="rounded-xl border p-6 space-y-5" style={SECTION_STYLE}>
            <div className="space-y-1">
              <h2 className="text-lg font-bold tracking-tight text-neutral-950">
                Ambros Flagship Hero &amp; Footer Copy
              </h2>
              <p className="text-sm text-neutral-600">
                Updates hydrate live on the Ambros Inc. public corporate site. Every change is
                recorded in the append-only audit log.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <label htmlFor="ss-hero-eyebrow" className={LABEL_CLASS}>
                  Hero Eyebrow
                </label>
                <input
                  id="ss-hero-eyebrow"
                  type="text"
                  value={form.hero_eyebrow}
                  onChange={(e) => updateField("hero_eyebrow", e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label htmlFor="ss-hero-headline" className={LABEL_CLASS}>
                  Hero Headline
                </label>
                <input
                  id="ss-hero-headline"
                  type="text"
                  value={form.hero_headline}
                  onChange={(e) => updateField("hero_headline", e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label htmlFor="ss-hero-subheadline" className={LABEL_CLASS}>
                  Hero Subheadline
                </label>
                <textarea
                  id="ss-hero-subheadline"
                  rows={3}
                  value={form.hero_subheadline}
                  onChange={(e) => updateField("hero_subheadline", e.target.value)}
                  className={TEXTAREA_CLASS}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ss-then-label" className={LABEL_CLASS}>
                  Then / Now Left Label
                </label>
                <input
                  id="ss-then-label"
                  type="text"
                  value={form.hero_then_label}
                  onChange={(e) => updateField("hero_then_label", e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ss-now-label" className={LABEL_CLASS}>
                  Then / Now Right Label
                </label>
                <input
                  id="ss-now-label"
                  type="text"
                  value={form.hero_now_label}
                  onChange={(e) => updateField("hero_now_label", e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ss-footer-greeting" className={LABEL_CLASS}>
                  Footer Greeting
                </label>
                <input
                  id="ss-footer-greeting"
                  type="text"
                  value={form.footer_greeting}
                  onChange={(e) => updateField("footer_greeting", e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label htmlFor="ss-bridge-copy" className={LABEL_CLASS}>
                  Current Guam Bridge Copy
                </label>
                <textarea
                  id="ss-bridge-copy"
                  rows={3}
                  value={form.current_guam_bridge_copy}
                  onChange={(e) => updateField("current_guam_bridge_copy", e.target.value)}
                  className={TEXTAREA_CLASS}
                />
              </div>
            </div>
          </section>

          <HeroMosaicEditor
            api={api}
            targetMediaId={form.hero_mosaic_target_media_id}
            targetSaved={savedRecord?.hero_mosaic_target_media ?? null}
            tiles={form.hero_mosaic_tiles}
            canEdit={canEdit}
            saving={saving}
            onPhotoBusy={photoHold.track}
            onTargetChange={(id) => updateField("hero_mosaic_target_media_id", id)}
            onTilesChange={(tiles) => updateField("hero_mosaic_tiles", tiles)}
            slots={[
              {
                key: "hero_then_media_id",
                label: "Then photo",
                help: "The older photo on the left of Then / Now.",
                value: form.hero_then_media_id,
                saved: savedRecord?.hero_then_media ?? null,
              },
              {
                key: "hero_now_media_id",
                label: "Now photo",
                help: "Today's photo on the right of Then / Now.",
                value: form.hero_now_media_id,
                saved: savedRecord?.hero_now_media ?? null,
              },
              {
                key: "brands_door_media_id",
                label: "Brands door photo",
                value: form.brands_door_media_id,
                saved: savedRecord?.brands_door_media ?? null,
              },
              {
                key: "team_media_id",
                label: "Team band photo",
                value: form.team_media_id,
                saved: savedRecord?.team_media ?? null,
              },
            ]}
            onSlotChange={(key, id) => updateField(key, id)}
            captions={[
              {
                key: "hero_mosaic_caption",
                label: "Caption under the hero photo",
                value: form.hero_mosaic_caption,
              },
              {
                key: "team_media_caption",
                label: "Caption under the team photo",
                value: form.team_media_caption,
              },
            ]}
            onCaptionChange={(key, value) => updateField(key, value)}
          />
        </>
      </fieldset>

      {canEdit && (
        // Action bar + reserved-height status slot below so buttons never shift (UI-07)
        <div className="space-y-3">
          <PhotoSaveHoldNote holding={photoHold.holding} />
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={saving || photoHold.holding}
              className="inline-flex min-h-11 min-w-[180px] items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60 transition-transform duration-150 active:scale-[0.97]"
              style={{ backgroundColor: "var(--ambros-crimson)" }}
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {saving ? "Saving..." : copy.save}
            </button>

            <button
              type="button"
              disabled={saving || !savedRecord}
              onClick={() => {
                if (savedRecord) {
                  setForm(toFormState(savedRecord));
                  setFeedback({ kind: "idle", message: "" });
                }
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 py-2.5 text-sm font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-60 transition-transform duration-150 active:scale-[0.97]"
            >
              Reset Changes
            </button>
          </div>

          {/* Fixed-height status line reserved up front (UI-07) */}
          <div className="min-h-[28px] flex items-center" role="status" aria-live="polite">
            {feedback.kind === "saved" && (
              <p className="m-0 inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{feedback.message}</span>
              </p>
            )}
            {feedback.kind === "error" && (
              <p className="m-0 inline-flex items-center gap-1.5 text-sm font-medium text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{feedback.message}</span>
              </p>
            )}
          </div>
        </div>
      )}
    </form>
  );
}

/** The screen: its one header, then the editor (which may still be loading). */
export function SiteSettingsView(props: SiteSettingsViewProps) {
  return (
    <div className="space-y-6">
      <ScreenHeader section={"homepage"} />
      <SiteSettingsViewBody {...props} />
    </div>
  );
}
