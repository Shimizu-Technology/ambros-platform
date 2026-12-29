import { telHref, type PublicContactDesk } from "./contactDesks";
import type { PublicBranch } from "./oceania";
import type { PublicBrandItem } from "./brands";

// These products share a directory category with paper and cleaning supplies,
// but have no assigned order desk.
export function needsOperator(brand: PublicBrandItem) {
  return (
    /^(enfamil|enfagrow|werner gourmet)$/i.test(brand.name.trim()) ||
    brand.category_slug === "tobacco" ||
    brand.is_tobacco_corporate_only
  );
}

export function deskLabel(name: string) {
  return /\bdesk$/i.test(name) ? name : `${name} desk`;
}

export function askForDesk(name: string) {
  return `Ask for the ${deskLabel(name)}.`;
}

// Brand pages show the island line once. Keep direct desk channels and
// unrelated lines intact, even when the numbers use different formatting.
export function brandContacts(branches: PublicBranch[], desks: PublicContactDesk[], slug: string) {
  const local = desks.filter((desk) => desk.branch?.slug === slug || !desk.branch);
  const office = branches.find((branch) => branch.slug === slug)?.phone;
  const phone = telHref(office)
    ? office
    : local.find((desk) => desk.branch && telHref(desk.main_line_phone))?.main_line_phone;
  const href = telHref(phone);
  return {
    phone,
    href,
    desks: local.map((desk) => {
      if (!href || telHref(desk.main_line_phone) !== href) return desk;
      return {
        ...desk,
        main_line_phone: null,
        description: [askForDesk(desk.name), desk.description].filter(Boolean).join(" "),
      };
    }),
  };
}
