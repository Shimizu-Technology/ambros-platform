import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { AdminApiError } from "../lib/api";
import { friendlyApiError } from "./apiErrors";
import { BUTTON_VARIANT } from "./buttonStyles";
import { cx } from "./cx";
import { Toast } from "./Toast";

/** Fired when a list shows its toast, so other lists on the page close theirs. */
const TOAST_EVENT = "ambros:reorder-toast";

const RELOADING_MESSAGE = "Someone else changed this list at the same time. Reloading it…";
const RELOAD_FAILED_MESSAGE =
  "Someone else changed this list at the same time. Reload the page and try again.";

/** The API's code for "someone else changed this list while you were looking at it". */
export const LIST_CHANGED_CODE = "list_changed";

export interface ReorderableListProps<T> {
  items: T[];
  getId: (item: T) => number;
  /** What staff call the item ("Maria Santos"): used in button labels and announcements. */
  getLabel: (item: T) => string;
  /** The row's content: title, details and its own buttons (Edit, Remove). */
  renderItem: (item: T, index: number) => ReactNode;
  /** Shown under the row, such as the editor opened from it (UI-07). */
  renderBelow?: (item: T) => ReactNode;
  /**
   * Saves the new order. `previousIds` is the order the list showed before the move, so the API
   * can refuse a stale list. Resolve once saved; throw to put the old order back on screen.
   */
  onReorder: (nextIds: number[], previousIds: number[]) => Promise<void> | void;
  /**
   * Reloads the list after the API answers `list_changed` (someone else moved things). Reload
   * only the list (never a loading state that unmounts it); throw if it fails.
   */
  onListChanged?: () => Promise<void> | void;
  /** False hides the move controls (view-only staff). */
  canReorder?: boolean;
  /**
   * True while something else on the screen is saving (a visibility change, the homepage form):
   * moves and Undo are ignored, and any offered Undo is withdrawn.
   */
  locked?: boolean;
  /** Accessible name of the list, such as "Leadership order". */
  label: string;
  /** Toast after each move (with Undo). Null shows no toast; the move is still announced. */
  savedMessage?: string | null;
  /**
   * Shown instead of the list when there are no items. The list stays mounted, so a conflict
   * message survives a reload that comes back empty.
   */
  emptyState?: ReactNode;
  /** Extra classes for the `<ol>`. */
  className?: string;
  itemClassName?: string;
  itemTestId?: (item: T) => string;
}

function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = () => setReduced(query.matches);
    query.addEventListener?.("change", onChange);
    return () => query.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

const MOVE_BUTTON = cx(
  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg",
  "transition-[background-color,transform] duration-150 ease-out active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100",
  "disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100",
  "aria-disabled:cursor-wait aria-disabled:opacity-60",
  BUTTON_VARIANT.secondary,
);

interface RowProps {
  id: number;
  label: string;
  index: number;
  count: number;
  canReorder: boolean;
  busy: boolean;
  reducedMotion: boolean;
  onMove: (id: number, delta: -1 | 1) => void;
  children: ReactNode;
  below?: ReactNode;
  className?: string;
  testId?: string;
}

function ReorderableRow({
  id,
  label,
  index,
  count,
  canReorder,
  busy,
  reducedMotion,
  onMove,
  children,
  below,
  className,
  testId,
}: RowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled: !canReorder || busy });

  const style = {
    transform: CSS.Translate.toString(transform),
    transition: reducedMotion ? undefined : transition,
  };

  return (
    <li
      ref={setNodeRef}
      style={style}
      data-testid={testId}
      data-reorder-row={id}
      className={cx(
        "relative bg-white",
        isDragging && "z-10 shadow-lg ring-1 ring-neutral-300",
        className,
      )}
    >
      <div className="flex items-start gap-2 p-3 sm:items-center sm:gap-3 sm:p-4">
        {canReorder && (
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            aria-label={`Drag to move ${label}`}
            aria-roledescription="drag handle"
            title="Drag to move"
            className={cx(
              "hidden h-11 w-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 active:cursor-grabbing sm:inline-flex",
              busy && "cursor-wait",
            )}
          >
            <GripVertical className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
        <div className="min-w-0 flex-1">{children}</div>
        {canReorder && (
          <div className="flex shrink-0 flex-col gap-1 sm:flex-row">
            <button
              type="button"
              data-reorder-id={id}
              data-reorder-dir="up"
              aria-label={`Move ${label} up`}
              title="Move up"
              disabled={index === 0}
              aria-disabled={busy || undefined}
              onClick={() => onMove(id, -1)}
              className={MOVE_BUTTON}
            >
              <ArrowUp className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              data-reorder-id={id}
              data-reorder-dir="down"
              aria-label={`Move ${label} down`}
              title="Move down"
              disabled={index === count - 1}
              aria-disabled={busy || undefined}
              onClick={() => onMove(id, 1)}
              className={MOVE_BUTTON}
            >
              <ArrowDown className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      {below}
    </li>
  );
}

/**
 * A list staff put in order without typing numbers (admin UX slice 1d). Every row has big Move
 * up / Move down buttons (the main way, for keyboard and touch); wider screens also get a drag
 * handle. Each move saves at once with one request, is announced to screen readers ("Maria
 * Santos is now 2nd of 5."), and offers Undo for the last move.
 */
export function ReorderableList<T>({
  items,
  getId,
  getLabel,
  renderItem,
  renderBelow,
  onReorder,
  onListChanged,
  canReorder = true,
  locked = false,
  label,
  savedMessage = "Order saved.",
  emptyState,
  className,
  itemClassName,
  itemTestId,
}: ReorderableListProps<T>) {
  const reducedMotion = usePrefersReducedMotion();
  const [pendingIds, setPendingIds] = useState<number[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [toast, setToastState] = useState<{
    tone: "success" | "error";
    message: string;
    nonce: number;
  } | null>(null);
  // `after` is the order the move produced: Undo is offered only while the list still shows it.
  const [undo, setUndo] = useState<{ ids: number[]; after: number[] } | null>(null);
  const focusAfterMove = useRef<{ id: number; dir: "up" | "down" } | null>(null);
  const busyRef = useRef(false);
  const listRef = useRef<HTMLOListElement>(null);
  const listId = useId();
  const nonceRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // The moved item to announce once the list has rendered its saved order.
  const announceRef = useRef<number | null>(null);

  // One reorder toast on the page at a time: showing ours closes any other list's (Contact desks
  // has one list per island). The nonce restarts the toast's timer when the same message repeats.
  const setToast = useCallback(
    (next: { tone: "success" | "error"; message: string } | null) => {
      // A list that was unmounted while its request was out (a Refresh, a tab switch) says
      // nothing, and so never closes another list's toast or Undo.
      if (!mountedRef.current) return;
      if (next === null) {
        setToastState(null);
        return;
      }
      nonceRef.current += 1;
      setToastState({ ...next, nonce: nonceRef.current });
      window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: listId }));
    },
    [listId],
  );
  useEffect(() => {
    const onOtherToast = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== listId) {
        setToastState(null);
        setUndo(null);
      }
    };
    window.addEventListener(TOAST_EVENT, onOtherToast);
    return () => window.removeEventListener(TOAST_EVENT, onOtherToast);
  }, [listId]);

  const byId = useMemo(() => new Map(items.map((item) => [getId(item), item])), [items, getId]);
  const savedIds = useMemo(() => items.map(getId), [items, getId]);
  const shownIds =
    pendingIds && pendingIds.length === savedIds.length && pendingIds.every((id) => byId.has(id))
      ? pendingIds
      : savedIds;
  const shown = shownIds.map((id) => byId.get(id)!);

  // Undo only makes sense while the list still shows exactly the order the move produced: after
  // an item is added or removed, the list reloads, a form Reset puts back another order, or the
  // screen starts saving something else, the old order must not be put back.
  const undoValid =
    undo !== null && !locked && !busy && undo.after.join(",") === savedIds.join(",");
  useEffect(() => {
    if (undo !== null && !busy && !undoValid) {
      setUndo(null);
      setToastState((current) => (current?.tone === "success" ? null : current));
    }
  }, [undo, busy, undoValid]);

  // Keep focus on the button that was pressed as its row moves (or on the other arrow once the
  // row reaches the top or bottom), so a keyboard user can press it again.
  useLayoutEffect(() => {
    const target = focusAfterMove.current;
    if (!target) return;
    focusAfterMove.current = null;
    const find = (dir: string) =>
      listRef.current?.querySelector<HTMLButtonElement>(
        `[data-reorder-id="${target.id}"][data-reorder-dir="${dir}"]`,
      );
    const preferred = find(target.dir);
    const fallback = find(target.dir === "up" ? "down" : "up");
    (preferred && !preferred.disabled ? preferred : fallback)?.focus();
  });

  // A list that saves through the API is busy (moves ignored) until its one request settles; a
  // list that only changes a draft (the homepage mosaic) applies each move at once.
  const save = useCallback(
    (nextIds: number[], previousIds: number[], movedId: number | null, isUndo: boolean) => {
      if (busyRef.current) return;
      setToast(null);
      // A move made with the arrow buttons (move() set the focus target before calling save).
      const fromArrow = focusAfterMove.current !== null;
      const succeed = () => {
        // A list unmounted while its request was out (Refresh, a tab switch) does nothing more.
        if (!mountedRef.current) return;
        if (isUndo) {
          setAnnouncement("Order restored.");
          setUndo(null);
          if (savedMessage !== null) setToast({ tone: "success", message: "Order restored." });
        } else {
          if (movedId !== null) {
            // Announced from the list as it renders after the save (it may hold items added
            // or removed meanwhile), not from the ids that were sent.
            announceRef.current = movedId;
          } else {
            setAnnouncement("Order saved.");
          }
          setUndo({ ids: previousIds, after: nextIds });
          if (savedMessage !== null) setToast({ tone: "success", message: savedMessage });
        }
      };
      // Errors are announced by the alert toast alone (role="alert"); the status region is for
      // moves, so a conflict is never read out twice.
      const fail = async (err: unknown) => {
        // A list unmounted while its request was out never reloads: the screen's newer list
        // (and any newer move on it) must not be invalidated by this late answer.
        if (!mountedRef.current) return;
        const message = friendlyApiError(err, "The new order didn't save. Try again.");
        setUndo(null);
        setAnnouncement("");
        if (err instanceof AdminApiError && err.code === LIST_CHANGED_CODE) {
          // While the reload runs the list stays busy and says only that it is reloading;
          // "We reloaded it" comes once the reload has worked, and a failed or missing reload
          // says to reload the page.
          let shown = message;
          if (onListChanged) {
            setToast({ tone: "error", message: RELOADING_MESSAGE });
            try {
              await onListChanged();
            } catch {
              shown = RELOAD_FAILED_MESSAGE;
            }
          } else {
            shown = RELOAD_FAILED_MESSAGE;
          }
          if (!mountedRef.current) return;
          setToast({ tone: "error", message: shown });
          return;
        }
        setToast({ tone: "error", message });
      };

      let result: Promise<void> | void;
      try {
        result = onReorder(nextIds, previousIds);
      } catch (err) {
        void fail(err);
        return;
      }
      if (!result || typeof result.then !== "function") {
        succeed();
        return;
      }
      busyRef.current = true;
      setBusy(true);
      setPendingIds(nextIds);
      void result.then(succeed, fail).finally(() => {
        // The order on screen may have changed again (old order put back, or a reload): after
        // an arrow move, keep focus on the moved row's usable arrow, but only if focus is still
        // on one of this list's arrows or was dropped to the page. Focus anywhere else (an
        // inline form, another button) is left alone.
        const active = document.activeElement;
        // Only the moved row's own arrows count: focus on another row's arrow stays put.
        const onOwnArrow =
          active instanceof HTMLElement &&
          active.dataset.reorderDir !== undefined &&
          active.dataset.reorderId === String(movedId) &&
          listRef.current?.contains(active) === true;
        if (
          fromArrow &&
          movedId !== null &&
          focusAfterMove.current === null &&
          (onOwnArrow || active === document.body || active === null)
        ) {
          const dir = onOwnArrow ? (active as HTMLElement).dataset.reorderDir : undefined;
          focusAfterMove.current = { id: movedId, dir: dir === "down" ? "down" : "up" };
        }
        setPendingIds(null);
        busyRef.current = false;
        setBusy(false);
      });
    },
    [onListChanged, onReorder, savedMessage, setToast],
  );

  const move = (id: number, delta: -1 | 1) => {
    if (busyRef.current || locked) return;
    const from = shownIds.indexOf(id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= shownIds.length) return;
    focusAfterMove.current = { id, dir: delta < 0 ? "up" : "down" };
    save(arrayMove(shownIds, from, to), shownIds, id, false);
  };

  useEffect(() => {
    const id = announceRef.current;
    if (busy || id === null) return;
    announceRef.current = null;
    const index = savedIds.indexOf(id);
    const item = byId.get(id);
    setAnnouncement(
      index < 0 || !item
        ? "Order saved."
        : `${getLabel(item)} is now ${ordinal(index + 1)} of ${savedIds.length}.`,
    );
  }, [busy, savedIds, byId, getLabel]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const nameOf = (id: string | number) => {
    const item = byId.get(Number(id));
    return item ? getLabel(item) : "The item";
  };
  const positionOf = (id: string | number | undefined) =>
    id === undefined ? 0 : shownIds.indexOf(Number(id)) + 1;
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      `Picked up ${nameOf(active.id)}, ${ordinal(positionOf(active.id))} of ${shownIds.length}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${nameOf(active.id)} is over the ${ordinal(positionOf(over.id))} place.`
        : `${nameOf(active.id)} is no longer over a place in the list.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `${nameOf(active.id)} dropped in the ${ordinal(positionOf(over.id))} place.`
        : `${nameOf(active.id)} dropped.`,
    onDragCancel: ({ active }) => `Moving ${nameOf(active.id)} was cancelled.`,
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id || locked) return;
    const from = shownIds.indexOf(Number(active.id));
    const to = shownIds.indexOf(Number(over.id));
    if (from < 0 || to < 0) return;
    save(arrayMove(shownIds, from, to), shownIds, Number(active.id), false);
  };

  const rows = shown.map((item, index) => {
    const id = getId(item);
    return (
      <ReorderableRow
        key={id}
        id={id}
        label={getLabel(item)}
        index={index}
        count={shown.length}
        canReorder={canReorder && shown.length > 1}
        busy={busy || locked}
        reducedMotion={reducedMotion}
        onMove={move}
        below={renderBelow?.(item)}
        className={itemClassName}
        testId={itemTestId?.(item)}
      >
        {renderItem(item, index)}
      </ReorderableRow>
    );
  });

  return (
    <>
      {items.length === 0 && emptyState !== undefined ? (
        emptyState
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
          accessibility={{
            announcements,
            screenReaderInstructions: {
              draggable:
                "To move this item, press Space, then use the Up and Down arrow keys, and press Space again to drop it. Press Escape to cancel. The Move up and Move down buttons do the same.",
            },
          }}
        >
          <SortableContext items={shownIds} strategy={verticalListSortingStrategy}>
            <ol
              ref={listRef}
              aria-label={label}
              aria-busy={busy || undefined}
              className={cx(
                "m-0 list-none divide-y divide-neutral-200 overflow-hidden rounded-xl border border-neutral-200 bg-white p-0",
                className,
              )}
            >
              {rows}
            </ol>
          </SortableContext>
        </DndContext>
      )}
      <p role="status" aria-live="polite" className="sr-only" data-testid="reorder-announcement">
        {announcement}
      </p>
      <Toast
        message={toast?.message ?? null}
        tone={toast?.tone ?? "success"}
        nonce={toast?.nonce}
        durationMs={8000}
        onDismiss={() => setToast(null)}
        action={
          toast?.tone === "success" && undo && undoValid
            ? {
                label: "Undo",
                onClick: () => save(undo.ids, shownIds, null, true),
              }
            : undefined
        }
      />
    </>
  );
}
