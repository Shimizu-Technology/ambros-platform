import { useId, useRef, useState, type KeyboardEvent } from "react";
import { Plus, X } from "lucide-react";
import { COMMON_SIZES, MAX_SIZES, SIZE_MAX_LENGTH, sizeProblem } from "../lib/rewardItemForm";
import { Button, TextInput } from "../ui";

/**
 * Size chips (slice C1-Shop), in place of typing sizes with commas. The common sizes are toggles
 * that stay where they are (tap to add, tap again to take off), any other size is typed in the box,
 * and each chosen size is a chip with an × to take it off. The sizes are saved as the same list as
 * before, in the order they were added.
 *
 * The typed size is part of the form (`draft`), so leaving the editor with one typed counts as an
 * unsaved change. It's added when staff press Enter or Add size, or leave the box; the form's own
 * check adds it on Save, or stops Save if it isn't a size the API accepts.
 */
export function SizeChips({
  sizes,
  onChange,
  draft,
  onDraftChange,
  error,
}: {
  sizes: string[];
  onChange: (next: string[]) => void;
  draft: string;
  onDraftChange: (next: string) => void;
  error?: string;
}) {
  const id = useId();
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const chipRefs = useRef(new Map<string, HTMLButtonElement>());
  const full = sizes.length >= MAX_SIZES;
  const chosen = (size: string) => sizes.find((s) => s.toLowerCase() === size.toLowerCase());

  function add(size: string): boolean {
    const value = size.trim();
    const why = sizeProblem(value, sizes);
    if (why) {
      setProblem(why);
      return false;
    }
    onChange([...sizes, value]);
    setProblem(null);
    setSaid(`Added ${value}.`);
    return true;
  }

  function remove(size: string, moveFocus = false) {
    const index = sizes.indexOf(size);
    const next = sizes.filter((s) => s !== size);
    onChange(next);
    setProblem(null);
    setSaid(`Removed ${size}.`);
    if (!moveFocus) return;
    // Focus goes to the chip that took its place (or the one before), else the size box.
    const target = next[index] ?? next[index - 1];
    requestAnimationFrame(() => {
      const chip = target ? chipRefs.current.get(target) : undefined;
      (chip ?? inputRef.current)?.focus();
    });
  }

  function toggle(size: string) {
    const existing = chosen(size);
    if (existing) remove(existing);
    else add(size);
  }

  function addDraft() {
    if (!draft.trim()) return;
    if (add(draft)) onDraftChange("");
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      // Enter adds the size instead of saving the whole item.
      event.preventDefault();
      addDraft();
    }
  }

  const message = problem ?? error;
  const describedBy = [`${id}-help`, message ? `${id}-error` : null].filter(Boolean).join(" ");

  return (
    <fieldset
      className="min-w-0 space-y-3 sm:col-span-2"
      aria-describedby={describedBy}
      data-testid="size-chips"
    >
      <legend className="text-sm font-semibold text-neutral-800">Sizes (optional)</legend>
      <p id={`${id}-help`} className="-mt-1.5 text-sm text-neutral-600">
        Tap the sizes this item comes in. Leave it empty if it has no sizes.
      </p>

      <div className="space-y-1.5">
        <p id={`${id}-chosen`} className="text-sm font-semibold text-neutral-800">
          On this item
        </p>
        {sizes.length ? (
          <ul
            className="flex flex-wrap gap-2"
            aria-labelledby={`${id}-chosen`}
            data-testid="size-chips-chosen"
          >
            {sizes.map((size) => (
              <li key={size}>
                <Button
                  ref={(node) => {
                    if (node) chipRefs.current.set(size, node);
                    else chipRefs.current.delete(size);
                  }}
                  variant="primary"
                  icon={<X className="h-4 w-4" />}
                  onClick={() => remove(size, true)}
                  aria-label={`Remove size ${size}`}
                >
                  {size}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-neutral-600" data-testid="size-chips-empty">
            No sizes yet.
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <p id={`${id}-common`} className="text-sm font-semibold text-neutral-800">
          Common sizes
        </p>
        {/* Stationary toggles: nothing moves or disappears when one is tapped. */}
        <div
          role="group"
          aria-labelledby={`${id}-common`}
          data-scroll-row="true"
          className="-mx-1 flex flex-nowrap gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          data-testid="size-chips-common"
        >
          {COMMON_SIZES.map((size) => {
            const on = Boolean(chosen(size));
            return (
              <Button
                key={size}
                className="min-w-11 shrink-0"
                variant={on ? "primary" : "secondary"}
                aria-pressed={on}
                disabled={!on && full}
                onClick={() => toggle(size)}
              >
                {size}
              </Button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor={`${id}-custom`} className="block text-sm font-semibold text-neutral-800">
          Another size
        </label>
        <div className="flex flex-wrap gap-2">
          <TextInput
            ref={inputRef}
            id={`${id}-custom`}
            className="max-w-[12rem]"
            maxLength={SIZE_MAX_LENGTH}
            placeholder="Like 4XL or 32"
            value={draft}
            disabled={full && !draft}
            aria-invalid={message ? true : undefined}
            aria-describedby={describedBy}
            onChange={(e) => {
              onDraftChange(e.target.value);
              setProblem(null);
            }}
            onKeyDown={onKeyDown}
            onBlur={addDraft}
          />
          <Button icon={<Plus className="h-4 w-4" />} disabled={full} onClick={addDraft}>
            Add size
          </Button>
        </div>
        {full ? (
          <p className="text-sm text-neutral-600">
            That's the most an item can have ({MAX_SIZES}). Remove one to add another.
          </p>
        ) : null}
      </div>
      {message ? (
        <p id={`${id}-error`} className="text-sm font-medium text-red-700" role="alert">
          {message}
        </p>
      ) : null}
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
    </fieldset>
  );
}
