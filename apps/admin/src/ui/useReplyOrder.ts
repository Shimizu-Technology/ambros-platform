import { useMemo, useRef } from "react";

/**
 * What a request does to a list screen:
 * - `load`: replaces the list with what the server has (a reload or refresh);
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

/** Thrown by `refreshLatest` when every attempt was overtaken by a newer request. */
export class StaleReplyError extends Error {
  constructor() {
    super("The list kept changing while it reloaded.");
    this.name = "StaleReplyError";
  }
}

const KEEP = 200;

/**
 * One rule for replies that arrive late, shared by every reorderable screen. Each request takes
 * a ticket when it starts. A reply is applied only if nothing started after it that it could
 * overwrite:
 * - a `load` reply is dropped if any request on the same list started after it (it may hold
 *   rows from before that write or move);
 * - an `order` reply is dropped if a later move or load of the same list started (a later
 *   write is fine: `applyOrder` keeps its rows);
 * - a `write` reply is always applied.
 * The tickets live in the screen, so they survive the list remounting (a tab switch, Refresh).
 */
export function useReplyOrder() {
  const state = useRef<{ next: number; issued: ReplyTicket[] }>({ next: 0, issued: [] });

  return useMemo(() => {
    const begin = (kind: ReplyKind, key = "list"): ReplyTicket => {
      const ticket = { id: ++state.current.next, kind, key };
      const issued = state.current.issued;
      issued.push(ticket);
      if (issued.length > KEEP) issued.splice(0, issued.length - KEEP);
      return ticket;
    };

    const isCurrent = (ticket: ReplyTicket): boolean => {
      if (ticket.kind === "write") return true;
      return !state.current.issued.some(
        (other) =>
          other.id > ticket.id &&
          (other.key === ticket.key || other.key === "*" || ticket.key === "*") &&
          (ticket.kind === "load" || other.kind !== "write"),
      );
    };

    /**
     * Reloads a list, applying the reply only if it is still current; when a newer request
     * overtook it, fetches again (up to `attempts` times) so recovery still lands.
     */
    const refreshLatest = async <R>(
      key: string,
      fetch: () => Promise<R>,
      apply: (reply: R) => void,
      attempts = 3,
    ): Promise<void> => {
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const ticket = begin("load", key);
        const reply = await fetch();
        if (isCurrent(ticket)) {
          apply(reply);
          return;
        }
      }
      throw new StaleReplyError();
    };

    return { begin, isCurrent, refreshLatest };
  }, []);
}
