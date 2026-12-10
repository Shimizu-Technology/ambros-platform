import { useEffect, useMemo, useRef } from "react";

/**
 * What a request does to a list screen:
 * - `load`: replaces the list with what the server has (a full load or a conflict reload);
 * - `order`: a reorder whose reply is applied with `applyOrder`;
 * - `write`: a create, edit, hide or delete whose own reply is always applied.
 */
export type ReplyKind = "load" | "order" | "write";

export interface ReplyTicket {
  id: number;
  kind: ReplyKind;
  /** Which list it touches ("list", or "island:2" for one island); "*" means every list. */
  key: string;
}

/** A load that kept being overtaken by writes or moves, so it never got a clean read. */
export class StaleReplyError extends Error {
  constructor() {
    super("The list kept changing while it reloaded.");
    this.name = "StaleReplyError";
  }
}

export type LoadResult<R> = { ok: true; value: R } | { ok: false; error: unknown };

const KEEP = 200;
const ATTEMPTS = 3;

const overlaps = (a: ReplyTicket, b: ReplyTicket) =>
  a.key === b.key || a.key === "*" || b.key === "*";

/**
 * One rule for replies that arrive late, shared by every reorderable screen. Each request takes
 * a ticket when it starts; a reply may only be applied if nothing started after it that it could
 * overwrite:
 * - a load is overtaken by any later request on the same list. If a later load covers it (the
 *   same list, or every list "*"), that load owns the list and this one stops quietly;
 *   otherwise (a write, a move, or a narrower load such as one island during a full load) this
 *   load fetches again (at most 3 times), so it never shows rows from before that change and a
 *   full load always finishes (and clears its loading state);
 * - a move reply is overtaken only by a later move of the same list. It is applied with
 *   `applyOrder` on top of whatever the list shows now, so a later write or reload (even a
 *   Refresh that read the list before the move committed) keeps its rows and still gets the
 *   saved order;
 * - a write reply is always applied.
 * Nothing is applied after the screen unmounts. The tickets live in the screen, so they survive
 * a list remounting (a tab switch, Refresh).
 */
export function useReplyOrder() {
  const state = useRef<{ next: number; issued: ReplyTicket[] }>({ next: 0, issued: [] });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return useMemo(() => {
    const begin = (kind: ReplyKind, key = "list"): ReplyTicket => {
      const ticket = { id: ++state.current.next, kind, key };
      const issued = state.current.issued;
      issued.push(ticket);
      if (issued.length > KEEP) issued.splice(0, issued.length - KEEP);
      return ticket;
    };

    const laterOn = (ticket: ReplyTicket) =>
      state.current.issued.filter((other) => other.id > ticket.id && overlaps(other, ticket));

    const isCurrent = (ticket: ReplyTicket): boolean => {
      if (!mounted.current) return false;
      if (ticket.kind === "write") return true;
      const later = laterOn(ticket);
      if (ticket.kind === "order") return !later.some((other) => other.kind === "order");
      return later.length === 0;
    };

    /**
     * Loads a list under the rule above. Resolves to the reply (or the fetch error) when it may
     * be applied, or to null when a newer load owns the list or the screen unmounted; the
     * caller then does nothing, not even clear its loading state (the newer load will).
     */
    const loadLatest = async <R>(
      key: string,
      fetch: () => Promise<R>,
    ): Promise<LoadResult<R> | null> => {
      for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
        const ticket = begin("load", key);
        let result: LoadResult<R>;
        try {
          result = { ok: true, value: await fetch() };
        } catch (error) {
          result = { ok: false, error };
        }
        if (!mounted.current) return null;
        if (isCurrent(ticket)) return result;
        const covered = laterOn(ticket).some(
          (other) => other.kind === "load" && (other.key === "*" || other.key === ticket.key),
        );
        if (covered) return null;
      }
      return { ok: false, error: new StaleReplyError() };
    };

    /**
     * A conflict reload for `ReorderableList.onListChanged`: applies the reply when it may,
     * stops quietly when a newer load owns the list, and throws when the reload failed.
     */
    const refreshLatest = async <R>(
      key: string,
      fetch: () => Promise<R>,
      apply: (reply: R) => void,
    ): Promise<void> => {
      const result = await loadLatest(key, fetch);
      if (result === null) return;
      if (!result.ok) throw result.error;
      apply(result.value);
    };

    return { begin, isCurrent, loadLatest, refreshLatest };
  }, []);
}
