import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { AlertCircle, ExternalLink, RefreshCw } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import {
  DEFAULT_DESCRIPTION_MAX,
  drawAtOf,
  ITEM_TYPES,
  merchCategories,
  type ItemForm,
  type ItemFormErrors,
} from "../lib/rewardItemForm";
import type { AdminRewardItem, AdminRewardItemsResponse } from "../types/admin";
import { Button, Field, InlineStatus, Section, Select, TextArea, TextInput } from "../ui";
import { OptionList } from "../ui/OptionList";
import { optionLabel } from "../ui/optionLabel";
import { nameHint } from "../lib/mediaAnswers";
import { PhotoPicker } from "./PhotoPicker";
import { RewardItemPreview } from "./RewardItemPreview";
import { SizeChips } from "./SizeChips";
import { drawingDemoNotice } from "../lib/rewardPreview";
import { currentMediaUrl } from "../lib/siteLinks";
import { usePhotoSaveHold } from "../lib/photoSaveHold";
import { PhotoSaveHoldNote } from "./PhotoSaveHoldNote";

export interface PreviewPhoto {
  src: string | null;
  alt: string;
}

interface RewardItemEditorProps {
  api: AdminApiClient;
  isNew: boolean;
  form: ItemForm;
  errors: ItemFormErrors;
  onChange: (patch: Partial<ItemForm>) => void;
  data: AdminRewardItemsResponse | null;
  /** The item's brand as saved, kept as a choice even when it's no longer eligible. */
  editingBrand: AdminRewardItem["brand"];
  saving: boolean;
  /** The save was refused because the item changed meanwhile (409 stale_item). */
  stale: boolean;
  recovering: boolean;
  formError: string | null;
  previewPhoto: PreviewPhoto;
  onPreviewPhoto: (photo: PreviewPhoto) => void;
  /** Stores members can book now; null when it isn't known. */
  storeCount: number | null;
  /** Asks the API again when the store count isn't known. */
  onRetryStores: () => void;
  onSubmit: () => void;
  onCancel: () => void;
  onLoadLatest: () => void;
  /** Counts Saves refused by the form's own checks (each one reopens More settings if needed). */
  submitAttempt: number;
  /** Asks the API for the brand list again (after staff come back from Brands). */
  onRefreshBrands?: () => void;
}

/** Coming back to this tab reloads the brand list at most this often. */
const BRAND_REFRESH_GAP_MS = 5000;

/** The Brands section of this admin, opened in a new tab from the item editor. */
function brandsSectionUrl(): string {
  if (typeof window === "undefined") return "?section=brands";
  return `${window.location.pathname}?section=brands`;
}

/** A checkbox row with a 44px target and the words beside it. */
function CheckRow({
  checked,
  onChange,
  label,
  help,
  error,
  testId,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  help?: string;
  error?: string;
  testId?: string;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-sm">
        <input
          id={id}
          type="checkbox"
          className="mt-0.5 h-5 w-5 shrink-0 accent-neutral-900"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            [help ? `${id}-help` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") ||
            undefined
          }
          data-testid={testId}
        />
        <span>
          <span className="font-semibold text-neutral-900">{label}</span>
          {help ? (
            <span id={`${id}-help`} className="block text-neutral-600">
              {help}
            </span>
          ) : null}
        </span>
      </label>
      {error ? (
        <p id={`${id}-error`} className="pl-8 text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The Rewards item editor (slice R1a), in plain words for staff who aren't technical: what it is,
 * price and stock, the photo, a prize drawing's details, whether it shows, and the web address
 * folded under "More settings". "How members will see it" sits beside it on a wide screen and
 * under it on a phone, drawn from these unsaved values.
 */
export function RewardItemEditor({
  api,
  isNew,
  form,
  errors,
  onChange,
  data,
  editingBrand,
  saving,
  stale,
  recovering,
  formError,
  previewPhoto,
  onPreviewPhoto,
  storeCount,
  onRetryStores,
  submitAttempt,
  onSubmit,
  onCancel,
  onLoadLatest,
  onRefreshBrands,
}: RewardItemEditorProps) {
  // "More settings" opens by itself on every Save that finds a problem with the web address (even
  // after staff folded it), so every message the count below mentions is on screen.
  const moreRef = useRef<HTMLDetailsElement | null>(null);
  useEffect(() => {
    if (errors.slug && moreRef.current) moreRef.current.open = true;
  }, [errors.slug, submitAttempt]);
  const drawing = form.kind === "raffle";
  const descriptionMax = data?.description_max ?? DEFAULT_DESCRIPTION_MAX;
  const descriptionLength = form.description.trim().length;
  const countId = useId();
  const categories = merchCategories(data?.categories ?? []);
  const otherCategories = categories.filter((c) => String(c.id) !== form.category);
  const brandHelpId = useId();
  // While the editor is open, coming back to this tab (from Brands, say) reloads the brand list,
  // at most once every few seconds, so a brand added there is a choice without reopening the item.
  const [brandsOpened, setBrandsOpened] = useState(false);
  const lastBrandRefresh = useRef(0);
  useEffect(() => {
    function onReturn() {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - lastBrandRefresh.current < BRAND_REFRESH_GAP_MS) return;
      lastBrandRefresh.current = now;
      onRefreshBrands?.();
    }
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [onRefreshBrands]);
  // The item's saved brand stays a choice for the whole edit, even after staff pick another one
  // and want it back, though it's no longer in the eligible list (turned off, say).
  const brandGone =
    editingBrand && !(data?.eligible_brands ?? []).some((b) => b.id === editingBrand.id);
  const errorCount = Object.keys(errors).length;

  const photoHold = usePhotoSaveHold();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // A new photo still uploading (or being checked): Save waits for it.
    if (photoHold.holding) return;
    onSubmit();
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      aria-label={isNew ? "New Rewards item" : "Edit Rewards item"}
      className="space-y-4"
      data-testid="reward-item-editor"
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* Locked while a save is out, so nothing typed meanwhile is lost when it closes. */}
        <fieldset disabled={saving} className="space-y-4" data-testid="item-fields">
          <Section title="What it is" headingLevel="h2">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" error={errors.title}>
                <TextInput
                  maxLength={120}
                  value={form.title}
                  onChange={(e) => onChange({ title: e.target.value })}
                />
              </Field>
              <Field
                label="Short name"
                help="Used in sentences, like “15 points to the trucker hat”."
                error={errors.shortName}
              >
                <TextInput
                  maxLength={60}
                  value={form.shortName}
                  onChange={(e) => onChange({ shortName: e.target.value })}
                />
              </Field>
              <Field
                label="Description"
                help="One or two sentences members read when they open the item. Plain words only."
                error={errors.description}
                className="sm:col-span-2"
              >
                <TextArea
                  rows={3}
                  value={form.description}
                  aria-describedby={countId}
                  onChange={(e) => onChange({ description: e.target.value })}
                />
              </Field>
              <p
                id={countId}
                className={`-mt-2 text-sm sm:col-span-2 ${
                  descriptionLength > descriptionMax
                    ? "font-semibold text-red-700"
                    : "text-neutral-600"
                }`}
                aria-live="polite"
                data-testid="description-count"
              >
                {descriptionLength} of {descriptionMax} characters
              </p>
              {/* Plain text, never a choice: the type is picked by the button that started the item. */}
              <div className="space-y-1" data-testid="reward-item-type">
                <p className="text-sm font-semibold text-neutral-800">Type</p>
                <p className="text-sm font-semibold text-neutral-950">
                  {ITEM_TYPES[form.kind].name}
                </p>
                <p className="text-sm text-neutral-600">{ITEM_TYPES[form.kind].explain}</p>
              </div>
              {!drawing ? (
                <Field
                  label="Category"
                  help="The Shop all row members find it in. Add or rename rows in Categories."
                  error={errors.category}
                >
                  <Select
                    value={form.category}
                    onChange={(e) =>
                      onChange({
                        category: e.target.value,
                        alsoIn: form.alsoIn.filter((c) => String(c) !== e.target.value),
                      })
                    }
                  >
                    {form.category ? null : <option value="">Pick a category</option>}
                    {categories.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {optionLabel(c.name, 40)}
                        {c.active ? "" : " (hidden)"}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : (
                <Field label="Draw date" help="Drawn at 7 PM Guam time." error={errors.drawOn}>
                  <TextInput
                    type="date"
                    value={form.drawOn}
                    onChange={(e) => onChange({ drawOn: e.target.value })}
                  />
                </Field>
              )}
              {!drawing ? (
                <fieldset className="space-y-1 sm:col-span-2" data-testid="also-in">
                  <legend className="text-sm font-semibold text-neutral-800">
                    Also show it under (optional)
                  </legend>
                  <div className="flex flex-wrap gap-x-6">
                    {otherCategories.map((c) => (
                      <CheckRow
                        key={c.id}
                        label={c.active ? c.name : `${c.name} (hidden)`}
                        checked={form.alsoIn.includes(c.id)}
                        onChange={(on) =>
                          onChange({
                            alsoIn: on
                              ? [...form.alsoIn, c.id]
                              : form.alsoIn.filter((x) => x !== c.id),
                          })
                        }
                      />
                    ))}
                  </div>
                </fieldset>
              ) : null}
              <Field
                label="Brand (optional)"
                help="Only brands Ambros carries. Members don't see it: it keeps tobacco out and groups the item in reports."
              >
                <Select
                  value={form.brandId}
                  aria-describedby={brandHelpId}
                  onChange={(e) => onChange({ brandId: e.target.value })}
                >
                  <option value="">No brand</option>
                  {brandGone ? (
                    <option value={editingBrand!.id}>
                      {optionLabel(editingBrand!.name, 40)}
                      {editingBrand!.active === false ? " (inactive)" : " (no longer eligible)"}
                    </option>
                  ) : null}
                  <OptionList
                    items={data?.eligible_brands ?? []}
                    getId={(brand) => brand.id}
                    getText={(brand) => brand.name}
                  />
                </Select>
                <div
                  id={brandHelpId}
                  className="space-y-1 text-sm text-neutral-600"
                  data-testid="brand-missing"
                >
                  {data?.can_manage_brands ? (
                    <p>
                      Brand missing?{" "}
                      <a
                        href={brandsSectionUrl()}
                        target="_blank"
                        rel="noopener"
                        className="inline-flex min-h-11 items-center gap-1 font-semibold text-neutral-950 underline"
                        onClick={() => setBrandsOpened(true)}
                        data-testid="manage-brands-link"
                      >
                        Manage brands (opens in a new tab)
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                      </a>
                    </p>
                  ) : (
                    <p>Brand missing? Ask someone who manages Brands to add it.</p>
                  )}
                  {brandsOpened ? (
                    <p data-testid="brands-opened-hint">
                      Add the brand in the new tab, then come back here: the list updates by itself.
                    </p>
                  ) : null}
                  <Button
                    variant="quiet"
                    icon={<RefreshCw className="h-4 w-4" />}
                    onClick={() => {
                      lastBrandRefresh.current = Date.now();
                      onRefreshBrands?.();
                    }}
                  >
                    Refresh brands
                  </Button>
                </div>
              </Field>
            </div>
          </Section>

          <Section title="Points and stock" headingLevel="h2">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={drawing ? "Points per entry" : "Points"}
                help={
                  drawing ? "Members spend this for each entry." : "Members spend this to get it."
                }
                error={errors.points}
              >
                <TextInput
                  type="number"
                  inputMode="numeric"
                  min={1}
                  className="tabular-nums"
                  value={form.points}
                  onChange={(e) => onChange({ points: e.target.value })}
                />
              </Field>
              <Field
                label={drawing ? "Prizes" : "In stock"}
                help={
                  drawing
                    ? "How many winners are drawn."
                    : "How many are left to hand out. Use Restock in the list for quick changes."
                }
                error={errors.stock}
              >
                <TextInput
                  type="number"
                  inputMode="numeric"
                  min={0}
                  className="tabular-nums"
                  value={form.stock}
                  onChange={(e) => onChange({ stock: e.target.value })}
                />
              </Field>
              <Field
                label="Limit per member (optional)"
                help="Leave empty for no limit."
                error={errors.limit}
              >
                <TextInput
                  type="number"
                  inputMode="numeric"
                  min={1}
                  className="tabular-nums"
                  value={form.limit}
                  onChange={(e) => onChange({ limit: e.target.value })}
                />
              </Field>
              {!drawing ? (
                <SizeChips
                  sizes={form.sizes}
                  onChange={(sizes) => onChange({ sizes })}
                  draft={form.sizeDraft}
                  onDraftChange={(sizeDraft) => onChange({ sizeDraft })}
                  error={errors.sizes}
                />
              ) : null}
            </div>
          </Section>

          {drawing ? (
            <Section
              title="Prize drawing rules"
              headingLevel="h2"
              description="The live site takes entries only once both of these are filled in. The test site keeps demo entries."
            >
              <div className="grid gap-4">
                <Field label="Official rules link (https)" error={errors.rulesUrl}>
                  <TextInput
                    type="url"
                    inputMode="url"
                    maxLength={500}
                    placeholder="https://…"
                    value={form.rulesUrl}
                    onChange={(e) => onChange({ rulesUrl: e.target.value })}
                  />
                </Field>
                <Field label="Free mail-in entry instructions">
                  <TextArea
                    rows={3}
                    maxLength={4000}
                    value={form.freeEntry}
                    onChange={(e) => onChange({ freeEntry: e.target.value })}
                  />
                </Field>
              </div>
            </Section>
          ) : null}

          <Section title="Photo" headingLevel="h2">
            <div className="space-y-4">
              <PhotoPicker
                api={api}
                slot="reward_item"
                label="Photo"
                help="Nobody under 21. Alcohol only in alcohol brand or Current Guam photos."
                value={form.mediaId}
                // A chosen (or removed) photo replaces the older typed file for good.
                onChange={(id, photo) => {
                  onChange({ mediaId: id, imagePath: "" });
                  onPreviewPhoto({
                    src: photo ? (photo.url ?? photo.thumb_url) : null,
                    alt: photo?.alt_text ?? "",
                  });
                }}
                onCheckingChange={photoHold.track("photo")}
                testId="reward-item-photo"
                altHint={nameHint(form.title)}
              />
              {form.mediaId === null && form.imagePath.trim() ? (
                <div className="space-y-2" data-testid="reward-item-legacy-photo">
                  <p className="text-sm text-neutral-700">
                    This item still uses an older photo. Choosing a new photo replaces it.
                  </p>
                  <Button variant="quiet" onClick={() => onChange({ imagePath: "" })}>
                    Remove the older photo
                  </Button>
                </div>
              ) : null}
              <CheckRow
                label="The photo fills the whole tile"
                help="Tick for a photo of people or a place. Leave it off for a product on a plain background."
                checked={form.framed}
                onChange={(framed) => onChange({ framed })}
                testId="reward-item-framed"
              />
              <Field
                label="Photo description"
                help="For people who can't see the photo. Leave empty to use the photo's own."
              >
                <TextInput
                  maxLength={200}
                  value={form.imageAlt}
                  onChange={(e) => onChange({ imageAlt: e.target.value })}
                />
              </Field>
            </div>
          </Section>

          <Section title="In the shop" headingLevel="h2">
            <div className="space-y-1">
              <CheckRow
                label="Show in the shop"
                help="Leave it off to keep the item hidden while you work on it."
                checked={form.active}
                onChange={(active) => onChange({ active })}
              />
              <CheckRow
                label="On the points ladder"
                checked={form.onLadder}
                onChange={(onLadder) => onChange({ onLadder })}
              />
              <CheckRow
                label="New this week"
                checked={form.isNew}
                onChange={(isNew) => onChange({ isNew })}
              />
              <CheckRow
                label={
                  data?.prize_attestation_text ??
                  "This prize is not an alcoholic beverage, a voucher for alcohol, or a tobacco or nicotine product."
                }
                help={
                  data?.prize_check_required
                    ? "Needed before the item can show in the shop."
                    : "Needed on the live site before the item can show."
                }
                checked={form.attested}
                onChange={(attested) => onChange({ attested })}
                error={errors.attested}
                testId="reward-item-attested"
              />
            </div>
          </Section>

          <details
            className="rounded-xl border border-hairline bg-white"
            data-testid="item-more"
            ref={moreRef}
          >
            <summary className="flex min-h-11 cursor-pointer items-center px-5 text-sm font-semibold text-neutral-800">
              More settings
            </summary>
            <div className="space-y-2 px-5 pb-5">
              <Field
                label="Web address"
                help={
                  isNew
                    ? "Filled in from the name. Change it only if you need to."
                    : "Changing it breaks links people already shared."
                }
                error={errors.slug}
              >
                <TextInput
                  maxLength={80}
                  value={form.slug}
                  onChange={(e) => onChange({ slug: e.target.value, slugEdited: true })}
                />
              </Field>
            </div>
          </details>
        </fieldset>
        {/* Stays in view beside a long form on a wide screen. */}
        <div className="lg:sticky lg:top-6 lg:self-start">
          <RewardItemPreview
            values={{
              name: form.title,
              pointsPerPack: data?.points_per_pack,
              points: form.points.trim() === "" ? null : Number(form.points),
              description: form.description,
              drawing,
              drawAt: drawAtOf(form),
              isNew: form.isNew,
              stock: form.stock.trim() === "" ? null : Number(form.stock),
              perMemberLimit: form.limit ? Number(form.limit) : null,
              photo: {
                // A chosen photo, else an older path-only photo where Current shows it from.
                src:
                  form.mediaId !== null
                    ? previewPhoto.src
                    : currentMediaUrl(form.imagePath, data?.platform_mode),
                alt: form.imageAlt || previewPhoto.alt,
                framed: form.framed,
                category: categories.find((c) => String(c.id) === form.category)?.slug,
              },
              demoNotice: drawingDemoNotice({
                drawing,
                notice: data?.raffle_notice,
                platformMode: data?.platform_mode,
                rulesUrl: form.rulesUrl,
                freeEntry: form.freeEntry,
              }),
              storeCount,
            }}
            onRetryStores={onRetryStores}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4">
        <div className="min-w-0 flex-1 space-y-2" aria-live="polite">
          {errorCount > 0 ? (
            <p
              role="alert"
              className="inline-flex items-center gap-2 text-sm font-medium text-red-800"
              data-testid="item-form-errors"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              {errorCount === 1
                ? "One thing needs fixing above."
                : `${errorCount} things need fixing above.`}
            </p>
          ) : null}
          {formError ? <InlineStatus tone="error">{formError}</InlineStatus> : null}
          {stale ? (
            <Button disabled={recovering} onClick={onLoadLatest}>
              Load latest version
            </Button>
          ) : null}
        </div>
        <PhotoSaveHoldNote reason={photoHold.reason} />
        <div className="flex gap-2">
          <Button disabled={saving} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={saving}
            loadingLabel="Saving…"
            disabled={photoHold.holding}
          >
            Save item
          </Button>
        </div>
      </div>
    </form>
  );
}
