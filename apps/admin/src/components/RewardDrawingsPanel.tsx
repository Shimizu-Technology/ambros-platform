import { useCallback, useEffect, useRef, useState } from "react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { guamDay, guamShortDate, guamTime } from "../lib/rewardPickups";
import type { AdminDrawing, AdminDrawingWinner, AdminDrawingsResponse } from "../types/admin";
import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  InlineStatus,
  Select,
} from "../ui";

/**
 * Prize drawings (slice D1, A12): each drawing's entries, "Draw winners" after the draw date, the
 * winners with Redraw, and "Call off and refund". Needs `current.redemptions`: view to look,
 * manage to act. The server checks every action and writes it to the activity log; members show
 * as a masked code only.
 */

type RedrawReason = "did_not_claim" | "not_eligible";

function message(err: unknown, fallback: string) {
  return err instanceof AdminApiError ? err.message : fallback;
}

function plural(count: number, one: string, many: string) {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

function newKey() {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === "function") return `draw-${c.randomUUID()}`;
  return `draw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function drawingBadge(d: AdminDrawing): {
  label: string;
  tone: "neutral" | "success" | "warning" | "danger";
} {
  if (d.called_off_at) return { label: "Called off", tone: "danger" };
  if (d.drawn) return { label: "Winners drawn", tone: "success" };
  if (d.draw_due) return { label: "Ready to draw", tone: "warning" };
  return { label: "Taking entries", tone: "neutral" };
}

/** Where the winner's prize stands, in one line. */
function prizeWords(w: AdminDrawingWinner): { text: string; tone?: "warning" | "success" } {
  const p = w.prize_pickup;
  if (p?.status === "fulfilled") return { text: "Prize picked up.", tone: "success" };
  if (p?.status === "pending_pickup") {
    const when = [guamDay(p.pickup_date), p.pickup_window_label].filter(Boolean).join(", ");
    return {
      text: `Pickup booked: ${p.confirmation_code} at ${p.store_name ?? "the store"}${when ? `, ${when}` : ""}.`,
    };
  }
  if (w.claim_open)
    return { text: `Hasn't booked a pickup yet. They have until ${guamShortDate(w.claim_by)}.` };
  return {
    text: `Didn't book a pickup by ${guamShortDate(w.claim_by)}. You can draw someone else.`,
    tone: "warning",
  };
}

const EMAIL_WORDS: Record<AdminDrawingWinner["email"], string> = {
  none: "No email on their account. They see the win in the app.",
  queued: "“You won” email is on its way.",
  delivered: "“You won” email sent.",
  failed: "The “You won” email didn't go out. They still see the win in the app.",
  skipped: "No email sent.",
};

const REDRAW_WORDS: Record<RedrawReason, string> = {
  did_not_claim: "didn't claim it in time",
  not_eligible: "couldn't win",
};

export function RewardDrawingsPanel({ api }: { api: AdminApiClient }) {
  const [data, setData] = useState<AdminDrawingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [drawFor, setDrawFor] = useState<AdminDrawing | null>(null);
  const [drawCount, setDrawCount] = useState(1);
  const drawKey = useRef<string>("");
  const [callOffFor, setCallOffFor] = useState<AdminDrawing | null>(null);
  const [redrawFor, setRedrawFor] = useState<{
    drawing: AdminDrawing;
    winner: AdminDrawingWinner;
  } | null>(null);
  const [redrawReason, setRedrawReason] = useState<RedrawReason | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const id = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.listDrawings();
      if (id === latest.current) setData(res);
    } catch (err) {
      if (id === latest.current) setError(message(err, "We couldn't load the prize drawings."));
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  function replace(drawing: AdminDrawing) {
    setData((prev) =>
      prev
        ? { ...prev, drawings: prev.drawings.map((d) => (d.id === drawing.id ? drawing : d)) }
        : prev,
    );
  }

  function openDraw(drawing: AdminDrawing) {
    drawKey.current = newKey();
    setDrawCount(1);
    setActionError(null);
    setDrawFor(drawing);
  }

  async function confirmDraw() {
    if (!drawFor) return;
    setBusy(true);
    setActionError(null);
    try {
      // The same key on a retry: a second tap after a dropped answer gets the first draw back.
      const res = await api.drawWinners(drawFor.id, drawCount, drawKey.current);
      replace(res.drawing);
      setNotice(
        `Drew ${plural(res.drawing.winners.filter((w) => w.status === "won").length, "winner", "winners")} for ${res.drawing.title}.`,
      );
      setDrawFor(null);
    } catch (err) {
      setActionError(message(err, "We couldn't draw the winners. Try again."));
      if (err instanceof AdminApiError && err.code === "already_drawn") void load();
    } finally {
      setBusy(false);
    }
  }

  async function confirmCallOff() {
    if (!callOffFor) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await api.callOffDrawing(callOffFor.id);
      replace(res.drawing);
      setNotice(
        `${res.drawing.title} is called off. ${plural(res.refunded_entries, "entry", "entries")} refunded (${plural(res.refunded_points, "point", "points")}).`,
      );
      setCallOffFor(null);
    } catch (err) {
      setActionError(message(err, "We couldn't call off this drawing. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function confirmRedraw() {
    if (!redrawFor || !redrawReason) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await api.redrawWinner(redrawFor.winner.id, redrawReason);
      replace(res.drawing);
      setNotice(
        `Drew a new winner for prize ${redrawFor.winner.position} in ${res.drawing.title}.`,
      );
      setRedrawFor(null);
    } catch (err) {
      setActionError(message(err, "We couldn't draw someone else. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const canManage = data?.can_manage ?? false;

  if (loading && !data) return <p className="text-[15px] text-neutral-600">Loading…</p>;
  if (error && !data) {
    return (
      <InlineStatus
        tone="error"
        action={
          <Button size="md" onClick={() => void load()}>
            Try again
          </Button>
        }
      >
        {error}
      </InlineStatus>
    );
  }
  if (!data || data.drawings.length === 0) {
    return (
      <EmptyState>
        No prize drawings yet. Add one on the Items tab with “Add prize drawing”. It shows here with
        its entries and the draw.
      </EmptyState>
    );
  }

  const redrawable = (w: AdminDrawingWinner) =>
    w.status === "won" && w.prize_pickup?.status !== "fulfilled";
  const claimable = (w: AdminDrawingWinner) =>
    !w.claim_open && w.prize_pickup?.status !== "pending_pickup";
  const maxDraw = drawFor ? Math.min(data.max_winners, drawFor.eligible_members_count) : 1;

  return (
    <div className="space-y-4" data-testid="drawings-panel">
      <p className="text-[15px] text-neutral-700">
        Each entry is one chance to win, so a member with 3 entries has 3 times the chance of a
        member with 1. Nobody can win the same drawing twice, and paused or closed members can't
        win. Winners see it in the Current Guam app (and by email if their account has one) and have{" "}
        {data.claim_days} days to book a pickup.
      </p>
      {notice ? (
        <InlineStatus tone="success" data-testid="drawings-notice">
          {notice}
        </InlineStatus>
      ) : null}
      {error ? <InlineStatus tone="error">{error}</InlineStatus> : null}
      <ul className="space-y-4">
        {data.drawings.map((d) => {
          const badge = drawingBadge(d);
          const current = d.winners.filter((w) => w.status === "won");
          const past = d.winners.filter((w) => w.status !== "won");
          const collected = d.winners.some((w) => w.prize_pickup?.status === "fulfilled");
          const cantWin = d.members_count - d.eligible_members_count;
          return (
            <li
              key={d.id}
              className="space-y-3 rounded-lg border border-hairline bg-white p-4"
              data-testid="drawing-row"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="min-w-0 break-words text-base font-semibold text-neutral-950">
                  {d.title}
                </h3>
                <Badge tone={badge.tone}>{badge.label}</Badge>
              </div>
              <p className="text-sm text-neutral-700">
                {d.draw_at ? `Draw date ${guamTime(d.draw_at)}` : "No draw date set"} ·{" "}
                {plural(d.entries_total, "entry", "entries")} from{" "}
                {plural(d.members_count, "member", "members")}
              </p>
              {cantWin > 0 && !d.called_off_at ? (
                <p className="text-sm text-amber-900">
                  {plural(cantWin, "member is", "members are")} paused or closed and can't win.
                </p>
              ) : null}
              {d.called_off_at ? (
                <p className="text-sm text-neutral-700">
                  Called off {guamShortDate(d.called_off_at)}.{" "}
                  {plural(d.refunded_entries_count, "entry", "entries")} refunded.
                </p>
              ) : null}

              {current.length > 0 || past.length > 0 ? (
                <ul
                  className="divide-y divide-hairline rounded-lg border border-hairline"
                  aria-label="Winners"
                >
                  {[...current, ...past].map((w) => {
                    const prize = prizeWords(w);
                    const blocked = w.member_status && w.member_status !== "active";
                    return (
                      <li key={w.id} className="space-y-1 p-3 text-sm" data-testid="winner-row">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-semibold text-neutral-950">
                            Prize {w.position} ·{" "}
                            <span className="font-mono">{w.member_reference}</span>
                          </p>
                          {w.status === "redrawn" ? (
                            <Badge>Redrawn</Badge>
                          ) : w.status === "void" ? (
                            <Badge>Called off</Badge>
                          ) : (
                            <Badge tone="success">Winner</Badge>
                          )}
                        </div>
                        <p className="text-neutral-700">
                          {plural(w.member_entries, "entry", "entries")} of{" "}
                          {w.pool_total.toLocaleString("en-US")} · drawn {guamTime(w.drawn_at)}
                          {w.drawn_by ? ` by ${w.drawn_by}` : ""}
                        </p>
                        {w.status === "won" ? (
                          <>
                            <p
                              className={
                                prize.tone === "warning"
                                  ? "text-amber-900"
                                  : prize.tone === "success"
                                    ? "text-emerald-900"
                                    : "text-neutral-800"
                              }
                            >
                              {prize.text}
                            </p>
                            {blocked ? (
                              <p className="text-red-800">
                                This member is {w.member_status === "closed" ? "closed" : "paused"},
                                so they can't win. Draw someone else.
                              </p>
                            ) : null}
                            <p className="text-neutral-600">{EMAIL_WORDS[w.email]}</p>
                            {canManage && redrawable(w) && !d.called_off_at ? (
                              <Button
                                onClick={() => {
                                  setActionError(null);
                                  setRedrawReason(
                                    claimable(w)
                                      ? "did_not_claim"
                                      : blocked
                                        ? "not_eligible"
                                        : null,
                                  );
                                  setRedrawFor({ drawing: d, winner: w });
                                }}
                              >
                                Draw someone else
                              </Button>
                            ) : null}
                          </>
                        ) : w.status === "redrawn" ? (
                          <p className="text-neutral-600">
                            Someone else was drawn {guamShortDate(w.redrawn_at)}
                            {w.redrawn_by ? ` by ${w.redrawn_by}` : ""}: this member{" "}
                            {w.redraw_reason ? REDRAW_WORDS[w.redraw_reason] : "was replaced"}.
                          </p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              {!d.called_off_at && !d.drawn && !d.draw_due && d.draw_at ? (
                <p className="text-sm text-neutral-600">
                  You can draw winners from {guamTime(d.draw_at)}.
                </p>
              ) : null}
              {canManage && !d.called_off_at ? (
                <div className="flex flex-col gap-2 sm:flex-row">
                  {!d.drawn && d.draw_due && d.eligible_members_count > 0 ? (
                    <Button variant="primary" onClick={() => openDraw(d)} fullWidthOnMobile>
                      Draw winners
                    </Button>
                  ) : null}
                  {!collected ? (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setActionError(null);
                        setCallOffFor(d);
                      }}
                      fullWidthOnMobile
                    >
                      Call off and refund
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      <Dialog
        open={drawFor !== null}
        onClose={() => {
          if (!busy) setDrawFor(null);
        }}
        title={drawFor ? `Draw winners for ${drawFor.title}?` : ""}
        size="sm"
        data-testid="draw-dialog"
        footer={
          <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button onClick={() => setDrawFor(null)} disabled={busy} fullWidthOnMobile>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void confirmDraw()}
              loading={busy}
              fullWidthOnMobile
            >
              Draw {plural(drawCount, "winner", "winners")}
            </Button>
          </div>
        }
      >
        {drawFor ? (
          <div className="space-y-3 text-[15px] text-neutral-800">
            <p>
              The system picks at random from {plural(drawFor.entries_total, "entry", "entries")}.
              This can't be undone, and the winners are told right away.
            </p>
            <Field label="How many winners?">
              <Select
                value={String(drawCount)}
                onChange={(e) => setDrawCount(Number(e.target.value))}
              >
                {Array.from({ length: Math.max(1, maxDraw) }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            </Field>
            {actionError ? <InlineStatus tone="error">{actionError}</InlineStatus> : null}
          </div>
        ) : null}
      </Dialog>

      <ConfirmDialog
        open={callOffFor !== null}
        title={callOffFor ? `Call off ${callOffFor.title}?` : ""}
        message={
          callOffFor
            ? `Every entry is cancelled and its points go back to the member (${plural(callOffFor.entries_total, "entry", "entries")}). ` +
              `The drawing leaves the shop${callOffFor.drawn ? ", the winners lose the prize" : ""} and can't be drawn. This can't be undone.`
            : undefined
        }
        confirmLabel="Call off and refund"
        cancelLabel="Keep the drawing"
        busy={busy}
        onConfirm={() => void confirmCallOff()}
        onCancel={() => setCallOffFor(null)}
        status={actionError ? <InlineStatus tone="error">{actionError}</InlineStatus> : undefined}
      />

      <Dialog
        open={redrawFor !== null}
        onClose={() => {
          if (!busy) setRedrawFor(null);
        }}
        title={redrawFor ? `Draw someone else for prize ${redrawFor.winner.position}?` : ""}
        size="sm"
        data-testid="redraw-dialog"
        footer={
          <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button onClick={() => setRedrawFor(null)} disabled={busy} fullWidthOnMobile>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void confirmRedraw()}
              loading={busy}
              disabled={!redrawReason}
              fullWidthOnMobile
            >
              Draw someone else
            </Button>
          </div>
        }
      >
        {redrawFor ? (
          <fieldset className="space-y-2 text-[15px] text-neutral-800">
            <legend className="mb-2">
              {redrawFor.winner.member_reference} loses this prize, and a new winner is picked from
              the members who haven't won. Why?
            </legend>
            {(
              [
                [
                  "did_not_claim",
                  "They didn't claim it in time",
                  claimable(redrawFor.winner)
                    ? null
                    : redrawFor.winner.prize_pickup?.status === "pending_pickup"
                      ? "They've booked a pickup."
                      : `They have until ${guamShortDate(redrawFor.winner.claim_by)}.`,
                ],
                ["not_eligible", "They can't win (paused, closed, or not eligible)", null],
              ] as [RedrawReason, string, string | null][]
            ).map(([value, label, why]) => (
              <label
                key={value}
                className={`flex min-h-11 items-start gap-3 rounded-lg border border-neutral-300 p-3 ${why ? "opacity-60" : ""}`}
              >
                <input
                  type="radio"
                  name="redraw-reason"
                  value={value}
                  className="mt-1 h-5 w-5"
                  checked={redrawReason === value}
                  disabled={Boolean(why)}
                  onChange={() => setRedrawReason(value)}
                />
                <span>
                  {label}
                  {why ? (
                    <span className="block text-sm text-neutral-600">Not yet: {why}</span>
                  ) : null}
                </span>
              </label>
            ))}
            {redrawFor.winner.prize_pickup?.status === "pending_pickup" ? (
              <p className="text-sm text-neutral-700">Their booked pickup is cancelled.</p>
            ) : null}
            {actionError ? <InlineStatus tone="error">{actionError}</InlineStatus> : null}
          </fieldset>
        ) : null}
      </Dialog>
    </div>
  );
}
