import type { Catalog, CatalogCategory, PastDrop, RewardItem } from "../data/types";

/** Everything in the shop: past-drop items have left it, and drop draws live with their drop. */
export function shopItems(catalog: Catalog, pastDrops: PastDrop[]): RewardItem[] {
  const gone = new Set(pastDrops.map((p) => p.itemId));
  return catalog.items.filter((i) => !gone.has(i.id) && i.category !== "drop");
}

/**
 * The items on one "Shop all" row. "new" and "all" are computed; any other row is a category
 * staff manage. An item whose category isn't a row (hidden, or unknown to this app) is never
 * moved to another one: it shows under "all" only.
 */
export function itemsInCategory(
  items: RewardItem[],
  category: CatalogCategory["id"],
): RewardItem[] {
  if (category === "new") return items.filter((i) => i.isNew);
  if (category === "all") return items;
  return items.filter((i) => i.category === category || i.alsoIn?.includes(category));
}

/** The "Shop all" rows to list: the ones with something in them, in the API's order. */
export function shownCategories(catalog: Catalog, items: RewardItem[]): CatalogCategory[] {
  return catalog.categories
    .filter((c) => itemsInCategory(items, c.id).length > 0)
    .map((c) => (c.id === "new" ? { ...c, label: "Featured" } : c));
}
