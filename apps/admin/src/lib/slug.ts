/** Slugs are limited to 80 characters by the API (`LeadershipProfile`, `ContactDesk`). */
export const MAX_SLUG_LENGTH = 80;

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH);
}

/**
 * A slug no other record uses (two leaders may share a published name). The root is trimmed so
 * the slug plus its "-n" suffix stays within 80 characters.
 */
export function uniqueSlug(base: string, existing: { slug: string }[]): string {
  const taken = new Set(existing.map((item) => item.slug));
  const root = (base || "leader").slice(0, MAX_SLUG_LENGTH);
  if (!taken.has(root)) return root;
  const withSuffix = (n: number) => {
    const suffix = `-${n}`;
    const trimmed = root.slice(0, MAX_SLUG_LENGTH - suffix.length).replace(/-+$/, "");
    return `${trimmed}${suffix}`;
  };
  let n = 2;
  while (taken.has(withSuffix(n))) n += 1;
  return withSuffix(n);
}
