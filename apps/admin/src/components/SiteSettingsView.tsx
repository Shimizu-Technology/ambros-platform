import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Eye, RefreshCw, Save } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminHomepageSettings,
  AdminHomepageUpdateInput,
  AdminLegalSettings,
  AdminLegalSettingsUpdateInput,
  AdminMediaAsset,
} from "../types/admin";
import { HeroMosaicEditor, isValidFocalPoint, type MosaicTileDraft } from "./HeroMosaicEditor";

/**
 * One singleton record, two screens with separate permissions (spec §3a):
 * - "homepage" edits the Ambros homepage on /admin/homepage (`ambros.homepage`);
 * - "legal" edits legal copy and compliance settings on /admin/site_settings
 *   (`admin.site_settings`, sensitive).
 * Each screen sends only its own fields; the API refuses the other screen's fields with 403.
 */
export type SettingsMode = "homepage" | "legal";

interface SiteSettingsViewProps {
  api: AdminApiClient;
  mode: SettingsMode;
  canEdit?: boolean;
}

type AnySettings = Partial<AdminHomepageSettings & AdminLegalSettings>;

interface FormState {
  age_gate_copy_version: string;
  hero_eyebrow: string;
  hero_headline: string;
  hero_subheadline: string;
  hero_then_label: string;
  hero_now_label: string;
  responsible_drinking_notice: string;
  current_guam_bridge_copy: string;
  footer_greeting: string;
  terms_markdown: string;
  privacy_markdown: string;
  applicant_privacy_notice: string;
  hero_mosaic_target_media_id: number | null;
  hero_mosaic_tiles: MosaicTileDraft[];
  brands_door_media_id: number | null;
  team_media_id: number | null;
  hero_mosaic_caption: string;
  team_media_caption: string;
}

const COPY: Record<
  SettingsMode,
  { title: string; save: string; saved: string; loadError: string }
> = {
  homepage: {
    title: "Homepage",
    save: "Save Homepage",
    saved: "Homepage saved and recorded in the audit log.",
    loadError: "Unable to load the homepage settings right now. Please retry.",
  },
  legal: {
    title: "Site Settings",
    save: "Save Site Settings",
    saved: "Site settings saved and recorded in the audit log.",
    loadError: "Unable to load site settings right now. Please retry.",
  },
};

/** Stable key for "did the ordered mosaic list change?" (ids, order and focal points). */
function tilesSignature(tiles: MosaicTileDraft[]): string {
  return JSON.stringify(tiles.map((t) => [t.media_asset_id, t.focal_point.trim()]));
}

function toFormState(settings: AnySettings): FormState {
  return {
    age_gate_copy_version: String(settings.age_gate_copy_version ?? 1),
    hero_eyebrow: settings.hero_eyebrow ?? "",
    hero_headline: settings.hero_headline ?? "",
    hero_subheadline: settings.hero_subheadline ?? "",
    hero_then_label: settings.hero_then_label ?? "",
    hero_now_label: settings.hero_now_label ?? "",
    responsible_drinking_notice: settings.responsible_drinking_notice ?? "",
    current_guam_bridge_copy: settings.current_guam_bridge_copy ?? "",
    footer_greeting: settings.footer_greeting ?? "",
    terms_markdown: settings.terms_markdown ?? "",
    privacy_markdown: settings.privacy_markdown ?? "",
    applicant_privacy_notice: settings.applicant_privacy_notice ?? "",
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

export function SiteSettingsView({ api, mode, canEdit = true }: SiteSettingsViewProps) {
  const copy = COPY[mode];
  const [savedRecord, setSavedRecord] = useState<AnySettings | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "idle" | "saved" | "error"; message: string }>({
    kind: "idle",
    message: "",
  });

  const [mosaicMedia, setMosaicMedia] = useState<AdminMediaAsset[]>([]);
  const [mosaicMediaStatus, setMosaicMediaStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );

  // Loads only the open-safe photo list, so a retry keeps any unsaved homepage edits.
  const loadMosaicMedia = useCallback(() => {
    setMosaicMediaStatus("loading");
    void api
      .listMediaAssets({ eligibleFor: "open_page" })
      .then((result) => {
        setMosaicMedia(result.media_assets ?? []);
        setMosaicMediaStatus("ready");
      })
      .catch(() => {
        setMosaicMediaStatus("error");
      });
  }, [api]);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      let record: AnySettings;
      if (mode === "homepage") {
        loadMosaicMedia();
        record = (await api.getHomepage()).homepage;
      } else {
        record = (await api.getSiteSettings()).site_settings;
      }
      setSavedRecord(record);
      setForm(toFormState(record));
    } catch (err) {
      setLoadError(err instanceof AdminApiError ? err.message : copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [api, mode, loadMosaicMedia, copy.loadError]);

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

  const saveLegal = async (current: FormState) => {
    const parsedVersion = Number.parseInt(current.age_gate_copy_version, 10);
    if (!Number.isInteger(parsedVersion) || parsedVersion < 1) {
      setFeedback({
        kind: "error",
        message: "Age gate copy version must be a whole number of 1 or greater.",
      });
      return null;
    }
    const payload: AdminLegalSettingsUpdateInput = {
      age_gate_copy_version: parsedVersion,
      responsible_drinking_notice: current.responsible_drinking_notice.trim(),
      terms_markdown: current.terms_markdown.trim(),
      privacy_markdown: current.privacy_markdown.trim(),
      applicant_privacy_notice: current.applicant_privacy_notice.trim(),
    };
    return (await api.updateSiteSettings(payload)).site_settings as AnySettings;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form || !canEdit) return;

    setSaving(true);
    setFeedback({ kind: "idle", message: "" });
    try {
      const record = mode === "homepage" ? await saveHomepage(form) : await saveLegal(form);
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
        <div className="h-4 w-80 rounded bg-neutral-100" />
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
      {/* Reloading photos isn't an edit, so read-only staff keep the retry outside the
          disabled fieldset. */}
      {!canEdit && mode === "homepage" && mosaicMediaStatus === "error" && (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="m-0 text-sm font-medium text-red-700">Unable to load open-safe photos.</p>
          <button
            type="button"
            onClick={() => void loadMosaicMedia()}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 text-sm font-semibold text-neutral-900 hover:bg-neutral-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry photos
          </button>
        </div>
      )}
      <fieldset disabled={!canEdit} className="space-y-6 min-w-0">
        {mode === "homepage" ? (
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
              targetMediaId={form.hero_mosaic_target_media_id}
              targetMedia={savedRecord?.hero_mosaic_target_media ?? null}
              tiles={form.hero_mosaic_tiles}
              eligibleMedia={mosaicMedia}
              mediaStatus={mosaicMediaStatus}
              onRetryMedia={loadMosaicMedia}
              showMediaRetry={canEdit}
              canEdit={canEdit}
              saving={saving}
              onTargetChange={(id) => updateField("hero_mosaic_target_media_id", id)}
              onTilesChange={(tiles) => updateField("hero_mosaic_tiles", tiles)}
              slots={[
                {
                  key: "brands_door_media_id",
                  label: "Brands Door Photo",
                  value: form.brands_door_media_id,
                  saved: savedRecord?.brands_door_media ?? null,
                },
                {
                  key: "team_media_id",
                  label: "Team Band Photo",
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
        ) : (
          <section className="rounded-xl border p-6 space-y-5" style={SECTION_STYLE}>
            <div className="space-y-1">
              <h2 className="text-lg font-bold tracking-tight text-neutral-950">
                Compliance &amp; Legal Copy
              </h2>
              <p className="text-sm text-neutral-600">
                The Ambros site has no age gate. The copy version applies to the Current Guam age
                gate only: incrementing it asks Current Guam visitors to confirm again under updated
                wording.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="ss-age-gate-version" className={LABEL_CLASS}>
                  Current Guam Age Gate Copy Version
                </label>
                <input
                  id="ss-age-gate-version"
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  value={form.age_gate_copy_version}
                  onChange={(e) => updateField("age_gate_copy_version", e.target.value)}
                  className={`${INPUT_CLASS} tabular-nums`}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ss-responsible-notice" className={LABEL_CLASS}>
                  Responsible Drinking Notice
                </label>
                <input
                  id="ss-responsible-notice"
                  type="text"
                  value={form.responsible_drinking_notice}
                  onChange={(e) => updateField("responsible_drinking_notice", e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label htmlFor="ss-applicant-notice" className={LABEL_CLASS}>
                  Applicant Privacy Notice
                </label>
                <textarea
                  id="ss-applicant-notice"
                  rows={3}
                  value={form.applicant_privacy_notice}
                  onChange={(e) => updateField("applicant_privacy_notice", e.target.value)}
                  className={TEXTAREA_CLASS}
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label htmlFor="ss-terms-markdown" className={LABEL_CLASS}>
                  Terms of Use Markdown (IARD)
                </label>
                <textarea
                  id="ss-terms-markdown"
                  rows={6}
                  value={form.terms_markdown}
                  onChange={(e) => updateField("terms_markdown", e.target.value)}
                  className={`${TEXTAREA_CLASS} font-mono text-xs`}
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label htmlFor="ss-privacy-markdown" className={LABEL_CLASS}>
                  Privacy Policy Markdown
                </label>
                <textarea
                  id="ss-privacy-markdown"
                  rows={6}
                  value={form.privacy_markdown}
                  onChange={(e) => updateField("privacy_markdown", e.target.value)}
                  className={`${TEXTAREA_CLASS} font-mono text-xs`}
                />
              </div>
            </div>
          </section>
        )}
      </fieldset>

      {canEdit && (
        // Action bar + reserved-height status slot below so buttons never shift (UI-07)
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={saving}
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
