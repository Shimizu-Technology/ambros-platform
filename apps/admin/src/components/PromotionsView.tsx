import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AlertCircle, FileText, Megaphone, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { formatIsoForTimeZoneInput, parseTimeZoneInputToIso } from "../lib/eventDateTime";
import { fillComplianceTemplate, naAlcoholConflicts } from "../lib/promotions";
import { slugify } from "../lib/slug";
import { notifyMeWords } from "../lib/notifyMe";
import { Button, ListThumb, RichTextEditor, TabRow } from "../ui";
import {
  openTab,
  plainWhen,
  PROMOTION_STATUS_LABEL,
  PROMOTION_TABS,
  promotionTab,
  readListParam,
  tabsWithCounts,
  thumbSrc,
  writeListParam,
  type PromotionListTab,
} from "../lib/contentLists";
import type {
  AdminPromotion,
  AdminPromotionBrand,
  AdminPromotionInput,
  AdminPromotionsResponse,
} from "../types/admin";
import { OpenOnSite } from "./OpenOnSite";
import { recordPages } from "../lib/siteLinks";
import { nameHint } from "../lib/mediaAnswers";
import { PhotoPicker } from "./PhotoPicker";
import { ScreenHeader } from "./ScreenHeader";
import { usePhotoSaveHold } from "../lib/photoSaveHold";
import { PhotoSaveHoldNote } from "./PhotoSaveHoldNote";

interface PromotionsViewProps {
  api: AdminApiClient;
  /** From `/admin/me` (`current.promotions: manage`). View-only staff see no write controls. */
  canManage: boolean;
}

const GUAM = "Pacific/Guam";
const DAY_MS = 86_400_000;
const INPUT =
  "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base sm:text-sm text-neutral-950";

const STATUS_STYLES: Record<AdminPromotion["status"], string> = {
  live: "bg-emerald-50 text-emerald-800",
  scheduled: "bg-sky-50 text-sky-800",
  ended: "bg-neutral-100 text-neutral-700",
  inactive: "bg-amber-50 text-amber-900",
};

interface FormState {
  title: string;
  slug: string;
  slugTouched: boolean;
  summary: string;
  startsLocal: string;
  endsLocal: string;
  brandIds: number[];
  heroMediaId: number | null;
  ogImageApproved: boolean;
  isRaffleDemo: boolean;
  active: boolean;
  officialRules: string;
  saseAmoe: string;
}

function emptyForm(now: number = Date.now()): FormState {
  return {
    title: "",
    slug: "",
    slugTouched: false,
    summary: "",
    startsLocal: formatIsoForTimeZoneInput(new Date(now).toISOString(), GUAM),
    endsLocal: formatIsoForTimeZoneInput(new Date(now + 14 * DAY_MS).toISOString(), GUAM),
    brandIds: [],
    heroMediaId: null,
    ogImageApproved: false,
    isRaffleDemo: false,
    active: true,
    officialRules: "",
    saseAmoe: "",
  };
}

function formFor(promotion: AdminPromotion): FormState {
  return {
    title: promotion.title,
    slug: promotion.slug,
    slugTouched: true,
    summary: promotion.summary,
    startsLocal: formatIsoForTimeZoneInput(promotion.starts_at, GUAM),
    endsLocal: formatIsoForTimeZoneInput(promotion.ends_at, GUAM),
    brandIds: promotion.brand_ids,
    heroMediaId: promotion.hero_media_id ?? null,
    ogImageApproved: promotion.og_image_approved,
    isRaffleDemo: promotion.is_raffle_demo,
    active: promotion.active,
    officialRules: promotion.official_rules_markdown,
    saseAmoe: promotion.sase_amoe_instructions,
  };
}

/** "Dec 1, 2026, 10:00 AM" in Guam time ("Date not set" for a missing or broken date). */
function guamWhen(iso: string): string {
  return plainWhen(iso, GUAM, { zone: false });
}

export function PromotionsView({ api, canManage }: PromotionsViewProps) {
  const [data, setData] = useState<AdminPromotionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(() => emptyForm());
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  // Running, Scheduled, Ended and Hidden (slice W1). Until someone picks a tab, the first one
  // with promotions opens.
  const [chosenTab, setChosenTab] = useState<PromotionListTab | null>(() =>
    readListParam("promo_list", ["running", "scheduled", "ended", "hidden"] as const),
  );
  const promotions = data?.promotions ?? [];
  const promotionTabs = tabsWithCounts(promotions, promotionTab, PROMOTION_TABS);
  const shownTab = openTab(promotionTabs, chosenTab);
  const shownPromotions = promotions.filter((promotion) => promotionTab(promotion) === shownTab);

  function selectTab(next: PromotionListTab) {
    setChosenTab(next);
    writeListParam("promo_list", next);
    setConfirmDeleteId(null);
  }
  // Brands on the promotion being edited that are no longer offered (deactivated since). They
  // stay listed while selected so staff can remove them, but are never offered to add.
  const [retiredBrands, setRetiredBrands] = useState<AdminPromotionBrand[]>([]);
  // Each new, opened or reset editor is a new session. A save or delete only touches the editor
  // if it is still the session (or the promotion) the request started from.
  const editorSession = useRef(0);
  const editingIdRef = useRef<number | null>(null);

  const latestLoad = useRef(0);
  const load = useCallback(async () => {
    const requestId = ++latestLoad.current;
    setLoading(true);
    setLoadError(null);
    try {
      const response = await api.listPromotions();
      if (requestId === latestLoad.current) setData(response);
    } catch (err) {
      if (requestId === latestLoad.current) {
        setLoadError(err instanceof AdminApiError ? err.message : "Unable to load promotions.");
      }
    } finally {
      if (requestId === latestLoad.current) setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  // The server decides; this only hides controls a view-only person can't use.
  const writable = canManage && data?.can_manage !== false;
  const brands = useMemo(() => data?.eligible_brands ?? [], [data]);
  const brandOptions = useMemo(() => {
    const offered = new Set(brands.map((b) => b.id));
    const stillSelected = retiredBrands.filter(
      (b) => !offered.has(b.id) && form.brandIds.includes(b.id),
    );
    return [
      ...brands.map((brand) => ({ brand, retired: false })),
      ...stillSelected.map((brand) => ({ brand, retired: true })),
    ];
  }, [brands, retiredBrands, form.brandIds]);
  const selectedBrands = useMemo(
    () =>
      form.brandIds
        .map((id) => brandOptions.find((o) => o.brand.id === id)?.brand)
        .filter((b): b is AdminPromotionBrand => Boolean(b)),
    [brandOptions, form.brandIds],
  );
  const conflicts = useMemo(() => naAlcoholConflicts(selectedBrands), [selectedBrands]);
  const hero = form.heroMediaId !== null;

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function toggleBrand(id: number) {
    setForm((prev) => ({
      ...prev,
      brandIds: prev.brandIds.includes(id)
        ? prev.brandIds.filter((b) => b !== id)
        : [...prev.brandIds, id],
    }));
  }

  function applyTemplate() {
    if (!data) return;
    const filled = fillComplianceTemplate(data.compliance_template, {
      title: form.title,
      brandNames: selectedBrands.map((b) => b.name),
      startsAt: parseTimeZoneInputToIso(form.startsLocal, GUAM),
      endsAt: parseTimeZoneInputToIso(form.endsLocal, GUAM),
    });
    setForm((prev) => ({
      ...prev,
      officialRules: filled.official_rules_markdown,
      saseAmoe: filled.sase_amoe_instructions,
    }));
  }

  function startEdit(promotion: AdminPromotion) {
    editorSession.current += 1;
    editingIdRef.current = promotion.id;
    setEditingId(promotion.id);
    setRetiredBrands(promotion.brands);
    setForm(formFor(promotion));
    setFormError(null);
    setNotice(null);
  }

  function resetForm() {
    editorSession.current += 1;
    editingIdRef.current = null;
    setEditingId(null);
    setRetiredBrands([]);
    setForm(emptyForm());
    setFormError(null);
  }

  // The promotion's photo: Save waits while a new one uploads or is checked (slice M-Q1).
  const photoHold = usePhotoSaveHold();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // A new photo still uploading (or being checked): Save waits for it.
    if (saving || !writable || photoHold.holding) return;
    setFormError(null);
    setNotice(null);
    if (form.brandIds.length === 0) {
      setFormError("Choose at least one brand.");
      return;
    }
    const startsAt = parseTimeZoneInputToIso(form.startsLocal, GUAM);
    const endsAt = parseTimeZoneInputToIso(form.endsLocal, GUAM);
    if (!startsAt || !endsAt) {
      setFormError("Set when the promotion starts and ends.");
      return;
    }
    const payload: AdminPromotionInput = {
      slug: form.slug.trim() || slugify(form.title),
      title: form.title.trim(),
      summary: form.summary.trim(),
      timezone: GUAM,
      starts_at: startsAt,
      ends_at: endsAt,
      hero_media_id: form.heroMediaId,
      official_rules_markdown: form.officialRules,
      sase_amoe_instructions: form.saseAmoe,
      og_image_approved: form.heroMediaId !== null && form.ogImageApproved,
      is_raffle_demo: form.isRaffleDemo,
      active: form.active,
      brand_ids: form.brandIds,
    };
    const session = editorSession.current;
    setSaving(true);
    try {
      const saved = editingId
        ? await api.updatePromotion(editingId, payload)
        : await api.createPromotion(payload);
      setNotice(
        saved.promotion.status === "live"
          ? `“${saved.promotion.title}” is live on the Current Guam Drop tab.`
          : `Saved “${saved.promotion.title}” (${PROMOTION_STATUS_LABEL[promotionTab(saved.promotion)]}).`,
      );
      // Staff may have opened another promotion meanwhile: leave that editor alone.
      if (editorSession.current === session) resetForm();
      void load();
    } catch (err) {
      if (editorSession.current !== session) return;
      setFormError(err instanceof AdminApiError ? err.message : "Unable to save the promotion.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(promotion: AdminPromotion) {
    setDeletingId(promotion.id);
    try {
      await api.deletePromotion(promotion.id);
      setConfirmDeleteId(null);
      // Reset only if the editor still shows the deleted promotion when the delete finishes.
      if (editingIdRef.current === promotion.id) resetForm();
      await load();
    } catch (err) {
      setLoadError(err instanceof AdminApiError ? err.message : "Unable to delete the promotion.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="space-y-6" data-testid="promotions-view">
      <ScreenHeader
        section="promotions"
        note="An active promotion goes live as soon as you save it. Tobacco brands can’t be used, and a non-alcoholic line can’t share a promotion with its alcohol variant."
        actions={
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-semibold text-neutral-800 hover:bg-neutral-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </button>
        }
      />

      {!writable && data ? (
        <p
          className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-neutral-700"
          data-testid="promotions-view-only"
        >
          You can view promotions. Ask an Owner if you need to add or change them.
        </p>
      ) : null}

      {writable && data ? (
        <form
          onSubmit={(event) => void handleSubmit(event)}
          aria-label={editingId ? "Edit promotion" : "New promotion"}
          className="space-y-5 rounded-xl border p-5"
          style={{ backgroundColor: "var(--ambros-white)", borderColor: "var(--ambros-hairline)" }}
        >
          <h2 className="text-base font-semibold text-neutral-950">
            {editingId ? "Edit promotion" : "New promotion"}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-sm">
              <span className="font-semibold text-neutral-800">Title</span>
              <input
                required
                maxLength={120}
                value={form.title}
                onChange={(e) => {
                  const title = e.target.value;
                  setForm((prev) => ({
                    ...prev,
                    title,
                    slug: prev.slugTouched ? prev.slug : slugify(title),
                  }));
                }}
                className={INPUT}
              />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="font-semibold text-neutral-800">Link name</span>
              <input
                required
                maxLength={80}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                value={form.slug}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, slug: e.target.value, slugTouched: true }))
                }
                className={`${INPUT} font-mono`}
              />
            </label>
            <label className="space-y-1.5 text-sm sm:col-span-2">
              <span className="font-semibold text-neutral-800">One line for the Drop tab</span>
              <input
                required
                maxLength={160}
                value={form.summary}
                onChange={(e) => update("summary", e.target.value)}
                className={INPUT}
              />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="font-semibold text-neutral-800">Starts (Guam time)</span>
              <input
                required
                type="datetime-local"
                value={form.startsLocal}
                onChange={(e) => update("startsLocal", e.target.value)}
                className={INPUT}
              />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="font-semibold text-neutral-800">Ends (Guam time)</span>
              <input
                required
                type="datetime-local"
                value={form.endsLocal}
                onChange={(e) => update("endsLocal", e.target.value)}
                className={INPUT}
              />
            </label>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold text-neutral-800">Brands</legend>
            <div className="grid max-h-56 gap-1 overflow-y-auto rounded-lg border border-neutral-200 p-2 sm:grid-cols-2">
              {brandOptions.map(({ brand, retired }) => (
                <label
                  key={brand.id}
                  className="flex min-h-10 items-center gap-2 rounded-md px-2 text-sm text-neutral-900 hover:bg-neutral-50"
                >
                  <input
                    type="checkbox"
                    checked={form.brandIds.includes(brand.id)}
                    onChange={() => toggleBrand(brand.id)}
                  />
                  <span className="min-w-0 truncate">
                    {brand.name}
                    {retired ? " (inactive: uncheck to remove)" : ""}
                  </span>
                </label>
              ))}
            </div>
            {conflicts.length ? (
              <p
                role="alert"
                className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                data-testid="na-alcohol-warning"
              >
                {conflicts.map((family) => family.map((b) => b.name).join(" and ")).join("; ")}{" "}
                can’t share a promotion: a non-alcoholic line stays separate from its alcohol
                variant.
              </p>
            ) : null}
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <PhotoPicker
              api={api}
              slot="promotion_hero"
              label="Main photo (optional)"
              help="Nobody under 21. Alcohol only in photos marked as alcohol brand or Current Guam creative."
              value={form.heroMediaId}
              onChange={(id) =>
                setForm((prev) => ({
                  ...prev,
                  heroMediaId: id,
                  // A different photo needs its own approval as the share image.
                  ogImageApproved: id === prev.heroMediaId ? prev.ogImageApproved : false,
                }))
              }
              recordKey={editingId ?? "new"}
              onCheckingChange={photoHold.track("hero")}
              testId="promotion-hero"
              altHint={nameHint(form.title)}
            />
            <div className="space-y-2 text-sm">
              <label className="flex min-h-10 items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.ogImageApproved}
                  disabled={!hero}
                  onChange={(e) => update("ogImageApproved", e.target.checked)}
                />
                <span>Approved as the share image</span>
              </label>
              <p className="text-xs text-neutral-600">
                Without approval, shared links show the default “21+ · Enjoy responsibly” card.
              </p>
              <label className="flex min-h-10 items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.isRaffleDemo}
                  onChange={(e) => update("isRaffleDemo", e.target.checked)}
                />
                <span>Demo raffle (shows the “Official Rules / AMOE required” notice)</span>
              </label>
              <label className="flex min-h-10 items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => update("active", e.target.checked)}
                />
                <span>Published (shows on the Drop tab while it runs)</span>
              </label>
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-neutral-200 bg-neutral-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-neutral-800">
                Official rules and free entry (no purchase necessary)
              </p>
              <button
                type="button"
                onClick={applyTemplate}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-neutral-800 hover:bg-neutral-50"
              >
                <FileText className="h-4 w-4" aria-hidden="true" />
                Fill from the compliance template
              </button>
            </div>
            <RichTextEditor
              label="Official rules"
              value={form.officialRules}
              onChange={(value) => update("officialRules", value)}
              preset="full"
              data-testid="promotion-rules-editor"
            />
            <RichTextEditor
              label="Free mail-in entry (no purchase needed)"
              value={form.saseAmoe}
              onChange={(value) => update("saseAmoe", value)}
              preset="body"
              data-testid="promotion-free-entry-editor"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4">
            <div className="min-w-0 flex-1" aria-live="polite">
              {formError ? (
                <p
                  role="alert"
                  className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-900"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {formError}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {editingId ? (
                <button
                  type="button"
                  onClick={resetForm}
                  className="inline-flex min-h-10 items-center rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-800"
                >
                  Cancel
                </button>
              ) : null}
              <PhotoSaveHoldNote reason={photoHold.reason} />
              <button
                type="submit"
                disabled={saving || photoHold.holding}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white active:scale-[0.97] disabled:opacity-60"
                style={{ backgroundColor: "var(--ambros-crimson)" }}
              >
                <Megaphone className="h-4 w-4" aria-hidden="true" />
                {saving ? "Saving…" : editingId ? "Save changes" : form.active ? "Publish" : "Save"}
              </button>
            </div>
          </div>
        </form>
      ) : null}

      {notice ? (
        <p
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
          data-testid="promotion-saved"
        >
          {notice}
        </p>
      ) : null}

      {loadError ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        >
          {loadError}
        </div>
      ) : null}

      <div
        className="overflow-hidden rounded-xl border"
        style={{ backgroundColor: "var(--ambros-white)", borderColor: "var(--ambros-hairline)" }}
      >
        {loading && !data ? (
          <p className="p-8 text-center text-sm text-neutral-600">Loading promotions…</p>
        ) : !data || data.promotions.length === 0 ? (
          <p className="p-8 text-center text-sm text-neutral-600">No promotions yet.</p>
        ) : (
          <TabRow
            label="Which promotions"
            items={promotionTabs.map((tab) => ({
              value: tab.value,
              label: tab.label,
              meta: `(${tab.count})`,
            }))}
            value={shownTab}
            onSelect={selectTab}
            listClassName="border-b border-neutral-200 px-4 py-3 sm:px-5"
          >
            {shownPromotions.length === 0 ? (
              <p
                className="p-8 text-center text-sm text-neutral-600"
                data-testid="promotions-tab-empty"
              >
                No {PROMOTION_STATUS_LABEL[shownTab].toLowerCase()} promotions.
              </p>
            ) : null}
            <ul className="divide-y divide-neutral-200">
              {shownPromotions.map((promotion) => (
                <li
                  key={promotion.id}
                  className="flex flex-col gap-3 px-4 sm:flex-row sm:items-start sm:justify-between py-4 sm:px-5"
                  data-testid="promotion-row"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3 sm:min-w-[300px]">
                    <ListThumb
                      src={thumbSrc(promotion.hero_media)}
                      data-testid={`promotion-thumb-${promotion.id}`}
                    />
                    <div className="min-w-0 flex-1 space-y-0.5" data-list-content>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-[15px] font-semibold text-neutral-950 [overflow-wrap:anywhere]">
                          {promotion.title}
                        </p>
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ${STATUS_STYLES[promotion.status]}`}
                          data-testid={`promotion-status-${promotion.id}`}
                        >
                          {PROMOTION_STATUS_LABEL[promotionTab(promotion)]}
                        </span>
                      </div>
                      {promotion.brands.length > 0 ? (
                        <p className="text-sm text-neutral-700 [overflow-wrap:anywhere]">
                          {promotion.brands.map((brand) => brand.name).join(", ")}
                        </p>
                      ) : null}
                      <p className="text-sm text-neutral-600 tabular-nums">
                        {guamWhen(promotion.starts_at)} – {guamWhen(promotion.ends_at)} (Guam time)
                      </p>
                      <p className="text-sm text-neutral-600">
                        {promotion.og.default_card
                          ? "Shares with the standard 21+ card"
                          : "Shares with its own photo"}
                      </p>
                      {notifyMeWords(promotion.notify_me, "promotion") ? (
                        <p
                          className="text-sm font-medium text-neutral-800 tabular-nums"
                          data-testid={`promotion-notify-me-${promotion.id}`}
                        >
                          {notifyMeWords(promotion.notify_me, "promotion")}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <OpenOnSite page={recordPages.promotion(promotion)} name={promotion.title} />
                    {writable ? (
                      confirmDeleteId === promotion.id ? (
                        <>
                          <Button
                            variant="danger"
                            disabled={deletingId === promotion.id}
                            onClick={() => void handleDelete(promotion)}
                            icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                          >
                            {deletingId === promotion.id ? "Deleting…" : "Delete promotion"}
                          </Button>
                          <Button onClick={() => setConfirmDeleteId(null)}>Keep</Button>
                        </>
                      ) : (
                        <>
                          <Button
                            onClick={() => startEdit(promotion)}
                            aria-label={`Edit ${promotion.title}`}
                            icon={<Pencil className="h-4 w-4" aria-hidden="true" />}
                          >
                            Edit
                          </Button>
                          <Button
                            onClick={() => setConfirmDeleteId(promotion.id)}
                            aria-label={`Delete ${promotion.title}`}
                            className="text-red-800"
                            icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                          >
                            Delete
                          </Button>
                        </>
                      )
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </TabRow>
        )}
      </div>
    </section>
  );
}
