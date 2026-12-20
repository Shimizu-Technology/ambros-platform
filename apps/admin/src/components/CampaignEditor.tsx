import { useEffect, useState } from "react";
import { ArrowLeft, Eye, Send } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import { STATUS_TONE, completeSegment, guamLocalToIso, guamTime } from "../lib/campaigns";
import type {
  AdminCampaign,
  AdminCampaignOptions,
  AdminCampaignPreview,
  AdminCampaignReport,
  AdminCampaignsResponse,
  CampaignSegment,
} from "../types/admin";
import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  InlineStatus,
  RichTextEditor,
  Section,
  TextInput,
  Toast,
  friendlyApiError,
  useUnsavedChangesWarning,
} from "../ui";
import { SegmentPicker } from "./SegmentPicker";

type Perms = Pick<
  AdminCampaignsResponse,
  "can_manage" | "can_approve" | "can_self_approve" | "cap_days"
>;

interface Draft {
  subject: string;
  preheader: string;
  body_markdown: string;
  segment: CampaignSegment;
}

const EMPTY: Draft = {
  subject: "",
  preheader: "",
  body_markdown: "",
  segment: { kind: "all_opted_in" },
};

function draftOf(campaign: AdminCampaign | null): Draft {
  if (!campaign) return EMPTY;
  return {
    subject: campaign.subject,
    preheader: campaign.preheader ?? "",
    body_markdown: campaign.body_markdown,
    segment: campaign.segment,
  };
}

type Confirm = "send_now" | "stop" | "delete" | null;

/**
 * One member email: write it, choose who gets it, preview it, send yourself a test, then send it
 * for approval. A second person approves it; then it's sent now or at a set time. Any change after
 * that sends it back to a draft.
 */
export function CampaignEditor({
  api,
  campaign: initial,
  perms,
  options,
  onClose,
  onChanged,
}: {
  api: AdminApiClient;
  campaign: AdminCampaign | null;
  perms: Perms;
  options: AdminCampaignOptions | null;
  onClose: () => void;
  onChanged: (campaign: AdminCampaign | null) => void;
}) {
  const [campaign, setCampaign] = useState<AdminCampaign | null>(initial);
  const [draft, setDraft] = useState<Draft>(draftOf(initial));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; nonce: number } | null>(null);
  const [preview, setPreview] = useState<AdminCampaignPreview | null>(null);
  const [scheduleAt, setScheduleAt] = useState("");
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [report, setReport] = useState<AdminCampaignReport | null>(null);

  const editable =
    perms.can_manage &&
    (!campaign || ["draft", "awaiting_approval", "approved"].includes(campaign.status));
  const saved = draftOf(campaign);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  useUnsavedChangesWarning(dirty && editable);

  // The report, once it has gone out: loaded on open, and every 10 seconds while it sends.
  const reportable = campaign !== null && ["sending", "sent", "stopped"].includes(campaign.status);
  const campaignId = campaign?.id;
  const sending = campaign?.status === "sending";
  useEffect(() => {
    if (!reportable || campaignId === undefined) return;
    let live = true;
    const load = () =>
      api
        .getCampaign(campaignId)
        .then(({ campaign: fresh, report: latest }) => {
          if (!live) return;
          setCampaign(fresh);
          setReport(latest);
          onChanged(fresh);
        })
        .catch(() => undefined);
    void load();
    const timer = sending ? window.setInterval(() => void load(), 10_000) : undefined;
    return () => {
      live = false;
      if (timer) window.clearInterval(timer);
    };
  }, [api, campaignId, reportable, sending, onChanged]);

  const done = (fresh: AdminCampaign, message: string) => {
    setCampaign(fresh);
    setDraft(draftOf(fresh));
    onChanged(fresh);
    setToast({ message, nonce: Date.now() });
  };

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(friendlyApiError(err, "That didn't work. Try again."));
    } finally {
      setBusy(null);
    }
  }

  const segment = completeSegment(draft.segment);
  const canSave = editable && dirty && draft.subject.trim() !== "" && segment !== null;

  const save = () =>
    run("save", async () => {
      const input = { ...draft, segment: segment ?? draft.segment };
      const result = campaign
        ? await api.updateCampaign(campaign.id, { ...input, lock_version: campaign.lock_version })
        : await api.createCampaign(input);
      done(
        result.campaign,
        campaign && campaign.status !== "draft"
          ? "Saved. It needs approving again before it can go out."
          : "Saved as a draft.",
      );
    });

  const action = (
    name: "submit" | "approve" | "send_back" | "unschedule" | "send_now" | "stop",
    message: string,
  ) =>
    run(name, async () => {
      if (!campaign) return;
      const result = await api.campaignAction(
        campaign.id,
        name,
        name === "approve" ? campaign.lock_version : undefined,
      );
      done(result.campaign, message);
    });

  const status = campaign?.status ?? "draft";
  const canApprove =
    perms.can_approve &&
    status === "awaiting_approval" &&
    (!campaign?.you_wrote_it || perms.can_self_approve);
  const scheduleIso = guamLocalToIso(scheduleAt);

  return (
    <div className="space-y-4" data-testid="campaign-editor">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="quiet" icon={<ArrowLeft aria-hidden />} onClick={onClose}>
          All emails
        </Button>
        {campaign && <Badge tone={STATUS_TONE[status]}>{campaign.status_words}</Badge>}
      </div>

      {error && (
        <InlineStatus tone="error" data-testid="campaign-error">
          {error}
        </InlineStatus>
      )}

      <Section
        title={campaign ? "The email" : "New email"}
        description={
          editable
            ? "Members see the subject and the preview line in their inbox."
            : "You can't change this email now."
        }
        footer={
          <>
            {editable && (
              <Button
                variant="primary"
                onClick={save}
                disabled={!canSave}
                disabledReason={
                  !dirty
                    ? undefined
                    : draft.subject.trim() === ""
                      ? "Add a subject first."
                      : segment === null
                        ? "Finish choosing who gets it."
                        : undefined
                }
                loading={busy === "save"}
                loadingLabel="Saving…"
              >
                Save
              </Button>
            )}
            <Button
              icon={<Eye aria-hidden />}
              onClick={() =>
                run("preview", async () => {
                  setPreview(
                    await api.previewCampaign({
                      subject: draft.subject,
                      preheader: draft.preheader,
                      body_markdown: draft.body_markdown,
                    }),
                  );
                })
              }
              loading={busy === "preview"}
            >
              Preview
            </Button>
          </>
        }
      >
        <Field label="Subject" help="Up to 150 characters.">
          <TextInput
            value={draft.subject}
            maxLength={150}
            disabled={!editable}
            onChange={(event) => setDraft({ ...draft, subject: event.target.value })}
            data-testid="campaign-subject"
          />
        </Field>
        <Field
          label="Preview line (optional)"
          help="The short line inboxes show after the subject."
        >
          <TextInput
            value={draft.preheader}
            maxLength={150}
            disabled={!editable}
            onChange={(event) => setDraft({ ...draft, preheader: event.target.value })}
            data-testid="campaign-preheader"
          />
        </Field>
        <RichTextEditor
          label="Message"
          help="The 21+ line, why they got it, the unsubscribe link and our address are added at the bottom for you."
          preset="body"
          value={draft.body_markdown}
          disabled={!editable}
          onChange={(value) => setDraft({ ...draft, body_markdown: value })}
          data-testid="campaign-body"
        />
        <SegmentPicker
          api={api}
          options={options}
          value={draft.segment}
          disabled={!editable}
          onChange={(value) => setDraft({ ...draft, segment: value })}
        />
      </Section>

      {campaign && (
        <Section
          title="Approve and send"
          description={`Two people are needed: one writes it, another approves it. Members get at most one email from us every ${perms.cap_days} days.`}
        >
          <ol className="space-y-1 text-[15px] text-neutral-700">
            <li>Written by {campaign.created_by ?? "someone"}</li>
            {campaign.submitted_at && (
              <li>
                Sent for approval by {campaign.submitted_by ?? "someone"},{" "}
                {guamTime(campaign.submitted_at)}
              </li>
            )}
            {campaign.approved_at && (
              <li>
                Approved by {campaign.approved_by ?? "someone"}, {guamTime(campaign.approved_at)}
              </li>
            )}
            {campaign.scheduled_for && status === "scheduled" && (
              <li>Goes out {guamTime(campaign.scheduled_for)} (Guam time)</li>
            )}
            {campaign.sent_at && <li>Finished sending {guamTime(campaign.sent_at)}</li>}
          </ol>

          {dirty && editable && <InlineStatus tone="info">Save your changes first.</InlineStatus>}

          <div className="flex flex-wrap gap-2">
            {perms.can_manage && (
              <Button
                icon={<Send aria-hidden />}
                onClick={() =>
                  run("test", async () => {
                    const result = await api.testSendCampaign(campaign.id);
                    setToast({
                      message: result.sandboxed
                        ? "Test sent to the test inbox."
                        : "Test sent to your email.",
                      nonce: Date.now(),
                    });
                  })
                }
                disabled={dirty}
                loading={busy === "test"}
                loadingLabel="Sending…"
                data-testid="campaign-test"
              >
                Send me a test
              </Button>
            )}
            {perms.can_manage && status === "draft" && (
              <Button
                variant="primary"
                onClick={() => action("submit", "Sent for approval.")}
                disabled={dirty}
                loading={busy === "submit"}
                data-testid="campaign-submit"
              >
                Send for approval
              </Button>
            )}
            {status === "awaiting_approval" && perms.can_approve && (
              <>
                <Button
                  variant="primary"
                  onClick={() => action("approve", "Approved. It can be sent now.")}
                  disabled={!canApprove || dirty}
                  disabledReason={
                    canApprove
                      ? undefined
                      : "You worked on this email, so someone else approves it."
                  }
                  loading={busy === "approve"}
                  data-testid="campaign-approve"
                >
                  Approve
                </Button>
                <Button
                  onClick={() => action("send_back", "Sent back to be changed.")}
                  loading={busy === "send_back"}
                >
                  Send back to change
                </Button>
              </>
            )}
            {status === "awaiting_approval" && !perms.can_approve && (
              <p className="text-[15px] text-neutral-700">
                Waiting for someone who can approve member emails.
              </p>
            )}
            {perms.can_manage && status === "approved" && (
              <Button
                variant="primary"
                onClick={() => setConfirm("send_now")}
                disabled={dirty}
                data-testid="campaign-send-now"
              >
                Send now
              </Button>
            )}
            {perms.can_manage && status === "scheduled" && (
              <Button
                onClick={() => action("unschedule", "Taken off the schedule.")}
                loading={busy === "unschedule"}
              >
                Take off the schedule
              </Button>
            )}
            {perms.can_manage && status === "sending" && (
              <Button variant="danger" onClick={() => setConfirm("stop")}>
                Stop sending
              </Button>
            )}
            {perms.can_manage &&
              ["draft", "awaiting_approval", "approved"].includes(status) &&
              campaign.counts.total === 0 && (
                <Button variant="quiet" onClick={() => setConfirm("delete")}>
                  Delete
                </Button>
              )}
          </div>

          {perms.can_manage && (status === "approved" || status === "scheduled") && !dirty && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Or send it later (Guam time)" className="min-w-0 flex-1">
                <TextInput
                  type="datetime-local"
                  value={scheduleAt}
                  onChange={(event) => setScheduleAt(event.target.value)}
                  data-testid="campaign-schedule-at"
                />
              </Field>
              <Button
                onClick={() =>
                  run("schedule", async () => {
                    if (!scheduleIso) return;
                    const result = await api.scheduleCampaign(campaign.id, scheduleIso);
                    done(result.campaign, `Scheduled for ${guamTime(scheduleIso)}.`);
                  })
                }
                disabled={!scheduleIso}
                disabledReason="Choose a day and time."
                loading={busy === "schedule"}
                data-testid="campaign-schedule"
              >
                Schedule
              </Button>
            </div>
          )}
        </Section>
      )}

      {campaign && (reportable || campaign.counts.total > 0) && (
        <Section
          title="What happened"
          description="Opens and clicks are a rough count: some email apps hide them, others open every email."
          data-testid="campaign-counts"
        >
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(
              [
                ["Sent", report?.sent ?? campaign.counts.sent],
                ["Delivered", report?.delivered],
                ["Opened", report?.opened],
                ["Clicked a link", report?.clicked],
                ["Unsubscribed", report?.unsubscribed],
                ["Bounced", report?.bounced],
                ["Marked as spam", report?.complained],
                ["Didn't send", report?.failed ?? campaign.counts.failed],
                ["Still to send", report?.waiting ?? campaign.counts.waiting],
                ["Skipped", report?.skipped ?? campaign.counts.skipped],
              ] as Array<[string, number | undefined]>
            ).map(([label, value]) => (
              <div key={label} className="rounded-lg border border-hairline px-3 py-2">
                <dt className="text-sm text-neutral-600">{label}</dt>
                <dd className="text-xl font-bold text-neutral-950">{value ?? "–"}</dd>
              </div>
            ))}
          </dl>
          {report && report.skipped_by_reason.length > 0 && (
            <div className="space-y-1" data-testid="campaign-skipped">
              <h3 className="text-[15px] font-semibold text-neutral-950">Why some were skipped</h3>
              <ul className="space-y-0.5 text-[15px] text-neutral-700">
                {report.skipped_by_reason.map((row) => (
                  <li key={row.reason}>
                    {row.count}: {row.words}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Section>
      )}

      <Dialog
        open={preview !== null}
        onClose={() => setPreview(null)}
        title={preview ? `Preview: ${preview.subject || "(no subject)"}` : "Preview"}
        size="lg"
      >
        {preview?.address_missing && (
          <InlineStatus tone="warning">
            The company address isn't set on the Islands screen (Guam Headquarters). Emails can't go
            out without it.
          </InlineStatus>
        )}
        {preview && (
          <iframe
            title="Email preview"
            sandbox=""
            srcDoc={preview.html}
            className="h-[70vh] w-full rounded-lg border border-hairline bg-white"
            data-testid="campaign-preview"
          />
        )}
      </Dialog>

      <ConfirmDialog
        open={confirm === "send_now"}
        title="Send this email now?"
        message={`It goes to ${campaign?.segment_words.toLowerCase() ?? "the members chosen"}, if they can get it. You can stop it part way, but emails already sent can't be taken back.`}
        confirmLabel="Send now"
        tone="primary"
        busy={busy === "send_now"}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void action("send_now", "Sending. The numbers update as it goes.");
        }}
      />
      <ConfirmDialog
        open={confirm === "stop"}
        title="Stop sending this email?"
        message="Members who haven't got it yet won't get it. You can't start it again."
        confirmLabel="Stop sending"
        busy={busy === "stop"}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void action("stop", "Stopped.");
        }}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        title="Delete this email?"
        message="It hasn't gone to anyone. This can't be undone."
        confirmLabel="Delete"
        busy={busy === "delete"}
        onCancel={() => setConfirm(null)}
        onConfirm={() =>
          void run("delete", async () => {
            if (!campaign) return;
            await api.deleteCampaign(campaign.id);
            setConfirm(null);
            onChanged(null);
            onClose();
          })
        }
      />

      <Toast
        message={toast?.message ?? null}
        nonce={toast?.nonce}
        onDismiss={() => setToast(null)}
      />
    </div>
  );
}
