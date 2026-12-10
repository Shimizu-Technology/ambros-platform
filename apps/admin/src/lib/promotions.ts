import type { AdminPromotionBrand, AdminPromotionComplianceTemplate } from "../types/admin";

const ALCOHOL_CATEGORIES = new Set(["beer", "wine", "liquor"]);
const NA_CATEGORY = "non-alcoholic";

/**
 * Pairs the API would refuse (Beer Institute §4.k): a non-alcoholic brand and an alcohol brand
 * that share a brand family, e.g. "Lager Zero" with "Lager". The form warns before saving; the
 * API is still the one that refuses (422).
 */
export function naAlcoholConflicts(brands: AdminPromotionBrand[]): AdminPromotionBrand[][] {
  const families = new Map<string, AdminPromotionBrand[]>();
  for (const brand of brands) {
    if (!brand.brand_family_id) continue;
    const list = families.get(brand.brand_family_id) ?? [];
    list.push(brand);
    families.set(brand.brand_family_id, list);
  }
  const conflicts: AdminPromotionBrand[][] = [];
  for (const family of families.values()) {
    const na = family.filter((b) => b.category_slug === NA_CATEGORY);
    const alcohol = family.filter((b) => ALCOHOL_CATEGORIES.has(b.category_slug ?? ""));
    if (na.length && alcohol.length) conflicts.push([...na, ...alcohol]);
  }
  return conflicts;
}

/** "December 24, 2026" for a Guam-time ISO timestamp, or the placeholder left as is. */
function guamLongDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Pacific/Guam",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export interface TemplateValues {
  title: string;
  brandNames: string[];
  startsAt: string | null;
  endsAt: string | null;
}

/**
 * Fills the reusable compliance + SASE/AMOE template with this promotion's details. A value that
 * isn't known yet keeps its {{placeholder}} so staff can see what's left to fill in; the mailing
 * address stays a visible placeholder until Ambros confirms one.
 */
export function fillComplianceTemplate(
  template: AdminPromotionComplianceTemplate,
  values: TemplateValues,
): { official_rules_markdown: string; sase_amoe_instructions: string } {
  const replacements: Record<string, string | null> = {
    title: values.title.trim() || null,
    brands: values.brandNames.length ? values.brandNames.join(", ") : null,
    starts_on: guamLongDate(values.startsAt),
    ends_on: guamLongDate(values.endsAt),
    mailing_address: template.mailing_address_placeholder,
  };
  const fill = (text: string) =>
    text.replace(/\{\{(\w+)\}\}/g, (match, key: string) => replacements[key] ?? match);
  return {
    official_rules_markdown: fill(template.official_rules_markdown).trim(),
    sase_amoe_instructions: fill(template.sase_amoe_instructions).trim(),
  };
}
