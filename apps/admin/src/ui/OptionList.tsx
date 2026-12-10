import { uniqueOptionLabels } from "./optionLabel";

export interface OptionListProps<T> {
  items: readonly T[];
  getId: (item: T) => string | number;
  getText: (item: T) => string;
  max?: number;
}

/**
 * The options of one select, each shortened so the select can't widen a phone screen
 * (optionLabel), and never two alike: records that would read the same show their number.
 */
export function OptionList<T>({ items, getId, getText, max }: OptionListProps<T>) {
  const labels = uniqueOptionLabels(
    items.map((item) => ({ id: getId(item), text: getText(item) })),
    max,
  );
  return (
    <>
      {items.map((item) => {
        const id = getId(item);
        return (
          <option key={id} value={id}>
            {labels.get(id)}
          </option>
        );
      })}
    </>
  );
}
