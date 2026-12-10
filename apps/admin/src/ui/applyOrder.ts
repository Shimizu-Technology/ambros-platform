/**
 * Applies a saved order to the list as it is now, instead of replacing the list with the reorder
 * reply. Something may have changed while the request was out (an item added, removed, edited or
 * moved to another island), and the reply would undo that on screen. Items still here follow
 * `ids`; items the reply didn't know about keep their place at the end; items that are gone stay
 * gone. `update` can copy fields from the reply (History takes the new sort_order).
 */
export function applyOrder<T>(
  current: T[],
  ids: number[],
  getId: (item: T) => number,
  update?: (item: T, index: number) => T,
): T[] {
  const byId = new Map(current.map((item) => [getId(item), item]));
  const ordered = ids.flatMap((id, index) => {
    const item = byId.get(id);
    return item === undefined ? [] : [update ? update(item, index) : item];
  });
  const listed = new Set(ids);
  return [...ordered, ...current.filter((item) => !listed.has(getId(item)))];
}
