import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Mail, Plus, Send, Trash2 } from "lucide-react";
import type { AdminApiClient } from "../lib/api";
import type {
  AdminSectionId,
  NotificationAlertKind,
  NotificationProblem,
  NotificationRecipient,
  NotificationIslandRoute,
  NotificationRecipientsResponse,
} from "../types/admin";
import {
  Button,
  ConfirmDialog,
  Field,
  InlineStatus,
  ListRow,
  Section,
  Select,
  TextInput,
  Toast,
  friendlyApiError,
} from "../ui";
import { ScreenHeader } from "./ScreenHeader";

/** Mirrors PlatformMode::PERSONAL_EMAIL_DOMAINS: the server refuses these too. */
const PERSONAL_EMAIL_DOMAINS = [
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "icloud.com",
  "me.com",
  "live.com",
  "proton.me",
  "protonmail.com",
];

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** What's wrong with a typed address, in plain words, or null when it can be saved. */
function emailProblem(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (!email) return "Type the email address.";
  if (!EMAIL_PATTERN.test(email)) return "That doesn't look like an email address.";
  const domain = email.split("@")[1] ?? "";
  if (PERSONAL_EMAIL_DOMAINS.includes(domain)) {
    return "Use a work email address. Personal addresses like Gmail can't get these emails.";
  }
  return null;
}

/**
 * Each alert's order, the same as StaffAlertEmail::TIERS on the server: the first step that has
 * someone gets the email, and the steps after it don't.
 */
const KINDS: Array<{
  kind: NotificationAlertKind;
  title: string;
  description: string;
  order: string[];
  noun: string;
}> = [
  {
    kind: "new_inquiry",
    title: "New inquiries",
    description: "An email when a customer sends a message from the website.",
    order: [
      "Someone set for that team on that island.",
      "Someone set for that team on every island.",
      "Someone set for every team on that island.",
      "The island's contact email, from the Islands screen.",
      "Someone set for every team on every island.",
    ],
    noun: "Inquiry",
  },
  {
    kind: "new_application",
    title: "New job applications",
    description: "An email when someone applies for a job.",
    order: [
      "Someone set for that island.",
      "Someone set for every island.",
      "The island's contact email, from the Islands screen.",
    ],
    noun: "Job application",
  },
];

function guamTime(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Pacific/Guam",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

function whereLabel(recipient: NotificationRecipient): string {
  const island = recipient.branch_name ?? "Every island";
  if (recipient.alert_kind !== "new_inquiry") return island;
  return `${recipient.team_label ?? "Every team"} · ${island}`;
}

/** Which numbered step a row is, in its alert's order (see KINDS). */
function stepFor(recipient: NotificationRecipient): number {
  const island = recipient.branch_id !== null;
  if (recipient.alert_kind !== "new_inquiry") return island ? 1 : 2;
  const team = recipient.team !== null;
  if (team) return island ? 1 : 2;
  return island ? 3 : 5;
}

/**
 * "Where emails go now": for each island, who the next email goes to and why. The server builds
 * it with the same routing the emails use, so it is never a guess.
 */
function RouteTable({
  kind,
  routes,
}: {
  kind: NotificationAlertKind;
  routes: NotificationIslandRoute[];
}) {
  if (routes.length === 0) return null;
  return (
    <div className="space-y-2" data-testid={`routes-${kind}`}>
      <h3 className="text-[15px] font-semibold text-neutral-950">Where emails go now</h3>
      <ul className="divide-y divide-hairline rounded-lg border border-hairline">
        {routes.map((route) => (
          <li key={route.branch_id} className="space-y-2 px-4 py-3" data-testid="route-row">
            <p className="text-[15px] font-semibold text-neutral-950">{route.branch_name}</p>
            <ul className="space-y-2">
              {route.groups.map((group) => (
                <li
                  key={`${group.teams.join("|")}:${group.source}`}
                  className="text-sm text-neutral-700"
                >
                  {group.teams.length > 0 && (
                    <span className="block font-medium text-neutral-900">
                      {group.teams.join(", ")}
                    </span>
                  )}
                  {group.addresses.length > 0 ? (
                    <span className="block break-all text-neutral-950">
                      {group.addresses.join(", ")}
                    </span>
                  ) : null}
                  <span
                    className={
                      group.source === "nobody" ? "block font-medium text-red-700" : "block"
                    }
                  >
                    {group.reason}
                  </span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface NotificationRecipientsViewProps {
  api: AdminApiClient;
  onNavigate: (section: AdminSectionId) => void;
}

/** The Owner's "Who gets emails" screen (slice N1a). */
export function NotificationRecipientsView({ api, onNavigate }: NotificationRecipientsViewProps) {
  const [data, setData] = useState<NotificationRecipientsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const [removing, setRemoving] = useState<NotificationRecipient | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setData(await api.listNotificationRecipients());
    } catch (err) {
      setLoadError(friendlyApiError(err, "The list didn't load. Try again."));
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  async function sendTest(recipient: NotificationRecipient) {
    setTestingId(recipient.id);
    try {
      const result = await api.sendNotificationTest(recipient.id);
      setToast({
        tone: "success",
        message: result.test_site
          ? `Test sent. This is the test site, so it went to the test inbox, not ${recipient.email}.`
          : `Test sent to ${recipient.email}. Ask them to check their inbox.`,
      });
    } catch (err) {
      setToast({
        tone: "error",
        message: friendlyApiError(err, "The test didn't send. Try again."),
      });
    } finally {
      setTestingId(null);
    }
  }

  async function confirmRemove() {
    if (!removing) return;
    setRemoveBusy(true);
    setRemoveError(null);
    try {
      await api.deleteNotificationRecipient(removing.id);
      setData((cur) =>
        cur ? { ...cur, recipients: cur.recipients.filter((r) => r.id !== removing.id) } : cur,
      );
      setToast({ tone: "success", message: `${removing.email} won't get these emails any more.` });
      setRemoving(null);
      void load();
    } catch (err) {
      setRemoveError(friendlyApiError(err, "That didn't remove. Try again."));
    } finally {
      setRemoveBusy(false);
    }
  }

  function openRecord(problem: NotificationProblem) {
    const inquiry = problem.alert_kind !== "new_application";
    onNavigate(inquiry ? "inquiries" : "applications");
    // The screen reads these once when it opens.
    const url = new URL(window.location.href);
    if (inquiry) {
      url.searchParams.set("inquiry", String(problem.subject_id));
    } else if (problem.reference) {
      url.searchParams.set("tab", "applications");
      url.searchParams.set("ref", problem.reference);
    }
    window.history.replaceState(window.history.state, "", url);
  }

  return (
    <section className="space-y-6" data-testid="notification-recipients">
      <ScreenHeader section="notifications" />

      {data?.test_site && (
        <InlineStatus tone="info" data-testid="test-site-note">
          This is the test site. Every email goes to the test inbox, not to the people below.
        </InlineStatus>
      )}

      {loadError && (
        <InlineStatus
          tone="error"
          action={
            <Button size="md" onClick={() => void load()}>
              Try again
            </Button>
          }
        >
          {loadError}
        </InlineStatus>
      )}

      {!data && !loadError && <p className="text-[15px] text-neutral-600">Loading…</p>}

      {data && data.problems.length > 0 && (
        <Section
          id="alert-problems"
          title="Emails that didn't go out"
          description="From the last 7 days: new inquiries, inquiries given to someone, and job applications. Fix who gets emails below, then open each one and follow up by hand."
          data-testid="alert-problems"
        >
          <ul className="divide-y divide-hairline rounded-lg border border-hairline">
            {data.problems.map((problem) => (
              <ListRow
                key={problem.id}
                data-testid="problem-row"
                title={`${
                  problem.alert_kind === "new_application"
                    ? "Job application"
                    : problem.alert_kind === "inquiry_assigned"
                      ? "Inquiry given to someone"
                      : "Inquiry"
                } ${problem.reference ?? ""}`.trim()}
                meta={
                  <>
                    <p className="text-neutral-800">{problem.problem}</p>
                    <p>
                      {problem.branch_name ? `${problem.branch_name} · ` : ""}
                      {guamTime(problem.created_at)}
                    </p>
                  </>
                }
                actions={
                  problem.problem_code !== "record_gone" &&
                  (problem.alert_kind !== "new_application" || problem.reference) ? (
                    <Button onClick={() => openRecord(problem)}>Open it</Button>
                  ) : undefined
                }
              />
            ))}
          </ul>
        </Section>
      )}

      {data &&
        KINDS.map((info) => (
          <RecipientCard
            key={info.kind}
            api={api}
            info={info}
            data={data}
            testingId={testingId}
            onAdded={(recipient) => {
              setData((cur) =>
                cur ? { ...cur, recipients: [...cur.recipients, recipient] } : cur,
              );
              setToast({ tone: "success", message: `Added ${recipient.email}.` });
              // "Where emails go now" comes from the server's routing: ask again.
              void load();
            }}
            onTest={(recipient) => void sendTest(recipient)}
            onRemove={(recipient) => {
              setRemoveError(null);
              setRemoving(recipient);
            }}
          />
        ))}

      <ConfirmDialog
        open={removing !== null}
        title={removing ? `Stop emailing ${removing.email}?` : ""}
        message={
          removing
            ? `They won't get ${removing.alert_kind === "new_inquiry" ? "new inquiry" : "new job application"} emails for ${whereLabel(removing)} any more.`
            : undefined
        }
        confirmLabel="Remove"
        busy={removeBusy}
        busyLabel="Removing…"
        status={removeError ? <InlineStatus tone="error">{removeError}</InlineStatus> : undefined}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />

      <Toast message={toast?.message ?? null} tone={toast?.tone} onDismiss={() => setToast(null)} />
    </section>
  );
}

interface RecipientCardProps {
  api: AdminApiClient;
  info: (typeof KINDS)[number];
  data: NotificationRecipientsResponse;
  testingId: number | null;
  onAdded: (recipient: NotificationRecipient) => void;
  onTest: (recipient: NotificationRecipient) => void;
  onRemove: (recipient: NotificationRecipient) => void;
}

function RecipientCard({
  api,
  info,
  data,
  testingId,
  onAdded,
  onTest,
  onRemove,
}: RecipientCardProps) {
  const [email, setEmail] = useState("");
  const [team, setTeam] = useState("");
  const [branchId, setBranchId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isInquiry = info.kind === "new_inquiry";
  const rows = data.recipients
    .filter((r) => r.alert_kind === info.kind)
    .sort((a, b) => whereLabel(a).localeCompare(whereLabel(b)) || a.email.localeCompare(b.email));
  const lastSent = data.last_delivered_at[info.kind];

  async function add(event: FormEvent) {
    event.preventDefault();
    const problem = emailProblem(email);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { recipient } = await api.createNotificationRecipient({
        alert_kind: info.kind,
        team: isInquiry && team ? team : null,
        branch_id: branchId ? Number(branchId) : null,
        email: email.trim(),
      });
      setEmail("");
      onAdded(recipient);
    } catch (err) {
      setError(friendlyApiError(err, "That didn't save. Try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Section
      id={`recipients-${info.kind}`}
      title={info.title}
      description={info.description}
      data-testid={`recipients-card-${info.kind}`}
    >
      <p className="text-sm text-neutral-600">
        {lastSent ? `Last email sent ${guamTime(lastSent)} (Guam time).` : "None sent yet."}
      </p>

      <div className="space-y-1 text-[15px] text-neutral-700">
        <p>For each email, the first of these that has someone gets it. The others don&apos;t:</p>
        <ol className="list-decimal space-y-0.5 pl-6" data-testid={`route-order-${info.kind}`}>
          {info.order.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p>If none of these has anyone, the email isn&apos;t sent and the Overview tells you.</p>
      </div>

      <RouteTable kind={info.kind} routes={data.routes[info.kind] ?? []} />

      <h3 className="text-[15px] font-semibold text-neutral-950">People you&apos;ve added</h3>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 px-4 py-3 text-[15px] text-neutral-700">
          Nobody added yet. Until you add someone, &quot;Where emails go now&quot; above shows where
          each island&apos;s emails go.
        </p>
      ) : (
        <ul className="divide-y divide-hairline rounded-lg border border-hairline">
          {rows.map((recipient) => (
            <ListRow
              key={recipient.id}
              data-testid="recipient-row"
              title={<span className="break-all">{recipient.email}</span>}
              meta={`Step ${stepFor(recipient)}: ${whereLabel(recipient)}`}
              actions={
                <div className="flex flex-wrap gap-2">
                  <Button
                    icon={<Send className="h-4 w-4" aria-hidden="true" />}
                    loading={testingId === recipient.id}
                    loadingLabel="Sending…"
                    disabled={testingId !== null && testingId !== recipient.id}
                    onClick={() => onTest(recipient)}
                    aria-label={`Send a test email to ${recipient.email}`}
                  >
                    Send a test
                  </Button>
                  <Button
                    variant="quiet"
                    icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                    onClick={() => onRemove(recipient)}
                    aria-label={`Remove ${recipient.email}`}
                  >
                    Remove
                  </Button>
                </div>
              }
            />
          ))}
        </ul>
      )}

      <form
        onSubmit={(event) => void add(event)}
        noValidate
        className="space-y-4 rounded-lg bg-neutral-50 p-4"
        aria-label={`Add someone to ${info.title.toLowerCase()} emails`}
      >
        <h3 className="flex items-center gap-2 text-[15px] font-semibold text-neutral-950">
          <Mail className="h-4 w-4 text-neutral-600" aria-hidden="true" />
          Add someone
        </h3>
        <Field
          label="Work email address"
          help="Personal addresses like Gmail can't be used, to keep customer and applicant details private."
          error={error}
        >
          <TextInput
            type="email"
            inputMode="email"
            autoComplete="off"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              if (error) setError(null);
            }}
            placeholder="name@company.com"
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          {isInquiry && (
            <Field label="Team">
              <Select value={team} onChange={(event) => setTeam(event.target.value)}>
                <option value="">Every team</option>
                {data.teams.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Island">
            <Select value={branchId} onChange={(event) => setBranchId(event.target.value)}>
              <option value="">Every island</option>
              {data.branches.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Button
          type="submit"
          variant="primary"
          icon={<Plus className="h-4 w-4" aria-hidden="true" />}
          loading={saving}
          loadingLabel="Adding…"
          fullWidthOnMobile
        >
          Add
        </Button>
      </form>
    </Section>
  );
}
