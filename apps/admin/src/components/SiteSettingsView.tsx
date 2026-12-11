import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Eye, RefreshCw, Save } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type {
  AdminCompanyCard,
  AdminHomepageSettings,
  AdminHomepageUpdateInput,
} from "../types/admin";
import { HeroMosaicEditor, isValidFocalPoint, type MosaicTileDraft } from "./HeroMosaicEditor";
import { PhotoPicker } from "./PhotoPicker";
import { useUnsavedChangesWarning } from "../ui/useUnsavedChanges";
import { savedFallback } from "../lib/mediaFallback";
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
  footer_greeting: string;
  then_now_heading: string;
  then_now_lede: string;
  then_caption_title: string;
  then_caption_text: string;
  now_caption_title: string;
  now_caption_text: string;
  company_cards: AdminCompanyCard[];
  founder_media_id: number | null;
  founder_family_media_id: number | null;
  hero_then_media_id: number | null;
  hero_now_media_id: number | null;
  hero_mosaic_target_media_id: number | null;
  hero_mosaic_tiles: MosaicTileDraft[];
  brands_door_media_id: number | null;
  team_media_id: number | null;
  hero_mosaic_caption: string;
  team_media_caption: string;
}

type ThenNowKey =
  | "then_now_heading"
  | "then_now_lede"
  | "then_caption_title"
  | "then_caption_text"
  | "now_caption_title"
  | "now_caption_text";

// The limits match SiteSetting::THEN_NOW_COPY_LIMITS on the API.
const THEN_NOW_FIELDS: {
  key: ThenNowKey;
  label: string;
  max: number;
  rows?: number;
  wide?: boolean;
}[] = [
  { key: "then_now_heading", label: "Heading", max: 80, wide: true },
  { key: "then_now_lede", label: "Line under the heading", max: 300, rows: 3, wide: true },
  { key: "then_caption_title", label: "Older photo: caption heading", max: 80 },
  { key: "then_caption_text", label: "Older photo: caption", max: 160 },
  { key: "now_caption_title", label: "Newer photo: caption heading", max: 80 },
  { key: "now_caption_text", label: "Newer photo: caption", max: 160 },
];

// The limits match SiteSetting::COMPANY_CARD_LIMITS on the API.
const COMPANY_CARD_FIELDS: { key: "name" | "detail" | "label"; label: string; max: number }[] = [
  { key: "name", label: "Company name", max: 60 },
  { key: "detail", label: "Second line", max: 120 },
  { key: "label", label: "Place and year (small print)", max: 80 },
];

const ISLAND_NAMES: Record<string, string> = {
  "guam-hq": "Guam",
  "saipan-marpac": "Saipan",
  "palau-shimbros": "Palau",
  "american-samoa-sopac": "American Samoa",
};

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

/** The whole form as one comparable string, for "are there unsaved changes?". */
function formSignature(form: FormState): string {
  return JSON.stringify({ ...form, hero_mosaic_tiles: tilesSignature(form.hero_mosaic_tiles) });
}

function toFormState(settings: AnySettings): FormState {
  return {
    hero_eyebrow: settings.hero_eyebrow ?? "",
    hero_headline: settings.hero_headline ?? "",
    hero_subheadline: settings.hero_subheadline ?? "",
    hero_then_label: settings.hero_then_label ?? "",
    hero_now_label: settings.hero_now_label ?? "",
    footer_greeting: settings.footer_greeting ?? "",
    then_now_heading: settings.then_now_heading ?? "",
    then_now_lede: settings.then_now_lede ?? "",
    then_caption_title: settings.then_caption_title ?? "",
    then_caption_text: settings.then_caption_text ?? "",
    now_caption_title: settings.now_caption_title ?? "",
    now_caption_text: settings.now_caption_text ?? "",
    company_cards: (settings.company_cards ?? []).map((card) => ({ ...card })),
    founder_media_id: settings.founder_media_id ?? null,
    founder_family_media_id: settings.founder_family_media_id ?? null,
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

  // Leaving the screen (or closing the tab) with unsaved changes asks first.
  const dirty =
    canEdit &&
    form !== null &&
    savedRecord !== null &&
    formSignature(form) !== formSignature(toFormState(savedRecord));
  useUnsavedChangesWarning(dirty);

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
      footer_greeting: current.footer_greeting.trim(),
      then_now_heading: current.then_now_heading.trim(),
      then_now_lede: current.then_now_lede.trim(),
      then_caption_title: current.then_caption_title.trim(),
      then_caption_text: current.then_caption_text.trim(),
      now_caption_title: current.now_caption_title.trim(),
      now_caption_text: current.now_caption_text.trim(),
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
    if (current.founder_media_id !== (saved?.founder_media_id ?? null)) {
      payload.founder_media_id = current.founder_media_id;
    }
    if (current.founder_family_media_id !== (saved?.founder_family_media_id ?? null)) {
      payload.founder_family_media_id = current.founder_family_media_id;
    }
    // The company cards go only when one changed (and only when the API sent them).
    if (
      current.company_cards.length > 0 &&
      JSON.stringify(current.company_cards) !== JSON.stringify(saved?.company_cards ?? [])
    ) {
      payload.company_cards = current.company_cards.map((card) => ({
        branch_slug: card.branch_slug,
        name: card.name.trim(),
        detail: card.detail.trim(),
        label: card.label.trim(),
      }));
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
                Top of the homepage and footer
              </h2>
              <p className="text-sm text-neutral-600">
                The words at the top of the homepage and the greeting at the bottom of every page.
                Changes show on the website a couple of minutes after you save.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <label htmlFor="ss-hero-eyebrow" className={LABEL_CLASS}>
                  Small line above the headline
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
                  Headline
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
                  Line under the headline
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
                  Label on the older photo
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
                  Label on the newer photo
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
                  Greeting at the bottom of every page
                </label>
                <input
                  id="ss-footer-greeting"
                  type="text"
                  value={form.footer_greeting}
                  onChange={(e) => updateField("footer_greeting", e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
            </div>
          </section>

          <section
            className="rounded-xl border p-6 space-y-5"
            style={SECTION_STYLE}
            aria-labelledby="ss-then-now-heading"
          >
            <div className="space-y-1">
              <h2
                id="ss-then-now-heading"
                className="text-lg font-bold tracking-tight text-neutral-950"
              >
                Then and now
              </h2>
              <p className="text-sm text-neutral-600">
                The section where visitors drag across the old and new photos. If you change a photo
                below, change its caption here too.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {THEN_NOW_FIELDS.map((field) => (
                <div key={field.key} className={`space-y-1.5${field.wide ? " sm:col-span-2" : ""}`}>
                  <label htmlFor={`ss-${field.key}`} className={LABEL_CLASS}>
                    {field.label}
                  </label>
                  {field.rows ? (
                    <textarea
                      id={`ss-${field.key}`}
                      rows={field.rows}
                      maxLength={field.max}
                      value={form[field.key]}
                      onChange={(e) => updateField(field.key, e.target.value)}
                      className={TEXTAREA_CLASS}
                    />
                  ) : (
                    <input
                      id={`ss-${field.key}`}
                      type="text"
                      maxLength={field.max}
                      value={form[field.key]}
                      onChange={(e) => updateField(field.key, e.target.value)}
                      className={INPUT_CLASS}
                    />
                  )}
                </div>
              ))}
            </div>
          </section>

          {form.company_cards.length > 0 ? (
            <section
              className="rounded-xl border p-6 space-y-5"
              style={SECTION_STYLE}
              aria-labelledby="ss-companies-heading"
            >
              <div className="space-y-1">
                <h2
                  id="ss-companies-heading"
                  className="text-lg font-bold tracking-tight text-neutral-950"
                >
                  Island company cards
                </h2>
                <p className="text-sm text-neutral-600">
                  The four cards under “Four companies, one family.” Each card links to its island’s
                  page. The address and phone on the homepage come from the Guam island on the
                  Islands screen.
                </p>
              </div>
              <div className="grid gap-5 lg:grid-cols-2">
                {form.company_cards.map((card, index) => (
                  <fieldset
                    key={card.branch_slug}
                    className="min-w-0 space-y-3 rounded-lg border border-neutral-200 p-4"
                    data-testid={`company-card-${card.branch_slug}`}
                  >
                    <legend className="px-1 text-sm font-bold text-neutral-900">
                      {ISLAND_NAMES[card.branch_slug] ?? card.branch_slug}
                    </legend>
                    {COMPANY_CARD_FIELDS.map((field) => (
                      <div key={field.key} className="space-y-1.5">
                        <label
                          htmlFor={`ss-card-${card.branch_slug}-${field.key}`}
                          className={LABEL_CLASS}
                        >
                          {field.label}
                        </label>
                        <input
                          id={`ss-card-${card.branch_slug}-${field.key}`}
                          type="text"
                          maxLength={field.max}
                          value={card[field.key]}
                          onChange={(e) =>
                            updateField(
                              "company_cards",
                              form.company_cards.map((c, i) =>
                                i === index ? { ...c, [field.key]: e.target.value } : c,
                              ),
                            )
                          }
                          className={INPUT_CLASS}
                        />
                      </div>
                    ))}
                  </fieldset>
                ))}
              </div>
            </section>
          ) : null}

          <section
            className="rounded-xl border p-6 space-y-5"
            style={SECTION_STYLE}
            aria-labelledby="ss-founder-heading"
          >
            <div className="space-y-1">
              <h2
                id="ss-founder-heading"
                className="text-lg font-bold tracking-tight text-neutral-950"
              >
                Founder story photos
              </h2>
              <p className="text-sm text-neutral-600">
                The portrait and family photo in “It started with Ambrosio,” on the homepage and the
                Our story page. Old family prints are fine. Without a portrait, a plain “Ambrosio”
                card shows instead.
              </p>
            </div>
            <div className="grid gap-6 sm:grid-cols-2">
              <PhotoPicker
                api={api}
                slot="founder"
                label="Founder portrait"
                noneText="No portrait (a plain card shows)"
                value={form.founder_media_id}
                fallback={savedFallback(savedRecord?.founder_media, "open_corporate")}
                onChange={(id) => updateField("founder_media_id", id)}
                disabled={!canEdit}
                onCheckingChange={photoHold.track("founder")}
                testId="homepage-founder"
                altHint="Ambrosio Torres Shimizu, founder of Ambros"
              />
              <PhotoPicker
                api={api}
                slot="founder"
                label="Family photo"
                help="Shown beside the story, with the caption about 1986."
                noneText="No family photo"
                value={form.founder_family_media_id}
                fallback={savedFallback(savedRecord?.founder_family_media, "open_corporate")}
                onChange={(id) => updateField("founder_family_media_id", id)}
                disabled={!canEdit}
                onCheckingChange={photoHold.track("founder_family")}
                testId="homepage-founder-family"
                altHint="Joe, Paul and Frank Shimizu with their father, Ambrosio, 1986"
              />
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
          <PhotoSaveHoldNote reason={photoHold.reason} />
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
              Undo my changes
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
