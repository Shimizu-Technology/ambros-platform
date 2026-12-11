import { useState, type ReactNode } from "react";
import { Ban, CirclePlay, Coins, UserX } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import { formatPoints } from "../lib/members";
import type { AdminMember, AdminMemberDetail, MemberAdjustmentReason } from "../types/admin";
import {
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  InlineStatus,
  SegmentedControl,
  Select,
  TextArea,
  TextInput,
} from "../ui";

/**
 * Members (slice M2): what staff can change about the member on screen. Each action has its own
 * permission (current.member_points, current.member_accounts) and a confirm step. The server has
 * the real rules: never below zero, at most 500 points a time unless you're an Owner, one change
 * per dialog however many taps.
 */
export const ADJUSTMENT_REASONS: { value: MemberAdjustmentReason; label: string }[] = [
  { value: "lost_or_damaged_card", label: "Lost or damaged card" },
  { value: "scan_failed", label: "Scan failed" },
  { value: "goodwill", label: "Goodwill" },
  { value: "correction", label: "Correction" },
  { value: "other", label: "Other" },
];

export const NON_OWNER_POINT_LIMIT = 500;

type Direction = "add" | "take";
type Open = "points" | "pause" | "unpause" | "close" | null;

function requestKey(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

function errorText(err: unknown, fallback: string): string {
  if (err instanceof AdminApiError && err.status === 404) {
    return "This page has timed out. Look the member up again.";
  }
  return err instanceof AdminApiError ? err.message : fallback;
}

export function MemberActions({
  api,
  member,
  canAdjust,
  canManageAccount,
  isOwner,
  onChanged,
  onClosed,
}: {
  api: AdminApiClient;
  member: AdminMember;
  canAdjust: boolean;
  canManageAccount: boolean;
  isOwner: boolean;
  /** The member's page after a change, and a short line saying what changed. */
  onChanged: (detail: AdminMemberDetail, notice: string) => void;
  onClosed: (notice: string) => void;
}) {
  const [open, setOpen] = useState<Open>(null);
  if (!canAdjust && !canManageAccount) return null;
  const paused = member.status === "suspended";

  return (
    <div className="flex flex-wrap gap-2" data-testid="member-actions">
      {canAdjust && (
        <Button
          icon={<Coins aria-hidden="true" />}
          onClick={() => setOpen("points")}
          fullWidthOnMobile
        >
          Change points
        </Button>
      )}
      {canManageAccount &&
        (paused ? (
          <Button
            icon={<CirclePlay aria-hidden="true" />}
            onClick={() => setOpen("unpause")}
            fullWidthOnMobile
          >
            Unpause account
          </Button>
        ) : (
          <Button
            icon={<Ban aria-hidden="true" />}
            onClick={() => setOpen("pause")}
            fullWidthOnMobile
          >
            Pause account
          </Button>
        ))}
      {canManageAccount && (
        <Button
          variant="danger"
          icon={<UserX aria-hidden="true" />}
          onClick={() => setOpen("close")}
          fullWidthOnMobile
        >
          Close account
        </Button>
      )}

      {open === "points" && (
        <ChangePointsDialog
          api={api}
          member={member}
          isOwner={isOwner}
          onCancel={() => setOpen(null)}
          onDone={(detail, notice) => {
            setOpen(null);
            onChanged(detail, notice);
          }}
        />
      )}
      {open === "pause" && (
        <PauseDialog
          api={api}
          member={member}
          onCancel={() => setOpen(null)}
          onDone={(detail, notice) => {
            setOpen(null);
            onChanged(detail, notice);
          }}
        />
      )}
      {open === "unpause" && (
        <SimpleConfirm
          title="Unpause this account?"
          message="They can sign in, scan cards and use their points again."
          confirmLabel="Unpause account"
          tone="primary"
          run={() => api.unsuspendMember(member.id)}
          onCancel={() => setOpen(null)}
          onDone={(detail) => {
            setOpen(null);
            onChanged(detail as AdminMemberDetail, "Account unpaused.");
          }}
        />
      )}
      {open === "close" && (
        <SimpleConfirm
          title="Close this member's account?"
          message={
            <>
              <p>This removes their phone number and email for good. It can’t be undone.</p>
              {member.waiting_pickups > 0 && (
                <p className="mt-2">
                  Their {member.waiting_pickups} waiting{" "}
                  {member.waiting_pickups === 1 ? "pickup is" : "pickups are"} cancelled and the
                  points go back.
                </p>
              )}
              <p className="mt-2">Only do this when the member asks.</p>
            </>
          }
          confirmLabel="Close account"
          tone="danger"
          run={() => api.closeMember(member.id)}
          onCancel={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            onClosed("Account closed. Their phone number and email are gone.");
          }}
        />
      )}
    </div>
  );
}

function SimpleConfirm({
  title,
  message,
  confirmLabel,
  tone,
  run,
  onCancel,
  onDone,
}: {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  tone: "primary" | "danger";
  run: () => Promise<unknown>;
  onCancel: () => void;
  onDone: (result: unknown) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await run());
    } catch (err) {
      setError(errorText(err, "That didn't save. Check your connection and try again."));
      setBusy(false);
    }
  }
  return (
    <ConfirmDialog
      open
      title={title}
      message={message}
      confirmLabel={confirmLabel}
      busy={busy}
      busyLabel="Saving…"
      tone={tone}
      onConfirm={confirm}
      onCancel={onCancel}
      status={error ? <InlineStatus tone="error">{error}</InlineStatus> : undefined}
    />
  );
}

function ChangePointsDialog({
  api,
  member,
  isOwner,
  onCancel,
  onDone,
}: {
  api: AdminApiClient;
  member: AdminMember;
  isOwner: boolean;
  onCancel: () => void;
  onDone: (detail: AdminMemberDetail, notice: string) => void;
}) {
  // One key for this dialog: a second tap, or a retry after a lost answer, saves once.
  const [key] = useState(requestKey);
  const [direction, setDirection] = useState<Direction>("add");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState<MemberAdjustmentReason | "">("");
  const [note, setNote] = useState("");
  const [step, setStep] = useState<"edit" | "confirm">("edit");
  const [errors, setErrors] = useState<{ amount?: string; reason?: string; note?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const points = /^\d{1,6}$/.test(amount.trim()) ? Number(amount.trim()) : NaN;
  const delta = direction === "add" ? points : -points;
  const after = member.points_balance + delta;

  function review() {
    const next: typeof errors = {};
    if (!Number.isInteger(points) || points < 1)
      next.amount = "Type a whole number of points, like 50.";
    else if (!isOwner && points > NON_OWNER_POINT_LIMIT)
      next.amount = `You can change at most ${NON_OWNER_POINT_LIMIT} points at a time. Ask an Owner for more.`;
    else if (after < 0)
      next.amount = `They have ${formatPoints(member.points_balance)} points, so you can take away at most that many.`;
    if (!reason) next.reason = "Pick a reason.";
    if (!note.trim()) next.note = "Add a short note saying what happened.";
    setErrors(next);
    if (Object.keys(next).length === 0) {
      setError(null);
      setStep("confirm");
    }
  }

  async function save() {
    if (busy || !reason) return;
    setBusy(true);
    setError(null);
    try {
      const detail = await api.adjustMemberPoints(member.id, {
        points: delta,
        reason,
        note: note.trim(),
        request_key: key,
      });
      onDone(
        detail,
        `${direction === "add" ? "Added" : "Took away"} ${formatPoints(points)} points. They have ${formatPoints(
          detail.member.points_balance,
        )} now.`,
      );
    } catch (err) {
      setError(errorText(err, "That didn't save. Check your connection and try again."));
      setBusy(false);
    }
  }

  const reasonLabel = ADJUSTMENT_REASONS.find((r) => r.value === reason)?.label ?? "";
  return (
    <Dialog
      open
      onClose={() => {
        if (!busy) onCancel();
      }}
      title={step === "edit" ? "Change points" : "Save this change?"}
      description={
        step === "edit"
          ? `${member.member_reference} has ${formatPoints(member.points_balance)} points.`
          : undefined
      }
      onSubmit={step === "edit" ? review : save}
      data-testid="change-points-dialog"
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            variant="secondary"
            onClick={step === "edit" ? onCancel : () => setStep("edit")}
            disabled={busy}
            fullWidthOnMobile
          >
            {step === "edit" ? "Cancel" : "Back"}
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            loadingLabel="Saving…"
            fullWidthOnMobile
          >
            {step === "edit" ? "Review" : "Save change"}
          </Button>
        </div>
      }
    >
      {step === "edit" ? (
        <div className="space-y-4">
          <SegmentedControl
            label="Add or take away"
            name="points-direction"
            options={[
              { value: "add", label: "Add points" },
              { value: "take", label: "Take away points" },
            ]}
            value={direction}
            onChange={setDirection}
          />
          <Field
            label="How many points"
            help={isOwner ? undefined : `Up to ${NON_OWNER_POINT_LIMIT} at a time.`}
            error={errors.amount}
          >
            <TextInput
              inputMode="numeric"
              autoComplete="off"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              data-testid="points-amount"
            />
          </Field>
          <Field label="Reason" error={errors.reason}>
            <Select
              value={reason}
              onChange={(e) => setReason(e.target.value as MemberAdjustmentReason)}
              data-testid="points-reason"
            >
              <option value="">Pick a reason</option>
              {ADJUSTMENT_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Note"
            help="For staff only. Say what happened. Don't type their name or phone number."
            error={errors.note}
          >
            <TextArea
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              data-testid="points-note"
            />
          </Field>
        </div>
      ) : (
        <div className="space-y-2 text-[15px] text-neutral-800" data-testid="change-points-review">
          <p>
            {direction === "add" ? "Add" : "Take away"}{" "}
            <strong>{formatPoints(points)} points</strong> ({reasonLabel.toLowerCase()}). They’ll
            have {formatPoints(after)} points.
          </p>
          <p>The member sees “Adjusted by Current Guam: {reasonLabel.toLowerCase()}”.</p>
          {error && <InlineStatus tone="error">{error}</InlineStatus>}
        </div>
      )}
    </Dialog>
  );
}

function PauseDialog({
  api,
  member,
  onCancel,
  onDone,
}: {
  api: AdminApiClient;
  member: AdminMember;
  onCancel: () => void;
  onDone: (detail: AdminMemberDetail, notice: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [cancelPickups, setCancelPickups] = useState(false);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const waiting = member.waiting_pickups;

  async function confirm() {
    if (busy) return;
    if (!reason.trim()) {
      setReasonError("Say why you're pausing this account.");
      return;
    }
    setReasonError(null);
    setBusy(true);
    setError(null);
    try {
      const detail = await api.suspendMember(member.id, {
        reason: reason.trim(),
        cancel_pickups: waiting > 0 && cancelPickups,
      });
      onDone(detail, "Account paused.");
    } catch (err) {
      setError(errorText(err, "That didn't save. Check your connection and try again."));
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open
      title="Pause this account?"
      message="They're signed out and can't sign in, scan cards or use points until you unpause it. Their points stay."
      confirmLabel="Pause account"
      busy={busy}
      busyLabel="Saving…"
      tone="danger"
      onConfirm={confirm}
      onCancel={onCancel}
      status={error ? <InlineStatus tone="error">{error}</InlineStatus> : undefined}
    >
      <div className="mt-4 space-y-4">
        <Field
          label="Why"
          help="For staff only. The member just sees that the account is paused."
          error={reasonError}
        >
          <TextArea
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
            data-testid="pause-reason"
          />
        </Field>
        {waiting > 0 && (
          <label className="flex min-h-[44px] items-center gap-3 text-[15px] text-neutral-800">
            <input
              type="checkbox"
              checked={cancelPickups}
              onChange={(e) => setCancelPickups(e.target.checked)}
              className="h-5 w-5 rounded border-neutral-300"
              data-testid="pause-cancel-pickups"
            />
            <span>
              Also cancel their {waiting} waiting {waiting === 1 ? "pickup" : "pickups"} (points go
              back)
            </span>
          </label>
        )}
      </div>
    </ConfirmDialog>
  );
}
