import {
  ItemSheetTop as SharedSheetTop,
  ItemTile as SharedTile,
  type ItemSheetTopProps,
  type ItemTileProps,
} from "@ambros/current-cards";

// Both shared cards render points directly as a text child. Allow a grouped display
// value here while keeping catalog data, redemption costs and the admin API numeric.
type DisplayProps<T> = Omit<T, "points"> & { points: number | string };

export const ItemTile = SharedTile as (
  props: DisplayProps<ItemTileProps>,
) => ReturnType<typeof SharedTile>;
export const ItemSheetTop = SharedSheetTop as (
  props: DisplayProps<ItemSheetTopProps>,
) => ReturnType<typeof SharedSheetTop>;
