import { containsRawHtml } from "@ambros/rich-text";
import type { AdminRewardItem, AdminRewardItemInput } from "../types/admin";
import { openableRulesUrl } from "./rewardPreview";
import { slugify, uniqueSlug } from "./slug";

/**
 * The Rewards item editor's form (slice R1a): what staff type, how it maps to and from the API,
 * and the checks it runs before saving, in plain words. The API checks everything again.
 */
export interface ItemForm {
  title: string;
  /** The web address part. New items fill it from the name until staff change it themselves. */
  slug: string;
  slugEdited: boolean;
  shortName: string;
  description: string;
  kind: "merch" | "raffle";
  /** The category's id ("" until one is picked). A prize drawing always uses Prize drawings. */
  category: string;
  /** Extra Shop all categories (ids) a merch item also shows under. */
  alsoIn: number[];
  brandId: string;
  points: string;
  stock: string;
  limit: string;
  /** The size chips, in order (stored as the same list as before). */
  sizes: string[];
  /** A size typed in the box but not added yet: added on Save when it's a valid size. */
  sizeDraft: string;
  drawOn: string;
  /** The stored draw instant, kept as is unless staff changes the date. */
  drawAt: string | null;
  rulesUrl: string;
  freeEntry: string;
  /** An older item's typed photo file; kept until staff choose a photo. */
  imagePath: string;
  mediaId: number | null;
  imageAlt: string;
  /** The photo fills its tile (true) or sits as a cut-out on a plain tile (false). */
  framed: boolean;
  isNew: boolean;
  onLadder: boolean;
  active: boolean;
  /** LC-25: not alcohol, an alcohol voucher, or a tobacco or nicotine product. */
  attested: boolean;
}

export type ItemFormErrors = Partial<Record<keyof ItemForm, string>>;

/** The common sizes the size chips offer with one tap. */
export const COMMON_SIZES = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "One size"] as const;
export const MAX_SIZES = 8;
export const SIZE_MAX_LENGTH = 12;
const SIZE_FORMAT = /^[A-Za-z0-9 ./-]{1,12}$/;

/** A size someone typed, checked the way the API checks it; null when it's fine. */
export function sizeProblem(size: string, sizes: string[]): string | null {
  const value = size.trim();
  if (!value) return "Type a size first.";
  if (value.length > SIZE_MAX_LENGTH) return `Keep a size to ${SIZE_MAX_LENGTH} characters.`;
  if (!SIZE_FORMAT.test(value)) return "Use letters, numbers, spaces, dots, dashes or /.";
  if (sizes.some((s) => s.toLowerCase() === value.toLowerCase()))
    return `${value} is already added.`;
  if (sizes.length >= MAX_SIZES) return `An item can have at most ${MAX_SIZES} sizes.`;
  return null;
}

/** The categories a merch item can be in: every one but Prize drawings, in order. */
export function merchCategories<T extends { system: boolean }>(categories: T[]): T[] {
  return categories.filter((c) => !c.system);
}

/** The API's limit when it doesn't say (one or two sentences). */
export const DEFAULT_DESCRIPTION_MAX = 300;
export const DEFAULT_LOW_STOCK_AT = 5;
const MAX_POINTS = 100_000;
const SLUG_FORMAT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const WHOLE = /^\d+$/;

export const EMPTY_ITEM: ItemForm = {
  title: "",
  slug: "",
  slugEdited: false,
  shortName: "",
  description: "",
  kind: "merch",
  category: "",
  alsoIn: [],
  brandId: "",
  points: "100",
  stock: "10",
  limit: "",
  sizes: [],
  sizeDraft: "",
  drawOn: "",
  drawAt: null,
  rulesUrl: "",
  freeEntry: "",
  imagePath: "",
  mediaId: null,
  imageAlt: "",
  framed: false,
  isNew: false,
  onLadder: false,
  active: true,
  attested: false,
};

/**
 * The two built-in types. Each changes how the server treats a redemption (stock and store pickup,
 * or entries and a draw), so the type is picked once, by the button that starts the item, and the
 * editor only names it.
 */
export const ITEM_TYPES = {
  merch: {
    name: "Merch item",
    explain:
      "Members pick it up at a store with a 21+ photo ID. The type can’t change after the item is made.",
  },
  raffle: {
    name: "Prize drawing",
    explain:
      "Members spend points for a chance to win. The type can’t change after the item is made.",
  },
} as const;

/**
 * A blank form for a new item of one type. Merch starts in the first shown category (the first
 * one at all when every one is hidden).
 */
export function newItemForm(
  kind: ItemForm["kind"],
  categories: { id: number; active: boolean; system: boolean }[] = [],
): ItemForm {
  if (kind === "raffle")
    return { ...EMPTY_ITEM, kind: "raffle", category: "", stock: "1", points: "20" };
  const merch = merchCategories(categories);
  const first = merch.find((c) => c.active) ?? merch[0];
  return { ...EMPTY_ITEM, category: first ? String(first.id) : "" };
}

/** The Guam calendar date (YYYY-MM-DD) of an instant. */
export function guamDateOf(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Pacific/Guam",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

export function itemToForm(item: AdminRewardItem): ItemForm {
  return {
    title: item.title,
    slug: item.slug,
    slugEdited: true,
    shortName: item.short_name,
    description: item.description ?? "",
    kind: item.kind,
    category: item.kind === "merch" && item.category_id ? String(item.category_id) : "",
    alsoIn: item.also_in_ids ?? [],
    brandId: item.brand_id ? String(item.brand_id) : "",
    points: String(item.points_cost),
    stock: String(item.stock_qty),
    limit: item.per_member_limit ? String(item.per_member_limit) : "",
    sizes: [...item.sizes],
    sizeDraft: "",
    drawOn: item.draw_at ? guamDateOf(item.draw_at) : "",
    drawAt: item.draw_at,
    rulesUrl: item.official_rules_url ?? "",
    freeEntry: item.sase_amoe_instructions ?? "",
    imagePath: item.image_path ?? "",
    mediaId: item.media_id ?? null,
    imageAlt: item.image_alt ?? "",
    framed: item.image_framed ?? false,
    isNew: item.is_new,
    onLadder: item.on_ladder,
    active: item.active,
    attested: item.prize_content_attested ?? false,
  };
}

/** The chosen sizes, plus a typed one not added yet when it's a size the API accepts. */
export function sizesToSave(form: ItemForm): string[] {
  const sizes = form.sizes.map((s) => s.trim()).filter(Boolean);
  const draft = form.sizeDraft.trim();
  return draft && !sizeProblem(draft, sizes) ? [...sizes, draft] : sizes;
}

/** The draw instant to send: the stored one while the date is unchanged, else 7 PM Guam time. */
export function drawAtOf(form: ItemForm): string | null {
  if (form.kind !== "raffle" || !form.drawOn) return null;
  return form.drawAt && guamDateOf(form.drawAt) === form.drawOn
    ? form.drawAt
    : `${form.drawOn}T19:00:00+10:00`;
}

export function formToItem(form: ItemForm): AdminRewardItemInput {
  const drawing = form.kind === "raffle";
  return {
    title: form.title.trim(),
    slug: form.slug.trim(),
    short_name: form.shortName.trim(),
    description: form.description.trim() || null,
    kind: form.kind,
    // A drawing sends none: the server always puts it in Prize drawings.
    category_id: drawing || !form.category ? null : Number(form.category),
    also_in_ids: drawing ? [] : form.alsoIn.filter((id) => String(id) !== form.category),
    brand_id: form.brandId ? Number(form.brandId) : null,
    points_cost: Number(form.points),
    stock_qty: Number(form.stock),
    per_member_limit: form.limit ? Number(form.limit) : null,
    sizes: drawing ? [] : sizesToSave(form),
    draw_at: drawAtOf(form),
    official_rules_url: drawing ? form.rulesUrl.trim() || null : null,
    sase_amoe_instructions: drawing ? form.freeEntry.trim() || null : null,
    // A chosen photo replaces an older typed photo file.
    media_id: form.mediaId,
    image_path: form.mediaId !== null ? null : form.imagePath.trim() || null,
    image_alt: form.imageAlt.trim() || null,
    image_framed: form.framed,
    is_new: form.isNew,
    on_ladder: form.onLadder,
    active: form.active,
    prize_content_attested: form.attested,
  };
}

/** A new item's web address from its name, unique among the items already listed. */
export function suggestedSlug(title: string, existing: { slug: string }[]): string {
  const base = slugify(title);
  return base ? uniqueSlug(base, existing) : "";
}

/**
 * The checks the screen runs before it saves, each in plain words beside its field. `needsCheck`
 * is true where the API asks for the prize check (production) before an item can show.
 */
export function validateItemForm(
  form: ItemForm,
  {
    descriptionMax = DEFAULT_DESCRIPTION_MAX,
    needsCheck = false,
    // False for a saved item whose description is untouched: it's checked only when it changes,
    // as the API does, so older text never blocks hiding or restocking the item.
    descriptionChanged = true,
  }: { descriptionMax?: number; needsCheck?: boolean; descriptionChanged?: boolean } = {},
): ItemFormErrors {
  const errors: ItemFormErrors = {};
  if (!form.title.trim()) errors.title = "Give the item a name.";
  if (!form.shortName.trim()) errors.shortName = "Add a short name, like “trucker hat”.";
  if (!form.slug.trim()) errors.slug = "Add a web address, or type a name to fill it in.";
  else if (!SLUG_FORMAT.test(form.slug.trim()))
    errors.slug = "Use only small letters, numbers and dashes, like “trucker-hat”.";
  const description = form.description.trim();
  if (!descriptionChanged) {
    // Unchanged: nothing to check.
  } else if (containsRawHtml(description))
    errors.description = "Use plain words only. Take out anything between < and >.";
  else if (description.length > descriptionMax)
    errors.description = `Keep it to one or two sentences (${descriptionMax} characters at most).`;
  const points = form.points.trim();
  if (!WHOLE.test(points) || Number(points) < 1 || Number(points) > MAX_POINTS)
    errors.points = "Points must be a whole number from 1 to 100,000.";
  if (!WHOLE.test(form.stock.trim()))
    errors.stock =
      form.kind === "raffle"
        ? "Prizes must be a whole number, 0 or more."
        : "Stock must be a whole number, 0 or more.";
  const limit = form.limit.trim();
  if (limit && (!WHOLE.test(limit) || Number(limit) < 1))
    errors.limit = "Leave the limit empty, or enter 1 or more.";
  if (form.kind === "merch") {
    if (!form.category) errors.category = "Pick a category.";
    const draft = form.sizeDraft.trim();
    const draftProblem = draft ? sizeProblem(draft, form.sizes) : null;
    // A repeat of a chosen size is simply dropped; anything else wrong stops Save.
    if (draftProblem && !form.sizes.some((s) => s.toLowerCase() === draft.toLowerCase()))
      errors.sizes = `The size you typed isn't added: ${draftProblem} Fix it or clear the box.`;
    else if (form.sizes.length > MAX_SIZES || !form.sizes.every((s) => SIZE_FORMAT.test(s)))
      errors.sizes = `An item can have up to ${MAX_SIZES} short sizes, like S, M and L.`;
  } else {
    // A drawing with no date would take entries forever, so the API asks for one too.
    if (!form.drawOn) errors.drawOn = "Pick the day the winners are drawn.";
    if (form.rulesUrl.trim() && !openableRulesUrl(form.rulesUrl))
      errors.rulesUrl = "The rules link must start with https://";
  }
  if (needsCheck && form.active && !form.attested)
    errors.attested = "Tick this box before the item can show in the shop.";
  return errors;
}

/**
 * "Running low", the one rule the list's highlight, its filter and the Overview's count share:
 * shown merch at or under the number, sold out included (a hidden item isn't flagged).
 */
export function isRunningLow(item: AdminRewardItem, lowAt: number): boolean {
  return item.active && item.kind === "merch" && item.stock_qty <= lowAt;
}
