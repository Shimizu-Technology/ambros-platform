import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminDrawing, AdminDrawingWinner } from "../types/admin";

/**
 * Prize drawings for the harness (slice D1): one ready to draw, one already drawn with a booked
 * prize pickup, and one still taking entries. Draw, redraw and call off change this in-memory
 * copy only. Synthetic members (masked codes) only.
 */
export function createDrawingsMock(): Pick<
  AdminApiClient,
  "listDrawings" | "drawWinners" | "redrawWinner" | "callOffDrawing"
> {
  const now = Date.now();
  const iso = (offsetDays: number) => new Date(now + offsetDays * 86_400_000).toISOString();
  let nextWinner = 500;
  // Enough distinct synthetic members for the most winners a draw allows (20) plus redraws; each
  // is used once per drawing, as the real draw never picks a member twice.
  const pool = Array.from({ length: 40 }, (_, i) => `CGR-•••••${String(i + 100).padStart(3, "0")}`);
  const unused = (d: AdminDrawing) => {
    const used = new Set(d.winners.map((w) => w.member_reference));
    const member = pool.find((m) => !used.has(m));
    if (!member) throw new Error("harness: no synthetic member left for this drawing");
    return member;
  };

  const winner = (position: number, member: string, extra: Partial<AdminDrawingWinner> = {}) => ({
    id: ++nextWinner,
    position,
    status: "won" as const,
    member_reference: member,
    member_status: "active",
    member_entries: 3,
    pool_total: 148,
    drawn_at: new Date().toISOString(),
    drawn_by: "Synthetic Owner",
    claim_by: iso(14),
    claim_open: true,
    prize_pickup: null,
    email: "none" as const,
    redrawn_at: null,
    redrawn_by: null,
    redraw_reason: null,
    redraw_note: null,
    replaces_winner_id: null,
    ...extra,
  });

  const drawings: AdminDrawing[] = [
    {
      id: 41,
      title: "Synthetic Island Cooler",
      active: true,
      draw_at: iso(-1),
      draw_due: true,
      called_off_at: null,
      entries_total: 148,
      members_count: 37,
      eligible_members_count: 36,
      refunded_entries_count: 0,
      entries_left_to_refund: 0,
      points_cost: 20,
      drawn: false,
      winners: [],
    },
    {
      id: 42,
      title: "Synthetic Beach Canopy",
      active: true,
      draw_at: iso(-5),
      draw_due: true,
      called_off_at: null,
      entries_total: 62,
      members_count: 20,
      eligible_members_count: 20,
      refunded_entries_count: 0,
      entries_left_to_refund: 0,
      points_cost: 25,
      drawn: true,
      winners: [
        winner(1, "CGR-•••••3XQ", {
          drawn_at: iso(-5),
          claim_by: iso(9),
          email: "delivered",
          prize_pickup: {
            confirmation_code: "CG-WIN234",
            status: "pending_pickup",
            store_name: "Synthetic Store A",
            pickup_date: iso(2).slice(0, 10),
            pickup_window_label: "10 AM – 12 PM",
          },
        }),
      ],
    },
    {
      id: 43,
      title: "Synthetic Cooler Bag with an unusually long prize drawing name for small phones",
      active: true,
      draw_at: iso(10),
      draw_due: false,
      called_off_at: null,
      entries_total: 12,
      members_count: 9,
      eligible_members_count: 9,
      refunded_entries_count: 0,
      entries_left_to_refund: 0,
      points_cost: 10,
      drawn: false,
      winners: [],
    },
  ];

  const find = (id: number) => {
    const d = drawings.find((x) => x.id === id);
    if (!d)
      throw new AdminApiError({
        status: 404,
        error: "not_found",
        code: "not_found",
        message: "We couldn't find that prize drawing.",
      });
    return d;
  };

  return {
    listDrawings: async () => ({
      drawings: structuredClone(drawings),
      can_manage: true,
      claim_days: 14,
      max_winners: 20,
      next_page: null,
    }),
    drawWinners: async (id, count) => {
      const d = find(id);
      if (d.drawn) {
        throw new AdminApiError({
          status: 409,
          error: "conflict",
          code: "already_drawn",
          message: "Winners were already drawn for this drawing. Refresh to see them.",
        });
      }
      d.winners = [];
      for (let position = 1; position <= count; position += 1) {
        d.winners.push(winner(position, unused(d)));
      }
      if (new Set(d.winners.map((w) => w.member_reference)).size !== d.winners.length) {
        throw new Error("harness: a member was drawn twice");
      }
      d.drawn = true;
      return { drawing: structuredClone(d), replayed: false };
    },
    redrawWinner: async (winnerId, reason, note) => {
      const d = drawings.find((x) => x.winners.some((w) => w.id === winnerId));
      if (!d)
        throw new AdminApiError({
          status: 404,
          error: "not_found",
          code: "not_found",
          message: "We couldn't find that winner.",
        });
      const old = d.winners.find((w) => w.id === winnerId)!;
      old.status = "redrawn";
      old.redraw_reason = reason;
      old.redraw_note = note ?? null;
      old.redrawn_at = new Date().toISOString();
      old.redrawn_by = "Synthetic Owner";
      const fresh = winner(old.position, unused(d), {
        replaces_winner_id: old.id,
      });
      d.winners = [...d.winners, fresh];
      return { drawing: structuredClone(d) };
    },
    callOffDrawing: async (id) => {
      const d = find(id);
      const refunded = d.entries_total;
      d.called_off_at = new Date().toISOString();
      d.active = false;
      d.refunded_entries_count = refunded;
      d.winners = d.winners.map((w) =>
        w.status === "won" ? { ...w, status: "void" as const } : w,
      );
      return {
        drawing: structuredClone(d),
        refunded_entries: refunded,
        refunded_points: refunded * d.points_cost,
        remaining_entries: 0,
        finishing_in_background: false,
      };
    },
  };
}
