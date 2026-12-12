import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Mail, Phone, Printer, Scale, StickyNote, UserCheck } from "lucide-react";
import { telHref } from "@ambros/contact-links";
import type { AdminApiClient } from "../lib/api";
import {
  OUTCOME_WORDS,
  STATUS_CHOICES,
  detailEntries,
  detailLabel,
  detailValue,
  formatWhen,
  outcomesFor,
  replyHref,
} from "../lib/inquiryWords";
import type {
  AdminAssignableStaffRef,
  AdminInquiry,
  AdminInquiryHandoff,
  InquiryClosingOutcome,
  InquiryStatus,
} from "../types/admin";
import {
  ApiErrorMessage,
  Button,
  Field,
  InlineStatus,
  Select,
  StatusSlot,
  TextArea,
  TextInput,
  buttonClasses,
  useUnsavedChangesWarning,
} from "../ui";

export interface Draft {
  status: InquiryStatus;
  assigneeId: string;
  outcome: InquiryClosingOutcome | "";
}

function draftFrom(inquiry: AdminInquiry): Draft {
  return {
    status: inquiry.status,
    assigneeId: inquiry.assigned_to_staff_user_id ? String(inquiry.assigned_to_staff_user_id) : "",
    outcome: inquiry.closing_outcome ?? (inquiry.status === "closed" ? "done" : ""),
  };
}

const DAY = new Intl.DateTimeFormat("en-US", {
  timeZone: "Pacific/Guam",
  month: "short",
  day: "numeric",
  year: "numeric",
});

/** "Mar 4, 2029" in Guam time. */
function dayWords(iso: string): string {
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? iso : DAY.format(parsed);
}

export interface InquiryDetailProps {
  api: AdminApiClient;
  inquiry: AdminInquiry;
  /** Can change who has it, where it stands and add notes (inquiries: manage on its island). */
  canManage: boolean;
  /** People who can take inquiries on this island. */
  assignableStaff: AdminAssignableStaffRef[];
  /** The signed-in person, for "Give it to me". */
  myStaffId?: number | null;
  onUpdated: (inquiry: AdminInquiry) => void;
  /**
   * Unsaved choices and note text per inquiry, kept by the list so closing and reopening a row
   * doesn't throw them away.
   */
  drafts?: Map<number, { draft?: Draft; noteText?: string }>;
}

/**
 * One inquiry, opened under its row: the customer's details with reply and call buttons, who has
 * it and where it stands, the notes timeline, and a printable summary for a sales rep (slice I1).
 */
export function InquiryDetail({
  api,
  inquiry,
  canManage,
  assignableStaff,
  myStaffId,
  onUpdated,
  drafts,
}: InquiryDetailProps) {
  const id = inquiry.id;
  const [draft, setDraft] = useState<Draft>(
    () => drafts?.get(inquiry.id)?.draft ?? draftFrom(inquiry),
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [noteText, setNoteText] = useState(() => drafts?.get(inquiry.id)?.noteText ?? "");
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteError, setNoteError] = useState<unknown>(null);
  const [noteAdded, setNoteAdded] = useState(false);
  const [printBusy, setPrintBusy] = useState(false);
  const [printError, setPrintError] = useState<unknown>(null);
  const [handoff, setHandoff] = useState<AdminInquiryHandoff | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [holdReason, setHoldReason] = useState(inquiry.legal_hold_reason ?? "");
  const [holdBusy, setHoldBusy] = useState(false);
  const [holdError, setHoldError] = useState<unknown>(null);
  // LC-19: its details were removed after the retention period. Only a legal hold can change.
  const cleared = Boolean(inquiry.anonymized_at);

  const reply = replyHref(inquiry);
  const call = telHref(inquiry.contact_phone);
  const details = detailEntries(inquiry.details_json);
  const outcomes = outcomesFor(inquiry.kind);
  const notes = inquiry.notes ?? [];
  const stored = draftFrom(inquiry);
  const dirty =
    draft.status !== stored.status ||
    draft.assigneeId !== stored.assigneeId ||
    (draft.status === "closed" && draft.outcome !== stored.outcome);
  useUnsavedChangesWarning(dirty || noteText.trim().length > 0);
  // One change at a time: a hold, a save, a claim and a note each send back the whole inquiry, so
  // an older answer arriving last could otherwise show a stale status. Each is disabled while any
  // other is on its way.
  const busy = saving || claiming || holdBusy || noteBusy;
  const months = inquiry.retention_months ?? 24;

  // Remember unsaved choices and note text for this inquiry until they're saved.
  useEffect(() => {
    if (!drafts) return;
    // Each kept only while it has something unsaved: a note-only draft doesn't hold on to old
    // choices, so reopening shows who has it now.
    const kept = {
      ...(dirty ? { draft } : {}),
      ...(noteText.trim() ? { noteText } : {}),
    };
    if (kept.draft || kept.noteText) drafts.set(id, kept);
    else drafts.delete(id);
  }, [drafts, id, draft, noteText, dirty]);
  const canTakeIt =
    canManage &&
    myStaffId != null &&
    String(myStaffId) !== stored.assigneeId &&
    assignableStaff.some((staff) => staff.id === myStaffId);
  // The person who has it, when they can't be picked any more (switched off or moved to another
  // island): still shown, so the choice isn't silently blank.
  const formerAssignee =
    inquiry.assigned_to_staff_user_id != null &&
    !assignableStaff.some((staff) => staff.id === inquiry.assigned_to_staff_user_id)
      ? {
          id: inquiry.assigned_to_staff_user_id,
          label: `${inquiry.assigned_to_staff_user_name ?? "Someone"} (no longer active)`,
        }
      : null;

  // Print once the summary has rendered. The page goes back only when printing has finished
  // (afterprint, or the print media query turning off): Safari and iOS return from print() before
  // the print sheet has rendered, so removing it any sooner would print the whole admin screen.
  useEffect(() => {
    if (!handoff) return;
    const body = document.body;
    const media = typeof window.matchMedia === "function" ? window.matchMedia("print") : null;
    let printing = false;
    const onMedia = (event: MediaQueryListEvent) => {
      if (event.matches) printing = true;
      else if (printing) finish();
    };
    function detach() {
      body.classList.remove("printing-handoff");
      window.removeEventListener("afterprint", finish);
      media?.removeEventListener?.("change", onMedia);
    }
    function finish() {
      detach();
      setHandoff(null);
    }
    body.classList.add("printing-handoff");
    window.addEventListener("afterprint", finish);
    media?.addEventListener?.("change", onMedia);
    try {
      window.print();
    } catch (err) {
      finish();
      setPrintError(err instanceof Error ? err : new Error("print failed"));
    }
    return detach;
  }, [handoff]);

  // The same rule the server applies: giving it to someone moves New to Assigned, and taking
  // the person off moves Assigned back to New.
  function chooseAssignee(value: string) {
    setSaved(null);
    setDraft((prev) => {
      let status = prev.status;
      if (value && status === "new") status = "assigned";
      if (!value && status === "assigned") status = "new";
      return { ...prev, assigneeId: value, status };
    });
  }

  function chooseStatus(value: InquiryStatus) {
    setSaved(null);
    setDraft((prev) => ({
      ...prev,
      status: value,
      assigneeId: value === "new" ? "" : prev.assigneeId,
      outcome: value === "closed" ? prev.outcome || "done" : "",
    }));
  }

  async function save(event?: FormEvent) {
    event?.preventDefault();
    setSaving(true);
    setSaveError(null);
    setSaved(null);
    try {
      const { inquiry: updated, assignee_alert_queued: alertQueued } = await api.updateInquiry(id, {
        status: draft.status,
        assigned_to_staff_user_id: draft.assigneeId ? Number.parseInt(draft.assigneeId, 10) : null,
        closing_outcome: draft.status === "closed" && draft.outcome ? draft.outcome : null,
      });
      setDraft(draftFrom(updated));
      // Only when the API says the email was queued.
      setSaved(
        alertQueued
          ? `Saved. We'll email ${updated.assigned_to_staff_user_name ?? "them"} to let them know.`
          : "Saved.",
      );
      onUpdated(updated);
    } catch (err) {
      setSaveError(err);
    } finally {
      setSaving(false);
    }
  }

  // "Give it to me": one tap, saved straight away. Only the person is sent, so the server moves
  // New to Assigned and leaves a closed inquiry closed.
  async function claim() {
    if (myStaffId == null) return;
    setClaiming(true);
    setSaveError(null);
    setSaved(null);
    try {
      const { inquiry: updated } = await api.updateInquiry(id, {
        assigned_to_staff_user_id: myStaffId,
      });
      setDraft(draftFrom(updated));
      setSaved("It's yours now.");
      onUpdated(updated);
    } catch (err) {
      setSaveError(err);
    } finally {
      setClaiming(false);
    }
  }

  async function addNote(event: FormEvent) {
    event.preventDefault();
    const sent = noteText;
    if (!sent.trim()) return;
    setNoteBusy(true);
    setNoteError(null);
    setNoteAdded(false);
    try {
      const { inquiry: updated } = await api.addInquiryNote(id, sent.trim());
      // The box is read-only while it sends; clear it only if it still holds what was sent.
      setNoteText((current) => (current === sent ? "" : current));
      setNoteAdded(true);
      onUpdated(updated);
    } catch (err) {
      setNoteError(err);
    } finally {
      setNoteBusy(false);
    }
  }

  // LC-19: a legal hold keeps its details past the retention period. Saved straight away, with its reason.
  async function setLegalHold(hold: boolean) {
    setHoldBusy(true);
    setHoldError(null);
    try {
      const { inquiry: updated } = await api.updateInquiry(id, {
        legal_hold: hold,
        legal_hold_reason: hold ? holdReason.trim() || null : null,
      });
      setHoldReason(updated.legal_hold_reason ?? "");
      onUpdated(updated);
    } catch (err) {
      setHoldError(err);
    } finally {
      setHoldBusy(false);
    }
  }

  async function print() {
    setPrintBusy(true);
    setPrintError(null);
    try {
      const { handoff: summary } = await api.printInquiryHandoff(id);
      setHandoff(summary);
    } catch (err) {
      setPrintError(err);
    } finally {
      setPrintBusy(false);
    }
  }

  return (
    <div
      id={`inquiry-detail-${id}`}
      data-testid={`inquiry-detail-panel-${id}`}
      className="space-y-5 border-t border-hairline bg-neutral-50 px-4 py-5 sm:px-6"
    >
      {inquiry.is_individual_team_request && (
        <InlineStatus tone="warning">
          This sponsorship request is for one sports team, not a league or a big community event.
          Ambros mostly sponsors leagues and big events.
        </InlineStatus>
      )}

      {/* The customer and what they asked */}
      <section
        aria-labelledby={`inquiry-contact-${id}`}
        className="space-y-3 rounded-lg border border-hairline bg-white p-4"
      >
        <h3 id={`inquiry-contact-${id}`} className="text-base font-bold text-neutral-950">
          Contact
        </h3>
        {cleared ? (
          <InlineStatus tone="info" data-testid={`inquiry-cleared-${id}`}>
            We removed this inquiry's contact details, message and notes on{" "}
            {dayWords(inquiry.anonymized_at ?? "")}, {months} months after it was closed. Its
            reference, kind, island and how it ended are kept.
          </InlineStatus>
        ) : (
          <>
            <div className="space-y-1 text-[15px] text-neutral-900">
              <p className="font-semibold break-words">{inquiry.contact_name}</p>
              {inquiry.organization_name && (
                <p className="break-words">{inquiry.organization_name}</p>
              )}
              <p className="break-all text-neutral-700">{inquiry.contact_email}</p>
              {inquiry.contact_phone && (
                <p className="tabular-nums text-neutral-700">{inquiry.contact_phone}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {reply && (
                <a
                  href={reply}
                  data-testid={`inquiry-email-${id}`}
                  className={buttonClasses({ variant: "primary", fullWidthOnMobile: true })}
                >
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  Reply by email
                </a>
              )}
              {call && (
                <a
                  href={call}
                  data-testid={`inquiry-call-${id}`}
                  className={buttonClasses({ fullWidthOnMobile: true })}
                >
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  Call
                </a>
              )}
              <Button
                icon={<Printer className="h-4 w-4" aria-hidden="true" />}
                onClick={() => void print()}
                loading={printBusy}
                loadingLabel="Getting it ready…"
                fullWidthOnMobile
                data-testid={`inquiry-print-${id}`}
              >
                Print for a sales rep
              </Button>
            </div>
            <ApiErrorMessage error={printError} fallback="That didn't print. Try again." />

            {details.length > 0 && (
              <dl className="grid grid-cols-1 gap-3 border-t border-hairline pt-3 text-[15px] sm:grid-cols-2">
                {details.map(([key, val]) => (
                  <div key={key}>
                    <dt className="text-sm text-neutral-600">{detailLabel(key)}</dt>
                    <dd className="font-medium break-words text-neutral-900">
                      {detailValue(key, val)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            <div className="space-y-1 border-t border-hairline pt-3">
              <p className="text-sm text-neutral-600">Their message</p>
              <p className="whitespace-pre-line break-words text-[15px] leading-relaxed text-neutral-900">
                {inquiry.message}
              </p>
            </div>
          </>
        )}
      </section>

      {/* Who has it and where it stands */}
      <form
        onSubmit={(event) => void save(event)}
        aria-labelledby={`inquiry-handling-${id}`}
        className="rounded-lg border border-hairline bg-white p-4"
      >
        <fieldset
          disabled={!canManage || busy || cleared}
          data-testid={`inquiry-triage-fields-${id}`}
          className="m-0 min-w-0 space-y-4 border-0 p-0"
        >
          <h3 id={`inquiry-handling-${id}`} className="text-base font-bold text-neutral-950">
            Who's handling it
          </h3>
          {!canManage && (
            <p className="text-sm text-neutral-600">
              You can read this inquiry, but only staff who look after this island can change it.
            </p>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Field label="Who has it" id={`inquiry-assignee-${id}`}>
                <Select value={draft.assigneeId} onChange={(e) => chooseAssignee(e.target.value)}>
                  <option value="">Nobody yet</option>
                  {formerAssignee && (
                    <option value={String(formerAssignee.id)}>{formerAssignee.label}</option>
                  )}
                  {assignableStaff.map((staff) => (
                    <option key={staff.id} value={String(staff.id)}>
                      {staff.full_name}
                    </option>
                  ))}
                </Select>
              </Field>
              {canTakeIt && (
                <Button
                  icon={<UserCheck className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => void claim()}
                  loading={claiming}
                  loadingLabel="Saving…"
                  disabled={busy}
                  data-testid={`inquiry-take-${id}`}
                >
                  Give it to me
                </Button>
              )}
            </div>
            <Field label="Where it stands" id={`inquiry-status-${id}`}>
              <Select
                value={draft.status}
                onChange={(e) => chooseStatus(e.target.value as InquiryStatus)}
              >
                {STATUS_CHOICES.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </Select>
            </Field>
            {draft.status === "closed" && (
              <Field
                label="How did it end?"
                id={`inquiry-outcome-${id}`}
                help={
                  inquiry.kind === "sponsorship"
                    ? "Approved or Declined for a sponsorship, Done, or Referred to someone else."
                    : undefined
                }
              >
                <Select
                  value={draft.outcome}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      outcome: e.target.value as InquiryClosingOutcome,
                    }))
                  }
                >
                  {outcomes.map((outcome) => (
                    <option key={outcome} value={outcome}>
                      {OUTCOME_WORDS[outcome]}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>

          <ApiErrorMessage error={saveError} fallback="That didn't save. Try again." />
          <StatusSlot>
            {saved && (
              <p
                data-testid={`inquiry-save-feedback-${id}`}
                className="text-[15px] font-semibold text-emerald-800"
              >
                {saved}
              </p>
            )}
          </StatusSlot>
          {canManage && !cleared && (
            <Button
              type="submit"
              variant="primary"
              loading={saving}
              loadingLabel="Saving…"
              disabled={!dirty || claiming}
              fullWidthOnMobile
              data-testid={`inquiry-save-btn-${id}`}
            >
              Save changes
            </Button>
          )}
        </fieldset>
      </form>

      {/* How long its details are kept, and the legal hold that keeps them longer (LC-19). */}
      <section
        aria-labelledby={`inquiry-keeping-${id}`}
        className="space-y-3 rounded-lg border border-hairline bg-white p-4"
      >
        <h3 id={`inquiry-keeping-${id}`} className="text-base font-bold text-neutral-950">
          Keeping its details
        </h3>
        <p className="text-[15px] text-neutral-800" data-testid={`inquiry-retention-${id}`}>
          {cleared
            ? `Its details are already removed.${
                inquiry.legal_hold
                  ? ` A legal hold has been on what's left of the record since ${dayWords(
                      inquiry.legal_hold_at ?? "",
                    )}${inquiry.legal_hold_reason ? ` (${inquiry.legal_hold_reason})` : ""}.`
                  : ""
              }`
            : inquiry.legal_hold
              ? `On legal hold since ${dayWords(inquiry.legal_hold_at ?? "")}${
                  inquiry.legal_hold_reason ? ` (${inquiry.legal_hold_reason})` : ""
                }. Its details stay until the hold is released.`
              : inquiry.details_removed_after
                ? `Its contact details, message and notes will be removed on ${dayWords(
                    inquiry.details_removed_after,
                  )}, ${months} months after it was closed.`
                : `We keep its contact details, message and notes until ${months} months after it's closed or marked as spam.`}
        </p>
        {canManage && (
          <div className="space-y-3">
            {!inquiry.legal_hold && (
              <Field
                label="Reason for a legal hold"
                help="Use a hold for a lawyer's letter, a lawsuit, a government records request or a threat of legal action."
                id={`inquiry-hold-reason-${id}`}
              >
                <TextInput
                  value={holdReason}
                  maxLength={500}
                  onChange={(e) => setHoldReason(e.target.value)}
                />
              </Field>
            )}
            <ApiErrorMessage error={holdError} fallback="That didn't save. Try again." />
            <Button
              icon={<Scale className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void setLegalHold(!inquiry.legal_hold)}
              loading={holdBusy}
              loadingLabel="Saving…"
              disabled={
                (!inquiry.legal_hold && !holdReason.trim()) || saving || claiming || noteBusy
              }
              fullWidthOnMobile
              data-testid={`inquiry-hold-btn-${id}`}
            >
              {inquiry.legal_hold ? "Release the legal hold" : "Put on legal hold"}
            </Button>
          </div>
        )}
      </section>

      {/* Notes: a timeline, newest at the bottom. Nobody's note is ever replaced. */}
      <section
        aria-labelledby={`inquiry-notes-heading-${id}`}
        className="space-y-3 rounded-lg border border-hairline bg-white p-4"
      >
        <h3 id={`inquiry-notes-heading-${id}`} className="text-base font-bold text-neutral-950">
          Notes
        </h3>
        <p className="text-sm text-neutral-600">
          Only staff see these. Each note keeps who wrote it and when.
        </p>
        {notes.length === 0 ? (
          <p className="text-[15px] text-neutral-700">No notes yet.</p>
        ) : (
          <ol className="space-y-3" data-testid={`inquiry-notes-${id}`}>
            {notes.map((note) => (
              <li key={note.id} className="rounded-lg border border-hairline bg-neutral-50 p-3">
                <p className="text-sm text-neutral-600">
                  {note.source === "imported"
                    ? "From the old notes box"
                    : (note.author_name ?? "A former staff member")}{" "}
                  · {formatWhen(note.created_at)}
                </p>
                <p className="mt-1 whitespace-pre-line break-words text-[15px] text-neutral-900">
                  {note.body}
                </p>
              </li>
            ))}
          </ol>
        )}
        {canManage && !cleared && (
          <form onSubmit={(event) => void addNote(event)} className="space-y-3">
            <Field label="Add a note" id={`inquiry-note-input-${id}`}>
              <TextArea
                rows={3}
                maxLength={4000}
                value={noteText}
                readOnly={noteBusy}
                aria-busy={noteBusy || undefined}
                onChange={(e) => {
                  setNoteText(e.target.value);
                  setNoteAdded(false);
                }}
                placeholder="What happened, or what should happen next"
              />
            </Field>
            <ApiErrorMessage error={noteError} fallback="That note didn't save. Try again." />
            <StatusSlot>
              {noteAdded && (
                <p className="text-[15px] font-semibold text-emerald-800">Note added.</p>
              )}
            </StatusSlot>
            <Button
              type="submit"
              icon={<StickyNote className="h-4 w-4" aria-hidden="true" />}
              loading={noteBusy}
              loadingLabel="Adding…"
              disabled={!noteText.trim() || saving || claiming || holdBusy}
              fullWidthOnMobile
              data-testid={`inquiry-add-note-${id}`}
            >
              Add note
            </Button>
          </form>
        )}
      </section>

      {handoff && createPortal(<HandoffSummary handoff={handoff} />, document.body)}
    </div>
  );
}

/** The paper copy for a sales rep who doesn't use the admin: contact details and the message. */
function HandoffSummary({ handoff }: { handoff: AdminInquiryHandoff }) {
  const details = detailEntries(handoff.details_json);
  return (
    <div data-print-handoff data-testid="inquiry-handoff" className="p-8 text-black">
      <h1 className="text-2xl font-bold">Ambros website inquiry {handoff.public_reference}</h1>
      <p className="mt-1">
        {handoff.kind_label} · {handoff.assigned_team_label} · {handoff.branch_name}
      </p>
      <p>Came in {formatWhen(handoff.created_at)}</p>
      <h2 className="mt-6 text-lg font-bold">Contact</h2>
      <p>{handoff.contact_name}</p>
      {handoff.organization_name && <p>{handoff.organization_name}</p>}
      <p>{handoff.contact_email}</p>
      {handoff.contact_phone && <p>{handoff.contact_phone}</p>}
      {details.length > 0 && (
        <dl className="mt-4">
          {details.map(([key, val]) => (
            <div key={key}>
              <dt className="inline font-semibold">{detailLabel(key)}: </dt>
              <dd className="inline">{detailValue(key, val)}</dd>
            </div>
          ))}
        </dl>
      )}
      <h2 className="mt-6 text-lg font-bold">Their message</h2>
      <p className="whitespace-pre-line">{handoff.message}</p>
      <p className="mt-8 text-sm">
        Printed {formatWhen(handoff.printed_at)} by {handoff.printed_by}
        {handoff.assigned_to_staff_user_name
          ? `. Ambros contact: ${handoff.assigned_to_staff_user_name}`
          : ""}
        . This page has a customer's private details: keep it safe and shred it when you're done.
      </p>
    </div>
  );
}
