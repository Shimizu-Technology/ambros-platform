import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "./cx";

export interface TabRowItem<T extends string | number> {
  value: T;
  label: ReactNode;
  /** Small text after the label (a count). */
  meta?: ReactNode;
  icon?: ReactNode;
}

export interface TabRowProps<T extends string | number> {
  /** Names the row for screen readers ("Roles"). */
  label: string;
  items: TabRowItem<T>[];
  value: T | null;
  onSelect: (value: T) => void;
  /**
   * What the selected tab shows (its rows, or its empty state). It is rendered as the tab panel:
   * role="tabpanel", named by the selected tab, and every tab points to it with aria-controls.
   */
  children: ReactNode;
  /** Classes for the panel (spacing between its rows). */
  panelClassName?: string;
  /** Classes for a box around the row of tabs only (a bar with its own padding and rule). */
  listClassName?: string;
}

/**
 * A row of 44px chips that picks one item to show below (roles, islands), and the panel that
 * shows it. The row never wraps: when the chips don't fit it scrolls sideways with snap, and the
 * selected chip stays in view.
 */
export function TabRow<T extends string | number>({
  label,
  items,
  value,
  onSelect,
  children,
  panelClassName,
  listClassName,
}: TabRowProps<T>) {
  const refs = useRef(new Map<T, HTMLButtonElement>());
  const idBase = useId();
  const panelId = `${idBase}-panel`;
  const tabId = (item: T) => `${idBase}-tab-${String(item)}`;

  useEffect(() => {
    if (value === null) return;
    const node = refs.current.get(value);
    if (node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [value]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (items.length === 0) return;
    const index = Math.max(
      0,
      items.findIndex((item) => refs.current.get(item.value) === document.activeElement),
    );
    let next: number | null = null;
    if (event.key === "ArrowRight") next = (index + 1) % items.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    if (next === null) return;
    event.preventDefault();
    refs.current.get(items[next]!.value)?.focus();
  }

  const tabStop = items.some((item) => item.value === value) ? value : items[0]?.value;

  const selectedItem = items.find((item) => item.value === value);

  return (
    <>
      <div className={listClassName}>
        <div
          role="tablist"
          aria-label={label}
          onKeyDown={onKeyDown}
          data-scroll-row
          className="-mx-1 flex snap-x flex-nowrap gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {items.map((item) => {
            const selected = item.value === value;
            return (
              <button
                key={item.value}
                ref={(node) => {
                  if (node) refs.current.set(item.value, node);
                  else refs.current.delete(item.value);
                }}
                type="button"
                role="tab"
                id={tabId(item.value)}
                aria-controls={panelId}
                aria-selected={selected}
                tabIndex={item.value === tabStop ? 0 : -1}
                onClick={() => onSelect(item.value)}
                className={cx(
                  "inline-flex min-h-11 shrink-0 snap-start items-center gap-2 whitespace-nowrap rounded-lg border px-4 text-[15px] font-semibold",
                  "transition-colors duration-150 motion-reduce:transition-none",
                  selected
                    ? "border-ink bg-ink text-white"
                    : "border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50",
                )}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.meta !== undefined && (
                  <span className="text-sm font-medium opacity-75">{item.meta}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>
      <div
        role="tabpanel"
        id={panelId}
        aria-labelledby={selectedItem ? tabId(selectedItem.value) : undefined}
        aria-label={selectedItem ? undefined : label}
        className={panelClassName}
      >
        {children}
      </div>
    </>
  );
}
