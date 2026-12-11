import { useId, useState, type KeyboardEvent } from "react";
import { Plus, X } from "lucide-react";
import { COMMON_SIZES, MAX_SIZES, SIZE_MAX_LENGTH, sizeProblem } from "../lib/rewardItemForm";
import { Button, TextInput } from "../ui";

/**
 * Size chips (slice C1-Shop), in place of typing sizes with commas: tap a common size to add it,
 * type any other size, and tap a chip's × to take it off. The sizes are saved as the same list
 * as before, in the order they were added.
 */
export function SizeChips({
  sizes,
  onChange,
  error,
}: {
  sizes: string[];
  onChange: (next: string[]) => void;
  error?: string;
}) {
  const id = useId();
  const [custom, setCustom] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const full = sizes.length >= MAX_SIZES;
  const has = (size: string) => sizes.some((s) => s.toLowerCase() === size.toLowerCase());

  function add(size: string) {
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

  function remove(size: string) {
    onChange(sizes.filter((s) => s !== size));
    setProblem(null);
    setSaid(`Removed ${size}.`);
  }

  function addCustom() {
    if (add(custom)) setCustom("");
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      // Enter adds the size instead of saving the whole item.
      event.preventDefault();
      addCustom();
    }
  }

  const message = problem ?? error;

  return (
    <div className="space-y-3 sm:col-span-2" data-testid="size-chips">
      <div className="space-y-1.5">
        <p id={`${id}-label`} className="text-sm font-semibold text-neutral-800">
          Sizes (optional)
        </p>
        <p id={`${id}-help`} className="text-sm text-neutral-600">
          Tap the sizes this item comes in. Leave it empty if it has no sizes.
        </p>
      </div>

      {sizes.length ? (
        <ul
          className="flex flex-wrap gap-2"
          aria-labelledby={`${id}-label`}
          data-testid="size-chips-chosen"
        >
          {sizes.map((size) => (
            <li key={size}>
              <Button
                variant="primary"
                icon={<X className="h-4 w-4" />}
                onClick={() => remove(size)}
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

      <div className="space-y-1.5">
        <p className="text-sm font-semibold text-neutral-800">Tap to add</p>
        <div className="flex flex-wrap gap-2" data-testid="size-chips-common">
          {COMMON_SIZES.filter((size) => !has(size)).map((size) => (
            <Button
              key={size}
              icon={<Plus className="h-4 w-4" />}
              disabled={full}
              onClick={() => add(size)}
              aria-label={`Add size ${size}`}
            >
              {size}
            </Button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor={`${id}-custom`} className="block text-sm font-semibold text-neutral-800">
          Another size
        </label>
        <div className="flex flex-wrap gap-2">
          <TextInput
            id={`${id}-custom`}
            className="max-w-[12rem]"
            maxLength={SIZE_MAX_LENGTH}
            placeholder="Like 4XL or 32"
            value={custom}
            disabled={full}
            aria-invalid={message ? true : undefined}
            aria-describedby={message ? `${id}-error` : `${id}-help`}
            onChange={(e) => {
              setCustom(e.target.value);
              setProblem(null);
            }}
            onKeyDown={onKeyDown}
          />
          <Button icon={<Plus className="h-4 w-4" />} disabled={full} onClick={addCustom}>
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
    </div>
  );
}
