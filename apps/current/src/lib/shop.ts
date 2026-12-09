import type { Catalog, CatalogCategory, PastDrop, RewardItem } from "../data/types";

/** Everything in the shop: past-drop items have left it, and drop draws live with their drop. */
export function shopItems(catalog: Catalog, pastDrops: PastDrop[]): RewardItem[] {
  const gone = new Set(pastDrops.map((p) => p.itemId));
  return catalog.items.filter((i) => !gone.has(i.id) && i.category !== "drop");
}

export function itemsInCategory(
  items: RewardItem[],
  category: CatalogCategory["id"],
): RewardItem[] {
  if (category === "new") return items.filter((i) => i.isNew);
  return items.filter((i) => i.category === category || i.alsoIn?.includes(category));
}
